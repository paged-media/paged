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
use paged_wire::PageId;
use sheet_file::page::art::{losses, Place};
use sheet_file::page::binding::{
    range_top_left, Binding, Bounds, Print, Sizing, View, BINDING_KEY,
};
use sheet_file::page::chart::{draw_chart, labels};
use sheet_file::page::content::PageContent;
use sheet_file::page::layout::{chart_box, flow_box, table_box, PageBox, CHART_SIZE_PT};
use sheet_file::page::measure::{column_texts, Sizes, TextMetrics};
use sheet_file::page::place::{place, Known, NewTable};
use sheet_file::page::shapes::StampedItem;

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
    Cells {
        sheet: u16,
        range: String,
        headings: bool,
        gridlines: bool,
    },
    /// The chart with this number in the workbook.
    Chart(u32),
}

/// A placement: what it writes, and what the document keeps of it.
pub(super) struct Placing {
    ops: Vec<Mutation>,
    /// The cells' text formatting, which a document may refuse (it can name a
    /// style that is gone): the table then stands without it.
    styles: Vec<Mutation>,
    shown: Option<PageContent>,
    pub notes: Vec<String>,
}

impl Placing {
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
        parts::keep(model, &book.bytes, &book.name)?;
        match &self.shown {
            Some(shown) => parts::remember(model, shown),
            None => Ok(()),
        }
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

/// The items of the document that carry the sheet module's metadata.
pub(super) fn stamped(model: &CanvasModel) -> Vec<StampedItem> {
    fn walk(nodes: Vec<SceneTreeNode>, out: &mut Vec<StampedItem>) {
        for n in nodes {
            let data = n.plugin_metadata.into_iter().flatten();
            let value = data.into_iter().find(|m| m.key == BINDING_KEY);
            if let (Some(element), Some(m)) = (n.id, value) {
                out.push(StampedItem {
                    element,
                    value: m.value,
                });
            }
            walk(n.children, out);
        }
    }
    let mut out = Vec::new();
    walk(model.scene_tree(), &mut out);
    out
}

/// The version of the workbook the document's placements show: a new one
/// shows the same.
fn content_version(model: &CanvasModel) -> u64 {
    let bindings = stamped(model).into_iter();
    let versions = bindings.filter_map(|i| Some(Binding::parse(&i.value)?.content_version));
    versions.max().unwrap_or(0)
}

/// The ids a batch must not make a second time.
fn known(model: &CanvasModel) -> Known {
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
        What::Cells {
            sheet,
            range,
            headings,
            gridlines,
        } => {
            let print = Print {
                headings: *headings,
                gridlines: *gridlines,
            };
            cells(model, book, (*sheet, range, print), page, spot)?
        }
        What::Chart(index) => chart(model, book, *index, page, spot)?,
    };
    if let Some(theme) = theme(model, book)? {
        placing.ops.insert(0, theme);
    }
    Ok(placing)
}

fn origin(page: &PageSummary) -> (f64, f64) {
    let [x, y] = page.page_origin.unwrap_or_default();
    (f64::from(x), f64::from(y))
}

/// A range as a table in a frame as tall as it, which goes on over pages when
/// it is longer than its own (sheet ADR 536).
fn cells(
    model: &CanvasModel,
    book: &Workbook,
    (sheet, range, print): (u16, &str, Print),
    page: &PageSummary,
    spot: &Spot,
) -> Result<Placing> {
    let session = &book.session;
    let cut = session.first_rows(sheet, range).map_err(invalid)?;
    let shown = cut.as_ref().map_or(range, |c| &c.range);
    let content = session
        .placed_range(sheet, shown, Sizing::Window, print)
        .map_err(engine)?;
    let corner = spot.frame.map(|[top, left, ..]| (top, left));
    let bounds = table_box(&content, corner);
    let flow = flow_box(&page_box(page), bounds, &content);
    let sheets = session.list_sheets();
    let name = sheets.iter().find(|s| s.id == sheet).map(|s| &s.name);
    let binding = Binding {
        view: View {
            top_left: range_top_left(shown),
            lock: false,
        },
        print,
        sizing: if flow.is_some() {
            Sizing::Flow
        } else {
            Sizing::Window
        },
        ..Binding::new(
            name.map_or("", String::as_str),
            shown,
            content_version(model),
        )
    };
    let metrics: Vec<Option<TextMetrics>> = column_texts(&content)
        .iter()
        .map(|t| {
            let t = t.as_ref()?;
            measure(model, &t.family, t.style, &t.text, t.size_pt)
        })
        .collect();
    let mut notes = losses(&content);
    if let Some(cut) = &cut {
        notes.push(format!(
            "the first {} of {} rows are on the pages",
            cut.shown, cut.total
        ));
    }
    let table = NewTable {
        sizes: Sizes::new(&content, &metrics, true),
        content,
        binding,
        sheet,
        page: spot.page.clone(),
        page_origin: origin(page),
        bounds: flow.unwrap_or(bounds),
        fit_height: true,
    };
    notes.extend(past_the_edge(&table, page));
    let batch = place(std::slice::from_ref(&table), &known(model)).once_each();
    Ok(Placing {
        ops: batch.ops,
        styles: batch.styles,
        shown: Some(table.content),
        notes,
    })
}

/// Which columns of a table are off its page, which nothing else shows.
fn past_the_edge(table: &NewTable, page: &PageSummary) -> Option<String> {
    let room = f64::from(page.size_pt[0]) - table.bounds[1];
    let first = table.content.column_past(&table.sizes.widths, room)?;
    Some(format!(
        "the table is wider than its page: the columns from {first} on are cut off at the edge"
    ))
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
        chart_box: Some(bounds),
        ..Binding::new(
            host.map_or("", |s| s.name.as_str()),
            &format!("chart:{index}"),
            content_version(model),
        )
    };
    let metrics: Vec<Option<TextMetrics>> = labels(&geometry)
        .iter()
        .map(|l| measure(model, "", None, l.text, l.size_pt))
        .collect();
    let at = Place {
        page: spot.page.clone(),
        top,
        left,
        page_origin: origin(page),
    };
    let ids = known(model);
    let drawn = draw_chart(
        &geometry,
        &at,
        true,
        &binding,
        ids.colors.as_ref(),
        &metrics,
    );
    Ok(Placing {
        ops: drawn.ops,
        styles: Vec::new(),
        shown: None,
        notes: geometry.losses.iter().map(ToString::to_string).collect(),
    })
}
