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

//! Engine ADR 1399 — a remedy the template's author approved, put in force
//! on one target of a text field, or taken away. The remedy's record is a
//! label on the target's frame (`x-paged:template-remedy`), with the
//! frame's auto-sizing before it; a `lines` remedy makes the frame grow in
//! height to hold its text. One undo step: the inverse is the batch's.

use paged_scene::Document;
use paged_template::{OverflowRemedy, PolicyIndex, RemedyRecord, REMEDY_KEY};

use crate::error::OperationError;
use crate::operation::{AppliedOperation, NodeId, Operation, PropertyPath, Value};

/// The remedy record on the frame `frame_id`, when it carries one.
pub fn remedy_record(doc: &Document, frame_id: &str) -> Option<RemedyRecord> {
    doc.spreads.iter().find_map(|p| {
        p.spread
            .labels
            .get(frame_id)
            .and_then(|pairs| pairs.iter().find(|(k, _)| k == REMEDY_KEY))
            .and_then(|(_, raw)| RemedyRecord::from_label(raw))
    })
}

/// Put `remedy` in force on the text frame `frame_id`, a target of the
/// text field `field`, or (`None`) take the one in force there away.
/// Refused unless the field's author approves the remedy.
pub(super) fn apply_field_remedy(
    doc: &mut Document,
    field: &str,
    frame_id: &str,
    remedy: Option<OverflowRemedy>,
) -> Result<AppliedOperation, OperationError> {
    let node = NodeId::TextFrame(frame_id.to_string());
    let refuse = |reason: &str| OperationError::InvalidValue {
        node: node.clone(),
        path: PropertyPath::TextFrameAutoSizing,
        reason: reason.to_string(),
    };
    let Some(frame) = doc.text_frame(frame_id) else {
        return Err(OperationError::NodeNotFound(node.clone()));
    };
    let auto_sizing = frame
        .auto_sizing
        .map(super::helpers::auto_sizing_as_idml)
        .map(str::to_string);
    let (index, _) = PolicyIndex::build(doc);
    let Some(def) = index.text_field(frame_id).filter(|f| f.name == field) else {
        return Err(refuse(&format!(
            "the frame is not a target of the text field “{field}”"
        )));
    };
    let record = remedy_record(doc, frame_id);
    let (sizing, label) = match remedy {
        Some(remedy) => {
            if !def.constraints.remedies.contains(&remedy) {
                return Err(refuse(&format!(
                    "the author of “{field}” does not approve this remedy"
                )));
            }
            if record.as_ref().is_some_and(|r| r.remedy == remedy) {
                return Err(refuse("the remedy is in force there already"));
            }
            let record = RemedyRecord {
                field: field.to_string(),
                remedy,
                // A remedy that replaces another keeps the frame's own
                // sizing from before the first.
                auto_sizing: record.map_or(auto_sizing, |r| r.auto_sizing),
            };
            let sizing = match remedy {
                OverflowRemedy::Lines { .. } => "HeightOnly".to_string(),
            };
            (sizing, Some(record.to_label()))
        }
        None => {
            let Some(record) = record else {
                return Err(refuse("no remedy is in force there"));
            };
            (record.auto_sizing.unwrap_or_default(), None)
        }
    };
    let batch = Operation::Batch {
        ops: vec![
            Operation::SetProperty {
                node: node.clone(),
                path: PropertyPath::TextFrameAutoSizing,
                value: Value::Text(sizing),
            },
            Operation::SetProperty {
                node: node.clone(),
                path: PropertyPath::PluginMetadata,
                value: Value::PluginMetadata {
                    key: REMEDY_KEY.to_string(),
                    value: label,
                    caller: None,
                    prev: None,
                },
            },
        ],
    };
    let applied = super::apply_inner(doc, &batch)?;
    Ok(AppliedOperation {
        op: Operation::ApplyFieldRemedy {
            field: field.to_string(),
            frame_id: frame_id.to_string(),
            remedy,
        },
        inverse: applied.inverse,
        invalidation: applied.invalidation,
    })
}
