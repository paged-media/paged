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

//! `SetProperty` — a symbol instance's own properties.

use super::*;

pub(super) fn apply(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    let (previous, invalidation) = match (node, path) {
        // ---- Engine ADR 1039 — a symbol instance's own properties -----
        (
            NodeId::Instance(id),
            PropertyPath::FrameTransform
            | PropertyPath::FrameOpacity
            | PropertyPath::FrameBlendMode
            | PropertyPath::ElementVisible
            | PropertyPath::ElementLocked
            | PropertyPath::ItemLayer
            | PropertyPath::SymbolInstanceTint
            | PropertyPath::SymbolInstanceNineSlice
            | PropertyPath::SymbolInstanceSymbol,
        ) => {
            // Replace Symbol (draw ADR 365): the target must be in the store.
            let replacement = if path == PropertyPath::SymbolInstanceSymbol {
                let next = expect_text(path, value)?;
                if !doc.symbols.iter().any(|d| d.id == next) {
                    return Err(OperationError::InvalidValue {
                        node: node.clone(),
                        path,
                        reason: format!("no symbol {next:?} in the document"),
                    });
                }
                Some(next)
            } else {
                None
            };
            let inst = doc
                .spreads
                .iter_mut()
                .flat_map(|p| p.spread.instances.iter_mut())
                .find(|i| i.self_id.as_deref() == Some(id.as_str()))
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let lengths = |v: &Value| match v {
                Value::Lengths(l) => Ok(l.clone()),
                _ => Err(OperationError::TypeMismatch {
                    path,
                    expected: "Lengths".to_string(),
                }),
            };
            let bad = |reason: &str| OperationError::InvalidValue {
                node: node.clone(),
                path,
                reason: reason.to_string(),
            };
            match path {
                PropertyPath::FrameTransform => {
                    let next =
                        expect_transform(path, value)?.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
                    let prev = std::mem::replace(&mut inst.item_transform, next);
                    (
                        Value::Transform(Some(prev)),
                        InvalidationHint {
                            frame_geometry: vec![node.clone()],
                            ..Default::default()
                        },
                    )
                }
                PropertyPath::FrameOpacity => {
                    let next = expect_length(path, value)?;
                    let prev = std::mem::replace(&mut inst.overrides.opacity, next);
                    (Value::Length(prev), frame_style_hint(node))
                }
                PropertyPath::FrameBlendMode => {
                    let next = expect_text(path, value)?;
                    let next = (!next.is_empty()).then_some(next);
                    let prev = std::mem::replace(&mut inst.overrides.blend_mode, next);
                    (
                        Value::Text(prev.unwrap_or_default()),
                        frame_style_hint(node),
                    )
                }
                PropertyPath::ElementVisible => {
                    let prev = std::mem::replace(&mut inst.visible, expect_bool(path, value)?);
                    (
                        Value::Bool(prev),
                        InvalidationHint {
                            structural: true,
                            ..Default::default()
                        },
                    )
                }
                PropertyPath::ElementLocked => {
                    let prev = std::mem::replace(&mut inst.locked, expect_bool(path, value)?);
                    (Value::Bool(prev), InvalidationHint::default())
                }
                PropertyPath::ItemLayer => {
                    let next = expect_text(path, value)?;
                    let next = (!next.is_empty()).then_some(next);
                    let prev = std::mem::replace(&mut inst.item_layer, next);
                    (
                        Value::Text(prev.unwrap_or_default()),
                        InvalidationHint {
                            structural: true,
                            ..Default::default()
                        },
                    )
                }
                PropertyPath::SymbolInstanceTint => {
                    let next = match lengths(value)?.as_slice() {
                        [] => None,
                        &[r, g, b, amount] => {
                            if [r, g, b, amount]
                                .iter()
                                .any(|v| !v.is_finite() || !(0.0..=1.0).contains(v))
                            {
                                return Err(bad("a tint is [r, g, b, amount], each 0..1"));
                            }
                            Some(paged_model::SymbolTint {
                                color: [r, g, b],
                                amount,
                            })
                        }
                        _ => return Err(bad("a tint is [r, g, b, amount], each 0..1")),
                    };
                    let prev = std::mem::replace(&mut inst.overrides.tint, next);
                    (
                        Value::Lengths(
                            prev.map(|t| vec![t.color[0], t.color[1], t.color[2], t.amount])
                                .unwrap_or_default(),
                        ),
                        frame_style_hint(node),
                    )
                }
                PropertyPath::SymbolInstanceNineSlice => {
                    let next = match lengths(value)?.as_slice() {
                        [] => None,
                        &[left, top, right, bottom] => {
                            if [left, top, right, bottom]
                                .iter()
                                .any(|v| !v.is_finite() || *v < 0.0)
                            {
                                return Err(bad("9-slice guides are four insets ≥ 0"));
                            }
                            Some(paged_model::NineSlice {
                                left,
                                top,
                                right,
                                bottom,
                            })
                        }
                        _ => return Err(bad("9-slice guides are [left, top, right, bottom]")),
                    };
                    let prev = std::mem::replace(&mut inst.nine_slice, next);
                    (
                        Value::Lengths(
                            prev.map(|n| vec![n.left, n.top, n.right, n.bottom])
                                .unwrap_or_default(),
                        ),
                        frame_style_hint(node),
                    )
                }
                PropertyPath::SymbolInstanceSymbol => {
                    let next = replacement.expect("validated above");
                    let prev = std::mem::replace(&mut inst.symbol, next);
                    (
                        Value::Text(prev),
                        InvalidationHint {
                            frame_geometry: vec![node.clone()],
                            ..Default::default()
                        },
                    )
                }
                _ => unreachable!("the arm lists the instance paths"),
            }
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
