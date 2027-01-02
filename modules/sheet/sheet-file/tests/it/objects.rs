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

//! What lies on a sheet, as a surface shows it (sheet ADR 544): charts,
//! pictures, shapes and groups drawn where their anchors say, found by a
//! point, and changed there.

#![allow(non_snake_case)] // `__feat__<id>` test-name links (cockpit rule)

use paged_view_scene::{PathSeg, Rgba, ShapeFill, ViewItem, ViewPicture, ViewRect, ViewScene};
use sheet_file::session::drawn::{ChartOptions, PictureAt};
use sheet_file::session::outline::Axis;
use sheet_file::session::protect::ProtectOptions;
use sheet_file::session::{SheetSession, StructuralEdit};
use sheet_grid::{Marks, ObjectKind, SheetRect, ViewWindow};

use crate::w2_annotations::{fixture, in_cell_workbook, part, rezip, PNG_1X1};

pub const DRAWING: &str = "xl/drawings/drawing1.xml";

/// The anchor of something `cx` by `cy` EMU at the corner of a cell.
pub fn anchored(col: u32, row: u32, cx: i64, cy: i64, what: &str) -> String {
    format!(
        r#"<xdr:oneCellAnchor><xdr:from><xdr:col>{col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>{row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="{cx}" cy="{cy}"/>{what}<xdr:clientData/></xdr:oneCellAnchor>"#
    )
}

/// A shape of 100 by 50 points with more in its `a:xfrm` and its properties.
pub fn shape(name: &str, xfrm: &str, preset: &str, look: &str, rest: &str) -> String {
    format!(
        r#"<xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="5" name="{name}"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:xfrm{xfrm}><a:off x="0" y="0"/><a:ext cx="1270000" cy="635000"/></a:xfrm><a:prstGeom prst="{preset}"><a:avLst/></a:prstGeom>{look}</xdr:spPr>{rest}</xdr:sp>"#
    )
}

pub const RED: &str = r#"<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>"#;

/// The workbook with a picture at L2 and a chart at B9, and `more` above
/// them.
pub fn workbook_with(more: &str) -> Vec<u8> {
    let bytes = fixture("16-structure.xlsx");
    let drawing = part(&bytes, DRAWING).unwrap();
    let drawing = drawing.replacen("</xdr:wsDr>", &format!("{more}</xdr:wsDr>"), 1);
    rezip(&bytes, &[(DRAWING, drawing.into_bytes())])
}

pub fn session_with(more: &str) -> SheetSession {
    SheetSession::load_xlsx(&workbook_with(more)).unwrap()
}

/// A surface without headings from a cell on.
pub fn window(first_row: u32, first_col: u32) -> ViewWindow {
    ViewWindow {
        first_row,
        first_col,
        width_pt: 600.0,
        height_pt: 400.0,
        headings: Some(false),
        gridlines: Some(false),
        ..ViewWindow::default()
    }
}

pub fn frame(s: &SheetSession, first_row: u32, first_col: u32) -> ViewScene {
    let window = window(first_row, first_col);
    s.get_grid_view(0, &window, &Marks::default()).unwrap()
}

fn pictures(scene: &ViewScene) -> Vec<&ViewPicture> {
    let items = scene.items.iter();
    items
        .filter_map(|i| match i {
            ViewItem::Image(p) => Some(p),
            _ => None,
        })
        .collect()
}

/// The box around each shape of a scene, and its fill.
fn shapes(scene: &ViewScene) -> Vec<([f32; 4], Rgba)> {
    let of = |i: &ViewItem| match i {
        ViewItem::FillShape(path, ShapeFill::Solid(c)) => Some((around(path), *c)),
        _ => None,
    };
    scene.items.iter().filter_map(of).collect()
}

/// Left, top, right and bottom of a path's anchors, to a hundredth.
fn around(path: &[PathSeg]) -> [f32; 4] {
    let mut b = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
    for seg in path {
        let (x, y) = match *seg {
            PathSeg::Move(x, y) | PathSeg::Line(x, y) => (x, y),
            PathSeg::Cubic(c) => (c[4], c[5]),
            PathSeg::Close => continue,
        };
        b = [b[0].min(x), b[1].min(y), b[2].max(x), b[3].max(y)];
    }
    b.map(|v| (v * 100.0).round() / 100.0 + 0.0)
}

fn says(scene: &ViewScene, text: &str) -> bool {
    scene.items.iter().any(|i| match i {
        ViewItem::Text(t) => t.runs.iter().any(|r| r.text == text),
        _ => false,
    })
}

#[test]
fn what_lies_on_a_sheet_is_listed_from_the_lowest_up__feat__sheet_grid_surface() {
    let slicer = r#"<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" Requires="a14"><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="9" name="Region"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/drawing/2010/slicer"><sle:slicer xmlns:sle="http://schemas.microsoft.com/office/drawing/2010/slicer" name="Region"/></a:graphicData></a:graphic></xdr:graphicFrame></mc:Choice><mc:Fallback/></mc:AlternateContent>"#;
    let more = [
        anchored(0, 0, 1_270_000, 635_000, &shape("Box", "", "rect", RED, "")),
        anchored(2, 0, 1_270_000, 635_000, slicer),
    ];
    let s = session_with(&more.concat());
    let list = s.list_objects(0).unwrap();
    let named: Vec<_> = list
        .iter()
        .map(|o| (o.id.as_str(), o.kind, o.name.as_str()))
        .collect();
    assert_eq!(
        named,
        [
            (
                "xl/drawings/drawing1.xml#0",
                ObjectKind::Picture,
                "Picture 1"
            ),
            ("chart:0", ObjectKind::Chart, "Chart 1"),
            ("xl/drawings/drawing1.xml#2", ObjectKind::Shape, "Box"),
            ("xl/drawings/drawing1.xml#3", ObjectKind::Other, "Region"),
        ]
    );
    // B9 to H21 at the default sizes.
    let chart = &list[1];
    assert_eq!(
        [chart.x, chart.y, chart.w, chart.h],
        [48.0, 120.0, 288.0, 180.0]
    );
    assert!(list[..3]
        .iter()
        .all(|o| o.can_move && o.can_size && o.can_delete));
    assert!(list[3].can_move && !list[3].can_delete);
    assert!(list[3].why.as_ref().unwrap().contains("slicer"));
    // It shows as a box with its name.
    assert!(says(&frame(&s, 0, 0), "Region"));
}

#[test]
fn a_surface_shows_the_charts_and_pictures_of_its_part__feat__sheet_grid_surface() {
    let s = session_with("");
    let scene = frame(&s, 0, 0);
    let shown = pictures(&scene);
    assert_eq!(shown.len(), 1);
    assert_eq!(shown[0].dest, ViewRect::new(528.0, 15.0, 48.0, 30.0));
    // Its name leads to its bytes, and is no longer good for others.
    let bytes = s.view_picture(&shown[0].key).unwrap();
    assert!(bytes.starts_with(b"\x89PNG"));
    assert!(s.view_picture("xl/media/image1.png@0").is_err());
    assert!(s.view_picture("xl/workbook.xml").is_err());
    // The chart is there with its texts, and not when it is scrolled away.
    let areas = |s: &ViewScene| {
        let area = |i: &&ViewItem| matches!(i, ViewItem::FillRect(..));
        s.items.iter().filter(area).count()
    };
    let (here, away) = (areas(&scene), areas(&frame(&s, 60, 0)));
    assert!(here > away + 2, "{here} and {away}");
}

#[test]
fn a_chart_shows_the_data_as_it_is_now__feat__sheet_grid_surface() {
    let mut s = SheetSession::new();
    for (row, v) in ["10", "20", "30"].into_iter().enumerate() {
        s.set_cell(0, row as u32, 0, v).unwrap();
    }
    s.add_chart(0, "A1:A3", "", "column", "Sales", "").unwrap();
    // The chart alone: what the sheet shows without it is not looked at.
    let bars = |s: &SheetSession| -> Vec<ViewRect> {
        let scene = frame(s, 0, 2);
        assert!(says(&scene, "Sales"));
        let of = |i: &ViewItem| match i {
            ViewItem::FillRect(r, _) => Some(*r),
            _ => None,
        };
        scene.items.iter().filter_map(of).collect()
    };
    let before = bars(&s);
    assert_eq!(bars(&s), before);
    s.set_cell(0, 0, 0, "25").unwrap();
    let after = bars(&s);
    assert_eq!(after.len(), before.len());
    assert_ne!(after, before);
}

#[test]
fn a_group_shows_its_items_where_they_sit_in_it__feat__sheet_grid_surface() {
    // Two boxes of 10 by 10 beside each other in a space of 20 by 10, shown
    // 200 points wide and 50 high.
    let item = |x: i64, color: &str| {
        format!(
            r#"<xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="5" name="a"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:xfrm><a:off x="{x}" y="0"/><a:ext cx="127000" cy="127000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="{color}"/></a:solidFill></xdr:spPr></xdr:sp>"#
        )
    };
    let group = format!(
        r#"<xdr:grpSp><xdr:nvGrpSpPr><xdr:cNvPr id="7" name="Pair"/><xdr:cNvGrpSpPr/></xdr:nvGrpSpPr><xdr:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2540000" cy="635000"/><a:chOff x="0" y="0"/><a:chExt cx="254000" cy="127000"/></a:xfrm></xdr:grpSpPr>{}{}</xdr:grpSp>"#,
        item(0, "FF0000"),
        item(127_000, "0000FF")
    );
    let s = session_with(&anchored(1, 1, 2_540_000, 635_000, &group));
    let list = s.list_objects(0).unwrap();
    assert_eq!(
        (list[2].kind, list[2].name.as_str()),
        (ObjectKind::Group, "Pair")
    );
    let boxes = shapes(&frame(&s, 0, 0));
    assert_eq!(
        boxes,
        [
            ([48.0, 15.0, 148.0, 65.0], Rgba::rgb(0xFF0000)),
            ([148.0, 15.0, 248.0, 65.0], Rgba::rgb(0x0000FF)),
        ]
    );
}

#[test]
fn a_shape_is_turned_shaded_and_set_with_its_text__feat__sheet_grid_surface() {
    let text = r#"<xdr:style><a:lnRef idx="0"/><a:fillRef idx="0"/><a:effectRef idx="0"/><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></xdr:style><xdr:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="1400" b="1"/><a:t>In sum</a:t></a:r></a:p><a:p><a:r><a:rPr><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></a:rPr><a:t>2027</a:t></a:r></a:p></xdr:txBody>"#;
    let more = [
        // A quarter to the right: the anchor is as wide as it is high.
        anchored(
            1,
            1,
            635_000,
            1_270_000,
            &shape("A", r#" rot="5400000""#, "rect", RED, text),
        ),
        anchored(4, 1, 1_270_000, 635_000, &shape("B", "", "cube", RED, "")),
    ];
    let s = session_with(&more.concat());
    let scene = frame(&s, 0, 0);
    let boxes = shapes(&scene);
    assert_eq!(boxes[0], ([48.0, 15.0, 98.0, 115.0], Rgba::rgb(0xFF0000)));
    // A cube's front, its top lighter and its side darker.
    let faces: Vec<u8> = boxes[1..].iter().map(|b| b.1 .0[0]).collect();
    assert_eq!(faces.len(), 3, "{faces:?}");
    assert!(faces.contains(&255) && faces.contains(&204), "{faces:?}");
    let text = scene.items.iter().find_map(|i| match i {
        ViewItem::Text(t) if t.runs[0].text == "In sum" => Some(t),
        _ => None,
    });
    let text = text.unwrap();
    // It is set as wide as the shape is, then turned with it.
    assert_eq!((text.spin, text.rect.w, text.rect.h), (90.0, 100.0, 50.0));
    let runs: Vec<_> = text
        .runs
        .iter()
        .map(|r| (r.text.as_str(), r.size, r.color))
        .collect();
    let green = Rgba::rgb(0x00FF00);
    assert_eq!(
        runs,
        [
            ("In sum", 14.0, Rgba::WHITE),
            ("\n", 11.0, green),
            ("2027", 11.0, green)
        ]
    );
}

#[test]
fn a_picture_is_cropped_corrected_mirrored_and_framed__feat__sheet_grid_surface() {
    let pic = |xfrm: &str, blip: &str, crop: &str, line: &str| {
        format!(
            r#"<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="8" name="P"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1">{blip}</a:blip>{crop}<a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm{xfrm}><a:off x="0" y="0"/><a:ext cx="1270000" cy="635000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>{line}</xdr:spPr></xdr:pic>"#
        )
    };
    let crop = r#"<a:srcRect l="25000" b="50000"/>"#;
    let edge = r#"<a:ln w="25400"><a:solidFill><a:srgbClr val="7030A0"/></a:solidFill></a:ln>"#;
    let more = [
        anchored(
            0,
            5,
            1_270_000,
            635_000,
            &pic("", "<a:grayscl/>", crop, edge),
        ),
        anchored(4, 5, 1_270_000, 635_000, &pic(r#" flipH="1""#, "", "", "")),
        // At 45 degrees its box is the one of a quarter turn.
        anchored(
            8,
            5,
            1_270_000,
            635_000,
            &pic(r#" rot="2700000""#, "", "", ""),
        ),
    ];
    let s = session_with(&more.concat());
    let scene = frame(&s, 0, 0);
    let shown = pictures(&scene);
    let [_, cut, mirrored, turned] = shown[..] else {
        panic!("{} pictures", shown.len());
    };
    assert_eq!(cut.src, Some(ViewRect::new(0.25, 0.0, 0.75, 0.5)));
    assert!(cut.filters.starts_with('['), "{}", cut.filters);
    let framed = |i: &ViewItem| matches!(i, ViewItem::Stroke(_, s) if s.width == 2.0 && s.color == Rgba::rgb(0x7030A0));
    assert!(scene.items.iter().any(framed));
    assert_eq!((mirrored.flip, mirrored.spin), ((true, false), 0.0));
    assert!(mirrored.filters.is_empty() && mirrored.src.is_none());
    assert_eq!(turned.spin, 45.0);
    assert_eq!(turned.dest, ViewRect::new(409.0, 50.0, 50.0, 100.0));
}

#[test]
fn a_chart_covers_the_cells_under_it__feat__sheet_grid_surface() {
    let s = session_with("");
    let scene = frame(&s, 8, 1);
    let whole = ViewRect::new(0.0, 0.0, 288.0, 180.0);
    let paper = |i: &ViewItem| matches!(i, ViewItem::FillRect(r, Rgba::WHITE) if *r == whole);
    assert!(scene.items.iter().any(paper));
    let edge = |i: &ViewItem| matches!(i, ViewItem::Stroke(p, s) if s.width == 0.75 && around(p) == [0.0, 0.0, 288.0, 180.0]);
    assert!(scene.items.iter().any(edge));
}

/// A chart is a frame of its own there.
#[test]
fn a_page_has_only_the_pictures_on_its_cells__feat__sheet_grid_surface() {
    let s = session_with("");
    let window = ViewWindow {
        page: true,
        ..window(0, 0)
    };
    let page = s.get_grid_view(0, &window, &Marks::default()).unwrap();
    let sheet = frame(&s, 0, 0);
    assert!(!pictures(&page).is_empty());
    assert_eq!(pictures(&page), pictures(&sheet));
    assert!(page.items.len() < sheet.items.len());
}

#[test]
fn a_shapes_style_names_a_line_of_the_theme__feat__sheet_grid_surface() {
    let style = r#"<xdr:style><a:lnRef idx="2"><a:srgbClr val="0000FF"/></a:lnRef><a:fillRef idx="0"/><a:effectRef idx="0"/><a:fontRef idx="minor"/></xdr:style>"#;
    let bytes = workbook_with(&anchored(
        0,
        0,
        1_270_000,
        635_000,
        &shape("S", "", "rect", "", style),
    ));
    let width = |bytes: &[u8]| {
        let scene = frame(&SheetSession::load_xlsx(bytes).unwrap(), 0, 0);
        let of = |i: &ViewItem| match i {
            ViewItem::Stroke(_, s) if s.color == Rgba::rgb(0x0000FF) => Some(s.width),
            _ => None,
        };
        scene.items.iter().find_map(of)
    };
    // Without a theme it is the Office theme's.
    assert_eq!(width(&bytes), Some(1.0));
    let theme = r#"<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="T"><a:themeElements><a:clrScheme name="c"/><a:fontScheme name="f"/><a:fmtScheme name="s"><a:lnStyleLst><a:ln w="9525"/><a:ln w="25400"/><a:ln w="38100"/></a:lnStyleLst></a:fmtScheme></a:themeElements></a:theme>"#;
    let rels = part(&bytes, "xl/_rels/workbook.xml.rels").unwrap();
    let rels = rels.replacen("</Relationships>", r#"<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/></Relationships>"#, 1);
    let themed = rezip(
        &bytes,
        &[
            ("xl/_rels/workbook.xml.rels", rels.into_bytes()),
            ("xl/theme/theme1.xml", theme.as_bytes().to_vec()),
        ],
    );
    assert_eq!(width(&themed), Some(2.0));
}

#[test]
fn a_point_finds_an_object_and_a_scroll_moves_its_box__feat__sheet_grid_surface() {
    let edge =
        r#"<a:noFill/><a:ln w="12700"><a:solidFill><a:srgbClr val="0000FF"/></a:solidFill></a:ln>"#;
    let frame_ = shape("Frame", "", "rect", edge, "");
    let s = session_with(&anchored(0, 0, 1_270_000, 635_000, &frame_));
    let at = |x, y| s.object_at(0, &window(0, 0), x, y).unwrap();
    assert_eq!(at(60.0, 200.0).unwrap().id, "chart:0");
    // Inside the frame are the cells.
    assert_eq!(at(50.0, 25.0), None);
    let frame = at(50.0, 49.0).unwrap();
    assert_eq!((frame.kind, frame.on.w), (ObjectKind::Shape, 100.0));
    let json = serde_json::to_value(&frame).unwrap();
    assert_eq!(json["kind"], "shape");
    assert_eq!(json["box"]["w"], 100.0);
    let moved = s.object_box(0, &window(2, 1), "chart:0").unwrap().unwrap();
    assert_eq!((moved.on.x, moved.on.y), (0.0, 90.0));
    assert_eq!(s.object_box(0, &window(0, 0), "chart:7").unwrap(), None);
}

#[test]
fn a_cells_picture_fits_its_cell_and_hides_its_value__feat__sheet_grid_surface() {
    let s = SheetSession::load_xlsx(&in_cell_workbook()).unwrap();
    let scene = frame(&s, 0, 0);
    let shown = pictures(&scene);
    assert_eq!(shown.len(), 1);
    assert!(shown[0].contain);
    assert_eq!(shown[0].dest, ViewRect::new(48.0, 30.0, 48.0, 15.0));
    assert!(says(&scene, "x") && !says(&scene, "#VALUE!"));
    assert_eq!(s.view_picture(&shown[0].key).unwrap(), PNG_1X1);
    let list = s.list_objects(0).unwrap();
    assert!(list[0].in_cell && !list[0].can_move && !list[0].can_delete);
}

#[test]
fn nothing_shows_of_an_object_between_hidden_rows__feat__sheet_grid_surface() {
    let mut s = session_with("");
    let window = window(0, 0);
    let ids = |s: &SheetSession, x, y| s.object_at(0, &window, x, y).unwrap().map(|o| o.id);
    assert!(ids(&s, 540.0, 20.0).is_some());
    s.set_hidden(0, Axis::Rows, 1, 2, true).unwrap();
    assert_eq!(ids(&s, 540.0, 14.0), None);
    assert!(pictures(&frame(&s, 0, 0)).is_empty());
    let list = s.list_objects(0).unwrap();
    assert_eq!((list[0].name.as_str(), list[0].h), ("Picture 1", 0.0));
}

// ---- changes to what lies on a sheet ----

/// The workbook saved and opened again.
fn reopened(s: &mut SheetSession) -> (Vec<u8>, SheetSession) {
    let bytes = s.save_xlsx().unwrap();
    let again = SheetSession::load_xlsx(&bytes).unwrap();
    (bytes, again)
}

/// Kind, name and box of everything on sheet 0, to a tenth of a point.
fn listed(s: &SheetSession) -> Vec<(ObjectKind, String, [f64; 4])> {
    let round = |v: f64| (v * 10.0).round() / 10.0;
    let objects = s.list_objects(0).unwrap().into_iter();
    objects
        .map(|o| (o.kind, o.name, [o.x, o.y, o.w, o.h].map(round)))
        .collect()
}

fn rect(x: f64, y: f64, w: f64, h: f64) -> SheetRect {
    SheetRect { x, y, w, h }
}

#[test]
fn an_object_goes_elsewhere_and_stays_fixed_as_it_was__feat__sheet_objects_edit() {
    let absolute = format!(
        r#"<xdr:absoluteAnchor><xdr:pos x="0" y="0"/><xdr:ext cx="1270000" cy="635000"/>{}<xdr:clientData/></xdr:absoluteAnchor>"#,
        shape("Free", r#" rot="5400000""#, "rect", RED, "")
    );
    let one = anchored(0, 0, 1_270_000, 635_000, &shape("One", "", "rect", RED, ""));
    let mut s = session_with(&[one, absolute].concat());
    let ids: Vec<String> = s
        .list_objects(0)
        .unwrap()
        .into_iter()
        .map(|o| o.id)
        .collect();
    for (i, id) in ids.iter().enumerate() {
        let at = i as f64 * 10.0;
        s.set_object_rect(0, id, &rect(100.0 + at, 50.0, 60.0, 40.0))
            .unwrap();
    }
    let boxes: Vec<[f64; 4]> = listed(&s).into_iter().map(|o| o.2).collect();
    let want = [0.0, 10.0, 20.0, 30.0].map(|at| [100.0 + at, 50.0, 60.0, 40.0]);
    assert_eq!(boxes, want);
    let (bytes, again) = reopened(&mut s);
    assert_eq!(listed(&again), listed(&s));
    let drawing = part(&bytes, DRAWING).unwrap();
    // C4 and 4 points into it, in the file's own kind of anchor.
    assert!(drawing.contains(r#"<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>2</xdr:col><xdr:colOff>50800</xdr:colOff><xdr:row>3</xdr:row><xdr:rowOff>63500</xdr:rowOff></xdr:from>"#), "{drawing}");
    assert_eq!(drawing.matches("<xdr:oneCellAnchor>").count(), 1);
    assert!(
        drawing.contains(r#"<xdr:pos x="1651000" y="635000"/><xdr:ext cx="762000" cy="508000"/>"#)
    );
    // What is turned by a quarter says its upright size about that middle.
    assert!(
        drawing.contains(r#"<a:off x="1778000" y="508000"/><a:ext cx="508000" cy="762000"/>"#),
        "{drawing}"
    );
    // The rows move an object between them as before.
    s.set_row_height(0, 0, 0, Some(25.0)).unwrap();
    assert_eq!(listed(&s)[0].2[1], 60.0);
}

#[test]
fn an_object_stays_on_the_sheet_and_keeps_a_size__feat__sheet_objects_edit() {
    let line = r#"<xdr:cxnSp macro=""><xdr:nvCxnSpPr><xdr:cNvPr id="6" name="Line"/><xdr:cNvCxnSpPr/></xdr:nvCxnSpPr><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1270000" cy="0"/></a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom></xdr:spPr></xdr:cxnSp>"#;
    let mut s = session_with(&anchored(0, 0, 1_270_000, 0, line));
    s.set_object_rect(0, "chart:0", &rect(-20.0, -5.0, 0.0, 30.0))
        .unwrap();
    s.set_object_rect(0, "xl/drawings/drawing1.xml#2", &rect(0.0, 9.0, 80.0, 0.0))
        .unwrap();
    let boxes: Vec<[f64; 4]> = listed(&s).into_iter().map(|o| o.2).collect();
    assert_eq!(boxes[1..], [[0.0, 0.0, 0.8, 30.0], [0.0, 9.0, 80.0, 0.0]]);
    for (bad, says) in [
        (rect(0.0, 0.0, -1.0, 5.0), "not negative"),
        (rect(f64::NAN, 0.0, 1.0, 5.0), "a number"),
    ] {
        let e = s.set_object_rect(0, "chart:0", &bad).unwrap_err();
        assert!(e.to_string().contains(says), "{e}");
    }
    let e = s
        .set_object_rect(0, "chart:9", &rect(0.0, 0.0, 1.0, 1.0))
        .unwrap_err();
    assert!(e.to_string().contains("no object"), "{e}");
}

#[test]
fn a_deleted_object_leaves_with_what_only_it_used__feat__sheet_objects_edit() {
    let twin = r#"<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="8" name="Twin"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill><xdr:spPr/></xdr:pic>"#;
    let mut s = session_with(&anchored(0, 0, 1_270_000, 635_000, twin));
    s.delete_object(0, "xl/drawings/drawing1.xml#0").unwrap();
    let (bytes, again) = reopened(&mut s);
    // The twin shows the same file.
    assert!(rezip_names(&bytes).contains(&"xl/media/image1.png".to_string()));
    assert_eq!(
        listed(&again)
            .iter()
            .map(|o| o.1.as_str())
            .collect::<Vec<_>>(),
        ["Chart 1", "Twin"]
    );
    s.delete_object(0, "xl/drawings/drawing1.xml#1").unwrap();
    assert!(s.metadata().dirty);
    let (bytes, again) = reopened(&mut s);
    let names = rezip_names(&bytes);
    assert!(
        !names.iter().any(|n| n.starts_with("xl/media/")),
        "{names:?}"
    );
    assert!(names.contains(&"xl/charts/chart1.xml".to_string()));
    assert_eq!(listed(&again).len(), 1);
    // The chart leaves its number empty.
    s.delete_object(0, "chart:0").unwrap();
    assert_eq!(s.chart_tombstones(), [0]);
    assert!(s.list_objects(0).unwrap().is_empty() && s.list_charts().is_empty());
    let (bytes, again) = reopened(&mut s);
    assert!(!rezip_names(&bytes)
        .iter()
        .any(|n| n.starts_with("xl/charts/")));
    assert!(listed(&again).is_empty());
}

fn rezip_names(bytes: &[u8]) -> Vec<String> {
    let z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    z.file_names().map(|n| n.unwrap().into_owned()).collect()
}

#[test]
fn a_group_leaves_with_the_chart_in_it__feat__sheet_objects_edit() {
    let bytes = workbook_with("");
    let drawing = part(&bytes, DRAWING).unwrap();
    let from = drawing.find("<xdr:graphicFrame").unwrap();
    let to = drawing.find("</xdr:graphicFrame>").unwrap() + "</xdr:graphicFrame>".len();
    let group = format!(
        r#"<xdr:grpSp><xdr:nvGrpSpPr><xdr:cNvPr id="7" name="Pair"/><xdr:cNvGrpSpPr/></xdr:nvGrpSpPr><xdr:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2540000" cy="635000"/><a:chOff x="0" y="0"/><a:chExt cx="254000" cy="127000"/></a:xfrm></xdr:grpSpPr>{}{}</xdr:grpSp>"#,
        &drawing[from..to],
        shape("Box", "", "rect", RED, "")
    );
    let drawing = [&drawing[..from], &group, &drawing[to..]].concat();
    let bytes = rezip(&bytes, &[(DRAWING, drawing.into_bytes())]);
    let mut s = SheetSession::load_xlsx(&bytes).unwrap();
    let list = s.list_objects(0).unwrap();
    assert_eq!(
        (list[1].kind, list[1].can_delete),
        (ObjectKind::Group, true)
    );
    s.delete_object(0, &list[1].id.clone()).unwrap();
    assert!(s.list_charts().is_empty());
    let (bytes, again) = reopened(&mut s);
    assert!(!rezip_names(&bytes)
        .iter()
        .any(|n| n.starts_with("xl/charts/")));
    assert_eq!(listed(&again).len(), 1);
}

#[test]
fn a_picture_is_laid_on_a_sheet__feat__sheet_objects_edit() {
    let at = |x, y, w, h| PictureAt { x, y, w, h };
    let mut s = SheetSession::new();
    let png = fixture_picture();
    let (w, h) = paged_ooxml::media::pixel_size(&png).unwrap();
    let id = s
        .add_picture(0, &png, &at(60.0, 20.0, None, None), "")
        .unwrap();
    s.add_picture(0, &png, &at(0.0, 0.0, Some(90.0), Some(30.0)), "A & B")
        .unwrap();
    s.add_picture(0, &png, &at(0.0, 0.0, Some(10.0), None), "")
        .unwrap();
    let natural = [60.0, 20.0, f64::from(w) * 0.75, f64::from(h) * 0.75];
    let high = (100.0 * f64::from(h) / f64::from(w)).round() / 10.0;
    let want = [
        ("Picture 1", natural),
        ("A & B", [0.0, 0.0, 90.0, 30.0]),
        ("Picture 3", [0.0, 0.0, 10.0, high]),
    ];
    let list = listed(&s);
    for (got, (name, place)) in list.iter().zip(want) {
        assert_eq!((got.0, got.1.as_str()), (ObjectKind::Picture, name));
        let near = |(a, b): (&f64, f64)| (a - b).abs() < 0.11;
        assert!(got.2.iter().zip(place).all(near), "{got:?} {place:?}");
    }
    // One file for the three, and its name leads to it.
    let (bytes, again) = reopened(&mut s);
    let media = rezip_names(&bytes)
        .into_iter()
        .filter(|n| n.starts_with("xl/media/"));
    assert_eq!(media.collect::<Vec<_>>(), ["xl/media/image1.png"]);
    assert_eq!(listed(&again), list);
    let scene = frame(&again, 0, 0);
    assert_eq!(pictures(&scene).len(), 3);
    assert_eq!(again.view_picture(&pictures(&scene)[0].key).unwrap(), png);
    assert!(id.ends_with("#0"));
    let svg = br#"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>"#;
    let e = s
        .add_picture(0, svg, &at(0.0, 0.0, None, None), "")
        .unwrap_err();
    assert!(e.to_string().contains("PNG"), "{e}");
}

fn fixture_picture() -> Vec<u8> {
    let s = SheetSession::load_xlsx(&fixture("16-structure.xlsx")).unwrap();
    s.picture_bytes("xl/media/image1.png").unwrap()
}

#[test]
fn a_chart_is_made_where_the_host_wants_it__feat__sheet_objects_edit() {
    let mut s = SheetSession::new();
    for (row, v) in ["10", "20", "30"].into_iter().enumerate() {
        s.set_cell(0, row as u32, 0, v).unwrap();
    }
    let at = rect(200.0, 30.0, 180.0, 120.0);
    let add = |s: &mut SheetSession, rect| {
        let options = ChartOptions { rect, names: None };
        s.add_chart_at(0, "A1:A3", "", "column", "", "", &options)
    };
    assert!(add(&mut s, Some(rect(0.0, 0.0, -1.0, 0.0))).is_err());
    assert!(s.list_charts().is_empty());
    assert_eq!(add(&mut s, Some(at)).unwrap(), 0);
    // Without a place it is beside its data, until it is moved.
    assert_eq!(add(&mut s, None).unwrap(), 1);
    assert_eq!(listed(&s)[1].2, [96.0, 0.0, 384.0, 225.0]);
    s.set_object_rect(0, "chart:1", &rect(10.0, 10.0, 50.0, 50.0))
        .unwrap();
    let places = |s: &SheetSession| listed(s).into_iter().map(|o| o.2).collect::<Vec<_>>();
    let want = [[200.0, 30.0, 180.0, 120.0], [10.0, 10.0, 50.0, 50.0]];
    assert_eq!(places(&s), want);
    // A row above it moves it down, and the file has the data of the save.
    s.structural_edit(0, StructuralEdit::InsertRows, 1, 1)
        .unwrap();
    s.set_cell(0, 0, 0, "77").unwrap();
    let (bytes, again) = reopened(&mut s);
    assert_eq!(places(&again)[0], [200.0, 45.0, 180.0, 120.0]);
    assert_eq!(again.list_charts().len(), 2);
    let chart = part(&bytes, "xl/charts/chart1.xml").unwrap();
    assert!(chart.contains("<c:v>77</c:v>"), "{chart}");
    // Another kind may need another sort of part; its place stays.
    let waterfall = || serde_json::from_value(serde_json::json!({ "kind": "waterfall" })).unwrap();
    for (s, was) in [
        (&mut s, "saved"),
        (&mut SheetSession::load_xlsx(&bytes).unwrap(), "read"),
    ] {
        s.update_chart(0, waterfall()).unwrap();
        let (bytes, again) = reopened(s);
        assert_eq!(places(&again), places(s), "{was}");
        assert_eq!(again.list_charts()[0].kind, "waterfall", "{was}");
        let names = rezip_names(&bytes);
        assert!(
            names.contains(&"xl/charts/chartEx1.xml".to_string()),
            "{was}"
        );
        assert!(
            !names.contains(&"xl/charts/chart1.xml".to_string()),
            "{was}"
        );
    }
    // One made and deleted before a save never gets into the file.
    let gone = add(&mut s, Some(at)).unwrap();
    s.delete_object(0, &format!("chart:{gone}")).unwrap();
    let (bytes, _) = reopened(&mut s);
    assert!(part(&bytes, "xl/charts/chart3.xml").is_none());
}

#[test]
fn an_object_moves_among_the_others__feat__sheet_objects_edit() {
    let boxed = |name: &str| anchored(0, 0, 1_270_000, 635_000, &shape(name, "", "rect", RED, ""));
    let mut s = session_with(&[boxed("A"), boxed("B")].concat());
    let order = |s: &SheetSession| listed(s).into_iter().map(|o| o.1).collect::<Vec<_>>();
    assert_eq!(order(&s), ["Picture 1", "Chart 1", "A", "B"]);
    let id = s
        .order_object(0, "xl/drawings/drawing1.xml#2", "back")
        .unwrap();
    assert_eq!(id, "xl/drawings/drawing1.xml#0");
    assert_eq!(order(&s), ["A", "Picture 1", "Chart 1", "B"]);
    assert_eq!(s.order_object(0, "chart:0", "front").unwrap(), "chart:0");
    assert_eq!(order(&s), ["A", "Picture 1", "B", "Chart 1"]);
    let id = s.order_object(0, &id, "forward").unwrap();
    assert_eq!(
        s.order_object(0, &id, "forward").unwrap(),
        "xl/drawings/drawing1.xml#2"
    );
    assert_eq!(
        s.order_object(0, "xl/drawings/drawing1.xml#1", "backward")
            .unwrap(),
        "xl/drawings/drawing1.xml#0"
    );
    let want = ["B", "Picture 1", "A", "Chart 1"];
    assert_eq!(order(&s), want);
    assert_eq!(order(&reopened(&mut s).1), want);
    let e = s.order_object(0, "chart:0", "up").unwrap_err();
    assert!(e.to_string().contains("forward"), "{e}");
}

#[test]
fn a_protected_sheet_and_a_cells_picture_refuse__feat__sheet_objects_edit() {
    let mut s = SheetSession::load_xlsx(&in_cell_workbook()).unwrap();
    let to = rect(0.0, 0.0, 10.0, 10.0);
    for e in [
        s.set_object_rect(0, "cell:B3", &to),
        s.delete_object(0, "cell:B3"),
        s.order_object(0, "cell:B3", "front").map(drop),
    ] {
        assert!(e.unwrap_err().to_string().contains("placed in its cell"));
    }
    let free = anchored(
        0,
        0,
        1_270_000,
        635_000,
        &shape("Free", "", "rect", RED, ""),
    );
    let free = free.replace(
        "<xdr:clientData/>",
        r#"<xdr:clientData fLocksWithSheet="0"/>"#,
    );
    let mut s = session_with(&free);
    let locks = ProtectOptions {
        objects: Some(true),
        ..Default::default()
    };
    s.protect_sheet(0, locks).unwrap();
    let list = s.list_objects(0).unwrap();
    assert!(!list[0].can_move && list[0].why.as_ref().unwrap().contains("protected"));
    assert!(s.set_object_rect(0, "chart:0", &to).is_err());
    assert!(s.delete_object(0, "chart:0").is_err());
    let png = fixture_picture();
    let at = PictureAt {
        x: 0.0,
        y: 0.0,
        w: None,
        h: None,
    };
    assert!(s.add_picture(0, &png, &at, "").is_err());
    assert!(s
        .add_chart_at(0, "A1:A3", "", "column", "", "", &ChartOptions::default())
        .is_err());
    // One that is not locked may be changed all the same.
    s.set_object_rect(0, &list[2].id, &to).unwrap();
    s.delete_object(0, &list[2].id).unwrap();
}

#[test]
fn a_cells_box_is_in_the_points_objects_are_in__feat__sheet_objects_edit() {
    let mut s = SheetSession::new();
    s.merge(0, "B2:C3").unwrap();
    s.set_hidden(0, Axis::Cols, 4, 4, true).unwrap();
    let at = |row, col| s.cell_box(0, row, col).unwrap();
    assert_eq!(at(0, 0), rect(0.0, 0.0, 48.0, 15.0));
    assert_eq!(at(1, 1), rect(48.0, 15.0, 96.0, 30.0));
    assert_eq!(at(2, 2), at(1, 1));
    assert_eq!(at(0, 4), rect(192.0, 0.0, 0.0, 15.0));
    assert_eq!(at(0, 5).x, 192.0);
    assert!(s.cell_box(0, 1_048_576, 0).is_err() && s.cell_box(3, 0, 0).is_err());
}

// ---- what a chart is made of ----

/// A sheet with these cells from A1 on, and what a chart of `range` is made
/// of: its values, its labels, the direction and the names.
fn data_of(rows: &[&[&str]], range: &str) -> Result<[String; 4], String> {
    let mut s = SheetSession::new();
    for (r, cells) in rows.iter().enumerate() {
        for (c, text) in cells.iter().enumerate().filter(|(_, t)| !t.is_empty()) {
            s.set_cell(0, r as u32, c as u32, text).unwrap();
        }
    }
    let d = s.chart_data(0, range).map_err(|e| e.to_string())?;
    let names = d.names.unwrap_or_default();
    Ok([d.values, d.categories, d.series_in.to_string(), names])
}

/// What Excel for Mac 16 makes of the same cells.
#[test]
fn a_selection_is_split_into_series_as_in_excel__feat__sheet_objects_edit() {
    let all = |rows: &[&[&str]]| data_of(rows, "A1:Z99").unwrap();
    let numbers: &[&str] = &["A", "1", "2", "3"];
    for (rows, want) in [
        (
            vec![
                &["", "Jan", "Feb"][..],
                &["A", "1", "2"],
                &["B", "3", "4"],
                &["C", "5", "6"],
            ],
            ["B2:C4", "A2:A4", "columns", "B1:C1"],
        ),
        (
            vec![&["N", "x", "y", "z"], numbers, numbers, numbers],
            ["B2:D4", "B1:D1", "rows", "A2:A4"],
        ),
        (
            vec![&["", "x", "y", "z"], numbers, numbers],
            ["B2:D3", "B1:D1", "rows", "A2:A3"],
        ),
        (
            vec![&["x", "y"], &["1", "2"], &["3", "4"]],
            ["A2:B3", "A1:B1", "rows", ""],
        ),
        (
            vec![&["A", "1"], &["B", "3"]],
            ["B1:B2", "A1:A2", "columns", ""],
        ),
        // Years are names over an empty corner only.
        (
            vec![&["", "2025"], &["A", "1"], &["B", "3"]],
            ["B2:B3", "A2:A3", "columns", "B1"],
        ),
        (
            vec![&["N", "2025"], &["A", "1"], &["B", "3"]],
            ["B1:B3", "A1:A3", "columns", ""],
        ),
        (
            vec![&["", "5"], &["1", "5"], &["2", "6"]],
            ["B2:B3", "A2:A3", "columns", "B1"],
        ),
        (
            vec![&["Day", "v"], &["2026-01-01", "5"], &["2026-01-02", "6"]],
            ["B2:B3", "A2:A3", "columns", "B1"],
        ),
        (
            vec![&["N", "2026-01-01", "2026-01-02"], &["A", "5", "6"]],
            ["B2:C2", "B1:C1", "rows", "A2"],
        ),
        (
            vec![
                &["T", "From", "Days"],
                &["A", "2026-01-01", "5"],
                &["B", "2026-01-02", "6"],
            ],
            ["C2:C3", "A2:B3", "columns", "C1"],
        ),
        (vec![&["Sales", "5", "6", "7"]], ["B1:D1", "", "rows", "A1"]),
        (
            vec![&["Sales"], &["5"], &["6"]],
            ["A2:A3", "", "columns", "A1"],
        ),
        (vec![&["1", "2"], &["3", "4"]], ["A1:B2", "", "rows", ""]),
        (vec![&["5"]], ["A1", "", "rows", ""]),
        (
            vec![
                &["N", "v", "w"],
                &["A", "1", ""],
                &["B", "", "5"],
                &["C", "3", "6"],
            ],
            ["B2:C4", "A2:A4", "columns", "B1:C1"],
        ),
        (
            vec![
                &["N", "2025", ""],
                &["", "q1", "q2"],
                &["A", "1", "2"],
                &["B", "2", "3"],
                &["C", "2", "3"],
            ],
            ["B3:C5", "A3:A5", "columns", "B2:C2"],
        ),
        // A stray text among the values, where Excel goes astray.
        (
            vec![&["N", "v"], &["A", "1"], &["B", "n/a"], &["C", "3"]],
            ["B2:B4", "A2:A4", "columns", "B1"],
        ),
        (
            vec![&["N", "v"], &["A", "1"], &["B", "2"], &["", "3"]],
            ["B2:B4", "A2:A4", "columns", "B1"],
        ),
    ] {
        assert_eq!(all(&rows), want.map(str::to_string), "{rows:?}");
    }
}

#[test]
fn one_cell_stands_for_the_cells_around_it__feat__sheet_objects_edit() {
    let rows: &[&[&str]] = &[
        &["Title"],
        &[],
        &["", "", "x", "y"],
        &["", "A", "1", "2"],
        &["", "B", "3", "4"],
        &["", "C", "", "6"],
        &[],
        &["", "other", "9"],
    ];
    let want = ["C4:D6", "B4:B6", "columns", "C3:D3"].map(str::to_string);
    for one in ["D5", "B6", "C6", "B3"] {
        assert_eq!(data_of(rows, one).unwrap(), want, "{one}");
    }
    assert_eq!(data_of(rows, "B3:D7").unwrap(), want);
    for bad in ["A1", "F20", "A1:A2"] {
        let e = data_of(rows, bad).unwrap_err();
        assert!(e.contains("no numbers"), "{bad}: {e}");
    }
}

#[test]
fn a_charts_series_follow_the_cells_that_name_them__feat__sheet_objects_edit() {
    let mut s = SheetSession::new();
    for (r, row) in [
        ["", "Jan", "Feb"],
        ["A", "1", "2"],
        ["B", "3", "4"],
        ["C", "5", "6"],
    ]
    .iter()
    .enumerate()
    {
        for (c, text) in row.iter().enumerate() {
            s.set_cell(0, r as u32, c as u32, text).unwrap();
        }
    }
    let d = s.chart_data(0, "B2").unwrap();
    let options = ChartOptions {
        rect: Some(rect(0.0, 100.0, 300.0, 200.0)),
        names: d.names.clone(),
    };
    let bad = ChartOptions {
        names: Some("B1:D1".into()),
        ..options.clone()
    };
    let add = |s: &mut SheetSession, o| {
        s.add_chart_at(0, &d.values, &d.categories, "column", "", d.series_in, o)
    };
    assert!(add(&mut s, &bad)
        .unwrap_err()
        .to_string()
        .contains("3 names for 2 series"));
    add(&mut s, &options).unwrap();
    assert!(says(&frame(&s, 0, 0), "Feb"));
    s.set_cell(0, 0, 2, "March").unwrap();
    let scene = frame(&s, 4, 0);
    assert!(says(&scene, "March") && !says(&scene, "Feb"));
    let (bytes, again) = reopened(&mut s);
    assert!(part(&bytes, "xl/charts/chart1.xml")
        .unwrap()
        .contains("<c:tx><c:strRef><c:f>Sheet1!$C$1</c:f>"));
    assert!(says(&frame(&again, 4, 0), "March"));
}
