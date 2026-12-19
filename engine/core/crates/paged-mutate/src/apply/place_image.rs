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

//! v43 (D-14) — `Operation::PlaceImage`: set/clear a graphic frame's
//! `image_link` (the parsed `LinkResourceURI` lane the renderer
//! resolves through `AssetResolver::resolve_image`) plus the
//! `FittingOnEmptyFrame` fit (rectangles, ovals and polygons). The op deliberately does
//! NOT touch `has_image_element` / `image_bytes` /
//! `image_item_transform`: a uri the resolver can't serve leaves the
//! frame rendering exactly as before (no missing-image badge for a
//! plugin-placed link), and a frame whose IDML embedded inline image
//! bytes keeps rendering those (inline bytes outrank the link in the
//! renderer — the same precedence parsed documents get).

use paged_scene::Document;

use super::anchored_look::anchored_picture_mut;
use super::helpers::{find_oval_mut, find_polygon_mut, find_rectangle_mut};
use crate::error::OperationError;
use crate::operation::{AppliedOperation, InvalidationHint, NodeId, Operation, PropertyPath};

pub(super) fn apply_place_image(
    doc: &mut Document,
    frame: &NodeId,
    image_uri: Option<&str>,
    fit: Option<&str>,
) -> Result<AppliedOperation, OperationError> {
    // `fit` rides IDML's `<FrameFittingOption>`, which nests in a
    // rectangle, an oval or a polygon (engine ADR 1398: the latter two).
    let slots = match frame {
        // A picture frame standing in text is a Rectangle of its story.
        NodeId::Rectangle(id) if super::anchored_look::names_anchored(doc, frame) => {
            anchored_picture_mut(doc, id).map(|f| (&mut f.image_link, &mut f.frame_fitting))
        }
        NodeId::Rectangle(id) => {
            find_rectangle_mut(doc, id).map(|r| (&mut r.image_link, &mut r.frame_fitting))
        }
        NodeId::Oval(id) => {
            find_oval_mut(doc, id).map(|r| (&mut r.image_link, &mut r.frame_fitting))
        }
        NodeId::Polygon(id) => {
            find_polygon_mut(doc, id).map(|r| (&mut r.image_link, &mut r.frame_fitting))
        }
        other => {
            return Err(OperationError::InvalidValue {
                node: other.clone(),
                path: PropertyPath::FrameFittingType,
                reason: "PlaceImage targets Rectangle / Oval / Polygon frames".to_string(),
            })
        }
    };
    let (link, fitting) = slots.ok_or_else(|| OperationError::NodeNotFound(frame.clone()))?;
    let prior_link = std::mem::replace(link, image_uri.map(|u| u.to_string()));
    let mut prior_fit: Option<String> = None;
    if let Some(fit) = fit {
        let prev_type = fitting
            .as_ref()
            .and_then(|f| f.fitting_on_empty_frame.clone());
        // Inverse vocabulary: `Some("")` = "fit was unset"
        // (mirrors the FrameFittingType property arm's
        // empty-string-clears convention).
        prior_fit = Some(prev_type.unwrap_or_default());
        let new_type = (!fit.is_empty()).then(|| fit.to_string());
        match fitting.as_mut() {
            Some(f) => {
                f.fitting_on_empty_frame = new_type;
                // Clearing the last knob leaves no fitting option,
                // so undoing a fit on a frame that had none
                // restores none (finding SCR-5).
                if f.is_empty() {
                    *fitting = None;
                }
            }
            None => {
                if new_type.is_some() {
                    *fitting = Some(paged_model::FrameFittingOption {
                        fitting_on_empty_frame: new_type,
                        ..Default::default()
                    });
                }
            }
        }
    }

    let invalidation = InvalidationHint {
        frame_geometry: vec![frame.clone()],
        ..Default::default()
    };
    Ok(AppliedOperation {
        op: Operation::PlaceImage {
            frame: frame.clone(),
            image_uri: image_uri.map(|u| u.to_string()),
            fit: fit.map(|f| f.to_string()),
        },
        inverse: Operation::PlaceImage {
            frame: frame.clone(),
            image_uri: prior_link,
            // `None` when the forward op didn't touch the fit.
            fit: prior_fit,
        },
        invalidation,
    })
}
