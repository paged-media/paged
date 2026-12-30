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

//! What a placed range draws over or under its table: data bars, icons,
//! diagonal borders, pictures.
//!
//! The lowering decides each in the workbook's own column widths; the table
//! has its own, so everything is carried over by its column: from where the
//! column starts, scaled by the ratio of the two widths. Rows keep their
//! heights.

use std::collections::{HashMap, HashSet};

use dml_native::ops::{color_ref, fx_ops, len, set, FxOptions, KnownIds};
use paged_mutate::operation::PathAnchorSpec;
use paged_mutate::{PropertyPath, Value, ZOrderTarget};
use paged_wire::{ElementId, Mutation, PageId};
use serde::{Deserialize, Serialize};
use sheet_lower::{DataBarRect, IconRect};

use super::binding::{Bounds, BINDING_KEY};
use super::content::PageContent;
use super::json::{content_hash, js_json};
use super::palette::{add_fx, axis_color, bar_colors, chart_color, Colors, Facet};
use super::shapes::{item_id, StampedItem};
use super::table::diagonal_swatch;
use crate::session::annotations::PagePicture;

/// Where a table stands: its page, and the top left of its content there.
#[derive(Clone, Debug)]
pub struct Place {
    pub page: PageId,
    pub top: f64,
    pub left: f64,
    /// The page's own origin in its spread, for what is written in spread
    /// coordinates; 0, 0 when it is not known.
    pub page_origin: (f64, f64),
}

pub(crate) fn anchor([x, y]: [f64; 2]) -> PathAnchorSpec {
    let p = [x as f32, y as f32];
    PathAnchorSpec {
        anchor: p,
        left: p,
        right: p,
    }
}

impl Place {
    /// The top left corner of a frame's content, whose `bounds` are in the
    /// frame's own coordinates and `transform` takes them to the page.
    pub fn in_frame(
        page: PageId,
        [top, left, ..]: Bounds,
        transform: Option<[f64; 6]>,
        page_origin: (f64, f64),
    ) -> Self {
        let [a, b, c, d, tx, ty] = transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
        Place {
            page,
            top: b * left + d * top + ty,
            left: a * left + c * top + tx,
            page_origin,
        }
    }

    /// A straight-edged path through `points`, given from the table's corner.
    fn path(&self, points: impl IntoIterator<Item = [f64; 2]>, open: bool) -> Mutation {
        Mutation::InsertPath {
            page_id: self.page.clone(),
            anchors: points
                .into_iter()
                .map(|[x, y]| anchor([self.left + x, self.top + y]))
                .collect(),
            open,
            smooth: false,
        }
    }
}

/// The path the batch drew last.
pub(crate) fn created() -> ElementId {
    ElementId::Polygon("$created".into())
}

/// What an item drawn with a table carries: the mark the table's own binding
/// records too, so whoever refreshes the table later finds what was drawn
/// with it.
#[derive(Serialize, Deserialize)]
struct Drawn {
    v: u32,
    data: DrawnWith,
}

#[derive(Serialize, Deserialize)]
struct DrawnWith {
    drawn: String,
}

/// The mark of what is drawn with a table of `content` that stands `at`.
pub(crate) fn art_mark(content: &PageContent, at: &Place) -> String {
    content_hash(&(content.hash(), &at.page, at.top, at.left))
}

/// `ops` with the mark on every item they draw.
pub(crate) fn marked(mark: &str, ops: Vec<Mutation>) -> Vec<Mutation> {
    let value = js_json(&Drawn {
        v: 1,
        data: DrawnWith { drawn: mark.into() },
    });
    let stamp = |element_id| Mutation::SetPluginMetadata {
        element_id,
        key: BINDING_KEY.into(),
        value: Some(value.clone()),
        caller: None,
    };
    let mut out = Vec::with_capacity(ops.len());
    for op in ops {
        let made = match op {
            Mutation::InsertPath { .. } => Some(created()),
            Mutation::InsertFrame { .. } => Some(ElementId::Rectangle("$created".into())),
            _ => None,
        };
        out.push(op);
        out.extend(made.map(stamp));
    }
    out
}

/// The items among the document's stamped `items` that carry the mark, by id.
pub fn marked_items(items: &[StampedItem], mark: &str) -> Vec<String> {
    let of = |i: &StampedItem| {
        let d: Drawn = serde_json::from_str(&i.value).ok()?;
        let ours = d.v == 1 && d.data.drawn == mark;
        ours.then(|| item_id(&i.element).map(str::to_string))?
    };
    items.iter().filter_map(of).collect()
}

/// The bars on the table's own columns; one without a length is not drawn.
fn bars_on_page(content: &PageContent, widths: &[f64]) -> Vec<DataBarRect> {
    let (cols, rows) = (content.col_pos(), content.row_pos());
    let on = content.columns_on_page(widths);
    content
        .cells
        .databars
        .iter()
        .filter(|b| b.w > 0.0 && rows.contains_key(&b.row))
        .filter_map(|b| {
            let c = on[*cols.get(&b.col)?];
            let x = |x: f64| c.x + (x - c.sheet_x) * c.scale;
            Some(DataBarRect {
                x: x(b.x),
                w: b.w * c.scale,
                axis_x: b.axis_x.map(x),
                ..b.clone()
            })
        })
        .collect()
}

/// The icons on the table's own columns: each keeps its distance from its
/// cell's left edge.
fn icons_on_page(content: &PageContent, widths: &[f64]) -> Vec<IconRect> {
    let cols = content.col_pos();
    let on = content.columns_on_page(widths);
    content
        .cells
        .icons
        .iter()
        .filter_map(|icon| {
            let c = on[*cols.get(&icon.col)?];
            let dx = c.x - c.sheet_x;
            let mut icon = icon.clone();
            icon.x += dx;
            for p in icon.shapes.iter_mut().flat_map(|s| &mut s.points) {
                p[0] += dx;
            }
            Some(icon)
        })
        .collect()
}

/// The data bars, each one step under the frame so the text stays on it (the
/// frame is the topmost item when they are drawn), then the icons over the
/// table.
pub fn bar_ops(
    content: &PageContent,
    widths: &[f64],
    at: &Place,
    known: KnownIds,
) -> Vec<Mutation> {
    use PropertyPath as P;
    let bars = bars_on_page(content, widths);
    let icons = icons_on_page(content, widths);
    let mut colors = Colors::default();
    bar_colors(&mut colors, &bars, &icons);
    let mut ops = colors.mint(known);
    let made = created();
    let color = |hex: &str| Facet::DataBar.swatch_of(hex).map(color_ref);
    for (i, bar) in bars.iter().enumerate() {
        let (x0, y0, x1, y1) = (bar.x, bar.y, bar.x + bar.w, bar.y + bar.h);
        ops.push(at.path([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], false));
        ops.push(Mutation::BindCreated {
            handle: format!("bar{i}"),
        });
        if let Some(fill) = bar
            .swatch
            .clone()
            .map(color_ref)
            .or_else(|| color(&bar.fill))
        {
            ops.push(set(&made, P::FrameFillColor, fill));
        }
        if let Some(border) = bar.border.as_deref().and_then(color) {
            ops.push(set(&made, P::FrameStrokeColor, border));
            ops.push(set(&made, P::FrameStrokeWeight, len(0.5)));
        }
        ops.push(Mutation::ReorderElement {
            element_id: ElementId::Polygon(format!("$h:bar{i}")),
            to: ZOrderTarget::Backward,
        });
        // The axis of a range with negative values, over the bar.
        if let Some(x) = bar.axis_x {
            ops.push(at.path([[x, y0], [x, y1]], true));
            ops.push(set(&made, P::FrameStrokeWeight, len(0.5)));
            if let Some(c) = color(axis_color(bar)) {
                ops.push(set(&made, P::FrameStrokeColor, c));
            }
        }
    }
    for shape in icons.iter().flat_map(|i| &i.shapes) {
        if shape.points.len() < 3 {
            continue;
        }
        ops.push(at.path(shape.points.iter().copied(), false));
        if let Some(fill) = color(&shape.fill) {
            ops.push(set(&made, P::FrameFillColor, fill));
        }
    }
    ops
}

/// Whether any cell shows a diagonal border.
pub fn has_diagonals(content: &PageContent) -> bool {
    let used: HashSet<u32> = content
        .cells
        .rows
        .iter()
        .flat_map(|r| r.cells.iter().map(|c| c.style_key))
        .collect();
    content.cells.styles.iter().any(|s| {
        let b = &s.border_lines;
        used.contains(&s.key) && (b.diagonal_up.is_some() || b.diagonal_down.is_some())
    })
}

/// The diagonal borders, which a table cell has none of: an open path each,
/// in the swatch the cells' own mints created.
pub fn diagonal_ops(content: &PageContent, widths: &[f64], at: &Place) -> Vec<Mutation> {
    use PropertyPath as P;
    let (cols, styles) = (content.col_pos(), content.styles());
    let on = content.columns_on_page(widths);
    let ys = content.row_tops();
    let made = created();
    let mut ops = Vec::new();
    for (r, row) in content.cells.rows.iter().enumerate() {
        for cell in &row.cells {
            let (Some(s), Some(&c)) = (styles.get(&cell.style_key), cols.get(&cell.col)) else {
                continue;
            };
            let (x0, x1) = (on[c].x, on[c].x + on[c].width);
            let (y0, y1) = (ys[r], ys[r + 1]);
            for (line, from, to) in [
                (&s.border_lines.diagonal_up, [x0, y1], [x1, y0]),
                (&s.border_lines.diagonal_down, [x0, y0], [x1, y1]),
            ] {
                let Some(line) = line else {
                    continue;
                };
                ops.push(at.path([from, to], true));
                if let Some(id) = diagonal_swatch(line) {
                    ops.push(set(&made, P::FrameStrokeColor, color_ref(id)));
                }
                ops.push(set(&made, P::FrameStrokeWeight, len(line.weight_pt)));
            }
        }
    }
    ops
}

/// The box of an item anchored in a cell.
pub(crate) struct Anchored {
    pub row: u32,
    pub col: u32,
    pub dx: f64,
    pub dy: f64,
    pub w: f64,
    pub h: f64,
    /// Fitted into its cell: its width follows the column's.
    pub in_cell: bool,
}

/// An anchored item's page box `(top, left, bottom, right)`, or none when its
/// cell is not in the table.
pub(crate) fn anchored_box(
    content: &PageContent,
    widths: &[f64],
    at: &Place,
    a: &Anchored,
) -> Option<(f64, f64, f64, f64)> {
    let c = content.columns_on_page(widths)[*content.col_pos().get(&a.col)?];
    let row = content.cells.rows.iter().position(|r| r.index == a.row)?;
    let top = at.top + content.row_tops()[row] + a.dy;
    let left = at.left + c.x + a.dx * c.scale;
    let w = a.w * if a.in_cell { c.scale } else { 1.0 };
    Some((top, left, top + a.h, left + w))
}

/// The pictures over the table, each a frame with its image. A drawing's
/// picture stretches with its anchor; one in a cell keeps its proportions.
pub fn picture_ops(
    content: &PageContent,
    widths: &[f64],
    at: &Place,
    known: KnownIds,
) -> Vec<Mutation> {
    let mut colors = Colors::default();
    let mut ops = Vec::new();
    for (i, p) in content.pictures.iter().enumerate() {
        let anchored = Anchored {
            row: p.row,
            col: p.col,
            dx: p.dx,
            dy: p.dy,
            w: p.w_pt,
            h: p.h_pt,
            in_cell: p.in_cell,
        };
        let Some((top, left, bottom, right)) =
            anchored_box(content, widths, at, &anchored).filter(|(t, l, b, r)| b > t && r > l)
        else {
            continue;
        };
        ops.push(Mutation::InsertFrame {
            page_id: at.page.clone(),
            bounds: (top as f32, left as f32, bottom as f32, right as f32),
        });
        picture_frame(&mut ops, p, &format!("pic{i}"));
        if let Some(fx) = &p.fx {
            add_fx(&mut colors, fx, false);
        }
    }
    let mut out = colors.mint(known);
    out.append(&mut ops);
    out
}

/// The picture in the frame just made: its image, its look, its crop and
/// corrections (sheet ADR 529), its link.
fn picture_frame(ops: &mut Vec<Mutation>, p: &PagePicture, handle: &str) {
    let id = format!("$h:{handle}");
    let target = ElementId::Rectangle(id.clone());
    ops.push(Mutation::BindCreated {
        handle: handle.into(),
    });
    ops.push(Mutation::PlaceImage {
        element_id: id.clone(),
        uri: p.uri.clone(),
        fit: Some(
            if p.in_cell {
                "Proportionally"
            } else {
                "ContentToFrame"
            }
            .into(),
        ),
    });
    if let Some(fx) = &p.fx {
        ops.extend(fx_ops(
            fx,
            &FxOptions {
                target: target.clone(),
                color: &chart_color,
                gradient: None,
                origin: None,
                filled: false,
            },
        ));
    }
    if let Some(m) = p.placement {
        let m = Value::Transform(Some(m.map(|v| v as f32)));
        ops.push(set(&target, PropertyPath::ImageContentTransform, m));
    }
    if !p.adjustments.is_empty() {
        ops.push(set(
            &target,
            PropertyPath::FrameImageAdjustments,
            Value::ImageAdjustments(p.adjustments.clone()),
        ));
    }
    if let Some(url) = &p.link {
        ops.push(Mutation::InsertItemHyperlink {
            item: id,
            url: url.clone(),
            page: None,
            name: Some(p.id.clone()),
        });
    }
}

/// What the page cannot hold of the pictures and shapes, one sentence per
/// kind.
pub fn losses(content: &PageContent) -> Vec<String> {
    let all = content
        .pictures
        .iter()
        .flat_map(|p| &p.losses)
        .chain(content.shapes.iter().flat_map(|s| &s.losses));
    let mut seen: HashMap<String, ()> = HashMap::new();
    all.map(|l| {
        if l.message.is_empty() {
            l.code.to_string()
        } else {
            l.message.clone()
        }
    })
    .filter(|m| seen.insert(m.clone(), ()).is_none())
    .collect()
}
