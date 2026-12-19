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

//! Engine ADR 1399 — a field with several targets, each with its own fit;
//! a remedy the author approves, put in force on the target that does not
//! fit; a picture's zoom held to the template's bounds; and an export a
//! host withholds.

use std::io::Cursor;

use base64::Engine as _;
use paged_canvas::{
    channel::Mutation,
    element_selection::ElementId,
    template::{FieldValue, TemplateFieldValue},
    CanvasModel, CanvasOptions, PageId,
};
use paged_template::{
    Constraints, FieldDef, FieldTarget, ItemPolicy, OverflowRemedy, OverflowRule, Override,
    Permission, Role, SessionPolicy, TemplateFieldKind, ZoomBounds, TEMPLATE_KEY,
};

/// The geometry sample with a face to set its text in: without one
/// nothing is laid out, and no line count or overset is measured.
fn model() -> CanvasModel {
    let sample = paged_gen::samples::build("geometry").expect("geometry sample");
    let bytes = paged_gen::write_idml(&sample).expect("write idml");
    let inter = std::fs::read(
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf"),
    )
    .expect("font");
    CanvasModel::load(
        "targets",
        &bytes,
        CanvasOptions {
            fonts: vec![inter],
            ..CanvasOptions::default()
        },
    )
    .expect("load")
}

fn page(m: &CanvasModel) -> PageId {
    PageId(m.pages()[0].self_id.clone())
}

fn role(m: &mut CanvasModel, role: Role) {
    m.set_session_policy(SessionPolicy {
        role,
        overrides: vec![],
    });
}

fn apply(m: &mut CanvasModel, mutation: Mutation) {
    m.apply_mutation(&mutation).expect("applies");
}

fn text_frame(
    m: &mut CanvasModel,
    bounds: (f32, f32, f32, f32),
    name: &str,
) -> (ElementId, String) {
    let id = m
        .apply_mutation(&Mutation::InsertTextFrame {
            page_id: page(m),
            bounds,
        })
        .expect("text frame")
        .created_id
        .expect("id");
    apply(
        m,
        Mutation::SetElementProperty {
            element_id: id.clone(),
            path: paged_mutate::PropertyPath::ItemName,
            value: paged_mutate::Value::Text(name.into()),
        },
    );
    let story = m.scene().spreads[0]
        .spread
        .text_frames
        .iter()
        .find(|f| f.self_id.as_deref() == Some(id.raw_id()))
        .and_then(|f| f.parent_story.clone())
        .expect("story");
    (id, story)
}

fn policy(m: &mut CanvasModel, id: &ElementId, def: FieldDef) {
    item_policy(
        m,
        id,
        ItemPolicy {
            field: Some(def),
            ..Default::default()
        },
    );
}

fn item_policy(m: &mut CanvasModel, id: &ElementId, policy: ItemPolicy) {
    apply(
        m,
        Mutation::SetPluginMetadata {
            element_id: id.clone(),
            key: TEMPLATE_KEY.into(),
            value: Some(policy.to_label()),
            caller: None,
        },
    );
}

fn story_text(m: &CanvasModel, story: &str) -> String {
    m.scene()
        .stories
        .iter()
        .find(|s| s.self_id == story)
        .map(|s| s.story.flat_text())
        .unwrap_or_default()
}

const NAME: &str = "Alexandra Winterbauer";

/// A card: a name field on a wide frame (the front) and, as its further
/// target, a narrow one (the back), one line each, with two lines on the
/// back as the author's approved remedy.
fn card() -> (CanvasModel, (ElementId, String), (ElementId, String)) {
    let mut m = model();
    role(&mut m, Role::Author);
    let front = text_frame(&mut m, (100.0, 40.0, 118.0, 460.0), "Name front");
    let back = text_frame(&mut m, (300.0, 40.0, 318.0, 110.0), "Name back");
    policy(
        &mut m,
        &front.0,
        FieldDef {
            name: "name".into(),
            kind: TemplateFieldKind::Text,
            label: Some("Full name".into()),
            help: None,
            group: None,
            required: true,
            constraints: Constraints {
                max_length: Some(40),
                max_lines: Some(1),
                overflow: Some(OverflowRule::AllowAndFlag),
                remedies: vec![OverflowRemedy::Lines { lines: 2 }],
                ..Default::default()
            },
            module: None,
            members: vec![],
            targets: vec![FieldTarget {
                item: "Name back".into(),
                place: Some("Back".into()),
            }],
            place: Some("Front".into()),
        },
    );
    (m, front, back)
}

fn fill(m: &mut CanvasModel, name: &str) {
    let batch = m
        .lower_template_fields(&[TemplateFieldValue {
            name: "name".into(),
            value: FieldValue::Text { text: name.into() },
        }])
        .expect("the value fits the field's constraints");
    apply(m, batch);
}

#[test]
fn one_value_goes_to_every_target_and_each_is_checked_on_its_own() {
    let (mut m, front, back) = card();
    role(&mut m, Role::Filler);
    fill(&mut m, NAME);
    assert_eq!(story_text(&m, &front.1), NAME);
    assert_eq!(story_text(&m, &back.1), NAME, "the back keeps every letter");
    let rows = m.template_fields();
    assert_eq!(rows.len(), 1, "one field, not two");
    let row = &rows[0];
    assert_eq!(row.targets.len(), 2);
    let (f, b) = (&row.targets[0], &row.targets[1]);
    assert_eq!(f.item_id, front.0.raw_id());
    assert_eq!(f.place.as_deref(), Some("Front"));
    assert_eq!(b.item_id, back.0.raw_id());
    assert_eq!(b.place.as_deref(), Some("Back"));
    assert_eq!(b.story_id.as_deref(), Some(back.1.as_str()));
    assert!(b.page_id.is_some() && b.page_name.is_some());
    assert!(f.fits, "the front's one line holds the name: {f:?}");
    assert_eq!(f.lines, Some(1));
    assert!(!b.fits, "the back is too narrow: {b:?}");
    assert_eq!(b.max_lines, Some(1));
    assert!(!row.fits);
    assert_eq!(b.remedy, None);
    // No preflight finding: the further target is no duplicate.
    let findings = paged_template::preflight(m.scene());
    assert!(
        findings
            .iter()
            .all(|f| f.code != "fieldDuplicate" && f.code != "targetMissing"),
        "{findings:?}"
    );
}

#[test]
fn the_filler_puts_an_approved_remedy_in_force_on_the_target_that_does_not_fit() {
    let (mut m, front, back) = card();
    role(&mut m, Role::Filler);
    fill(&mut m, NAME);
    let depth = m.applied_log_len();
    // A remedy the author does not approve is refused, as is one on a frame
    // that is not the field's.
    for refused in [
        Mutation::ApplyFieldRemedy {
            field: "name".into(),
            frame_id: back.0.raw_id().into(),
            remedy: Some(OverflowRemedy::Lines { lines: 3 }),
        },
        Mutation::ApplyFieldRemedy {
            field: "other".into(),
            frame_id: back.0.raw_id().into(),
            remedy: Some(OverflowRemedy::Lines { lines: 2 }),
        },
        Mutation::ApplyFieldRemedy {
            field: "name".into(),
            frame_id: back.0.raw_id().into(),
            remedy: None,
        },
    ] {
        assert!(m.apply_mutation(&refused).is_err(), "{refused:?}");
    }
    apply(
        &mut m,
        Mutation::ApplyFieldRemedy {
            field: "name".into(),
            frame_id: back.0.raw_id().into(),
            remedy: Some(OverflowRemedy::Lines { lines: 2 }),
        },
    );
    assert_eq!(m.applied_log_len(), depth + 1, "one undo step");
    let row = m.template_fields().remove(0);
    let (f, b) = (&row.targets[0], &row.targets[1]);
    assert_eq!(b.remedy, Some(OverflowRemedy::Lines { lines: 2 }));
    assert_eq!(b.max_lines, Some(2));
    assert_eq!(b.lines, Some(2), "{b:?}");
    assert!(b.fits && !b.overset, "{b:?}");
    assert_eq!(f.remedy, None, "the front keeps its single line");
    assert_eq!(f.lines, Some(1));
    assert!(row.fits);
    assert_eq!(story_text(&m, &front.1), NAME);
    assert_eq!(story_text(&m, &back.1), NAME);
    // The filler still may not move or resize the frame itself.
    assert!(m
        .apply_mutation(&Mutation::SetElementProperty {
            element_id: back.0.clone(),
            path: paged_mutate::PropertyPath::TextFrameAutoSizing,
            value: paged_mutate::Value::Text("Off".into()),
        })
        .is_err());
    // Undo takes the remedy away and gives the frame its sizing back.
    m.undo().expect("undo");
    let row = m.template_fields().remove(0);
    assert_eq!(row.targets[1].remedy, None);
    assert!(!row.targets[1].fits);
    let frame = m.scene().text_frame(back.0.raw_id()).expect("back frame");
    assert_eq!(frame.auto_sizing, None);
    // Put in force again and taken away by the op: the same.
    for remedy in [Some(OverflowRemedy::Lines { lines: 2 }), None] {
        apply(
            &mut m,
            Mutation::ApplyFieldRemedy {
                field: "name".into(),
                frame_id: back.0.raw_id().into(),
                remedy,
            },
        );
    }
    let frame = m.scene().text_frame(back.0.raw_id()).expect("back frame");
    assert_eq!(frame.auto_sizing, None);
    assert_eq!(m.template_fields()[0].targets[1].remedy, None);
}

#[test]
fn a_further_target_is_the_fields_for_the_filler_and_the_authors_to_rename() {
    let (mut m, _, back) = card();
    role(&mut m, Role::Filler);
    // Its text is the filler's to write, as the field's own frame's is.
    apply(
        &mut m,
        Mutation::InsertText {
            story_id: back.1.clone(),
            offset: 0,
            text: "Ada".into(),
            cell: None,
        },
    );
    // Moving it is not.
    assert!(m
        .apply_mutation(&Mutation::SetElementProperty {
            element_id: back.0.clone(),
            path: paged_mutate::PropertyPath::FrameBounds,
            value: paged_mutate::Value::Bounds([0.0, 0.0, 10.0, 10.0]),
        })
        .is_err());
    // An editor may move it but not rename it: the name is the field's.
    role(&mut m, Role::Editor);
    assert!(m
        .apply_mutation(&Mutation::SetElementProperty {
            element_id: back.0.clone(),
            path: paged_mutate::PropertyPath::ItemName,
            value: paged_mutate::Value::Text("Other".into()),
        })
        .is_err());
}

fn png(w: u32, h: u32) -> String {
    let img = image::RgbaImage::from_fn(w, h, |x, _| image::Rgba([(x % 255) as u8, 40, 200, 255]));
    let mut out = Cursor::new(Vec::new());
    img.write_to(&mut out, image::ImageFormat::Png)
        .expect("encode png");
    format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(out.into_inner())
    )
}

#[test]
fn a_picture_zooms_only_within_the_templates_bounds() {
    let mut m = model();
    role(&mut m, Role::Author);
    let photo = m
        .apply_mutation(&Mutation::InsertFrame {
            page_id: page(&m),
            bounds: (200.0, 40.0, 300.0, 140.0),
        })
        .expect("frame")
        .created_id
        .expect("id");
    let field = |allow: Vec<Permission>| ItemPolicy {
        field: Some(FieldDef {
            name: "photo".into(),
            kind: TemplateFieldKind::Image,
            label: None,
            help: None,
            group: None,
            required: false,
            constraints: Constraints {
                fit: Some("FillProportionally".into()),
                zoom: Some(ZoomBounds {
                    min: 100.0,
                    max: 200.0,
                }),
                ..Default::default()
            },
            module: None,
            members: vec![],
            targets: vec![],
            place: None,
        }),
        allow,
        ..Default::default()
    };
    item_policy(&mut m, &photo, field(vec![]));
    role(&mut m, Role::Filler);
    let batch = m
        .lower_template_fields(&[TemplateFieldValue {
            name: "photo".into(),
            value: FieldValue::Image { uri: png(200, 100) },
        }])
        .expect("a picture");
    apply(&mut m, batch);
    let row = m.template_fields().remove(0);
    let target = &row.targets[0];
    let zoom = target.zoom.expect("a zoom");
    assert!((zoom - 100.0).abs() < 0.5, "filled: {zoom}");
    assert!(target.ppi.is_some() && target.fits);
    // Placing stores the fit, not a transform: the target reports the one the
    // fit gives, where a crop starts from.
    let fill = target.transform.expect("the fit's transform");
    let scaled = |k: f32| {
        let mut t = fill;
        for v in t.iter_mut().take(4) {
            *v *= k;
        }
        Mutation::SetElementProperty {
            element_id: photo.clone(),
            path: paged_mutate::PropertyPath::ImageContentTransform,
            value: paged_mutate::Value::Transform(Some(t)),
        }
    };
    // A picture field grants its replacement alone: cropping is the author's
    // to allow on the item, and the target says whether it is.
    assert!(!target.can_crop, "not allowed yet");
    let err = m.apply_mutation(&scaled(1.5)).expect_err("no grant");
    assert!(format!("{err:?}").contains("image.crop"), "{err:?}");
    role(&mut m, Role::Author);
    item_policy(&mut m, &photo, field(vec![Permission::ImageCrop]));
    role(&mut m, Role::Filler);
    assert!(m.template_fields()[0].targets[0].can_crop, "allowed");
    let err = m.apply_mutation(&scaled(2.5)).expect_err("past the bounds");
    assert!(format!("{err:?}").contains("200"), "{err:?}");
    assert!(m.apply_mutation(&scaled(0.5)).is_err(), "below the bounds");
    apply(&mut m, scaled(1.5));
    let zoom = m.template_fields()[0].targets[0].zoom.expect("zoom");
    assert!((zoom - 150.0).abs() < 0.5, "{zoom}");
    // The author is not bound by the template's bounds.
    role(&mut m, Role::Author);
    apply(&mut m, scaled(3.0));
}

#[test]
fn a_host_withholds_export_from_the_session() {
    let (mut m, _, _) = card();
    role(&mut m, Role::Filler);
    assert_eq!(m.export_refusal(), None, "a filler exports by default");
    m.set_session_policy(SessionPolicy {
        role: Role::Filler,
        overrides: vec![(Permission::DocumentExport, Override::Deny)],
    });
    let why = m.export_refusal().expect("refused");
    assert!(why.contains("document.export"), "{why}");
    m.set_session_policy(SessionPolicy {
        role: Role::Editor,
        overrides: vec![(Permission::DocumentExport, Override::Deny)],
    });
    assert!(
        m.export_refusal().is_some(),
        "an editor's host can withhold it too"
    );
}
