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

//! Engine ADR 1398 — a label on a run of text: `SetProperty
//! (PluginMetadata)` on a `StoryRange` writes the `x-paged:` key on each
//! character of the range ([`paged_model::CharacterRun::labels`]), so the
//! label moves with its words through edits around them, and the query
//! index finds the labelled span (`storyRange[label.<key>…]`): a lasting
//! binding target for a text selection.

use paged_model::review::{isolate_para_chars, story_char_pieces};
use paged_scene::Document;

use crate::error::OperationError;
use crate::operation::{
    AppliedOperation, InvalidationHint, NodeId, Operation, PropertyPath, Value,
};

pub(super) fn apply_range_label(
    doc: &mut Document,
    node: &NodeId,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    let invalid = |reason: String| OperationError::InvalidValue {
        node: node.clone(),
        path: PropertyPath::PluginMetadata,
        reason,
    };
    let NodeId::StoryRange {
        story_id,
        start,
        end,
        cell,
        ..
    } = node
    else {
        return Err(invalid("a range label is written on a story range".into()));
    };
    let Value::PluginMetadata {
        key,
        value: new_value,
        caller,
        ..
    } = value
    else {
        return Err(invalid("expected Value::PluginMetadata".into()));
    };
    super::metadata_gate::label_gate(key, new_value.as_deref(), caller.as_deref())
        .map_err(invalid)?;
    if start >= end {
        return Err(invalid(format!("empty range: start={start} >= end={end}")));
    }
    let inverse =
        super::story::capture_range_paragraphs(doc, story_id, cell.as_ref(), *start, *end)
            .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
    let parsed = doc
        .stories
        .iter_mut()
        .find(|s| &s.self_id == story_id)
        .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
    let paragraphs = super::cell_paragraphs_mut(&mut parsed.story, cell.as_ref())
        .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
    for (pi, from, to) in story_char_pieces(paragraphs, *start, *end) {
        let para = &mut paragraphs[pi];
        for ri in isolate_para_chars(para, from, to) {
            let labels = &mut para.runs[ri].labels;
            match new_value {
                Some(v) => {
                    labels.insert(key.clone(), v.clone());
                }
                None => {
                    labels.remove(key);
                }
            }
        }
    }
    Ok(AppliedOperation {
        op: Operation::SetProperty {
            node: node.clone(),
            path: PropertyPath::PluginMetadata,
            value: value.clone(),
        },
        inverse,
        // A label is invisible to the renderer.
        invalidation: InvalidationHint::default(),
    })
}
