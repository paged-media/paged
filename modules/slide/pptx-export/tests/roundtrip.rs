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

//! A written deck read back: the slides the plan named, in its order, with
//! its hidden flags and notes; duplicates are their own parts; an
//! unchanged plan returns the original bytes.
//!
//! The notes tests on a real deck need the private corpus (`corpus: pptx`,
//! opt-in: `cargo nextest run --profile corpus --run-ignored only`, see
//! docs/development/testing.md).

mod support;

use std::path::PathBuf;

use pptx_export::{ExportPlan, SlidePlan};
use support::export;

fn fixture(name: &str) -> Vec<u8> {
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join(format!("../slide-conformance/fixtures/{name}.pptx"));
    std::fs::read(p).unwrap()
}

/// A corpus pack's deck, or `None` after reporting the corpus unavailable.
/// A pack the mounted corpus does not have is a stale name, not a skip.
fn corpus(pack: &str) -> Option<Vec<u8>> {
    let pptx = paged_test_resources::corpus("pptx", &["PAGED_CORPUS"])?;
    let p = pptx.join(format!("packs/{pack}/primary.pptx"));
    Some(std::fs::read(&p).unwrap_or_else(|e| {
        panic!(
            "{}: {e} — the corpus is mounted but has no such pack; fix the name",
            p.display()
        )
    }))
}

fn notes_of(s: &pptx_core::Slide) -> Option<String> {
    s.notes
        .as_ref()
        .map(slide_resolve::text::plain)
        .filter(|n| !n.trim().is_empty())
}

/// The plan that describes the deck as it is.
fn as_is(bytes: &[u8]) -> ExportPlan {
    let ir = pptx_import::import_pptx(bytes).unwrap();
    ExportPlan {
        charts: Vec::new(),
        slides: ir
            .slides
            .iter()
            .map(|s| SlidePlan {
                source_part: s.part.clone(),
                hidden: s.hidden,
                notes: notes_of(s),
                content_edited: false,
                ..SlidePlan::default()
            })
            .collect(),
        ..ExportPlan::default()
    }
}

#[test]
fn an_unchanged_deck_is_its_original_bytes() {
    for name in ["text", "motion", "placeholders", "tables"] {
        let bytes = fixture(name);
        let out = export(&bytes, &as_is(&bytes)).unwrap();
        assert!(out.bytes == bytes, "{name}: not byte-identical");
        assert!(out.diagnostics.is_empty(), "{name}: {:?}", out.diagnostics);
    }
}

#[test]
fn reorder_duplicate_delete_hide_and_notes_read_back() {
    let bytes = fixture("placeholders");
    let mut plan = as_is(&bytes);
    let n = plan.slides.len();
    assert!(n >= 4, "the fixture has slides to work with");
    let src: Vec<String> = plan.slides.iter().map(|s| s.source_part.clone()).collect();
    // Move the last slide first, drop slide 2, duplicate slide 3, hide it,
    // give the first written slide notes.
    let mut slides = Vec::new();
    slides.push(plan.slides[n - 1].clone());
    slides.push(plan.slides[0].clone());
    slides.push(plan.slides[2].clone());
    let mut copy = plan.slides[2].clone();
    copy.hidden = true;
    slides.push(copy);
    slides.extend(plan.slides[3..n - 1].iter().cloned());
    plan.slides = slides;

    let out = export(&bytes, &plan).unwrap();
    assert!(out.diagnostics.is_empty(), "{:?}", out.diagnostics);
    let back = pptx_import::import_pptx(&out.bytes).unwrap();
    assert_eq!(back.slides.len(), plan.slides.len());

    // Same art per slide as its source (shape names stand in for content).
    let names = |bytes: &[u8], part: &str| -> Vec<String> {
        let ir = pptx_import::import_pptx(bytes).unwrap();
        let s = ir.slides.iter().find(|s| s.part == part).unwrap();
        format!("{:?}", s.shapes.len())
            .lines()
            .map(String::from)
            .collect()
    };
    for (i, (b, p)) in back.slides.iter().zip(&plan.slides).enumerate() {
        assert_eq!(
            format!("{:?}", b.shapes.len()),
            names(&bytes, &p.source_part)[0],
            "slide {}: the content of {}",
            i + 1,
            p.source_part
        );
        assert_eq!(b.hidden, p.hidden, "slide {} hidden", i + 1);
        assert_eq!(notes_of(b), p.notes, "slide {} notes", i + 1);
    }
    // The duplicate is a part of its own.
    let parts: std::collections::BTreeSet<&str> =
        back.slides.iter().map(|s| s.part.as_str()).collect();
    assert_eq!(parts.len(), back.slides.len());
    assert!(
        !back.slides.iter().any(|s| s.part == src[1]),
        "slide 2 is gone"
    );
}

#[test]
#[ignore = "corpus: pptx"]
fn notes_are_rewritten_where_a_deck_has_them_and_created_where_it_does_not() {
    let Some(bytes) = corpus("creative-agency-profile-powerpoint") else {
        return;
    };
    let mut plan = as_is(&bytes);
    let with = plan.slides.iter().position(|s| s.notes.is_some());
    let without = plan.slides.iter().position(|s| s.notes.is_none()).unwrap();
    if let Some(i) = with {
        plan.slides[i].notes = Some("Rewritten".into());
    }
    plan.slides[without].notes = Some("New notes".into());
    let out = export(&bytes, &plan).unwrap();
    assert!(out.diagnostics.is_empty(), "{:?}", out.diagnostics);
    let back = pptx_import::import_pptx(&out.bytes).unwrap();
    if let Some(i) = with {
        assert_eq!(notes_of(&back.slides[i]).as_deref(), Some("Rewritten"));
    }
    assert_eq!(
        notes_of(&back.slides[without]).as_deref(),
        Some("New notes")
    );
}

#[test]
fn the_first_notes_of_a_deck_bring_its_notes_master() {
    let bytes = fixture("placeholders");
    let mut plan = as_is(&bytes);
    let before = parts(&bytes);
    assert!(!before.keys().any(|p| p.contains("notesMaster")));
    plan.slides[0].notes = Some("Opening & <welcome>\n\nthird line".into());
    let out = export(&bytes, &plan).unwrap();
    assert!(out.diagnostics.is_empty(), "{:?}", out.diagnostics);
    let back = pptx_import::import_pptx(&out.bytes).unwrap();
    assert_eq!(notes_of(&back.slides[0]), plan.slides[0].notes);

    // One master with a theme of its own; what is not about it is as it was.
    let after = parts(&out.bytes);
    let added: Vec<&str> = after
        .keys()
        .filter(|p| !before.contains_key(*p))
        .map(String::as_str)
        .collect();
    let themes = before.keys().filter(|p| p.contains("/theme/theme")).count();
    let theme = format!("ppt/theme/theme{}.xml", themes + 1);
    assert_eq!(
        added,
        [
            "ppt/notesMasters/_rels/notesMaster1.xml.rels",
            "ppt/notesMasters/notesMaster1.xml",
            "ppt/notesSlides/_rels/notesSlide1.xml.rels",
            "ppt/notesSlides/notesSlide1.xml",
            theme.as_str(),
        ]
    );
    let text = |part: &str| String::from_utf8(after[part].clone()).unwrap();
    let types = text("[Content_Types].xml");
    for part in [added[1], added[3], added[4]] {
        assert_eq!(types.matches(&format!("\"/{part}\"")).count(), 1, "{part}");
    }
    let pres = text("ppt/presentation.xml");
    let named = pres.find("<p:notesMasterId r:id=").unwrap();
    assert!(pres.find("</p:sldMasterIdLst>").unwrap() < named);
    assert!(named < pres.find("<p:sldIdLst>").unwrap());
    let changed: Vec<&str> = before
        .iter()
        .filter(|(p, b)| after[*p] != **b)
        .map(|(p, _)| p.as_str())
        .collect();
    let slide = back.slides[0].part.rsplit('/').next().unwrap();
    let slide = format!("ppt/slides/_rels/{slide}.rels");
    assert_eq!(
        changed,
        [
            "[Content_Types].xml",
            "ppt/_rels/presentation.xml.rels",
            "ppt/presentation.xml",
            slide.as_str(),
        ]
    );

    // The next notes take the master that is there.
    let mut plan = as_is(&out.bytes);
    let other = plan.slides.iter().position(|s| s.notes.is_none());
    let at = other.unwrap_or_default();
    plan.slides[at].notes = Some("More".into());
    let again = export(&out.bytes, &plan).unwrap();
    assert!(again.diagnostics.is_empty(), "{:?}", again.diagnostics);
    let masters = parts(&again.bytes);
    let masters = masters.keys().filter(|p| p.contains("/notesMaster1.xml"));
    assert_eq!(masters.count(), 2);
    let back = pptx_import::import_pptx(&again.bytes).unwrap();
    assert_eq!(notes_of(&back.slides[at]).as_deref(), Some("More"));
}

#[test]
fn a_changed_transition_is_written_and_read_back() {
    let bytes = fixture("motion");
    let mut plan = as_is(&bytes);
    let mut say = |slide: usize, t: serde_json::Value| {
        plan.slides[slide].transition = Some(serde_json::from_value(t).unwrap());
    };
    say(0, serde_json::json!({}));
    // As the deck has it, the advance not said.
    say(
        1,
        serde_json::json!({ "kind": "push", "speed": "slow", "durationMs": 1000 }),
    );
    say(
        2,
        serde_json::json!({ "kind": "wipe", "dir": "l", "speed": "slow", "durationMs": 1500 }),
    );
    say(
        4,
        serde_json::json!({
            "kind": "doors", "dir": "l", "durationMs": 1400,
            "advanceOnClick": false, "advanceAfterMs": 3000,
        }),
    );
    let out = export(&bytes, &plan).unwrap();
    assert!(out.not_exported.is_empty(), "{:?}", out.not_exported);
    let back = pptx_import::import_pptx(&out.bytes).unwrap();
    assert_eq!(back.slides[0].transition, None);
    let of = |i: usize| back.slides[i].transition.clone().unwrap();
    let wipe = of(2);
    assert_eq!(wipe.kind.as_deref(), Some("wipe"));
    assert_eq!(wipe.dir.as_deref(), Some("l"));
    assert_eq!(wipe.duration_ms, Some(1500));
    // A direction doors do not have gives way to PowerPoint's own.
    let doors = of(4);
    assert_eq!(doors.kind.as_deref(), Some("doors"));
    assert_eq!(doors.dir.as_deref(), Some("vert"));
    assert_eq!(doors.duration_ms, Some(1400));
    assert_eq!(
        (doors.advance_on_click, doors.advance_after_ms),
        (false, Some(3000))
    );
    assert_eq!(
        back.slides[4].timing,
        pptx_import::import_pptx(&bytes).unwrap().slides[4].timing
    );

    let (before, after) = (parts(&bytes), parts(&out.bytes));
    let same = |i: usize| before[&back.slides[i].part] == after[&back.slides[i].part];
    assert!(same(1) && same(3) && !same(4));
}

#[test]
#[ignore = "corpus: pptx"]
fn notes_with_markup_characters_and_lines_round_trip() {
    let Some(bytes) = corpus("creative-agency-profile-powerpoint") else {
        return;
    };
    let mut plan = as_is(&bytes);
    plan.slides[0].notes = Some("Opening & <welcome>\n\nthird line".into());
    let out = export(&bytes, &plan).unwrap();
    let back = pptx_import::import_pptx(&out.bytes).unwrap();
    assert_eq!(
        notes_of(&back.slides[0]).as_deref(),
        Some("Opening & <welcome>\n\nthird line")
    );
}

#[test]
fn edited_content_and_foreign_pages_are_reported() {
    let bytes = fixture("text");
    let mut plan = as_is(&bytes);
    plan.slides[0].content_edited = true;
    plan.slides.push(SlidePlan {
        source_part: "ppt/slides/nope.xml".into(),
        hidden: false,
        notes: None,
        content_edited: false,
        ..SlidePlan::default()
    });
    let out = export(&bytes, &plan).unwrap();
    assert_eq!(out.diagnostics.len(), 1, "{:?}", out.diagnostics);
    assert_eq!(out.not_exported.len(), 1, "{:?}", out.not_exported);
}

/// Every part of a package, by name.
fn parts(bytes: &[u8]) -> std::collections::BTreeMap<String, Vec<u8>> {
    let pkg = paged_ooxml::opc::OpcPackage::read(bytes).unwrap();
    pkg.file_names()
        .map(|n| (n.to_string(), pkg.part(n).unwrap().to_vec()))
        .collect()
}

/// The parts whose bytes differ between two packages (added, removed or
/// changed).
fn changed_parts(a: &[u8], b: &[u8]) -> Vec<String> {
    let (a, b) = (parts(a), parts(b));
    let names: std::collections::BTreeSet<&String> = a.keys().chain(b.keys()).collect();
    names
        .into_iter()
        .filter(|n| a.get(*n) != b.get(*n))
        .cloned()
        .collect()
}

#[test]
fn hiding_one_slide_rewrites_that_slide_part_alone() {
    for name in ["text", "placeholders", "tables", "geometry"] {
        let bytes = fixture(name);
        let base = as_is(&bytes);
        for i in 0..base.slides.len() {
            let mut plan = base.clone();
            plan.slides[i].hidden = !plan.slides[i].hidden;
            let out = export(&bytes, &plan).unwrap();
            assert_eq!(
                changed_parts(&bytes, &out.bytes),
                vec![plan.slides[i].source_part.clone()],
                "{name}: hiding slide {}",
                i + 1
            );
        }
    }
}
