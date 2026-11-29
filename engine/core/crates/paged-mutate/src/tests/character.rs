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

//! Unit tests — character formatting on a story range.

use super::*;

/// Happy path: a SetProperty against a `StoryRange` covering the
/// first run [0, 6) sets the new font size and returns an inverse
/// that restores the prior value.
#[test]
fn character_font_size_applies_to_whole_run_range_and_undo_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::CharacterFontSize,
        value: Value::Length(Some(24.0)),
    };
    let applied = project.apply(op).expect("apply must succeed");

    // First run's point_size should now be 24.0; the second
    // ("world") and third ("!") runs stay at 10.0.
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs[0].point_size, Some(24.0));
    assert_eq!(story.paragraphs[0].runs[1].point_size, Some(10.0));
    assert_eq!(story.paragraphs[1].runs[0].point_size, Some(10.0));

    // Inverse restores 10.0 (the original).
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs[0].point_size, Some(10.0));
}

/// Multi-run range: a SetProperty against [0, 11) covers both
/// runs of paragraph 0; the inverse is a Batch of two
/// per-run restorations.
#[test]
fn character_font_size_applies_across_multiple_runs() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 11,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::CharacterFontSize,
        value: Value::Length(Some(14.0)),
    };
    let applied = project.apply(op).expect("apply must succeed");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs[0].point_size, Some(14.0));
    assert_eq!(story.paragraphs[0].runs[1].point_size, Some(14.0));
    // Run beyond the range is unchanged.
    assert_eq!(story.paragraphs[1].runs[0].point_size, Some(10.0));

    // The inverse puts the touched paragraph back whole.
    assert!(matches!(
        &applied.inverse,
        Operation::RestoreParagraphs {
            first: 0,
            count: 1,
            ..
        }
    ));
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs[0].point_size, Some(10.0));
}

/// SDK Phase 3.x — partial-range splitting. A range that cuts
/// inside a `CharacterRun` now splits the run; the inverse
/// Batch restores the property per (now-split-)run without
/// re-merging. Verifies the first run "Hello " (0..6) splits
/// at offset 2 and offset 4 into three pieces: "He" (0..2,
/// unchanged), "ll" (2..4, mutated), "o " (4..6, unchanged).
#[test]
fn character_set_property_splits_runs_on_partial_range() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 2,
            end: 4,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::CharacterFontSize,
        value: Value::Length(Some(14.0)),
    };
    let applied = project.apply(op).expect("apply must succeed");

    // Paragraph 0 now has 4 runs: "He" + "ll" + "o " + "world".
    // The original "Hello " (0..6) split into three; "world"
    // (6..11) is untouched.
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs.len(), 4);
    assert_eq!(story.paragraphs[0].runs[0].text, "He");
    assert_eq!(story.paragraphs[0].runs[0].point_size, Some(10.0));
    assert_eq!(story.paragraphs[0].runs[1].text, "ll");
    assert_eq!(story.paragraphs[0].runs[1].point_size, Some(14.0));
    assert_eq!(story.paragraphs[0].runs[2].text, "o ");
    assert_eq!(story.paragraphs[0].runs[2].point_size, Some(10.0));
    assert_eq!(story.paragraphs[0].runs[3].text, "world");
    assert_eq!(story.paragraphs[0].runs[3].point_size, Some(10.0));

    // Undo puts the paragraph back as it was: the two original runs
    // (findings SCR-10, SH-204: the splits used to stay).
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs.len(), 2);
    assert_eq!(story.paragraphs[0].runs[0].text, "Hello ");
    // Every run's point_size is back to 10.0.
    for run in &story.paragraphs[0].runs {
        assert_eq!(run.point_size, Some(10.0));
    }
}

/// Left-only split: the range starts inside a run but extends
/// past it. The run splits into [pre-start] [in-range], the
/// second piece gets mutated.
#[test]
fn character_set_property_splits_left_only_when_range_ends_at_run_boundary() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    // Range [3, 6): cuts inside "Hello " at offset 3, ends at
    // its boundary. Should split into "Hel" + "lo ".
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 3,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::CharacterFontSize,
        value: Value::Length(Some(20.0)),
    };
    project.apply(op).expect("apply");
    let story = &project.document().stories[0].story;
    // Paragraph 0: "Hel" "lo " "world".
    assert_eq!(story.paragraphs[0].runs.len(), 3);
    assert_eq!(story.paragraphs[0].runs[0].text, "Hel");
    assert_eq!(story.paragraphs[0].runs[0].point_size, Some(10.0));
    assert_eq!(story.paragraphs[0].runs[1].text, "lo ");
    assert_eq!(story.paragraphs[0].runs[1].point_size, Some(20.0));
}

/// Right-only split: range starts at a run boundary, ends inside.
#[test]
fn character_set_property_splits_right_only_when_range_starts_at_run_boundary() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    // Range [6, 9): starts at "world"'s boundary, ends inside it.
    // Should split "world" into "wor" + "ld".
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 6,
            end: 9,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::CharacterFontSize,
        value: Value::Length(Some(30.0)),
    };
    project.apply(op).expect("apply");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs.len(), 3);
    assert_eq!(story.paragraphs[0].runs[2].text, "ld");
    assert_eq!(story.paragraphs[0].runs[1].text, "wor");
    assert_eq!(story.paragraphs[0].runs[1].point_size, Some(30.0));
    assert_eq!(story.paragraphs[0].runs[2].point_size, Some(10.0));
}

/// Apply-an-entity for character ranges. Uses the same run-
/// splitting machinery as the scalar character paths.
#[test]
fn applied_character_style_splits_runs_and_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 2,
            end: 4,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::AppliedCharacterStyle,
        value: Value::Text("CharacterStyle/$ID/Strong".to_string()),
    };
    let applied = project.apply(op).expect("apply");
    let story = &project.document().stories[0].story;
    // The run "Hello " was split into "He" + "ll" + "o ".
    // "ll" got the style; the rest stayed at None.
    assert_eq!(story.paragraphs[0].runs[1].text, "ll");
    assert_eq!(
        story.paragraphs[0].runs[1].character_style.as_deref(),
        Some("CharacterStyle/$ID/Strong")
    );
    assert_eq!(story.paragraphs[0].runs[0].character_style, None);
    assert_eq!(story.paragraphs[0].runs[2].character_style, None);
    // Inverse restores.
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    for run in &story.paragraphs[0].runs {
        assert_eq!(run.character_style, None);
    }
}

/// SDK Phase 5 (D3 completion) — AppliedConditions on a
/// StoryRange. Wire encoding: a single Value::Text with a
/// space-separated list of condition self_ids. Empty clears.
/// The range [0, 6) covers exactly the first run ("Hello ");
/// the second run ("world") stays empty.
#[test]
fn applied_conditions_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::AppliedConditions,
        value: Value::Text("Condition/Draft Condition/Internal".to_string()),
    };
    let applied = project.apply(op).expect("apply");
    let story = &project.document().stories[0].story;
    assert_eq!(
        story.paragraphs[0].runs[0].applied_conditions,
        vec![
            "Condition/Draft".to_string(),
            "Condition/Internal".to_string(),
        ]
    );
    // The "world" run was outside the range — stays empty.
    assert!(story.paragraphs[0].runs[1].applied_conditions.is_empty());
    // Inverse restores the first run to empty.
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    for run in &story.paragraphs[0].runs {
        assert!(run.applied_conditions.is_empty());
    }
}

/// Cross-paragraph range: covers part of paragraph 0's last run
/// PLUS all of paragraph 1's content. Verifies the per-paragraph
/// walk correctly handles ranges that span paragraph boundaries.
#[test]
fn character_set_property_spans_paragraphs() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    // Range [9, 12): cuts inside "world" at offset 3 (from para
    // start 6), then covers "!" (para 1, offset 11..12).
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 9,
            end: 12,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::CharacterFontSize,
        value: Value::Length(Some(40.0)),
    };
    project.apply(op).expect("apply");
    let story = &project.document().stories[0].story;
    // Paragraph 0: "Hello " + "wor" + "ld".
    assert_eq!(story.paragraphs[0].runs.len(), 3);
    assert_eq!(story.paragraphs[0].runs[2].text, "ld");
    assert_eq!(story.paragraphs[0].runs[2].point_size, Some(40.0));
    // Paragraph 1: "!" (whole-run mutation).
    assert_eq!(story.paragraphs[1].runs.len(), 1);
    assert_eq!(story.paragraphs[1].runs[0].text, "!");
    assert_eq!(story.paragraphs[1].runs[0].point_size, Some(40.0));
}

/// Missing story: a SetProperty against a `StoryRange` whose
/// story_id doesn't exist returns `NodeNotFound`, the same shape
/// every other addressed mutation uses for "addressee gone".
#[test]
fn character_set_property_against_missing_story_errs_node_not_found() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/missing".to_string(),
            start: 0,
            end: 10,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::CharacterFontSize,
        value: Value::Length(Some(12.0)),
    };
    let err = project.apply(op).expect_err("story missing");
    assert!(
        matches!(err, OperationError::NodeNotFound(_)),
        "expected NodeNotFound, got: {err:?}"
    );
}

/// CharacterFillColor end-to-end: switches the colour ref + undo
/// restores. Covers the `Value::ColorRef` path arm.
#[test]
fn character_fill_color_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 6,
            end: 11,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::CharacterFillColor,
        value: Value::ColorRef(Some("Color/Red".to_string())),
    };
    let applied = project.apply(op).expect("apply must succeed");
    let story = &project.document().stories[0].story;
    assert_eq!(
        story.paragraphs[0].runs[1].fill_color.as_deref(),
        Some("Color/Red")
    );
    // Other runs untouched.
    assert_eq!(
        story.paragraphs[0].runs[0].fill_color.as_deref(),
        Some("Color/Black")
    );
    // Undo restores Color/Black.
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(
        story.paragraphs[0].runs[1].fill_color.as_deref(),
        Some("Color/Black")
    );
}

// ---- W0.1: character formatting paths ---------------------------------
//
// Each test proves the recipe acceptance: apply changes the run,
// undo restores byte-equal, and (where exercised) run-splitting at
// range boundaries works. The bool-field tests seed an explicit
// prior so the `Value::Bool` inverse round-trips bytewise (a
// prior-`None` would undo to `Some(false)` by design — see the
// path doc-comments).

/// `characterFontFamily` over the first run [0, 6): sets
/// `AppliedFont`, undo restores the prior `None`.
#[test]
fn character_font_family_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::CharacterFontFamily,
        value: Value::Text("Minion Pro".to_string()),
    };
    let applied = project.apply(op).expect("apply must succeed");
    let story = &project.document().stories[0].story;
    assert_eq!(
        story.paragraphs[0].runs[0].font.as_deref(),
        Some("Minion Pro")
    );
    // Neighbour run untouched.
    assert_eq!(story.paragraphs[0].runs[1].font, None);

    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs[0].font, None);
}

/// `characterCase` over the second run [6, 11): sets
/// `Capitalization`, undo restores the prior `None`. Reflow path.
#[test]
fn character_case_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    register_host_frame(&mut project, "Story/u1", "TextFrame/f1");
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 6,
            end: 11,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::CharacterCase,
        value: Value::Text("AllCaps".to_string()),
    };
    let applied = project.apply(op).expect("apply must succeed");
    let story = &project.document().stories[0].story;
    assert_eq!(
        story.paragraphs[0].runs[1].capitalization.as_deref(),
        Some("AllCaps")
    );
    // Reflow-affecting → text_reflow hint, not frame_style.
    assert_eq!(applied.invalidation.text_reflow.len(), 1);
    assert!(applied.invalidation.frame_style.is_empty());

    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs[1].capitalization, None);
}

/// `characterPosition` over the first run: sets `Position`, undo
/// restores the prior `None`.
#[test]
fn character_position_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::CharacterPosition,
        value: Value::Text("Superscript".to_string()),
    };
    let applied = project.apply(op).expect("apply must succeed");
    let story = &project.document().stories[0].story;
    assert_eq!(
        story.paragraphs[0].runs[0].position.as_deref(),
        Some("Superscript")
    );

    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs[0].position, None);
}

/// `characterBaselineShift` over the second run: sets the f32,
/// undo restores the prior `None`. Covers the `Value::Length` arm.
#[test]
fn character_baseline_shift_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 6,
            end: 11,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::CharacterBaselineShift,
        value: Value::Length(Some(3.5)),
    };
    let applied = project.apply(op).expect("apply must succeed");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs[1].baseline_shift, Some(3.5));
    assert_eq!(story.paragraphs[0].runs[0].baseline_shift, None);

    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs[1].baseline_shift, None);
}

/// `characterUnderline` over the first run, seeded with an
/// explicit `Some(false)` prior so the `Value::Bool` inverse
/// round-trips bytewise. Underline is paint-only → the
/// invalidation hint targets `frame_style`, not `text_reflow`.
#[test]
fn character_underline_round_trips_and_is_paint_only() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    register_host_frame(&mut project, "Story/u1", "TextFrame/f1");
    // Seed an explicit prior so undo round-trips bytewise.
    project.document_mut().stories[0].story.paragraphs[0].runs[0].underline = Some(false);

    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::CharacterUnderline,
        value: Value::Bool(true),
    };
    let applied = project.apply(op).expect("apply must succeed");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs[0].underline, Some(true));
    // Paint-only → frame_style, never text_reflow.
    assert_eq!(applied.invalidation.frame_style.len(), 1);
    assert!(applied.invalidation.text_reflow.is_empty());

    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs[0].underline, Some(false));
}

/// `characterLigatures` over the second run, seeded with an
/// explicit `Some(true)` prior (the cascade default) so the
/// inverse round-trips bytewise. Ligatures are reflow-affecting.
#[test]
fn character_ligatures_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    register_host_frame(&mut project, "Story/u1", "TextFrame/f1");
    project.document_mut().stories[0].story.paragraphs[0].runs[1].ligatures_on = Some(true);

    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 6,
            end: 11,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::CharacterLigatures,
        value: Value::Bool(false),
    };
    let applied = project.apply(op).expect("apply must succeed");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs[1].ligatures_on, Some(false));
    // Reflow-affecting → text_reflow hint.
    assert_eq!(applied.invalidation.text_reflow.len(), 1);
    assert!(applied.invalidation.frame_style.is_empty());

    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs[1].ligatures_on, Some(true));
}

/// Punch-list: `characterLigatures` toggled from the DEFAULT-ON
/// state (`ligatures_on = None`, i.e. inherit ⇒ ligatures on per
/// OpenType/InDesign). Pre-fix the inverse captured
/// `None.unwrap_or(false) = false`, so undoing a toggle-off left the
/// run at `Some(false)` (OFF) instead of restoring the visible ON
/// default. The inverse must now restore the ON state.
#[test]
fn character_ligatures_undo_restores_default_on() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    register_host_frame(&mut project, "Story/u1", "TextFrame/f1");
    // Leave run 1 at the default (None ⇒ ligatures ON).
    assert_eq!(
        project.document().stories[0].story.paragraphs[0].runs[1].ligatures_on,
        None,
        "run starts at the inherit default (ligatures ON)"
    );

    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 6,
            end: 11,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::CharacterLigatures,
        value: Value::Bool(false),
    };
    let applied = project.apply(op).expect("apply must succeed");
    // Toggled OFF.
    assert_eq!(
        project.document().stories[0].story.paragraphs[0].runs[1].ligatures_on,
        Some(false)
    );
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    // Undo restores the run exactly: the inherit default (ON), not OFF.
    assert_eq!(
        project.document().stories[0].story.paragraphs[0].runs[1].ligatures_on,
        None,
        "undo must restore the inherit default (ligatures ON), not leave them OFF"
    );
}

/// Mid-run range: `characterFontStyle` over [2, 4) splits the
/// first run "Hello " (0..6) into "He" / "ll" / "o ", mutating
/// only the middle piece. Undo restores the prior value per
/// (now-split-)run without re-merging.
#[test]
fn character_font_style_splits_runs_on_partial_range() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 2,
            end: 4,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::CharacterFontStyle,
        value: Value::Text("Bold".to_string()),
    };
    let applied = project.apply(op).expect("apply must succeed");

    // "Hello " split into three; "world" untouched → 4 runs.
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs.len(), 4);
    assert_eq!(story.paragraphs[0].runs[0].text, "He");
    assert_eq!(story.paragraphs[0].runs[0].font_style, None);
    assert_eq!(story.paragraphs[0].runs[1].text, "ll");
    assert_eq!(
        story.paragraphs[0].runs[1].font_style.as_deref(),
        Some("Bold")
    );
    assert_eq!(story.paragraphs[0].runs[2].text, "o ");
    assert_eq!(story.paragraphs[0].runs[2].font_style, None);
    assert_eq!(story.paragraphs[0].runs[3].text, "world");

    // Undo restores the original runs, splits merged back.
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].runs.len(), 2);
    assert!(story.paragraphs[0]
        .runs
        .iter()
        .all(|r| r.font_style.is_none()));
}
