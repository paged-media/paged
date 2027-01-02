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

//! The Rust writer against InDesign's Data Merge recordings
//! (`modules/data/conformance/indesign-merge`, recorded by its `record.sh`):
//! each template InDesign wrote is opened, its CSV read by InDesign's rules
//! and merged (the template consumed, as in InDesign's merged document),
//! and the document is read back — independently of the plan — against the
//! recording: the page count; on every page as many text frames as
//! InDesign made, one of ours at each recorded frame's bounds (±0.5 pt)
//! with the recorded text (an overset frame shows only what fits, so ours
//! starts with it) and its overset flag; the placed images' names. Nothing
//! of the template is left without a frame, and one undo brings the
//! template back.

use std::path::PathBuf;

use paged_canvas::channel::Mutation;
use paged_canvas::element_selection::ElementId;
use paged_canvas::{CanvasModel, CanvasOptions};
use paged_merge::template::{page_items, story_text, transform_bounds};
use paged_merge::{
    merge, read_source, DataMergeOptions, MergeLabel, PerPage, Records, SourceOptions, TemplateUse,
};
use paged_wire::PageId;
use serde_json::Value;

const TOL: f64 = 0.5;

fn lane() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/data/conformance/indesign-merge")
}

fn json(path: PathBuf) -> Value {
    serde_json::from_slice(&std::fs::read(&path).unwrap_or_else(|e| panic!("{path:?}: {e}")))
        .expect("json")
}

fn options(fx: &Value) -> DataMergeOptions {
    let m = &fx["merge"];
    let mut o = DataMergeOptions {
        remove_blank_lines: m["removeBlankLines"].as_bool().unwrap_or(false),
        image_base: Some(lane().join("images").to_string_lossy().into_owned()),
        ..Default::default()
    };
    if m["recordsPerPage"] == "multiple" {
        o.records_per_page = PerPage::Multiple;
        o.arrange = serde_json::from_value(m["arrangeBy"].clone()).expect("rows | columns");
        o.row_spacing = m["rowSpacing"].as_f64().unwrap_or(0.0);
        o.column_spacing = m["columnSpacing"].as_f64().unwrap_or(0.0);
    }
    o
}

fn near(a: &[f64], b: &[f64]) -> bool {
    a.iter().zip(b).all(|(x, y)| (x - y).abs() <= TOL)
}

fn normalise(s: &str) -> String {
    s.replace('\r', "\n").replace('\u{FEFF}', "")
}

/// A consumed template merged again (the editor's re-merge): over the
/// merge's own output the page holds no template, and the one handed back
/// is merged through, nothing of it left to remove; after an undo of the
/// merge the template is on the page again and is read and consumed again,
/// so no `<<field>>` frame is left on an output page.
#[test]
fn a_consumed_template_merges_again() {
    let id = "single-record";
    let bytes = std::fs::read(lane().join(format!("templates/{id}.idml"))).unwrap();
    let csv = std::fs::read(lane().join(format!("csv/{id}.csv"))).unwrap();
    let source = read_source(&csv, "d.csv", &SourceOptions::default()).unwrap();
    let mut model = CanvasModel::load(id, &bytes, CanvasOptions::default()).unwrap();
    let first = merge(
        &mut model,
        Records::Source(&source),
        &DataMergeOptions::default(),
    );
    assert!(first.ok, "{:?}", first.diagnostics);
    let pages = model.pages().len();
    let template = first.template.clone().expect("the template");
    // The page lost its template frames: the stored one is merged through.
    let again = merge(
        &mut model,
        Records::Source(&source),
        &DataMergeOptions {
            stored_template: Some(template.clone()),
            ..Default::default()
        },
    );
    assert!(again.ok, "{:?}", again.diagnostics);
    assert_eq!(model.pages().len(), pages * 2 - 1);
    // After undoing both, the template is back and consumed again.
    model.undo().unwrap();
    model.undo().unwrap();
    let third = merge(
        &mut model,
        Records::Source(&source),
        &DataMergeOptions {
            stored_template: Some(template),
            ..Default::default()
        },
    );
    assert!(third.ok);
    assert_eq!(model.pages().len(), pages);
    let placeholders = model
        .scene()
        .stories
        .iter()
        .filter(|s| story_text(&model, &s.self_id).contains("<<"))
        .count();
    assert_eq!(
        placeholders, 0,
        "no template frame is left on an output page"
    );
}

/// A merge with a name replaces what it made before, in the same step: its
/// frames, and the pages it added, but for one that holds something else.
#[test]
fn a_named_merge_replaces_its_earlier_run() {
    let id = "single-record";
    let bytes = std::fs::read(lane().join(format!("templates/{id}.idml"))).unwrap();
    let csv = std::fs::read(lane().join(format!("csv/{id}.csv"))).unwrap();
    let source = read_source(&csv, "d.csv", &SourceOptions::default()).unwrap();
    let mut model = CanvasModel::load(id, &bytes, CanvasOptions::default()).unwrap();
    let options = DataMergeOptions {
        template: TemplateUse::Keep,
        label: Some(MergeLabel {
            merge: "m".into(),
            query: None,
            keys: Vec::new(),
            revision: None,
        }),
        ..Default::default()
    };
    let run = |model: &mut CanvasModel| {
        let report = merge(model, Records::Source(&source), &options);
        assert!(report.ok, "{:?}", report.diagnostics);
        report.pages
    };
    run(&mut model);
    let pages = model.pages().len();
    let stories = model.scene().stories.len();
    let second = run(&mut model);
    assert_eq!(model.pages().len(), pages);
    assert_eq!(model.scene().stories.len(), stories);

    let page_id = PageId(second[0].clone());
    let bounds = (10.0, 10.0, 30.0, 30.0);
    let note = Mutation::InsertFrame { page_id, bounds };
    model.apply_mutation(&note).expect("a frame of the user's");
    let ids = |model: &CanvasModel| -> Vec<String> {
        model.pages().into_iter().map(|p| p.self_id).collect()
    };
    let before = ids(&model);
    let third = run(&mut model);
    let after = ids(&model);
    assert!(
        after.contains(&second[0]),
        "the page the user drew on stays"
    );
    assert!(!third.contains(&second[0]), "and is no page of the merge");
    assert_eq!(after.len(), pages + 1);
    // One step: an undo brings the second run back.
    model.undo().unwrap();
    assert_eq!(ids(&model), before);
}

#[test]
fn the_eight_indesign_recordings_merge_alike_and_undo_restores_the_template() {
    let spec = json(lane().join("fixtures.json"));
    let fixtures = spec["fixtures"].as_array().expect("fixtures");
    assert_eq!(fixtures.len(), 8);
    for fx in fixtures {
        let id = fx["id"].as_str().expect("id");
        let rec = json(lane().join("recorded").join(format!("{id}.json")));
        let bytes =
            std::fs::read(lane().join("templates").join(format!("{id}.idml"))).expect("template");
        let mut model = CanvasModel::load(id, &bytes, CanvasOptions::default()).expect("loads");
        let template_ids: Vec<String> = page_items(&model, 0)
            .iter()
            .map(|e| e.raw_id().to_string())
            .collect();
        let csv = std::fs::read(lane().join("csv").join(format!("{id}.csv"))).expect("csv");
        let source =
            read_source(&csv, &format!("{id}.csv"), &SourceOptions::default()).expect("reads");

        let report = merge(&mut model, Records::Source(&source), &options(fx));
        assert!(report.ok, "{id}: {:?}", report.diagnostics);
        assert!(
            report.diagnostics.iter().all(|d| d.contains("overset")),
            "{id}: {:?}",
            report.diagnostics
        );
        assert_eq!(report.undo_steps, 1, "{id}");
        // The template read is the one the fixture describes.
        let template = report.template.as_ref().expect("template");
        let text = fx["frames"]
            .as_array()
            .unwrap()
            .iter()
            .find(|f| f["kind"] == "text")
            .unwrap()["lines"]
            .as_array()
            .unwrap()
            .iter()
            .map(|l| l.as_str().unwrap())
            .collect::<Vec<_>>()
            .join("\n");
        assert!(
            template.spec.frames.iter().any(|f| matches!(
                &f.content,
                data_lower::merge::MergeFrameContent::Text { text: t, .. } if *t == text
            )),
            "{id}: template text {:?}",
            template.spec.frames
        );
        // InDesign's templates have one look each: nothing is set on a
        // stretch of a merged text.
        assert!(
            template.frames.iter().all(|f| f.varying.is_empty()),
            "{id}: {:?}",
            template.frames
        );

        let merged = &rec["merged"];
        let pages = model.pages();
        assert_eq!(
            pages.len() as u64,
            merged["page_count"].as_u64().unwrap(),
            "{id}: pages"
        );
        let oversets: std::collections::BTreeMap<String, bool> = report
            .records
            .iter()
            .flat_map(|r| &r.frames)
            .filter_map(|f| Some((f.story_id.clone()?, f.overset)))
            .collect();
        let links = model.links();
        for (p, page) in merged["pages"].as_array().unwrap().iter().enumerate() {
            let items = page_items(&model, p);
            let frames: Vec<&ElementId> = items
                .iter()
                .filter(|e| matches!(e, ElementId::TextFrame(_)))
                .collect();
            let recorded = page["text_frames"].as_array().unwrap();
            assert_eq!(
                frames.len(),
                recorded.len(),
                "{id}: page {} text frames",
                p + 1
            );
            let geometry = model.element_geometry(&items);
            for tf in recorded {
                let want: Vec<f64> = tf["bounds"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|v| v.as_f64().unwrap())
                    .collect();
                let ours = geometry
                    .iter()
                    .filter(|g| matches!(g.id, ElementId::TextFrame(_)))
                    .find(|g| near(&transform_bounds(g.bounds, g.item_transform), &want))
                    .unwrap_or_else(|| panic!("{id}: page {}: no frame at {want:?}", p + 1));
                let story = ours.story_id.clone().expect("a story");
                let ours_text = story_text(&model, &story);
                let theirs = normalise(tf["text"].as_str().unwrap());
                let overset = tf["overset"].as_bool().unwrap();
                if overset {
                    assert!(
                        ours_text.starts_with(theirs.trim_end()),
                        "{id}: {ours_text:?} vs {theirs:?}"
                    );
                } else {
                    assert_eq!(ours_text, theirs, "{id}: page {}", p + 1);
                }
                assert_eq!(
                    oversets.get(&story).copied().unwrap_or(false),
                    overset,
                    "{id}: overset of {theirs:?}"
                );
            }
            let rects: Vec<&str> = items
                .iter()
                .filter(|e| matches!(e, ElementId::Rectangle(_)))
                .map(|e| e.raw_id())
                .collect();
            let mut names: Vec<String> = links
                .iter()
                .filter(|l| rects.contains(&l.host_self_id.as_str()))
                .map(|l| l.uri.rsplit('/').next().unwrap_or_default().to_string())
                .collect();
            names.sort();
            let mut want: Vec<String> = page["rectangles"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|r| r["graphic"]["name"].as_str().map(str::to_string))
                .collect();
            want.sort();
            assert_eq!(names, want, "{id}: page {} images", p + 1);
        }

        // Nothing of the template is left without a frame: one story per
        // merged text frame.
        let merged_frames = report
            .records
            .iter()
            .flat_map(|r| &r.frames)
            .filter(|f| f.story_id.is_some())
            .count();
        assert_eq!(model.scene().stories.len(), merged_frames, "{id}: stories");

        // One undo restores the template.
        model.undo().expect("undoes");
        assert_eq!(model.pages().len(), 1, "{id}: pages after undo");
        let mut back: Vec<String> = page_items(&model, 0)
            .iter()
            .map(|e| e.raw_id().to_string())
            .collect();
        back.sort();
        let mut before = template_ids.clone();
        before.sort();
        assert_eq!(back, before, "{id}: the template after undo");
    }
}
