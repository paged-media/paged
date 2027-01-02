/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

//! What the sheet module's commands do with a document: another workbook
//! taken in, and cells and charts put on its pages (engine ADR 1540).

use std::collections::HashSet;

use paged_canvas::CanvasModel;
use paged_sniff::office::{document_file, DocumentFile};
use paged_wire::{Address, ElementId, PageId};
use sheet_file::objects::{self, Ask, Needs, Sizing, StyleRefs, Written};
use sheet_file::page::binding::{Binding, Chain as ChainRecord, Former, Print};
use sheet_file::page::shapes::StampedItem;
use sheet_file::session::{DocSwatchArg, SheetSession};

use super::live::{self, mutate, Live, NO_WORKBOOK_OPEN};
use super::parts::{self, Kept};
use super::place::{self, content_version, Cells, Size, Spot, Stamped, What};
use super::refresh::{at, text_frame, Chain, Page};
use super::{clock_ms, threads, Workbook};
use crate::error::{Error, Result};
use crate::modules::{failed, invalid, Answer};
use crate::session::{DocSession, Notice};

/// Where a document's new workbook comes from.
pub(crate) enum Source<'a> {
    /// An empty one.
    New,
    /// An Excel or an OpenDocument file, and its name.
    File(DocumentFile, &'a [u8], &'a str),
    /// Delimited text, and the name of its file.
    Text(&'a str, &'a str),
}

/// The name of a workbook no file gave one.
const NEW_WORKBOOK: &str = "Book1.xlsx";

/// Make the workbook of `source` the document's. What the pages show of the
/// one before stays as it is, until it is [relinked](relink).
pub(crate) fn adopt(doc: &mut DocSession, source: &Source) -> Result<()> {
    let model = doc.model()?;
    let mut book = match source {
        Source::New => empty(model)?,
        Source::File(kind, bytes, name) => {
            if document_file(bytes) != Some(*kind) {
                let what = match kind {
                    DocumentFile::OpenWorkbook => "an OpenDocument spreadsheet",
                    _ => "a workbook (.xlsx)",
                };
                return Err(Error::invalid(format!(
                    "{name} is not {what} the engine can read"
                )));
            }
            Workbook::read(model, bytes, name, None)?
        }
        Source::Text(text, name) => Workbook::read(model, text.as_bytes(), name, None)?,
    };
    let model = doc.model()?;
    let same = |kept: &Kept| matches!(source, Source::File(_, bytes, _) if kept.bytes == *bytes);
    let number = match parts::read(model) {
        Some(kept) if same(&kept) => kept.number,
        _ => parts::next_number(model),
    };
    book.session.set_workbook(number);
    let comments = threads::replaced(&mut book, doc)?;
    parts::keep(doc.model_mut()?, &book.bytes, &book.name, number)?;
    if let Some(comments) = comments {
        mutate(doc, vec![comments])?;
    }
    threads::agree(doc, &book.session)?;
    let former = |i: &StampedItem| {
        let former = book.session.former(&Binding::parse(&i.value)?)?;
        Some(former.there)
    };
    let placed = place::stamped(doc.model()?);
    if placed.iter().any(|i| former(i) == Some(true)) {
        let words = "the pages still show tables or charts of the workbook the document had \
                     before, until they are relinked";
        say(doc, vec![words.into()]);
    }
    doc.modules.remove::<Live>();
    Ok(())
}

fn empty(model: &CanvasModel) -> Result<Workbook> {
    let mut session = SheetSession::new();
    session.set_clock(clock_ms(), 0.0);
    session.set_document_name(NEW_WORKBOOK);
    let mut book = Workbook {
        bytes: Vec::new(),
        session,
        name: NEW_WORKBOOK.into(),
    };
    book.take_styles(model)?;
    Ok(book)
}

/// The page something is placed on where nothing says which: the first.
fn first_page(doc: &DocSession) -> Answer<PageId> {
    let model = doc.model().map_err(failed)?;
    let page = model.page_ids().next().cloned();
    page.ok_or_else(|| failed("the document has no page"))
}

fn say(doc: &mut DocSession, notes: Vec<String>) {
    for message in notes {
        doc.notice(Notice::FileLoss {
            format: "xlsx",
            message,
        });
    }
}

/// Place what `ask` names on the first page, or in the chain of frames it
/// names; answers the ids of the frames.
pub(crate) fn place_ask(doc: &mut DocSession, ask: &Ask) -> Answer<Vec<String>> {
    let placed = live::read(doc, |doc, live| {
        let place = objects::place(live.session(), ask).map_err(live::refusal)?;
        if let Some(chain) = &ask.chain {
            let head = chain.strip_prefix("textFrame:").unwrap_or(chain);
            let repeat = ask.repeat_header_rows as u32;
            return in_chain(doc, live, &place, head, repeat);
        }
        let print = ask.print.unwrap_or_default();
        let what = What::Cells(Cells {
            sheet: place.sheet,
            print: Print {
                headings: print.headings,
                gridlines: print.gridlines,
            },
            size: match (ask.sizing, ask.size) {
                (Sizing::Fixed, Some(size)) => Size::Box(size.width, size.height),
                (Sizing::Fit, _) => Size::Fit,
                _ => Size::Sheet,
            },
            view: ask.view.as_ref().map(|v| objects::View {
                top_left: place.top_left,
                lock: v.lock,
            }),
            ranges: place.ranges,
        });
        let frames = put(doc, live, &what)?;
        live::settle_with(doc, live).map_err(failed)?;
        let frames = frames.into_iter().filter_map(|made| match made {
            ElementId::TextFrame(id) => Some(id),
            _ => None,
        });
        Ok(frames.collect())
    })?;
    placed.ok_or_else(|| failed(NO_WORKBOOK_OPEN))
}

/// Draw the chart with this number on the first page.
pub(crate) fn place_chart(doc: &mut DocSession, chart: u32) -> Answer<()> {
    let placed = live::read(doc, |doc, live| {
        put(doc, live, &What::Chart(chart)).map(|_| ())
    })?;
    placed.ok_or_else(|| failed(NO_WORKBOOK_OPEN))
}

/// Put `what` on the first page; answers the items it made, in their order.
fn put(doc: &mut DocSession, live: &Live, what: &What) -> Answer<Vec<ElementId>> {
    let spot = Spot {
        page: first_page(doc)?,
        frame: None,
    };
    let mut made = Vec::new();
    let mut placed = || -> Result<Vec<String>> {
        let mut placing = place::plan(doc.model()?, &live.book, what, &spot)?;
        placing.apply(|batch| {
            made = mutate(doc, vec![batch])?;
            Ok(())
        })?;
        placing.remember(doc.model_mut()?)?;
        Ok(placing.notes)
    };
    let notes = placed().map_err(failed)?;
    say(doc, notes);
    Ok(made.into_iter().map(|m| m.element).collect())
}

/// Lay the ranges of `place` out over the frames the story of the frame
/// `head` runs through, in place of what a range laid out there before.
fn in_chain(
    doc: &mut DocSession,
    live: &mut Live,
    place: &objects::Place,
    head: &str,
    repeat_header_rows: u32,
) -> Answer<Vec<String>> {
    let session = &mut live.book.session;
    let model = doc.model().map_err(failed)?;
    let story = at(model, &text_frame(head)).and_then(|a| a.story);
    let story = story.ok_or_else(|| invalid(format!("no text frame {head} with a story")))?;
    let first = model.frame_chain(&story).into_iter().next();
    let sheets = session.list_sheets();
    let sheet = sheets.iter().find(|s| s.id == place.sheet);
    let name = sheet.map_or("", |s| s.name.as_str());
    let range = place.ranges.first().map_or("", String::as_str);
    let several = place.ranges.len() > 1;
    let chain = Chain {
        head: first.map_or_else(|| head.to_string(), |link| link.frame_id),
        binding: Binding {
            chain: Some(ChainRecord {
                areas: several.then(|| place.ranges.clone()),
                repeat_header_rows,
                tables: Vec::new(),
            }),
            workbook: session.workbook(),
            ..Binding::new(name, range, content_version(model))
        },
        sheet: place.sheet,
        tables: Page::of(model, session, |_, _, _| true).tables_of_chain(&story),
        story,
    };
    chain.refresh(doc, session, name).map_err(failed)?;
    Ok(vec![head.to_string()])
}

/// Something of the workbook on a page.
pub(crate) struct Shown {
    pub item: ElementId,
    pub sheet: String,
    /// The range, or `chart:<number>`.
    pub what: String,
}

/// The items that show something of the workbook, with their bindings.
fn bound(doc: &mut DocSession) -> Answer<Vec<(ElementId, Binding)>> {
    let bound = live::read(doc, |doc, live| {
        let session = &live.book.session;
        let items = place::stamped(doc.model().map_err(failed)?).into_iter();
        let bound = items.filter_map(|i| Some((i.element, Binding::parse(&i.value)?)));
        Ok(bound.filter(|(_, b)| session.is_shown_by(b)).collect())
    })?;
    Ok(bound.unwrap_or_default())
}

/// What the pages show of the workbook, frames before shapes.
pub(crate) fn shown(doc: &mut DocSession) -> Answer<Vec<Shown>> {
    let shown = bound(doc)?.into_iter().map(|(item, binding)| Shown {
        item,
        sheet: binding.sheet,
        what: binding.range,
    });
    let mut shown: Vec<Shown> = shown.collect();
    shown.sort_by_key(|s| !matches!(s.item, ElementId::TextFrame(_)));
    Ok(shown)
}

/// The first frame that shows cells of the workbook.
pub(crate) fn table_frame(doc: &mut DocSession) -> Option<String> {
    let shows_cells = |b: &Binding| b.table.is_some() || b.chain.is_some();
    let bound = bound(doc).ok()?.into_iter();
    bound
        .filter(|(_, b)| shows_cells(b))
        .find_map(|(item, _)| match item {
            ElementId::TextFrame(id) => Some(id),
            _ => None,
        })
}

/// What a relink did (sheet ADR 543).
#[derive(Debug, Default)]
pub(crate) struct Relinked {
    /// What shows the document's workbook now.
    pub items: Vec<ElementId>,
    /// What stays as it is: the workbook does not have what it shows.
    pub left: Vec<(ElementId, Former)>,
}

/// Let what the pages show of a workbook the document had before show the one
/// it has now: the same cells of the sheet with the same name, the chart with
/// the same number on it. All of it, or the `named` items.
pub(crate) fn relink(doc: &mut DocSession, named: Option<&[ElementId]>) -> Answer<Relinked> {
    let done = live::read(doc, |doc, live| {
        let session = &mut live.book.session;
        let model = doc.model().map_err(failed)?;
        let placed = place::found(model);
        let is = |f: &Stamped, id: &ElementId| f.element() == id || f.item.element == *id;
        for id in named.into_iter().flatten() {
            let mut shows = placed.iter().filter(|f| is(f, id));
            if !shows.any(|f| Binding::parse(&f.item.value).is_some()) {
                let what = Address::from(id.clone());
                return Err(invalid(format!("{what} shows nothing of a workbook")));
            }
        }
        let asked = |f: &Stamped| named.is_none_or(|ids| ids.iter().any(|id| is(f, id)));
        let mut before = HashSet::new();
        let mut done = Relinked::default();
        for f in &placed {
            let Some(binding) = Binding::parse(&f.item.value) else {
                continue;
            };
            let Some(former) = session.former(&binding) else {
                before.insert(f.element().clone());
                continue;
            };
            let there = done.left.iter().any(|(id, _)| id == f.element());
            if asked(f) && !former.there && !there {
                done.left.push((f.element().clone(), former));
            }
        }
        let page = Page::of(model, session, |session, f, b| {
            asked(f) && session.former(b).is_some_and(|former| former.there)
        });
        page.refresh(doc, session, &Written::default())
            .map_err(failed)?;
        for f in place::found(doc.model().map_err(failed)?) {
            let shown = Binding::parse(&f.item.value).is_some_and(|b| session.is_shown_by(&b));
            if shown && before.insert(f.element().clone()) {
                done.items.push(f.element().clone());
            }
        }
        live::settle_with(doc, live).map_err(failed)?;
        Ok(done)
    })?;
    done.ok_or_else(|| failed(NO_WORKBOOK_OPEN))
}

/// What the document has of the swatches and colour groups a write names.
pub(crate) fn style_refs(doc: &DocSession, needs: &Needs) -> Answer<StyleRefs> {
    let model = doc.model().map_err(failed)?;
    let swatch = |id: &String| {
        let shown = model.color_preview(id)?;
        let model = shown.model.to_lowercase();
        let kind = if model.contains("spot") {
            "spot"
        } else if model.contains("lab") {
            "lab"
        } else if shown.cmyk.is_some() {
            "cmyk"
        } else {
            "rgb"
        };
        Some(DocSwatchArg {
            id: id.clone(),
            model: kind.into(),
            fallback_rgb: shown.rgb_hex.to_uppercase(),
        })
    };
    let groups = model.color_groups();
    let group = |id: &String| {
        let group = groups.iter().find(|g| g.self_id == *id)?;
        let swatches: Vec<_> = group.members.iter().filter_map(swatch).collect();
        (!swatches.is_empty()).then(|| (id.clone(), swatches))
    };
    Ok(StyleRefs {
        swatches: (needs.swatches.iter())
            .filter_map(|id| Some((id.clone(), swatch(id)?)))
            .collect(),
        groups: needs.groups.iter().filter_map(group).collect(),
    })
}
