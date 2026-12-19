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

//! Engine ADR 1394 — Replace Font: every use of a family (or of one face
//! of it) set in another, in one undo step.
//!
//! A family is always some holder's own value: a paragraph or character
//! style's (the root style included) or a run's. The op changes the
//! style definitions that hold the face first, then gives the runs whose
//! face is still the old one (a run naming it itself, or a run whose
//! style asks for the face's style of a family another style holds) the
//! new face as their own. A use the styles answer is changed in the
//! style, so the text keeps its styles and their other uses follow.
//!
//! The inverse is the style writes' own inverses and each touched story's
//! paragraphs as they were (`ReplaceStoryParagraphs`), so undo lands on
//! the exact prior state, run boundaries included.

use paged_model::{CharacterRun, Paragraph};
use paged_scene::Document;

use crate::error::OperationError;
use crate::operation::{
    AppliedOperation, InvalidationHint, Operation, PropertyPath, StyleCollection, Value,
};

/// The face a use asks for, as the cascade resolves it.
fn matches(
    family: &str,
    style: Option<&str>,
    font: Option<&str>,
    font_style: Option<&str>,
) -> bool {
    font.map(str::trim) == Some(family.trim())
        && style.is_none_or(|s| font_style.filter(|f| !f.is_empty()) == Some(s))
}

/// Give every run of `paragraphs` (their tables' cells and footnotes
/// included) whose face is the old one the new face as its own. True when
/// any run changed.
fn replace_in_runs(
    doc: &Document,
    paragraphs: &mut [Paragraph],
    from: (&str, Option<&str>),
    to: (&str, Option<&str>),
) -> bool {
    let mut changed = false;
    for para in paragraphs.iter_mut() {
        let resolved: Vec<(Option<String>, Option<String>)> = para
            .runs
            .iter()
            .map(|run: &CharacterRun| {
                let r = doc.resolved_run_attrs(para, run);
                (r.font, r.font_style)
            })
            .collect();
        for (run, (font, font_style)) in para.runs.iter_mut().zip(resolved) {
            if matches(from.0, from.1, font.as_deref(), font_style.as_deref()) {
                run.font = Some(to.0.to_string());
                if let Some(style) = to.1 {
                    run.font_style = Some(style.to_string());
                }
                changed = true;
            }
        }
        if let Some(table) = para.table.as_mut() {
            for cell in table.cells.iter_mut() {
                changed |= replace_in_runs(doc, &mut cell.paragraphs, from, to);
            }
        }
        for note in para.footnotes.iter_mut() {
            changed |= replace_in_runs(doc, &mut note.paragraphs, from, to);
        }
    }
    changed
}

pub(super) fn apply_replace_font(
    doc: &mut Document,
    family: &str,
    style: Option<&str>,
    with_family: &str,
    with_style: Option<&str>,
) -> Result<AppliedOperation, OperationError> {
    let refuse = |reason: &str| OperationError::InvalidValue {
        node: super::layer::style_node_marker(family),
        path: PropertyPath::CharacterFontFamily,
        reason: reason.to_string(),
    };
    if family.trim().is_empty() || with_family.trim().is_empty() {
        return Err(refuse("a font replace names both families"));
    }
    if family.trim() == with_family.trim() && style == with_style {
        return Err(refuse("the face replaces itself"));
    }
    let mut inverses: Vec<Operation> = Vec::new();

    // The style definitions that hold the face.
    let mut style_writes: Vec<Operation> = Vec::new();
    let paragraph_styles: Vec<String> = doc.styles.paragraph_styles.keys().cloned().collect();
    for id in paragraph_styles {
        let def = &doc.styles.paragraph_styles[&id];
        let resolved = doc.styles.resolve_paragraph(&id);
        if def.font.is_some()
            && matches(
                family,
                style,
                def.font.as_deref(),
                resolved.font_style.as_deref(),
            )
        {
            style_writes.extend(style_ops(
                StyleCollection::Paragraph,
                &id,
                with_family,
                with_style,
            ));
        }
    }
    let character_styles: Vec<String> = doc.styles.character_styles.keys().cloned().collect();
    for id in character_styles {
        let def = &doc.styles.character_styles[&id];
        let resolved = doc.styles.resolve_character(&id);
        if def.font.is_some()
            && matches(
                family,
                style,
                def.font.as_deref(),
                resolved.font_style.as_deref(),
            )
        {
            style_writes.extend(style_ops(
                StyleCollection::Character,
                &id,
                with_family,
                with_style,
            ));
        }
    }
    let mut invalidation = InvalidationHint::default();
    for op in &style_writes {
        let applied = super::apply_inner(doc, op)?;
        invalidation.merge(applied.invalidation);
        inverses.push(applied.inverse);
    }

    // The runs whose face is still the old one, story by story.
    let mut restores: Vec<Operation> = Vec::new();
    for si in 0..doc.stories.len() {
        let mut paragraphs = doc.stories[si].story.paragraphs.clone();
        if !replace_in_runs(
            doc,
            &mut paragraphs,
            (family, style),
            (with_family, with_style),
        ) {
            continue;
        }
        let story = &mut doc.stories[si];
        let before = std::mem::replace(&mut story.story.paragraphs, paragraphs);
        let story_id = story.self_id.clone();
        restores.push(Operation::ReplaceStoryParagraphs {
            paragraphs_json: serde_json::to_string(&before).expect("paragraphs serialize"),
            story_id: story_id.clone(),
        });
        invalidation.merge(super::path_topology::reflow_hint_for_story(doc, &story_id));
    }
    if style_writes.is_empty() && restores.is_empty() {
        // Nothing asks for the face: no step to undo.
        let what = match style {
            Some(s) => format!("{family} {s}"),
            None => family.to_string(),
        };
        return Err(OperationError::CollectionEntryNotFound {
            collection: "fonts".to_string(),
            id: what,
        });
    }
    // Undo puts the runs back first, then the styles, in reverse order.
    inverses.reverse();
    restores.extend(inverses);
    // A style write moves every story set in the style.
    invalidation.structural |= !style_writes.is_empty();
    Ok(AppliedOperation {
        op: Operation::ReplaceFont {
            family: family.to_string(),
            style: style.map(str::to_string),
            with_family: with_family.to_string(),
            with_style: with_style.map(str::to_string),
        },
        inverse: Operation::Batch { ops: restores },
        invalidation,
    })
}

/// The writes that give style `id` the new face.
fn style_ops(
    collection: StyleCollection,
    id: &str,
    family: &str,
    style: Option<&str>,
) -> Vec<Operation> {
    let mut ops = vec![Operation::SetStyleProperty {
        collection,
        style_id: id.to_string(),
        path: PropertyPath::CharacterFontFamily,
        value: Value::Text(family.to_string()),
    }];
    if let Some(style) = style {
        ops.push(Operation::SetStyleProperty {
            collection,
            style_id: id.to_string(),
            path: PropertyPath::CharacterFontStyle,
            value: Value::Text(style.to_string()),
        });
    }
    ops
}
