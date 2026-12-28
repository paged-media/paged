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

//! ADR 026 — the page-growth loop: a story with a grow rule gets pages until
//! its text, its notes and its tables fit.

use std::collections::HashMap;

use paged_scene::Document;

use super::build_engine::StoryEmitter;
use super::{build_document_fixed, paintable, BuiltDocument, KeepSeedStore, PipelineOptions};

/// Cap on generated pages for a growing story whose rule sets none.
pub const DEFAULT_MAX_GENERATED_PAGES: u32 = 2000;

/// Cap on build passes the page-growth loop may spend. Growth by estimate
/// needs one or two; the doubling fallback reaches the default page cap in
/// ~11.
const MAX_GROW_PASSES: usize = 24;

/// Build the document. Stories with a grow rule (ADR 026) get
/// generated pages until they no longer overset: each pass materialises the
/// current counts ([`Document::with_generated_pages`]) and builds. A story
/// that still oversets grows by the frames its dropped lines need
/// ([`grow_estimate`]), or doubles its count when the pass gives no
/// estimate; one that fits drops the trailing generated frames that
/// received no line. The counts start from the previous layout's
/// (`grow_hint`), clamped to each rule's current page cap. A document
/// without grow rules is built exactly once, as before.
pub(super) fn build(
    document: &Document,
    options: &PipelineOptions,
) -> anyhow::Result<BuiltDocument> {
    if let Some((document, options)) = paintable::reduced(document, options) {
        return build(&document, &options);
    }
    let growing = document.growing_stories();
    if growing.is_empty() {
        return build_document_fixed(document, options, true);
    }
    let caps: HashMap<String, u32> = document
        .stories
        .iter()
        .filter_map(|s| {
            s.story.grow.as_ref().map(|g| {
                (
                    s.self_id.clone(),
                    g.max_pages.unwrap_or(DEFAULT_MAX_GENERATED_PAGES),
                )
            })
        })
        .collect();
    let cap_of = |story: &str| {
        caps.get(story)
            .copied()
            .unwrap_or(DEFAULT_MAX_GENERATED_PAGES)
    };
    // The previous layout's counts, clamped to the CURRENT cap: a rule
    // whose `max_pages` was lowered must not keep the pages it had.
    let mut counts: HashMap<String, u32> = growing
        .iter()
        .map(|s| {
            let hinted = options
                .grow_hint
                .and_then(|h| h.borrow().get(s).copied())
                .unwrap_or(0);
            (s.clone(), hinted.min(cap_of(s)))
        })
        .collect();
    // Overset passes that grew a story by estimate. Past
    // `MAX_ESTIMATED_GROWS` the story doubles instead, so a story the
    // estimate cannot size still reaches its cap in a few passes.
    let mut estimated: HashMap<&str, usize> = HashMap::new();

    // The largest count each story oversetted at. Dropping back to it would
    // overset again and grow again, for as many passes as the loop has: a
    // row taller than its frame is placed only in a frame that is not the
    // chain's last, so it keeps the empty page after it.
    let mut too_few: HashMap<&str, u32> = HashMap::new();

    let carry = KeepSeedStore::default();
    let mut carrying = options.clone();
    if carrying.keep_carry.is_none() {
        carrying.keep_carry = Some(&carry);
    }
    let options = &carrying;

    let mut pass = 0;
    loop {
        let grown = document.with_generated_pages(&counts);
        // Only the first pass may adopt the previous build's pages: a later
        // one would find the first pass's discarded pages there.
        let mut built = build_document_fixed(&grown, options, pass == 0)?;
        pass += 1;
        paged_compose::perf::count(|c| c.grow_passes += 1);
        built.grow_passes = pass;
        let mut changed = false;
        for story in &growing {
            let count = counts[story];
            // A story needs another page when it drops text, or when a
            // note of its has no column or frame left to continue in
            // (C-44): the grow rule paginates notes as Word does. InDesign
            // does not count a note's overset as the story's
            // (`footnote-reflow-probe`: a split note past the last frame
            // leaves `overflows` false), but its documents carry no grow
            // rule — Word's (ADR 034) do.
            let overset = built.diagnostics.items.iter().any(|d| {
                matches!(
                    d.code,
                    crate::diagnostics::DiagnosticCode::OversetTextDropped
                        | crate::diagnostics::DiagnosticCode::FootnoteOverflow
                ) && d.story_id.as_deref() == Some(story.as_str())
            });
            if overset {
                let least = too_few.entry(story.as_str()).or_insert(count);
                *least = count.max(*least);
                let tries = estimated.entry(story.as_str()).or_insert(0);
                let grow_by = match grow_estimate(&built, story, count) {
                    Some(n) if *tries < MAX_ESTIMATED_GROWS => {
                        *tries += 1;
                        n
                    }
                    _ => count.max(1),
                };
                let next = count.saturating_add(grow_by).min(cap_of(story));
                if next != count {
                    counts.insert(story.clone(), next);
                    changed = true;
                }
            } else if count > 0 {
                // Drop trailing generated frames that received no line and
                // no note of the story's (a page grown for a note's
                // continuation holds only that).
                let lines = built.story_layout(story);
                let mut used = count;
                let least = too_few.get(story.as_str()).map_or(0, |n| n + 1);
                while used > least {
                    let id = paged_scene::grow::generated_frame_id(story, used);
                    let page = paged_scene::grow::generated_page_id(story, used);
                    let holds_note = built.pages.iter().any(|p| {
                        p.id.as_str() == page
                            && p.footnotes.iter().any(|f| f.host_story_id == *story)
                    });
                    // Table rows count too: a page of empty cells has no line.
                    let holds_rows = built
                        .overset
                        .get(story)
                        .is_some_and(|m| m.frame_heights_64.contains_key(&id));
                    if holds_note
                        || holds_rows
                        || lines
                            .iter()
                            .any(|l| l.frame_id.as_deref() == Some(id.as_str()))
                    {
                        break;
                    }
                    used -= 1;
                }
                if used != count {
                    counts.insert(story.clone(), used);
                    changed = true;
                }
            }
        }
        if !changed || pass >= MAX_GROW_PASSES {
            if let Some(hint) = options.grow_hint {
                *hint.borrow_mut() = counts;
            }
            return Ok(built);
        }
    }
}

/// How many overset passes may size a story's growth by estimate before
/// the loop falls back to doubling.
const MAX_ESTIMATED_GROWS: usize = 4;

/// The generated frames an overset story still needs, estimated from the
/// pass that oversetted: the summed line heights it laid out past its
/// chain's end, over the line heights a generated frame took in that pass
/// (before any page was generated: the chain's last frame). Line heights,
/// not line counts, so text pasted at another leading is sized at its own.
/// `None` when the pass gives no measure; the caller then doubles.
fn grow_estimate(built: &BuiltDocument, story: &str, count: u32) -> Option<u32> {
    let m = built.overset.get(story)?;
    let (taken, frames) = if count > 0 {
        let taken: i64 = m
            .frame_heights_64
            .iter()
            .filter(|(id, _)| {
                paged_scene::grow::generated_frame_ordinal(story, id).is_some_and(|k| k <= count)
            })
            .map(|(_, h)| *h)
            .sum();
        (taken, i64::from(count))
    } else {
        let lines = built.story_layout(story);
        let last = lines.iter().rev().find_map(|l| l.frame_id.as_deref())?;
        (m.frame_heights_64.get(last).copied()?, 1)
    };
    if taken <= 0 || m.dropped_height_64 <= 0 {
        return None;
    }
    // ceil(dropped / (taken / frames))
    let need = (m.dropped_height_64 * frames + taken - 1) / taken;
    u32::try_from(need.max(1)).ok()
}

/// Add a table's rows to the story's height measure: what each frame took
/// (`placed`: frame, pt) and what found no frame (`dropped`, pt). Rows are not
/// lines, so without this a frame of rows counts as empty and a table's
/// overset has no size.
pub(super) fn measure_rows(
    em: &mut StoryEmitter,
    placed: impl Iterator<Item = (usize, f32)>,
    dropped: f32,
) {
    let q = |pt: f32| (pt * paged_text::shape::ADVANCE_PRECISION).round() as i64;
    for (frame, h) in placed {
        *em.placed_height_64.entry(frame).or_default() += q(h);
    }
    em.overset_height_64 += q(dropped);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::diagnostics::DiagnosticCode;

    /// The growing fixture story holding one table of `rows` 20 pt rows, the
    /// first `filled` with text; `tall` makes one row taller than a page.
    fn table_story(rows: usize, filled: usize, tall: Option<usize>) -> (Document, String) {
        let bytes = paged_gen::write_idml(&paged_gen::samples::reflow::build()).expect("idml");
        let id = paged_gen::ids::self_id("reflow", "BodyStory", 0);
        let mut doc = idml_import::import_idml_doc(&bytes).expect("import");
        let parsed = doc
            .stories
            .iter_mut()
            .find(|s| s.self_id == id)
            .expect("body story");
        parsed.story.grow = Some(paged_model::FlowGrowRule::default());
        let text = parsed.story.paragraphs[0].clone();
        let cells = (0..rows)
            .map(|r| {
                let mut p = text.clone();
                p.runs.truncate(1);
                p.runs[0].text = format!("Row {r}");
                paged_model::TableCell {
                    name: Some(format!("0:{r}")),
                    row_span: 1,
                    column_span: 1,
                    paragraphs: if r < filled { vec![p] } else { Vec::new() },
                    ..Default::default()
                }
            })
            .collect();
        let table = paged_model::Table {
            self_id: Some("t1".into()),
            body_row_count: rows as u32,
            column_count: 1,
            rows: (0..rows)
                .map(|r| paged_model::TableRow {
                    name: Some(r.to_string()),
                    single_row_height: Some(if tall == Some(r) { 900.0 } else { 20.0 }),
                    ..Default::default()
                })
                .collect(),
            columns: vec![paged_model::TableColumn {
                name: Some("0".into()),
                single_column_width: Some(200.0),
                ..Default::default()
            }],
            cells,
            ..Default::default()
        };
        let mut host = text;
        host.runs.clear();
        host.table = Some(table);
        parsed.story.paragraphs = vec![host];
        (doc, id)
    }

    fn built(doc: &Document) -> BuiltDocument {
        let font = super::super::tests::inter_font_bytes();
        let options = PipelineOptions {
            font: Some(&font),
            ..PipelineOptions::default()
        };
        super::super::build_document(doc, &options).expect("build")
    }

    fn overset(b: &BuiltDocument) -> bool {
        b.diagnostics
            .items
            .iter()
            .any(|d| d.code == DiagnosticCode::OversetTextDropped)
    }

    /// A table takes the pages it needs and stops there, and each cell's line
    /// names the frame it stands in. The loop used to see the later frames as
    /// empty, drop them, and grow again until its passes ran out.
    #[test]
    fn a_long_table_gets_the_pages_it_needs() {
        let (doc, id) = table_story(400, 400, None);
        let b = built(&doc);
        assert!(!overset(&b), "every row has a frame");
        assert!(b.grow_passes <= 4, "{} passes", b.grow_passes);
        let lines = b.story_layout(&id);
        assert_eq!(lines.len(), 400);
        assert!(b.pages.len() > 10, "{} pages", b.pages.len());
        for (k, page) in b.pages.iter().enumerate().skip(2) {
            let frame = paged_scene::grow::generated_frame_id(&id, k as u32 - 1);
            let on_page: Vec<_> = lines.iter().filter(|l| l.page_id == page.id).collect();
            assert!(!on_page.is_empty(), "page {k} holds rows");
            assert!(on_page
                .iter()
                .all(|l| l.frame_id.as_deref() == Some(frame.as_str())));
        }
    }

    /// Rows without text take their pages too: no line stands in them.
    #[test]
    fn rows_without_text_keep_their_pages() {
        let full = built(&table_story(400, 400, None).0);
        let blank = built(&table_story(400, 10, None).0);
        assert!(!overset(&blank));
        assert_eq!(blank.pages.len(), full.pages.len());
        assert!(blank.grow_passes <= 4, "{} passes", blank.grow_passes);
    }

    /// A row taller than any frame settles too, near the pages it needs.
    #[test]
    fn a_row_taller_than_its_page_settles() {
        for tall in [30, 99] {
            let b = built(&table_story(100, 100, Some(tall)).0);
            assert!(!overset(&b), "row {tall}");
            assert!(b.grow_passes <= 8, "row {tall}: {} passes", b.grow_passes);
            assert!(b.pages.len() < 16, "row {tall}: {} pages", b.pages.len());
        }
    }
}
