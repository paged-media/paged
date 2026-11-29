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

//! Unit tests — paragraph formatting on a story range.

use super::*;

/// SDK Phase 3 — paragraph-space-before applies to every
/// paragraph that intersects [start, end). Paragraphs are
/// atomic; the apply layer rounds the range to whole
/// paragraphs by treating intersection as the trigger.
#[test]
fn paragraph_space_before_applies_to_intersecting_paragraphs() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    // Range [3, 11): cuts inside paragraph 0 ("Hello world",
    // chars 0..11) but doesn't reach paragraph 1 ("!" at 11..12).
    // Should apply to paragraph 0 only.
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 3,
            end: 11,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::ParagraphSpaceBefore,
        value: Value::Length(Some(18.0)),
    };
    let applied = project.apply(op).expect("apply");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].space_before, Some(18.0));
    // Paragraph 1 unchanged (default `None`).
    assert_eq!(story.paragraphs[1].space_before, None);

    // Inverse restores the prior value (the fixture didn't set
    // space_before so it was None).
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].space_before, None);
}

/// Cross-paragraph paragraph-property write: a range that
/// touches both paragraphs writes to both.
#[test]
fn paragraph_space_after_applies_across_paragraphs() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    // Range [5, 12): cuts inside paragraph 0 + covers paragraph 1.
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 5,
            end: 12,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::ParagraphSpaceAfter,
        value: Value::Length(Some(6.0)),
    };
    let applied = project.apply(op).expect("apply");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].space_after, Some(6.0));
    assert_eq!(story.paragraphs[1].space_after, Some(6.0));
    // Inverse is a Batch of two restorations.
    assert!(matches!(&applied.inverse, Operation::Batch { ops } if ops.len() == 2));
}

/// Apply-an-entity per D3: setting `appliedParagraphStyle` to
/// a style id stores the ref on every intersecting paragraph;
/// undo restores the prior value (None in the fixture, so the
/// inverse stores an empty-string Text payload that clears).
#[test]
fn applied_paragraph_style_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::AppliedParagraphStyle,
        value: Value::Text("ParagraphStyle/$ID/Heading 1".to_string()),
    };
    let applied = project.apply(op).expect("apply");
    let story = &project.document().stories[0].story;
    assert_eq!(
        story.paragraphs[0].paragraph_style.as_deref(),
        Some("ParagraphStyle/$ID/Heading 1")
    );
    // Inverse restores to None (empty Text clears).
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].paragraph_style, None);
}

/// SDK Phase 5 (v1 sweep) — paragraph justification apply +
/// undo. Wire shape: Value::Text carrying the IDML enum string.
#[test]
fn paragraph_justification_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::ParagraphJustification,
        value: Value::Text("CenterAlign".to_string()),
    };
    let applied = project.apply(op).expect("apply");
    let story = &project.document().stories[0].story;
    assert_eq!(
        story.paragraphs[0].justification,
        Some(paged_model::Justification::CenterAlign)
    );
    // Inverse restores None.
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].justification, None);
}

/// SDK Phase 5 (v1 sweep) — invalid Justification string raises
/// InvalidValue rather than silently dropping the write.
#[test]
fn paragraph_justification_rejects_unknown_string() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::ParagraphJustification,
        value: Value::Text("NotARealAlignment".to_string()),
    };
    let err = project.apply(op).expect_err("expected InvalidValue");
    assert!(matches!(
        err,
        crate::OperationError::InvalidValue {
            path: PropertyPath::ParagraphJustification,
            ..
        }
    ));
}

/// First-line-indent — exercises the third paragraph path.
#[test]
fn paragraph_first_line_indent_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::ParagraphFirstLineIndent,
        value: Value::Length(Some(12.0)),
    };
    let applied = project.apply(op).expect("apply");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].first_line_indent, Some(12.0));
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].first_line_indent, None);
}

// ---- W0.2: paragraph formatting paths ---------------------------------
//
// Paragraph-scope analogues of the W0.1 tests. Each proves apply
// writes the field on every intersecting paragraph, undo restores
// byte-equal, and (where exercised) paragraph-boundary rounding
// and whole-struct / whole-list replacement work.

/// `paragraphLeftIndent` + `paragraphRightIndent` over the first
/// paragraph: sets both indents, undo restores the prior `None`.
#[test]
fn paragraph_indents_round_trip() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let left = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::ParagraphLeftIndent,
        value: Value::Length(Some(18.0)),
    };
    let applied = project.apply(left).expect("apply left");
    let right = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::ParagraphRightIndent,
        value: Value::Length(Some(9.0)),
    };
    let applied_r = project.apply(right).expect("apply right");

    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].left_indent, Some(18.0));
    assert_eq!(story.paragraphs[0].right_indent, Some(9.0));
    // Paragraph 1 untouched.
    assert_eq!(story.paragraphs[1].left_indent, None);

    crate::apply(project.document_mut(), &applied_r.inverse).expect("undo right");
    crate::apply(project.document_mut(), &applied.inverse).expect("undo left");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].left_indent, None);
    assert_eq!(story.paragraphs[0].right_indent, None);
}

/// `paragraphDropCapCharacters` + `paragraphDropCapLines` carry
/// integers as `Value::Length`. The fields are non-`Option` `u32`
/// (0 ⇒ no drop cap); undo restores the prior 0.
#[test]
fn paragraph_drop_cap_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let chars = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::ParagraphDropCapCharacters,
        value: Value::Length(Some(1.0)),
    };
    let applied_c = project.apply(chars).expect("apply chars");
    let lines = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::ParagraphDropCapLines,
        value: Value::Length(Some(3.0)),
    };
    let applied_l = project.apply(lines).expect("apply lines");

    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].drop_cap_characters, 1);
    assert_eq!(story.paragraphs[0].drop_cap_lines, 3);

    crate::apply(project.document_mut(), &applied_l.inverse).expect("undo lines");
    crate::apply(project.document_mut(), &applied_c.inverse).expect("undo chars");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].drop_cap_characters, 0);
    assert_eq!(story.paragraphs[0].drop_cap_lines, 0);
}

/// `paragraphHyphenation` toggle, seeded with an explicit
/// `Some(true)` prior so the `Value::Bool` inverse round-trips
/// bytewise. Reflow-affecting → the host-frame reflow hint fires.
#[test]
fn paragraph_hyphenation_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    register_host_frame(&mut project, "Story/u1", "TextFrame/f1");
    project.document_mut().stories[0].story.paragraphs[0].hyphenation = Some(true);

    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::ParagraphHyphenation,
        value: Value::Bool(false),
    };
    let applied = project.apply(op).expect("apply");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].hyphenation, Some(false));
    // Paragraph properties are reflow-affecting.
    assert_eq!(applied.invalidation.text_reflow.len(), 1);

    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].hyphenation, Some(true));
}

/// `paragraphKeepWithNext` carries an `Option<u32>` line count.
/// Undo restores the prior `None`.
#[test]
fn paragraph_keep_with_next_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::ParagraphKeepWithNext,
        value: Value::Length(Some(2.0)),
    };
    let applied = project.apply(op).expect("apply");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].keep_with_next, Some(2));

    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].keep_with_next, None);
}

fn story_range_op(path: PropertyPath, value: Value) -> Operation {
    Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path,
        value,
    }
}

/// ADR 028 — `paragraphKeepAllLinesTogether` is an `Option<bool>`;
/// undo over a prior `None` restores the IDML default `false`.
#[test]
fn paragraph_keep_all_lines_together_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    register_host_frame(&mut project, "Story/u1", "TextFrame/f1");
    let applied = project
        .apply(story_range_op(
            PropertyPath::ParagraphKeepAllLinesTogether,
            Value::Bool(true),
        ))
        .expect("apply");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].keep_all_lines_together, Some(true));
    assert_eq!(applied.invalidation.text_reflow.len(), 1);

    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].keep_all_lines_together, Some(false));
}

/// ADR 028 — `paragraphKeepFirstLines` / `paragraphKeepLastLines`
/// carry an `Option<u32>` line count; undo restores the prior `None`.
#[test]
fn paragraph_keep_first_and_last_lines_round_trip() {
    type Slot = fn(&paged_model::Paragraph) -> Option<u32>;
    let cases: [(PropertyPath, Slot); 2] = [
        (PropertyPath::ParagraphKeepFirstLines, |p| {
            p.keep_first_lines
        }),
        (PropertyPath::ParagraphKeepLastLines, |p| p.keep_last_lines),
    ];
    for (path, slot) in cases {
        let mut project = Project::new(document_with_one_story("Story/u1"));
        let applied = project
            .apply(story_range_op(path, Value::Length(Some(3.0))))
            .expect("apply");
        let para = &project.document().stories[0].story.paragraphs[0];
        assert_eq!(slot(para), Some(3), "{path:?}");

        crate::apply(project.document_mut(), &applied.inverse).expect("undo");
        let para = &project.document().stories[0].story.paragraphs[0];
        assert_eq!(slot(para), None, "{path:?} undo");
    }
}

/// ADR 028 — `paragraphStartParagraph` takes the IDML string; the
/// empty string clears it; undo restores the prior value.
#[test]
fn paragraph_start_paragraph_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let applied = project
        .apply(story_range_op(
            PropertyPath::ParagraphStartParagraph,
            Value::Text("NextFrame".into()),
        ))
        .expect("apply");
    assert_eq!(
        project.document().stories[0].story.paragraphs[0].start_paragraph,
        Some(paged_model::StartParagraph::NextFrame)
    );
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    assert_eq!(
        project.document().stories[0].story.paragraphs[0].start_paragraph,
        None
    );

    project.document_mut().stories[0].story.paragraphs[0].start_paragraph =
        Some(paged_model::StartParagraph::NextPage);
    let cleared = project
        .apply(story_range_op(
            PropertyPath::ParagraphStartParagraph,
            Value::Text(String::new()),
        ))
        .expect("clear");
    assert_eq!(
        project.document().stories[0].story.paragraphs[0].start_paragraph,
        None
    );
    crate::apply(project.document_mut(), &cleared.inverse).expect("undo clear");
    assert_eq!(
        project.document().stories[0].story.paragraphs[0].start_paragraph,
        Some(paged_model::StartParagraph::NextPage)
    );
}

/// `paragraphComposer` takes the IDML name; "" clears; undo restores
/// the prior value — including a third-party composer the document was
/// read with, which only the operation layer may write (the wire
/// refuses it, `refuse_unauthorable_value`).
#[test]
fn paragraph_composer_round_trips_and_undoes_verbatim() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    register_host_frame(&mut project, "Story/u1", "TextFrame/f1");
    let applied = project
        .apply(story_range_op(
            PropertyPath::ParagraphComposer,
            Value::Text("HL Single".into()),
        ))
        .expect("apply");
    assert_eq!(
        project.document().stories[0].story.paragraphs[0].composer,
        Some(paged_model::Composer::SingleLine)
    );
    assert_eq!(applied.invalidation.text_reflow.len(), 1);
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    assert_eq!(
        project.document().stories[0].story.paragraphs[0].composer,
        None
    );

    let third_party = paged_model::Composer::from_idml("HL Japanese Composer");
    project.document_mut().stories[0].story.paragraphs[0].composer = Some(third_party.clone());
    let over = project
        .apply(story_range_op(
            PropertyPath::ParagraphComposer,
            Value::Text("HL Composer".into()),
        ))
        .expect("overwrite");
    assert_eq!(
        project.document().stories[0].story.paragraphs[0].composer,
        Some(paged_model::Composer::Paragraph)
    );
    crate::apply(project.document_mut(), &over.inverse).expect("undo restores verbatim");
    assert_eq!(
        project.document().stories[0].story.paragraphs[0].composer,
        Some(third_party)
    );

    let cleared = project
        .apply(story_range_op(
            PropertyPath::ParagraphComposer,
            Value::Text(String::new()),
        ))
        .expect("clear");
    assert_eq!(
        project.document().stories[0].story.paragraphs[0].composer,
        None
    );
    assert!(project
        .apply(story_range_op(
            PropertyPath::ParagraphComposer,
            Value::Bool(true)
        ))
        .is_err());
    crate::apply(project.document_mut(), &cleared.inverse).expect("undo clear");
}

#[test]
fn only_the_four_composers_are_authorable() {
    for ok in [
        "",
        "HL Composer",
        "HL Single",
        "HL Composer Optyca",
        "HL Single Optyca",
    ] {
        assert!(
            refuse_unauthorable_value(PropertyPath::ParagraphComposer, &Value::Text(ok.into()))
                .is_ok(),
            "{ok:?}"
        );
    }
    for bad in ["HL single", "Paragraph Composer", "HL Japanese Composer"] {
        assert!(matches!(
            refuse_unauthorable_value(PropertyPath::ParagraphComposer, &Value::Text(bad.into())),
            Err(OperationError::TypeMismatch { .. })
        ));
    }
    // Other paths are not this function's business.
    assert!(refuse_unauthorable_value(
        PropertyPath::ParagraphListType,
        &Value::Text("Anything".into())
    )
    .is_ok());
}

/// ADR 158 — the list-level paths set the paragraph's own
/// `ListLevel`, undo restores the unset slots exactly, and a level
/// outside 1 to 9 (or not whole) is refused with the slot untouched.
#[test]
fn list_level_paths_round_trip() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let level = project
        .apply(story_range_op(
            PropertyPath::ParagraphNumberingLevel,
            Value::Length(Some(3.0)),
        ))
        .expect("level")
        .inverse;
    let restart = project
        .apply(story_range_op(
            PropertyPath::ParagraphNumberingApplyRestartPolicy,
            Value::Bool(false),
        ))
        .expect("restart")
        .inverse;
    let ll = project.document().stories[0].story.paragraphs[0].list_level;
    assert_eq!((ll.level, ll.apply_restart), (Some(3), Some(false)));
    for bad in [0.0, 10.0, 2.5] {
        let err = project
            .apply(story_range_op(
                PropertyPath::ParagraphNumberingLevel,
                Value::Length(Some(bad)),
            ))
            .expect_err("refused");
        assert!(
            matches!(err, OperationError::TypeMismatch { .. }),
            "{err:?}"
        );
    }
    assert_eq!(
        project.document().stories[0].story.paragraphs[0]
            .list_level
            .level,
        Some(3),
        "a refused write leaves the slot"
    );
    crate::apply(project.document_mut(), &restart).expect("undo restart");
    crate::apply(project.document_mut(), &level).expect("undo level");
    assert!(project.document().stories[0].story.paragraphs[0]
        .list_level
        .is_unset());
}

/// ADR 153 — the line-setting paths set the paragraph's own
/// `LineSetting`, undo restores it, and an unknown enum string is
/// refused with the slot untouched; `characterNoBreak` sets the run.
#[test]
fn line_setting_paths_round_trip() {
    use paged_model::{BalanceRaggedLines, LineSetting, SingleWordJustification};
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let ops = [
        (
            PropertyPath::ParagraphAutoLeading,
            Value::Length(Some(150.0)),
        ),
        (
            PropertyPath::ParagraphLastLineIndent,
            Value::Length(Some(18.0)),
        ),
        (
            PropertyPath::ParagraphSingleWordJustification,
            Value::Text("CenterAlign".into()),
        ),
        (
            PropertyPath::ParagraphBalanceRaggedLines,
            Value::Text("FullyBalanced".into()),
        ),
    ];
    let mut inverses = Vec::new();
    for (path, value) in ops {
        inverses.push(
            project
                .apply(story_range_op(path, value))
                .expect("apply")
                .inverse,
        );
    }
    assert_eq!(
        project.document().stories[0].story.paragraphs[0].line_setting,
        LineSetting {
            auto_leading: Some(150.0),
            single_word: Some(SingleWordJustification::CenterAlign),
            last_line_indent: Some(18.0),
            balance: Some(BalanceRaggedLines::FullyBalanced),
        }
    );
    for bad in [
        (PropertyPath::ParagraphSingleWordJustification, "Justify"),
        (PropertyPath::ParagraphBalanceRaggedLines, "true"),
    ] {
        let err = project
            .apply(story_range_op(bad.0, Value::Text(bad.1.into())))
            .expect_err("refused");
        assert!(
            matches!(err, OperationError::TypeMismatch { .. }),
            "{err:?}"
        );
    }
    assert_eq!(
        project.document().stories[0].story.paragraphs[0]
            .line_setting
            .balance,
        Some(BalanceRaggedLines::FullyBalanced),
        "a refused write leaves the slot"
    );
    for inverse in inverses.iter().rev() {
        crate::apply(project.document_mut(), inverse).expect("undo");
    }
    assert!(project.document().stories[0].story.paragraphs[0]
        .line_setting
        .is_unset());

    let applied = project
        .apply(story_range_op(
            PropertyPath::CharacterNoBreak,
            Value::Bool(true),
        ))
        .expect("no break");
    let runs = &project.document().stories[0].story.paragraphs[0].runs;
    assert!(runs.iter().any(|r| r.no_break == Some(true)));
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let runs = &project.document().stories[0].story.paragraphs[0].runs;
    assert!(runs.iter().all(|r| r.no_break != Some(true)));
}

/// An unknown `StartParagraph` string is refused, never stored or
/// silently cleared.
#[test]
fn paragraph_start_paragraph_refuses_unknown_values() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    project.document_mut().stories[0].story.paragraphs[0].start_paragraph =
        Some(paged_model::StartParagraph::NextColumn);
    for bad in [Value::Text("NextSpread".into()), Value::Bool(true)] {
        let err = project
            .apply(story_range_op(PropertyPath::ParagraphStartParagraph, bad))
            .expect_err("refused");
        assert!(
            matches!(err, OperationError::TypeMismatch { .. }),
            "got {err:?}"
        );
    }
    assert_eq!(
        project.document().stories[0].story.paragraphs[0].start_paragraph,
        Some(paged_model::StartParagraph::NextColumn)
    );
}

/// Span / split columns: every path round-trips through apply and
/// undo, and invalidates reflow.
#[test]
fn paragraph_span_columns_paths_round_trip() {
    use paged_model::{SpanColumnType, SpanColumns, SpanSplitColumnCount};
    type Slot = fn(&SpanColumns) -> SpanColumns;
    let cases: [(PropertyPath, Value, Slot); 7] = [
        (
            PropertyPath::ParagraphSpanColumnType,
            Value::Text("SpanColumns".into()),
            |_| SpanColumns {
                column_type: Some(SpanColumnType::SpanColumns),
                ..SpanColumns::default()
            },
        ),
        (
            PropertyPath::ParagraphSpanSplitColumnCount,
            Value::Text("All".into()),
            |_| SpanColumns {
                count: Some(SpanSplitColumnCount::All),
                ..SpanColumns::default()
            },
        ),
        (
            PropertyPath::ParagraphSpanSplitColumnCount,
            Value::Length(Some(3.0)),
            |_| SpanColumns {
                count: Some(SpanSplitColumnCount::Count(3)),
                ..SpanColumns::default()
            },
        ),
        (
            PropertyPath::ParagraphSpanColumnMinSpaceBefore,
            Value::Length(Some(6.0)),
            |_| SpanColumns {
                min_space_before: Some(6.0),
                ..SpanColumns::default()
            },
        ),
        (
            PropertyPath::ParagraphSpanColumnMinSpaceAfter,
            Value::Length(Some(10.0)),
            |_| SpanColumns {
                min_space_after: Some(10.0),
                ..SpanColumns::default()
            },
        ),
        (
            PropertyPath::ParagraphSplitColumnInsideGutter,
            Value::Length(Some(20.0)),
            |_| SpanColumns {
                inside_gutter: Some(20.0),
                ..SpanColumns::default()
            },
        ),
        (
            PropertyPath::ParagraphSplitColumnOutsideGutter,
            Value::Length(Some(4.0)),
            |_| SpanColumns {
                outside_gutter: Some(4.0),
                ..SpanColumns::default()
            },
        ),
    ];
    for (path, value, want) in cases {
        let mut project = Project::new(document_with_one_story("Story/u1"));
        register_host_frame(&mut project, "Story/u1", "TextFrame/f1");
        let applied = project
            .apply(story_range_op(path, value.clone()))
            .unwrap_or_else(|e| panic!("{path:?} {value:?}: {e:?}"));
        let para = &project.document().stories[0].story.paragraphs[0];
        assert_eq!(para.span_columns, want(&para.span_columns), "{path:?}");
        assert_eq!(applied.invalidation.text_reflow.len(), 1, "{path:?}");

        crate::apply(project.document_mut(), &applied.inverse).expect("undo");
        let para = &project.document().stories[0].story.paragraphs[0];
        assert_eq!(para.span_columns, SpanColumns::default(), "{path:?} undo");
    }
}

/// Unknown span types and counts that are not a whole number >= 1
/// are refused, never stored or silently cleared.
#[test]
fn paragraph_span_columns_refuses_unknown_values() {
    use paged_model::{SpanColumnType, SpanSplitColumnCount};
    let mut project = Project::new(document_with_one_story("Story/u1"));
    {
        let span = &mut project.document_mut().stories[0].story.paragraphs[0].span_columns;
        span.column_type = Some(SpanColumnType::SplitColumns);
        span.count = Some(SpanSplitColumnCount::Count(2));
    }
    let refused = [
        (
            PropertyPath::ParagraphSpanColumnType,
            Value::Text("Span".into()),
        ),
        (
            PropertyPath::ParagraphSpanColumnType,
            Value::Length(Some(2.0)),
        ),
        (
            PropertyPath::ParagraphSpanSplitColumnCount,
            Value::Text("0".into()),
        ),
        (
            PropertyPath::ParagraphSpanSplitColumnCount,
            Value::Text("-1".into()),
        ),
        (
            PropertyPath::ParagraphSpanSplitColumnCount,
            Value::Text("some".into()),
        ),
        (
            PropertyPath::ParagraphSpanSplitColumnCount,
            Value::Length(Some(0.0)),
        ),
        (
            PropertyPath::ParagraphSpanSplitColumnCount,
            Value::Length(Some(1.5)),
        ),
        (
            PropertyPath::ParagraphSpanSplitColumnCount,
            Value::Bool(true),
        ),
        (
            PropertyPath::ParagraphSpanColumnMinSpaceBefore,
            Value::Text("6".into()),
        ),
    ];
    for (path, bad) in refused {
        let err = project
            .apply(story_range_op(path, bad.clone()))
            .expect_err("refused");
        assert!(
            matches!(err, OperationError::TypeMismatch { .. }),
            "{path:?} {bad:?}: got {err:?}"
        );
    }
    let span = project.document().stories[0].story.paragraphs[0].span_columns;
    assert_eq!(span.column_type, Some(SpanColumnType::SplitColumns));
    assert_eq!(span.count, Some(SpanSplitColumnCount::Count(2)));
    assert_eq!(span.min_space_before, None);
}

/// The six list-marker overrides: each path round-trips through
/// apply and undo (back to the exact unset slot), and invalidates
/// reflow.
#[test]
fn paragraph_list_marker_paths_round_trip() {
    type Read = fn(&paged_model::Paragraph) -> String;
    let cases: [(PropertyPath, Value, Read, &str); 8] = [
        (
            PropertyPath::ParagraphBulletsTextAfter,
            Value::Text("^t".into()),
            |p| format!("{:?}", p.bullets_text_after),
            "Some(\"^t\")",
        ),
        (
            PropertyPath::ParagraphBulletsTextAfter,
            Value::Text(" ".into()),
            |p| format!("{:?}", p.bullets_text_after),
            "Some(\" \")",
        ),
        (
            PropertyPath::ParagraphNumberingExpression,
            Value::Text("(^#)^t".into()),
            |p| format!("{:?}", p.numbering_expression),
            "Some(\"(^#)^t\")",
        ),
        (
            PropertyPath::ParagraphNumberingStartAt,
            Value::Length(Some(5.0)),
            |p| format!("{:?}", p.numbering_start_at),
            "Some(5)",
        ),
        (
            PropertyPath::ParagraphNumberingContinue,
            Value::Bool(false),
            |p| format!("{:?}", p.numbering_continue),
            "Some(false)",
        ),
        (
            PropertyPath::ParagraphNumberingContinue,
            Value::Bool(true),
            |p| format!("{:?}", p.numbering_continue),
            "Some(true)",
        ),
        (
            PropertyPath::ParagraphBulletsCharacterStyle,
            Value::Text("CharacterStyle/Bullet".into()),
            |p| format!("{:?}", p.bullets_character_style),
            "Some(\"CharacterStyle/Bullet\")",
        ),
        (
            PropertyPath::ParagraphNumberingCharacterStyle,
            Value::Text("CharacterStyle/Digits".into()),
            |p| format!("{:?}", p.bullets_and_numbering_digits_character_style),
            "Some(\"CharacterStyle/Digits\")",
        ),
    ];
    for (path, value, read, want) in cases {
        let mut project = Project::new(document_with_one_story("Story/u1"));
        register_host_frame(&mut project, "Story/u1", "TextFrame/f1");
        let applied = project
            .apply(story_range_op(path, value.clone()))
            .unwrap_or_else(|e| panic!("{path:?} {value:?}: {e:?}"));
        let para = &project.document().stories[0].story.paragraphs[0];
        assert_eq!(read(para), want, "{path:?}");
        assert_eq!(applied.invalidation.text_reflow.len(), 1, "{path:?}");

        // Undo restores the UNSET slot, not a default value — for
        // NumberingContinue an unset slot and `true` count differently.
        crate::apply(project.document_mut(), &applied.inverse).expect("undo");
        let para = &project.document().stories[0].story.paragraphs[0];
        assert_eq!(read(para), "None", "{path:?} undo");
    }
}

/// The clear forms: an empty string clears the text / style paths
/// and NumberingContinue, `Length(None)` clears the start, and undo
/// of a clear restores the value it cleared.
#[test]
fn paragraph_list_marker_paths_clear_and_undo_the_clear() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    {
        let p = &mut project.document_mut().stories[0].story.paragraphs[0];
        p.bullets_text_after = Some("^t".into());
        p.numbering_expression = Some("^#.".into());
        p.numbering_start_at = Some(3);
        p.numbering_continue = Some(false);
        p.bullets_character_style = Some("CharacterStyle/B".into());
        p.bullets_and_numbering_digits_character_style = Some("CharacterStyle/D".into());
    }
    let snapshot = |p: &paged_model::Paragraph| {
        format!(
            "{:?} {:?} {:?} {:?} {:?} {:?}",
            p.bullets_text_after,
            p.numbering_expression,
            p.numbering_start_at,
            p.numbering_continue,
            p.bullets_character_style,
            p.bullets_and_numbering_digits_character_style
        )
    };
    let before = snapshot(&project.document().stories[0].story.paragraphs[0]);
    let clears = [
        (
            PropertyPath::ParagraphBulletsTextAfter,
            Value::Text(String::new()),
        ),
        (
            PropertyPath::ParagraphNumberingExpression,
            Value::Text(String::new()),
        ),
        (PropertyPath::ParagraphNumberingStartAt, Value::Length(None)),
        (
            PropertyPath::ParagraphNumberingContinue,
            Value::Text(String::new()),
        ),
        (
            PropertyPath::ParagraphBulletsCharacterStyle,
            Value::Text(String::new()),
        ),
        (
            PropertyPath::ParagraphNumberingCharacterStyle,
            Value::Text(String::new()),
        ),
    ];
    let mut inverses = Vec::new();
    for (path, value) in clears {
        let applied = project
            .apply(story_range_op(path, value))
            .unwrap_or_else(|e| panic!("{path:?}: {e:?}"));
        inverses.push(applied.inverse);
    }
    {
        let p = &project.document().stories[0].story.paragraphs[0];
        assert_eq!(p.bullets_text_after, None);
        assert_eq!(p.numbering_expression, None);
        assert_eq!(p.numbering_start_at, None);
        assert_eq!(p.numbering_continue, None);
        assert_eq!(p.bullets_character_style, None);
        assert_eq!(p.bullets_and_numbering_digits_character_style, None);
    }
    for inverse in inverses.iter().rev() {
        crate::apply(project.document_mut(), inverse).expect("undo");
    }
    assert_eq!(
        snapshot(&project.document().stories[0].story.paragraphs[0]),
        before
    );
}

/// A start that is not a whole number >= 1 is refused, never
/// clamped; NumberingContinue takes only a bool or the "" clear.
#[test]
fn paragraph_list_marker_paths_refuse_bad_values() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    {
        let p = &mut project.document_mut().stories[0].story.paragraphs[0];
        p.numbering_start_at = Some(4);
        p.numbering_continue = Some(true);
    }
    let refused = [
        (
            PropertyPath::ParagraphNumberingStartAt,
            Value::Length(Some(0.0)),
        ),
        (
            PropertyPath::ParagraphNumberingStartAt,
            Value::Length(Some(-2.0)),
        ),
        (
            PropertyPath::ParagraphNumberingStartAt,
            Value::Length(Some(1.5)),
        ),
        (
            PropertyPath::ParagraphNumberingStartAt,
            Value::Length(Some(f32::NAN)),
        ),
        (
            PropertyPath::ParagraphNumberingStartAt,
            Value::Text("3".into()),
        ),
        (
            PropertyPath::ParagraphNumberingContinue,
            Value::Text("false".into()),
        ),
        (
            PropertyPath::ParagraphNumberingContinue,
            Value::Length(Some(0.0)),
        ),
        (
            PropertyPath::ParagraphBulletsTextAfter,
            Value::Length(Some(1.0)),
        ),
        (
            PropertyPath::ParagraphNumberingCharacterStyle,
            Value::Bool(true),
        ),
    ];
    for (path, bad) in refused {
        let err = project
            .apply(story_range_op(path, bad.clone()))
            .expect_err("refused");
        assert!(
            matches!(err, OperationError::TypeMismatch { .. }),
            "{path:?} {bad:?}: got {err:?}"
        );
    }
    let p = &project.document().stories[0].story.paragraphs[0];
    assert_eq!(p.numbering_start_at, Some(4));
    assert_eq!(p.numbering_continue, Some(true));
    assert_eq!(p.bullets_text_after, None);
}

/// `paragraphRuleAbove` whole-struct: sets the rule, undo restores
/// the prior all-`None` default. Proves the new `Value::ParagraphRule`
/// variant round-trips the rule bytewise.
#[test]
fn paragraph_rule_above_whole_struct_round_trips() {
    use crate::operation::ParagraphRuleSpec;
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let spec = ParagraphRuleSpec {
        on: Some(true),
        color: Some("Color/Black".to_string()),
        tint: None,
        weight: Some(1.5),
        offset: Some(3.0),
        left_indent: None,
        right_indent: None,
        width: Some("ColumnWidth".to_string()),
    };
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::ParagraphRuleAbove,
        value: Value::ParagraphRule(Some(spec.clone())),
    };
    let applied = project.apply(op).expect("apply");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].rule_above.on, Some(true));
    assert_eq!(story.paragraphs[0].rule_above.weight, Some(1.5));
    assert_eq!(
        story.paragraphs[0].rule_above.color.as_deref(),
        Some("Color/Black")
    );
    // The inverse carries the prior rule (all-None default).
    assert!(matches!(
        &applied.inverse,
        Operation::SetProperty {
            value: Value::ParagraphRule(Some(_)),
            ..
        }
    ));

    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].rule_above.on, None);
    assert_eq!(story.paragraphs[0].rule_above.weight, None);
    assert_eq!(story.paragraphs[0].rule_above.color, None);
}

/// `paragraphTabStops` whole-list replacement: replaces the
/// paragraph's `<TabList>`; undo restores the prior (empty) list.
#[test]
fn paragraph_tab_stops_list_replace_round_trips() {
    use crate::operation::TabStopSpec;
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let stops = vec![
        TabStopSpec {
            position: 36.0,
            alignment: Some("LeftAlign".to_string()),
            alignment_character: None,
            leader: None,
        },
        TabStopSpec {
            position: 144.0,
            alignment: Some("RightAlign".to_string()),
            alignment_character: None,
            leader: Some(".".to_string()),
        },
    ];
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::ParagraphTabStops,
        value: Value::TabStops(stops.clone()),
    };
    let applied = project.apply(op).expect("apply");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].tab_list.len(), 2);
    assert_eq!(story.paragraphs[0].tab_list[0].position, 36.0);
    assert_eq!(
        story.paragraphs[0].tab_list[1].alignment.as_deref(),
        Some("RightAlign")
    );
    assert_eq!(story.paragraphs[0].tab_list[1].leader.as_deref(), Some("."));

    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert!(story.paragraphs[0].tab_list.is_empty());
}

/// `paragraphListType` + `paragraphBulletCharacter` +
/// `paragraphNumberingFormat`: list-authoring text paths. The
/// bullet character round-trips through the glyph<->codepoint
/// encoding; undo clears each override.
#[test]
fn paragraph_list_authoring_round_trips() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let list = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::ParagraphListType,
        value: Value::Text("BulletList".to_string()),
    };
    let applied_list = project.apply(list).expect("apply list");
    let bullet = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::ParagraphBulletCharacter,
        value: Value::Text("\u{2022}".to_string()), // •
    };
    let applied_bullet = project.apply(bullet).expect("apply bullet");
    let numfmt = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::ParagraphNumberingFormat,
        value: Value::Text("^#.^t".to_string()),
    };
    let applied_num = project.apply(numfmt).expect("apply numfmt");

    let story = &project.document().stories[0].story;
    assert_eq!(
        story.paragraphs[0].bullets_list_type.as_deref(),
        Some("BulletList")
    );
    assert_eq!(story.paragraphs[0].bullet_character, Some(0x2022));
    assert_eq!(
        story.paragraphs[0].numbering_format.as_deref(),
        Some("^#.^t")
    );

    crate::apply(project.document_mut(), &applied_num.inverse).expect("undo num");
    crate::apply(project.document_mut(), &applied_bullet.inverse).expect("undo bullet");
    crate::apply(project.document_mut(), &applied_list.inverse).expect("undo list");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].bullets_list_type, None);
    assert_eq!(story.paragraphs[0].bullet_character, None);
    assert_eq!(story.paragraphs[0].numbering_format, None);
}

/// Paragraph-boundary rounding: a range [5, 12) cuts inside
/// paragraph 0 ("Hello world" 0..11) and covers paragraph 1
/// ("!" 11..12). `paragraphLeftIndent` rounds to whole paragraphs
/// and writes BOTH; the inverse is a two-op Batch.
#[test]
fn paragraph_left_indent_rounds_to_whole_paragraphs() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    let op = Operation::SetProperty {
        node: NodeId::StoryRange {
            story_id: "Story/u1".to_string(),
            start: 5,
            end: 12,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::ParagraphLeftIndent,
        value: Value::Length(Some(24.0)),
    };
    let applied = project.apply(op).expect("apply");
    let story = &project.document().stories[0].story;
    // Both paragraphs got the indent despite the range starting
    // mid-paragraph-0.
    assert_eq!(story.paragraphs[0].left_indent, Some(24.0));
    assert_eq!(story.paragraphs[1].left_indent, Some(24.0));
    // Inverse is a Batch of two per-paragraph restorations.
    assert!(matches!(&applied.inverse, Operation::Batch { ops } if ops.len() == 2));

    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let story = &project.document().stories[0].story;
    assert_eq!(story.paragraphs[0].left_indent, None);
    assert_eq!(story.paragraphs[1].left_indent, None);
}
