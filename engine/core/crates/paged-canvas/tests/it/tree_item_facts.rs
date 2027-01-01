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

//! Engine ADR 1583 — one tree read says of every item what a list of the
//! layers' objects shows, and the story list which text variables a story
//! shows: the same the reads per item and per story answer.

use std::io::Write;

use paged_canvas::{
    channel::{Mutation, SceneTreeNode},
    element_selection::ElementId,
    CanvasModel, CanvasOptions,
};
use paged_mutate::{PropertyPath, Value};

/// Every effect an item switches on by itself.
const SWITCHES: [PropertyPath; 8] = [
    PropertyPath::FrameDropShadow,
    PropertyPath::FrameInnerShadowEnabled,
    PropertyPath::FrameOuterGlowEnabled,
    PropertyPath::FrameInnerGlowEnabled,
    PropertyPath::FrameBevelEnabled,
    PropertyPath::FrameSatinEnabled,
    PropertyPath::FrameFeatherEnabled,
    PropertyPath::FrameDirectionalFeatherEnabled,
];

const NS: &str =
    r#"xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0""#;

fn idml() -> Vec<u8> {
    let box_of = |kind: &str, id: &str, top: u32, more: &str, inner: &str| {
        let (b, r) = (top + 30, 160);
        format!(
            r#"<{kind} Self="{id}" ItemTransform="1 0 0 1 0 0" {more}><Properties><PathGeometry><GeometryPathType PathOpen="false"><PathPointArray><PathPointType Anchor="100 {top}" LeftDirection="100 {top}" RightDirection="100 {top}"/><PathPointType Anchor="100 {b}" LeftDirection="100 {b}" RightDirection="100 {b}"/><PathPointType Anchor="{r} {b}" LeftDirection="{r} {b}" RightDirection="{r} {b}"/><PathPointType Anchor="{r} {top}" LeftDirection="{r} {top}" RightDirection="{r} {top}"/></PathPointArray></GeometryPathType></PathGeometry></Properties>{inner}</{kind}>"#
        )
    };
    let items = [
        box_of("Rectangle", "plain", 10, r#"ItemLayer="la""#, ""),
        box_of("Rectangle", "named", 50, r#"ItemLayer="lb" Name="Logo" Locked="true" Visible="false""#, ""),
        box_of("Oval", "faded", 90, r#"ItemLayer="lb""#, r#"<TransparencySetting><BlendingSetting Opacity="40"/></TransparencySetting>"#),
        box_of("Polygon", "mixed", 130, r#"ItemLayer="la""#, r#"<TransparencySetting><BlendingSetting BlendMode="Multiply"/></TransparencySetting>"#),
        box_of("TextFrame", "text", 170, r#"ItemLayer="la" ParentStory="st""#, r#"<TransparencySetting><FeatherSetting Mode="Standard" Width="4"/></TransparencySetting>"#),
        r#"<GraphicLine Self="line" ItemTransform="1 0 0 1 0 0" ItemLayer="la" StrokeWeight="2" StrokeColor="Color/Black"><Properties><PathGeometry><GeometryPathType PathOpen="true"><PathPointArray><PathPointType Anchor="300 20" LeftDirection="300 20" RightDirection="300 20"/><PathPointType Anchor="400 20" LeftDirection="400 20" RightDirection="400 20"/></PathPointArray></GeometryPathType></PathGeometry></Properties></GraphicLine>"#.to_string(),
        format!(
            r#"<Group Self="grp" ItemTransform="1 0 0 1 0 0">{}{}</Group>"#,
            box_of("Rectangle", "m1", 210, r#"ItemLayer="lb""#, ""),
            box_of("Rectangle", "m2", 250, r#"ItemLayer="lb" Locked="true""#, "")
        ),
    ]
    .concat();
    let files = [
        (
            "designmap.xml",
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<Document Self="d1" {NS}><Layer Self="la" Name="Art"/><Layer Self="lb" Name="Marks"/><TextVariable Self="dTextVariableprice" Name="price" VariableType="CustomTextType"><TextVariableInstancePreference/></TextVariable><idPkg:Spread src="Spreads/Spread_s1.xml"/><idPkg:Story src="Stories/Story_st.xml"/></Document>"#
            ),
        ),
        (
            "Spreads/Spread_s1.xml",
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread {NS}><Spread Self="s1" PageCount="1"><Page Self="p1" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>{items}</Spread></idPkg:Spread>"#
            ),
        ),
        (
            "Stories/Story_st.xml",
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Story {NS}><Story Self="st"><ParagraphStyleRange><CharacterStyleRange><Content>From </Content><TextVariableInstance Self="i1" Name="price" ResultText="12" AssociatedTextVariable="dTextVariableprice"/><Content> or </Content><TextVariableInstance Self="i2" Name="price" ResultText="12" AssociatedTextVariable="dTextVariableprice"/></CharacterStyleRange></ParagraphStyleRange></Story></idPkg:Story>"#
            ),
        ),
    ];
    let mut buf = Vec::new();
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
    let opts =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    zip.start_file("mimetype", opts).unwrap();
    zip.write_all(b"application/vnd.adobe.indesign-idml-package")
        .unwrap();
    for (name, body) in files {
        zip.start_file(name, opts).unwrap();
        zip.write_all(body.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    buf
}

fn model() -> CanvasModel {
    CanvasModel::load("d1", &idml(), CanvasOptions::default()).expect("load")
}

fn items(nodes: Vec<SceneTreeNode>) -> Vec<SceneTreeNode> {
    nodes
        .into_iter()
        .flat_map(|mut n| {
            let children = items(std::mem::take(&mut n.children));
            n.id.is_some().then_some(n).into_iter().chain(children)
        })
        .collect()
}

/// What the item's own property read says, as the tree puts it.
fn read(m: &CanvasModel, id: &ElementId) -> [Option<String>; 5] {
    let entries = m.element_properties(id).expect("an item").entries;
    let value = |p: PropertyPath| {
        entries
            .iter()
            .find(|e| e.path == p)
            .and_then(|e| e.value.clone())
    };
    let text = |p| match value(p) {
        Some(Value::Text(t)) if !t.is_empty() => Some(t),
        _ => None,
    };
    let is = |p, b: bool| value(p) == Some(Value::Bool(b));
    let blend = |p| text(p).is_some_and(|b| b != "Normal");
    let effects = matches!(value(PropertyPath::FrameOpacity), Some(Value::Length(Some(o))) if o < 100.0)
        || blend(PropertyPath::FrameBlendMode)
        || blend(PropertyPath::FrameContentBlendMode)
        || matches!(
            value(PropertyPath::FrameGradientFeather),
            Some(Value::GradientFeather(Some(_)))
        )
        || SWITCHES.into_iter().any(|p| is(p, true));
    let yes = |b: bool| b.then(|| "true".to_string());
    [
        text(PropertyPath::ItemLayer),
        text(PropertyPath::ItemName),
        yes(is(PropertyPath::ElementLocked, true)),
        yes(is(PropertyPath::ElementVisible, false)),
        yes(effects),
    ]
}

fn told(n: &SceneTreeNode) -> [Option<String>; 5] {
    let yes = |b: Option<bool>| b.map(|b| b.to_string());
    [
        n.layer_id.clone(),
        n.name.clone(),
        yes(n.locked),
        yes(n.hidden),
        yes(n.effects),
    ]
}

fn assert_same(m: &CanvasModel, count: usize) {
    let all = items(m.scene_tree());
    assert_eq!(all.len(), count);
    for n in &all {
        let id = n.id.as_ref().unwrap();
        let mut read = read(m, id);
        // An instance's property read does not say its layer; the oval it
        // was made of was on this one.
        if let ElementId::Instance(_) = id {
            read[0] = Some("lb".into());
        }
        assert_eq!(told(n), read, "{}", n.label);
    }
}

fn of<'a>(all: &'a [SceneTreeNode], raw: &str) -> &'a SceneTreeNode {
    all.iter()
        .find(|n| n.id.as_ref().is_some_and(|i| i.raw_id() == raw))
        .expect(raw)
}

#[test]
fn the_tree_says_what_each_items_own_read_says() {
    let mut m = model();
    assert_same(&m, 9);
    let all = items(m.scene_tree());
    let named = of(&all, "named");
    assert_eq!(named.layer_id.as_deref(), Some("lb"));
    assert_eq!((named.locked, named.hidden), (Some(true), Some(true)));
    assert_eq!(named.effects, None);
    for id in ["faded", "mixed", "text"] {
        assert_eq!(of(&all, id).effects, Some(true), "{id}");
    }
    assert_eq!(told(of(&all, "grp")), [const { None }; 5]);

    for (path, value) in [
        (PropertyPath::ItemName, Value::Text("Box".into())),
        (PropertyPath::ItemLayer, Value::Text("lb".into())),
        (PropertyPath::FrameOpacity, Value::Length(Some(50.0))),
        (PropertyPath::ElementLocked, Value::Bool(true)),
    ] {
        m.apply_mutation(&Mutation::SetElementProperty {
            element_id: ElementId::Rectangle("plain".into()),
            path,
            value,
        })
        .expect("set");
    }
    assert_same(&m, 9);
    let all = items(m.scene_tree());
    let plain = of(&all, "plain");
    assert_eq!(plain.name.as_deref(), Some("Box"));
    assert_eq!(plain.layer_id.as_deref(), Some("lb"));
    assert_eq!((plain.locked, plain.effects), (Some(true), Some(true)));
}

#[test]
fn every_effect_is_told_on_every_kind_of_item() {
    let mut m = model();
    let made = m
        .apply_mutation(&Mutation::CreateSymbol {
            name: "Mark".into(),
            element_ids: vec![ElementId::Oval("faded".into())],
            symbol_id: None,
            replace: None,
            nine_slice: None,
        })
        .expect("createSymbol")
        .created_id
        .expect("an instance");
    assert!(matches!(made, ElementId::Instance(_)));
    let blend = || Value::Text("Multiply".into());
    let feather = || {
        Value::GradientFeather(Some(paged_mutate::operation::GradientFeatherSpec {
            gradient_type: Some("Linear".into()),
            start_point: None,
            end_point: None,
            angle_deg: Some(0.0),
            stops: Vec::new(),
        }))
    };
    let mut writes = vec![
        (PropertyPath::FrameOpacity, Value::Length(Some(50.0))),
        (PropertyPath::FrameBlendMode, blend()),
    ];
    let kinds = [
        (ElementId::Group("grp".into()), writes.clone()),
        (made, writes.clone()),
    ];
    writes.extend(SWITCHES.map(|p| (p, Value::Bool(true))));
    let line = (ElementId::GraphicLine("line".into()), writes.clone());
    writes.push((PropertyPath::FrameGradientFeather, feather()));
    writes.push((PropertyPath::FrameContentBlendMode, blend()));
    let framed = [
        ElementId::Rectangle("plain".into()),
        ElementId::Rectangle("m1".into()),
    ]
    .map(|id| (id, writes.clone()));
    for (id, writes) in kinds.into_iter().chain([line]).chain(framed) {
        for (path, value) in writes {
            let what = format!("{id:?} {path:?}");
            m.apply_mutation(&Mutation::SetElementProperty {
                element_id: id.clone(),
                path,
                value,
            })
            .expect(&what);
            let all = items(m.scene_tree());
            assert_eq!(of(&all, id.raw_id()).effects, Some(true), "{what}");
            assert_same(&m, 9);
            m.undo().expect(&what);
            assert_eq!(
                of(&items(m.scene_tree()), id.raw_id()).effects,
                None,
                "{what}"
            );
        }
    }
}

#[test]
fn a_story_names_the_text_variables_it_shows_once() {
    let m = model();
    let rows = m.stories();
    let row = rows.iter().find(|s| s.self_id == "st").expect("the story");
    let mut in_runs: Vec<String> = m
        .story_content("st")
        .expect("content")
        .paragraphs
        .into_iter()
        .flat_map(|p| p.runs)
        .filter_map(|r| r.text_variable)
        .collect();
    assert_eq!(in_runs.len(), 2);
    in_runs.dedup();
    assert_eq!(row.text_variables, in_runs);
}
