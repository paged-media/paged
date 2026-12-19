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

//! `SetProperty` — a frame's placed content: fitting, the content transform, a PDF's page, adjustments and media.

use super::*;

pub(super) fn apply(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    if path == PropertyPath::ImageContentRotationAngle {
        return turn_content(doc, node, value);
    }
    let (previous, invalidation) = match (node, path) {
        // ---- SDK Phase 5 (v1 sweep) — frame fitting (Rectangle) ----
        // The placed-image crop set + fitting-type enum live in
        // `Rectangle::frame_fitting: Option<FrameFittingOption>`.
        // Both apply arms materialise a default FrameFitting when
        // the prior was `None`, preserving the other half. Other
        // page-item kinds raise UnsupportedProperty.
        (NodeId::Rectangle(id), PropertyPath::FrameFittingCrops) => {
            let new_bounds = expect_bounds(path, value)?;
            let rect = find_rectangle_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev_bounds = rect
                .frame_fitting
                .as_ref()
                .map(|f| {
                    [
                        f.top_crop.unwrap_or(0.0),
                        f.left_crop.unwrap_or(0.0),
                        f.bottom_crop.unwrap_or(0.0),
                        f.right_crop.unwrap_or(0.0),
                    ]
                })
                .unwrap_or([0.0; 4]);
            let prev_type = rect
                .frame_fitting
                .as_ref()
                .and_then(|f| f.fitting_on_empty_frame.clone());
            // Preserve the W0.3 alignment / auto-fit knobs across a
            // crop-only edit.
            let (prev_ref, prev_auto) = rect
                .frame_fitting
                .as_ref()
                .map(|f| (f.reference_point.clone(), f.auto_fit))
                .unwrap_or((None, None));
            rect.frame_fitting = Some(paged_model::FrameFittingOption {
                top_crop: Some(new_bounds[0]),
                left_crop: Some(new_bounds[1]),
                bottom_crop: Some(new_bounds[2]),
                right_crop: Some(new_bounds[3]),
                fitting_on_empty_frame: prev_type,
                reference_point: prev_ref,
                auto_fit: prev_auto,
            });
            (
                Value::Bounds(prev_bounds),
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // Engine ADR 1398 — an oval's or a polygon's fit, as a rectangle's.
        (
            NodeId::Rectangle(_) | NodeId::Oval(_) | NodeId::Polygon(_),
            PropertyPath::FrameFittingType,
        ) => {
            let new_val = expect_text(path, value)?;
            let rect = fitting_slot(doc, node)?;
            let prev_type = rect
                .as_ref()
                .and_then(|f| f.fitting_on_empty_frame.clone())
                .unwrap_or_default();
            let (prev_top, prev_left, prev_bottom, prev_right) = rect
                .as_ref()
                .map(|f| (f.top_crop, f.left_crop, f.bottom_crop, f.right_crop))
                .unwrap_or((None, None, None, None));
            let (prev_ref, prev_auto) = rect
                .as_ref()
                .map(|f| (f.reference_point.clone(), f.auto_fit))
                .unwrap_or((None, None));
            let new_type = if new_val.is_empty() {
                None
            } else {
                Some(new_val.clone())
            };
            // Clearing all knobs leaves frame_fitting at `None`
            // for honest defaults; otherwise materialise the
            // FrameFitting with the merged state.
            if new_type.is_none()
                && prev_top.is_none()
                && prev_left.is_none()
                && prev_bottom.is_none()
                && prev_right.is_none()
                && prev_ref.is_none()
                && prev_auto.is_none()
            {
                *rect = None;
            } else {
                *rect = Some(paged_model::FrameFittingOption {
                    top_crop: prev_top,
                    left_crop: prev_left,
                    bottom_crop: prev_bottom,
                    right_crop: prev_right,
                    fitting_on_empty_frame: new_type,
                    reference_point: prev_ref,
                    auto_fit: prev_auto,
                });
            }
            (
                Value::Text(prev_type),
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // ---- Phase F: ImageContentTransform -----------------------
        (NodeId::Rectangle(id), PropertyPath::ImageContentTransform) => {
            let new_transform = expect_transform(path, value)?;
            let rect = find_rectangle_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = rect.image_item_transform;
            rect.image_item_transform = new_transform;
            (
                Value::Transform(prev),
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // v66 — the same inner `<Image>` transform on the other two image
        // frames. The renderer has drawn `image_item_transform` for ovals
        // and polygons (clipped by their outline) and the IDML writer has
        // written it back all along; only the setter was missing, so a
        // commit that changed an image's size could not reach them.
        (NodeId::Oval(id), PropertyPath::ImageContentTransform) => {
            let new_transform = expect_transform(path, value)?;
            let oval =
                find_oval_mut(doc, id).ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = oval.image_item_transform;
            oval.image_item_transform = new_transform;
            (
                Value::Transform(prev),
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::Polygon(id), PropertyPath::ImageContentTransform) => {
            let new_transform = expect_transform(path, value)?;
            let poly = find_polygon_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = poly.image_item_transform;
            poly.image_item_transform = new_transform;
            (
                Value::Transform(prev),
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }

        // ============ W0.3 — frame fitting (ADR 1398: ovals, polygons) ===
        (
            NodeId::Rectangle(_) | NodeId::Oval(_) | NodeId::Polygon(_),
            PropertyPath::FrameFittingReferencePoint,
        ) => {
            let new_val = expect_text(path, value)?;
            let slot = fitting_slot(doc, node)?;
            let ff = slot.get_or_insert_with(Default::default);
            let prev = ff.reference_point.clone().unwrap_or_default();
            // Stored in IDML's `AnchorPoint` names, which InDesign writes
            // for `FittingAlignment`; the older `…Point` spellings are
            // read as their anchors. An open value is kept as given.
            ff.reference_point = if new_val.is_empty() {
                None
            } else {
                Some(
                    paged_model::fitting::fitting_anchor_name(&new_val)
                        .map_or_else(|| new_val.clone(), str::to_string),
                )
            };
            if ff.is_empty() {
                *slot = None;
            }
            (
                Value::Text(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // ============ engine ADR 1003 — a placed PDF's page ==========
        (
            NodeId::Rectangle(_) | NodeId::Oval(_) | NodeId::Polygon(_),
            PropertyPath::FramePdfPage,
        ) => (
            set_pdf_page(doc, node, path, value)?,
            InvalidationHint {
                frame_style: vec![node.clone()],
                ..Default::default()
            },
        ),
        (
            NodeId::Rectangle(_) | NodeId::Oval(_) | NodeId::Polygon(_),
            PropertyPath::FrameAutoFit,
        ) => {
            expect_flag(path, value)?;
            let slot = fitting_slot(doc, node)?;
            let ff = slot.get_or_insert_with(Default::default);
            let prev = replace_flag(&mut ff.auto_fit, path, value)?;
            // As the reference point above: an emptied option is dropped.
            if ff.is_empty() {
                *slot = None;
            }
            (
                prev,
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // Engine ADR 1037 — the picture's filter stack, replaced whole. Every
        // op is range-checked; the inverse carries the stack it replaced.
        (
            NodeId::Rectangle(_) | NodeId::Oval(_) | NodeId::Polygon(_),
            PropertyPath::FrameImageAdjustments,
        ) => {
            let Value::ImageAdjustments(ops) = value else {
                return Err(OperationError::TypeMismatch {
                    path,
                    expected: "ImageAdjustments".to_string(),
                });
            };
            if let Some(bad) = ops.iter().find(|op| !op.is_valid()) {
                return Err(OperationError::InvalidValue {
                    node: node.clone(),
                    path,
                    reason: format!("the {} op has a value out of its range", bad.name()),
                });
            }
            let slot = find_image_adjustments_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = std::mem::replace(slot, ops.clone());
            (
                Value::ImageAdjustments(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // Engine ADR 1027 — a rectangle's medium, replaced whole. A medium
        // out of range is refused; the inverse carries the one it replaced.
        (NodeId::Rectangle(_), PropertyPath::FrameMedia) => {
            let Value::Media(media) = value else {
                return Err(OperationError::TypeMismatch {
                    path,
                    expected: "Media".to_string(),
                });
            };
            if media.as_ref().is_some_and(|m| !m.is_valid()) {
                return Err(OperationError::InvalidValue {
                    node: node.clone(),
                    path,
                    reason: "the medium has a value out of its range (a part path under \
                             `paged/`, a link, a volume 0..=1, trims up to a day)"
                        .to_string(),
                });
            }
            let slot = find_media_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = std::mem::replace(slot, media.clone());
            (
                Value::Media(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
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

/// Engine ADR 1003 — `FramePdfPage` on a picture frame: the page of its
/// placed PDF, stored as `<PDFAttribute PageNumber>` spells it. Answers
/// the prior page (`None` when none was set) for the inverse.
fn set_pdf_page(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<Value, OperationError> {
    let refuse = |reason: String| OperationError::InvalidValue {
        node: node.clone(),
        path,
        reason,
    };
    let next = match expect_length(path, value)? {
        None => None,
        Some(n) if n.is_finite() && n >= 1.0 && n.fract() == 0.0 && n <= u32::MAX as f32 => {
            Some(n as u32)
        }
        Some(n) => {
            return Err(refuse(format!(
                "{n} is not a page number (a whole number >= 1)"
            )))
        }
    };
    let missing = || OperationError::NodeNotFound(node.clone());
    let (slot, link, bytes) = match node {
        NodeId::Rectangle(id) => {
            let r = find_rectangle_mut(doc, id).ok_or_else(missing)?;
            (
                &mut r.placed_pdf,
                r.image_link.is_some(),
                r.image_bytes.as_deref(),
            )
        }
        NodeId::Oval(id) => {
            let o = find_oval_mut(doc, id).ok_or_else(missing)?;
            (
                &mut o.placed_pdf,
                o.image_link.is_some(),
                o.image_bytes.as_deref(),
            )
        }
        NodeId::Polygon(id) => {
            let p = find_polygon_mut(doc, id).ok_or_else(missing)?;
            (
                &mut p.placed_pdf,
                p.image_link.is_some(),
                p.image_bytes.as_deref(),
            )
        }
        _ => {
            return Err(OperationError::UnsupportedProperty {
                node: node.clone(),
                path,
            })
        }
    };
    // Bytes the model holds say what they are; a link alone is taken at
    // its word (its bytes are the asset resolver's).
    match bytes {
        Some(b) if !b[..b.len().min(1024)].windows(5).any(|w| w == b"%PDF-") => {
            return Err(refuse("the frame's picture is not a PDF".to_string()));
        }
        None if !link && slot.is_none() => {
            return Err(refuse("the frame places no picture".to_string()));
        }
        _ => {}
    }
    let prev = slot.as_ref().and_then(|p| p.page_number);
    // Kept once the frame has one, so the export can clear a source
    // attribute (engine ADR 1003).
    if next.is_some() || slot.is_some() {
        slot.get_or_insert_with(Default::default).page_number = next;
    }
    Ok(Value::Length(prev.map(|n| n as f32)))
}

/// Engine ADR 1393 — `ImageContentRotationAngle`: the picture turned to
/// the angle asked about the centre of the frame's box (in the frame's
/// inner space, where the picture's transform lands; the RotateContent
/// gesture's pivot). A turn applied on the left keeps the decomposition's
/// scale, shear and mirroring, and the point under the pivot. The inverse
/// writes the matrix back, so undo is exact.
fn turn_content(
    doc: &mut Document,
    node: &NodeId,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    let path = PropertyPath::ImageContentRotationAngle;
    let angle = expect_length(path, value)?.unwrap_or(0.0);
    let (bounds, slot) = match node {
        NodeId::Rectangle(id) => {
            find_rectangle_mut(doc, id).map(|f| (f.bounds, &mut f.image_item_transform))
        }
        NodeId::Oval(id) => find_oval_mut(doc, id).map(|f| (f.bounds, &mut f.image_item_transform)),
        NodeId::Polygon(id) => {
            find_polygon_mut(doc, id).map(|f| (f.bounds, &mut f.image_item_transform))
        }
        _ => {
            return Err(OperationError::UnsupportedProperty {
                node: node.clone(),
                path,
            })
        }
    }
    .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
    let Some(previous) = *slot else {
        return Err(OperationError::InvalidValue {
            node: node.clone(),
            path,
            reason: "the picture fills the frame and has no transform of its own to turn; \
                     fit it first"
                .to_string(),
        });
    };
    let current = crate::operation::decompose_transform(Some(previous)).angle_deg;
    let pivot = (
        (bounds.left + bounds.right) * 0.5,
        (bounds.top + bounds.bottom) * 0.5,
    );
    *slot = Some(turn_about(previous, (angle - current).to_radians(), pivot));
    Ok(AppliedOperation {
        op: Operation::SetProperty {
            node: node.clone(),
            path,
            value: value.clone(),
        },
        inverse: Operation::SetProperty {
            node: node.clone(),
            path: PropertyPath::ImageContentTransform,
            value: Value::Transform(Some(previous)),
        },
        invalidation: InvalidationHint {
            frame_geometry: vec![node.clone()],
            ..Default::default()
        },
    })
}

/// `m` turned by `theta` (radians) about `pivot`, a point of `m`'s output
/// space: `T(pivot) · R(theta) · T(−pivot) · m`.
fn turn_about(m: [f32; 6], theta: f32, pivot: (f32, f32)) -> [f32; 6] {
    let (s, c) = theta.sin_cos();
    let [a, b, cc, d, tx, ty] = m;
    [
        c * a - s * b,
        s * a + c * b,
        c * cc - s * d,
        s * cc + c * d,
        c * tx - s * ty + (1.0 - c) * pivot.0 + s * pivot.1,
        s * tx + c * ty - s * pivot.0 + (1.0 - c) * pivot.1,
    ]
}

/// Engine ADR 1398 — the fitting option of a rectangle, an oval or a polygon.
fn fitting_slot<'a>(
    doc: &'a mut Document,
    node: &NodeId,
) -> Result<&'a mut Option<paged_model::FrameFittingOption>, OperationError> {
    let slot = match node {
        NodeId::Rectangle(id) => find_rectangle_mut(doc, id).map(|r| &mut r.frame_fitting),
        NodeId::Oval(id) => find_oval_mut(doc, id).map(|r| &mut r.frame_fitting),
        NodeId::Polygon(id) => find_polygon_mut(doc, id).map(|r| &mut r.frame_fitting),
        _ => None,
    };
    slot.ok_or_else(|| OperationError::NodeNotFound(node.clone()))
}
