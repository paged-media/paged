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

//! Engine ADR 1580 — the operations on a slide deck. The deck: a slide master
//! `M` with the layouts `m1` (title, body, date) and `m2` (title, picture),
//! and three slides on `m1`, a section starting at the first and the last.

use std::collections::BTreeMap;

use crate::item_sets::{once, package, refusal, unchanged};
use paged_canvas::channel::Mutation;
use paged_canvas::{CanvasModel, ElementId, PageId};
use paged_mutate::Value;
use paged_wire::composite_ops::TextWrite;
use paged_wire::slide_ops::*;
use paged_wire::Address;
use serde_json::{json, Value as Json};

const KEY: &str = paged_deck::LABEL_KEY;

const PALETTE: &str = r#"
  <Color Self="Color/accent1" Name="Accent 1" Space="RGB" ColorValue="10 20 30"/>
  <Color Self="Color/accent1 lumMod50000" Name="Darker" Space="RGB" ColorValue="5 10 15"/>
  <Color Self="Color/theme2:accent1" Name="Second" Space="RGB" ColorValue="10 20 30"/>
  <Color Self="Color/mine" Name="Mine" Space="RGB" ColorValue="1 2 3"/>"#;

const STYLES: &str = r#"<RootParagraphStyleGroup Self="u1">
  <ParagraphStyle Self="ParagraphStyle/Title" Name="Title"><Properties><AppliedFont type="string">Georgia</AppliedFont></Properties></ParagraphStyle>
  <ParagraphStyle Self="ParagraphStyle/Body" Name="Body"><Properties><AppliedFont type="string">Verdana</AppliedFont></Properties></ParagraphStyle>
</RootParagraphStyleGroup>"#;

fn label(data: Json) -> String {
    let json = json!({ "v": 1, "data": data }).to_string();
    let json = json.replace('"', "&quot;");
    format!(r#"<Properties><Label><KeyValuePair Key="{KEY}" Value="{json}"/></Label></Properties>"#)
}

/// A box of a text frame with its own story.
fn frame(id: &str, at: [u32; 4], data: Json) -> String {
    let [top, left, bottom, right] = at;
    format!(
        r#"<TextFrame Self="{id}" ParentStory="{id}s" GeometricBounds="{top} {left} {bottom} {right}" ItemTransform="1 0 0 1 0 0">{}</TextFrame>"#,
        label(data)
    )
}

fn placeholder(shape: &str, role: &str, idx: Option<u32>) -> Json {
    json!({ "shape": shape, "placeholder": { "type": role, "idx": idx } })
}

fn story(id: &str, text: &str, size: u32) -> (String, String) {
    let paragraph = |text: &str| {
        format!(
            r#"<ParagraphStyleRange><CharacterStyleRange PointSize="{size}"><Content>{text}</Content>"#
        )
    };
    let end = "</CharacterStyleRange></ParagraphStyleRange>";
    let paragraphs: Vec<String> = text.split('\n').map(paragraph).collect();
    let paragraphs = paragraphs.join(&format!("<Br/>{end}"));
    (
        format!("Stories/{id}.xml"),
        format!(r#"<Story Self="{id}">{paragraphs}{end}</Story>"#),
    )
}

fn deck() -> CanvasModel {
    let master = |id: &str, on: &str, kind: &str, items: String| {
        let data = json!({ "master": { "kind": kind } });
        format!(
            r#"<MasterSpread Self="{id}" Name="{id} name" PageCount="1"><Page Self="{id}pg" GeometricBounds="0 0 540 960" AppliedMaster="{on}">{}</Page>{items}</MasterSpread>"#,
            label(data)
        )
    };
    let slide = |n: u32, data: Json, items: String| {
        format!(
            r#"<Spread Self="s{n}" PageCount="1"><Page Self="p{n}" GeometricBounds="0 0 540 960" AppliedMaster="m1" OverrideList="t1 o1 b1 d1">{}</Page>{items}</Spread>"#,
            label(data)
        )
    };
    let outline = |id: &str, at: [u32; 4], data: Json| {
        let [top, left, bottom, right] = at;
        format!(
            r#"<Rectangle Self="{id}" GeometricBounds="{top} {left} {bottom} {right}" ItemTransform="1 0 0 1 0 0">{}</Rectangle>"#,
            label(data)
        )
    };
    let m1 = [
        outline("o1", [30, 60, 130, 900], placeholder("m1#2", "title", None)),
        frame("t1", [30, 60, 130, 900], placeholder("m1#2", "title", None)),
        frame(
            "b1",
            [150, 60, 460, 900],
            placeholder("m1#3", "body", Some(1)),
        ),
        frame(
            "d1",
            [490, 60, 520, 270],
            placeholder("m1#4", "dt", Some(10)),
        ),
    ]
    .concat();
    let m2 = [
        frame(
            "t2",
            [200, 100, 300, 860],
            placeholder("m2#2", "title", None),
        ),
        frame(
            "c2",
            [310, 100, 500, 860],
            placeholder("m2#5", "pic", Some(13)),
        ),
    ]
    .concat();
    let own = |n: u32, dy: u32| {
        [
            frame(
                &format!("t{n}x"),
                [40 + dy, 70, 140 + dy, 910],
                placeholder(&format!("s{n}#2"), "title", None),
            ),
            frame(
                &format!("b{n}x"),
                [150, 60, 460, 900],
                placeholder(&format!("s{n}#3"), "body", Some(1)),
            ),
        ]
        .concat()
    };
    let start = |id: &str, name: &str| json!({ "id": id, "name": name });
    let mut parts: Vec<(&str, String, String)> = vec![
        ("Graphic", "Resources/Graphic.xml".into(), PALETTE.into()),
        ("Styles", "Resources/Styles.xml".into(), STYLES.into()),
        (
            "MasterSpread",
            "MasterSpreads/M.xml".into(),
            master("M", "n", "master", String::new()),
        ),
        (
            "MasterSpread",
            "MasterSpreads/m1.xml".into(),
            master("m1", "M", "layout", m1),
        ),
        (
            "MasterSpread",
            "MasterSpreads/m2.xml".into(),
            master("m2", "M", "layout", m2),
        ),
        (
            "Spread",
            "Spreads/1.xml".into(),
            slide(
                1,
                json!({ "layout": "m1", "notes": "Grüße", "section": start("{A}", "One") }),
                own(1, 0),
            ),
        ),
        (
            "Spread",
            "Spreads/2.xml".into(),
            slide(2, json!({ "layout": "m1", "hidden": true }), own(2, 20)),
        ),
        (
            "Spread",
            "Spreads/3.xml".into(),
            slide(
                3,
                json!({ "layout": "m1", "section": start("{B}", "Two") }),
                own(3, 0),
            ),
        ),
    ];
    for (id, text, size) in [
        ("t1s", "Click to edit", 40),
        ("b1s", "Text", 20),
        ("d1s", "Date", 10),
        ("t2s", "Title here", 50),
        ("c2s", "Picture", 20),
        ("t1xs", "First", 40),
        ("b1xs", "Body", 20),
        ("t2xs", "Second", 33),
        ("b2xs", "Body", 20),
        ("t3xs", "Third", 40),
        ("b3xs", "", 20),
    ] {
        let (path, body) = story(id, text, size);
        parts.push(("Story", path, body));
    }
    let parts: Vec<(&str, &str, &str)> = parts
        .iter()
        .map(|(root, path, body)| (*root, path.as_str(), body.as_str()))
        .collect();
    package(&parts)
}

fn page(id: &str) -> PageId {
    PageId(id.into())
}

fn slides(m: &CanvasModel) -> Vec<String> {
    m.page_ids().map(|p| p.0.clone()).collect()
}

fn data_of(m: &CanvasModel, slide: &str) -> Json {
    let spreads = &m.scene().spreads;
    let label = spreads
        .iter()
        .find_map(|s| paged_deck::label(&s.spread, slide));
    label.map(Json::Object).unwrap_or(Json::Null)
}

/// Each text frame of a page: its story's text and its box, by role.
fn frames(m: &CanvasModel, slide: &str) -> BTreeMap<String, (String, [f32; 4])> {
    let scene = m.scene();
    let on = |s: &&paged_scene::ParsedSpread| {
        let mut pages = s.spread.pages.iter();
        pages.any(|p| p.self_id.as_deref() == Some(slide))
    };
    let spread = &scene.spreads.iter().find(on).expect("the slide").spread;
    let text = |id: &str| -> String {
        let story = scene.stories.iter().find(|s| s.self_id == id);
        let story = &story.expect("a story").story;
        let runs = story.paragraphs.iter().flat_map(|p| &p.runs);
        runs.map(|r| r.text.as_str()).collect()
    };
    spread
        .text_frames
        .iter()
        .map(|f| {
            let label = paged_deck::label(spread, f.self_id.as_deref().unwrap()).unwrap();
            let role = label["placeholder"]["type"].as_str().unwrap().to_string();
            let [_, _, _, _, x, y] = f.item_transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
            let b = f.bounds;
            let at = [b.top + y, b.left + x, b.bottom + y, b.right + x];
            (role, (text(f.parent_story.as_deref().unwrap()), at))
        })
        .collect()
}

#[test]
fn a_new_slide_has_its_layouts_placeholders_empty() {
    let mut m = deck();
    let insert = |after_page_id, layout: Option<&str>| {
        Mutation::InsertSlide(InsertSlide {
            after_page_id,
            layout: layout.map(str::to_string),
        })
    };
    let made = m.apply_mutation(&insert(Some(page("p1")), Some("m1")));
    let made = made.expect("a slide").created_pages.remove(0);
    assert_eq!(slides(&m), ["p1", &made.0, "p2", "p3"]);
    assert_eq!(data_of(&m, &made.0), json!({ "layout": "m1" }));
    let on = frames(&m, &made.0);
    // No date, and the prompts are not its text.
    assert_eq!(on.keys().collect::<Vec<_>>(), ["body", "title"]);
    assert_eq!(on["title"], (String::new(), [30.0, 60.0, 130.0, 900.0]));
    m.undo().expect("one step");
    assert_eq!(slides(&m), ["p1", "p2", "p3"]);

    // At the end, and on the layout of the slide before it.
    once(&mut m, insert(None, None));
    let last = slides(&m).pop().unwrap();
    assert_eq!(data_of(&m, &last), json!({ "layout": "m1" }));

    let on_master = refusal(&mut m, insert(None, Some("M")));
    assert_eq!(
        on_master,
        "insertSlide: M name is a slide master, not a layout"
    );
    let nowhere = refusal(&mut m, insert(Some(page("none")), None));
    assert_eq!(nowhere, "insertSlide: no slide none");
}

#[test]
fn a_batch_names_the_slide_it_made() {
    let mut m = deck();
    let ops = vec![
        Mutation::InsertSlide(InsertSlide {
            after_page_id: None,
            layout: None,
        }),
        Mutation::BindCreated {
            handle: "new".into(),
        },
        Mutation::SetSlideSection(SetSlideSection {
            slide: page("$h:new"),
            name: Some("Three".into()),
        }),
    ];
    once(&mut m, Mutation::Batch { ops, label: None });
    let last = slides(&m).pop().unwrap();
    assert_eq!(data_of(&m, &last)["section"]["name"], "Three");
}

#[test]
fn a_section_outlives_its_first_slide() {
    let delete = |ids: &[&str]| Mutation::DeleteSlides {
        slides: ids.iter().map(|id| page(id)).collect(),
    };
    let mut m = deck();
    once(&mut m, delete(&["p1"]));
    assert_eq!(slides(&m), ["p2", "p3"]);
    let kept = data_of(&m, "p2");
    assert_eq!(kept["section"], json!({ "id": "{A}", "name": "One" }));
    assert_eq!(kept["hidden"], true);
    // A whole section goes with its slides.
    once(&mut m, delete(&["p2"]));
    assert_eq!(data_of(&m, "p3")["section"]["name"], "Two");
    let all = refusal(&mut m, delete(&["p3", "p3"]));
    assert_eq!(all, "deleteSlides: a deck keeps at least one slide");

    let mut m = deck();
    once(&mut m, delete(&["p3", "p1"]));
    assert_eq!(data_of(&m, "p2")["section"]["name"], "One");
}

#[test]
fn a_section_is_named_and_ended_at_its_first_slide() {
    let section = |slide: &str, name: Option<&str>| {
        Mutation::SetSlideSection(SetSlideSection {
            slide: page(slide),
            name: name.map(str::to_string),
        })
    };
    let mut m = deck();
    once(&mut m, section("p1", Some("Start")));
    let renamed = json!({ "id": "{A}", "name": "Start" });
    assert_eq!(data_of(&m, "p1")["section"], renamed);
    assert_eq!(data_of(&m, "p1")["notes"], "Grüße");
    unchanged(&mut m, section("p1", Some("Start")));
    once(&mut m, section("p3", None));
    assert_eq!(data_of(&m, "p3"), json!({ "layout": "m1" }));
    unchanged(&mut m, section("p3", None));
    // One that is new has an id of PowerPoint's form.
    once(&mut m, section("p2", Some("Middle")));
    let id = data_of(&m, "p2")["section"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let form: String = id
        .chars()
        .map(|c| if c.is_ascii_hexdigit() { 'x' } else { c })
        .collect();
    assert_eq!(form, "{xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx}");
    assert_eq!(id, id.to_uppercase());
    // A copied first slide starts no section until it is given one.
    let copy = m.apply_mutation(&Mutation::DuplicatePage { page: page("p1") });
    let copy = copy.expect("a copy").created_pages.remove(0).0;
    once(&mut m, section(&copy, Some("Start")));
    assert_ne!(data_of(&m, &copy)["section"]["id"], "{A}");
}

#[test]
fn another_layout_takes_the_placeholders_that_fill_it() {
    let mut m = deck();
    let change = |layout: &str| {
        Mutation::SetSlideLayout(SetSlideLayout {
            slides: vec![page("p1"), page("p2")],
            layout: layout.into(),
        })
    };
    once(&mut m, change("m2"));
    for (slide, title) in [("p1", "First"), ("p2", "Second")] {
        let on = frames(&m, slide);
        // The title moved, the picture is new and empty, the body stays.
        assert_eq!(on["title"], (title.into(), [200.0, 100.0, 300.0, 860.0]));
        assert_eq!(on["pic"], (String::new(), [310.0, 100.0, 500.0, 860.0]));
        assert_eq!(on["body"].1, [150.0, 60.0, 460.0, 900.0]);
        assert_eq!(data_of(&m, slide)["layout"], "m2");
    }
    assert_eq!(data_of(&m, "p1")["notes"], "Grüße");
    let refused = refusal(&mut m, change("M"));
    assert_eq!(
        refused,
        "setSlideLayout: M name is a slide master, not a layout"
    );
}

#[test]
fn a_reset_slide_is_where_its_layout_has_it() {
    let mut m = deck();
    let reset = || Mutation::ResetSlides {
        slides: vec![page("p2")],
    };
    once(&mut m, reset());
    let on = frames(&m, "p2");
    assert_eq!(on["title"], ("Second".into(), [30.0, 60.0, 130.0, 900.0]));
    unchanged(&mut m, reset());
}

#[test]
fn a_layout_gains_and_loses_a_placeholder() {
    let mut m = deck();
    let insert = |role: &str, bounds| {
        Mutation::InsertPlaceholder(InsertPlaceholder {
            layout: "m1".into(),
            role: role.into(),
            bounds,
        })
    };
    let made = m.apply_mutation(&insert("body", None)).expect("applies");
    let Some(ElementId::TextFrame(id)) = made.created_id else {
        panic!("a text frame");
    };
    let scene = m.scene();
    let on = &scene.master_spreads["m1"].spread;
    let label = paged_deck::label(on, &id).unwrap();
    assert_eq!(label["placeholder"], json!({ "type": "body", "idx": 2 }));
    let frame = on
        .text_frames
        .iter()
        .find(|f| f.self_id.as_ref() == Some(&id));
    let story = frame.unwrap().parent_story.clone().unwrap();
    let story = scene.stories.iter().find(|s| s.self_id == story).unwrap();
    let text = &story.story.paragraphs[0].runs[0].text;
    assert_eq!(text, "Click to edit Master text styles");
    // The slides on the layout do not show the prompt.
    let slides = scene.spreads.iter().map(|s| &s.spread.pages[0]);
    let mut hidden = slides.map(|p| p.override_list.contains(&id));
    assert!(hidden.all(|yes| yes));
    m.undo().expect("one step");

    once(&mut m, insert("title", Some([10.0, 10.0, 50.0, 200.0])));
    let odd = refusal(&mut m, insert("diagram", None));
    assert!(odd.starts_with("insertPlaceholder: \"diagram\""), "{odd}");

    // The title is an outline and a text.
    let delete = |id: &str| Mutation::DeletePlaceholder {
        item: ElementId::TextFrame(id.into()),
    };
    once(&mut m, delete("t1"));
    let on = &m.scene().master_spreads["m1"].spread;
    let left: Vec<_> = on.rectangles.iter().map(|r| &r.self_id).collect();
    assert!(left.is_empty(), "{left:?}");
    let none = refusal(&mut m, delete("none"));
    assert_eq!(none, "deletePlaceholder: none: no such page item");
}

#[test]
fn slides_that_look_like_their_layout_follow_it() {
    let mut m = deck();
    let size = |m: &CanvasModel, story: &str| {
        let address = Address::parse(&format!("storyRange:{story}@0..1")).unwrap();
        m.get_property_at(&address, "characterFontSize").unwrap()
    };
    let style = |item: &str| {
        Mutation::SetPlaceholderStyle(SetPlaceholderStyle {
            item: ElementId::TextFrame(item.into()),
            writes: vec![TextWrite {
                path: "characterFontSize".into(),
                value: Value::Length(Some(48.0)),
                extent: None,
            }],
        })
    };
    once(&mut m, style("t1"));
    let big = Value::Length(Some(48.0));
    assert_eq!(size(&m, "t1s"), big);
    assert_eq!(size(&m, "t1xs"), big);
    assert_eq!(size(&m, "t3xs"), big);
    // The second slide's title has a size of its own.
    assert_eq!(size(&m, "t2xs"), Value::Length(Some(33.0)));
    assert_eq!(size(&m, "b1xs"), Value::Length(Some(20.0)));
    let own = refusal(&mut m, style("t1x"));
    assert!(own.contains("a slide's, not a layout's"), "{own}");
}

fn theme(name: &str, accent: &str) -> SlideTheme {
    let colour = |slot: &&str| {
        let value = if *slot == "accent1" { accent } else { "808080" };
        (slot.to_string(), value.to_string())
    };
    SlideTheme {
        name: name.into(),
        colors: paged_model::theme::THEME_SLOTS.iter().map(colour).collect(),
        major: "Futura".into(),
        minor: "Avenir".into(),
        variant: Some("Dark".into()),
    }
}

#[test]
fn a_theme_reaches_the_swatches_the_styles_and_the_deck() {
    let mut m = deck();
    let value = |m: &CanvasModel, id: &str| m.scene().palette.colors[id].value.clone();
    let apply = |t: &SlideTheme| Mutation::ApplySlideTheme { theme: t.clone() };
    let red = theme("Red", "FF0000");
    once(&mut m, apply(&red));
    assert_eq!(value(&m, "Color/accent1"), [255.0, 0.0, 0.0]);
    assert_eq!(value(&m, "Color/theme2:accent1"), [255.0, 0.0, 0.0]);
    let darker = value(&m, "Color/accent1 lumMod50000");
    assert!((120.0..136.0).contains(&darker[0]), "{darker:?}");
    assert_eq!(value(&m, "Color/mine"), [1.0, 2.0, 3.0]);
    let fonts = |m: &CanvasModel| {
        let styles = &m.scene().styles.paragraph_styles;
        ["Title", "Body"].map(|s| styles[&format!("ParagraphStyle/{s}")].font.clone())
    };
    assert_eq!(fonts(&m), [Some("Futura".into()), Some("Avenir".into())]);
    let label = Json::Object(paged_deck::document_label(m.scene()).unwrap());
    assert_eq!(label["theme"]["name"], "Red");
    assert_eq!(label["theme"]["variant"], "Dark");
    assert_eq!(label["theme"]["colors"][4], json!(["accent1", "FF0000"]));
    assert_eq!(label["deckTheme"]["name"], "Red");
    unchanged(&mut m, apply(&red));

    // The deck's own theme stays the first one.
    once(&mut m, apply(&theme("Blue", "0000FF")));
    let label = Json::Object(paged_deck::document_label(m.scene()).unwrap());
    assert_eq!(label["theme"]["name"], "Blue");
    assert_eq!(label["deckTheme"]["name"], "Red");
}

#[test]
fn a_swatch_that_stands_in_for_a_slot_takes_its_colour() {
    let mut m = deck();
    let label = json!({ "v": 1, "data": {
        "theme": { "remap": { "Color/accent2": "Color/mine" } }
    }});
    m.apply_mutation(&Mutation::SetDocumentMetadata {
        key: KEY.into(),
        value: Some(label.to_string()),
        caller: None,
    })
    .expect("the label");
    let red = theme("Red", "FF0000");
    once(&mut m, Mutation::ApplySlideTheme { theme: red });
    let mine = &m.scene().palette.colors["Color/mine"].value;
    assert_eq!(mine, &[128.0, 128.0, 128.0]);
    let label = Json::Object(paged_deck::document_label(m.scene()).unwrap());
    assert_eq!(label["theme"]["remap"]["Color/accent2"], "Color/mine");
}

/// A diagram of two shapes: `x` shows the points `a` and `b` (two
/// paragraphs), `y` the point `a`.
fn diagram() -> CanvasModel {
    let shown = |points: Json| json!({ "dgm": { "shape": "s", "points": points } });
    let spread = format!(
        r#"<Spread Self="s1" PageCount="1"><Page Self="p1" GeometricBounds="0 0 540 960">{}</Page><Group Self="g" ItemTransform="1 0 0 1 0 0">{}{}</Group></Spread>"#,
        label(json!({ "notes": "n" })),
        frame("x", [0, 0, 100, 100], shown(json!([["a", 1], ["b", 2]]))),
        frame("y", [0, 200, 100, 300], shown(json!([["a", 1]]))),
    );
    let (one, x) = story("xs", "Öne\ntwo\nthree", 20);
    let (two, y) = story("ys", "Öne", 30);
    let mut m = package(&[
        ("Spread", "Spreads/1.xml", &spread),
        ("Story", &one, &x),
        ("Story", &two, &y),
    ]);
    let points = ["a", "b", "c"].map(|id| json!({ "id": id, "depth": 0, "text": id }));
    let data = json!({ "frame": "diagram", "smartart": { "points": points } });
    let label = json!({ "v": 1, "data": data }).to_string();
    let labels = &mut m.scene_mut().spreads[0].spread.labels;
    labels.insert("g".into(), vec![(KEY.into(), label)]);
    m
}

fn paragraphs(m: &CanvasModel, story: &str) -> Vec<String> {
    let story = m.scene().stories.iter().find(|s| s.self_id == story);
    let paragraphs = &story.expect("a story").story.paragraphs;
    let text = |p: &paged_model::Paragraph| p.runs.iter().map(|r| r.text.as_str()).collect();
    paragraphs.iter().map(text).collect()
}

#[test]
fn a_smart_art_point_is_written_wherever_it_shows() {
    let mut m = diagram();
    let write = |item: ElementId, point: &str, text: &str| {
        Mutation::SetSmartArtText(SetSmartArtText {
            item,
            point: point.into(),
            text: text.into(),
        })
    };
    let group = || ElementId::Group("g".into());
    once(&mut m, write(group(), "a", "Größer"));
    assert_eq!(paragraphs(&m, "xs"), ["Größer", "two", "three"]);
    assert_eq!(paragraphs(&m, "ys"), ["Größer"]);
    let address = Address::parse("storyRange:ys@0..6").unwrap();
    let size = m.get_property_at(&address, "characterFontSize").unwrap();
    assert_eq!(size, Value::Length(Some(30.0)));
    unchanged(&mut m, write(group(), "a", "Größer"));

    // Its paragraphs stay two: more lines share the last, fewer leave it
    // empty.
    once(&mut m, write(group(), "b", "1\n2\n3"));
    assert_eq!(paragraphs(&m, "xs"), ["Größer", "1", "2 3"]);
    once(&mut m, write(ElementId::TextFrame("x".into()), "b", "1"));
    assert_eq!(paragraphs(&m, "xs"), ["Größer", "1", ""]);
    // A shape of one point takes as many lines as it is given.
    once(&mut m, write(group(), "a", "1\n2"));
    assert_eq!(paragraphs(&m, "ys"), ["1", "2"]);

    let hidden = refusal(&mut m, write(group(), "c", "x"));
    assert!(hidden.contains("no shape of the diagram shows"), "{hidden}");
    let none = refusal(&mut m, write(group(), "z", "x"));
    assert_eq!(none, "setSmartArtText: the diagram has no point z");
}

#[test]
fn a_document_that_is_no_deck_has_no_slides() {
    let page_only = r#"<Spread Self="s1" PageCount="1"><Page Self="p1" GeometricBounds="0 0 600 400"/><Rectangle Self="r" GeometricBounds="0 0 9 9"/></Spread>"#;
    let mut m = package(&[("Spread", "Spreads/1.xml", page_only)]);
    let slides = vec![page("p1")];
    let refused = refusal(&mut m, Mutation::DeleteSlides { slides });
    assert_eq!(refused, "deleteSlides: this document is not a slide deck");
    let item = ElementId::Rectangle("r".into());
    let refused = refusal(&mut m, Mutation::DeletePlaceholder { item });
    assert_eq!(refused, "deletePlaceholder: r is no placeholder");
}
