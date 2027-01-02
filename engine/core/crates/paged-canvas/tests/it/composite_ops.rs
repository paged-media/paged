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

//! Engine ADR 1529 — the composite operations: each reads the document when
//! it applies, and is one undo step or none.

use crate::item_sets::{once, package, refusal, steps, unchanged};
use paged_canvas::channel::Mutation;
use paged_canvas::{CanvasModel, ElementId, PageId};
use paged_mutate::{FieldDef, ItemPolicy, TemplateFieldKind, Value};
use paged_wire::composite_ops::*;
use paged_wire::{Address, TextCellAddr};

const PALETTE: &str = r#"
  <Color Self="Color/r" Name="r" Space="RGB" ColorValue="255 0 0"/>
  <Color Self="Color/g" Name="g" Space="RGB" ColorValue="0 255 0"/>
  <Color Self="Color/b" Name="b" Space="RGB" ColorValue="0 0 255"/>
  <ColorGroup Self="ColorGroup/one" Name="One" ColorGroupSwatches="Color/r Color/g"/>
  <ColorGroup Self="ColorGroup/two" Name="Two" ColorGroupSwatches="Color/b"/>"#;

const MASTERS: [&str; 3] = [
    r#"<MasterSpread Self="A" Name="A-Master" PageCount="1"><Page Self="Ap" GeometricBounds="0 0 600 400"/></MasterSpread>"#,
    r#"<MasterSpread Self="B" Name="B-Master" PageCount="1"><Page Self="Bp" GeometricBounds="0 0 600 400" AppliedMaster="A"/></MasterSpread>"#,
    r#"<MasterSpread Self="C" Name="C-Master" PageCount="1"><Page Self="Cp" GeometricBounds="0 0 600 400"/></MasterSpread>"#,
];

const SPREADS: [&str; 2] = [
    r#"<Spread Self="s1" PageCount="1">
    <Page Self="p1" GeometricBounds="0 0 600 400" AppliedMaster="A">
      <MarginPreference Top="20" Bottom="40" Left="30" Right="50" ColumnCount="1" ColumnGutter="12"/>
    </Page>
    <TextFrame Self="t" ParentStory="st" GeometricBounds="0 0 300 300" ItemTransform="1 0 0 1 30 20"/>
    <Rectangle Self="a" GeometricBounds="0 0 100 100" ItemTransform="1 0 0 1 30 400"/>
    <Rectangle Self="b" GeometricBounds="0 0 100 100" ItemTransform="1 0 0 1 60 420"/>
    <Oval Self="o" GeometricBounds="0 0 100 100" ItemTransform="1 0 0 1 80 430"/>
    <Rectangle Self="k" GeometricBounds="0 0 60 60" ItemTransform="1 0 0 1 300 500">
      <Rectangle Self="n1" GeometricBounds="0 0 30 30" ItemTransform="1 0 0 1 5 5"/>
      <Rectangle Self="n2" GeometricBounds="0 0 20 20" ItemTransform="1 0 0 1 9 9"/>
    </Rectangle>
    <GraphicLine Self="w" GeometricBounds="0 0 10 10" ItemTransform="1 0 0 1 10 10"/>
  </Spread>"#,
    r#"<Spread Self="s2" PageCount="1"><Page Self="p2" GeometricBounds="0 0 500 300"/>
    <Polygon Self="q" ItemTransform="1 0 0 1 30 400"><Properties><PathGeometry><GeometryPathType PathOpen="false"><PathPointArray>
      <PathPointType Anchor="0 0" LeftDirection="0 0" RightDirection="0 0"/>
      <PathPointType Anchor="100 0" LeftDirection="100 0" RightDirection="100 0"/>
      <PathPointType Anchor="100 100" LeftDirection="100 100" RightDirection="100 100"/>
      <PathPointType Anchor="0 100" LeftDirection="0 100" RightDirection="0 100"/>
    </PathPointArray></GeometryPathType></PathGeometry></Properties></Polygon>
  </Spread>"#,
];

/// A paragraph with a bold run, then a table of two rows and three columns.
fn story() -> String {
    let cell = |col: u32, row: u32, text: &str| {
        format!(
            r#"<Cell Self="c{col}{row}" Name="{col}:{row}" RowSpan="1" ColumnSpan="1" FillColor="Color/r"><ParagraphStyleRange><CharacterStyleRange><Content>{text}</Content></CharacterStyleRange></ParagraphStyleRange></Cell>"#
        )
    };
    let cells: String = [
        (0, 0, "é"),
        (1, 0, "two"),
        (2, 0, ""),
        (0, 1, "four"),
        (1, 1, "five"),
        (2, 1, "six"),
    ]
    .map(|(c, r, t)| cell(c, r, t))
    .concat();
    format!(
        r#"<Story Self="st"><ParagraphStyleRange Justification="CenterAlign"><CharacterStyleRange><Content>Plain </Content></CharacterStyleRange><CharacterStyleRange PointSize="20" FillColor="Color/g"><Content>big</Content></CharacterStyleRange><CharacterStyleRange><Br/>
    <Table Self="tb" HeaderRowCount="0" FooterRowCount="0" BodyRowCount="2" ColumnCount="3">
      <Row Self="r0" Name="0" SingleRowHeight="20"/><Row Self="r1" Name="1" SingleRowHeight="20"/>
      <Column Self="cl0" Name="0" SingleColumnWidth="30"/><Column Self="cl1" Name="1" SingleColumnWidth="60"/><Column Self="cl2" Name="2" SingleColumnWidth="90"/>
      {cells}
    </Table></CharacterStyleRange></ParagraphStyleRange></Story>"#
    )
}

fn load() -> CanvasModel {
    package(&[
        ("Graphic", "Resources/Graphic.xml", PALETTE),
        ("MasterSpread", "MasterSpreads/A.xml", MASTERS[0]),
        ("MasterSpread", "MasterSpreads/B.xml", MASTERS[1]),
        ("MasterSpread", "MasterSpreads/C.xml", MASTERS[2]),
        ("Spread", "Spreads/1.xml", SPREADS[0]),
        ("Spread", "Spreads/2.xml", SPREADS[1]),
        ("Story", "Stories/st.xml", &story()),
    ])
}

/// Marking a template's fields is an author's (engine ADR 1002).
fn as_author(m: &mut CanvasModel) {
    m.set_session_policy(paged_template::SessionPolicy {
        role: paged_template::Role::Author,
        overrides: vec![],
    });
}

fn rect(id: &str) -> ElementId {
    ElementId::Rectangle(id.into())
}

/// The second spread's polygon: an upright square of 100 pt. A box keeps no
/// path of its own.
fn square() -> ElementId {
    ElementId::Polygon("q".into())
}

fn get(m: &CanvasModel, address: &str, path: &str) -> Value {
    let address = Address::parse(address).expect("an address");
    let target = m.target_of(&address).expect("names something");
    m.get_property(&target, path)
        .unwrap_or_else(|e| panic!("{address:?}.{path}: {e:?}"))
}

fn text_of(m: &CanvasModel, row: u32, col: u32) -> String {
    m.cell_text("tb", row, col).expect("a cell").1
}

fn merge(rows: u32, columns: u32, keep: MergedText) -> Mutation {
    Mutation::MergeCells(MergeCells {
        table_id: "tb".into(),
        row: 0,
        col: 0,
        rows,
        columns,
        keep,
    })
}

#[test]
fn merged_cells_keep_every_text_or_the_first() {
    let mut m = load();
    once(&mut m, merge(2, 3, MergedText::All));
    // An empty cell adds no paragraph, and "é" is two bytes long.
    assert_eq!(text_of(&m, 0, 0), "é\ntwo\nfour\nfive\nsix");
    assert_eq!(text_of(&m, 1, 1), "");
    let mut m = load();
    once(&mut m, merge(1, 2, MergedText::First));
    assert_eq!(
        (text_of(&m, 0, 0), text_of(&m, 0, 1)),
        ("é".into(), "two".into())
    );
    let mut m = load();
    let why = refusal(&mut m, merge(3, 1, MergedText::All));
    assert!(why.contains("not all in the table"), "{why}");
    refusal(&mut m, merge(0, 1, MergedText::All));
    refusal(&mut m, merge(u32::MAX, u32::MAX, MergedText::All));
}

#[test]
fn columns_take_their_mean_width() {
    let mut m = load();
    let op = Mutation::DistributeColumns {
        table_id: "tb".into(),
    };
    once(&mut m, op.clone());
    for col in 0..3 {
        let width = get(&m, "table:tb", &format!("columns[{col}].width"));
        assert_eq!(width, Value::Length(Some(60.0)));
    }
    unchanged(&mut m, op);
}

#[test]
fn a_cell_style_takes_a_cells_formatting() {
    let mut m = load();
    let from = "cell:tb/0,0";
    once(
        &mut m,
        Mutation::CreateCellStyleFrom(CreateCellStyleFrom {
            cell: from.into(),
            name: "Red".into(),
            apply_to: vec!["cell:tb/1,1".into()],
        }),
    );
    let Value::Text(style) = get(&m, "cell:tb/1,1", "appliedCellStyle") else {
        panic!("no style applied")
    };
    let of = |path| get(&m, &format!("style:cell/{style}"), path);
    assert_eq!(of("cellFillColor"), Value::ColorRef(Some("Color/r".into())));
    // Only the cells asked for take it.
    assert_eq!(
        get(&m, from, "appliedCellStyle"),
        get(&load(), from, "appliedCellStyle")
    );
}

#[test]
fn guides_stand_on_both_edges_of_a_gutter() {
    let grid = |fit, gutter| {
        Mutation::CreateGuides(CreateGuides {
            page: PageId("p1".into()),
            rows: 0,
            row_gutter: 0.0,
            columns: 2,
            column_gutter: gutter,
            fit,
        })
    };
    let at = |m: &CanvasModel| -> Vec<f32> {
        let guides = &m.scene().spreads[0].spread.guides;
        guides.iter().map(|g| g.location).collect()
    };
    let mut m = load();
    once(&mut m, grid(GuideFit::Margins, 12.0));
    // 320 between the margins: 154, the gutter, 154.
    assert_eq!(at(&m), [184.0, 196.0]);
    let mut m = load();
    once(&mut m, grid(GuideFit::Page, 0.0));
    assert_eq!(at(&m), [200.0]);
    refusal(&mut m, grid(GuideFit::Page, 400.0));
}

#[test]
fn a_guide_moves_to_another_page_and_a_locked_one_stays() {
    let mut m = load();
    m.apply_mutation(&Mutation::CreateGuides(CreateGuides {
        page: PageId("p1".into()),
        rows: 2,
        row_gutter: 0.0,
        columns: 1,
        column_gutter: 0.0,
        fit: GuideFit::Page,
    }))
    .expect("a guide");
    let to = |page: &str| Mutation::MoveGuide {
        guide_id: "Guide/s1/0".into(),
        position: 77.0,
        page: Some(PageId(page.into())),
    };
    let guides = |m: &CanvasModel| {
        [0, 1].map(|i| {
            let g = &m.scene().spreads[i].spread.guides;
            g.iter().map(|g| g.location).collect::<Vec<_>>()
        })
    };
    let mut same = load();
    same.apply_mutation(&Mutation::CreateGuides(CreateGuides {
        page: PageId("p1".into()),
        rows: 2,
        row_gutter: 0.0,
        columns: 1,
        column_gutter: 0.0,
        fit: GuideFit::Page,
    }))
    .expect("a guide");
    once(&mut same, to("p1"));
    assert_eq!(guides(&same), [vec![77.0], vec![]]);
    once(&mut m, to("p2"));
    assert_eq!(guides(&m), [vec![], vec![77.0]]);
    m.undo().expect("undoes");
    m.apply_mutation(&Mutation::SetGuideLocked {
        guide_id: "Guide/s1/0".into(),
        locked: true,
    })
    .expect("locks");
    assert!(refusal(&mut m, to("p2")).contains("locked"));
}

fn members(m: &CanvasModel) -> Vec<(String, Vec<String>)> {
    let groups = m.scene().palette.color_groups.values();
    groups
        .map(|g| (g.name.clone().unwrap_or_default(), g.members.clone()))
        .collect()
}

#[test]
fn a_swatch_is_in_one_group() {
    let to = |group: Option<&str>, new: Option<&str>| {
        Mutation::MoveSwatchesToGroup(MoveSwatchesToGroup {
            swatches: vec!["Color/g".into(), "Color/b".into()],
            group: group.map(Into::into),
            new_group: new.map(Into::into),
        })
    };
    let named = |m: &CanvasModel, name: &str| {
        let found = members(m).into_iter().find(|(n, _)| n == name);
        found.expect("the group").1
    };
    let mut m = load();
    once(&mut m, to(Some("ColorGroup/two"), None));
    assert_eq!(named(&m, "One"), ["Color/r"]);
    assert_eq!(named(&m, "Two"), ["Color/b", "Color/g"]);
    unchanged(&mut m, to(Some("ColorGroup/two"), None));
    once(&mut m, to(None, Some("New")));
    assert_eq!(named(&m, "New"), ["Color/g", "Color/b"]);
    assert!(named(&m, "Two").is_empty());
    once(&mut m, to(None, None));
    assert!(named(&m, "New").is_empty());
    refusal(&mut m, to(Some("ColorGroup/none"), None));
    refusal(&mut m, to(Some("ColorGroup/two"), Some("New")));
}

#[test]
fn a_master_is_replaced_wherever_it_is_used() {
    let replace = |with: Option<&str>, delete| {
        Mutation::ReplaceMaster(ReplaceMaster {
            master: "A".into(),
            with: with.map(Into::into),
            delete,
        })
    };
    let applied = |m: &CanvasModel| {
        let page = |p: &paged_model::Page| p.applied_master.clone();
        let doc = m.scene();
        (
            page(&doc.spreads[0].spread.pages[0]),
            page(&doc.master_spreads["B"].spread.pages[0]),
        )
    };
    let mut m = load();
    assert!(refusal(&mut m, replace(Some("B"), true)).contains("based on"));
    refusal(&mut m, replace(Some("none"), false));
    once(&mut m, replace(Some("C"), true));
    assert_eq!(applied(&m), (Some("C".into()), Some("C".into())));
    assert!(!m.scene().master_spreads.contains_key("A"));
    let mut m = load();
    once(&mut m, replace(None, false));
    assert_eq!(applied(&m), (None, None));
    unchanged(&mut m, replace(None, false));
}

/// The items on the first spread, back to front.
fn order(m: &CanvasModel) -> Vec<String> {
    use paged_model::FrameRef::*;
    let s = &m.scene().spreads[0].spread;
    let id = |r: &paged_model::FrameRef| match *r {
        TextFrame(i) => s.text_frames[i].self_id.clone(),
        Rectangle(i) => s.rectangles[i].self_id.clone(),
        Oval(i) => s.ovals[i].self_id.clone(),
        GraphicLine(i) => s.graphic_lines[i].self_id.clone(),
        Polygon(i) => s.polygons[i].self_id.clone(),
        Group(i) => s.groups[i].self_id.clone(),
        Instance(i) => s.instances[i].self_id.clone(),
    };
    s.frames_in_order.iter().filter_map(id).collect()
}

#[test]
fn the_top_item_clips_and_a_release_leaves_what_was_clipped() {
    let mut m = load();
    let before = order(&m);
    let make = |items: &[ElementId]| Mutation::MakeClippingMask {
        items: items.to_vec(),
    };
    let oval = ElementId::Oval("o".into());
    once(&mut m, make(&[oval.clone(), rect("a"), rect("b")]));
    let group = &m.scene().spreads[0].spread.groups[0];
    assert!(group.clip);
    let clipped = order(&m).len();
    assert_eq!(clipped, before.len() - 2);
    // Named by one of its members.
    let release = |items: &[ElementId]| Mutation::ReleaseClippingMask {
        items: items.to_vec(),
    };
    once(&mut m, release(&[rect("a")]));
    assert_eq!(order(&m), before);
    refusal(&mut m, make(&[rect("a")]));
    let line = ElementId::GraphicLine("w".into());
    refusal(&mut m, make(&[rect("a"), line]));
    refusal(&mut m, release(&[rect("a")]));
}

#[test]
fn what_was_pasted_in_comes_out_right_behind_its_frame() {
    let mut m = load();
    // A clipping mask released with it takes its place in the order last.
    m.apply_mutation(&Mutation::MakeClippingMask {
        items: vec![rect("a"), rect("b")],
    })
    .expect("a mask");
    once(
        &mut m,
        Mutation::ReleaseClippingMask {
            items: vec![rect("k"), rect("b")],
        },
    );
    assert_eq!(order(&m), ["t", "a", "b", "o", "n1", "n2", "k", "w"]);
}

#[test]
fn overrides_go_and_the_styles_show() {
    let mut m = load();
    let clear = |address: &str| Mutation::ClearOverrides {
        address: address.into(),
    };
    let range = "storyRange:st@0..9";
    once(&mut m, clear(range));
    unchanged(&mut m, clear(range));
    let runs = &m.scene().stories[0].story.paragraphs[0].runs;
    assert!(runs.iter().all(|r| r.point_size.is_none()));
    assert_eq!(m.scene().stories[0].story.paragraphs[0].justification, None);
    refusal(&mut m, clear("storyRange:none@0..9"));
}

#[test]
fn a_live_star_keeps_its_points_and_inset() {
    let mut m = load();
    let star = |bounds| {
        Mutation::InsertPolygon(InsertPolygon {
            page_id: PageId("p1".into()),
            bounds,
            sides: 5,
            star_inset: 40.0,
        })
    };
    let before = steps(&m);
    let made = m.apply_mutation(&star([100.0, 100.0, 200.0, 200.0]));
    let Some(ElementId::Polygon(id)) = made.expect("applies").created_id else {
        panic!("no polygon")
    };
    assert_eq!(steps(&m), before + 1);
    let of = |path| get(&m, &format!("polygon:{id}"), path);
    assert_eq!(of("frameShapeSides"), Value::Length(Some(5.0)));
    assert_eq!(of("frameShapeStarInset"), Value::Length(Some(40.0)));
    refusal(&mut m, star([200.0, 100.0, 100.0, 200.0]));
}

#[test]
fn anchors_move_on_the_page_whatever_the_path_is_turned_by() {
    let mut m = load();
    m.apply_mutation(&Mutation::MoveFrame {
        frame_id: "q".into(),
        transform: [0.0, 1.0, -1.0, 0.0, 200.0, 100.0],
    })
    .expect("turns");
    let edit = |anchors: &[u32], edit| {
        Mutation::EditAnchors(EditAnchors {
            item: square(),
            anchors: anchors.to_vec(),
            edit,
        })
    };
    let on_page = |m: &CanvasModel| -> Vec<[f32; 2]> {
        let path = m.path_anchors(&square()).expect("a path");
        let [a, b, c, d, x, y] = path.item_transform.expect("turned");
        let to = |[px, py]: [f32; 2]| [a * px + c * py + x, b * px + d * py + y];
        path.anchors.iter().map(|p| to(p.anchor)).collect()
    };
    let before = on_page(&m);
    once(&mut m, edit(&[1, 0, 1], AnchorEdit::Move([10.0, 5.0])));
    let after = on_page(&m);
    for i in 0..4 {
        let by = if i < 2 { [10.0, 5.0] } else { [0.0, 0.0] };
        for k in 0..2 {
            assert!(
                (after[i][k] - before[i][k] - by[k]).abs() < 1e-3,
                "{after:?}"
            );
        }
    }
    once(
        &mut m,
        edit(&[0, 1, 2], AnchorEdit::LineUp(LineUp::Horizontal)),
    );
    let lined = on_page(&m);
    assert!((lined[0][1] - lined[2][1]).abs() < 1e-3 && (lined[0][1] - lined[1][1]).abs() < 1e-3);
    once(&mut m, edit(&[0, 2], AnchorEdit::Remove));
    assert_eq!(on_page(&m).len(), 2);
    assert!(refusal(&mut m, edit(&[9], AnchorEdit::Smooth(true))).contains("no anchor 9"));
    unchanged(&mut m, edit(&[0], AnchorEdit::Move([0.0, 0.0])));
}

#[test]
fn artboards_stand_in_a_grid_and_keep_their_items_in_place() {
    let mut m = load();
    let start = m.page_origins_pt()[0];
    once(
        &mut m,
        Mutation::ArrangeArtboards(ArrangeArtboards {
            columns: 2,
            spacing: 20.0,
        }),
    );
    let at = m.page_origins_pt();
    assert_eq!(at, [start, (start.0 + 420.0, start.1)]);
    let (x, y) = at[0];
    let place = |m: &CanvasModel| {
        let g = m.element_geometry(&[rect("a")]).remove(0);
        let t = g.item_transform.expect("placed");
        let (ox, oy) = m.page_origins_pt()[0];
        [t[4] + ox, t[5] + oy]
    };
    let before = place(&m);
    let op = Mutation::ResizeArtboard(ResizeArtboard {
        page: PageId("p1".into()),
        rect: [x - 30.0, y - 10.0, 500.0, 700.0],
    });
    once(&mut m, op.clone());
    assert_eq!(m.page_origins_pt()[0], (x - 30.0, y - 10.0));
    let b = m.scene().spreads[0].spread.pages[0].bounds;
    assert_eq!((b.width(), b.height()), (500.0, 700.0));
    assert_eq!(place(&m), before);
    unchanged(&mut m, op);
}

#[test]
fn an_artboard_has_a_name_that_goes_where_it_goes() {
    let mut m = load();
    let names = |m: &CanvasModel| -> Vec<String> {
        let read = |p: paged_canvas::channel::PageSummary| {
            let label = p.plugin_metadata.into_iter().next();
            label.map_or(String::new(), |l| l.value)
        };
        m.pages().into_iter().map(read).collect()
    };
    let name = |name: Option<&str>| {
        Mutation::NameArtboard(NameArtboard {
            page: PageId("p2".into()),
            name: name.map(Into::into),
        })
    };
    once(&mut m, name(Some(" Cover ")));
    let cover = r#"{"data":{"name":"Cover"},"v":1}"#;
    assert_eq!(names(&m)[1], cover);
    unchanged(&mut m, name(Some("Cover")));
    m.apply_mutation(&Mutation::DuplicatePage {
        page: PageId("p2".into()),
    })
    .expect("duplicate");
    assert_eq!(names(&m)[1..3], [cover, cover]);
    once(&mut m, name(Some("")));
    assert_eq!(names(&m)[1..3], ["", cover]);
    unchanged(&mut m, name(None));
}

#[test]
fn an_artboard_is_added_beside_the_others_and_ordered_without_moving() {
    let mut m = load();
    let order = |m: &CanvasModel| -> Vec<String> { m.page_ids().map(|p| p.0.clone()).collect() };
    let places = |m: &CanvasModel| -> std::collections::BTreeMap<String, (f32, f32)> {
        m.page_ids()
            .map(|p| p.0.clone())
            .zip(m.page_origins_pt())
            .collect()
    };
    let (x, y) = m.page_origins_pt()[0];
    let b = m.scene().spreads[0].spread.pages[0].bounds;
    let second = m.page_origins_pt()[1];

    let add = |after: Option<&str>, size, at| {
        Mutation::AddArtboard(AddArtboard {
            after: after.map(|p| PageId(p.into())),
            size,
            at,
            name: Some("Übersicht".into()),
        })
    };
    once(&mut m, add(Some("p1"), None, None));
    let ids = order(&m);
    assert_eq!([&ids[0], &ids[2]], ["p1", "p2"]);
    let added = ids[1].clone();
    assert_eq!(places(&m)[&added], (x + b.width() + 72.0, y));
    assert_eq!(
        places(&m)["p2"],
        second,
        "the board after it stays where it was"
    );
    let label = &m.pages()[1].plugin_metadata[0].value;
    assert!(label.contains(r"\u00dcbersicht"), "{label}");

    // Where a board stands already, the next one goes past it.
    once(&mut m, add(Some("p1"), Some([50.0, 60.0]), None));
    let small = order(&m)[1].clone();
    assert_eq!(places(&m)[&small], (x + 2.0 * (b.width() + 72.0), y));
    let page = m.scene().spreads[1].spread.pages[0].bounds;
    assert_eq!((page.width(), page.height()), (50.0, 60.0));
    once(&mut m, add(None, None, Some([-900.0, 40.0])));
    let last = order(&m)[4].clone();
    assert_eq!(places(&m)[&last], (-900.0, 40.0));
    assert!(refusal(&mut m, add(Some("none"), None, None)).contains("no page none"));
    assert!(refusal(&mut m, add(None, Some([0.0, 10.0]), None)).contains("above 0"));

    let before = places(&m);
    let put = |page: &str, after: Option<&str>| {
        Mutation::OrderArtboard(OrderArtboard {
            page: PageId(page.into()),
            after: after.map(|p| PageId(p.into())),
        })
    };
    once(&mut m, put("p2", None));
    assert_eq!(order(&m)[..2], ["p2", "p1"]);
    assert_eq!(places(&m), before);
    once(&mut m, put("p2", Some(&last)));
    assert_eq!(order(&m)[4], "p2");
    assert_eq!(places(&m), before);
    unchanged(&mut m, put("p2", Some(&last)));
    unchanged(&mut m, put("p2", Some("p2")));
    assert!(refusal(&mut m, put("none", None)).contains("no page none"));
}

#[test]
fn a_template_field_brings_its_name_and_tag_and_takes_them_away() {
    let mut m = load();
    as_author(&mut m);
    let field = FieldDef {
        required: true,
        ..FieldDef::new("Unit price", TemplateFieldKind::Text)
    };
    let set = |policy| {
        Mutation::SetTemplateField(SetTemplateField {
            item: ElementId::TextFrame("t".into()),
            policy,
        })
    };
    let policy = ItemPolicy {
        field: Some(field),
        ..ItemPolicy::default()
    };
    once(&mut m, set(Some(policy)));
    assert_eq!(
        get(&m, "textFrame:t", "itemName"),
        Value::Text("Unit price".into())
    );
    let tags = |m: &CanvasModel| serde_json::to_string(&m.scene().designmap.xml_root).unwrap();
    assert!(tags(&m).contains("Unit_price"), "{}", tags(&m));
    once(&mut m, set(None));
    assert!(!tags(&m).contains("Unit_price"), "{}", tags(&m));
}

#[test]
fn alternates_show_the_first_and_hide_the_rest() {
    let mut m = load();
    as_author(&mut m);
    let op = |items: &[&str]| {
        Mutation::MakeAlternates(MakeAlternates {
            items: items.iter().map(|i| rect(i)).collect(),
            field: "badge".into(),
        })
    };
    once(&mut m, op(&["a", "b"]));
    let shown = |id| get(&m, &format!("rectangle:{id}"), "elementVisible");
    assert_eq!(
        [shown("a"), shown("b")],
        [Value::Bool(true), Value::Bool(false)]
    );
    assert_eq!(
        get(&m, "rectangle:b", "itemName"),
        Value::Text("badge-2".into())
    );
    let labels = &m.scene().designmap.labels;
    let policy = labels.iter().find(|(k, _)| k == "x-paged:template");
    let policy = &policy.expect("the document's policy").1;
    assert!(
        policy.contains(r#""members":["badge-1","badge-2"]"#),
        "{policy}"
    );
    refusal(&mut m, op(&["a"]));
}

#[test]
fn a_composite_in_a_batch_sees_what_came_before_it() {
    let mut m = load();
    let grid = Mutation::DistributeColumns {
        table_id: "tb".into(),
    };
    let wide = Mutation::SetColumnWidth {
        story_id: "st".into(),
        table_id: "tb".into(),
        col: 0,
        width: Some(120.0),
    };
    once(
        &mut m,
        Mutation::Batch {
            ops: vec![wide, grid],
            label: None,
        },
    );
    assert_eq!(
        get(&m, "table:tb", "columns[2].width"),
        Value::Length(Some(90.0))
    );
}

fn cut(point: [f32; 2], tolerance: f32) -> Mutation {
    Mutation::CutPathAt(CutPathAt {
        item: square(),
        point,
        page: None,
        tolerance: Some(tolerance),
    })
}

/// The contours of `item`'s path: each one's anchors, on the page, and
/// whether it is open.
fn contours(m: &CanvasModel, item: &ElementId) -> Vec<(Vec<[f32; 2]>, bool)> {
    let path = m.path_anchors(item).expect("a path");
    let [a, b, c, d, x, y] = path.item_transform.expect("placed");
    let mut starts: Vec<usize> = path.subpath_starts.iter().map(|s| *s as usize).collect();
    if starts.is_empty() {
        starts.push(0);
    }
    let ends = starts[1..].iter().copied().chain([path.anchors.len()]);
    let spans: Vec<_> = starts.iter().copied().zip(ends).collect();
    spans
        .into_iter()
        .enumerate()
        .map(|(k, (from, to))| {
            let on_page = |p: &[f32; 2]| [a * p[0] + c * p[1] + x, b * p[0] + d * p[1] + y];
            let points = path.anchors[from..to]
                .iter()
                .map(|p| on_page(&p.anchor))
                .collect();
            (points, path.subpath_open.get(k).copied().unwrap_or(false))
        })
        .collect()
}

#[test]
fn a_path_is_cut_where_a_point_lies_on_it() {
    // The square runs from (30, 400) to (130, 500).
    let mut m = load();
    // Beside the top edge, on the edge that closes the path, and an anchor.
    for (point, at) in [
        ([70.0, 401.0], [70.0, 400.0]),
        ([31.0, 450.0], [30.0, 450.0]),
        ([131.0, 401.0], [130.0, 400.0]),
    ] {
        let query = paged_canvas::lookup::LookupQuery::PathCut {
            cut: match cut(point, 2.0) {
                Mutation::CutPathAt(c) => c,
                _ => unreachable!(),
            },
        };
        let answer = m.lookup(&query);
        once(&mut m, cut(point, 2.0));
        let open = contours(&m, &square());
        let [(points, true)] = &open[..] else {
            panic!("one open path: {open:?}");
        };
        let ends = [points[0], points[points.len() - 1]];
        for end in ends {
            assert!((end[0] - at[0]).abs() < 0.01, "{end:?} {at:?}");
            assert!((end[1] - at[1]).abs() < 0.01, "{end:?} {at:?}");
        }
        let paged_canvas::lookup::LookupAnswer::PathCut(Some(seen)) = answer else {
            panic!("{answer:?}");
        };
        assert!((seen[0] - at[0]).abs() < 0.01 && (seen[1] - at[1]).abs() < 0.01);
        m.undo().expect("an undo");
    }
    // An open one becomes two; its end cannot be cut.
    m.apply_mutation(&cut([70.0, 400.0], 1.0)).unwrap();
    m.apply_mutation(&cut([130.0, 450.0], 1.0)).unwrap();
    let two = contours(&m, &square());
    assert_eq!(two.len(), 2, "{two:?}");
    assert!(two.iter().all(|(_, open)| *open));
    assert!(refusal(&mut m, cut([70.0, 400.0], 1.0)).contains("an end of the path"));
    assert!(refusal(&mut m, cut([80.0, 450.0], 5.0)).contains("not on its path"));
    let oval = Mutation::CutPathAt(CutPathAt {
        item: ElementId::Oval("o".into()),
        point: [80.0, 480.0],
        page: None,
        tolerance: None,
    });
    assert!(refusal(&mut m, oval).contains("can be cut"));
}

#[test]
fn a_barcode_is_a_group_of_black_shapes_centred_on_the_page() {
    let mut m = load();
    let barcode = |symbology: &str, data: &str, center| {
        Mutation::InsertBarcode(InsertBarcode {
            page_id: PageId("p1".into()),
            symbology: symbology.into(),
            data: data.into(),
            quiet_zone: None,
            width: None,
            height: None,
            center,
        })
    };
    let ean = barcode("ean13", "4006381333931", None);
    once(&mut m, ean.clone());
    m.undo().expect("an undo");
    let created = m.apply_mutation(&ean).expect("applies").created_id;
    let Some(group @ ElementId::Group(_)) = created else {
        panic!("a group: {created:?}");
    };
    let g = m.element_geometry(&[group]).remove(0);
    let [t, l, b, r] = g.bounds;
    let [.., x, y] = g.item_transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    // 72 high in the middle of a 400 x 600 page; the quiet zones are empty.
    assert_eq!((t + y, b + y), (264.0, 336.0));
    assert!(l + x > 125.0 && r + x < 275.0, "{l} {r} {x}");
    let spread = &m.scene().spreads[0].spread;
    let black = |p: &&paged_model::Polygon| p.fill_color.as_deref() == Some("Color/Black");
    let bars: Vec<_> = spread.polygons.iter().filter(black).collect();
    // An EAN-13 has thirty bars; none is outlined.
    assert_eq!(bars.len(), 30);
    assert!(bars
        .iter()
        .all(|p| p.stroke_color.as_deref() == Some("Swatch/None")));
    assert!(refusal(&mut m, barcode("ean13", "12", None)).contains("insertBarcode"));
    assert!(refusal(&mut m, barcode("aztec", "12", None)).contains("ean13, upca, code128 or qr"));
}

#[test]
fn a_style_takes_what_a_text_shows() {
    let mut m = load();
    // Two paragraphs, "Plain " and "big"; the first is styled below.
    m.apply_mutation(&Mutation::InsertText {
        story_id: "st".into(),
        offset: 6,
        text: "\n".into(),
        cell: None,
    })
    .unwrap();
    let text = "storyRange:st@0..3";
    let set = |m: &mut CanvasModel, address: &str, path: &str, value| {
        m.apply_mutation(&Mutation::Set {
            address: Address::parse(address).unwrap(),
            path: path.into(),
            value,
        })
        .unwrap();
    };
    m.apply_mutation(&Mutation::CreateParagraphStyle {
        self_id: Some("ParagraphStyle/body".into()),
        name: Some("Body".into()),
        based_on: None,
    })
    .unwrap();
    let body = "style:paragraph/ParagraphStyle/body";
    set(&mut m, body, "characterFontSize", Value::Length(Some(10.0)));
    let centered = Value::Text("CenterAlign".into());
    set(&mut m, body, "paragraphJustification", centered);
    set(
        &mut m,
        text,
        "appliedParagraphStyle",
        Value::Text("ParagraphStyle/body".into()),
    );
    let redefine = || {
        Mutation::RedefineStyle(RedefineStyle {
            text: text.into(),
            style: None,
        })
    };
    // The text follows its style: there is nothing to take.
    unchanged(&mut m, redefine());
    set(&mut m, text, "characterFontSize", Value::Length(Some(13.0)));
    set(
        &mut m,
        text,
        "paragraphSpaceBefore",
        Value::Length(Some(6.0)),
    );
    let lead = Mutation::CreateParagraphStyleFrom(CreateParagraphStyleFrom {
        text: text.into(),
        name: "Lead".into(),
        apply: true,
    });
    once(&mut m, lead.clone());
    let created = get(&m, text, "appliedParagraphStyle");
    let Value::Text(id) = &created else {
        panic!("{created:?}");
    };
    let new = format!("style:paragraph/{id}");
    assert_eq!(get(&m, &new, "name"), Value::Text("Lead".into()));
    assert_eq!(
        get(&m, &new, "characterFontSize"),
        Value::Length(Some(13.0))
    );
    m.undo().expect("an undo");

    once(&mut m, redefine());
    assert_eq!(
        [
            get(&m, body, "characterFontSize"),
            get(&m, body, "paragraphSpaceBefore")
        ],
        [Value::Length(Some(13.0)), Value::Length(Some(6.0))]
    );
    unchanged(&mut m, redefine());
    let other = |text: &str, style: Option<&str>| {
        Mutation::RedefineStyle(RedefineStyle {
            text: text.into(),
            style: style.map(str::to_string),
        })
    };
    // Paragraphs in two styles: a new one is based on the first's.
    let all = "storyRange:st@0..9".to_string();
    assert!(refusal(&mut m, other(&all, None)).contains("more than one paragraph style"));
    let from_all = CreateParagraphStyleFrom {
        text: all,
        name: "Both".into(),
        apply: false,
    };
    once(&mut m, Mutation::CreateParagraphStyleFrom(from_all));
    let both = m
        .scene()
        .styles
        .paragraph_styles
        .values()
        .find(|s| s.name.as_deref() == Some("Both"));
    let based_on = both.and_then(|s| s.based_on.as_deref());
    assert_eq!(based_on, Some("ParagraphStyle/body"));
    assert!(refusal(&mut m, other("textFrame:t", None)).contains("not a text range"));
    assert!(refusal(&mut m, other(text, Some("swatch:r"))).contains("not a paragraph style"));
}

/// Engine ADR 1530: which characters and which paragraphs a property goes on.
#[test]
fn text_takes_formatting_where_a_selection_or_a_caret_is() {
    let mut m = load();
    // "Plain " and "big" are two paragraphs now.
    m.apply_mutation(&Mutation::InsertText {
        story_id: "st".into(),
        offset: 6,
        text: "\n".into(),
        cell: None,
    })
    .unwrap();
    let write = |path: &str, value: Value, extent| TextWrite {
        path: path.into(),
        value,
        extent,
    };
    let size = |pt| write("characterFontSize", Value::Length(Some(pt)), None);
    let format = |at: [u32; 2], cell: Option<[u32; 2]>, writes: &[TextWrite]| {
        Mutation::FormatText(FormatText {
            story_id: "st".into(),
            start: at[0],
            end: at[1],
            cell: cell.map(|[row, col]| TextCellAddr {
                table_id: "tb".into(),
                row,
                col,
            }),
            writes: writes.to_vec(),
        })
    };
    let pt = |m: &CanvasModel, at: &str| {
        let Value::Length(pt) = get(m, &format!("storyRange:st@{at}"), "characterFontSize") else {
            panic!("no size at {at}");
        };
        pt.unwrap_or_default()
    };
    let align = |m: &CanvasModel, at: &str| {
        get(m, &format!("storyRange:st@{at}"), "paragraphJustification")
    };

    // A caret in "Plain": its word, and its paragraph alone.
    let right = Value::Text("RightAlign".into());
    let to_right = write("paragraphJustification", right.clone(), None);
    once(&mut m, format([3, 3], None, &[size(14.0), to_right]));
    assert_eq!([pt(&m, "0..5"), pt(&m, "6..9")], [14.0, 20.0]);
    assert_ne!(pt(&m, "5..6"), 14.0, "the space is not the word");
    assert_eq!(align(&m, "0..6"), right);
    assert_ne!(align(&m, "6..9"), right);

    // Behind the space there is no word; a paragraph takes its own still.
    let between = refusal(&mut m, format([6, 6], None, &[size(9.0)]));
    assert!(between.contains("between words"), "{between}");

    // From "Plain" into "big": those characters, or both paragraphs whole.
    let leading = write(
        "characterLeading",
        Value::Length(Some(30.0)),
        Some(TextExtent::Paragraphs),
    );
    once(&mut m, format([4, 8], None, &[size(11.0), leading]));
    assert_eq!([pt(&m, "0..4"), pt(&m, "4..7")], [14.0, 11.0]);
    assert_eq!(pt(&m, "7..9"), 20.0);
    let whole = get(&m, "storyRange:st@0..9", "characterLeading");
    assert_eq!(whole, Value::Length(Some(30.0)));

    // A cell's text counts by itself, letters of two bytes included.
    once(&mut m, format([2, 2], Some([0, 0]), &[size(17.0)]));
    assert_eq!(pt(&m, "tb/0,0@0..1"), 17.0);
    let none = format([0, 0], Some([7, 7]), &[size(17.0)]);
    assert!(refusal(&mut m, none).contains("no text st"));
    unchanged(&mut m, format([0, 3], None, &[]));
}

/// Engine ADR 1530: a caret shows the character before it, and at a
/// paragraph's start the one after.
#[test]
fn a_caret_at_a_paragraphs_start_reads_its_first_character() {
    let mut m = load();
    m.apply_mutation(&Mutation::InsertText {
        story_id: "st".into(),
        offset: 6,
        text: "\n".into(),
        cell: None,
    })
    .unwrap();
    let size = |at: &str| get(&m, &format!("storyRange:st@{at}"), "characterFontSize");
    assert_eq!(size("6..6#1"), Value::Length(Some(20.0)));
    assert_eq!(size("6..6#0"), size("0..6"));
    assert_eq!(size("0..0"), size("0..6"));
    assert_eq!(size("8..8"), Value::Length(Some(20.0)));
}
