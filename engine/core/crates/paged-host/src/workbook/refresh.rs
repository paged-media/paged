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

//! What the pages show of a workbook, brought up to date with it (engine ADR
//! 1540): placed tables, ranges over a chain of frames and charts.
//!
//! The rules are the page modules' of `sheet-file`, the ones the editor's
//! refresh follows; this module finds what is placed, asks them, and applies
//! what they answer. It reads the pages before the workbook changes: what a
//! table shows is then what the workbook says of it, unless the document kept
//! it.

use paged_canvas::channel::{ElementGeometryItem, Mutation, PageSummary};
use paged_canvas::CanvasModel;
use paged_mutate::{PropertyPath, Value};
use paged_wire::{ElementId, PageId};
use sheet_file::objects::Written;
use sheet_file::page::art::{losses, marked_items, Place};
use sheet_file::page::binding::{chart_index, Binding, Bounds, Sizing, TableRecord};
use sheet_file::page::content::PageContent;
use sheet_file::page::edits::{CellNow, Outcome, Standing, TableNow};
use sheet_file::page::json::js_json;
use sheet_file::page::layout::follow;
use sheet_file::page::measure::Sizes;
use sheet_file::page::place::{
    chain_handle, paginate, place, stamp, Batch, ChainRequest, NewTable, PlacedTable, ShownTable,
};
use sheet_file::page::shapes::{placed_shapes, StampedItem};
use sheet_file::session::{FrameBoxArg, PaginateOptionsArg, SheetSession};

use super::live::mutate;
use super::place::{self, content_version, known, measured, Placing, Stamped};
use super::{engine, parts};
use crate::error::Result;
use crate::session::{DocSession, Notice};

/// How much (pt) wider than its table a frame may be and count as its own.
const SAME_WIDTH_PT: f64 = 0.5;

/// What the pages show of a workbook.
pub(super) struct Page {
    tables: Vec<Table>,
    chains: Vec<Chain>,
    charts: Vec<Chart>,
}

/// A range in a frame.
struct Table {
    frame: String,
    binding: Binding,
    sheet: u16,
    /// What it shows; none when nobody knows.
    shown: Option<ShownTable>,
    /// The frames a window fills.
    boxes: Vec<FrameBoxArg>,
}

/// A range over a chain of frames.
pub(super) struct Chain {
    /// The first frame, which carries the binding.
    pub head: String,
    pub binding: Binding,
    pub sheet: u16,
    pub story: String,
    /// The tables the story has of it, and what the workbook wrote into each
    /// where that is known.
    pub tables: Vec<(String, Option<ShownTable>)>,
}

/// A chart, drawn.
struct Chart {
    index: u32,
    items: Vec<ElementId>,
    binding: Binding,
    page: PageId,
    /// Its box where it stands now.
    bounds: Bounds,
    /// What it was drawn from; none for a chart of another workbook.
    geometry: Option<String>,
}

/// Where a frame stands.
pub(super) struct At {
    page: PageId,
    bounds: Bounds,
    transform: Option<[f64; 6]>,
    page_origin: (f64, f64),
    pub story: Option<String>,
}

pub(super) fn at(model: &CanvasModel, item: &ElementId) -> Option<At> {
    let found = model.element_geometry(std::slice::from_ref(item));
    let g: ElementGeometryItem = found.into_iter().next()?;
    let mut transform = g.item_transform.map(|m| m.map(f64::from));
    let (page, origin) = match g.page_id {
        Some(page) => (page, g.page_origin),
        // More of it is off the page than on: it stands where it does from
        // the first page of its spread, whose coordinates it does not have.
        None => {
            let pages = model.pages();
            let of = |p: &&PageSummary| p.spread_id.is_some() && p.spread_id == g.spread_id;
            let first = pages.iter().find(of)?;
            let [x, y] = first.page_origin.unwrap_or_default().map(f64::from);
            let [a, b, c, d, tx, ty] = transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
            transform = Some([a, b, c, d, tx - x, ty - y]);
            (PageId(first.self_id.clone()), first.page_origin)
        }
    };
    let [x, y] = origin.unwrap_or_default().map(f64::from);
    Some(At {
        page,
        bounds: g.bounds.map(f64::from),
        transform,
        page_origin: (x, y),
        story: g.story_id,
    })
}

impl At {
    /// The outline on the page, carried through the transform.
    fn outline(&self) -> Bounds {
        let [top, left, bottom, right] = self.bounds;
        let [a, b, c, d, tx, ty] = self.transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
        let corners = [(left, top), (right, top), (left, bottom), (right, bottom)];
        let on_page = corners.map(|(x, y)| (a * x + c * y + tx, b * x + d * y + ty));
        let least = |of: fn(&(f64, f64)) -> f64| on_page.iter().map(of).fold(f64::MAX, f64::min);
        let most = |of: fn(&(f64, f64)) -> f64| on_page.iter().map(of).fold(f64::MIN, f64::max);
        [least(|p| p.1), least(|p| p.0), most(|p| p.1), most(|p| p.0)]
    }

    fn frame_box(&self) -> FrameBoxArg {
        let [top, left, bottom, right] = self.bounds;
        FrameBoxArg {
            width_pt: right - left,
            height_pt: bottom - top,
        }
    }
}

pub(super) fn text_frame(id: &str) -> ElementId {
    ElementId::TextFrame(id.into())
}

/// The tables of a story.
fn tables<'a>(
    model: &'a CanvasModel,
    story: &str,
) -> impl Iterator<Item = &'a paged_model::Table> + use<'a> {
    let stories = &model.scene().stories;
    let story = stories.iter().find(|s| s.self_id == story);
    let paragraphs = story.into_iter().flat_map(|s| &s.story.paragraphs);
    paragraphs.filter_map(|p| p.table.as_ref())
}

/// The table a frame shows: the recorded one, or the first of its story.
fn table_in<'a>(
    model: &'a CanvasModel,
    story: &str,
    record: &TableRecord,
) -> Option<&'a paged_model::Table> {
    let recorded = record.table_id.as_deref();
    tables(model, story)
        .find(|t| recorded.is_some() && t.self_id.as_deref() == recorded)
        .or_else(|| tables(model, story).next())
}

/// A table as the document has it.
fn now(table: &paged_model::Table) -> TableNow {
    let (header, footer) = (table.header_row_count, table.footer_row_count);
    let cells = table.cells.iter().filter_map(|cell| {
        let (column, row) = cell.coords()?;
        Some(CellNow {
            row: row as usize,
            column: column as usize,
            text: cell.plain_text(),
        })
    });
    TableNow {
        rows: (header + table.body_row_count + footer) as usize,
        columns: table.column_count as usize,
        header_rows: header as usize,
        footer_rows: footer as usize,
        cells: cells.collect(),
    }
}

/// Say what became of the texts someone typed into the tables at `place`.
fn say_edits(doc: &mut DocSession, place: &str, outcome: &Outcome) {
    let quoted = |edits: &[sheet_file::page::edits::Edit]| -> String {
        let text = |t: &str| t.replace('\n', " ");
        let said = edits.iter().take(3).map(|e| match e.text.as_str() {
            "" => format!("“{}” deleted", text(&e.was)),
            t => format!("“{}”", text(t)),
        });
        let more = edits.len().saturating_sub(3);
        let more = (more > 0).then(|| format!("{more} more"));
        said.chain(more).collect::<Vec<_>>().join(", ")
    };
    let mut say = |message: String| {
        doc.notice(Notice::FileLoss {
            format: "xlsx",
            message,
        });
    };
    if outcome.reshaped {
        say(format!(
            "{place}: the table had other rows or columns than the workbook's, so a new one took its place"
        ));
    }
    if !outcome.replaced.is_empty() {
        let texts = quoted(&outcome.replaced);
        say(format!(
            "{place}: changed on the page and now replaced by the workbook: {texts}"
        ));
    }
    if !outcome.kept.is_empty() {
        let texts = quoted(&outcome.kept);
        say(format!(
            "{place}: changed on the page and kept, for the workbook's value there is the same: {texts}"
        ));
    }
}

/// Whether a frame takes its height from its text.
fn grows(model: &CanvasModel, frame: &str) -> bool {
    let props = model.element_properties(&text_frame(frame));
    let entries = props.into_iter().flat_map(|p| p.entries);
    let mut sizing = entries.filter(|e| e.path == PropertyPath::TextFrameAutoSizing);
    matches!(sizing.next().and_then(|e| e.value), Some(Value::Text(t)) if t.contains("Height"))
}

/// The boxes a window fills: those of all frames its story runs through, or
/// of its own. A frame as wide as its table was not resized, and shows what
/// it showed: its box is its content's, for the engine may lay rows out
/// taller than the workbook has them.
fn window_boxes(
    model: &CanvasModel,
    frame: &str,
    here: &At,
    shown: Option<&ShownTable>,
) -> Vec<FrameBoxArg> {
    let story = here.story.as_deref();
    let chain = story.map(|s| model.frame_chain(s)).unwrap_or_default();
    if chain.len() > 1 {
        let boxes = chain.iter().filter_map(|link| {
            let there = at(model, &text_frame(&link.frame_id))?;
            Some(there.frame_box())
        });
        return boxes.collect();
    }
    let mut own = here.frame_box();
    if let Some((content, widths)) = shown {
        let fitting = place::box_of(content);
        if (own.width_pt - widths.iter().sum::<f64>()).abs() <= SAME_WIDTH_PT {
            own.width_pt = fitting.width_pt;
        }
        if grows(model, frame) {
            own.height_pt = fitting.height_pt;
        }
    }
    vec![own]
}

/// What a frame with `binding` shows of the workbook as it is, and the cells
/// a window covers. A window gives up `trim` pt of its boxes.
fn content_of(
    s: &SheetSession,
    sheet: u16,
    binding: &Binding,
    boxes: &[FrameBoxArg],
    trim: f64,
) -> Result<(PageContent, Option<String>)> {
    let sized = boxes.iter().all(|b| b.width_pt > 0.0 && b.height_pt > 0.0);
    let first = (binding.view.first())
        .filter(|_| binding.sizing == Sizing::Window && !boxes.is_empty() && sized);
    if let Some(first) = first {
        let window = s.placed_window(sheet, first, boxes, trim, binding.print);
        let window = window.map_err(engine)?;
        return Ok((window.content, window.range));
    }
    let content = s.placed_range(sheet, &binding.range, binding.sizing, binding.print);
    Ok((content.map_err(engine)?, None))
}

fn size(b: &Bounds) -> (f64, f64) {
    (b[3] - b[1], b[2] - b[0])
}

impl Table {
    fn read(
        model: &CanvasModel,
        s: &mut SheetSession,
        frame: &str,
        binding: Binding,
        sheet: u16,
    ) -> Option<Table> {
        let record = binding.table.clone()?;
        let here = at(model, &text_frame(frame))?;
        let kept = parts::recall(model, &record.hash);
        let mut shown = kept.map(|content| (content, record.widths.clone()));
        let boxes = window_boxes(model, frame, &here, shown.as_ref());
        if shown.is_none() {
            let recorded =
                |now: &Option<PageContent>| now.as_ref().is_some_and(|c| c.hash() == record.hash);
            let now = s.as_shown(
                |s| {
                    let now = content_of(s, sheet, &binding, &boxes, 0.0).ok();
                    now.map(|(content, _)| content)
                },
                recorded,
            );
            let now = Some(now).filter(recorded).flatten();
            shown = now.map(|content| (content, record.widths));
        }
        Some(Table {
            frame: frame.into(),
            binding,
            sheet,
            shown,
            boxes,
        })
    }

    /// Show the workbook as it is now, whose sheet is called `name`.
    fn refresh(mut self, doc: &mut DocSession, s: &SheetSession, name: &str) -> Result<()> {
        let mut trim = 0.0;
        loop {
            let model = doc.model()?;
            let (next, range) = content_of(s, self.sheet, &self.binding, &self.boxes, trim)?;
            let binding = Binding {
                sheet: name.into(),
                range: range.unwrap_or_else(|| self.binding.range.clone()),
                workbook: s.workbook(),
                ..self.binding.clone()
            };
            if self.shown.as_ref().is_some_and(|(was, _)| *was == next) {
                // The same cells under another name.
                if binding != self.binding {
                    let binding = self.naming(model, binding);
                    mutate(doc, vec![stamp(text_frame(&self.frame), &binding)])?;
                }
                return Ok(());
            }
            let binding = Binding {
                content_version: content_version(model) + 1,
                ..binding
            };
            self.say_losses(doc, &next);
            let Some((frame, widths)) = self.apply(doc, &next, &binding)? else {
                return Ok(());
            };
            parts::remember(doc.model_mut()?, &next)?;
            let model = doc.model()?;
            let story = at(model, &text_frame(&frame)).and_then(|a| a.story);
            let chain = story.map(|s| model.frame_chain(&s)).unwrap_or_default();
            // The engine lays rows out taller than the workbook has them
            // where its faces need it: a window then shows one row less.
            let rows = &next.cells.rows;
            let step = rows.last().map_or(0.0, |r| r.height_pt);
            trim += step;
            let room = self.boxes.iter().map(|b| b.height_pt).sum::<f64>()
                - rows.first().map_or(0.0, |r| r.height_pt);
            let overset = binding.sizing == Sizing::Window && chain.iter().any(|l| l.overflow);
            if !overset || rows.len() < 2 || step <= 0.0 || trim >= room {
                return Ok(());
            }
            let stamped = place::stamped(model);
            let now = stamped.iter().find(|i| i.element == text_frame(&frame));
            let Some(now) = now.and_then(|i| Binding::parse(&i.value)) else {
                return Ok(());
            };
            self = Table {
                frame,
                binding: now,
                shown: Some((next, widths)),
                ..self
            };
        }
    }

    /// `binding`, naming the story and the table of the frame: one placed in
    /// one go could not.
    fn naming(&self, model: &CanvasModel, mut binding: Binding) -> Binding {
        let Some(record) = &mut binding.table else {
            return binding;
        };
        let story = at(model, &text_frame(&self.frame)).and_then(|a| a.story);
        let table = story.as_deref().and_then(|s| table_in(model, s, record));
        if let Some(id) = table.and_then(|t| t.self_id.clone()) {
            (record.story_id, record.table_id) = (story, Some(id));
        }
        binding
    }

    /// Say what the page cannot hold of the new content, when it could not
    /// hold it before either nothing is new.
    fn say_losses(&self, doc: &mut DocSession, next: &PageContent) {
        let before = self.shown.as_ref().map(|(was, _)| losses(was));
        for message in losses(next) {
            if !before.as_ref().is_some_and(|b| b.contains(&message)) {
                doc.notice(Notice::FileLoss {
                    format: "xlsx",
                    message,
                });
            }
        }
    }

    /// Write `next` on the page: on the table as it is, where that is known,
    /// else on a new one in its frame, else in a new frame where the old one
    /// stood. The frame then, and the columns' widths.
    fn apply(
        &self,
        doc: &mut DocSession,
        next: &PageContent,
        binding: &Binding,
    ) -> Result<Option<(String, Vec<f64>)>> {
        let model = doc.model()?;
        let Some(record) = &self.binding.table else {
            return Ok(None);
        };
        // A frame that is gone, or has no table any more, shows nothing.
        let Some(here) = at(model, &text_frame(&self.frame)) else {
            return Ok(None);
        };
        let story = here.story.as_deref().unwrap_or_default();
        let Some(table) = table_in(model, story, record) else {
            return Ok(None);
        };
        let Some(id) = table.self_id.clone() else {
            return Ok(None);
        };
        let sizes = Sizes::new(next, &measured(model, next), binding.sizing.sheet_sized());
        let stamped = place::stamped(model);
        let drawn = record.drawn.as_deref();
        let placed = PlacedTable {
            frame: self.frame.clone(),
            story: story.into(),
            table: id,
            sheet: self.sheet,
            stands: Standing::new(self.shown.clone(), &now(table)),
            at: Some(Place::in_frame(
                here.page.clone(),
                here.bounds,
                here.transform,
                here.page_origin,
            )),
            art: drawn.map_or_else(Vec::new, |mark| marked_items(&stamped, mark)),
            shapes: placed_shapes(&stamped, &self.frame, Some(self.sheet)),
        };
        let ids = known(model);
        let widths = sizes.widths.clone();
        let named = format!("{}!{}", binding.sheet, binding.range);
        // On its table; should the engine refuse that, on a new one.
        let mut placed = placed;
        for anew in [false, true] {
            if anew {
                placed.stands.wrote = None;
            }
            let mut batch = placed.refresh(next, &widths, binding, &ids);
            let outcome = std::mem::take(&mut batch.outcome);
            if apply(doc, batch).is_ok() {
                say_edits(doc, &named, &outcome);
                return Ok(Some((self.frame.clone(), widths)));
            }
        }
        let new = NewTable {
            sizes,
            content: next.clone(),
            binding: binding.clone(),
            sheet: self.sheet,
            page: here.page.clone(),
            page_origin: here.page_origin,
            bounds: here.outline(),
            fit_height: false,
        };
        let mut batch = place(std::slice::from_ref(&new), &ids);
        batch.ops.insert(0, placed.remove());
        let made = apply(doc, batch)?;
        let frame = made.into_iter().find_map(|m| match m.element {
            ElementId::TextFrame(id) => Some(id),
            _ => None,
        });
        Ok(frame.map(|frame| (frame, widths)))
    }
}

/// Apply a batch of the page modules, without the text formatting when the
/// document refuses that.
fn apply(doc: &mut DocSession, batch: Batch) -> Result<Vec<paged_canvas::channel::MintedElement>> {
    let mut made = Vec::new();
    Placing::of(batch).apply(|ops| {
        made = mutate(doc, vec![ops])?;
        Ok(())
    })?;
    Ok(made)
}

impl Chain {
    fn read(
        model: &CanvasModel,
        s: &mut SheetSession,
        head: &str,
        binding: Binding,
        sheet: u16,
    ) -> Option<Chain> {
        let record = binding.chain.as_ref()?;
        let story = at(model, &text_frame(head))?.story?;
        let recorded = |pages: &Vec<PageContent>| {
            pages.len() == record.tables.len()
                && (record.tables.iter().zip(pages)).all(|(t, page)| t.hash == page.hash())
        };
        let pages = s.as_shown(
            |s| Self::pages(model, s, &story, &binding, sheet).unwrap_or_default(),
            recorded,
        );
        let current = recorded(&pages);
        let mut pages = pages.into_iter();
        let tables = record.tables.iter().map(|t| {
            let shown = pages.next().filter(|_| current);
            (
                t.table_id.clone(),
                shown.map(|content| (content, t.widths.clone())),
            )
        });
        Some(Chain {
            head: head.into(),
            tables: tables.collect(),
            sheet,
            story,
            binding: binding.clone(),
        })
    }

    /// What each frame of the story shows of the range.
    fn pages(
        model: &CanvasModel,
        s: &SheetSession,
        story: &str,
        binding: &Binding,
        sheet: u16,
    ) -> Result<Vec<PageContent>> {
        let Some(record) = &binding.chain else {
            return Ok(Vec::new());
        };
        let frames = model.frame_chain(story);
        let boxes = frames.iter().filter_map(|link| {
            let there = at(model, &text_frame(&link.frame_id))?;
            Some(there.frame_box())
        });
        let boxes = boxes.collect();
        let options = PaginateOptionsArg {
            repeated_header_rows: Some(record.repeat_header_rows),
            ..PaginateOptionsArg::default()
        };
        let pages = match &record.areas {
            Some(areas) => s.paginate_areas(sheet, areas, boxes, options),
            None => s.paginate(sheet, &binding.range, boxes, options),
        };
        let pages = pages.map_err(engine)?.into_iter();
        Ok(pages.map(|p| p.content.into()).collect())
    }

    pub fn refresh(self, doc: &mut DocSession, s: &SheetSession, name: &str) -> Result<()> {
        let model = doc.model()?;
        let Some(record) = &self.binding.chain else {
            return Ok(());
        };
        let pages = Self::pages(model, s, &self.story, &self.binding, self.sheet)?;
        let pages: Vec<ShownTable> = pages
            .into_iter()
            .map(|content| {
                let widths = Sizes::new(&content, &measured(model, &content), false).widths;
                (content, widths)
            })
            .collect();
        let binding = Binding {
            sheet: name.into(),
            workbook: s.workbook(),
            chain: None,
            ..self.binding.clone()
        };
        let standing = |(id, wrote): &(String, Option<ShownTable>)| {
            let mut tables = tables(model, &self.story);
            let table = tables.find(|t| t.self_id.as_deref() == Some(id));
            let stands = table.map(|t| Standing::new(wrote.clone(), &now(t)));
            (id.clone(), stands.unwrap_or_default())
        };
        let standing: Vec<_> = self.tables.iter().map(standing).collect();
        let known_all = standing.iter().all(|(_, t)| t.wrote.is_some());
        let own = [binding.range.clone()];
        let request = ChainRequest {
            story: &self.story,
            head: &self.head,
            binding: &binding,
            areas: record.areas.as_deref().unwrap_or(&own),
            repeat_header_rows: record.repeat_header_rows,
            pages: &pages,
            tables: &standing,
        };
        let mut batch = paginate(&request, &known(model)).once_each();
        let outcome = std::mem::take(&mut batch.outcome);
        let same = batch.ops.len() + batch.styles.len() == 1;
        let ids: Vec<String> = self.tables.iter().map(|(id, _)| id.clone()).collect();
        if same && request.record(&ids) == self.binding {
            return Ok(());
        }
        let recorded = pages.len() <= self.tables.len() && known_all;
        let made = apply(doc, batch)?;
        say_edits(
            doc,
            &format!("{}!{}", binding.sheet, binding.range),
            &outcome,
        );
        if recorded {
            return Ok(());
        }
        // New tables: the record names their ids.
        let kept = if known_all { ids } else { Vec::new() };
        let table = |i: usize| {
            let handle = chain_handle(i);
            let made = made.iter().find(|m| m.handle.as_ref() == Some(&handle));
            match made.map(|m| &m.element) {
                Some(ElementId::Table { table_id, .. }) => Some(table_id.clone()),
                _ => kept.get(i).cloned(),
            }
        };
        let now: Option<Vec<String>> = (0..pages.len()).map(table).collect();
        let Some(now) = now else {
            return Ok(());
        };
        let record = stamp(text_frame(&self.head), &request.record(&now));
        mutate(doc, vec![record]).map(|_| ())
    }
}

impl Chart {
    fn read(model: &CanvasModel, s: &SheetSession, found: &Stamped, b: Binding) -> Option<Chart> {
        let index = chart_index(&b)?;
        let anchor = &found.item.element;
        let here = at(model, anchor)?;
        let items = found.group.clone().unwrap_or_else(|| vec![anchor.clone()]);
        // Drawn before a binding said where: the outline of what it is.
        let was = b.chart_box.or_else(|| {
            let outlines = items.iter().filter_map(|i| Some(at(model, i)?.outline()));
            outlines.reduce(|a, b| {
                let least = |i: usize| a[i].min(b[i]);
                let most = |i: usize| a[i].max(b[i]);
                [least(0), least(1), most(2), most(3)]
            })
        })?;
        let geometry_at = |b: &Bounds| {
            let (w, h) = size(b);
            s.get_chart_geometry(index, w, h).ok()
        };
        let art = b.art.or_else(|| {
            let geometry = b.chart_box.and_then(|b| geometry_at(&b))?;
            place::draw(model, &geometry, &b, &here.page, here.page_origin, was).art
        });
        // Moved or scaled on the page since it was drawn, its box went along.
        let sizes_itself = matches!(anchor, ElementId::TextFrame(_));
        let moved = art.and_then(|art| follow(was, art, here.outline(), !sizes_itself));
        let bounds = moved.unwrap_or(was);
        Some(Chart {
            index,
            items,
            geometry: geometry_at(&bounds)
                .filter(|_| s.is_shown_by(&b))
                .map(|g| js_json(&g)),
            binding: b,
            page: here.page,
            bounds,
        })
    }

    fn removal(&self) -> Mutation {
        Mutation::DeleteItems {
            items: self.items.clone(),
        }
    }

    fn refresh(&self, doc: &mut DocSession, s: &SheetSession) -> Result<()> {
        let (w, h) = size(&self.bounds);
        let geometry = s.get_chart_geometry(self.index, w, h).map_err(engine)?;
        // A change that does not touch its data, or leaves nothing to draw.
        if self.geometry.as_ref() == Some(&js_json(&geometry)) || geometry.prims.is_empty() {
            return Ok(());
        }
        let model = doc.model()?;
        let binding = Binding {
            chart_box: Some(self.bounds),
            workbook: s.workbook(),
            content_version: content_version(model) + 1,
            ..self.binding.clone()
        };
        let pages = model.pages();
        let page = pages.iter().find(|p| p.self_id == self.page.0);
        let origin = page.map(place::origin).unwrap_or_default();
        let mut drawing = place::draw(model, &geometry, &binding, &self.page, origin, self.bounds);
        drawing.ops.insert(0, self.removal());
        mutate(doc, drawing.ops).map(|_| ())
    }
}

/// The id a sheet has once the sheets `deleted` are gone, one after the other.
fn id_after(mut sheet: u16, deleted: &[u16]) -> Option<u16> {
    for &gone in deleted {
        match sheet.cmp(&gone) {
            std::cmp::Ordering::Equal => return None,
            std::cmp::Ordering::Greater => sheet -= 1,
            std::cmp::Ordering::Less => {}
        }
    }
    Some(sheet)
}

impl Page {
    /// What the pages show of the workbook `s`, before it changes.
    pub fn read(model: &CanvasModel, s: &mut SheetSession) -> Page {
        Self::of(model, s, |s, _, binding| s.is_shown_by(binding))
    }

    /// What the pages show and `ours` takes, by its sheet's name or its
    /// chart's number in the workbook `s`.
    pub fn of(
        model: &CanvasModel,
        s: &mut SheetSession,
        ours: impl Fn(&SheetSession, &Stamped, &Binding) -> bool,
    ) -> Page {
        let sheets = s.list_sheets();
        let mut page = Page {
            tables: Vec::new(),
            chains: Vec::new(),
            charts: Vec::new(),
        };
        let mut groups: Vec<ElementId> = Vec::new();
        for found in place::found(model) {
            let StampedItem { element, value } = &found.item;
            let Some(binding) = Binding::parse(value).filter(|b| ours(s, &found, b)) else {
                continue;
            };
            if chart_index(&binding).is_some() {
                let seen = found.group_id.as_ref().is_some_and(|g| groups.contains(g));
                if !seen && !matches!(element, ElementId::Group(_)) {
                    page.charts.extend(Chart::read(model, s, &found, binding));
                    groups.extend(found.group_id.clone());
                }
                continue;
            }
            let sheet = sheets.iter().find(|x| x.name == binding.sheet);
            let (ElementId::TextFrame(frame), Some(sheet)) = (element, sheet) else {
                continue;
            };
            if binding.chain.is_some() {
                let chain = Chain::read(model, s, frame, binding, sheet.id);
                page.chains.extend(chain);
            } else {
                let table = Table::read(model, s, frame, binding, sheet.id);
                page.tables.extend(table);
            }
        }
        page
    }

    /// The tables a range over the frames of `story` has there.
    pub fn tables_of_chain(self, story: &str) -> Vec<(String, Option<ShownTable>)> {
        let mut chains = self.chains.into_iter();
        let chain = chains.find(|c| c.story == story);
        chain.map(|c| c.tables).unwrap_or_default()
    }

    /// What takes the placed copies of the charts `deleted` off the pages,
    /// and how many there are.
    pub fn without_charts(&self, deleted: &[u32]) -> (Vec<Mutation>, usize) {
        let gone = self.charts.iter().filter(|c| deleted.contains(&c.index));
        let removals: Vec<Mutation> = gone.map(Chart::removal).collect();
        let copies = removals.len();
        (removals, copies)
    }

    /// Show the workbook `s` as it is after `written`. What cannot be brought
    /// up to date stays as it is, and a notice says so.
    pub fn refresh(self, doc: &mut DocSession, s: &SheetSession, written: &Written) -> Result<()> {
        let sheets = s.list_sheets();
        let name_of = |sheet: u16| {
            let sheet = id_after(sheet, &written.deleted_sheets)?;
            let info = sheets.iter().find(|x| x.id == sheet)?;
            Some((sheet, info.name.as_str()))
        };
        let mut stale = Vec::new();
        for mut table in self.tables {
            let Some((sheet, name)) = name_of(table.sheet) else {
                continue;
            };
            table.sheet = sheet;
            let range = format!("{name}!{}", table.binding.range);
            stale.extend(table.refresh(doc, s, name).err().map(|e| (range, e)));
        }
        for chart in &self.charts {
            if !written.deleted_charts.contains(&chart.index) {
                let what = format!("chart {}", chart.index);
                stale.extend(chart.refresh(doc, s).err().map(|e| (what, e)));
            }
        }
        for mut chain in self.chains {
            let Some((sheet, name)) = name_of(chain.sheet) else {
                continue;
            };
            chain.sheet = sheet;
            let range = format!("{name}!{}", chain.binding.range);
            stale.extend(chain.refresh(doc, s, name).err().map(|e| (range, e)));
        }
        for (what, why) in stale {
            doc.notice(Notice::FileLoss {
                format: "xlsx",
                message: format!("the page still shows {what} as it was: {why}"),
            });
        }
        Ok(())
    }
}
