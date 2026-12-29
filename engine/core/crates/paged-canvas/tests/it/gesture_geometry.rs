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

//! Engine ADR 1518 — where a gesture's targets lie while it runs, the
//! selection an Alt-drag leaves, and the positive box of every resize.

use std::io::Write;

use paged_canvas::channel::ElementGeometryItem;
use paged_canvas::{
    CanvasModel, CanvasOptions, ElementId, GestureAnchor, GestureModifiers, GestureType, PageId,
    ResizeHandle,
};
use proptest::prelude::*;

/// Two spreads of one page each. On the first: a rectangle, a turned one,
/// a triangle, a line, a pair in a turned group; on the second a rectangle.
fn idml() -> Vec<u8> {
    let spread = |id: &str, body: &str| {
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Spread Self="{id}" PageCount="1">
<Page Self="{id}p" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>
{body}</Spread></idPkg:Spread>"#
        )
    };
    let path = |points: &[(f32, f32)], open: bool| {
        let points: String = points
            .iter()
            .map(|(x, y)| {
                format!(
                    r#"<PathPointType Anchor="{x} {y}" LeftDirection="{x} {y}" RightDirection="{x} {y}"/>"#
                )
            })
            .collect();
        format!(
            r#"<Properties><PathGeometry><GeometryPathType PathOpen="{open}"><PathPointArray>{points}</PathPointArray></GeometryPathType></PathGeometry></Properties>"#
        )
    };
    let first = format!(
        r#"<Rectangle Self="r1" GeometricBounds="50 60 200 260" ItemTransform="1 0 0 1 0 0"/>
<Rectangle Self="turned" GeometricBounds="0 0 80 120" ItemTransform="0.8 0.6 -0.6 0.8 300 300"/>
<Polygon Self="tri" ItemTransform="1 0 0 1 0 0">{tri}</Polygon>
<GraphicLine Self="line" ItemTransform="1 0 0 1 0 0">{line}</GraphicLine>
<Group Self="g1" ItemTransform="0.8 0.6 -0.6 0.8 100 500">
<Rectangle Self="ga" GeometricBounds="0 0 40 40" ItemTransform="1 0 0 1 0 0"/>
<Rectangle Self="gb" GeometricBounds="60 60 100 110" ItemTransform="1 0 0 1 0 0"/>
</Group>
"#,
        tri = path(&[(400.0, 100.0), (500.0, 100.0), (450.0, 180.0)], false),
        line = path(&[(400.0, 600.0), (520.0, 640.0)], true),
    );
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        let mut file = |name: &str, body: &str| {
            zip.start_file(name, opts).unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        };
        file("mimetype", "application/vnd.adobe.indesign-idml-package");
        file(
            "META-INF/container.xml",
            r#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>"#,
        );
        file(
            "designmap.xml",
            r#"<?xml version="1.0" encoding="UTF-8"?>
<Document DOMVersion="13.1" Self="d1">
<idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
<idPkg:Spread src="Spreads/Spread_s2.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
</Document>"#,
        );
        file("Spreads/Spread_s1.xml", &spread("s1", &first));
        file(
            "Spreads/Spread_s2.xml",
            &spread(
                "s2",
                r#"<Rectangle Self="r2" GeometricBounds="100 100 180 220" ItemTransform="1 0 0 1 0 0"/>
"#,
            ),
        );
        zip.finish().unwrap();
    }
    buf
}

pub(crate) fn model() -> CanvasModel {
    CanvasModel::load("doc1", &idml(), CanvasOptions::default()).expect("load")
}

fn rect(id: &str) -> ElementId {
    ElementId::Rectangle(id.into())
}

fn selections() -> Vec<Vec<ElementId>> {
    vec![
        vec![rect("r1")],
        vec![rect("turned")],
        vec![ElementId::Polygon("tri".into())],
        vec![ElementId::GraphicLine("line".into())],
        vec![ElementId::Group("g1".into())],
        vec![rect("r1"), rect("turned")],
        vec![ElementId::Group("g1".into()), rect("r1")],
        vec![rect("r1"), rect("r2")],
    ]
}

const HANDLES: [ResizeHandle; 8] = [
    ResizeHandle::North,
    ResizeHandle::South,
    ResizeHandle::East,
    ResizeHandle::West,
    ResizeHandle::NorthEast,
    ResizeHandle::NorthWest,
    ResizeHandle::SouthEast,
    ResizeHandle::SouthWest,
];

fn keys(shift: bool, alt: bool) -> GestureModifiers {
    GestureModifiers {
        shift,
        alt,
        disable_snap: true,
    }
}

fn anchor() -> Option<GestureAnchor> {
    Some(GestureAnchor {
        page_id: PageId("s1p".into()),
        point_in_page: (260.0, 200.0),
        pivot_in_page: None,
        shear_axis: None,
    })
}

/// The whole answer, comparable.
fn said(items: &[ElementGeometryItem]) -> Vec<String> {
    items.iter().map(|i| format!("{i:?}")).collect()
}

fn positive(items: &[ElementGeometryItem]) -> bool {
    items
        .iter()
        .all(|i| i.bounds[2] >= i.bounds[0] && i.bounds[3] >= i.bounds[1])
}

/// While a gesture runs, its geometry is what `element_geometry` answers
/// for the same items, and what it answers once the gesture is committed.
#[test]
fn a_running_gesture_says_where_its_targets_are() {
    let mut gestures = vec![
        GestureType::Translate,
        GestureType::Rotate,
        GestureType::Scale,
        GestureType::Shear,
    ];
    gestures.extend(HANDLES.map(|handle| GestureType::Resize { handle }));
    for ids in selections() {
        for gesture in &gestures {
            let mut m = model();
            assert!(m.gesture_geometry().is_empty(), "no gesture, no geometry");
            let h = m.begin_gesture(ids.clone(), *gesture, anchor()).unwrap();
            let rest = said(&m.element_geometry(&ids));
            for delta in [(12.0, 7.0), (-30.0, 25.0)] {
                m.update_gesture(h, delta, keys(false, false)).unwrap();
                let live = said(&m.gesture_geometry());
                let there = said(&m.element_geometry(&ids));
                assert_eq!(live, there, "{gesture:?} {ids:?}");
                assert_ne!(live, rest, "{gesture:?} {ids:?} shows no change");
            }
            let live = said(&m.gesture_geometry());
            m.commit_gesture(h).unwrap();
            let there = said(&m.element_geometry(&ids));
            assert_eq!(live, there, "{gesture:?} {ids:?}");
            assert!(m.gesture_geometry().is_empty(), "the gesture is over");
        }
    }
}

/// With Alt held the copy follows the pointer: each target's live place is
/// its copy's, under the target's own id. The commit selects the copies.
#[test]
fn an_alt_drag_shows_and_selects_the_copies() {
    for ids in selections() {
        let mut m = model();
        m.element_selection.set(ids.clone());
        let h = m
            .begin_gesture(ids.clone(), GestureType::Translate, None)
            .unwrap();
        let rest = m.element_geometry(&ids);
        m.update_gesture(h, (40.0, 30.0), keys(false, true))
            .unwrap();
        assert_eq!(
            said(&m.element_geometry(&ids)),
            said(&rest),
            "the originals stay"
        );
        let live = m.gesture_geometry();
        assert_eq!(live.len(), ids.len());
        for ((l, r), id) in live.iter().zip(&rest).zip(&ids) {
            assert_eq!(&l.id, id);
            assert_ne!((l.bounds, l.item_transform), (r.bounds, r.item_transform));
        }
        m.commit_gesture(h).unwrap();
        let copies = m.element_selection.ids.clone();
        assert_eq!(copies.len(), ids.len(), "{ids:?} -> {copies:?}");
        assert!(copies.iter().all(|c| !ids.contains(c)), "{copies:?}");
        let there = m.element_geometry(&copies);
        for (l, c) in live.iter().zip(&there) {
            assert_eq!((l.bounds, l.item_transform), (c.bounds, c.item_transform));
        }
    }
}

/// Letting go of Alt puts the original back under the pointer, and a plain
/// move keeps the selection.
#[test]
fn a_move_keeps_the_selection() {
    let mut m = model();
    let ids = vec![rect("r1")];
    m.element_selection.set(ids.clone());
    let h = m
        .begin_gesture(ids.clone(), GestureType::Translate, None)
        .unwrap();
    m.update_gesture(h, (40.0, 30.0), keys(false, true))
        .unwrap();
    m.update_gesture(h, (40.0, 30.0), keys(false, false))
        .unwrap();
    assert_eq!(said(&m.gesture_geometry()), said(&m.element_geometry(&ids)));
    m.commit_gesture(h).unwrap();
    assert_eq!(m.element_selection.ids, ids);
}

/// A line's path, `[start, end]`, in points.
fn ends(m: &CanvasModel, id: &ElementId) -> [(f32, f32); 2] {
    let path = m.path_anchors(id).expect("a path");
    let at = |i: usize| {
        let a = path.anchors[i].anchor;
        ((a[0] * 10.0).round() / 10.0, (a[1] * 10.0).round() / 10.0)
    };
    assert_eq!(path.anchors.len(), 2);
    [at(0), at(1)]
}

/// A level line has a box without a height. Each corner of it is an end of
/// the line, which goes where it is dragged while the other end stays: past
/// the other end, too, and back to level.
#[test]
fn an_end_of_a_level_line_goes_where_it_is_dragged() {
    use paged_wire::Mutation;
    let corner = |handle| GestureType::Resize { handle };
    for (gesture, dragged, delta, there) in [
        (
            corner(ResizeHandle::SouthEast),
            1,
            (20.0, 30.0),
            (320.0, 730.0),
        ),
        (
            corner(ResizeHandle::NorthEast),
            1,
            (20.0, 30.0),
            (320.0, 730.0),
        ),
        (
            corner(ResizeHandle::NorthWest),
            0,
            (-10.0, -40.0),
            (30.0, 660.0),
        ),
        (
            corner(ResizeHandle::SouthEast),
            1,
            (-290.0, 12.0),
            (10.0, 712.0),
        ),
        (
            corner(ResizeHandle::SouthEast),
            1,
            (15.0, 0.0),
            (315.0, 700.0),
        ),
    ] {
        let mut m = model();
        let line = m
            .apply_mutation(&Mutation::InsertLine {
                page_id: PageId("s1p".into()),
                start: (40.0, 700.0),
                end: (300.0, 700.0),
            })
            .unwrap()
            .created_id
            .unwrap();
        let rest = ends(&m, &line);
        let h = m.begin_gesture(vec![line.clone()], gesture, None).unwrap();
        m.update_gesture(h, delta, keys(false, false)).unwrap();
        m.commit_gesture(h).unwrap();
        let now = ends(&m, &line);
        assert_eq!(now[dragged], there, "{gesture:?} {delta:?}");
        assert_eq!(now[1 - dragged], rest[1 - dragged]);
        // Its box is the line's.
        let item = &m.element_geometry(std::slice::from_ref(&line))[0];
        let [top, left, bottom, right] = item.bounds;
        assert!((bottom - top - (now[0].1 - now[1].1).abs()).abs() < 0.1);
        assert!((right - left - (now[0].0 - now[1].0).abs()).abs() < 0.1);
    }
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: 48,
        failure_persistence: None,
        ..ProptestConfig::default()
    })]

    /// However far a handle is dragged, past the opposite side or not, the
    /// box shown and the box written have a positive size.
    #[test]
    fn a_resize_keeps_a_positive_box(
        handle in 0usize..8,
        which in 0usize..8,
        dx in -700.0f32..700.0,
        dy in -700.0f32..700.0,
        shift in any::<bool>(),
        alt in any::<bool>(),
    ) {
        let ids = selections()[which].clone();
        let mut m = model();
        let gesture = GestureType::Resize { handle: HANDLES[handle] };
        let h = m.begin_gesture(ids.clone(), gesture, None).unwrap();
        m.update_gesture(h, (dx, dy), keys(shift, alt)).unwrap();
        let live = m.gesture_geometry();
        prop_assert!(positive(&live), "{live:?}");
        m.commit_gesture(h).unwrap();
        let done = m.element_geometry(&ids);
        prop_assert!(positive(&done), "{done:?}");
        prop_assert_eq!(said(&live), said(&done));
        // The members of a group, too.
        let members = m.element_geometry(&[rect("ga"), rect("gb"), rect("r1"), rect("turned")]);
        prop_assert!(positive(&members), "{members:?}");
    }
}
