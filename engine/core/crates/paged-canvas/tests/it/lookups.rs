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

//! Protocol 92 (engine ADR 1390): the direct editor's lookups, a page
//! removal's consequences, and the facts the story summary and find hits
//! gained — each held to the model it reads, or to the write it predicts.
//! On the generated fixtures (`scripts/regen-fixtures.sh`); a test whose
//! fixture is absent says so and passes.

use std::path::PathBuf;

use paged_canvas::channel::Mutation;
use paged_canvas::lookup::{LookupAnswer, LookupQuery};
use paged_canvas::{CanvasModel, CanvasOptions, ElementId, PageId};
use paged_wire::{FindSkip, FindSpec};
use serde_json::json;

fn fixture(name: &str) -> Option<CanvasModel> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../corpus/generated")
        .join(format!("{name}.idml"));
    let Ok(bytes) = std::fs::read(&path) else {
        eprintln!(
            "skipped: {} absent (scripts/regen-fixtures.sh)",
            path.display()
        );
        return None;
    };
    let inter = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf");
    let opts = CanvasOptions {
        fonts: std::fs::read(&inter).into_iter().collect(),
        ..CanvasOptions::default()
    };
    Some(CanvasModel::load(name, &bytes, opts).expect("load + build"))
}

fn mutation(op: &str, args: serde_json::Value) -> Mutation {
    serde_json::from_value(json!({ "op": op, "args": args })).expect("a wire mutation")
}

fn page_ids(m: &CanvasModel) -> Vec<String> {
    m.pages().into_iter().map(|p| p.self_id).collect()
}

/// A text frame on `page` holding `text`: `(frame id, story id)`.
fn frame_on(m: &mut CanvasModel, page: &str, text: &str) -> (String, String) {
    let out = m
        .apply_mutation(&Mutation::InsertTextFrame {
            page_id: PageId(page.into()),
            bounds: (72.0, 72.0, 300.0, 400.0),
        })
        .expect("frame");
    let Some(ElementId::TextFrame(frame)) = out.created_id else {
        panic!("a text frame id");
    };
    let story = m
        .stories()
        .into_iter()
        .find(|s| s.frames.contains(&frame))
        .map(|s| s.self_id)
        .expect("the minted story");
    if !text.is_empty() {
        m.apply_mutation(&Mutation::InsertText {
            story_id: story.clone(),
            offset: 0,
            text: text.into(),
            cell: None,
        })
        .expect("type");
    }
    (frame, story)
}

/// A page's removal is named before it is made: the pages left, and per
/// thread it breaks the frames removed and left, the page its text goes
/// on to (counted as the document stands) and its first words; the
/// removal then leaves exactly the pages said.
#[test]
fn deleting_a_page_names_the_threads_it_breaks() {
    let bytes = paged_gen::write_idml(&paged_gen::samples::text::build()).unwrap();
    let mut m = CanvasModel::load("pages", &bytes, CanvasOptions::default()).expect("load");
    let first = page_ids(&m)[0].clone();
    m.apply_mutation(&mutation(
        "insertPage",
        json!({ "afterPageId": first, "masterId": null }),
    ))
    .expect("a second page");
    let pages = page_ids(&m);
    // The sample's own frames on the first page.
    let own = m
        .page_delete_consequences(std::slice::from_ref(&pages[0]))
        .text_frames;
    let (a, story) = frame_on(&mut m, &pages[0], "Runs on to the next page");
    let (b, _) = frame_on(&mut m, &pages[1], "");
    // A story in one frame is a text frame, not a thread.
    let (_, single) = frame_on(&mut m, &pages[0], "On its own");
    m.apply_mutation(&Mutation::LinkFrames {
        from: a.clone(),
        to: b.clone(),
    })
    .expect("thread");
    let summary = m
        .stories()
        .into_iter()
        .find(|s| s.self_id == story)
        .expect("the story");
    assert_eq!(summary.frames, vec![a.clone(), b.clone()], "thread order");
    assert!(summary.pages.contains(&pages[0]));
    assert!(summary.excerpt.starts_with("Runs on"));

    let doomed = pages[0].clone();
    let report = m.page_delete_consequences(std::slice::from_ref(&doomed));
    assert_eq!(report.pages_left as usize, pages.len() - 1);
    assert_eq!(report.text_frames, own + 2);
    assert!(report.threads.iter().all(|t| t.story_id != single));
    let thread = report
        .threads
        .iter()
        .find(|t| t.story_id == story)
        .expect("the thread is named");
    assert_eq!((thread.frames_removed, thread.frames_left), (1, 1));
    assert_eq!(
        thread.continues_on_page,
        Some(2),
        "page 2 as the document stands"
    );
    assert!(thread.excerpt.starts_with("Runs on"));
    // Every picture named is on the page, as the geometry read says.
    for p in &report.pictures {
        let id = p.element_id.strip_prefix("rectangle:").expect("an address");
        let at = m.element_geometry(&[ElementId::Rectangle(id.into())]);
        assert_eq!(
            at[0].page_id.as_ref().map(|p| p.0.as_str()),
            Some(doomed.as_str())
        );
    }
    // The second page takes the thread's tail: its text runs on in the
    // frame before, on page 1.
    let last = m.page_delete_consequences(std::slice::from_ref(&pages[1]));
    let tail = last
        .threads
        .iter()
        .find(|t| t.story_id == story)
        .expect("the thread is named");
    assert_eq!(tail.continues_on_page, Some(1));
    // Both pages: no frame stays.
    let both = m.page_delete_consequences(&pages[..2]);
    let gone = both
        .threads
        .iter()
        .find(|t| t.story_id == story)
        .expect("the thread is named");
    assert_eq!((gone.frames_left, gone.continues_on_page), (0, None));
    // Unknown ids are ignored; nothing is deleted by asking.
    let none = m.page_delete_consequences(&["no-such-page".into()]);
    assert_eq!(none.pages_left as usize, pages.len());
    assert!(none.threads.is_empty() && none.pictures.is_empty());
    assert_eq!(page_ids(&m), pages);
    m.apply_mutation(&mutation("deletePage", json!({ "pageId": doomed })))
        .expect("delete the page");
    assert_eq!(page_ids(&m).len(), report.pages_left as usize);
}

/// The destinations of a document are on one page each: asking page by
/// page counts every bookmark and destination that goes to a page once.
#[test]
fn destinations_partition_over_the_pages() {
    let Some(m) = fixture("navigation") else {
        return;
    };
    let pages = page_ids(&m);
    let all = m.page_delete_consequences(&pages);
    assert_eq!(all.pages_left, 0);
    let (mut bookmarks, mut destinations) = (0, 0);
    for p in &pages {
        let one = m.page_delete_consequences(std::slice::from_ref(p));
        bookmarks += one.bookmarks;
        destinations += one.hyperlink_destinations;
    }
    assert_eq!(bookmarks, all.bookmarks);
    assert_eq!(destinations, all.hyperlink_destinations);
    assert!(all.bookmarks > 0, "the fixture's bookmarks go to its pages");
}

/// A story's summary names its frames in thread order and its pages.
#[test]
fn a_story_summary_names_its_frames_pages_and_first_words() {
    let Some(m) = fixture("annual-base") else {
        return;
    };
    let order = page_ids(&m);
    for s in m.stories() {
        let chain: Vec<String> = m
            .frame_chain(&s.self_id)
            .into_iter()
            .map(|l| l.frame_id)
            .collect();
        assert_eq!(s.frames, chain, "{}", s.self_id);
        // The pages its frames are on, each once, in page order.
        let mut want: Vec<String> = s
            .frames
            .iter()
            .filter_map(|f| {
                let at = m.element_geometry(&[ElementId::TextFrame(f.clone())]);
                at.into_iter().next().and_then(|g| g.page_id).map(|p| p.0)
            })
            .collect();
        want.sort_by_key(|p| order.iter().position(|o| o == p));
        want.dedup();
        assert_eq!(s.pages, want, "{}", s.self_id);
        // Its composed text is set only on those pages.
        if !s.frames.is_empty() {
            for p in m.pages_for_story(&s.self_id) {
                assert!(s.pages.contains(&p.0), "{} is set on {}", s.self_id, p.0);
            }
        }
        assert!(!s.excerpt.contains("  ") && !s.excerpt.starts_with(' '));
    }
}

/// A find hit names its page and frame, and an overset hit says
/// a change passes it by.
#[test]
fn a_find_hit_names_where_it_is_set() {
    let Some(m) = fixture("text-overset") else {
        return;
    };
    let overset: Vec<String> = m
        .stories()
        .into_iter()
        .filter(|s| s.overset)
        .map(|s| s.self_id)
        .collect();
    assert!(!overset.is_empty(), "the fixture oversets");
    let spec = FindSpec {
        find: "e".into(),
        limit: Some(100_000),
        ..FindSpec::default()
    };
    let hits = m.find_text(&spec).expect("find");
    let set: Vec<_> = hits.iter().filter(|h| h.page_id.is_some()).collect();
    assert!(!set.is_empty());
    assert!(set.iter().all(|h| h.frame_id.is_some()));
    let past: Vec<_> = hits
        .iter()
        .filter(|h| h.skip == Some(FindSkip::Overset))
        .collect();
    assert!(!past.is_empty(), "the overset text's hits are skipped");
    assert!(past
        .iter()
        .all(|h| h.page_id.is_none() && overset.contains(&h.story_id)));
}

fn lookup(m: &CanvasModel, q: serde_json::Value) -> LookupAnswer {
    m.lookup(&serde_json::from_value::<LookupQuery>(q).expect("a query"))
}

/// A table's shape: header and footer rows, spans, and the
/// cell style a region takes from the table style.
#[test]
fn a_table_lookup_reads_the_tables_shape() {
    let Some(m) = fixture("tables") else { return };
    let mut seen = 0;
    for s in &m.scene().stories {
        for p in &s.story.paragraphs {
            let Some(t) = &p.table else { continue };
            let id = t.self_id.clone().expect("a table id");
            let LookupAnswer::Table(Some(facts)) =
                lookup(&m, json!({ "kind": "table", "tableId": id }))
            else {
                panic!("no facts for {id}");
            };
            seen += 1;
            assert_eq!(facts.story_id, s.self_id);
            assert_eq!(facts.header_rows, t.header_row_count);
            assert_eq!(facts.footer_rows, t.footer_row_count);
            assert_eq!(facts.rows as usize, t.rows.len());
            assert_eq!(facts.cells.len(), t.cells.len());
            let spanned: u32 = facts.cells.iter().map(|c| c.row_span * c.column_span).sum();
            assert!(spanned >= facts.cells.len() as u32);
            for c in &facts.cells {
                assert!(c.row < facts.rows && c.column < facts.columns);
                assert!(!c.overrides.iter().any(|o| o == "name" || o == "rowSpan"));
            }
        }
    }
    assert!(seen > 0, "the fixture holds tables");
    assert_eq!(
        lookup(&m, json!({ "kind": "table", "tableId": "nope" })),
        LookupAnswer::Table(None)
    );
}

/// A cell's own fill is an override; its region's cell style is named.
#[test]
fn a_cells_own_fill_is_an_override() {
    let Some(m) = fixture("table-cell-tints") else {
        return;
    };
    let tables: Vec<String> = m
        .scene()
        .stories
        .iter()
        .flat_map(|s| {
            s.story
                .paragraphs
                .iter()
                .filter_map(|p| p.table.as_ref()?.self_id.clone())
        })
        .collect();
    let filled = tables.iter().any(|id| {
        let LookupAnswer::Table(Some(facts)) =
            lookup(&m, json!({ "kind": "table", "tableId": id }))
        else {
            return false;
        };
        facts.cells.iter().any(|c| {
            c.overrides
                .iter()
                .any(|o| o == "fillColor" || o == "fillTint")
        })
    });
    assert!(filled, "a tinted cell reads its fill as its own");
}

/// Condition use counts the runs, characters and stories of each.
#[test]
fn condition_use_counts_runs_and_characters() {
    let Some(m) = fixture("conditions") else {
        return;
    };
    let LookupAnswer::ConditionUsage(uses) = lookup(&m, json!({ "kind": "conditionUsage" })) else {
        panic!("wrong answer")
    };
    // Every run, in the story's paragraphs and in its tables' cells.
    fn conditioned(paragraphs: &[paged_model::Paragraph]) -> u32 {
        paragraphs
            .iter()
            .map(|p| {
                p.runs
                    .iter()
                    .map(|r| r.applied_conditions.len() as u32)
                    .sum::<u32>()
                    + p.table.as_ref().map_or(0, |t| {
                        t.cells.iter().map(|c| conditioned(&c.paragraphs)).sum()
                    })
            })
            .sum()
    }
    let runs: u32 = m
        .scene()
        .stories
        .iter()
        .map(|s| conditioned(&s.story.paragraphs))
        .sum();
    assert!(runs > 0);
    assert_eq!(uses.iter().map(|u| u.runs).sum::<u32>(), runs);
    for u in uses.iter().filter(|u| u.runs > 0) {
        assert!(u.characters > 0 && !u.stories.is_empty());
    }
}

/// A swatch applied to one more frame counts one more page-item use.
#[test]
fn swatch_use_follows_a_fill() {
    let Some(mut m) = fixture("swatches") else {
        return;
    };
    let count = |m: &CanvasModel, id: &str| {
        let LookupAnswer::SwatchUsage(uses) = lookup(m, json!({ "kind": "swatchUsage" })) else {
            panic!("wrong answer")
        };
        uses.into_iter()
            .find(|u| u.swatch_id == id)
            .map(|u| u.items)
            .expect("listed")
    };
    let color = m
        .scene()
        .palette
        .colors
        .keys()
        .next()
        .cloned()
        .expect("a color");
    let frame = m
        .scene()
        .spreads
        .iter()
        .flat_map(|s| s.spread.rectangles.iter())
        .find_map(|r| {
            (r.fill_color.as_deref() != Some(color.as_str()))
                .then(|| r.self_id.clone())
                .flatten()
        })
        .expect("a rectangle filled otherwise");
    let before = count(&m, &color);
    m.apply_mutation(&mutation(
        "set",
        json!({ "address": format!("rectangle:{frame}"), "path": "frameFillColor",
                "value": { "type": "colorRef", "value": color } }),
    ))
    .expect("fill it");
    assert_eq!(count(&m, &color), before + 1);
    // A gradient use is a stop of another gradient, never the gradient itself.
    let LookupAnswer::SwatchUsage(uses) = lookup(&m, json!({ "kind": "swatchUsage" })) else {
        panic!("wrong answer")
    };
    let palette = &m.scene().palette;
    for u in &uses {
        let stops = palette
            .gradients
            .values()
            .flat_map(|g| &g.stops)
            .filter(|s| s.stop_color == u.swatch_id)
            .count() as u32;
        assert_eq!(u.gradients, stops, "{}", u.swatch_id);
    }
}

/// A face's coverage names the characters it has no glyph for.
#[test]
fn glyph_coverage_names_the_missing_characters() {
    let Some(m) = fixture("text") else { return };
    let LookupAnswer::GlyphCoverage(c) = lookup(
        &m,
        json!({ "kind": "glyphCoverage", "family": "Inter", "text": "Ab c\u{1D11E}\u{1D11E}" }),
    ) else {
        panic!("wrong answer")
    };
    assert!(c.resolved);
    assert_eq!(c.missing, vec!["\u{1D11E}".to_string()]);
    assert_eq!(c.covered, 4);
}

/// A numbered paragraph reads its list level and the label it is set with.
#[test]
fn numbering_reads_the_labels_the_composer_sets() {
    let Some(m) = fixture("numbering") else {
        return;
    };
    let mut labelled = 0;
    for s in m.stories() {
        let LookupAnswer::Numbering(ps) =
            lookup(&m, json!({ "kind": "numbering", "storyId": s.self_id }))
        else {
            panic!("wrong answer")
        };
        assert_eq!(ps.len() as u32, s.paragraph_count);
        for p in &ps {
            assert!((1..=9).contains(&p.level));
            if p.label.is_some() {
                labelled += 1;
            }
        }
    }
    assert!(labelled > 0, "the fixture numbers paragraphs");
}

/// The text variables in the text, each at a field address, each
/// spanning the text it holds.
#[test]
fn text_fields_name_each_variable_occurrence() {
    let Some(m) = fixture("variables") else {
        return;
    };
    let LookupAnswer::TextFields(fields) = lookup(&m, json!({ "kind": "textFields" })) else {
        panic!("wrong answer")
    };
    assert!(!fields.is_empty(), "the fixture sets variables");
    for f in &fields {
        let address = paged_wire::Address::parse(&f.id).expect("a field address");
        assert_eq!(address.to_string(), f.id);
        // The occurrence spans the text it holds (InDesign's baked result,
        // which may be empty).
        assert!(!f.source.is_empty());
        assert_eq!(f.value.chars().count() as u32, f.length);
    }
}
