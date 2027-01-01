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

//! The shapes of a placed range (sheet ADR 530): a path per outline, painted
//! by the look the shared DrawingML mapper lowered.
//!
//! A preset item is the engine's live preset (engine ADR 1096): the path is
//! inserted as the engine draws the preset and given it in the same batch, so
//! the host's tools resize it as one. Unlike bars and pictures a shape is
//! made ONCE and kept: each item carries a stamp with a hash of what the
//! workbook drew. A refresh leaves a stamped shape as the user edited it,
//! draws it again when the workbook's changed, makes a missing one and
//! removes one the workbook no longer has.

use dml_native::native::NativeGradient;
use dml_native::ops::{color_ref, fx_ops, gradient_id, gradient_mint_ops, set, text};
use dml_native::ops::{FxOptions, KnownIds};
use paged_mutate::operation::PathAnchorSpec;
use paged_mutate::{PropertyPath, Value};
use paged_wire::{ElementId, Mutation};
use serde::{Deserialize, Serialize};

use super::art::{anchored_box, created, Anchored, Place};
use super::binding::Binding;
use super::binding::BINDING_KEY;
use super::content::PageContent;
use super::json::{content_hash, js_json};
use super::palette::{add_fx, chart_color, Colors};
use crate::session::shapes::{PageShape, ShapeItem};

const NO_COLOR: &str = "Swatch/None";
const GRADIENTS: &str = "Gradient/uPagedSheetChart";

/// The batch handles of shape items: they tell the items a batch made from
/// the bars and pictures in it.
pub const HANDLE_PREFIX: &str = "sheetShape_";

/// What a shape item carries: which shape of which workbook drawing it is.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Stamp {
    /// The workbook shape's id (`<drawing part>#<anchor index>`).
    pub id: String,
    /// The item's place among the shape's items.
    pub item: usize,
    /// A hash of the shape as the workbook drew it.
    pub hash: String,
    /// The sheet it was drawn from.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sheet: Option<u16>,
    /// The table frame it was drawn over, once known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub table: Option<String>,
    /// Which of the document's workbooks it is of; none for the first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workbook: Option<u32>,
}

/// The metadata value: `{v: 1, data: {}, shape}`. The engine takes no label
/// without a `data`; this one names no cells, so nothing takes the item for a
/// placed frame.
#[derive(Serialize, Deserialize)]
struct Envelope {
    v: u32,
    #[serde(default)]
    data: serde_json::Map<String, serde_json::Value>,
    shape: Stamp,
}

impl Stamp {
    /// As the item's metadata holds it.
    pub fn value(&self) -> String {
        js_json(&Envelope {
            v: 1,
            data: serde_json::Map::new(),
            shape: self.clone(),
        })
    }

    pub fn parse(value: &str) -> Option<Stamp> {
        let e: Envelope = serde_json::from_str(value).ok()?;
        (e.v == 1).then_some(e.shape)
    }

    fn write(&self, item: ElementId) -> Mutation {
        Mutation::SetPluginMetadata {
            element_id: item,
            key: BINDING_KEY.into(),
            value: Some(self.value()),
            caller: None,
        }
    }
}

/// A shape on the page: its items and its stamp.
#[derive(Clone, Debug, PartialEq)]
pub struct PlacedShape {
    pub id: String,
    pub hash: String,
    pub table: Option<String>,
    pub workbook: Option<u32>,
    pub items: Vec<ElementId>,
}

/// An item of the document that carries this module's metadata.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct StampedItem {
    pub element: ElementId,
    pub value: String,
}

/// The shapes of a table on the page, among the document's stamped `items`:
/// those stamped with `table`, and those drawn from `sheet` that name no
/// table (placed in one batch with it, they could not yet) and are of the
/// workbook the table shows.
pub fn placed_shapes(items: &[StampedItem], table: &str, sheet: Option<u16>) -> Vec<PlacedShape> {
    let own = |i: &&StampedItem| matches!(&i.element, ElementId::TextFrame(id) if id == table);
    let binding = items.iter().find(own).map(|i| Binding::parse(&i.value));
    let workbook = binding.flatten().and_then(|b| b.workbook);
    let mut out: Vec<(PlacedShape, Vec<Option<ElementId>>)> = Vec::new();
    for i in items {
        let Some(s) = Stamp::parse(&i.value) else {
            continue;
        };
        let ours = match (&s.table, s.sheet, sheet) {
            (Some(t), _, _) => t == table,
            _ if s.workbook != workbook => false,
            (None, Some(a), Some(b)) => a == b,
            _ => true,
        };
        if !ours {
            continue;
        }
        let at = out.iter().position(|(p, _)| p.id == s.id);
        let at = at.unwrap_or_else(|| {
            let shape = PlacedShape {
                id: s.id.clone(),
                hash: s.hash.clone(),
                table: s.table.clone(),
                workbook: s.workbook,
                items: Vec::new(),
            };
            out.push((shape, Vec::new()));
            out.len() - 1
        });
        let (shape, slots) = &mut out[at];
        if slots.len() <= s.item {
            slots.resize(s.item + 1, None);
        }
        slots[s.item].get_or_insert_with(|| i.element.clone());
        // Items of different drawings of the shape: it is drawn again.
        if shape.hash != s.hash {
            shape.hash.clear();
        }
    }
    out.into_iter()
        .map(|(mut p, items)| {
            p.items = items.into_iter().flatten().collect();
            p
        })
        .collect()
}

/// What the shapes are drawn over, and which of them are on the page.
#[derive(Clone, Debug, Default)]
pub struct Over<'a> {
    pub placed: &'a [PlacedShape],
    pub table: Option<&'a str>,
    pub sheet: Option<u16>,
    pub workbook: Option<u32>,
}

/// A shape item in the batch.
struct Item<'a> {
    shape: &'a PageShape,
    item: &'a ShapeItem,
    /// The anchor box's top left on its page, and in its spread.
    on_page: [f64; 2],
    in_spread: [f64; 2],
    handle: String,
}

impl Item<'_> {
    fn anchors(&self, from: [f64; 2]) -> Vec<PathAnchorSpec> {
        let to = |p: [f64; 2]| [(from[0] + p[0]) as f32, (from[1] + p[1]) as f32];
        self.item
            .anchors
            .iter()
            .map(|a| PathAnchorSpec {
                anchor: to(a.anchor),
                left: to(a.left),
                right: to(a.right),
            })
            .collect()
    }

    /// Draw it as a path and paint it.
    fn ops(&self, page: &Place, stamp: &Stamp, link: Option<&str>, ops: &mut Vec<Mutation>) {
        use PropertyPath as P;
        let (s, item) = (self.shape, self.item);
        let starts = &item.subpath_starts;
        let mut first = self.anchors(self.on_page);
        if let Some(&second) = starts.get(1) {
            first.truncate(second);
        }
        ops.push(Mutation::InsertPath {
            page_id: page.page.clone(),
            anchors: first,
            open: !item.closed,
            smooth: false,
        });
        ops.push(Mutation::BindCreated {
            handle: self.handle.clone(),
        });
        let made = created();
        let mut put = |path, value| ops.push(set(&made, path, value));
        if starts.len() > 1 {
            put(
                P::FramePath,
                Value::FramePath {
                    anchors: self.anchors(self.in_spread),
                    subpath_starts: starts.clone(),
                    subpath_open: None,
                },
            );
        }
        // The anchors already are what the preset draws, so the engine only
        // records it.
        if let Some(preset) = &item.preset {
            let mut preset = preset.clone();
            for (v, o) in preset.frame.iter_mut().zip(self.in_spread) {
                *v = (o + f64::from(*v)) as f32;
            }
            put(P::FrameShapePreset, text(js_json(&preset)));
        }
        // Nothing the shape does not state.
        put(P::FrameFillColor, color_ref(NO_COLOR));
        put(P::FrameStrokeColor, color_ref(NO_COLOR));
        if let Some(fx) = &s.fx {
            ops.extend(fx_ops(
                fx,
                &FxOptions {
                    target: made.clone(),
                    color: &chart_color,
                    gradient: Some(&|g| gradient_id(GRADIENTS, g)),
                    origin: None,
                    filled: item.filled,
                },
            ));
        }
        let mut put = |path, value| ops.push(set(&made, path, value));
        // What the geometry marks unpainted (a preset's detail path) stays so
        // under the shape's paint.
        if !item.filled {
            put(P::FrameFillColor, color_ref(NO_COLOR));
        }
        if !item.stroked {
            put(P::FrameStrokeColor, color_ref(NO_COLOR));
        }
        // A live preset's rotation, about the anchor box's centre.
        if let Some([a, b, c, d, e, f]) = s.transform {
            let [x, y] = self.in_spread;
            let m = [a, b, c, d, e + x - a * x - c * y, f + y - b * x - d * y];
            put(
                P::FrameTransform,
                Value::Transform(Some(m.map(|v| v as f32))),
            );
        }
        // Office's line ends, and the nearest InDesign arrowhead beside them
        // for a writer that has none of Office's (IDML).
        for (path, name) in [
            (P::FrameStrokeStartArrowhead, &item.start_arrowhead),
            (P::FrameStrokeEndArrowhead, &item.end_arrowhead),
        ] {
            if let Some(name) = name {
                put(path, text(name));
            }
        }
        for (path, head) in [
            (P::FrameStrokeStartOfficeHead, &item.start_head),
            (P::FrameStrokeEndOfficeHead, &item.end_head),
        ] {
            if let Some(head) = head {
                put(path, text(js_json(head)));
            }
        }
        ops.push(stamp.write(made));
        if let Some(url) = link {
            ops.push(Mutation::InsertItemHyperlink {
                item: format!("$h:{}", self.handle),
                url: url.into(),
                page: None,
                name: Some(s.id.clone()),
            });
        }
    }
}

/// Draw the content's shapes over its table, given those already there (see
/// the module's note): what goes, what is stamped anew, the swatches, then
/// what is drawn.
pub fn shape_ops(
    content: &PageContent,
    widths: &[f64],
    at: &Place,
    known: KnownIds,
    over: &Over,
) -> Vec<Mutation> {
    let (mut drawn, mut kept, mut removed) = (Vec::new(), Vec::new(), Vec::new());
    let mut colors = Colors::default();
    let mut gradients: Vec<&NativeGradient> = Vec::new();
    let mut shown: Vec<&str> = Vec::new();
    for (si, s) in content.shapes.iter().enumerate() {
        let anchored = Anchored {
            row: s.row,
            col: s.col,
            dx: s.dx,
            dy: s.dy,
            w: s.w_pt,
            h: s.h_pt,
            in_cell: false,
        };
        let Some((top, left, ..)) = anchored_box(content, widths, at, &anchored) else {
            continue;
        };
        shown.push(&s.id);
        let stamp = |item| Stamp {
            id: s.id.clone(),
            item,
            hash: content_hash(s),
            sheet: over.sheet,
            table: over.table.map(Into::into),
            workbook: over.workbook,
        };
        if let Some(before) = over.placed.iter().find(|p| p.id == s.id) {
            if before.hash == stamp(0).hash {
                // Kept; its stamp learns the table it is over, and the
                // workbook a relinked table shows.
                let named = over.table.is_none() || before.table.as_deref() == over.table;
                if !named || before.workbook != over.workbook {
                    let items = before.items.iter().enumerate();
                    kept.extend(items.map(|(i, e)| stamp(i).write(e.clone())));
                }
                continue;
            }
            remove(before, &mut removed);
        }
        let mut link = s.link.as_deref();
        let before = drawn.len();
        for (k, item) in s.items.iter().enumerate() {
            if item.anchors.len() < 2 {
                continue;
            }
            Item {
                shape: s,
                item,
                on_page: [left, top],
                in_spread: [left + at.page_origin.0, top + at.page_origin.1],
                handle: format!("{HANDLE_PREFIX}{si}_{k}"),
            }
            .ops(at, &stamp(k), link.take(), &mut drawn);
        }
        if let Some(fx) = s.fx.as_ref().filter(|_| drawn.len() > before) {
            add_fx(&mut colors, fx, true);
            gradients.extend(&fx.gradient);
        }
    }
    for p in over.placed {
        if !shown.contains(&p.id.as_str()) {
            remove(p, &mut removed);
        }
    }
    let mut out = removed;
    out.append(&mut kept);
    if !drawn.is_empty() {
        out.extend(colors.mint(known));
        out.extend(gradient_mints(gradients, known));
        out.append(&mut drawn);
    }
    out
}

/// The gradient swatches of a chart's or a shape's look that the document
/// lacks. Their stops name colour swatches, minted before them.
pub(crate) fn gradient_mints<'g>(
    gradients: impl IntoIterator<Item = &'g NativeGradient>,
    known: KnownIds,
) -> Vec<Mutation> {
    gradient_mint_ops(
        gradients,
        GRADIENTS,
        &chart_color,
        &|n| format!("paged.sheet chart gradient {n}"),
        known,
    )
}

/// The swatch a gradient fill is painted with.
pub(crate) fn chart_gradient(g: &NativeGradient) -> String {
    gradient_id(GRADIENTS, g)
}

fn remove(p: &PlacedShape, ops: &mut Vec<Mutation>) {
    ops.extend(p.items.iter().filter_map(|e| {
        Some(Mutation::DeleteFrame {
            frame_id: item_id(e)?.into(),
            with_story: false,
        })
    }));
}

/// A page item's own id.
pub fn item_id(e: &ElementId) -> Option<&str> {
    match e {
        ElementId::TextFrame(id)
        | ElementId::Rectangle(id)
        | ElementId::Oval(id)
        | ElementId::Polygon(id)
        | ElementId::GraphicLine(id)
        | ElementId::Group(id)
        | ElementId::Instance(id) => Some(id),
        _ => None,
    }
}

/// What a shape's live preset on the page asks the workbook to write: the
/// shape, the preset's name and its adjust values.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct PresetWrite {
    pub id: String,
    pub name: String,
    pub adjusts: Vec<(String, String)>,
}

/// The write an item asks for with its live preset as the engine tells it;
/// none for an item that is not the shape's first, and for one that is no
/// preset any more (the path was reshaped: the workbook keeps its geometry).
pub fn preset_write(stamp: &Stamp, preset: &str) -> Option<PresetWrite> {
    #[derive(Deserialize)]
    struct Preset {
        name: String,
        #[serde(default)]
        adjusts: Vec<(String, String)>,
    }
    if stamp.item != 0 {
        return None;
    }
    let p: Preset = serde_json::from_str(preset).ok()?;
    Some(PresetWrite {
        id: stamp.id.clone(),
        name: p.name,
        adjusts: p.adjusts,
    })
}
