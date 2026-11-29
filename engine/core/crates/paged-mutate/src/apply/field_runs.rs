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

//! Text fields in a story's runs: insert, delete and set a field's value
//! (moved out of `path_topology.rs`, which re-exports them).

use super::*;
use paged_scene::Document;

use crate::error::OperationError;
use crate::operation::{AppliedOperation, FieldKind, NodeId, Operation, PropertyPath};

pub(super) fn apply_insert_field(
    doc: &mut Document,
    story_id: &str,
    offset: u32,
    field: &FieldKind,
    content_offset: Option<u32>,
) -> Result<AppliedOperation, OperationError> {
    let story_idx = doc
        .stories
        .iter()
        .position(|s| s.self_id == story_id)
        .ok_or_else(|| {
            OperationError::NodeNotFound(NodeId::StoryRange {
                story_id: story_id.to_string(),
                start: offset,
                end: offset,
                cell: None,
                paragraph: None,
            })
        })?;
    // v69 — a caret-unit insertion point is converted against the story as
    // it is NOW, and the echoed op carries the resolved char offset.
    let offset = match content_offset {
        None => offset,
        Some(content) => paged_model::char_offset_of_content_offset(
            &doc.stories[story_idx].story.paragraphs,
            content,
        )
        .ok_or_else(|| OperationError::InvalidValue {
            node: NodeId::StoryRange {
                story_id: story_id.to_string(),
                start: content,
                end: content,
                cell: None,
                paragraph: None,
            },
            path: PropertyPath::AppliedCharacterStyle,
            reason: format!(
                "contentOffset {content} is past the end of the story or inside a character"
            ),
        })?,
    };
    // v43 (D-01) — plugin placeholders insert a TAGGED RUN (display
    // text + identity), not a single marker char; separate lane.
    if matches!(
        field,
        FieldKind::Placeholder { .. } | FieldKind::TextVariable { .. } | FieldKind::Word { .. }
    ) {
        return insert_tagged_run(doc, story_idx, story_id, offset, field);
    }
    let marker = field
        .marker_char()
        .expect("non-placeholder FieldKind has a marker char");
    let story = &mut doc.stories[story_idx].story;

    // Walk to the offset and insert the marker char into the run that
    // contains it (splitting nothing — a one-char insert just grows the
    // run's text). The page-number marker inherits the surrounding
    // run's formatting, which matches InDesign (the field takes the
    // character style at the insertion point).
    let total: u32 = story
        .paragraphs
        .iter()
        .flat_map(|p| p.runs.iter())
        .map(|r| r.text.chars().count() as u32)
        .sum();
    if offset > total {
        return Err(OperationError::InvalidValue {
            node: NodeId::StoryRange {
                story_id: story_id.to_string(),
                start: offset,
                end: offset,
                cell: None,
                paragraph: None,
            },
            path: PropertyPath::AppliedCharacterStyle,
            reason: format!("offset {offset} past end of story (len {total})"),
        });
    }

    let mut char_cursor: u32 = 0;
    let mut inserted = false;
    'outer: for para in story.paragraphs.iter_mut() {
        for run in para.runs.iter_mut() {
            let run_len = run.text.chars().count() as u32;
            // Insert when the offset falls within this run (inclusive of
            // its trailing boundary, so an offset at end-of-run lands
            // before the next run / at the run's tail).
            if offset <= char_cursor + run_len {
                let local = (offset - char_cursor) as usize;
                let byte = run
                    .text
                    .char_indices()
                    .nth(local)
                    .map(|(b, _)| b)
                    .unwrap_or(run.text.len());
                run.text.insert(byte, marker);
                inserted = true;
                break 'outer;
            }
            char_cursor += run_len;
        }
    }
    // Empty story (no runs at all): append a fresh run holding the
    // marker to the first (or a new) paragraph.
    if !inserted {
        if story.paragraphs.is_empty() {
            story.paragraphs.push(paged_model::Paragraph::default());
        }
        let para = story.paragraphs.last_mut().expect("ensured above");
        if let Some(run) = para.runs.last_mut() {
            run.text.push(marker);
        } else {
            let mut run = paged_model::CharacterRun::default();
            run.text.push(marker);
            para.runs.push(run);
        }
    }

    let invalidation = reflow_hint_for_story(doc, story_id);
    Ok(AppliedOperation {
        op: Operation::InsertField {
            story_id: story_id.to_string(),
            offset,
            field: field.clone(),
            content_offset: None,
        },
        // Undo removes the one marker char we inserted at `offset`.
        inverse: Operation::DeleteField {
            story_id: story_id.to_string(),
            offset,
            field: field.clone(),
        },
        invalidation,
    })
}

/// The text a text-variable instance bakes as its `ResultText`: the
/// decorated custom contents (the renderer re-resolves the other types at
/// emit time and falls back to this).
pub(crate) fn text_variable_display(var: &paged_model::TextVariable) -> String {
    format!(
        "{}{}{}",
        var.text_before.as_deref().unwrap_or(""),
        var.contents.as_deref().unwrap_or(""),
        var.text_after.as_deref().unwrap_or("")
    )
}

/// v43 (D-01) / v71 — insert a `FieldKind::Placeholder` or a
/// `FieldKind::TextVariable` instance as its own tagged run at the story
/// char `offset`, splitting the host run when the offset falls inside
/// one. The new run clones the surrounding run's formatting (the field
/// takes the character style at the insertion point, like the
/// page-number marker) and displays the placeholder's cached value (or
/// the `<key>` token while unresolved), or the variable's value.
fn insert_tagged_run(
    doc: &mut Document,
    story_idx: usize,
    story_id: &str,
    offset: u32,
    field: &FieldKind,
) -> Result<AppliedOperation, OperationError> {
    let mut word: Option<paged_model::WordField> = None;
    let (display, tag, variable) = match field {
        FieldKind::Placeholder { plugin, key, value } => {
            let tag = paged_model::PlaceholderField {
                plugin: plugin.to_string(),
                key: key.to_string(),
                value: value.clone(),
            };
            (tag.display_text(), Some(tag), None)
        }
        // Engine ADR 1022 — a Word field shows its result; without one,
        // its code in braces (what Word shows before a first update).
        FieldKind::Word { code, result } => {
            let parsed = paged_model::WordField::parse(code);
            let display = result.clone().unwrap_or_else(|| parsed.code_display());
            word = Some(parsed);
            (display, None, None)
        }
        FieldKind::TextVariable { variable_id } => {
            let var = doc
                .designmap
                .text_variables
                .iter()
                .find(|v| v.self_id == *variable_id)
                .ok_or_else(|| {
                    OperationError::NodeNotFound(NodeId::TextVariable(variable_id.clone()))
                })?;
            (text_variable_display(var), None, Some(variable_id.clone()))
        }
        _ => unreachable!("only tagged fields reach the tagged-run lane"),
    };
    let story = &mut doc.stories[story_idx].story;

    let total: u32 = story
        .paragraphs
        .iter()
        .flat_map(|p| p.runs.iter())
        .map(|r| r.text.chars().count() as u32)
        .sum();
    if offset > total {
        return Err(OperationError::InvalidValue {
            node: NodeId::StoryRange {
                story_id: story_id.to_string(),
                start: offset,
                end: offset,
                cell: None,
                paragraph: None,
            },
            path: PropertyPath::AppliedCharacterStyle,
            reason: format!("offset {offset} past end of story (len {total})"),
        });
    }

    // Locate the run hosting the offset (inclusive of its trailing
    // boundary — same convention as the marker-char lane).
    let mut char_cursor: u32 = 0;
    let mut target: Option<(usize, usize, usize)> = None;
    'outer: for (pi, para) in story.paragraphs.iter().enumerate() {
        for (ri, run) in para.runs.iter().enumerate() {
            let run_len = run.text.chars().count() as u32;
            if offset <= char_cursor + run_len {
                target = Some((pi, ri, (offset - char_cursor) as usize));
                break 'outer;
            }
            char_cursor += run_len;
        }
    }

    match target {
        Some((pi, ri, local)) => {
            let runs = &mut story.paragraphs[pi].runs;
            // Clone formatting from the host run; a clone of an
            // ordinary run carries no variable/placeholder tags of its
            // own to scrub except these two.
            let mut ph_run = runs[ri].clone();
            ph_run.text = display;
            ph_run.text_variable = variable;
            ph_run.placeholder = tag;
            ph_run.field = word;
            let host_len = runs[ri].text.chars().count();
            if local == 0 {
                runs.insert(ri, ph_run);
            } else if local == host_len {
                runs.insert(ri + 1, ph_run);
            } else {
                // Split the host run around the insertion point.
                let byte = runs[ri]
                    .text
                    .char_indices()
                    .nth(local)
                    .map(|(b, _)| b)
                    .expect("local < host_len");
                let mut tail = runs[ri].clone();
                tail.text = runs[ri].text[byte..].to_string();
                runs[ri].text.truncate(byte);
                runs.insert(ri + 1, ph_run);
                runs.insert(ri + 2, tail);
            }
        }
        // Story with no runs at all: append a fresh run to the last
        // (or a new) paragraph.
        None => {
            if story.paragraphs.is_empty() {
                story.paragraphs.push(paged_model::Paragraph::default());
            }
            let para = story.paragraphs.last_mut().expect("ensured above");
            para.runs.push(paged_model::CharacterRun {
                text: display,
                placeholder: tag,
                text_variable: variable,
                field: word,
                ..Default::default()
            });
        }
    }

    let field = field.clone();
    let invalidation = reflow_hint_for_story(doc, story_id);
    Ok(AppliedOperation {
        op: Operation::InsertField {
            story_id: story_id.to_string(),
            offset,
            field: field.clone(),
            content_offset: None,
        },
        // Undo removes the whole tagged run starting at `offset`.
        inverse: Operation::DeleteField {
            story_id: story_id.to_string(),
            offset,
            field,
        },
        invalidation,
    })
}

pub(super) fn apply_delete_field(
    doc: &mut Document,
    story_id: &str,
    offset: u32,
    field: &FieldKind,
) -> Result<AppliedOperation, OperationError> {
    let story_idx = doc
        .stories
        .iter()
        .position(|s| s.self_id == story_id)
        .ok_or_else(|| {
            OperationError::NodeNotFound(NodeId::StoryRange {
                story_id: story_id.to_string(),
                start: offset,
                end: offset,
                cell: None,
                paragraph: None,
            })
        })?;
    if let FieldKind::Placeholder { plugin, key, .. } = field {
        return delete_placeholder_run(doc, story_idx, story_id, offset, plugin, key);
    }
    if let FieldKind::TextVariable { variable_id } = field {
        return delete_variable_run(doc, story_idx, story_id, offset, variable_id);
    }
    if let FieldKind::Word { code, .. } = field {
        return delete_word_field_run(doc, story_idx, story_id, offset, code);
    }
    let marker = field
        .marker_char()
        .expect("non-placeholder FieldKind has a marker char");
    let story = &mut doc.stories[story_idx].story;

    let mut char_cursor: u32 = 0;
    let mut removed = false;
    'outer: for para in story.paragraphs.iter_mut() {
        for run in para.runs.iter_mut() {
            let run_len = run.text.chars().count() as u32;
            // The char to delete sits at `offset`; it must land within
            // this run (offset in [char_cursor, char_cursor+run_len)).
            if offset < char_cursor + run_len {
                let local = (offset - char_cursor) as usize;
                if let Some((byte, ch)) = run.text.char_indices().nth(local) {
                    if ch != marker {
                        return Err(OperationError::InvalidValue {
                            node: NodeId::StoryRange {
                                story_id: story_id.to_string(),
                                start: offset,
                                end: offset + 1,
                                cell: None,
                                paragraph: None,
                            },
                            path: PropertyPath::AppliedCharacterStyle,
                            reason: format!(
                                "expected field marker at offset {offset}, found {ch:?}"
                            ),
                        });
                    }
                    run.text.remove(byte);
                    removed = true;
                }
                break 'outer;
            }
            char_cursor += run_len;
        }
    }
    if !removed {
        return Err(OperationError::InvalidValue {
            node: NodeId::StoryRange {
                story_id: story_id.to_string(),
                start: offset,
                end: offset + 1,
                cell: None,
                paragraph: None,
            },
            path: PropertyPath::AppliedCharacterStyle,
            reason: format!("no field marker at offset {offset}"),
        });
    }

    let invalidation = reflow_hint_for_story(doc, story_id);
    Ok(AppliedOperation {
        op: Operation::DeleteField {
            story_id: story_id.to_string(),
            offset,
            field: field.clone(),
        },
        inverse: Operation::InsertField {
            story_id: story_id.to_string(),
            offset,
            field: field.clone(),
            content_offset: None,
        },
        invalidation,
    })
}

/// v43 (D-01) — remove the placeholder run with identity
/// `(plugin, key)` starting at the story char `offset`. The inverse
/// re-inserts with the run's CURRENT cached value (which may differ
/// from the op's `field.value` after `SetFieldValue` re-resolutions),
/// so delete-then-undo restores what was actually displayed.
fn delete_placeholder_run(
    doc: &mut Document,
    story_idx: usize,
    story_id: &str,
    offset: u32,
    plugin: &str,
    key: &str,
) -> Result<AppliedOperation, OperationError> {
    let story = &mut doc.stories[story_idx].story;
    let mut char_cursor: u32 = 0;
    let mut removed: Option<paged_model::PlaceholderField> = None;
    'outer: for para in story.paragraphs.iter_mut() {
        let mut ri = 0;
        while ri < para.runs.len() {
            let run = &para.runs[ri];
            let run_len = run.text.chars().count() as u32;
            let is_match = char_cursor == offset
                && run
                    .placeholder
                    .as_ref()
                    .is_some_and(|tag| tag.plugin == plugin && tag.key == key);
            if is_match {
                removed = para.runs.remove(ri).placeholder;
                break 'outer;
            }
            if char_cursor > offset {
                break 'outer;
            }
            char_cursor += run_len;
            ri += 1;
        }
    }
    let Some(tag) = removed else {
        return Err(OperationError::InvalidValue {
            node: NodeId::StoryRange {
                story_id: story_id.to_string(),
                start: offset,
                end: offset,
                cell: None,
                paragraph: None,
            },
            path: PropertyPath::AppliedCharacterStyle,
            reason: format!("no placeholder field ({plugin}, {key}) starting at offset {offset}"),
        });
    };

    let invalidation = reflow_hint_for_story(doc, story_id);
    Ok(AppliedOperation {
        op: Operation::DeleteField {
            story_id: story_id.to_string(),
            offset,
            field: FieldKind::Placeholder {
                plugin: plugin.to_string(),
                key: key.to_string(),
                value: tag.value.clone(),
            },
        },
        inverse: Operation::InsertField {
            story_id: story_id.to_string(),
            offset,
            field: FieldKind::Placeholder {
                plugin: tag.plugin,
                key: tag.key,
                value: tag.value,
            },
            content_offset: None,
        },
        invalidation,
    })
}

/// v71 — remove the text-variable instance run of `variable_id` that
/// starts at the story char `offset`.
fn delete_variable_run(
    doc: &mut Document,
    story_idx: usize,
    story_id: &str,
    offset: u32,
    variable_id: &str,
) -> Result<AppliedOperation, OperationError> {
    let story = &mut doc.stories[story_idx].story;
    let mut char_cursor: u32 = 0;
    let mut removed = false;
    'outer: for para in story.paragraphs.iter_mut() {
        let mut ri = 0;
        while ri < para.runs.len() {
            let run = &para.runs[ri];
            if char_cursor == offset && run.text_variable.as_deref() == Some(variable_id) {
                para.runs.remove(ri);
                removed = true;
                break 'outer;
            }
            if char_cursor > offset {
                break 'outer;
            }
            char_cursor += run.text.chars().count() as u32;
            ri += 1;
        }
    }
    if !removed {
        return Err(OperationError::InvalidValue {
            node: NodeId::StoryRange {
                story_id: story_id.to_string(),
                start: offset,
                end: offset,
                cell: None,
                paragraph: None,
            },
            path: PropertyPath::AppliedCharacterStyle,
            reason: format!("no instance of text variable {variable_id:?} at offset {offset}"),
        });
    }
    let field = FieldKind::TextVariable {
        variable_id: variable_id.to_string(),
    };
    let invalidation = reflow_hint_for_story(doc, story_id);
    Ok(AppliedOperation {
        op: Operation::DeleteField {
            story_id: story_id.to_string(),
            offset,
            field: field.clone(),
        },
        inverse: Operation::InsertField {
            story_id: story_id.to_string(),
            offset,
            field,
            content_offset: None,
        },
        invalidation,
    })
}

/// Engine ADR 1022 — remove the Word field run whose code is `code` that
/// starts at story char `offset`. The inverse inserts it again with the
/// result it showed.
fn delete_word_field_run(
    doc: &mut Document,
    story_idx: usize,
    story_id: &str,
    offset: u32,
    code: &str,
) -> Result<AppliedOperation, OperationError> {
    let story = &mut doc.stories[story_idx].story;
    let mut char_cursor: u32 = 0;
    let mut removed: Option<paged_model::CharacterRun> = None;
    'outer: for para in story.paragraphs.iter_mut() {
        let mut ri = 0;
        while ri < para.runs.len() {
            let run = &para.runs[ri];
            if char_cursor == offset && run.field.as_ref().is_some_and(|f| f.code == code.trim()) {
                removed = Some(para.runs.remove(ri));
                break 'outer;
            }
            if char_cursor > offset {
                break 'outer;
            }
            char_cursor += run.text.chars().count() as u32;
            ri += 1;
        }
    }
    let Some(run) = removed else {
        return Err(OperationError::InvalidValue {
            node: NodeId::StoryRange {
                story_id: story_id.to_string(),
                start: offset,
                end: offset,
                cell: None,
                paragraph: None,
            },
            path: PropertyPath::AppliedCharacterStyle,
            reason: format!("no Word field {code:?} at offset {offset}"),
        });
    };
    let invalidation = reflow_hint_for_story(doc, story_id);
    Ok(AppliedOperation {
        op: Operation::DeleteField {
            story_id: story_id.to_string(),
            offset,
            field: FieldKind::Word {
                code: code.to_string(),
                result: None,
            },
        },
        inverse: Operation::InsertField {
            story_id: story_id.to_string(),
            offset,
            field: FieldKind::Word {
                code: code.to_string(),
                result: Some(run.text),
            },
            content_offset: None,
        },
        invalidation,
    })
}

/// v43 (D-01) — `Operation::SetFieldValue`: update the cached display
/// value of the placeholder run containing `offset`. One undoable
/// step; the inverse carries the prior value and the run-start offset
/// (re-applying the inverse re-finds the run regardless of how the
/// new display's length shifted downstream offsets).
pub(super) fn apply_set_field_value(
    doc: &mut Document,
    story_id: &str,
    offset: u32,
    value: Option<&str>,
) -> Result<AppliedOperation, OperationError> {
    let story_idx = doc
        .stories
        .iter()
        .position(|s| s.self_id == story_id)
        .ok_or_else(|| {
            OperationError::NodeNotFound(NodeId::StoryRange {
                story_id: story_id.to_string(),
                start: offset,
                end: offset,
                cell: None,
                paragraph: None,
            })
        })?;
    let story = &mut doc.stories[story_idx].story;

    let mut char_cursor: u32 = 0;
    let mut hit: Option<(u32, Option<String>)> = None;
    'outer: for para in story.paragraphs.iter_mut() {
        for run in para.runs.iter_mut() {
            let run_len = run.text.chars().count() as u32;
            if let Some(tag) = run.placeholder.as_mut() {
                // The placeholder owning `offset`: starting exactly
                // here (run-start addressing — what the enumerate door
                // reports, and matches even a zero-length empty-value
                // run) or strictly inside its display span.
                if offset == char_cursor || (offset > char_cursor && offset < char_cursor + run_len)
                {
                    let prior = tag.value.clone();
                    tag.value = value.map(|v| v.to_string());
                    run.text = tag.display_text();
                    hit = Some((char_cursor, prior));
                    break 'outer;
                }
            } else if offset < char_cursor + run_len {
                // Strictly inside ordinary text — no field here. (An
                // offset AT a run boundary falls through to the next
                // run, so a placeholder starting right after plain
                // text is addressable by its start.)
                break 'outer;
            }
            char_cursor += run_len;
        }
    }
    let Some((run_start, prior)) = hit else {
        return Err(OperationError::InvalidValue {
            node: NodeId::StoryRange {
                story_id: story_id.to_string(),
                start: offset,
                end: offset,
                cell: None,
                paragraph: None,
            },
            path: PropertyPath::AppliedCharacterStyle,
            reason: format!("no placeholder field at offset {offset}"),
        });
    };

    let invalidation = reflow_hint_for_story(doc, story_id);
    Ok(AppliedOperation {
        op: Operation::SetFieldValue {
            story_id: story_id.to_string(),
            offset: run_start,
            value: value.map(|v| v.to_string()),
        },
        inverse: Operation::SetFieldValue {
            story_id: story_id.to_string(),
            offset: run_start,
            value: prior,
        },
        invalidation,
    })
}
