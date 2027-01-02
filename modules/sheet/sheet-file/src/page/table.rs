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

//! A lowered range as a native table: the table itself, the cells' text, and
//! what a cell states besides its text (its fill, edges, insets, vertical
//! alignment, merged area).
//!
//! No spreadsheet rule is decided here: every value was, by the lowering.

use std::collections::HashMap;

use dml_native::ops::{color_ref, len, text, KnownIds, TableRef};
use paged_mutate::{PropertyPath, Value};
use paged_wire::Mutation;
use sheet_lower::Rule;

use super::content::PageContent;
use super::palette::{cell_colors, cell_fill_ref, Facet};

/// The weight (pt) of an edge whose line states none.
const EDGE_PT: f64 = 0.5;

/// How far (pt) a rule may lie from the row or column edge it is.
const RULE_EPS: f64 = 0.01;

/// The size (pt) a cell without one is set in: the document's default.
const DEFAULT_TEXT_PT: f64 = 12.0;

/// The table of `content` in `story`, its columns as wide as `widths`.
pub fn insert_op(content: &PageContent, story: &str, widths: &[f64]) -> Mutation {
    let c = &content.cells;
    Mutation::InsertTable {
        story_id: story.into(),
        rows: c.rows.len() as u32,
        cols: c.cols.len() as u32,
        header_rows: header_rows(content) as u32,
        footer_rows: 0,
        column_widths: widths.iter().map(|&w| w as f32).collect(),
        row_heights: c.rows.iter().map(|r| r.height_pt as f32).collect(),
        cell: None,
        paragraph: None,
        word: None,
    }
}

/// The rows that repeat at the head of every frame: a frame page's frozen
/// rows and its printed headings.
pub(crate) fn header_rows(content: &PageContent) -> usize {
    (content.cells.header_rows as usize).min(content.cells.rows.len())
}

/// The text of every cell that has some.
pub fn text_ops(content: &PageContent, table: &TableRef) -> Vec<Mutation> {
    content
        .texts()
        .map(|(r, c, cell)| table.insert_text(r, c, &cell.text))
        .collect()
}

/// What a cell states besides its text.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Stated {
    /// The merged area it leads: rows, columns.
    Span(usize, usize),
    Property(PropertyPath, Box<Value>),
}

#[derive(Clone, Debug)]
pub(crate) struct Decor {
    pub row: usize,
    pub col: usize,
    pub what: Stated,
}

impl Decor {
    /// What it decides: which cell, and which of its properties (none: its
    /// merged area).
    pub fn key(&self) -> (usize, usize, Option<PropertyPath>) {
        let path = match &self.what {
            Stated::Span(..) => None,
            Stated::Property(p, _) => Some(*p),
        };
        (self.row, self.col, path)
    }

    pub fn op(&self, table: &TableRef) -> Mutation {
        match &self.what {
            Stated::Span(rows, cols) => table.span(self.row, self.col, *rows, *cols),
            Stated::Property(p, v) => table.set(self.row, self.col, *p, (**v).clone()),
        }
    }
}

/// Cell edges by cell and side: a later one replaces an earlier one where it
/// stands, so grid rules give way to a cell's own borders.
#[derive(Default)]
struct Edges {
    at: HashMap<(usize, usize, PropertyPath), usize>,
    list: Vec<Decor>,
}

impl Edges {
    fn put(&mut self, row: usize, col: usize, side: PropertyPath, weight: f64) {
        let d = Decor {
            row,
            col,
            what: Stated::Property(side, Box::new(len(weight))),
        };
        match self.at.get(&(row, col, side)) {
            Some(&i) => self.list[i] = d,
            None => {
                self.at.insert((row, col, side), self.list.len());
                self.list.push(d);
            }
        }
    }
}

/// The edge a rule at `at` is, among `bounds`; none for one that is no row or
/// column edge.
fn boundary(bounds: &[f64], at: f64) -> Option<usize> {
    bounds.iter().position(|b| (b - at).abs() <= RULE_EPS)
}

/// The rows or columns a rule runs along.
fn covered<'a>(bounds: &'a [f64], rule: &'a Rule) -> impl Iterator<Item = usize> + 'a {
    bounds.windows(2).enumerate().filter_map(|(i, w)| {
        let overlap = w[1].min(rule.to) - w[0].max(rule.from);
        (overlap > RULE_EPS).then_some(i)
    })
}

/// Everything the cells state, in the order it is written: merged areas,
/// fills, edges, then the cells' own properties.
pub(crate) fn decor(content: &PageContent) -> Vec<Decor> {
    use PropertyPath as P;
    let cells = &content.cells;
    let (col_pos, row_pos) = (content.col_pos(), content.row_pos());
    let mut spans = Vec::new();
    for m in &cells.merges {
        let (Some(&row), Some(&col)) = (row_pos.get(&m.row), col_pos.get(&m.col)) else {
            continue;
        };
        // Counted over the rows and columns that are in the table.
        let rows = m.row..m.row.saturating_add(m.row_span);
        let cols = m.col..m.col.saturating_add(m.col_span);
        let rows = cells.rows.iter().filter(|r| rows.contains(&r.index));
        let cols = cells.cols.iter().filter(|c| cols.contains(&c.index));
        let (rows, cols) = (rows.count(), cols.count());
        if rows > 1 || cols > 1 {
            spans.push(Decor {
                row,
                col,
                what: Stated::Span(rows, cols),
            });
        }
    }

    let mut edges = Edges::default();
    let ys = content.row_tops();
    let xs = super::content::boundaries(cells.cols.iter().map(|c| c.width_pt));
    for rule in &cells.rules.h {
        let (row, side) = match boundary(&ys, rule.at) {
            Some(0) => (0, P::CellTopEdgeStrokeWeight),
            Some(k) => (k - 1, P::CellBottomEdgeStrokeWeight),
            None => continue,
        };
        for col in covered(&xs, rule) {
            edges.put(row, col, side, EDGE_PT);
        }
    }
    for rule in &cells.rules.v {
        let (col, side) = match boundary(&xs, rule.at) {
            Some(0) => (0, P::CellLeftEdgeStrokeWeight),
            Some(k) => (k - 1, P::CellRightEdgeStrokeWeight),
            None => continue,
        };
        for row in covered(&ys, rule) {
            edges.put(row, col, side, EDGE_PT);
        }
    }
    // Printed without gridlines (sheet ADR 510): every edge is no line. Left
    // to the engine an edge takes the document's default stroke, a visible
    // border that also makes each row taller than its frame was fitted to.
    // All four of every cell: the engine keeps a cell's top and left apart
    // from its neighbour's bottom and right.
    if content.no_gridlines {
        for row in 0..cells.rows.len() {
            for col in 0..cells.cols.len() {
                for side in [
                    P::CellTopEdgeStrokeWeight,
                    P::CellLeftEdgeStrokeWeight,
                    P::CellBottomEdgeStrokeWeight,
                    P::CellRightEdgeStrokeWeight,
                ] {
                    edges.put(row, col, side, 0.0);
                }
            }
        }
    }

    let (mut fills, mut props) = (Vec::new(), Vec::new());
    let styles = content.styles();
    let inset = content.text_inset_pt.filter(|&pt| pt != 0.0);
    for (row, r) in cells.rows.iter().enumerate() {
        for cell in &r.cells {
            let Some(&col) = col_pos.get(&cell.col) else {
                continue;
            };
            let style = styles.get(&cell.style_key).copied();
            let has_text = !cell.text.is_empty();
            let mut put = |path, value| {
                props.push(Decor {
                    row,
                    col,
                    what: Stated::Property(path, Box::new(value)),
                })
            };
            // A frame page pads its text as the grid does.
            if let (Some(pt), true) = (inset, has_text) {
                put(P::CellInsetLeft, len(pt));
                put(P::CellInsetRight, len(pt));
            }
            // Excel's default is the bottom, a table cell's the top. In a row
            // with room for more than half another line the difference shows,
            // so it is written there, and only there.
            let size = style
                .and_then(|s| s.font_size_pt)
                .unwrap_or(DEFAULT_TEXT_PT);
            let vertical = match style.and_then(|s| s.v_align.as_deref()) {
                Some("top") => Some("TopAlign"),
                Some("center") => Some("CenterAlign"),
                Some("bottom") => Some("BottomAlign"),
                Some("justify" | "distributed") => Some("JustifyAlign"),
                Some(_) => None,
                None => (has_text && r.height_pt > 1.5 * 1.2 * size).then_some("BottomAlign"),
            };
            if let Some(v) = vertical {
                put(P::CellVerticalJustification, text(v));
            }
            let Some(s) = style else {
                continue;
            };
            if let Some(id) = cell_fill_ref(s) {
                fills.push(Decor {
                    row,
                    col,
                    what: Stated::Property(P::CellFillColor, Box::new(color_ref(id))),
                });
            }
            if let Some(name) = &s.doc_cell_style {
                put(P::AppliedCellStyle, text(name));
            }
            let l = &s.border_lines;
            for (present, line, weight, color) in [
                (
                    s.border_top,
                    &l.top,
                    P::CellTopEdgeStrokeWeight,
                    P::CellTopEdgeStrokeColor,
                ),
                (
                    s.border_bottom,
                    &l.bottom,
                    P::CellBottomEdgeStrokeWeight,
                    P::CellBottomEdgeStrokeColor,
                ),
                (
                    s.border_left,
                    &l.left,
                    P::CellLeftEdgeStrokeWeight,
                    P::CellLeftEdgeStrokeColor,
                ),
                (
                    s.border_right,
                    &l.right,
                    P::CellRightEdgeStrokeWeight,
                    P::CellRightEdgeStrokeColor,
                ),
            ] {
                if !present {
                    continue;
                }
                let pt = line.as_ref().map_or(EDGE_PT, |l| l.weight_pt);
                edges.put(row, col, weight, pt);
                if let Some(id) = line.as_ref().and_then(line_swatch) {
                    put(color, color_ref(id));
                }
            }
        }
    }
    spans.extend(fills);
    spans.append(&mut edges.list);
    spans.append(&mut props);
    spans
}

/// The swatch a border is drawn in: the document's, or its colour's own.
fn line_swatch(line: &sheet_lower::BorderLine) -> Option<String> {
    line.swatch
        .clone()
        .or_else(|| Facet::CellStroke.swatch_of(line.rgb.as_deref()?))
}

/// The swatch of a diagonal, which is drawn in black when it states none.
pub(crate) fn diagonal_swatch(line: &sheet_lower::BorderLine) -> Option<String> {
    line.swatch
        .clone()
        .or_else(|| Facet::CellStroke.swatch_of(line.rgb.as_deref().unwrap_or("#000000")))
}

/// The swatches the cells are painted with that the document lacks: a colour
/// reference names a swatch, and one that does not exist paints nothing.
pub fn mint_ops(content: &PageContent, known: KnownIds) -> Vec<Mutation> {
    cell_colors(content).mint(known)
}

/// Everything in a fresh table: its swatches, its cells' text, then what the
/// cells state. The text goes first, while every cell still has its own
/// address.
pub fn pour_ops(content: &PageContent, table: &TableRef, known: KnownIds) -> Vec<Mutation> {
    let mut ops = mint_ops(content, known);
    ops.extend(text_ops(content, table));
    ops.extend(decor(content).iter().map(|d| d.op(table)));
    ops
}
