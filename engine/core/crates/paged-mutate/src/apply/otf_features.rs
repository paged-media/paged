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

//! `characterOtfFeatures` — the OpenType tag view onto a run's discrete
//! features (engine ADR 134, amendment 2026-12-21). The tags and the rule
//! that settles each feature are `paged_model::otf_tags`; this is the
//! mutate side: the run's fields in and out, and what its styles give it.

use paged_model::otf_tags::{self, OtfSettings, TagValue};
use paged_model::CharacterRun;
use paged_scene::Document;

use crate::error::OperationError;
use crate::operation::{CellAddr, PropertyPath, Value};

/// A `characterOtfFeatures` value, read; refused as the path's type
/// mismatch, with the reason.
pub(super) fn parse_value(path: PropertyPath, value: &Value) -> Result<TagValue, OperationError> {
    let Value::Text(text) = value else {
        return Err(OperationError::TypeMismatch {
            path,
            expected: "Text".to_string(),
        });
    };
    otf_tags::parse(text).map_err(|reason| OperationError::TypeMismatch {
        path,
        expected: format!("OpenType feature tags ({reason})"),
    })
}

/// What a run's character style, nested style and paragraph style give
/// it — the cascade `Document::resolved_run_attrs` composes with, without
/// the run's own fields.
fn inherited(
    doc: &Document,
    paragraph: &paged_model::Paragraph,
    run: &CharacterRun,
) -> OtfSettings {
    let probe = CharacterRun {
        character_style: run.character_style.clone(),
        nested_character_style: run.nested_character_style.clone(),
        ..CharacterRun::default()
    };
    let attrs = doc.resolved_run_attrs(paragraph, &probe);
    OtfSettings {
        ligatures: attrs.ligatures_on,
        otf: attrs.otf,
    }
}

/// [`inherited`] for every run of the paragraphs a range op addresses (the
/// story's, or a cell's), by paragraph and run index.
pub(super) fn inherited_by_run(
    doc: &Document,
    story_idx: usize,
    cell: Option<&CellAddr>,
) -> Vec<Vec<OtfSettings>> {
    let story = &doc.stories[story_idx].story;
    let paragraphs = match cell {
        None => Some(&story.paragraphs),
        Some(c) => paged_model::cell_paragraphs_in(&story.paragraphs, &c.table_id, c.col, c.row),
    };
    paragraphs
        .into_iter()
        .flatten()
        .map(|p| p.runs.iter().map(|r| inherited(doc, p, r)).collect())
        .collect()
}

/// Write `value` onto `run`: its `ligatures_on`, its `otf` toggles and
/// the tags they cannot hold (`otf_features`). Returns the run's own
/// reading before and the value written. The range op's inverse restores
/// the touched paragraphs whole, so undo is exact.
pub(super) fn set_run_otf_features(
    run: &mut CharacterRun,
    path: PropertyPath,
    value: &Value,
    inherited: &OtfSettings,
) -> Result<(Value, Value), OperationError> {
    let parsed = parse_value(path, value)?;
    let mut own = OtfSettings {
        ligatures: run.ligatures_on,
        otf: std::mem::take(&mut run.otf),
    };
    let prev = otf_tags::tags(&own, run.otf_features.as_deref());
    otf_tags::apply(&parsed, &mut own, &mut run.otf_features, inherited);
    run.ligatures_on = own.ligatures;
    run.otf = own.otf;
    Ok((Value::Text(prev), value.clone()))
}
