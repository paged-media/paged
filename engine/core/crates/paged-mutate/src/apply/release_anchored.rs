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

//! Engine ADR 1500 — release an anchored object onto its spread, as
//! InDesign's Object > Anchored Object > Release does: the frame leaves its
//! text and stands on the spread where it was drawn, keeping its id, its
//! look and its picture or story; its marker is gone.
//!
//! The op is the two ops it is made of, applied in order: `RemoveAnchoredFrame`
//! (whose inverse puts the whole frame back at its character) and an
//! `InsertNode` of the page item, captured whole. Its inverse is theirs,
//! reversed, so undo anchors the frame again where it was.

use paged_model::{AnchoredFrame, AnchoredFrameKind, Bounds};
use paged_scene::Document;
use serde::{de::DeserializeOwned, Serialize};

use crate::error::OperationError;
use crate::operation::{AppliedOperation, NodeId, NodeSpec, Operation};

fn refused(id: &str, reason: impl Into<String>) -> OperationError {
    OperationError::InvalidValue {
        node: NodeId::Rectangle(id.to_string()),
        path: crate::PropertyPath::AnchoredPosition,
        reason: reason.into(),
    }
}

/// `base` with every field it shares by name with `af` taken from `af`,
/// where the value reads as `base`'s (a shared name of another type is
/// left out): the converse of `anchor_frame`'s copy.
fn merged<T: Serialize + DeserializeOwned>(base: T, af: &AnchoredFrame) -> Result<T, String> {
    let base = serde_json::to_value(base).map_err(|e| e.to_string())?;
    let frame = serde_json::to_value(af).map_err(|e| e.to_string())?;
    let (Some(frame), Some(mut out)) = (frame.as_object(), base.as_object().cloned()) else {
        return Err("the frame does not encode as an object".to_string());
    };
    for (key, v) in frame {
        if !out.contains_key(key) {
            continue;
        }
        let was = out.insert(key.clone(), v.clone());
        if serde_json::from_value::<T>(serde_json::Value::Object(out.clone())).is_err() {
            if let Some(was) = was {
                out.insert(key.clone(), was);
            }
        }
    }
    serde_json::from_value(serde_json::Value::Object(out)).map_err(|e| e.to_string())
}

/// The anchored frame as the page item of the same look, its box at
/// (`x`, `y`) on the spread: what [`apply_release_anchored_frame`] inserts,
/// with its picture's bytes beside it.
fn page_item(
    af: &AnchoredFrame,
    x: f32,
    y: f32,
    layer: Option<String>,
) -> Result<(NodeId, String, Option<bytes::Bytes>), OperationError> {
    let id = af.self_id.clone().unwrap_or_default();
    let b = af.bounds.unwrap_or(Bounds {
        top: 0.0,
        left: 0.0,
        bottom: 0.0,
        right: 0.0,
    });
    let size = Bounds {
        top: 0.0,
        left: 0.0,
        bottom: b.bottom - b.top,
        right: b.right - b.left,
    };
    let mut own = af.clone();
    let bytes = own.image_bytes.take();
    // The picture sits in the frame's own coordinates, which now start at 0.
    if let Some(t) = own.image_item_transform.as_mut() {
        t[4] -= b.left;
        t[5] -= b.top;
    }
    let at = Some([1.0, 0.0, 0.0, 1.0, x, y]);
    let bad = |e: String| refused(&id, format!("the frame does not convert: {e}"));
    let (node, item) = match af.frame_kind {
        AnchoredFrameKind::TextFrame => {
            let base = super::path_topology::new_text_frame(id.clone(), size, None);
            let mut f = merged(base, &own).map_err(bad)?;
            f.bounds = size;
            f.item_transform = at;
            f.item_layer = layer;
            f.text_wrap = own.layout.text_wrap;
            f.inset_spacing = own.layout.inset_spacing.or(f.inset_spacing);
            (NodeId::TextFrame(id.clone()), serde_json::to_value(f))
        }
        AnchoredFrameKind::Rectangle => {
            let base = super::path_topology::new_rectangle(id.clone(), size, None);
            let mut r = merged(base, &own).map_err(bad)?;
            r.bounds = size;
            r.item_transform = at;
            r.item_layer = layer;
            r.text_wrap = own.layout.text_wrap;
            (NodeId::Rectangle(id.clone()), serde_json::to_value(r))
        }
        AnchoredFrameKind::Group => {
            return Err(refused(&id, "an anchored group is not released"));
        }
    };
    let item = item.map_err(|e| bad(e.to_string()))?;
    Ok((node, serde_json::json!({ "item": item }).to_string(), bytes))
}

/// Engine ADR 1500 — release anchored frame `self_id` onto spread `at.0`,
/// its box's top-left at `at.1` (spread pt): where the build drew it.
/// `at` `None` (the frame is not on a page) is refused. One undo step.
pub(super) fn apply_release_anchored_frame(
    doc: &mut Document,
    self_id: &str,
    at: Option<&(String, [f32; 2])>,
) -> Result<AppliedOperation, OperationError> {
    let (story_idx, frame) = doc
        .stories
        .iter()
        .enumerate()
        .find_map(|(i, s)| {
            paged_model::anchored_frame_in(&s.story.paragraphs, self_id).map(|f| (i, f.clone()))
        })
        .ok_or_else(|| OperationError::NodeNotFound(NodeId::Rectangle(self_id.to_string())))?;
    let Some((spread_id, [x, y])) = at else {
        return Err(refused(
            self_id,
            "the anchored object is not on a page: its text is overset, or no face sets it",
        ));
    };
    let story_id = doc.stories[story_idx].self_id.clone();
    // A group's member is found in the group, not in a paragraph.
    if super::anchored_frame::locate_anchored_frame(doc, self_id).is_none() {
        return Err(refused(
            self_id,
            "a member of an anchored group is released with its group",
        ));
    }
    let front = super::new_item_layer::front_open_layer(&doc.designmap);
    let layer = {
        let spread = super::helpers::find_spread_mut(doc, spread_id)
            .ok_or_else(|| OperationError::NodeNotFound(NodeId::Spread(spread_id.clone())))?;
        super::new_item_layer::new_item_layer(&spread.spread, front)
    };
    let (node, json, image_bytes) = page_item(&frame, *x, *y, layer)?;
    let position = {
        let spread = super::helpers::find_spread_mut(doc, spread_id)
            .ok_or_else(|| OperationError::NodeNotFound(NodeId::Spread(spread_id.clone())))?;
        match &node {
            NodeId::TextFrame(_) => spread.spread.text_frames.len(),
            _ => spread.spread.rectangles.len(),
        }
    };
    let removed = super::apply_inner(
        doc,
        &Operation::RemoveAnchoredFrame {
            story_id,
            self_id: self_id.to_string(),
        },
    )?;
    let insert = Operation::InsertNode {
        parent: NodeId::Spread(spread_id.clone()),
        position,
        node: NodeSpec::Captured {
            node,
            json,
            image_bytes,
        },
        z_slot: None,
    };
    let inserted = match super::apply_inner(doc, &insert) {
        Ok(applied) => applied,
        Err(e) => {
            // Anchor it back: the op lands whole or not at all.
            super::apply_inner(doc, &removed.inverse)?;
            return Err(e);
        }
    };
    // It keeps what it shows, in words; the item's removal takes that along.
    if let Some(text) = frame.alt_text {
        if let Some(spread) = super::helpers::find_spread_mut(doc, spread_id) {
            spread.spread.alt_texts.insert(self_id.to_string(), text);
        }
    }
    let mut invalidation = removed.invalidation;
    invalidation.merge(inserted.invalidation);
    Ok(AppliedOperation {
        op: Operation::ReleaseAnchoredFrame {
            self_id: self_id.to_string(),
            at: at.cloned(),
        },
        inverse: Operation::Batch {
            ops: vec![inserted.inverse, removed.inverse],
        },
        invalidation,
    })
}
