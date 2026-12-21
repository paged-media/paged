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

//! Unit tests — the wire-expansion operations (W0.5).

// =======================================================================
// W0.5 — wire-expansion operations
// =======================================================================

use super::*;
use crate::operation::{FieldKind, GuideOrientationSpec, StyleScope};
use paged_model::ConditionSetDef;
use paged_model::{Bounds, CharacterRun, ConditionDef, Paragraph, Spread, Story};
use paged_scene::ParsedStory;
use std::collections::BTreeMap;

fn base_doc() -> Document {
    Document {
        designmap: DesignMap::default(),
        palette: Graphic::default(),
        spreads: Vec::new(),
        stories: Vec::new(),
        master_spreads: HashMap::new(),
        frame_for_story: HashMap::new(),
        text_frame_index: HashMap::new(),
        styles: StyleSheet::default(),
        anchors: Vec::new(),
        symbols: Vec::new(),
        comment_threads: Vec::new(),
        people: Vec::new(),
        theme: None,
    }
}

fn text_frame(self_id: &str, story: Option<&str>) -> ParsedTextFrame {
    let mut f = empty_text_frame(
        self_id,
        Bounds {
            top: 0.0,
            left: 0.0,
            bottom: 100.0,
            right: 200.0,
        },
    );
    f.parent_story = story.map(str::to_string);
    f
}

fn page(self_id: &str) -> paged_model::Page {
    paged_model::Page {
        self_id: Some(self_id.to_string()),
        bounds: Bounds {
            top: 0.0,
            left: 0.0,
            bottom: 792.0,
            right: 612.0,
        },
        applied_master: None,
        item_transform: None,
        master_page_transform: None,
        override_list: Vec::new(),
        name: None,
        show_master_items: None,
        canvas_origin: None,
    }
}

/// Doc with two text frames (one carrying a story, one empty)
/// on a single spread.
fn doc_two_frames() -> Document {
    let mut spread = Spread {
        self_id: Some("Spread/u_main".to_string()),
        ..Default::default()
    };
    spread
        .text_frames
        .push(text_frame("TextFrame/from", Some("Story/u1")));
    spread.text_frames.push(text_frame("TextFrame/to", None));
    let story = Story {
        paragraphs: vec![{
            let mut p = Paragraph::default();
            p.runs.push(CharacterRun {
                text: "Hello world".to_string(),
                point_size: Some(10.0),
                ..CharacterRun::default()
            });
            p
        }],
        ..Story::default()
    };
    let mut doc = base_doc();
    doc.spreads.push(paged_scene::ParsedSpread {
        src: "Spreads/Spread_u_main.xml".to_string(),
        spread,
    });
    doc.stories.push(ParsedStory {
        src: "Stories/Story_u1.xml".to_string(),
        self_id: "Story/u1".to_string(),
        story,
    });
    doc
}

// ---- LinkFrames / UnlinkFrames ----------------------------------

#[test]
fn link_then_unlink_round_trips() {
    let mut p = Project::new(doc_two_frames());
    let applied = p
        .apply(Operation::LinkFrames {
            from: "TextFrame/from".to_string(),
            to: "TextFrame/to".to_string(),
        })
        .expect("link must succeed");
    assert_eq!(
        p.document().spreads[0].spread.text_frames[0]
            .next_text_frame
            .as_deref(),
        Some("TextFrame/to")
    );
    // Inverse clears the link AND puts the target back on its
    // own story. `restore_target` carries the second half:
    // linking moves the target onto the source's `ParentStory`
    // (without that, the composer never reaches it and the op
    // renders nothing), so undo has to move it back or the
    // frame keeps rendering content it is no longer threaded
    // to. Both frames here start with `parent_story: None`, so
    // the captured value is `None` — what matters is that the
    // inverse NAMES the target at all.
    assert_eq!(
        applied.inverse,
        Operation::UnlinkFrames {
            frame: "TextFrame/from".to_string(),
            prev_next: None,
            restore_target: Some(("TextFrame/to".to_string(), None, None)),
        }
    );
    p.undo().expect("undo");
    assert!(p.document().spreads[0].spread.text_frames[0]
        .next_text_frame
        .is_none());
    p.redo().expect("redo");
    assert_eq!(
        p.document().spreads[0].spread.text_frames[0]
            .next_text_frame
            .as_deref(),
        Some("TextFrame/to")
    );
}

/// A user unlink of a thread that carries text must undo. Its
/// inverse used to be a `LinkFrames`, which refuses a target that
/// shares a story with content — and after an unlink the target
/// still shares the threaded story, so the undo always failed.
#[test]
fn unlink_of_a_threaded_story_undoes_and_redoes() {
    let mut p = Project::new(doc_two_frames());
    p.apply(Operation::LinkFrames {
        from: "TextFrame/from".to_string(),
        to: "TextFrame/to".to_string(),
    })
    .expect("link");
    p.apply(Operation::UnlinkFrames {
        frame: "TextFrame/from".to_string(),
        prev_next: None,
        restore_target: None,
    })
    .expect("unlink");
    let next = |p: &Project| {
        p.document().spreads[0].spread.text_frames[0]
            .next_text_frame
            .clone()
    };
    assert_eq!(next(&p), None);
    p.undo().expect("undo the unlink");
    assert_eq!(next(&p).as_deref(), Some("TextFrame/to"));
    p.redo().expect("redo the unlink");
    assert_eq!(next(&p), None);
    p.undo().expect("undo again");
    p.undo().expect("undo the link");
    assert_eq!(next(&p), None);
}

#[test]
fn link_to_nonempty_frame_is_rejected() {
    let mut doc = doc_two_frames();
    // Give the `to` frame its own non-empty story.
    doc.spreads[0].spread.text_frames[1].parent_story = Some("Story/u2".to_string());
    doc.stories.push(ParsedStory {
        src: "Stories/Story_u2.xml".to_string(),
        self_id: "Story/u2".to_string(),
        story: Story {
            paragraphs: vec![{
                let mut p = Paragraph::default();
                p.runs.push(CharacterRun {
                    text: "occupied".to_string(),
                    ..CharacterRun::default()
                });
                p
            }],
            ..Story::default()
        },
    });
    let mut p = Project::new(doc);
    let err = p
        .apply(Operation::LinkFrames {
            from: "TextFrame/from".to_string(),
            to: "TextFrame/to".to_string(),
        })
        .unwrap_err();
    assert!(matches!(err, OperationError::InvalidValue { .. }));
}

/// After a user unlink the frames past the break stay on the
/// story, unreached and showing nothing. Threading back into one
/// is the way back: it used to be refused as a frame that "owns
/// story content", so a broken thread could only be mended by undo.
#[test]
fn relink_after_unlink_threads_back() {
    let mut p = Project::new(doc_two_frames());
    let link = || Operation::LinkFrames {
        from: "TextFrame/from".to_string(),
        to: "TextFrame/to".to_string(),
    };
    p.apply(link()).expect("link");
    p.apply(Operation::UnlinkFrames {
        frame: "TextFrame/from".to_string(),
        prev_next: None,
        restore_target: None,
    })
    .expect("unlink");
    let frames = |p: &Project| p.document().spreads[0].spread.text_frames.clone();
    assert_eq!(frames(&p)[1].parent_story.as_deref(), Some("Story/u1"));
    p.apply(link())
        .expect("thread back into the unthreaded frame");
    assert_eq!(
        frames(&p)[0].next_text_frame.as_deref(),
        Some("TextFrame/to")
    );
    assert_eq!(frames(&p)[1].parent_story.as_deref(), Some("Story/u1"));
    assert_eq!(p.document().stories.len(), 1, "the story stays");
    p.undo().expect("undo the relink");
    assert!(frames(&p)[0].next_text_frame.is_none());
    assert_eq!(frames(&p)[1].parent_story.as_deref(), Some("Story/u1"));
    p.redo().expect("redo the relink");
    assert_eq!(
        frames(&p)[0].next_text_frame.as_deref(),
        Some("TextFrame/to")
    );
}

/// The frame the story starts in holds its text: threading the
/// unthreaded frame into it is still refused.
#[test]
fn link_into_the_story_head_is_rejected() {
    let mut p = Project::new(doc_two_frames());
    p.apply(Operation::LinkFrames {
        from: "TextFrame/from".to_string(),
        to: "TextFrame/to".to_string(),
    })
    .expect("link");
    p.apply(Operation::UnlinkFrames {
        frame: "TextFrame/from".to_string(),
        prev_next: None,
        restore_target: None,
    })
    .expect("unlink");
    let err = p
        .apply(Operation::LinkFrames {
            from: "TextFrame/to".to_string(),
            to: "TextFrame/from".to_string(),
        })
        .unwrap_err();
    assert!(matches!(err, OperationError::InvalidValue { .. }));
}

/// A frame of the same story that the chain still reaches is not
/// free: linking past it is refused.
#[test]
fn link_into_a_threaded_frame_of_the_same_story_is_rejected() {
    let mut doc = doc_two_frames();
    {
        let frames = &mut doc.spreads[0].spread.text_frames;
        frames[0].next_text_frame = Some("TextFrame/to".to_string());
        frames[1].parent_story = Some("Story/u1".to_string());
        frames[1].next_text_frame = Some("TextFrame/third".to_string());
        frames.push(text_frame("TextFrame/third", Some("Story/u1")));
    }
    let mut p = Project::new(doc);
    let err = p
        .apply(Operation::LinkFrames {
            from: "TextFrame/from".to_string(),
            to: "TextFrame/third".to_string(),
        })
        .unwrap_err();
    assert!(matches!(err, OperationError::InvalidValue { .. }));
}

#[test]
fn link_creating_a_cycle_is_rejected() {
    let mut doc = doc_two_frames();
    // Pre-thread: from → to already. Linking to → from closes a
    // cycle.
    doc.spreads[0].spread.text_frames[0].next_text_frame = Some("TextFrame/to".to_string());
    let mut p = Project::new(doc);
    let err = p
        .apply(Operation::LinkFrames {
            from: "TextFrame/to".to_string(),
            to: "TextFrame/from".to_string(),
        })
        .unwrap_err();
    assert!(matches!(err, OperationError::InvalidValue { .. }));
}

// ---- ApplyStyle --------------------------------------------------

#[test]
fn apply_paragraph_style_round_trips() {
    let mut p = Project::new(document_with_one_story("Story/u1"));
    let applied = p
        .apply(Operation::ApplyStyle {
            paragraph: None,
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            style: "ParagraphStyle/Heading".to_string(),
            scope: StyleScope::Paragraph,
            cell: None,
        })
        .expect("apply style");
    assert_eq!(
        p.document().stories[0].story.paragraphs[0]
            .paragraph_style
            .as_deref(),
        Some("ParagraphStyle/Heading")
    );
    crate::apply(p.document_mut(), &applied.inverse).expect("undo");
    assert!(p.document().stories[0].story.paragraphs[0]
        .paragraph_style
        .is_none());
}

#[test]
fn apply_character_style_splits_runs_and_round_trips() {
    let mut p = Project::new(document_with_one_story("Story/u1"));
    // [0,6) covers "Hello " exactly (run boundary).
    let applied = p
        .apply(Operation::ApplyStyle {
            paragraph: None,
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 6,
            style: "CharacterStyle/Emph".to_string(),
            scope: StyleScope::Character,
            cell: None,
        })
        .expect("apply char style");
    assert_eq!(
        p.document().stories[0].story.paragraphs[0].runs[0]
            .character_style
            .as_deref(),
        Some("CharacterStyle/Emph")
    );
    crate::apply(p.document_mut(), &applied.inverse).expect("undo");
    assert!(p.document().stories[0].story.paragraphs[0].runs[0]
        .character_style
        .is_none());
}

// ---- InsertField -------------------------------------------------

#[test]
fn insert_page_number_field_round_trips() {
    let mut p = Project::new(document_with_one_story("Story/u1"));
    let applied = p
        .apply(Operation::InsertField {
            story_id: "Story/u1".to_string(),
            offset: 0,
            field: FieldKind::PageNumber,
            content_offset: None,
        })
        .expect("insert field");
    // The U+E018 marker now leads the first run.
    assert!(p.document().stories[0].story.paragraphs[0].runs[0]
        .text
        .starts_with('\u{E018}'));
    assert_eq!(
        applied.inverse,
        Operation::DeleteField {
            story_id: "Story/u1".to_string(),
            offset: 0,
            field: FieldKind::PageNumber,
        }
    );
    crate::apply(p.document_mut(), &applied.inverse).expect("undo");
    assert!(!p.document().stories[0].story.paragraphs[0].runs[0]
        .text
        .contains('\u{E018}'));
}

// ---- Guide CRUD --------------------------------------------------

fn doc_with_spread() -> Document {
    let mut spread = Spread {
        self_id: Some("Spread/u_main".to_string()),
        ..Default::default()
    };
    spread.pages.push(page("Page/u1"));
    let mut doc = base_doc();
    doc.spreads.push(paged_scene::ParsedSpread {
        src: "Spreads/Spread_u_main.xml".to_string(),
        spread,
    });
    doc
}

#[test]
fn guide_insert_move_delete_round_trip() {
    let mut p = Project::new(doc_with_spread());
    let applied = p
        .apply(Operation::InsertGuide {
            spread_id: "Spread/u_main".to_string(),
            orientation: GuideOrientationSpec::Vertical,
            position: 100.0,
            page_index: 0,
            guide_id: None,
            locked: false,
            spread: false,
        })
        .expect("insert guide");
    assert_eq!(p.document().spreads[0].spread.guides.len(), 1);
    let gid = match &applied.op {
        Operation::InsertGuide { guide_id, .. } => guide_id.clone().unwrap(),
        _ => unreachable!(),
    };
    // Move it.
    let moved = p
        .apply(Operation::MoveGuide {
            guide_id: gid.clone(),
            position: 150.0,
        })
        .expect("move guide");
    assert_eq!(p.document().spreads[0].spread.guides[0].location, 150.0);
    assert_eq!(
        moved.inverse,
        Operation::MoveGuide {
            guide_id: gid.clone(),
            position: 100.0,
        }
    );
    // Delete it; undo restores geometry.
    p.apply(Operation::DeleteGuide {
        guide_id: gid.clone(),
    })
    .expect("delete guide");
    assert_eq!(p.document().spreads[0].spread.guides.len(), 0);
    p.undo().expect("undo delete");
    assert_eq!(p.document().spreads[0].spread.guides.len(), 1);
    assert_eq!(p.document().spreads[0].spread.guides[0].location, 150.0);
}

#[test]
fn delete_missing_guide_is_rejected() {
    let mut p = Project::new(doc_with_spread());
    let err = p
        .apply(Operation::DeleteGuide {
            guide_id: "Guide/Spread/u_main/0".to_string(),
        })
        .unwrap_err();
    assert!(matches!(
        err,
        OperationError::CollectionEntryNotFound { .. }
    ));
}

// ---- Conditions --------------------------------------------------

fn doc_with_conditions() -> Document {
    let mut doc = base_doc();
    let mut conditions: BTreeMap<String, ConditionDef> = BTreeMap::new();
    conditions.insert(
        "Condition/A".to_string(),
        ConditionDef {
            self_id: "Condition/A".to_string(),
            name: Some("A".to_string()),
            visible: Some(true),
            indicator_method: None,
        },
    );
    for id in ["B", "C"] {
        conditions.insert(
            format!("Condition/{id}"),
            ConditionDef {
                self_id: format!("Condition/{id}"),
                name: Some(id.to_string()),
                visible: Some(true),
                indicator_method: None,
            },
        );
    }
    // As InDesign records a set made while A was shown and B
    // hidden, before C existed: A visible, B hidden, C unlisted.
    let mut sets: BTreeMap<String, ConditionSetDef> = BTreeMap::new();
    sets.insert(
        "ConditionSet/Print".to_string(),
        ConditionSetDef {
            self_id: "ConditionSet/Print".to_string(),
            name: Some("Print".to_string()),
            conditions: vec!["Condition/A".to_string(), "Condition/B".to_string()],
            hidden: vec!["Condition/B".to_string()],
        },
    );
    doc.styles.conditions = conditions;
    doc.styles.condition_sets = sets;
    doc
}

#[test]
fn set_condition_visible_round_trips() {
    let mut p = Project::new(doc_with_conditions());
    let applied = p
        .apply(Operation::SetConditionVisible {
            condition: "Condition/A".to_string(),
            visible: false,
        })
        .expect("set visible");
    assert_eq!(
        p.document().styles.conditions["Condition/A"].visible,
        Some(false)
    );
    assert_eq!(
        applied.inverse,
        Operation::SetConditionVisible {
            condition: "Condition/A".to_string(),
            visible: true,
        }
    );
    p.undo().expect("undo");
    assert_eq!(
        p.document().styles.conditions["Condition/A"].visible,
        Some(true)
    );
}

/// InDesign 20.0.1 (`tooling/oracle/indesign/condition-sets-probe.json`):
/// applying a set gives each listed condition its recorded
/// visibility (A shown, B hidden although it is listed) and leaves
/// an unlisted condition (C) as it was.
#[test]
fn activate_condition_set_applies_recorded_visibility_and_round_trips() {
    let mut p = Project::new(doc_with_conditions());
    p.apply(Operation::SetConditionVisible {
        condition: "Condition/A".to_string(),
        visible: false,
    })
    .expect("hide A");
    p.apply(Operation::ActivateConditionSet {
        set: "ConditionSet/Print".to_string(),
    })
    .expect("activate set");
    let vis = |p: &Project, id: &str| p.document().styles.conditions[id].visible;
    assert_eq!(vis(&p, "Condition/A"), Some(true));
    assert_eq!(vis(&p, "Condition/B"), Some(false));
    assert_eq!(vis(&p, "Condition/C"), Some(true));
    p.undo().expect("undo");
    assert_eq!(vis(&p, "Condition/A"), Some(false));
    assert_eq!(vis(&p, "Condition/B"), Some(true));
    assert_eq!(vis(&p, "Condition/C"), Some(true));
}

// ---- MovePage -----------------------------------------------------

/// Three single-page spreads `S1`/`P1` … `S3`/`P3`, stacked down the
/// pasteboard (100 pt pages, 72 pt apart) when `stacked`, all at
/// the origin otherwise.
fn three_spreads(stacked: bool) -> Document {
    let mut doc = base_doc();
    for k in 1..=3 {
        let mut pg = page(&format!("P{k}"));
        pg.bounds = paged_model::Bounds {
            top: 0.0,
            left: 0.0,
            bottom: 100.0,
            right: 100.0,
        };
        let ty = if stacked { (k - 1) as f32 * 172.0 } else { 0.0 };
        let spread = Spread {
            self_id: Some(format!("S{k}")),
            item_transform: Some([1.0, 0.0, 0.0, 1.0, 0.0, ty]),
            pages: vec![pg],
            ..Default::default()
        };
        doc.spreads.push(paged_scene::ParsedSpread {
            src: format!("Spreads/Spread_S{k}.xml"),
            spread,
        });
    }
    doc
}

fn order(p: &Project) -> Vec<String> {
    p.document()
        .spreads
        .iter()
        .map(|s| s.spread.self_id.clone().unwrap())
        .collect()
}

fn tys(p: &Project) -> Vec<f32> {
    p.document()
        .spreads
        .iter()
        .map(|s| s.spread.item_transform.unwrap()[5])
        .collect()
}

#[test]
fn move_page_reorders_restacks_and_undoes_exactly() {
    let mut p = Project::new(three_spreads(true));
    p.apply(Operation::MovePage {
        page_id: "P3".to_string(),
        after_page_id: None,
    })
    .expect("move to front");
    assert_eq!(order(&p), ["S3", "S1", "S2"]);
    // Restacked in the new order: same slots as before.
    assert_eq!(tys(&p), [0.0, 172.0, 344.0]);
    p.apply(Operation::MovePage {
        page_id: "P3".to_string(),
        after_page_id: Some("P2".to_string()),
    })
    .expect("move after P2");
    assert_eq!(order(&p), ["S1", "S2", "S3"]);
    p.undo().expect("undo");
    assert_eq!(order(&p), ["S3", "S1", "S2"]);
    p.undo().expect("undo");
    assert_eq!(order(&p), ["S1", "S2", "S3"]);
    assert_eq!(tys(&p), [0.0, 172.0, 344.0]);
    p.redo().expect("redo");
    assert_eq!(order(&p), ["S3", "S1", "S2"]);
}

#[test]
fn move_page_keeps_shared_positions_and_refuses_bad_targets() {
    let mut p = Project::new(three_spreads(false));
    p.apply(Operation::MovePage {
        page_id: "P1".to_string(),
        after_page_id: Some("P3".to_string()),
    })
    .expect("move to end");
    assert_eq!(order(&p), ["S2", "S3", "S1"]);
    assert_eq!(tys(&p), [0.0, 0.0, 0.0]);
    assert!(p
        .apply(Operation::MovePage {
            page_id: "P2".to_string(),
            after_page_id: Some("P9".to_string()),
        })
        .is_err());
    assert!(p
        .apply(Operation::MovePage {
            page_id: "P2".to_string(),
            after_page_id: Some("P2".to_string()),
        })
        .is_err());
    // A refused move leaves the order alone.
    assert_eq!(order(&p), ["S2", "S3", "S1"]);
}

// ---- ApplyMasterToPage ------------------------------------------

#[test]
fn apply_master_to_page_round_trips() {
    let mut p = Project::new(doc_with_spread());
    let applied = p
        .apply(Operation::ApplyMasterToPage {
            page: "Page/u1".to_string(),
            master: Some("MasterSpread/uA".to_string()),
        })
        .expect("apply master");
    assert_eq!(
        p.document().spreads[0].spread.pages[0]
            .applied_master
            .as_deref(),
        Some("MasterSpread/uA")
    );
    assert_eq!(
        applied.inverse,
        Operation::ApplyMasterToPage {
            page: "Page/u1".to_string(),
            master: None,
        }
    );
    p.undo().expect("undo");
    assert!(p.document().spreads[0].spread.pages[0]
        .applied_master
        .is_none());
}

// ---- DuplicatePage ----------------------------------------------

#[test]
fn duplicate_page_clones_with_fresh_ids_and_round_trips() {
    let mut doc = doc_with_spread();
    // Put a rectangle on the source spread so the clone copies it.
    doc.spreads[0]
        .spread
        .rectangles
        .push(crate::apply::new_rectangle(
            "Rectangle/r1".to_string(),
            Bounds {
                top: 1.0,
                left: 1.0,
                bottom: 50.0,
                right: 50.0,
            },
            Some("Color/Red".to_string()),
        ));
    let mut p = Project::new(doc);
    let applied = p
        .apply(Operation::DuplicatePage {
            page: "Page/u1".to_string(),
            clone_spread_json: None,
        })
        .expect("duplicate page");
    assert_eq!(p.document().spreads.len(), 2);
    // The clone's page id differs from the source.
    let clone_page = p.document().spreads[1].spread.pages[0].self_id.clone();
    assert_ne!(clone_page.as_deref(), Some("Page/u1"));
    // The clone carries a copied rectangle with a fresh id.
    assert_eq!(p.document().spreads[1].spread.rectangles.len(), 1);
    assert_ne!(
        p.document().spreads[1].spread.rectangles[0]
            .self_id
            .as_deref(),
        Some("Rectangle/r1")
    );
    // Inverse removes the cloned page (and any stories it owns).
    assert!(matches!(applied.inverse, Operation::RemovePageClone { .. }));
    p.undo().expect("undo");
    assert_eq!(p.document().spreads.len(), 1);
    p.redo().expect("redo");
    assert_eq!(p.document().spreads.len(), 2);
}

// ---- Sections ----------------------------------------------------

#[test]
fn insert_edit_delete_section_round_trip() {
    let mut p = Project::new(doc_with_spread());
    let applied = p
        .apply(Operation::InsertSection {
            at_page: "Page/u1".to_string(),
            prefix: Some("A-".to_string()),
            numbering_style: Some("UpperRoman".to_string()),
            start_at: Some(1),
            self_id: None,
        })
        .expect("insert section");
    assert_eq!(p.document().designmap.sections.len(), 1);
    let sid = match &applied.op {
        Operation::InsertSection { self_id, .. } => self_id.clone().unwrap(),
        _ => unreachable!(),
    };
    assert_eq!(
        p.document().designmap.sections[0].numbering_style,
        paged_model::NumberingStyle::UpperRoman
    );
    // Edit it.
    p.apply(Operation::EditSection {
        section_id: sid.clone(),
        prefix: Some(None),
        numbering_style: Some("Arabic".to_string()),
        start_at: Some(Some(5)),
    })
    .expect("edit section");
    assert_eq!(
        p.document().designmap.sections[0].numbering_style,
        paged_model::NumberingStyle::Arabic
    );
    assert_eq!(p.document().designmap.sections[0].start_at, Some(5));
    // Undo the edit restores UpperRoman + prefix.
    p.undo().expect("undo edit");
    assert_eq!(
        p.document().designmap.sections[0].numbering_style,
        paged_model::NumberingStyle::UpperRoman
    );
    assert_eq!(
        p.document().designmap.sections[0].section_prefix.as_deref(),
        Some("A-")
    );
    // Delete + undo restores it.
    p.apply(Operation::DeleteSection {
        section_id: sid.clone(),
    })
    .expect("delete section");
    assert_eq!(p.document().designmap.sections.len(), 0);
    p.undo().expect("undo delete");
    assert_eq!(p.document().designmap.sections.len(), 1);
}

/// Three body pages on one spread, each carrying a baked
/// `Page@Name` the way every real InDesign export does.
fn doc_with_named_pages() -> Document {
    let mut spread = Spread {
        self_id: Some("Spread/u_main".to_string()),
        ..Default::default()
    };
    for (id, name) in [("Page/u1", "cover"), ("Page/u2", "2"), ("Page/u3", "3")] {
        let mut p = page(id);
        p.name = Some(name.to_string());
        spread.pages.push(p);
    }
    let mut doc = base_doc();
    doc.spreads.push(paged_scene::ParsedSpread {
        src: "Spreads/Spread_u_main.xml".to_string(),
        spread,
    });
    doc
}

fn page_names(p: &Project) -> Vec<Option<String>> {
    p.document().spreads[0]
        .spread
        .pages
        .iter()
        .map(|pg| pg.name.clone())
        .collect()
}

/// A section edit re-derives the baked `Page@Name` labels it
/// invalidated. Without that the whole section vocabulary is
/// invisible on any document InDesign wrote: the renderer
/// substitutes the baked name into every page-number marker
/// (and is right to — see `paged_model::SectionWalk`), so a
/// section whose rules never reach the names never reaches the
/// page either.
#[test]
fn section_ops_rebake_the_pages_baked_names() {
    let mut p = Project::new(doc_with_named_pages());
    let applied = p
        .apply(Operation::InsertSection {
            at_page: "Page/u2".to_string(),
            prefix: Some("A-".to_string()),
            numbering_style: Some("UpperRoman".to_string()),
            start_at: Some(1),
            self_id: None,
        })
        .expect("insert section");
    let sid = match &applied.op {
        Operation::InsertSection { self_id, .. } => self_id.clone().unwrap(),
        _ => unreachable!(),
    };
    // Page 1 is ahead of the section start: its name is none of
    // the section's business and survives verbatim.
    assert_eq!(
        page_names(&p),
        vec![
            Some("cover".to_string()),
            Some("A-I".to_string()),
            Some("A-II".to_string())
        ]
    );

    // Editing the rules re-derives the same pages.
    p.apply(Operation::EditSection {
        section_id: sid.clone(),
        prefix: Some(None),
        numbering_style: Some("Arabic".to_string()),
        start_at: Some(Some(5)),
    })
    .expect("edit section");
    assert_eq!(
        page_names(&p),
        vec![
            Some("cover".to_string()),
            Some("5".to_string()),
            Some("6".to_string())
        ]
    );

    // Deleting it returns those pages to the implicit 1-based
    // numbering the walk falls back to.
    p.apply(Operation::DeleteSection {
        section_id: sid.clone(),
    })
    .expect("delete section");
    assert_eq!(
        page_names(&p),
        vec![
            Some("cover".to_string()),
            Some("2".to_string()),
            Some("3".to_string())
        ]
    );

    // Undo re-runs the derivation against the restored rules,
    // so the labels come back with the section.
    p.undo().expect("undo delete");
    assert_eq!(
        page_names(&p),
        vec![
            Some("cover".to_string()),
            Some("5".to_string()),
            Some("6".to_string())
        ]
    );
}

/// A section anchored to a page that is not in the document
/// (`PageStart` absent, or naming a deleted page) re-bakes from
/// the first page rather than silently doing nothing.
#[test]
fn section_without_a_reachable_page_start_rebakes_everything() {
    let mut doc = doc_with_named_pages();
    doc.designmap.sections.push(paged_model::Section {
        self_id: "Section/orphan".to_string(),
        page_start: None,
        continue_numbering: false,
        start_at: Some(1),
        numbering_style: paged_model::NumberingStyle::LowerRoman,
        section_prefix: None,
        marker: None,
        include_prefix: false,
    });
    let mut p = Project::new(doc);
    p.apply(Operation::DeleteSection {
        section_id: "Section/orphan".to_string(),
    })
    .expect("delete section");
    assert_eq!(
        page_names(&p),
        vec![
            Some("1".to_string()),
            Some("2".to_string()),
            Some("3".to_string())
        ]
    );
}

// ---- Oval NodeSpec ----------------------------------------------

#[test]
fn insert_oval_round_trips() {
    let mut p = Project::new(doc_with_spread());
    let before = format!("{:?}", p.document().spreads[0].spread.ovals);
    let applied = p
        .apply(Operation::InsertNode {
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 0,
            node: NodeSpec::Oval {
                self_id: "Oval/o1".to_string(),
                bounds: [10.0, 20.0, 60.0, 120.0],
                fill_color: Some("Color/Blue".to_string()),
                stroke_color: Some("Color/Black".to_string()),
                stroke_weight: Some(2.0),
                item_transform: None,
            },
            z_slot: None,
        })
        .expect("insert oval");
    assert_eq!(p.document().spreads[0].spread.ovals.len(), 1);
    assert_eq!(
        p.document().spreads[0].spread.ovals[0].self_id.as_deref(),
        Some("Oval/o1")
    );
    assert!(matches!(applied.inverse, Operation::RemoveNode { .. }));
    // Undo removes it byte-identically; redo brings it back.
    p.undo().expect("undo");
    assert_eq!(
        format!("{:?}", p.document().spreads[0].spread.ovals),
        before
    );
    p.redo().expect("redo");
    assert_eq!(p.document().spreads[0].spread.ovals.len(), 1);
}
