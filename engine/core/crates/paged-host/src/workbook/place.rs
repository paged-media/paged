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

//! What a range or a chart of a workbook writes on a page of a document,
//! worked out from the document as it is.

use std::collections::HashSet;

use paged_canvas::channel::{Mutation, PageSummary, SceneTreeNode};
use paged_canvas::CanvasModel;
use paged_wire::{ElementId, PageId};
use sheet_file::objects;
use sheet_file::page::art::{losses, Place};
use sheet_file::page::binding::{
    range_top_left, Binding, Bounds, Print, Sizing, View, BINDING_KEY,
};
use sheet_file::page::chart::{draw_chart, labels, ChartGeometry, Drawing};
use sheet_file::page::content::PageContent;
use sheet_file::page::layout::{chart_box, flow_box, table_box, PageBox, CHART_SIZE_PT};
use sheet_file::page::measure::{column_texts, Sizes, TextMetrics};
use sheet_file::page::place::{place, stack, Batch, Known, NewTable};
use sheet_file::page::shapes::StampedItem;
use sheet_file::session::FrameBoxArg;

use super::{engine, invalid, parts, Workbook};
use crate::error::{Error, Result};

/// What was placed, for a report.
pub(crate) struct Placed {
    pub items: u32,
    pub notes: Vec<String>,
}

/// Where something goes: at the start of a page, or where a frame with this
/// box stands on it.
pub(super) struct Spot {
    pub page: PageId,
    pub frame: Option<Bounds>,
}

pub(super) enum What {
    Cells(Cells),
    /// The chart with this number in the workbook.
    Chart(u32),
}

/// Ranges of a sheet, each as a table in a frame of its own, one under the
/// other.
#[derive(Default)]
pub(super) struct Cells {
    pub sheet: u16,
    pub ranges: Vec<String>,
    pub print: Print,
    pub size: Size,
    /// The first cell shown (the range's own unless it names one), and
    /// whether the view stays there.
    pub view: Option<objects::View>,
}

/// How large a frame of cells is.
#[derive(Clone, Copy, Default)]
pub(super) enum Size {
    /// As its rows and columns are in the sheet.
    #[default]
    Sheet,
    /// As the text in its cells needs.
    Fit,
    /// This wide and high, in points.
    Box(f64, f64),
}

/// The room (pt) between two frames placed one under the other.
const GAP_PT: f64 = 12.0;

/// A placement: what it writes, and what the document keeps of it.
pub(super) struct Placing {
    ops: Vec<Mutation>,
    /// The cells' text formatting, which a document may refuse (it can name a
    /// style that is gone): the table then stands without it.
    styles: Vec<Mutation>,
    shown: Vec<PageContent>,
    pub notes: Vec<String>,
}

impl Placing {
    /// A batch of the page modules, of which the document keeps nothing.
    pub fn of(batch: Batch) -> Placing {
        let Batch { ops, styles, .. } = batch.once_each();
        Placing {
            ops,
            styles,
            shown: Vec::new(),
            notes: Vec::new(),
        }
    }

    /// Write `op` too, after the rest.
    pub fn also(&mut self, op: Mutation) {
        self.ops.push(op);
    }

    /// Apply it as one step through `mutate`.
    pub fn apply(&mut self, mut mutate: impl FnMut(Mutation) -> Result<()>) -> Result<()> {
        let batch = |ops: Vec<Mutation>| Mutation::Batch { ops, label: None };
        if self.styles.is_empty() {
            return mutate(batch(self.ops.clone()));
        }
        let all = self.ops.iter().chain(&self.styles).cloned().collect();
        let Err(refused) = mutate(batch(all)) else {
            return Ok(());
        };
        mutate(batch(self.ops.clone()))?;
        self.notes
            .push(format!("the cells have no text formatting: {refused}"));
        Ok(())
    }

    /// Keep the workbook and what was placed of it in the document.
    pub fn keep(&self, model: &mut CanvasModel, book: &Workbook) -> Result<()> {
        parts::keep(model, &book.bytes, &book.name, book.session.workbook())?;
        self.remember(model)
    }

    /// Keep what was placed, for the refresh that compares it with the
    /// workbook then.
    pub fn remember(&self, model: &mut CanvasModel) -> Result<()> {
        let mut shown = self.shown.iter();
        shown.try_for_each(|content| parts::remember(model, content))
    }

    /// How many page items it makes.
    pub fn items(&self) -> u32 {
        let made = self.ops.iter().filter(|op| {
            matches!(
                op,
                Mutation::InsertTextFrame { .. }
                    | Mutation::InsertPath { .. }
                    | Mutation::InsertFrame { .. }
            )
        });
        made.count() as u32
    }
}

/// An item that carries the sheet module's metadata.
pub(super) struct Stamped {
    pub item: StampedItem,
    /// The group it stands in, and the items that group is made of.
    pub group_id: Option<ElementId>,
    pub group: Option<Vec<ElementId>>,
}

impl Stamped {
    /// What it is on the page: its group, where it stands in one.
    pub fn element(&self) -> &ElementId {
        self.group_id.as_ref().unwrap_or(&self.item.element)
    }
}

/// The items of the document that carry the sheet module's metadata.
pub(super) fn found(model: &CanvasModel) -> Vec<Stamped> {
    fn walk(nodes: Vec<SceneTreeNode>, group: Option<&ElementId>, out: &mut Vec<Stamped>) {
        let members: Option<Vec<ElementId>> = group.map(|_| {
            let ids = nodes.iter().filter_map(|n| n.id.clone());
            ids.filter(|id| !matches!(id, ElementId::Group(_)))
                .collect()
        });
        for n in nodes {
            let data = n.plugin_metadata.into_iter().flatten();
            let value = data.into_iter().find(|m| m.key == BINDING_KEY);
            if let (Some(element), Some(m)) = (&n.id, value) {
                out.push(Stamped {
                    item: StampedItem {
                        element: element.clone(),
                        value: m.value,
                    },
                    group_id: group.cloned(),
                    group: members.clone(),
                });
            }
            let inner = n.id.as_ref().filter(|id| matches!(id, ElementId::Group(_)));
            walk(n.children, inner, out);
        }
    }
    let mut out = Vec::new();
    walk(model.scene_tree(), None, &mut out);
    out
}

/// [`found`], the items alone.
pub(super) fn stamped(model: &CanvasModel) -> Vec<StampedItem> {
    found(model).into_iter().map(|f| f.item).collect()
}

/// The version of the workbook the document's placements show: a new one
/// shows the same, and the first shows version 1, as the editor counts.
pub(super) fn content_version(model: &CanvasModel) -> u64 {
    let bindings = stamped(model).into_iter();
    let versions = bindings.filter_map(|i| Some(Binding::parse(&i.value)?.content_version));
    versions.max().unwrap_or(1)
}

/// The ids a batch must not make a second time.
pub(super) fn known(model: &CanvasModel) -> Known {
    let swatches = model.swatches().into_iter().map(|s| s.self_id);
    let gradients = model.gradients().into_iter().map(|g| g.self_id);
    let styles = model.cell_styles().into_iter().map(|s| s.self_id);
    Known {
        colors: Some(swatches.chain(gradients).collect::<HashSet<_>>()),
        cell_styles: Some(styles.collect()),
    }
}

/// A text as the document's fonts set it.
fn measure(
    model: &CanvasModel,
    family: &str,
    style: Option<&str>,
    text: &str,
    size: f64,
) -> Option<TextMetrics> {
    let m = model.measure_text(family, style, text, size as f32)?;
    Some(TextMetrics {
        advance: f64::from(m.advance),
        ascender: f64::from(m.ascender),
        descender: f64::from(m.descender),
    })
}

/// The longest text of each column, as the document's fonts set it.
pub(super) fn measured(model: &CanvasModel, content: &PageContent) -> Vec<Option<TextMetrics>> {
    let texts = column_texts(content).into_iter();
    texts
        .map(|t| {
            let t = t?;
            measure(model, &t.family, t.style, &t.text, t.size_pt)
        })
        .collect()
}

fn page_box(p: &PageSummary) -> PageBox {
    PageBox {
        width: f64::from(p.size_pt[0]),
        height: f64::from(p.size_pt[1]),
        margins: [
            p.margin_top_pt,
            p.margin_left_pt,
            p.margin_bottom_pt,
            p.margin_right_pt,
        ]
        .map(f64::from),
    }
}

/// The workbook's theme for a document without one: the swatches that follow
/// its colours are made after it.
fn theme(model: &CanvasModel, book: &Workbook) -> Result<Option<Mutation>> {
    let Some(theme) = book
        .session
        .theme_wire()
        .filter(|_| model.theme_rows().is_empty())
    else {
        return Ok(None);
    };
    let theme = serde_json::to_value(theme).and_then(serde_json::from_value);
    let theme = theme.map_err(|e| Error::engine(format!("the workbook's theme: {e}")))?;
    Ok(Some(Mutation::SetTheme { theme }))
}

/// Work out what `what` of `book` writes at `spot`.
pub(super) fn plan(
    model: &CanvasModel,
    book: &Workbook,
    what: &What,
    spot: &Spot,
) -> Result<Placing> {
    let pages = model.pages();
    let page = pages.iter().find(|p| p.self_id == spot.page.0);
    let page = page.ok_or_else(|| Error::invalid("the page to place on is gone"))?;
    let mut placing = match what {
        What::Cells(what) => cells(model, book, what, page, spot)?,
        What::Chart(index) => chart(model, book, *index, page, spot)?,
    };
    if let Some(theme) = theme(model, book)? {
        placing.ops.insert(0, theme);
    }
    Ok(placing)
}

pub(super) fn origin(page: &PageSummary) -> (f64, f64) {
    let [x, y] = page.page_origin.unwrap_or_default();
    (f64::from(x), f64::from(y))
}

/// Ranges as tables, each in a frame as tall as it.
fn cells(
    model: &CanvasModel,
    book: &Workbook,
    what: &Cells,
    page: &PageSummary,
    spot: &Spot,
) -> Result<Placing> {
    let mut notes = Vec::new();
    let mut tables = Vec::with_capacity(what.ranges.len());
    for range in &what.ranges {
        tables.push(table(model, book, (what, range), page, spot, &mut notes)?);
    }
    stack(&mut tables, GAP_PT);
    for table in &tables {
        notes.extend(past_the_edge(table, page));
    }
    let batch = place(&tables, &known(model));
    Ok(Placing {
        shown: tables.into_iter().map(|t| t.content).collect(),
        notes,
        ..Placing::of(batch)
    })
}

/// A range as a table: it goes on over pages when it is longer than its own
/// (sheet ADR 536), unless its size or view is asked for.
fn table(
    model: &CanvasModel,
    book: &Workbook,
    (what, range): (&Cells, &str),
    page: &PageSummary,
    spot: &Spot,
    notes: &mut Vec<String>,
) -> Result<NewTable> {
    let (session, sheet, print) = (&book.session, what.sheet, what.print);
    let cut = session.first_rows(sheet, range).map_err(invalid)?;
    if let Some(cut) = &cut {
        notes.push(format!(
            "the first {} of {} rows are on the pages",
            cut.shown, cut.total
        ));
    }
    let mut shown = cut.map_or_else(|| range.to_string(), |c| c.range);
    let sizing = match what.size {
        Size::Fit => Sizing::Fit,
        _ => Sizing::Window,
    };
    let mut content = session
        .placed_range(sheet, &shown, sizing, print)
        .map_err(engine)?;
    let asked = what.view.clone().unwrap_or_default();
    let view = View {
        top_left: asked.top_left.unwrap_or_else(|| range_top_left(&shown)),
        lock: asked.lock,
    };
    let fixed = match what.size {
        Size::Box(width_pt, height_pt) => Some(FrameBoxArg {
            width_pt,
            height_pt,
        }),
        _ => None,
    };
    let elsewhere = sizing == Sizing::Window && view.top_left != range_top_left(&shown);
    if fixed.is_some() || elsewhere {
        // A window that starts elsewhere, or a frame of a given size: what
        // fits it from the view's first cell on.
        let own = fixed.unwrap_or_else(|| box_of(&content));
        let first = view.first();
        let first = first.ok_or_else(|| Error::invalid(format!("no cell {}", view.top_left)))?;
        let window = session
            .placed_window(sheet, first, &[own], 0.0, print)
            .map_err(engine)?;
        content = window.content;
        shown = window.range.unwrap_or(shown);
    }
    let corner = spot.frame.map(|[top, left, ..]| (top, left));
    let mut bounds = table_box(&content, corner);
    if let Some(size) = fixed {
        let [top, left, ..] = bounds;
        bounds = [top, left, top + size.height_pt, left + size.width_pt];
    }
    let may_flow = matches!(what.size, Size::Sheet) && what.view.is_none();
    let flow = may_flow
        .then(|| flow_box(&page_box(page), bounds, &content))
        .flatten();
    let sheets = session.list_sheets();
    let name = sheets.iter().find(|s| s.id == sheet).map(|s| &s.name);
    let binding = Binding {
        workbook: session.workbook(),
        view,
        print,
        sizing: if flow.is_some() { Sizing::Flow } else { sizing },
        ..Binding::new(
            name.map_or("", String::as_str),
            &shown,
            content_version(model),
        )
    };
    notes.extend(losses(&content));
    Ok(NewTable {
        sizes: Sizes::new(&content, &measured(model, &content), sizing.sheet_sized()),
        content,
        binding,
        sheet,
        page: spot.page.clone(),
        page_origin: origin(page),
        bounds: flow.unwrap_or(bounds),
        fit_height: fixed.is_none(),
    })
}

/// Room (pt) in a window as large as its rows and columns, so that a sum of
/// floats never drops its last one.
const WINDOW_SLACK_PT: f64 = 0.5;

/// The box of a window that shows all of `content`.
pub(super) fn box_of(content: &PageContent) -> FrameBoxArg {
    let cells = &content.cells;
    FrameBoxArg {
        width_pt: cells.cols.iter().map(|c| c.width_pt).sum::<f64>() + WINDOW_SLACK_PT,
        height_pt: cells.rows.iter().map(|r| r.height_pt).sum::<f64>() + WINDOW_SLACK_PT,
    }
}

/// Which columns of a table are off its page, which nothing else shows.
fn past_the_edge(table: &NewTable, page: &PageSummary) -> Option<String> {
    let room = f64::from(page.size_pt[0]) - table.bounds[1];
    let first = table.content.column_past(&table.sizes.widths, room)?;
    Some(format!(
        "the table is wider than its page: the columns from {first} on are cut off at the edge"
    ))
}

/// The operations that draw a chart in the box `bounds` of a page.
pub(super) fn draw(
    model: &CanvasModel,
    geometry: &ChartGeometry,
    binding: &Binding,
    page: &PageId,
    page_origin: (f64, f64),
    [top, left, ..]: Bounds,
) -> Drawing {
    let metrics: Vec<Option<TextMetrics>> = labels(geometry)
        .iter()
        .map(|l| measure(model, "", None, l.text, l.size_pt))
        .collect();
    let at = Place {
        page: page.clone(),
        top,
        left,
        page_origin,
    };
    let known = known(model);
    draw_chart(
        geometry,
        &at,
        true,
        binding,
        known.colors.as_ref(),
        &metrics,
    )
}

/// A chart as vector art, one group: as large as the frame it takes the place
/// of, else its usual size at the start of the page.
fn chart(
    model: &CanvasModel,
    book: &Workbook,
    index: u32,
    page: &PageSummary,
    spot: &Spot,
) -> Result<Placing> {
    let session = &book.session;
    let bounds = spot
        .frame
        .unwrap_or_else(|| chart_box(&page_box(page), None, CHART_SIZE_PT));
    let [top, left, bottom, right] = bounds;
    let geometry = session
        .get_chart_geometry(index, right - left, bottom - top)
        .map_err(engine)?;
    if geometry.prims.is_empty() {
        return Err(Error::invalid(format!(
            "the chart of {} draws nothing",
            book.name
        )));
    }
    let (charts, sheets) = (session.list_charts(), session.list_sheets());
    let host = charts.iter().find(|c| c.index == index);
    let host = host.and_then(|c| sheets.iter().find(|s| s.id == c.host_sheet));
    let binding = Binding {
        workbook: session.workbook(),
        chart_box: Some(bounds),
        ..Binding::new(
            host.map_or("", |s| s.name.as_str()),
            &format!("chart:{index}"),
            content_version(model),
        )
    };
    let drawn = draw(model, &geometry, &binding, &spot.page, origin(page), bounds);
    Ok(Placing {
        ops: drawn.ops,
        styles: Vec::new(),
        shown: Vec::new(),
        notes: geometry.losses.iter().map(ToString::to_string).collect(),
    })
}
