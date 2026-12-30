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

//! `SetProperty` — an item's identity and state: name, visibility, lock, printing, object style and layer.

use super::*;

pub(super) fn apply(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    let (previous, invalidation) = match (node, path) {
        // ---- ADR 131/132 — a page item's `Name` (`Spread::item_names`) and
        // engine ADR 1532 — its alternative text (`Spread::alt_texts`).
        (
            NodeId::TextFrame(id)
            | NodeId::Rectangle(id)
            | NodeId::Oval(id)
            | NodeId::Polygon(id)
            | NodeId::GraphicLine(id)
            | NodeId::Group(id),
            PropertyPath::ItemName | PropertyPath::ItemAltText,
        ) => {
            let new_val = expect_text(path, value)?;
            let new_val = (!new_val.is_empty()).then_some(new_val);
            let spread =
                (doc.spreads.iter_mut().map(|s| &mut s.spread)).find(|s| spread_holds_item(s, id));
            let prev = match (spread, path) {
                (Some(spread), _) => {
                    let texts = match path {
                        PropertyPath::ItemName => &mut spread.item_names,
                        _ => &mut spread.alt_texts,
                    };
                    match new_val {
                        Some(text) => texts.insert(id.clone(), text),
                        None => texts.remove(id.as_str()),
                    }
                }
                (None, PropertyPath::ItemAltText) => {
                    let frame = find_anchored_frame_mut(doc, id)
                        .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
                    std::mem::replace(&mut frame.alt_text, new_val)
                }
                (None, _) => return Err(OperationError::NodeNotFound(node.clone())),
            };
            // Neither is paint.
            (
                Value::Text(prev.unwrap_or_default()),
                InvalidationHint::default(),
            )
        }
        // ---- SDK Phase 5 (v1 sweep) — frame nonprinting toggle --
        // Excludes the frame from print/export passes; canvas
        // still renders it. Every leaf page-item kind carries the
        // parsed field and the IDML writer writes it back for each,
        // so each has its arm (R1, PN-259: an oval answered
        // UnsupportedProperty while the Attributes panel offered it).
        (NodeId::TextFrame(id), PropertyPath::FrameNonprinting) => {
            let new_val = expect_bool(path, value)?;
            let frame = find_text_frame_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = frame.nonprinting;
            frame.nonprinting = new_val;
            (
                Value::Bool(prev),
                InvalidationHint {
                    structural: true,
                    ..Default::default()
                },
            )
        }
        (NodeId::Rectangle(id), PropertyPath::FrameNonprinting) => {
            let new_val = expect_bool(path, value)?;
            let rect = find_rectangle_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = rect.nonprinting;
            rect.nonprinting = new_val;
            (
                Value::Bool(prev),
                InvalidationHint {
                    structural: true,
                    ..Default::default()
                },
            )
        }
        (
            NodeId::Oval(id) | NodeId::Polygon(id) | NodeId::GraphicLine(id),
            PropertyPath::FrameNonprinting,
        ) => {
            let new_val = expect_bool(path, value)?;
            let slot = match node {
                NodeId::Oval(_) => find_oval_mut(doc, id).map(|o| &mut o.nonprinting),
                NodeId::Polygon(_) => find_polygon_mut(doc, id).map(|p| &mut p.nonprinting),
                _ => find_graphic_line_mut(doc, id).map(|l| &mut l.nonprinting),
            }
            .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = std::mem::replace(slot, new_val);
            (
                Value::Bool(prev),
                InvalidationHint {
                    structural: true,
                    ..Default::default()
                },
            )
        }
        // ---- W2.5 — element-level visible / locked --------------
        // Kind-agnostic over the five page-item variants that carry
        // `CommonAttrs` (TextFrame / Rectangle / Oval / GraphicLine /
        // Polygon). `ElementVisible="false"` hides the item from the
        // render (structural rebuild); `ElementLocked` is paint-neutral
        // (the renderer ignores it — the canvas hit-tester gates
        // selection on it), so it carries an empty hint. Both round-trip
        // bytewise (plain `bool` parse fields).
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::GraphicLine(_)
            | NodeId::Polygon(_),
            PropertyPath::ElementVisible,
        ) => {
            let new_val = expect_bool(path, value)?;
            let slot = find_element_bool_mut(doc, node, ElementBoolField::Visible)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = *slot;
            *slot = new_val;
            (
                Value::Bool(prev),
                InvalidationHint {
                    structural: true,
                    ..Default::default()
                },
            )
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::GraphicLine(_)
            | NodeId::Polygon(_),
            PropertyPath::ElementLocked,
        ) => {
            let new_val = expect_bool(path, value)?;
            let slot = find_element_bool_mut(doc, node, ElementBoolField::Locked)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = *slot;
            *slot = new_val;
            (Value::Bool(prev), InvalidationHint::default())
        }
        // SDK Phase 5 (D3 completion) — applied object style on any
        // leaf page-item kind. The cascade resolves on next rebuild;
        // we only rewrite the per-item override ref here. Apply-an-
        // entity pattern: the wire shape is the same as a scalar
        // SetProperty, with Value::Text carrying the style's
        // `self_id`. Empty string clears the override (returns to
        // "[None]" in IDML terms). NodeId::Group is intentionally
        // excluded — IDML applies object styles to leaf items, not
        // structural containers.
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::AppliedObjectStyle,
        ) => {
            let new_val = expect_text(path, value)?;
            let field = find_applied_object_style_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = field.clone().unwrap_or_default();
            *field = if new_val.is_empty() {
                None
            } else {
                Some(new_val.clone())
            };
            (
                Value::Text(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // C-35 (v62) — move a page item to another LAYER. Same wire
        // shape as the object-style ref above (Value::Text carrying a
        // `<Layer>` self_id, empty string clears to the default
        // layer), and the same leaf-only addressing: a `<Group>` has
        // no `ItemLayer` in IDML, its members each carry their own.
        //
        // The invalidation is `structural`, not `frame_style`, and
        // that is the whole subtlety of this path. The renderer sorts
        // `frames_in_order` by `ItemLayer` BEFORE it paints (Q-10), so
        // changing one item's layer reorders the whole spread's paint
        // sequence and can change what occludes what several frames
        // away. Hinting `frame_style` here would repaint the item and
        // leave every other frame drawn in the old order.
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::ItemLayer,
        ) => {
            let new_val = expect_text(path, value)?;
            let field = find_item_layer_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = field.clone().unwrap_or_default();
            *field = if new_val.is_empty() {
                None
            } else {
                Some(new_val.clone())
            };
            (
                Value::Text(prev),
                InvalidationHint {
                    structural: true,
                    ..Default::default()
                },
            )
        }
        _ => {
            return Err(OperationError::UnsupportedProperty {
                node: node.clone(),
                path,
            })
        }
    };
    written(node, path, value, previous, invalidation)
}

/// True when `id` is one of `spread`'s page items (any of the six kinds).
fn spread_holds_item(spread: &paged_model::Spread, id: &str) -> bool {
    let is = |sid: &Option<String>| sid.as_deref() == Some(id);
    spread.text_frames.iter().any(|f| is(&f.self_id))
        || spread.rectangles.iter().any(|f| is(&f.self_id))
        || spread.ovals.iter().any(|f| is(&f.self_id))
        || spread.polygons.iter().any(|f| is(&f.self_id))
        || spread.graphic_lines.iter().any(|f| is(&f.self_id))
        || spread.groups.iter().any(|f| is(&f.self_id))
}
