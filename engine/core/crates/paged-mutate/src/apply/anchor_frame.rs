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

//! Engine ADR 1394 — anchor an existing frame in a story, as InDesign's
//! Anchored Object > Insert does with a frame dragged into text: the page
//! item leaves its spread and becomes an anchored object at a story offset,
//! inline (a character of its line) or custom (placed from the anchor by an
//! offset). It keeps its id, its look, its picture or its story.
//!
//! The op is the two ops it is made of, applied in order: `RemoveNode` of
//! the page item, then `InsertAnchoredFrame` restoring the frame converted
//! to an anchored one. Its inverse is theirs, reversed, so undo puts the
//! page item back where it stood, in its z-order and on its layer.

use paged_model::{AnchoredFrame, AnchoredFrameKind, AnchoredObjectSetting, Bounds};
use paged_scene::Document;

use crate::error::OperationError;
use crate::operation::{AnchoredFrameInsertKind, AppliedOperation, NodeId, Operation};

fn refused(node: &NodeId, reason: impl Into<String>) -> OperationError {
    OperationError::InvalidValue {
        node: node.clone(),
        path: crate::PropertyPath::AnchoredPosition,
        reason: reason.into(),
    }
}

/// The page item as an anchored frame of the same look: every property the
/// two share by name carries over (the anchored frame reads them as the
/// page item does), a text frame keeps its story, a graphic frame its
/// picture. Its geometry is its size: an anchored frame is placed by its
/// anchor, not its spread.
fn anchored_copy(doc: &Document, node: &NodeId) -> Result<AnchoredFrame, OperationError> {
    let missing = || OperationError::NodeNotFound(node.clone());
    let (value, kind, bounds, text_wrap, inset_spacing) = match node {
        NodeId::TextFrame(id) => {
            let mut held = None;
            for parsed in &doc.spreads {
                let s = &parsed.spread;
                if let Some(i) = s
                    .text_frames
                    .iter()
                    .position(|f| f.self_id.as_deref() == Some(id))
                {
                    if s.groups
                        .iter()
                        .any(|g| g.members.contains(&paged_model::FrameRef::TextFrame(i)))
                    {
                        return Err(refused(node, "a group's member is anchored with its group"));
                    }
                    held = Some(&s.text_frames[i]);
                }
            }
            let f = held.ok_or_else(missing)?;
            let story = f.parent_story.as_deref();
            let frames = doc
                .spreads
                .iter()
                .flat_map(|p| p.spread.text_frames.iter())
                .filter(|o| o.parent_story.as_deref() == story)
                .count();
            if frames > 1 || f.next_text_frame.is_some() {
                return Err(refused(node, "a threaded text frame cannot be anchored"));
            }
            (
                serde_json::to_value(f),
                AnchoredFrameKind::TextFrame,
                f.bounds,
                f.text_wrap.clone(),
                f.inset_spacing,
            )
        }
        NodeId::Rectangle(id) => {
            let mut held = None;
            for parsed in &doc.spreads {
                let s = &parsed.spread;
                if let Some(i) = s
                    .rectangles
                    .iter()
                    .position(|f| f.self_id.as_deref() == Some(id))
                {
                    if s.groups
                        .iter()
                        .any(|g| g.members.contains(&paged_model::FrameRef::Rectangle(i)))
                    {
                        return Err(refused(node, "a group's member is anchored with its group"));
                    }
                    held = Some(&s.rectangles[i]);
                }
            }
            let f = held.ok_or_else(missing)?;
            (
                serde_json::to_value(f),
                AnchoredFrameKind::Rectangle,
                f.bounds,
                f.text_wrap.clone(),
                None,
            )
        }
        other => {
            return Err(refused(
                other,
                "only a text frame or a graphic frame is anchored",
            ))
        }
    };
    let item = value.map_err(|e| refused(node, format!("the frame does not encode: {e}")))?;
    let base = serde_json::to_value(AnchoredFrame::default()).expect("a frame encodes");
    let (Some(item), Some(mut merged)) = (item.as_object(), base.as_object().cloned()) else {
        return Err(refused(node, "the frame does not encode as an object"));
    };
    // Every field the two share by name, kept where it reads as the
    // anchored frame's (a shared name of another type is left out).
    for (key, v) in item {
        if !merged.contains_key(key) {
            continue;
        }
        let was = merged.insert(key.clone(), v.clone());
        if serde_json::from_value::<AnchoredFrame>(serde_json::Value::Object(merged.clone()))
            .is_err()
        {
            if let Some(was) = was {
                merged.insert(key.clone(), was);
            }
        }
    }
    let mut frame: AnchoredFrame = serde_json::from_value(serde_json::Value::Object(merged))
        .map_err(|e| refused(node, format!("the frame does not convert: {e}")))?;
    frame.frame_kind = kind;
    let (w, h) = (bounds.right - bounds.left, bounds.bottom - bounds.top);
    frame.bounds = Some(Bounds {
        top: 0.0,
        left: 0.0,
        bottom: h,
        right: w,
    });
    frame.item_transform = None;
    // The picture sat in the frame's own coordinates, which now start at 0.
    if let Some(t) = frame.image_item_transform.as_mut() {
        t[4] -= bounds.left;
        t[5] -= bounds.top;
    }
    frame.layout.text_wrap = text_wrap;
    frame.layout.inset_spacing = inset_spacing;
    Ok(frame)
}

/// Engine ADR 1394 — anchor page item `node` (a text or graphic frame) in
/// story `story_id` at char `offset` (in `paragraph`, when given):
/// `custom` places it from the anchor by (`x_offset`, `y_offset`) pt, else
/// it is inline. One undo step.
#[allow(clippy::too_many_arguments)]
pub(super) fn apply_anchor_frame(
    doc: &mut Document,
    node: &NodeId,
    story_id: &str,
    offset: u32,
    paragraph: Option<u32>,
    custom: bool,
    x_offset: f32,
    y_offset: f32,
) -> Result<AppliedOperation, OperationError> {
    let mut frame = anchored_copy(doc, node)?;
    if frame.parent_story.as_deref() == Some(story_id) {
        return Err(refused(
            node,
            "a text frame cannot be anchored in its own story",
        ));
    }
    frame.setting = Some(AnchoredObjectSetting {
        anchored_position: Some(if custom { "Anchored" } else { "InlinePosition" }.to_string()),
        anchor_x_offset: if custom { x_offset } else { 0.0 },
        anchor_y_offset: if custom { y_offset } else { 0.0 },
        ..frame.setting.take().unwrap_or_default()
    });
    let self_id = frame.self_id.clone().unwrap_or_default();
    let bounds = frame.bounds.unwrap_or(Bounds {
        top: 0.0,
        left: 0.0,
        bottom: 0.0,
        right: 0.0,
    });
    let text = frame.frame_kind == AnchoredFrameKind::TextFrame;
    let insert = Operation::InsertAnchoredFrame {
        story_id: story_id.to_string(),
        offset,
        width: bounds.right,
        height: bounds.bottom,
        image_uri: None,
        self_id,
        paragraph,
        frame_kind: if text {
            AnchoredFrameInsertKind::Text
        } else {
            AnchoredFrameInsertKind::default()
        },
        frame_story: frame.parent_story.clone(),
        layout: None,
        restore: Some(serde_json::to_string(&frame).expect("a frame encodes")),
        cell: None,
    };
    let removed = super::apply_inner(doc, &Operation::RemoveNode { node: node.clone() })?;
    let inserted = match super::apply_inner(doc, &insert) {
        Ok(applied) => applied,
        Err(e) => {
            // Put the page item back: the op lands whole or not at all.
            super::apply_inner(doc, &removed.inverse)?;
            return Err(e);
        }
    };
    let mut invalidation = removed.invalidation;
    invalidation.merge(inserted.invalidation);
    Ok(AppliedOperation {
        op: Operation::AnchorFrame {
            node: node.clone(),
            story_id: story_id.to_string(),
            offset,
            paragraph,
            custom,
            x_offset,
            y_offset,
        },
        inverse: Operation::Batch {
            ops: vec![inserted.inverse, removed.inverse],
        },
        invalidation,
    })
}
