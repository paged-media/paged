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
//! point, and drawn again only when they look different.

#![allow(non_snake_case)] // `__feat__<id>` test-name links (cockpit rule)

use paged_view_scene::{PathSeg, Rgba, ShapeFill, ViewItem, ViewPicture, ViewRect, ViewScene};
use sheet_file::session::outline::Axis;
use sheet_file::session::SheetSession;
use sheet_grid::{Marks, ObjectKind, ViewWindow};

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
        scroll_x: 0.0,
        scroll_y: 0.0,
        width_pt: 600.0,
        height_pt: 400.0,
        font: None,
        size_pt: None,
        headings: Some(false),
        gridlines: Some(false),
        scale: None,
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
