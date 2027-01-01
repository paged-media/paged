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

//! A placement, a refresh, a replacement and a pagination, each as one batch:
//! one undo step, and nothing on the page when the engine refuses it.
//!
//! The cells' text formatting stands apart ([`Batch::styles`]). It is the one
//! part that can name something of the document's own (a style the workbook
//! remembers and the document has lost), so a caller whose batch is refused
//! may apply the rest without it.

use std::collections::HashSet;

use dml_native::ops::{set, text, KnownIds, TableRef};
use paged_mutate::PropertyPath;
use paged_wire::{ElementId, Mutation, PageId};
use serde::Deserialize;

use super::art::{art_mark, bar_ops, diagonal_ops, marked, picture_ops, Place};
use super::binding::{Binding, Bounds, Chain, ChainTable, Sizing, TableRecord, BINDING_KEY};
use super::cell_text::{
    cells_to_realign, cells_to_restyle, character_ops, has_character_formats, paragraph_ops,
};
use super::chart::outline_ops;
use super::content::PageContent;
use super::edits::{carry, Edit, Outcome, Standing};
use super::layout::MAX_HEIGHT_PT;
use super::measure::Sizes;
use super::orientation::{needs_styles, rotation_ops};
use super::palette::text_colors;
use super::refresh::refresh;
use super::shapes::{shape_ops, Over, PlacedShape};
use super::table::{insert_op, mint_ops, pour_ops};

/// The ids the document holds, read before the batch: its colours and
/// gradients, its cell styles. Left out, they could not be read, and nothing
/// of the kind is made: the engine refuses a second of the same id, and with
/// it the whole batch.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Known {
    pub colors: Option<HashSet<String>>,
    pub cell_styles: Option<HashSet<String>>,
}

impl Known {
    fn colors(&self) -> KnownIds<'_> {
        self.colors.as_ref()
    }
}

/// What to apply together (see the module's note).
#[derive(Clone, Debug, Default)]
pub struct Batch {
    pub ops: Vec<Mutation>,
    pub styles: Vec<Mutation>,
    /// The mark in the record of each table placed or refreshed
    /// ([`TableRecord::drawn`]).
    pub marks: Vec<Option<String>>,
    /// What becomes of the texts the document typed into the tables.
    pub outcome: Outcome,
}

impl Batch {
    /// Each swatch and style made once: two tables of one batch may ask for
    /// the same, and the engine refuses a second of an id.
    pub fn once_each(mut self) -> Self {
        let mut seen: HashSet<(String, Option<PropertyPath>)> = HashSet::new();
        let mut first = |op: &Mutation| {
            let (id, path) = match op {
                Mutation::CreateSwatch { spec } => (spec.self_id.clone(), None),
                Mutation::CreateGradient { spec } => (spec.self_id.clone(), None),
                Mutation::CreateCellStyle { self_id, .. } => (self_id.clone(), None),
                Mutation::SetStyleProperty { style_id, path, .. } => {
                    (Some(style_id.clone()), Some(*path))
                }
                _ => return true,
            };
            id.is_none_or(|id| seen.insert((id, path)))
        };
        self.ops.retain(&mut first);
        self.styles.retain(&mut first);
        self
    }

    /// All of it, as one batch.
    pub fn all(self) -> Vec<Mutation> {
        let Batch {
            mut ops, styles, ..
        } = self.once_each();
        ops.extend(styles);
        ops
    }

    /// Whether it writes the binding of `frame`.
    pub(crate) fn stamps(&self, frame: &str) -> bool {
        self.ops.iter().any(|op| {
            matches!(op, Mutation::SetPluginMetadata { element_id: ElementId::TextFrame(id), .. }
                if id == frame)
        })
    }
}

/// A new table in a frame of its own.
#[derive(Clone, Debug)]
pub struct NewTable {
    pub content: PageContent,
    /// The sheet, the range and how it is shown.
    pub binding: Binding,
    pub sheet: u16,
    pub page: PageId,
    pub page_origin: (f64, f64),
    pub bounds: Bounds,
    /// The box is as tall as the table needs; otherwise it is kept.
    pub fit_height: bool,
    pub sizes: Sizes,
}

impl NewTable {
    /// The frame's box: as tall as its table where it is fitted, and as wide
    /// as columns widened for their text make it.
    pub fn frame(&self) -> Bounds {
        let [top, left, mut bottom, mut right] = self.bounds;
        if self.fit_height && self.binding.sizing != Sizing::Flow {
            bottom = top + self.sizes.height.min(MAX_HEIGHT_PT);
        }
        if self.binding.sizing.sheet_sized() {
            right = right.max(left + self.sizes.width());
        }
        [top, left, bottom, right]
    }
}

/// Put each table `gap` pt under the one before, at its left edge and on its
/// page (the areas of a print range).
pub fn stack(tables: &mut [NewTable], gap: f64) {
    for i in 1..tables.len() {
        let (page, page_origin) = (tables[i - 1].page.clone(), tables[i - 1].page_origin);
        let [_, left, bottom, _] = tables[i - 1].frame();
        let t = &mut tables[i];
        let [t0, l0, b0, r0] = t.bounds;
        let top = bottom + gap;
        t.bounds = [top, left, top + (b0 - t0), left + (r0 - l0)];
        (t.page, t.page_origin) = (page, page_origin);
    }
}

/// The handles of the `i`th table of a placement: its frame, itself.
pub fn handles(i: usize) -> (String, String) {
    (format!("f{i}"), format!("t{i}"))
}

/// Place tables, each in its frame: the binding, the table, its cells, what
/// is drawn with it. A table's ids do not exist yet, so its binding names
/// none; a later session reads them off the page.
pub fn place(tables: &[NewTable], known: &Known) -> Batch {
    let mut batch = Batch::default();
    for (i, t) in tables.iter().enumerate() {
        let (frame, table) = handles(i);
        let frame_id = ElementId::TextFrame(format!("$h:{frame}"));
        let story = format!("$h:{frame}");
        let bounds = t.frame();
        let [top, left, bottom, right] = bounds.map(|v| v as f32);
        let art = drawn(
            &t.content,
            &t.sizes.widths,
            &Place {
                page: t.page.clone(),
                top: bounds[0],
                left: bounds[1],
                page_origin: t.page_origin,
            },
            known,
            &Over {
                sheet: Some(t.sheet),
                workbook: t.binding.workbook,
                ..Over::default()
            },
        );
        batch.marks.push(art.mark.clone());
        let binding = Binding {
            table: Some(TableRecord {
                drawn: art.mark,
                ..table_record(None, &t.content, &t.sizes.widths)
            }),
            ..t.binding.clone()
        };
        batch.ops.extend([
            Mutation::InsertTextFrame {
                page_id: t.page.clone(),
                bounds: (top, left, bottom, right),
            },
            Mutation::BindCreated { handle: frame },
            frame_height_op(&story, t.binding.sizing),
            stamp(frame_id, &binding),
            insert_op(&t.content, &story, &t.sizes.widths),
            Mutation::BindCreated {
                handle: table.clone(),
            },
        ]);
        let table = format!("$h:{table}");
        fill(
            &mut batch,
            &t.content,
            &TableRef::new(&table, &table),
            known,
        );
        batch.ops.extend(art.ops);
    }
    batch
}

/// How a frame takes its table's height: it grows with it, or lets it go on
/// over pages the engine adds after its own (sheet ADR 536). The engine's
/// layout has the last word: other faces than those measured need other rows.
fn frame_height_op(frame: &str, sizing: Sizing) -> Mutation {
    match sizing {
        Sizing::Flow => Mutation::SetFlowGrowRule {
            story_id: frame.into(),
            grow: true,
            max_pages: None,
            copy_frame_options: Some(false),
            master: None,
            first_master: None,
            even_master: None,
            section_start: None,
        },
        _ => set(
            &ElementId::TextFrame(frame.into()),
            PropertyPath::TextFrameAutoSizing,
            text("HeightOnly"),
        ),
    }
}

/// Everything in a fresh table.
fn fill(batch: &mut Batch, content: &PageContent, table: &TableRef, known: &Known) {
    batch.ops.extend(pour_ops(content, table, known.colors()));
    let s = &mut batch.styles;
    if has_character_formats(content) {
        s.extend(text_colors(content).mint(known.colors()));
    }
    s.extend(character_ops(content, table, None));
    s.extend(paragraph_ops(content, table, None));
    s.extend(rotation_ops(content, table, known.cell_styles.as_ref()));
}

/// What is drawn with a table.
#[derive(Default)]
struct Art {
    ops: Vec<Mutation>,
    /// What a refresh draws again carries this; the shapes, which it keeps,
    /// have their own. None when nothing of the kind is drawn.
    mark: Option<String>,
}

/// Everything drawn with a table: bars, icons and sparklines, diagonal
/// borders, shapes, pictures.
fn drawn(content: &PageContent, widths: &[f64], at: &Place, known: &Known, over: &Over) -> Art {
    let colors = known.colors();
    let mut ops = bar_ops(content, widths, at, colors);
    let (cols, rows) = (content.col_pos(), content.row_pos());
    let on = content.columns_on_page(widths);
    let tops = content.row_tops();
    for s in &content.sparklines {
        if let (Some(&c), Some(&r)) = (cols.get(&s.col), rows.get(&s.row)) {
            let cell = Place {
                top: at.top + tops[r],
                left: at.left + on[c].x,
                ..at.clone()
            };
            ops.extend(outline_ops(&s.prims, &cell, colors));
        }
    }
    ops.extend(diagonal_ops(content, widths, at));
    let pictures = picture_ops(content, widths, at, colors);
    let shapes = shape_ops(content, widths, at, colors, over);
    if ops.is_empty() && pictures.is_empty() {
        return Art {
            ops: shapes,
            mark: None,
        };
    }
    let mark = art_mark(content, at);
    let mut ops = marked(&mark, ops);
    ops.extend(shapes);
    ops.extend(marked(&mark, pictures));
    Art {
        ops,
        mark: Some(mark),
    }
}

/// What a binding records of a table: the content and the widths it shows,
/// and its story and id once they exist.
pub fn table_record(
    ids: Option<(&str, &str)>,
    content: &PageContent,
    widths: &[f64],
) -> TableRecord {
    TableRecord {
        story_id: ids.map(|(s, _)| s.into()),
        table_id: ids.map(|(_, t)| t.into()),
        hash: content.hash(),
        widths: widths.to_vec(),
        drawn: None,
    }
}

/// Write a frame's binding.
pub fn stamp(frame: ElementId, binding: &Binding) -> Mutation {
    Mutation::SetPluginMetadata {
        element_id: frame,
        key: BINDING_KEY.into(),
        value: Some(binding.value()),
        caller: None,
    }
}

/// What a table shows, and its columns' widths.
pub type ShownTable = (PageContent, Vec<f64>);

/// A placed table as the document has it.
#[derive(Clone, Debug)]
pub struct PlacedTable {
    pub frame: String,
    pub story: String,
    pub table: String,
    pub sheet: u16,
    /// Where its frame stands; none when that could not be read, and nothing
    /// is drawn with the table.
    pub at: Option<Place>,
    pub stands: Standing,
    /// The items drawn with it, which a refresh draws again.
    pub art: Vec<String>,
    /// Its shapes, which a refresh keeps (sheet ADR 530).
    pub shapes: Vec<PlacedShape>,
}

impl PlacedTable {
    /// Take away what was drawn with the table and draw it again, of the
    /// workbook with the number `workbook`.
    fn redraw(
        &self,
        content: &PageContent,
        widths: &[f64],
        known: &Known,
        workbook: Option<u32>,
    ) -> Art {
        let over = Over {
            placed: &self.shapes,
            table: Some(&self.frame),
            sheet: Some(self.sheet),
            workbook,
        };
        let gone = self.art.iter().map(|id| Mutation::DeleteFrame {
            frame_id: id.clone(),
            with_story: false,
        });
        let at = self.at.as_ref();
        let art = at.map(|at| drawn(content, widths, at, known, &over));
        let Art { ops, mark } = art.unwrap_or_default();
        Art {
            ops: gone.chain(ops).collect(),
            mark,
        }
    }

    fn frame_id(&self) -> ElementId {
        ElementId::TextFrame(self.frame.clone())
    }

    /// Take the frame off the page with all that was drawn over it.
    pub fn remove(&self) -> Mutation {
        let art = self.art.iter().cloned().map(ElementId::Polygon);
        let shapes = self.shapes.iter().flat_map(|s| s.items.iter().cloned());
        Mutation::DeleteItems {
            items: art.chain(shapes).chain([self.frame_id()]).collect(),
        }
    }

    /// Show `next`, with `binding` on the frame: on the same table, which
    /// keeps what the document gave it (its ids, bands, formatting), or on a
    /// new one when nobody knows what this one shows.
    pub fn refresh(
        &self,
        next: &PageContent,
        widths: &[f64],
        binding: &Binding,
        known: &Known,
    ) -> Batch {
        let Some((wrote, was_widths)) = &self.stands.wrote else {
            return self.replace(next, widths, binding, known);
        };
        let table = table_ref(&self.story, &self.table, &self.stands);
        let said = carry(&[(wrote, &self.stands.edits)], &[next]);
        let (was, now) = (&said.before[0], &said.after[0]);
        let mut batch = change(was, was_widths, now, widths, &table, known);
        batch.outcome = said.outcome;
        let art = self.redraw(next, widths, known, binding.workbook);
        batch.ops.extend(art.ops);
        batch.marks.push(art.mark.clone());
        let binding = Binding {
            table: Some(TableRecord {
                drawn: art.mark,
                ..table_record(Some((&self.story, &self.table)), next, widths)
            }),
            ..binding.clone()
        };
        batch.ops.push(stamp(self.frame_id(), &binding));
        batch
    }

    /// Put a new table (handle `t0`) in place of this one, in its frame. What
    /// the document itself added to the old one goes with it.
    fn replace(
        &self,
        next: &PageContent,
        widths: &[f64],
        binding: &Binding,
        known: &Known,
    ) -> Batch {
        let (_, handle) = handles(0);
        let table = format!("$h:{handle}");
        let mut batch = Batch {
            ops: vec![
                Mutation::DeleteTable {
                    story_id: self.story.clone(),
                    table_id: self.table.clone(),
                },
                insert_op(next, &self.story, widths),
                Mutation::BindCreated { handle },
            ],
            outcome: anew([&self.stands]),
            ..Batch::default()
        };
        fill(&mut batch, next, &TableRef::new(&self.story, &table), known);
        let art = self.redraw(next, widths, known, binding.workbook);
        batch.ops.extend(art.ops);
        batch.marks.push(art.mark.clone());
        let binding = Binding {
            table: Some(TableRecord {
                drawn: art.mark,
                ..table_record(None, next, widths)
            }),
            ..binding.clone()
        };
        batch.ops.push(stamp(self.frame_id(), &binding));
        batch
    }
}

/// A table of the document, below the header band the document gave it.
fn table_ref<'a>(story: &'a str, table: &'a str, stands: &Standing) -> TableRef<'a> {
    TableRef {
        first_row: stands.header_rows,
        ..TableRef::new(story, table)
    }
}

/// New tables take the place of these: nothing of the document's stays.
fn anew<'a>(tables: impl IntoIterator<Item = &'a Standing>) -> Outcome {
    let mut out = Outcome::default();
    for t in tables {
        out.replaced.extend(t.edits.iter().cloned());
        out.reshaped |= t.reshaped;
    }
    out
}

/// What turns `prev` into `next` on a table; nothing when they are the same.
fn change(
    prev: &PageContent,
    prev_widths: &[f64],
    next: &PageContent,
    widths: &[f64],
    table: &TableRef,
    known: &Known,
) -> Batch {
    let mut batch = Batch::default();
    if prev == next && prev_widths == widths {
        return batch;
    }
    let r = refresh(prev, next, table, prev_widths, widths);
    batch.ops = r.structure;
    batch.ops.extend(r.text);
    batch.ops.extend(mint_ops(next, known.colors()));
    batch.ops.extend(r.decor);
    let restyle = cells_to_restyle(prev, next);
    let s = &mut batch.styles;
    if !restyle.is_empty() {
        if has_character_formats(next) {
            s.extend(text_colors(next).mint(known.colors()));
        }
        s.extend(character_ops(next, table, Some(&restyle)));
    }
    let realign = cells_to_realign(prev, next);
    if !realign.is_empty() {
        s.extend(paragraph_ops(next, table, Some(&realign)));
    }
    if needs_styles(next) && prev.cells.styles != next.cells.styles {
        s.extend(rotation_ops(next, table, known.cell_styles.as_ref()));
    }
    batch
}

/// A range over a chain of frames (sheet ADR 522): a table per frame, one
/// after the other in the chain's story.
#[derive(Clone, Debug)]
pub struct ChainRequest<'a> {
    pub story: &'a str,
    /// The chain's first frame, which carries the record.
    pub head: &'a str,
    /// Sheet and areas; the record is added to it.
    pub binding: &'a Binding,
    pub areas: &'a [String],
    pub repeat_header_rows: u32,
    /// What each frame shows, and its columns' widths.
    pub pages: &'a [ShownTable],
    /// The chain's tables now, in story order.
    pub tables: &'a [(String, Standing)],
}

impl ChainRequest<'_> {
    /// The binding of the chain's first frame once its tables have the ids
    /// `tables`.
    pub fn record(&self, tables: &[String]) -> Binding {
        Binding {
            chain: Some(Chain {
                areas: (self.areas.len() > 1).then(|| self.areas.to_vec()),
                repeat_header_rows: self.repeat_header_rows,
                tables: self
                    .pages
                    .iter()
                    .zip(tables)
                    .map(|((content, widths), id)| ChainTable {
                        table_id: id.clone(),
                        hash: content.hash(),
                        widths: widths.clone(),
                    })
                    .collect(),
            }),
            ..self.binding.clone()
        }
    }
}

/// A chain's new tables in a batch: the handle of the `i`th page's.
pub fn chain_handle(i: usize) -> String {
    format!("c{i}")
}

/// Bring a chain up to date: a table a page has is refreshed, one it lacks is
/// added, one no page needs is taken away. A table whose content is not
/// known sends all of them away, and the range is laid out anew. The record
/// is in the batch unless a table is new, whose id it must name: the caller
/// then writes [`ChainRequest::record`] into the same undo step.
pub fn paginate(chain: &ChainRequest, known: &Known) -> Batch {
    let mut batch = Batch::default();
    let delete = |id: &String| Mutation::DeleteTable {
        story_id: chain.story.into(),
        table_id: id.clone(),
    };
    let mut owned = chain.tables;
    let reshaped = |(_, t): &(String, Standing)| t.wrote.is_none();
    if owned.iter().any(reshaped) {
        batch.outcome = anew(owned.iter().map(|(_, t)| t));
        batch.ops.extend(owned.iter().map(|(id, _)| delete(id)));
        owned = &[];
    }
    let wrote = owned
        .iter()
        .filter_map(|(id, t)| Some((id, t, t.wrote.as_ref()?)));
    let wrote: Vec<_> = wrote.collect();
    let before: Vec<(&PageContent, &[Edit])> =
        wrote.iter().map(|(_, t, (c, _))| (c, &*t.edits)).collect();
    let after: Vec<&PageContent> = chain.pages.iter().map(|(c, _)| c).collect();
    let said = carry(&before, &after);
    let pages = said.after.iter().zip(chain.pages.iter().map(|(_, w)| w));
    for (i, (page, widths)) in pages.enumerate() {
        if let Some((id, stands, (_, was_widths))) = wrote.get(i) {
            let table = table_ref(chain.story, id, stands);
            let c = change(&said.before[i], was_widths, page, widths, &table, known);
            batch.ops.extend(c.ops);
            batch.styles.extend(c.styles);
            continue;
        }
        let handle = chain_handle(i);
        batch.ops.push(insert_op(page, chain.story, widths));
        batch.ops.push(Mutation::BindCreated {
            handle: handle.clone(),
        });
        let table = format!("$h:{handle}");
        fill(&mut batch, page, &TableRef::new(chain.story, &table), known);
    }
    if !owned.is_empty() {
        batch.outcome = said.outcome;
    }
    let spare = owned.iter().skip(chain.pages.len());
    batch.ops.extend(spare.map(|(id, _)| delete(id)));
    if owned.len() >= chain.pages.len() {
        let ids: Vec<String> = owned.iter().map(|(id, _)| id.clone()).collect();
        batch.ops.push(stamp(
            ElementId::TextFrame(chain.head.into()),
            &chain.record(&ids),
        ));
    }
    batch
}
