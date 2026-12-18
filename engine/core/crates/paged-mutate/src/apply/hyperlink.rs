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

//! v53 — the hyperlink CREATE/REMOVE door.
//!
//! The IDML hyperlink model has three cooperating pieces, all of which the
//! parser + renderer already understood; what was missing was a way to
//! *create* them with a mutation:
//!
//! 1. a `HyperlinkTextSource` span — a run tagged `hyperlink_source = <id>`;
//! 2. a document-level `Hyperlink { source, destination }` in the designmap;
//! 3. a `HyperlinkDestination::Url(..)` in the designmap.
//!
//! The renderer's `links.rs` resolves a run's `hyperlink_source` →
//! `Hyperlink.source` → `Hyperlink.destination` → the destination URL to make
//! the span clickable. `InsertHyperlink` walks `[start, end)` (the same
//! CONTIGUOUS char-offset address space as `apply::character` — NOT the
//! `mutate::locate` byte+`\n` space; the range-styling ops this door sits
//! beside all walk char-contiguous), splitting runs at the boundaries and
//! tagging the middle pieces, then pushes the two designmap resources. The
//! inverse, `RemoveHyperlink`, untags by source id and drops the resources.

use crate::error::OperationError;
use crate::operation::{AppliedOperation, InvalidationHint, NodeId, Operation};
use paged_scene::Document;

use super::paragraph::split_run_at;

/// Paint-only frame-style invalidation for `story_id`'s host frame — tagging a
/// hyperlink source changes clickability + resolved paint, never line geometry,
/// so it repaints without re-running layout (mirrors the underline/strikethru
/// branch in `apply::character`).
pub(super) fn frame_style_hint(doc: &Document, story_id: &str) -> InvalidationHint {
    match doc.frame_for(story_id).and_then(|f| f.self_id.clone()) {
        Some(self_id) => InvalidationHint {
            frame_style: vec![NodeId::TextFrame(self_id)],
            ..Default::default()
        },
        None => InvalidationHint::default(),
    }
}

/// Tag every run of `story` whose `[run_start, run_end)` falls inside
/// `[start, end)` with `hyperlink_source`, splitting runs at the boundaries.
/// Contiguous char offsets. Returns the number of runs that ended up tagged.
pub(super) fn tag_source_over_range(
    story: &mut paged_model::Story,
    start: u32,
    end: u32,
    source_id: &str,
) -> u32 {
    let mut tagged = 0u32;
    let mut char_offset: u32 = 0;
    for para in story.paragraphs.iter_mut() {
        let para_chars: u32 = para
            .runs
            .iter()
            .map(|r| r.text.chars().count() as u32)
            .sum();
        let para_start = char_offset;
        let para_end = char_offset + para_chars;
        char_offset = para_end;

        if para_end <= start || para_start >= end {
            continue;
        }

        let original_runs: Vec<paged_model::CharacterRun> = std::mem::take(&mut para.runs);
        let mut new_runs: Vec<paged_model::CharacterRun> =
            Vec::with_capacity(original_runs.len() * 2);
        let mut local_offset: u32 = 0;

        for run in original_runs {
            let run_len = run.text.chars().count() as u32;
            let run_start = para_start + local_offset;
            let run_end = run_start + run_len;
            local_offset += run_len;

            if run_end <= start || run_start >= end {
                new_runs.push(run);
                continue;
            }

            let local_left = (run_start < start).then(|| start - run_start);
            let local_right = (run_end > end).then(|| end - run_start);

            match (local_left, local_right) {
                (None, None) => {
                    let mut mid = run;
                    mid.hyperlink_source = Some(source_id.to_string());
                    tagged += 1;
                    new_runs.push(mid);
                }
                (Some(split_at), None) => {
                    let (left, mut right) = split_run_at(run, split_at);
                    right.hyperlink_source = Some(source_id.to_string());
                    tagged += 1;
                    new_runs.push(left);
                    new_runs.push(right);
                }
                (None, Some(split_at)) => {
                    let (mut left, right) = split_run_at(run, split_at);
                    left.hyperlink_source = Some(source_id.to_string());
                    tagged += 1;
                    new_runs.push(left);
                    new_runs.push(right);
                }
                (Some(left_at), Some(right_at)) => {
                    let (left, rest) = split_run_at(run, left_at);
                    let (mut mid, right) = split_run_at(rest, right_at - left_at);
                    mid.hyperlink_source = Some(source_id.to_string());
                    tagged += 1;
                    new_runs.push(left);
                    new_runs.push(mid);
                    new_runs.push(right);
                }
            }
        }

        para.runs = new_runs;
    }
    tagged
}

/// v53 — make the story range `[start, end)` a native clickable link to `url`.
#[allow(clippy::too_many_arguments)]
pub(super) fn apply_insert_hyperlink(
    doc: &mut Document,
    story_id: &str,
    start: u32,
    end: u32,
    url: &str,
    source_id: &str,
    dest_id: &str,
    hyperlink_id: &str,
    page: Option<&str>,
    anchor: Option<&str>,
) -> Result<AppliedOperation, OperationError> {
    if start >= end {
        return Err(OperationError::InvalidPosition {
            parent: NodeId::Story(story_id.to_string()),
            position: start as usize,
            len: end as usize,
        });
    }
    // Uniqueness across the document — the IDML `Self` invariant the
    // page-item, table and anchored-frame inserts already enforce. A
    // minter that hands out a taken id is REJECTED here (and a batch
    // rolls back whole), never held as two hyperlinks under one id: a
    // real document once came back with `Hyperlink/ueef094` twice.
    if doc
        .designmap
        .hyperlinks
        .iter()
        .any(|h| h.self_id == hyperlink_id)
    {
        return Err(OperationError::DuplicateNodeId {
            id: hyperlink_id.to_string(),
        });
    }
    // Engine ADR 1394 — a link to a text anchor goes to the anchor and
    // makes no destination of its own.
    let mut mirror = None;
    let dest_id = match anchor {
        Some(a) => {
            mirror = text_anchor_destination(doc, a)?;
            a
        }
        None => {
            if doc
                .designmap
                .hyperlink_destinations
                .iter()
                .any(|d| d.self_id == dest_id)
            {
                return Err(OperationError::DuplicateNodeId {
                    id: dest_id.to_string(),
                });
            }
            dest_id
        }
    };
    let story_idx = doc
        .stories
        .iter()
        .position(|s| s.self_id == story_id)
        .ok_or_else(|| OperationError::NodeNotFound(NodeId::Story(story_id.to_string())))?;

    // v70 — a page destination must name a page of the document.
    if let Some(pid) = page {
        let exists = doc.spreads.iter().any(|parsed| {
            parsed
                .spread
                .pages
                .iter()
                .any(|p| p.self_id.as_deref() == Some(pid))
        });
        if !exists {
            return Err(OperationError::NodeNotFound(NodeId::Page(pid.to_string())));
        }
    }

    // The touched paragraphs as they are now: the undo puts back the one
    // run the link split, not three runs with identical attributes
    // (findings SCR-10, SH-204).
    let restore = super::story::capture_range_paragraphs(doc, story_id, None, start, end);
    tag_source_over_range(&mut doc.stories[story_idx].story, start, end, source_id);

    if anchor.is_none() {
        doc.designmap
            .hyperlink_destinations
            .push(paged_model::HyperlinkDestination {
                self_id: dest_id.to_string(),
                kind: match page {
                    Some(pid) => paged_model::HyperlinkDestinationKind::Page(pid.to_string()),
                    None => paged_model::HyperlinkDestinationKind::Url(url.to_string()),
                },
            });
    } else if let Some(m) = mirror.clone() {
        doc.designmap.hyperlink_destinations.push(m);
    }
    doc.designmap.hyperlinks.push(paged_model::Hyperlink {
        self_id: hyperlink_id.to_string(),
        name: None,
        source: Some(source_id.to_string()),
        destination: Some(dest_id.to_string()),
    });

    let invalidation = frame_style_hint(doc, story_id);
    Ok(AppliedOperation {
        op: Operation::InsertHyperlink {
            story_id: story_id.to_string(),
            start,
            end,
            url: url.to_string(),
            source_id: source_id.to_string(),
            dest_id: dest_id.to_string(),
            hyperlink_id: hyperlink_id.to_string(),
            page: page.map(str::to_string),
            anchor: anchor.map(str::to_string),
        },
        inverse: {
            let remove = Operation::RemoveHyperlink {
                story_id: story_id.to_string(),
                start,
                end,
                url: url.to_string(),
                source_id: source_id.to_string(),
                dest_id: dest_id.to_string(),
                hyperlink_id: hyperlink_id.to_string(),
                page: page.map(str::to_string),
            };
            // A story's anchor registered for the link is unregistered.
            let unregister = mirror.map(|m| Operation::RestoreHyperlink {
                state: serde_json::to_string(&super::hyperlink_edit::HyperlinkState {
                    hyperlink_id: hyperlink_id.to_string(),
                    source_id: None,
                    hyperlink: None,
                    destinations: vec![(m.self_id, None)],
                    spans: Vec::new(),
                    item_source: None,
                })
                .unwrap_or_default(),
            });
            let ops: Vec<Operation> = std::iter::once(remove)
                .chain(restore)
                .chain(unregister)
                .collect();
            match ops.len() {
                1 => ops.into_iter().next().expect("one op"),
                _ => Operation::Batch { ops },
            }
        },
        invalidation,
    })
}

/// v53 — the `InsertHyperlink` inverse: untag the source + drop the resources.
#[allow(clippy::too_many_arguments)]
pub(super) fn apply_remove_hyperlink(
    doc: &mut Document,
    story_id: &str,
    start: u32,
    end: u32,
    url: &str,
    source_id: &str,
    dest_id: &str,
    hyperlink_id: &str,
    page: Option<&str>,
) -> Result<AppliedOperation, OperationError> {
    let story_idx = doc
        .stories
        .iter()
        .position(|s| s.self_id == story_id)
        .ok_or_else(|| OperationError::NodeNotFound(NodeId::Story(story_id.to_string())))?;

    // Untag every run carrying this source (the range was already split on
    // insert, so a by-source sweep restores the semantic state exactly).
    for para in doc.stories[story_idx].story.paragraphs.iter_mut() {
        for run in para.runs.iter_mut() {
            if run.hyperlink_source.as_deref() == Some(source_id) {
                run.hyperlink_source = None;
            }
        }
    }
    doc.designmap
        .hyperlinks
        .retain(|h| h.self_id != hyperlink_id);
    // A text anchor is an anchor in its story, not the link's own: it
    // stays (engine ADR 1394, the delete rule).
    let anchor = doc
        .designmap
        .hyperlink_destinations
        .iter()
        .find(|d| d.self_id == dest_id)
        .filter(|d| matches!(d.kind, paged_model::HyperlinkDestinationKind::TextAnchor(_)))
        .map(|d| d.self_id.clone());
    if anchor.is_none() {
        doc.designmap
            .hyperlink_destinations
            .retain(|d| d.self_id != dest_id);
    }

    let invalidation = frame_style_hint(doc, story_id);
    Ok(AppliedOperation {
        op: Operation::RemoveHyperlink {
            story_id: story_id.to_string(),
            start,
            end,
            url: url.to_string(),
            source_id: source_id.to_string(),
            dest_id: dest_id.to_string(),
            hyperlink_id: hyperlink_id.to_string(),
            page: page.map(str::to_string),
        },
        inverse: Operation::InsertHyperlink {
            story_id: story_id.to_string(),
            start,
            end,
            url: url.to_string(),
            source_id: source_id.to_string(),
            dest_id: dest_id.to_string(),
            hyperlink_id: hyperlink_id.to_string(),
            page: page.map(str::to_string),
            anchor,
        },
        invalidation,
    })
}

/// Engine ADR 1394 — the text anchor `id` a link goes to: a registered
/// text destination (`None`: nothing to add), or an anchor in a story that
/// is not registered yet (`Some`: the destination to register, as import
/// registers every anchor it reads). Refused when `id` is neither.
pub(super) fn text_anchor_destination(
    doc: &Document,
    id: &str,
) -> Result<Option<paged_model::HyperlinkDestination>, OperationError> {
    use paged_model::HyperlinkDestinationKind as K;
    if let Some(d) = doc
        .designmap
        .hyperlink_destinations
        .iter()
        .find(|d| d.self_id == id)
    {
        return match d.kind {
            K::TextAnchor(_) => Ok(None),
            _ => Err(not_an_anchor(id)),
        };
    }
    doc.stories
        .iter()
        .find(|s| s.story.destinations.iter().any(|d| d.self_id == id))
        .map(|s| {
            Some(paged_model::HyperlinkDestination {
                self_id: id.to_string(),
                kind: K::TextAnchor(s.self_id.clone()),
            })
        })
        .ok_or_else(|| not_an_anchor(id))
}

fn not_an_anchor(id: &str) -> OperationError {
    OperationError::CollectionEntryNotFound {
        collection: "textAnchors".to_string(),
        id: id.to_string(),
    }
}
