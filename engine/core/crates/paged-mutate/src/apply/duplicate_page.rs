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

use std::collections::HashMap;

use super::*;
use paged_scene::{Document, ParsedStory};

use super::duplicate_nodes::{next_story_number, relink_copied_story, story_blocker};
use crate::error::OperationError;
use crate::operation::{AppliedOperation, InvalidationHint, NodeId, Operation, PropertyPath};

// ---------------------------------------------------------------------------
// W0.5 — duplicate page
// ---------------------------------------------------------------------------
//
// paged.data D-23: a duplicate is a COPY, as in InDesign. Each text frame
// on the page gets a copy of its story (fresh `Story/u<n>`, hyperlink
// sources re-minted with their `<Hyperlink>`s), so editing the copy never
// edits the original; frames threaded to each other on the page stay
// threaded to each other in the copy, and a thread that leaves the page is
// cut (the copy holds the whole story, as InDesign's does). Every side map
// keyed by an item's or the page's `Self` — margins, labels, image
// metadata, pasted-in children, opacity masks — is re-keyed to the clone's
// ids; before, the page came back without its margins.
//
// A story holding something with an id of its own (a table, an anchored
// object, a footnote) is refused, by the same rule `duplicateElements`
// applies: a copy would put that id in the document twice.

/// The redo payload: the cloned spread plus the stories and hyperlinks
/// the clone owns, in one object: a payload written before D-23 is a bare
/// [`SpreadRestore`].
#[derive(serde::Serialize)]
struct PageClone {
    #[serde(flatten)]
    spread: SpreadRestore,
    #[serde(flatten)]
    owned: Owned,
}

#[derive(Default, serde::Serialize, serde::Deserialize)]
#[serde(default)]
struct Owned {
    stories: Vec<ParsedStory>,
    hyperlinks: Vec<paged_model::Hyperlink>,
    /// Engine ADR 1312 (amendment 2026-11-14) — the copy of a page of a
    /// facing document: once in place as its own spread, the pages re-pair
    /// with it right after its page.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pair: bool,
}

impl PageClone {
    /// Both halves from the object: `flatten` would compile the readers of all
    /// page items once more.
    fn read(json: &str) -> Result<PageClone, serde_json::Error> {
        let mut spread: serde_json::Value = serde_json::from_str(json)?;
        let owned = ["stories", "hyperlinks", "pair"]
            .into_iter()
            .filter_map(|key| spread.as_object_mut()?.remove_entry(key));
        let owned = serde_json::Value::Object(owned.collect());
        Ok(PageClone {
            owned: serde_json::from_value(owned)?,
            spread: serde_json::from_value(spread)?,
        })
    }
}

fn invalid(page: &str, reason: impl Into<String>) -> OperationError {
    OperationError::InvalidValue {
        node: NodeId::Page(page.to_string()),
        path: PropertyPath::PageBounds,
        reason: reason.into(),
    }
}

fn first_page_id(spread: &paged_model::Spread) -> String {
    spread
        .pages
        .first()
        .and_then(|p| p.self_id.clone())
        .unwrap_or_default()
}

/// Re-materialise a captured clone (redo, and the undo of its removal).
fn restore_clone(
    doc: &mut Document,
    page: &str,
    json: &str,
) -> Result<AppliedOperation, OperationError> {
    let clone = PageClone::read(json)
        .map_err(|e| invalid(page, format!("malformed duplicate-page payload: {e}")))?;
    let cloned_page_id = first_page_id(&clone.spread.spread);
    if let Some(s) = clone
        .owned
        .stories
        .iter()
        .find(|s| doc.stories.iter().any(|d| d.self_id == s.self_id))
    {
        return Err(OperationError::DuplicateNodeId {
            id: s.self_id.clone(),
        });
    }
    let story_ids: Vec<String> = clone
        .owned
        .stories
        .iter()
        .map(|s| s.self_id.clone())
        .collect();
    let hyperlink_ids: Vec<String> = clone
        .owned
        .hyperlinks
        .iter()
        .map(|h| h.self_id.clone())
        .collect();
    let index = clone.spread.index.min(doc.spreads.len());
    // The re-pairing starts where the source page's spread does, as on the
    // first application.
    let repair = clone.owned.pair.then(|| {
        let source = doc
            .spreads
            .iter()
            .position(|p| {
                p.spread
                    .pages
                    .iter()
                    .any(|pg| pg.self_id.as_deref() == Some(page))
            })
            .unwrap_or(index.saturating_sub(1));
        super::page_layout::repair_start(doc, source)
    });
    doc.spreads.insert(
        index,
        paged_scene::ParsedSpread {
            src: clone.spread.src,
            spread: clone.spread.spread,
        },
    );
    doc.stories.extend(clone.owned.stories);
    doc.designmap.hyperlinks.extend(clone.owned.hyperlinks);
    let remove = Operation::RemovePageClone {
        page: page.to_string(),
        cloned_page: cloned_page_id.clone(),
        story_ids,
        hyperlink_ids,
    };
    let inverse = match repair {
        Some(start) => pair_up(doc, start, page, &cloned_page_id, remove)?,
        None => remove,
    };
    Ok(AppliedOperation {
        op: Operation::DuplicatePage {
            page: page.to_string(),
            clone_spread_json: Some(json.to_string()),
        },
        inverse,
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

/// Engine ADR 1312 (amendment 2026-11-14) — re-pair a facing document's
/// pages from spread `start` with the copy `cloned_page`, in place as its
/// own spread, put right after its page `page`. The undo puts those
/// spreads back as they were with the copy alone in its spread, then
/// removes it the way a single-page copy is removed (`remove`).
fn pair_up(
    doc: &mut Document,
    start: usize,
    page: &str,
    cloned_page: &str,
    remove: Operation,
) -> Result<Operation, OperationError> {
    let placed = super::page_layout::capture(doc, start, false)?;
    super::page_layout::relayout(
        doc,
        start,
        true,
        |_| true,
        Some(super::page_layout::Place {
            page: cloned_page,
            after: Some(page),
        }),
    );
    Ok(Operation::Batch {
        ops: vec![
            Operation::RestoreSpreads {
                first: start,
                capture_json: placed,
            },
            remove,
        ],
    })
}

pub(super) fn apply_duplicate_page(
    doc: &mut Document,
    page: &str,
    clone_spread_json: Option<&str>,
) -> Result<AppliedOperation, OperationError> {
    // Redo path — re-materialise the captured clone verbatim.
    if let Some(json) = clone_spread_json {
        return restore_clone(doc, page, json);
    }

    let src_idx = doc
        .spreads
        .iter()
        .position(|p| {
            p.spread
                .pages
                .iter()
                .any(|pg| pg.self_id.as_deref() == Some(page))
        })
        .ok_or_else(|| OperationError::NodeNotFound(NodeId::Page(page.to_string())))?;
    // Engine ADR 1312 (amendment 2026-11-14) — in a facing document the
    // copy is the page and what sits on it, cut out of its spread; the
    // pages re-pair with the copy right after its page.
    let facing = super::page_layout::is_facing(doc);
    let source = if facing {
        super::page_layout::page_unit(&doc.spreads[src_idx].spread, page)
            .ok_or_else(|| OperationError::NodeNotFound(NodeId::Page(page.to_string())))?
    } else if doc.spreads[src_idx].spread.pages.len() != 1 {
        return Err(invalid(
            page,
            "duplicating a page out of a multi-page spread is not supported in v1",
        ));
    } else {
        doc.spreads[src_idx].spread.clone()
    };

    // The stories the copy needs, in frame order, each validated before
    // anything is written.
    let story_sources = copied_story_sources(doc, &source, page)?;

    // Deep-clone the source spread, then give every `Self` a fresh id.
    // The floor is the document's whole shared `u<hex>` line — hyperlinks
    // and sections included — not the spreads alone, which handed out ids
    // a designmap object already held.
    let mut clone = paged_scene::ParsedSpread {
        src: String::new(),
        spread: source,
    };
    let mut next = crate::ids::highest_u_hex_id(doc) + 1;
    let renamed = fresh_ids(&mut clone.spread, &mut next);
    // A page's `Name` is its folio, which InDesign recomputes for a copy;
    // kept, every page a merge duplicated printed the template's "1".
    // Without one the section rules number the copy where it lands.
    for pg in &mut clone.spread.pages {
        pg.name = None;
        // Engine ADR 1011 — a placed page's copy lands beside it on the
        // canvas, one default gap to its right, instead of on top of it;
        // an unplaced page's copy takes its own default slot.
        if let Some([x, y]) = pg.canvas_origin {
            let width = pg.bounds.right - pg.bounds.left;
            pg.canvas_origin = Some([x + width + paged_model::CANVAS_PAGE_GAP_PT, y]);
        }
    }

    // The stories: one copy per distinct story, threads kept inside the
    // page and cut where they leave it.
    let first = next_story_number(doc);
    let (stories, hyperlinks) = copy_stories(
        &doc.stories,
        &mut doc.designmap,
        first,
        &story_sources,
        &mut clone.spread,
        &renamed,
    );

    // Stack the clone below everything on the pasteboard (same rule as
    // InsertPage) so spread AABBs never overlap.
    let max_bottom = pasteboard_bottom(doc);
    clone.spread.item_transform = Some([1.0, 0.0, 0.0, 1.0, 0.0, max_bottom + SPREAD_STACK_GAP_PT]);
    let cloned_spread_self = clone.spread.self_id.clone().unwrap_or_default();
    clone.src = format!("Spreads/Spread_{cloned_spread_self}.xml");
    let cloned_page_id = first_page_id(&clone.spread);

    let insert_index = src_idx + 1;
    let added_links: Vec<paged_model::Hyperlink> = doc
        .designmap
        .hyperlinks
        .iter()
        .filter(|h| hyperlinks.contains(&h.self_id))
        .cloned()
        .collect();
    // Capture the materialised clone so redo re-creates the exact ids.
    let capture = PageClone {
        spread: SpreadRestore {
            index: insert_index,
            src: clone.src.clone(),
            spread: clone.spread.clone(),
        },
        owned: Owned {
            stories: stories.clone(),
            hyperlinks: added_links,
            pair: facing,
        },
    };
    let json = serde_json::to_string(&capture)
        .map_err(|e| invalid(page, format!("duplicate-page capture failed: {e}")))?;

    let story_ids: Vec<String> = stories.iter().map(|s| s.self_id.clone()).collect();
    doc.spreads.insert(insert_index, clone);
    doc.stories.extend(stories);
    let remove = Operation::RemovePageClone {
        page: page.to_string(),
        cloned_page: cloned_page_id.clone(),
        story_ids,
        hyperlink_ids: hyperlinks,
    };
    let inverse = if facing {
        let start = super::page_layout::repair_start(doc, src_idx);
        pair_up(doc, start, page, &cloned_page_id, remove)?
    } else {
        remove
    };

    Ok(AppliedOperation {
        op: Operation::DuplicatePage {
            page: page.to_string(),
            clone_spread_json: Some(json),
        },
        inverse,
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

/// The stories the text frames of `source` hold, each once, in frame
/// order; refused when one holds something with an id of its own.
fn copied_story_sources(
    doc: &Document,
    source: &paged_model::Spread,
    page: &str,
) -> Result<Vec<String>, OperationError> {
    let mut story_sources: Vec<String> = Vec::new();
    for f in &source.text_frames {
        let Some(sid) = f.parent_story.as_deref() else {
            continue;
        };
        if story_sources.iter().any(|s| s == sid) {
            continue;
        }
        let Some(parsed) = doc.stories.iter().find(|s| s.self_id == sid) else {
            continue;
        };
        if let Some(what) = story_blocker(&parsed.story) {
            return Err(invalid(
                page,
                format!(
                    "text frame {:?}'s story holds {what}, which carries an id of its own — \
                     a copy of the page would put that id in the document twice",
                    f.self_id.as_deref().unwrap_or_default()
                ),
            ));
        }
        story_sources.push(sid.to_string());
    }
    Ok(story_sources)
}

/// One copy per story of `story_sources` (fresh `Story/u<n>` from `first`
/// on, hyperlink sources re-minted in `designmap`), the copied frames of
/// `spread` re-pointed at them and their threads kept inside the copy.
/// Returns the copies and the ids of the hyperlinks they made.
fn copy_stories(
    doc_stories: &[ParsedStory],
    designmap: &mut paged_model::DesignMap,
    first: usize,
    story_sources: &[String],
    spread: &mut paged_model::Spread,
    renamed: &HashMap<String, String>,
) -> (Vec<ParsedStory>, Vec<String>) {
    let mut new_story: HashMap<String, String> = HashMap::new();
    let mut stories: Vec<ParsedStory> = Vec::new();
    let mut hyperlinks: Vec<String> = Vec::new();
    for (story_n, sid) in (first..).zip(story_sources) {
        let id = format!("Story/u{story_n}");
        let mut story = doc_stories
            .iter()
            .find(|s| s.self_id == *sid)
            .expect("validated above")
            .story
            .clone();
        hyperlinks.extend(relink_copied_story(designmap, &mut story, &id));
        stories.push(ParsedStory {
            // No source part — minted post-parse, the writer's signal to
            // emit a full story.
            src: String::new(),
            self_id: id.clone(),
            story,
        });
        new_story.insert(sid.clone(), id);
    }
    for f in &mut spread.text_frames {
        if let Some(sid) = f.parent_story.as_ref() {
            if let Some(id) = new_story.get(sid) {
                f.parent_story = Some(id.clone());
            }
        }
        f.next_text_frame = match f.next_text_frame.as_deref() {
            Some(t) if !t.is_empty() && t != "n" => renamed.get(t).cloned(),
            other => other.map(str::to_string),
        };
    }
    (stories, hyperlinks)
}

/// The bottom of everything on the pasteboard, where a copy is stacked
/// (the rule `InsertPage` follows) so spread boxes never overlap.
fn pasteboard_bottom(doc: &Document) -> f32 {
    let mut max_bottom: f32 = 0.0;
    for parsed in &doc.spreads {
        let sty = parsed.spread.item_transform.map(|m| m[5]).unwrap_or(0.0);
        for p in &parsed.spread.pages {
            let pty = p.item_transform.map(|m| m[5]).unwrap_or(0.0);
            max_bottom = max_bottom.max(sty + pty + p.bounds.bottom);
        }
    }
    max_bottom
}

/// The pages a `DuplicatePage` redo payload puts in place: every page of
/// the copied spread (engine ADR 1397: a whole spread's copy has several).
/// Empty for a payload that does not read.
pub fn clone_page_ids(json: &str) -> Vec<String> {
    PageClone::read(json)
        .map(|c| {
            let pages = c.spread.spread.pages.iter();
            pages.filter_map(|p| p.self_id.clone()).collect()
        })
        .unwrap_or_default()
}

/// Engine ADR 1397 — the copy of the whole spread `spread` (its `Self` id,
/// or the id of one of its pages), as the `DuplicatePage` redo payload
/// that puts it in place right after the source: every page and item with
/// a fresh id, each text frame's story copied (threads kept inside the
/// copy, cut where they leave it), the copy stacked below the pasteboard.
/// Returns the source spread's first page (the op's `page`) and the
/// payload. The document is not changed; refused for a story holding
/// something with an id of its own, as `DuplicatePage` refuses it.
pub fn spread_copy(doc: &Document, spread: &str) -> Result<(String, String), OperationError> {
    let src_idx = doc
        .spreads
        .iter()
        .position(|p| {
            p.spread.self_id.as_deref() == Some(spread)
                || p.spread
                    .pages
                    .iter()
                    .any(|pg| pg.self_id.as_deref() == Some(spread))
        })
        .ok_or_else(|| OperationError::NodeNotFound(NodeId::Spread(spread.to_string())))?;
    let source = doc.spreads[src_idx].spread.clone();
    let page = first_page_id(&source);
    let story_sources = copied_story_sources(doc, &source, &page)?;
    let mut clone = source;
    let mut next = crate::ids::highest_u_hex_id(doc) + 1;
    let renamed = fresh_ids(&mut clone, &mut next);
    // Placed pages' copies land beside the spread's, as one row (engine
    // ADR 1011): every page moves by the placed pages' whole width.
    let placed = clone.pages.iter().filter_map(|pg| {
        pg.canvas_origin
            .map(|[x, _]| (x, x + pg.bounds.right - pg.bounds.left))
    });
    let shift = placed
        .reduce(|(l, r), (a, b)| (l.min(a), r.max(b)))
        .map(|(l, r)| r - l + paged_model::CANVAS_PAGE_GAP_PT);
    for pg in &mut clone.pages {
        // Folios are recomputed where the copy lands.
        pg.name = None;
        if let (Some([x, y]), Some(dx)) = (pg.canvas_origin, shift) {
            pg.canvas_origin = Some([x + dx, y]);
        }
    }
    // The hyperlinks the copied stories re-mint are taken off a scratch
    // designmap; the payload carries them.
    let mut designmap = doc.designmap.clone();
    let (stories, hyperlinks) = copy_stories(
        &doc.stories,
        &mut designmap,
        next_story_number(doc),
        &story_sources,
        &mut clone,
        &renamed,
    );
    clone.item_transform = Some([
        1.0,
        0.0,
        0.0,
        1.0,
        0.0,
        pasteboard_bottom(doc) + SPREAD_STACK_GAP_PT,
    ]);
    let src = format!(
        "Spreads/Spread_{}.xml",
        clone.self_id.clone().unwrap_or_default()
    );
    let capture = PageClone {
        spread: SpreadRestore {
            index: src_idx + 1,
            src,
            spread: clone,
        },
        owned: Owned {
            stories,
            hyperlinks: designmap
                .hyperlinks
                .into_iter()
                .filter(|h| hyperlinks.contains(&h.self_id))
                .collect(),
            pair: false,
        },
    };
    let json = serde_json::to_string(&capture)
        .map_err(|e| invalid(&page, format!("duplicate-spread capture failed: {e}")))?;
    Ok((page, json))
}

/// Give `spread`, its pages and all its items (symbol instances included)
/// fresh `u<hex>` ids from
/// `next` on, and move the spread's id-keyed side maps (labels with
/// plugin metadata, page margins, placed-image metadata, pasted-in
/// children, opacity masks and a mask's item reference) to the new ids.
/// They used to keep the old ones, so a duplicate lost its metadata.
/// Returns the renames, old id → new.
pub(super) fn fresh_ids(
    spread: &mut paged_model::Spread,
    next: &mut u64,
) -> HashMap<String, String> {
    let mut renamed: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    let mut remap = |slot: &mut Option<String>, next: &mut u64| {
        let fresh = format!("u{:x}", *next);
        if let Some(old) = slot.take() {
            renamed.insert(old, fresh.clone());
        }
        *slot = Some(fresh);
        *next += 1;
    };
    remap(&mut spread.self_id, next);
    for pg in &mut spread.pages {
        remap(&mut pg.self_id, next);
    }
    for f in &mut spread.text_frames {
        remap(&mut f.self_id, next);
    }
    for r in &mut spread.rectangles {
        remap(&mut r.self_id, next);
    }
    for o in &mut spread.ovals {
        remap(&mut o.self_id, next);
    }
    for l in &mut spread.graphic_lines {
        remap(&mut l.self_id, next);
    }
    for p in &mut spread.polygons {
        remap(&mut p.self_id, next);
    }
    for g in &mut spread.groups {
        remap(&mut g.self_id, next);
    }
    // Engine ADR 1039 — instances are page items on the same line; left
    // alone, the copy's instances shared their ids with the source's.
    for i in &mut spread.instances {
        remap(&mut i.self_id, next);
    }
    fn rekey<V>(
        map: &mut std::collections::HashMap<String, V>,
        renamed: &std::collections::HashMap<String, String>,
    ) {
        *map = std::mem::take(map)
            .into_iter()
            .map(|(k, v)| (renamed.get(&k).cloned().unwrap_or(k), v))
            .collect();
    }
    rekey(&mut spread.labels, &renamed);
    rekey(&mut spread.page_margins, &renamed);
    rekey(&mut spread.image_metadata, &renamed);
    rekey(&mut spread.alt_texts, &renamed);
    rekey(&mut spread.nested_children, &renamed);
    rekey(&mut spread.opacity_masks, &renamed);
    for mask in spread.opacity_masks.values_mut() {
        if let Some(fresh) = renamed.get(&mask.mask_item) {
            mask.mask_item = fresh.clone();
        }
    }
    renamed
}

/// The undo of a `DuplicatePage`: remove the cloned page's spread, the
/// stories the clone owns and their hyperlinks. Its inverse re-applies
/// the duplicate from the capture.
pub(super) fn apply_remove_page_clone(
    doc: &mut Document,
    page: &str,
    cloned_page: &str,
    story_ids: &[String],
    hyperlink_ids: &[String],
) -> Result<AppliedOperation, OperationError> {
    let idx = doc
        .spreads
        .iter()
        .position(|p| {
            p.spread
                .pages
                .iter()
                .any(|pg| pg.self_id.as_deref() == Some(cloned_page))
        })
        .ok_or_else(|| OperationError::NodeNotFound(NodeId::Page(cloned_page.to_string())))?;
    if let Some(missing) = story_ids
        .iter()
        .find(|id| !doc.stories.iter().any(|s| s.self_id == **id))
    {
        return Err(OperationError::NodeNotFound(NodeId::Story(missing.clone())));
    }
    let parsed = doc.spreads.remove(idx);
    let mut stories = Vec::with_capacity(story_ids.len());
    for id in story_ids {
        let at = doc
            .stories
            .iter()
            .position(|s| s.self_id == *id)
            .expect("validated above");
        stories.push(doc.stories.remove(at));
    }
    let mut hyperlinks = Vec::new();
    doc.designmap.hyperlinks.retain(|h| {
        if hyperlink_ids.contains(&h.self_id) {
            hyperlinks.push(h.clone());
            false
        } else {
            true
        }
    });
    let capture = PageClone {
        spread: SpreadRestore {
            index: idx,
            src: parsed.src,
            spread: parsed.spread,
        },
        owned: Owned {
            stories,
            hyperlinks,
            // Put back alone in its spread: in a facing document the spreads
            // around it are restored by the `RestoreSpreads` beside it.
            pair: false,
        },
    };
    let json = serde_json::to_string(&capture)
        .map_err(|e| invalid(cloned_page, format!("page-clone capture failed: {e}")))?;
    Ok(AppliedOperation {
        op: Operation::RemovePageClone {
            page: page.to_string(),
            cloned_page: cloned_page.to_string(),
            story_ids: story_ids.to_vec(),
            hyperlink_ids: hyperlink_ids.to_vec(),
        },
        inverse: Operation::DuplicatePage {
            page: page.to_string(),
            clone_spread_json: Some(json),
        },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}
