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

//! Unit tests — `characterOtfFeatures` writes the run's discrete OpenType
//! features (engine ADR 134, amendment 2026-12-21).

use super::*;
use paged_model::otf_tags::{self, OtfSettings};

fn set_otf(project: &mut Project, start: u32, end: u32, tags: &str) -> AppliedOperation {
    project
        .apply(Operation::SetProperty {
            node: NodeId::StoryRange {
                story_id: "Story/u1".to_string(),
                start,
                end,
                cell: None,
                paragraph: None,
            },
            path: PropertyPath::CharacterOtfFeatures,
            value: Value::Text(tags.to_string()),
        })
        .expect("apply must succeed")
}

fn paragraphs_json(project: &Project) -> String {
    serde_json::to_string(&project.document().stories[0].story.paragraphs).unwrap()
}

/// The tags the shaper and the reads see for a run: its own settings over
/// what its styles give it.
fn effective_tags(doc: &paged_scene::Document, para: usize, run: usize) -> String {
    let p = &doc.stories[0].story.paragraphs[para];
    let r = &p.runs[run];
    let attrs = doc.resolved_run_attrs(p, r);
    otf_tags::tags(
        &OtfSettings {
            ligatures: attrs.ligatures_on,
            otf: attrs.otf,
        },
        r.otf_features.as_deref(),
    )
}

#[test]
fn character_otf_features_write_the_discrete_model_and_undo_exactly() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let before = paragraphs_json(&project);
    // "Hello " is [0, 6); write a sub-range so the run splits too.
    let applied = set_otf(&mut project, 1, 6, "frac onum ss01 cv01");

    let story = &project.document().stories[0].story;
    let run = &story.paragraphs[0].runs[1];
    assert_eq!(run.text, "ello ");
    assert_eq!(run.otf.fraction, Some(true));
    assert_eq!(run.otf.figure_style.as_deref(), Some("OldStyle"));
    assert_eq!(run.otf.stylistic_sets, Some(1));
    // A set is the whole set: the two features on by default go off.
    assert_eq!(run.ligatures_on, Some(false));
    assert_eq!(run.otf.contextual_alternates, Some(false));
    // The tag the model cannot hold is kept as written, alone.
    assert_eq!(run.otf_features.as_deref(), Some("cv01"));
    assert_eq!(
        effective_tags(project.document(), 0, 1),
        "frac onum ss01 cv01"
    );
    // The piece outside the range keeps the defaults.
    assert_eq!(effective_tags(project.document(), 0, 0), "liga calt");

    // One undo step puts the paragraphs back byte for byte, split merged.
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    assert_eq!(paragraphs_json(&project), before);
}

#[test]
fn character_otf_features_edit_names_only_its_features() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    set_otf(&mut project, 0, 6, "+ordn +hist");
    set_otf(&mut project, 0, 6, "-liga +ss03");
    let run = &project.document().stories[0].story.paragraphs[0].runs[0];
    assert_eq!(run.otf.ordinal, Some(true));
    assert_eq!(run.otf.historical, Some(true));
    assert_eq!(run.otf.stylistic_sets, Some(0b100));
    assert_eq!(run.ligatures_on, Some(false));
    // Untouched: contextual alternates stay inherited.
    assert_eq!(run.otf.contextual_alternates, None);
    assert_eq!(
        effective_tags(project.document(), 0, 0),
        "calt ordn hist ss03"
    );
    // Turned back on, ligatures inherit again rather than stay spelled.
    set_otf(&mut project, 0, 6, "+liga");
    let run = &project.document().stories[0].story.paragraphs[0].runs[0];
    assert_eq!(run.ligatures_on, None);
    // Nothing clears every OpenType setting of the run's own.
    set_otf(&mut project, 0, 6, "");
    let run = &project.document().stories[0].story.paragraphs[0].runs[0];
    assert_eq!(run.otf, paged_model::OtfFeatures::default());
    assert_eq!(run.otf_features, None);
}

/// A chip toggle against a character style that turns the feature on:
/// off writes an explicit off, on again an explicit on, and the text
/// follows each step.
#[test]
fn character_otf_features_toggle_a_feature_the_character_style_sets() {
    let mut doc = document_with_one_story("Story/u1");
    doc.styles.character_styles.insert(
        "CharacterStyle/Fractions".to_string(),
        paged_model::CharacterStyleDef {
            self_id: "CharacterStyle/Fractions".to_string(),
            otf: paged_model::OtfFeatures {
                fraction: Some(true),
                ..Default::default()
            },
            ..Default::default()
        },
    );
    doc.stories[0].story.paragraphs[0].runs[0].character_style =
        Some("CharacterStyle/Fractions".to_string());
    let mut project = Project::new(doc);
    assert_eq!(effective_tags(project.document(), 0, 0), "liga calt frac");

    set_otf(&mut project, 0, 6, "-frac");
    let run = &project.document().stories[0].story.paragraphs[0].runs[0];
    assert_eq!(run.otf.fraction, Some(false));
    assert_eq!(effective_tags(project.document(), 0, 0), "liga calt");

    set_otf(&mut project, 0, 6, "+frac");
    let run = &project.document().stories[0].story.paragraphs[0].runs[0];
    assert_eq!(run.otf.fraction, Some(true));
    assert_eq!(effective_tags(project.document(), 0, 0), "liga calt frac");

    // Writing back what a read reports changes nothing.
    let before = paragraphs_json(&project);
    set_otf(&mut project, 0, 6, "liga calt frac");
    assert_eq!(paragraphs_json(&project), before);
}

#[test]
fn character_otf_features_refuse_two_figure_styles_before_splitting() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let before = paragraphs_json(&project);
    let err = project
        .apply(Operation::SetProperty {
            node: NodeId::StoryRange {
                story_id: "Story/u1".to_string(),
                start: 1,
                end: 3,
                cell: None,
                paragraph: None,
            },
            path: PropertyPath::CharacterOtfFeatures,
            value: Value::Text("lnum onum".to_string()),
        })
        .expect_err("two figure styles at once");
    assert!(
        matches!(err, OperationError::InvalidValue { .. }),
        "{err:?}"
    );
    assert_eq!(paragraphs_json(&project), before);
}

/// The shaper reads what the path wrote: the pipeline's features for the
/// run turn fractions, oldstyle figures and the first stylistic set on.
#[test]
fn character_otf_features_reach_the_shaping_features() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    set_otf(&mut project, 0, 6, "+frac +onum +ss01");
    let doc = project.document();
    let p = &doc.stories[0].story.paragraphs[0];
    let rr = doc.resolved_run_attrs(p, &p.runs[0]);
    let f = paged_renderer::pipeline::shaping_features_from(
        rr.ligatures_on,
        rr.kerning_method.as_deref(),
        &rr.otf,
        rr.capitalization.as_deref(),
        rr.position.as_deref(),
    );
    assert!(f.fractions);
    assert!(f.ligatures_on && f.contextual_alternates);
    assert_eq!(f.stylistic_sets, 1);
    assert_eq!(format!("{:?}", f.figure_style), "OldStyle");
    // The neighbouring run shapes as before.
    let rr = doc.resolved_run_attrs(p, &p.runs[1]);
    let g = paged_renderer::pipeline::shaping_features_from(
        rr.ligatures_on,
        rr.kerning_method.as_deref(),
        &rr.otf,
        rr.capitalization.as_deref(),
        rr.position.as_deref(),
    );
    assert!(!g.fractions);
}
