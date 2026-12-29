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

//! Engine ADR 1532 — alternative text: a property of a page item, free or
//! anchored in text, that InDesign's file and a tagged PDF carry.

use super::item_sets::idml_of;
use paged_canvas::channel::{ExportPdfWireOptions, Mutation};
use paged_canvas::export::CanvasExportSession;
use paged_canvas::{CanvasModel, CanvasOptions, ElementId};
use paged_mutate::{PropertyPath, Value};

const STORY: &str = r#"<Story Self="st"><ParagraphStyleRange><CharacterStyleRange><Content>Before</Content></CharacterStyleRange></ParagraphStyleRange><ParagraphStyleRange><CharacterStyleRange><Rectangle Self="in" GeometricBounds="0 0 20 20" ItemTransform="1 0 0 1 0 0" FillColor="Color/Black"><ObjectExportOption AltTextSourceType="SourceCustom" CustomAltText="A seal"/><AnchoredObjectSetting AnchoredPosition="InlinePosition"/></Rectangle></CharacterStyleRange></ParagraphStyleRange></Story>"#;

/// Two pages: a labelled box, a group and a text frame, then a box alone.
const SPREAD: &str = r#"<Spread Self="s" PageCount="2">
    <Page Self="p1" GeometricBounds="0 0 600 600"/>
    <Page Self="p2" GeometricBounds="0 0 600 600" ItemTransform="1 0 0 1 600 0"/>
    <TextFrame Self="t" ParentStory="st" GeometricBounds="0 0 100 200" ItemTransform="1 0 0 1 300 300"/>
    <Rectangle Self="a" GeometricBounds="0 0 10 20" ItemTransform="1 0 0 1 100 100" FillColor="Color/Black"><ObjectExportOption AltTextSourceType="SourceXMLStructure" CustomAltText="$ID/" ApplyTagType="TagArtifact"/></Rectangle>
    <Rectangle Self="b" GeometricBounds="0 0 20 20" ItemTransform="1 0 0 1 700 50" FillColor="Color/Black"><Properties><Label><KeyValuePair Key="x-paged:alt" Value="{&quot;v&quot;:1,&quot;data&quot;:{&quot;text&quot;:&quot;Labelled&quot;}}"/></Label></Properties></Rectangle>
    <Group Self="g"><Properties/><ObjectExportOption AltTextSourceType="SourceCustom" CustomAltText="Two&#xa;squares"/>
      <Rectangle Self="g1" GeometricBounds="0 0 40 40" ItemTransform="1 0 0 1 400 400" FillColor="Color/Black"/>
      <Rectangle Self="g2" GeometricBounds="0 0 50 50" ItemTransform="1 0 0 1 450 400" FillColor="Color/Black"/>
    </Group>
  </Spread>"#;

fn load() -> CanvasModel {
    let idml = idml_of(&[
        ("Spread", "Spreads/s.xml", SPREAD),
        ("Story", "Stories/st.xml", STORY),
    ]);
    let inter = concat!(env!("CARGO_MANIFEST_DIR"), "/../../corpus/fonts/Inter.ttf");
    let options = CanvasOptions {
        fonts: vec![std::fs::read(inter).expect("Inter")],
        ..CanvasOptions::default()
    };
    CanvasModel::load("alt", &idml, options).expect("load")
}

fn rect(id: &str) -> ElementId {
    ElementId::Rectangle(id.into())
}

fn alt(m: &CanvasModel, id: ElementId) -> Option<String> {
    let all = m.element_properties(&id)?;
    let entry = all
        .entries
        .iter()
        .find(|p| p.path == PropertyPath::ItemAltText)?;
    match entry.value.as_ref()? {
        Value::Text(text) => Some(text.clone()),
        _ => None,
    }
}

fn set(m: &mut CanvasModel, id: ElementId, text: &str) {
    m.apply_mutation(&Mutation::SetElementProperty {
        element_id: id,
        path: PropertyPath::ItemAltText,
        value: Value::Text(text.into()),
    })
    .expect("set");
}

/// What every item says: the box, the labelled one, the group, the anchored.
fn texts(m: &CanvasModel) -> [String; 4] {
    [
        rect("a"),
        rect("b"),
        ElementId::Group("g".into()),
        rect("in"),
    ]
    .map(|id| alt(m, id).expect("listed"))
}

#[test]
fn it_is_read_written_and_undone() {
    let mut m = load();
    assert_eq!(texts(&m), ["", "Labelled", "Two\nsquares", "A seal"]);
    let before = m.current_state_hash();
    set(&mut m, rect("a"), "A mill");
    set(&mut m, rect("in"), "Her seal");
    assert_eq!(
        texts(&m),
        ["A mill", "Labelled", "Two\nsquares", "Her seal"]
    );
    m.undo().expect("undo");
    m.undo().expect("undo");
    assert_eq!(m.current_state_hash(), before);
}

#[test]
fn an_idml_and_a_paged_file_carry_it() {
    let mut m = load();
    set(&mut m, rect("a"), "A \"mill\" 😀");
    set(&mut m, rect("in"), "Her seal");
    set(&mut m, ElementId::Group("g".into()), "");
    let want = ["A \"mill\" 😀", "Labelled", "", "Her seal"];
    let paged = m.export_paged(1).expect("a .paged");
    let idml = m.export_idml().expect("an .idml");
    for bytes in [&paged, &idml] {
        let again = CanvasModel::load("again", bytes, CanvasOptions::default()).expect("opens");
        assert_eq!(texts(&again), want);
    }
    // InDesign's element is patched, not doubled, and keeps what else it says.
    let mut parts = zip::ZipArchive::new(std::io::Cursor::new(&idml)).unwrap();
    let part = std::io::read_to_string(parts.by_name("Spreads/s.xml").unwrap()).unwrap();
    assert_eq!(part.matches("<ObjectExportOption").count(), 3, "{part}");
    assert!(part.contains(r#"ApplyTagType="TagArtifact""#));
    assert!(!part.contains("x-paged:alt"));
    // A document nobody touched keeps the source's words.
    let mut untouched = load();
    let first = untouched.export_idml().unwrap();
    set(&mut untouched, rect("a"), "x");
    set(&mut untouched, rect("a"), "");
    assert_eq!(untouched.export_idml().unwrap(), first);
}

#[test]
fn copies_have_it_and_a_deleted_item_takes_it_along() {
    let mut m = load();
    let copy = m
        .apply_mutation(&Mutation::DuplicateElements {
            element_ids: vec![ElementId::Group("g".into())],
            offset: (5.0, 5.0),
        })
        .expect("duplicate");
    let new = &copy.minted.first().expect("a copy").element;
    assert_eq!(alt(&m, new.clone()).as_deref(), Some("Two\nsquares"));

    let mut m = load();
    let before = m.current_state_hash();
    let items = vec![ElementId::Group("g".into()), rect("b")];
    m.apply_mutation(&Mutation::DeleteItems { items })
        .expect("delete");
    m.undo().expect("undo");
    assert_eq!(m.current_state_hash(), before);
    assert_eq!(texts(&m), ["", "Labelled", "Two\nsquares", "A seal"]);
}

#[test]
fn a_released_object_keeps_it() {
    let mut m = load();
    let frame_id = "in".to_string();
    m.apply_mutation(&Mutation::ReleaseAnchoredFrame { frame_id })
        .expect("release");
    assert_eq!(alt(&m, rect("in")).as_deref(), Some("A seal"));
    m.undo().expect("undo");
    assert_eq!(alt(&m, rect("in")).as_deref(), Some("A seal"));
}

/// The structure tree of a tagged PDF: per element its depth, type, `/Alt`
/// and the pieces of the page that are its own.
fn structure(m: &CanvasModel) -> Vec<String> {
    use lopdf::{Dictionary, Document, Object};
    let options = ExportPdfWireOptions {
        tagged: true,
        ..Default::default()
    };
    let (mut session, pages) = CanvasExportSession::begin(m, &options).expect("begin");
    for _ in 0..pages {
        session.export_next_page().expect("page");
    }
    let pdf = Document::load_mem(&session.finish().expect("finish").pdf_bytes).unwrap();
    // Every piece an element names is marked on its page, once.
    for (_, page) in pdf.get_pages() {
        let content = pdf.get_and_decode_page_content(page).unwrap();
        let (mut open, mut ids) = (0i32, Vec::new());
        for op in &content.operations {
            match op.operator.as_str() {
                "BDC" => {
                    open += 1;
                    let mcid = op.operands[1].as_dict().unwrap().get(b"MCID");
                    ids.push(mcid.unwrap().as_i64().unwrap());
                }
                "EMC" => open -= 1,
                _ => {}
            }
        }
        assert_eq!(open, 0, "every mark is closed");
        assert_eq!(ids, (0..ids.len() as i64).collect::<Vec<_>>());
    }
    fn walk(pdf: &Document, e: &Dictionary, depth: usize, out: &mut Vec<String>) {
        let kids = match e.get(b"K") {
            Ok(Object::Array(a)) => a.clone(),
            Ok(o) => vec![o.clone()],
            Err(_) => vec![],
        };
        let marks = kids.iter().filter(|k| k.as_reference().is_err()).count();
        if let Ok(s) = e.get(b"S").and_then(Object::as_name) {
            let alt = e.get(b"Alt").ok().map(|a| {
                let text = lopdf::decode_text_string(a).unwrap();
                format!(" {text:?}")
            });
            let s = String::from_utf8_lossy(s);
            out.push(format!("{depth}:{s}{} {marks}", alt.unwrap_or_default()));
        }
        for k in kids.iter().filter_map(|k| k.as_reference().ok()) {
            walk(pdf, pdf.get_dictionary(k).unwrap(), depth + 1, out);
        }
    }
    let root = pdf.catalog().unwrap().get(b"StructTreeRoot").unwrap();
    let root = pdf.get_dictionary(root.as_reference().unwrap()).unwrap();
    let mut out = Vec::new();
    walk(&pdf, root, 0, &mut out);
    out
}

#[test]
fn a_tagged_pdf_makes_figures_of_items_with_a_text() {
    let mut m = load();
    set(&mut m, rect("a"), "A mill");
    assert_eq!(
        structure(&m),
        [
            "1:Document 0",
            "2:Article 0",
            "3:Story 0",
            "4:_No_paragraph_style_ 1",
            "4:_No_paragraph_style_ 0",
            "5:Figure \"A seal\" 1",
            "3:Figure \"A mill\" 1",
            "3:Figure \"Two\\nsquares\" 1",
            "3:Figure \"Labelled\" 1",
        ]
    );
}
