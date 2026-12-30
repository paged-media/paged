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

//! Protocol 93 (engine ADR 1397): the core gaps the Direct Layout editor
//! tracks collected — removing a picture, fitting as a mutation, the
//! auto-fit refit, text defaults' leading and columns, the session's view
//! of hidden text, a group's text wrap, a table cell's content, a master's
//! pictures and items, a whole spread's copy, and the text paint a frame
//! takes as an object.

use std::io::{Cursor, Write};
use std::path::PathBuf;

use base64::Engine as _;
use paged_canvas::channel::{Mutation, WorkerError};
use paged_canvas::lookup::{LookupAnswer, LookupQuery};
use paged_canvas::{
    CanvasModel, CanvasOptions, ElementId, GestureModifiers, GestureType, ResizeHandle,
};
use paged_mutate::{PropertyPath, Value};
use paged_template::{Override, Permission, Role, SessionPolicy};
use serde_json::json;

const NS: &str =
    r#"xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0""#;

pub(crate) fn png(w: u32, h: u32) -> Vec<u8> {
    let img = image::RgbaImage::from_fn(w, h, |x, _| image::Rgba([(x * 8) as u8, 40, 200, 255]));
    let mut out = Cursor::new(Vec::new());
    img.write_to(&mut out, image::ImageFormat::Png)
        .expect("encode png");
    out.into_inner()
}

fn story(id: &str, body: &str) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Story {NS}><Story Self="{id}">{body}</Story></idPkg:Story>"#
    )
}

fn para(text: &str) -> String {
    format!(
        r#"<ParagraphStyleRange><CharacterStyleRange AppliedFont="Inter" PointSize="10"><Content>{text}</Content></CharacterStyleRange></ParagraphStyleRange>"#
    )
}

/// Master `um` holds `mimg`, a 24 × 36 px picture; spread `s1` (page `p1`,
/// which applies `um`) holds the text frame `tf` (story `st1`), the empty
/// graphic frame `pic`, the group `grp` over `tf` and the frame `tt` whose
/// story `tb` is a 2 × 1 table; spread `s2` has two pages, `p2` and `p3`,
/// and the frame `tf2` (story `st2`).
fn idml() -> Vec<u8> {
    let uri = format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png(24, 36))
    );
    let words = "Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi \
                 omicron pi rho sigma tau upsilon phi chi psi omega. "
        .repeat(4);
    let cell = |col: u32, text: &str| {
        format!(
            r#"<Cell Name="{col}:0" RowSpan="1" ColumnSpan="1">{}</Cell>"#,
            para(text)
        )
    };
    let table = format!(
        r#"<ParagraphStyleRange><CharacterStyleRange><Table Self="tbl" HeaderRowCount="0" FooterRowCount="0" BodyRowCount="1" ColumnCount="2"><Row Self="r0" Name="0" SingleRowHeight="30"/><Column Self="c0" Name="0" SingleColumnWidth="100"/><Column Self="c1" Name="1" SingleColumnWidth="100"/>{}{}</Table></CharacterStyleRange></ParagraphStyleRange>"#,
        cell(0, "first cell"),
        cell(1, "second")
    );
    let files: Vec<(&str, String)> = vec![
        (
            "mimetype",
            "application/vnd.adobe.indesign-idml-package".to_string(),
        ),
        (
            "designmap.xml",
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<Document {NS} Self="d1">
<idPkg:MasterSpread src="MasterSpreads/MasterSpread_um.xml"/>
<idPkg:Spread src="Spreads/Spread_s1.xml"/>
<idPkg:Spread src="Spreads/Spread_s2.xml"/>
<idPkg:Story src="Stories/Story_st1.xml"/>
<idPkg:Story src="Stories/Story_st2.xml"/>
<idPkg:Story src="Stories/Story_tb.xml"/>
</Document>"#
            ),
        ),
        (
            "MasterSpreads/MasterSpread_um.xml",
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:MasterSpread {NS}><MasterSpread Self="um" Name="A-Master">
<Page Self="ump" Name="A" GeometricBounds="0 0 400 300" ItemTransform="1 0 0 1 0 0"/>
<Rectangle Self="mimg" GeometricBounds="20 20 56 44" ItemTransform="1 0 0 1 0 0"><Image Self="mimgi" ItemTransform="1 0 0 1 20 20"><Link Self="mimgl" LinkResourceURI="{uri}"/></Image></Rectangle>
</MasterSpread></idPkg:MasterSpread>"#
            ),
        ),
        (
            "Spreads/Spread_s1.xml",
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread {NS}><Spread Self="s1" PageCount="1" ItemTransform="1 0 0 1 0 0">
<Page Self="p1" Name="1" GeometricBounds="0 0 400 300" ItemTransform="1 0 0 1 0 0" AppliedMaster="um"/>
<TextFrame Self="tf" ParentStory="st1" GeometricBounds="70 20 240 280" ItemTransform="1 0 0 1 0 0"/>
<Rectangle Self="pic" GeometricBounds="20 100 120 200" ItemTransform="1 0 0 1 0 0"/>
<Group Self="grp" ItemTransform="1 0 0 1 0 0">
<Rectangle Self="g1" GeometricBounds="90 20 140 120" ItemTransform="1 0 0 1 0 0"/>
<Rectangle Self="g2" GeometricBounds="150 20 200 120" ItemTransform="1 0 0 1 0 0"/>
</Group>
<TextFrame Self="tt" ParentStory="tb" GeometricBounds="260 20 380 280" ItemTransform="1 0 0 1 0 0"/>
</Spread></idPkg:Spread>"#
            ),
        ),
        (
            "Spreads/Spread_s2.xml",
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread {NS}><Spread Self="s2" PageCount="2" ItemTransform="1 0 0 1 0 500">
<Page Self="p2" Name="2" GeometricBounds="0 0 400 300" ItemTransform="1 0 0 1 -300 -200"/>
<Page Self="p3" Name="3" GeometricBounds="0 0 400 300" ItemTransform="1 0 0 1 0 -200"/>
<TextFrame Self="tf2" ParentStory="st2" GeometricBounds="-180 20 -20 280" ItemTransform="1 0 0 1 0 0"/>
</Spread></idPkg:Spread>"#
            ),
        ),
        ("Stories/Story_st1.xml", story("st1", &para(&words))),
        (
            "Stories/Story_st2.xml",
            story("st2", &para("Second spread")),
        ),
        ("Stories/Story_tb.xml", story("tb", &table)),
    ];
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(Cursor::new(&mut buf));
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        for (name, body) in files {
            zip.start_file(name, opts).unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }
    buf
}

/// [`idml`]'s document, loaded with Inter, so its text is laid out (the
/// derived-row probe of `virtual_paths` reads `tf`'s paint from it).
pub(crate) fn model() -> CanvasModel {
    let font = std::fs::read(
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf"),
    )
    .expect("the Inter fixture");
    let options = CanvasOptions {
        fonts: vec![font],
        ..Default::default()
    };
    CanvasModel::load("core-gaps", &idml(), options).expect("load")
}

fn mutation(op: &str, args: serde_json::Value) -> Mutation {
    serde_json::from_value(json!({ "op": op, "args": args })).expect("a wire mutation")
}

fn set(address: &str, path: &str, value: serde_json::Value) -> Mutation {
    mutation(
        "set",
        json!({ "address": address, "path": path, "value": value }),
    )
}

fn place(m: &mut CanvasModel, frame: &str, w: u32, h: u32) {
    m.apply_mutation(&Mutation::ReplaceImageBytes {
        element_id: frame.into(),
        bytes: Some(png(w, h).into()),
    })
    .expect("place");
}

fn rectangle<'a>(m: &'a CanvasModel, id: &str) -> &'a paged_model::Rectangle {
    m.scene()
        .spreads
        .iter()
        .flat_map(|s| s.spread.rectangles.iter())
        .find(|r| r.self_id.as_deref() == Some(id))
        .expect("the rectangle")
}

fn read(m: &CanvasModel, id: ElementId, path: PropertyPath) -> Option<Value> {
    m.element_properties(&id)
        .expect("element properties")
        .entries
        .into_iter()
        .find(|e| e.path == path)
        .and_then(|e| e.value)
}

/// How many filled paths page `index` draws (its glyphs among them).
fn fills(m: &CanvasModel, index: usize) -> usize {
    let page = m.pages()[index].self_id.clone();
    m.display_list_for_page(&paged_canvas::PageId(page))
        .expect("the page's list")
        .commands
        .iter()
        .filter(|c| matches!(c, paged_compose::DisplayCommand::FillPath { .. }))
        .count()
}

// ─────────────────────────────────────────────────────────────── pictures

#[test]
fn remove_picture_empties_the_frame_in_one_step_and_undo_brings_it_back() {
    let mut m = model();
    place(&mut m, "pic", 40, 20);
    assert!(rectangle(&m, "pic").image_bytes.is_some());
    let steps = m.applied_log_len();

    m.apply_mutation(&mutation(
        "removePicture",
        json!({ "elementId": "rectangle:pic" }),
    ))
    .expect("remove");
    let r = rectangle(&m, "pic");
    assert_eq!(
        (
            r.image_bytes.is_none(),
            r.image_link.is_none(),
            r.has_image_element,
            r.image_item_transform
        ),
        (true, true, false, None),
        "the frame stays, empty"
    );
    assert_eq!(m.applied_log_len(), steps + 1, "one undo step");
    assert!(m.links().iter().all(|l| l.host_self_id != "pic"));

    m.undo().expect("undo");
    assert!(
        rectangle(&m, "pic").image_bytes.is_some(),
        "the picture is back"
    );
    assert!(
        m.apply_mutation(&mutation("removePicture", json!({ "elementId": "tf" })))
            .is_err(),
        "a text frame has no picture to remove"
    );
    m.redo().expect("redo");
    assert!(
        m.apply_mutation(&mutation("removePicture", json!({ "elementId": "pic" })))
            .is_err(),
        "an empty frame is refused"
    );
}

#[test]
fn a_batch_places_and_fits_a_picture_in_one_undo_step() {
    let mut m = model();
    let steps = m.applied_log_len();
    m.apply_mutation(&Mutation::Batch {
        ops: vec![
            Mutation::ReplaceImageBytes {
                element_id: "pic".into(),
                bytes: Some(png(40, 20).into()),
            },
            mutation(
                "fitFrame",
                json!({ "elementId": "pic", "fit": "Proportionally" }),
            ),
        ],
        label: None,
    })
    .expect("place and fit");
    assert_eq!(m.applied_log_len(), steps + 1, "one undo step");
    let t = rectangle(&m, "pic")
        .image_item_transform
        .expect("a fitted picture");
    // 40 × 20 px into 100 × 100 pt: 2.5 pt a pixel, centred.
    assert!(
        (t[0] - 2.5).abs() < 1e-3 && (t[3] - 2.5).abs() < 1e-3,
        "{t:?}"
    );
    m.undo().expect("undo");
    assert!(rectangle(&m, "pic").image_bytes.is_none(), "both undone");
    assert!(m
        .apply_mutation(&mutation(
            "fitFrame",
            json!({ "elementId": "pic", "fit": "Sideways" })
        ))
        .is_err());
}

#[test]
fn an_auto_fit_frame_refits_its_picture_when_it_is_resized() {
    let mut m = model();
    place(&mut m, "pic", 40, 20);
    for (path, value) in [
        (
            "frameFittingType",
            json!({ "type": "text", "value": "Proportionally" }),
        ),
        ("frameAutoFit", json!({ "type": "bool", "value": true })),
    ] {
        m.apply_mutation(&set("rectangle:pic", path, value))
            .expect(path);
    }
    let steps = m.applied_log_len();
    m.apply_mutation(&Mutation::ResizeFrame {
        frame_id: "pic".into(),
        bounds: (20.0, 100.0, 120.0, 300.0),
    })
    .expect("resize");
    assert_eq!(m.applied_log_len(), steps + 1, "the refit rides the resize");
    let t = rectangle(&m, "pic")
        .image_item_transform
        .expect("a fitted picture");
    // 200 × 100 pt now: 5 pt a pixel.
    assert!((t[0] - 5.0).abs() < 1e-3, "{t:?}");
    m.undo().expect("undo");
    let r = rectangle(&m, "pic");
    assert_eq!(r.bounds.right, 200.0);
    assert_ne!(r.image_item_transform.map(|t| t[0]), Some(5.0));
}

/// The refit is the author's own fitting: a session that may resize a frame
/// but not crop its picture resizes an auto-fit frame, by the operation and
/// by a drag, and is still refused a crop it asks for itself.
#[test]
fn a_role_that_may_only_resize_resizes_an_auto_fit_frame_and_may_not_crop_it() {
    let mut m = model();
    place(&mut m, "pic", 40, 20);
    for (path, value) in [
        (
            "frameFittingType",
            json!({ "type": "text", "value": "Proportionally" }),
        ),
        ("frameAutoFit", json!({ "type": "bool", "value": true })),
    ] {
        m.apply_mutation(&set("rectangle:pic", path, value))
            .expect(path);
    }
    m.set_session_policy(SessionPolicy {
        role: Role::Viewer,
        overrides: vec![(Permission::ItemResize, Override::Allow)],
    });
    // The picture's scale in a frame: 40 × 20 px, the whole of it shown.
    let fitted = |m: &CanvasModel| {
        let r = rectangle(m, "pic");
        let t = r.image_item_transform.expect("a fitted picture");
        let scale = (r.bounds.width() / 40.0).min(r.bounds.height() / 20.0);
        assert!((t[0] - scale).abs() < 1e-3, "{t:?} for {scale}");
        r.bounds.right
    };
    let steps = m.applied_log_len();
    m.apply_mutation(&Mutation::ResizeFrame {
        frame_id: "pic".into(),
        bounds: (20.0, 100.0, 120.0, 300.0),
    })
    .expect("the role may resize");
    assert_eq!(m.applied_log_len(), steps + 1, "one undo step");
    assert_eq!(fitted(&m), 300.0);

    let drag = m
        .begin_gesture(
            vec![ElementId::Rectangle("pic".into())],
            GestureType::Resize {
                handle: ResizeHandle::East,
            },
            None,
        )
        .expect("the drag begins");
    m.update_gesture(drag, (-60.0, 0.0), GestureModifiers::default())
        .expect("the drag moves");
    m.commit_gesture(drag).expect("the drag commits");
    assert_eq!(m.applied_log_len(), steps + 2, "one undo step");
    assert!(fitted(&m) < 300.0, "the drag made the frame narrower");

    let crop = set(
        "rectangle:pic",
        "imageContentTransform",
        json!({ "type": "transform", "value": [3.0, 0.0, 0.0, 3.0, 100.0, 20.0] }),
    );
    let before = rectangle(&m, "pic").image_item_transform;
    for asked in [
        crop.clone(),
        Mutation::Batch {
            ops: vec![
                Mutation::ResizeFrame {
                    frame_id: "pic".into(),
                    bounds: (20.0, 100.0, 120.0, 260.0),
                },
                crop,
            ],
            label: None,
        },
    ] {
        let refused = m.apply_mutation(&asked).expect_err("a crop is refused");
        assert!(
            matches!(&refused, WorkerError::NotPermitted { permission, .. } if permission == "image.crop"),
            "{refused:?}"
        );
    }
    assert_eq!(rectangle(&m, "pic").image_item_transform, before);
}

#[test]
fn a_placed_picture_says_its_effective_resolution_and_a_masters_is_listed() {
    let mut m = model();
    place(&mut m, "pic", 40, 20);
    let links = m.links();
    let pic = links.iter().find(|l| l.host_self_id == "pic").expect("pic");
    // Stretched over 100 × 100 pt, 40 px wide: 2.5 pt a pixel across,
    // 5 down; the larger is the placement's scale.
    let ppi = pic.effective_ppi.expect("worked out");
    assert!((ppi - 72.0 / 5.0).abs() < 0.01, "{ppi}");
    assert_eq!(pic.below_ppi, Some(150.0), "too coarse to print");
    assert_eq!(pic.master, None);
    let mimg = links
        .iter()
        .find(|l| l.host_self_id == "mimg")
        .expect("the master's picture is a link too");
    assert_eq!(mimg.master.as_deref(), Some("um"));
    assert!((mimg.effective_ppi.expect("1:1") - 72.0).abs() < 0.01);
    let (_, w, h, _) = m.placed_asset_bytes("mimg").expect("a master's bytes");
    assert_eq!((w, h), (24, 36));
}

#[test]
fn a_page_names_the_master_items_it_shows() {
    let m = model();
    let LookupAnswer::MasterItems(items) = m.lookup(&LookupQuery::MasterItems {
        page_id: "p1".into(),
    }) else {
        panic!("not master items");
    };
    assert_eq!(items.len(), 1, "{items:?}");
    let item = &items[0];
    assert_eq!(item.address, "master:um > rectangle:mimg");
    assert_eq!(item.item, "rectangle:mimg");
    assert_eq!(item.master_name.as_deref(), Some("A-Master"));
    assert_eq!(item.bounds, [20.0, 20.0, 56.0, 44.0]);
    assert!(!item.overridden);
    let LookupAnswer::MasterItems(none) = m.lookup(&LookupQuery::MasterItems {
        page_id: "p2".into(),
    }) else {
        panic!("not master items");
    };
    assert!(none.is_empty(), "p2 applies no master");
}

// ─────────────────────────────────────────────────────────────── text

#[test]
fn text_defaults_carry_leading_and_columns_into_a_new_text_frame() {
    let mut m = model();
    m.apply_mutation(&mutation(
        "setTextDefaults",
        json!({ "leading": 14.0, "textColumnCount": 2 }),
    ))
    .expect("defaults");
    let meta = m.document_meta();
    let d = meta.text_defaults;
    assert_eq!((d.leading, d.text_column_count), (Some(14.0), Some(2)));
    m.apply_mutation(&mutation(
        "insertTextFrame",
        json!({ "pageId": "p3", "bounds": [10.0, 10.0, 100.0, 200.0] }),
    ))
    .expect("insert");
    let frame = m
        .scene()
        .spreads
        .iter()
        .flat_map(|s| s.spread.text_frames.iter())
        .last()
        .expect("the new frame")
        .clone();
    assert_eq!(frame.column_count, Some(2));
    let story = m
        .scene()
        .stories
        .iter()
        .find(|s| Some(&s.self_id) == frame.parent_story.as_ref())
        .expect("its story");
    let run = &story.story.paragraphs[0].runs[0];
    assert_eq!(run.leading, Some(14.0));
}

#[test]
fn the_hidden_text_view_is_the_sessions_and_the_layout_honours_it() {
    let mut m = model();
    let all = fills(&m, 0);
    m.apply_mutation(&set(
        "storyRange:st1@0..30",
        "characterHidden",
        json!({ "type": "bool", "value": true }),
    ))
    .expect("hide a range");
    let hidden = fills(&m, 0);
    assert!(hidden < all, "{hidden} of {all}");
    let steps = m.applied_log_len();

    m.apply_mutation(&mutation("setHiddenTextView", json!({ "show": true })))
        .expect("show");
    assert_eq!(fills(&m, 0), all, "shown, it draws again");
    assert_eq!(m.applied_log_len(), steps, "no undo step");
    assert_eq!(m.view_settings().show_hidden_text, Some(true));
    // A host that sends its view settings without the flag keeps it.
    let settings = paged_canvas::view::ViewSettings {
        show_hidden_text: None,
        ..m.view_settings().clone()
    };
    m.set_view_settings(settings).expect("settings");
    assert_eq!(m.view_settings().show_hidden_text, Some(true));
    // Nothing of it is saved.
    assert_ne!(
        m.scene().designmap.document_preference.show_hidden_text,
        Some(true)
    );
    m.apply_mutation(&mutation("setHiddenTextView", json!({})))
        .expect("the document's preference");
    assert_eq!(fills(&m, 0), hidden);
}

#[test]
fn a_group_wraps_text_around_its_box() {
    let mut m = model();
    let lines = |m: &CanvasModel| -> Vec<(u32, u32, u32)> {
        m.built()
            .story_layout("st1")
            .iter()
            .map(|l| (l.paragraph_idx, l.line_idx, l.baseline_y_pt.to_bits()))
            .collect()
    };
    let before = lines(&m);
    m.apply_mutation(&set(
        "group:grp",
        "frameTextWrapMode",
        json!({ "type": "text", "value": "BoundingBoxTextWrap" }),
    ))
    .expect("a group's wrap");
    assert_eq!(
        read(
            &m,
            ElementId::Group("grp".into()),
            PropertyPath::FrameTextWrapMode
        ),
        Some(Value::Text("BoundingBoxTextWrap".into()))
    );
    let LookupAnswer::WrapContour(Some(w)) = m.lookup(&LookupQuery::WrapContour {
        item_id: "group:grp".into(),
    }) else {
        panic!("no wrap contour for the group");
    };
    assert_eq!(
        (w.mode.as_str(), w.polygons.len()),
        ("BoundingBoxTextWrap", 1)
    );
    let after = lines(&m);
    assert_ne!(before, after, "the text makes way for the group");

    // Engine ADR 1501 — the side is written as well as read, on a group too.
    m.apply_mutation(&set(
        "group:grp",
        "frameTextWrapSide",
        json!({ "type": "text", "value": "RightSide" }),
    ))
    .expect("the group's side");
    let LookupAnswer::WrapContour(Some(w)) = m.lookup(&LookupQuery::WrapContour {
        item_id: "group:grp".into(),
    }) else {
        panic!("no wrap contour for the group");
    };
    assert_eq!(w.side.as_deref(), Some("RightSide"));
    assert_eq!((w.holes, w.invert_applies), (vec![false], true));
}

#[test]
fn content_reads_and_writes_a_range_in_a_table_cell() {
    let mut m = model();
    let cell = paged_canvas::TextCellAddr {
        table_id: "tbl".into(),
        row: 0,
        col: 0,
    };
    let content = m.story_content_in("tb", Some(&cell)).expect("the cell");
    assert_eq!(content.paragraphs.len(), 1);
    assert_eq!(content.paragraphs[0].runs[0].text, "first cell");

    let target = paged_wire::VirtualTarget::Element {
        element_id: ElementId::StoryRange {
            story_id: "tb".into(),
            start: 0,
            end: 5,
            cell: Some(cell.clone()),
            paragraph: None,
        },
    };
    assert_eq!(
        m.get_property(&target, "content").expect("read"),
        Value::Text("first".into())
    );
    let steps = m.applied_log_len();
    m.apply_mutation(&set(
        "storyRange:tb@tbl/0,0@0..5",
        "content",
        json!({ "type": "text", "value": "last" }),
    ))
    .expect("write");
    assert_eq!(m.applied_log_len(), steps + 1);
    let content = m.story_content_in("tb", Some(&cell)).expect("the cell");
    let text: String = content.paragraphs[0]
        .runs
        .iter()
        .map(|r| r.text.as_str())
        .collect();
    assert_eq!(text, "last cell");
}

#[test]
fn a_frame_selected_as_an_object_paints_its_text() {
    let mut m = model();
    m.apply_mutation(&set(
        "textFrame:tf",
        "frameTextFillColor",
        json!({ "type": "colorRef", "value": "Color/Paper" }),
    ))
    .expect("the frame's text fill");
    let frame = paged_wire::VirtualTarget::Element {
        element_id: ElementId::TextFrame("tf".into()),
    };
    assert_eq!(
        m.get_property(&frame, "frameTextFillColor").expect("read"),
        Value::ColorRef(Some("Color/Paper".into()))
    );
    m.apply_mutation(&set(
        "textFrame:tf",
        "frameTextFillTint",
        json!({ "type": "length", "value": 40.0 }),
    ))
    .expect("the frame's text tint");
    let range = paged_wire::VirtualTarget::Element {
        element_id: ElementId::StoryRange {
            story_id: "st1".into(),
            start: 0,
            end: 5,
            cell: None,
            paragraph: None,
        },
    };
    assert_eq!(
        m.get_property(&range, "characterFillTint").expect("read"),
        Value::Length(Some(40.0))
    );
    assert!(m
        .apply_mutation(&set(
            "rectangle:pic",
            "frameTextFillColor",
            json!({ "type": "colorRef", "value": "Color/Paper" }),
        ))
        .is_err());
}

// ─────────────────────────────────────────────────────────────── spreads

#[test]
fn duplicate_spread_copies_every_page_of_it_in_one_step() {
    let mut m = model();
    assert_eq!(m.pages().len(), 3);
    let steps = m.applied_log_len();
    let outcome = m
        .apply_mutation(&mutation("duplicateSpread", json!({ "spread": "p3" })))
        .expect("duplicate");
    assert!(outcome.page_structure_changed);
    assert_eq!(
        outcome.created_pages.len(),
        2,
        "{:?}",
        outcome.created_pages
    );
    let pages = m.pages();
    assert_eq!(pages.len(), 5);
    assert_eq!(pages[3].spread_id, pages[4].spread_id, "one spread");
    assert_ne!(pages[3].spread_id, pages[2].spread_id);
    assert_eq!(m.applied_log_len(), steps + 1);
    assert_eq!(
        m.scene().stories.len(),
        4,
        "the copied frame has a story of its own"
    );
    m.undo().expect("undo");
    assert_eq!(m.pages().len(), 3);
    m.redo().expect("redo");
    assert_eq!(m.pages().len(), 5);
    assert!(
        m.apply_mutation(&mutation("duplicateSpread", json!({ "spread": "s1" })))
            .is_err(),
        "a story holding a table is refused, as duplicatePage refuses it"
    );
}
