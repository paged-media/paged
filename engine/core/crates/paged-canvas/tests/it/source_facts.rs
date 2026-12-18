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

//! Engine ADR 1393 — what an inspector's source facts read: a picture's
//! size in pixels beside its resolution, an item inherited from a master
//! says so as a lock reason, and a picture's turn is a path of the object
//! model (`imageContentRotationAngle`), read as its transform decomposes
//! and written about the centre of the frame's box.

use std::io::{Cursor, Write};

use base64::Engine as _;
use paged_canvas::channel::Mutation;
use paged_canvas::explain::{ExplainAspect, LockReason};
use paged_canvas::{CanvasModel, CanvasOptions, ElementId};
use paged_mutate::{PropertyPath, Value};

const NS: &str =
    r#"xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0""#;

/// A 24 × 36 px picture.
fn data_uri() -> String {
    let img = image::RgbaImage::from_fn(24, 36, |x, _| image::Rgba([(x * 8) as u8, 40, 200, 255]));
    let mut out = Cursor::new(Vec::new());
    img.write_to(&mut out, image::ImageFormat::Png)
        .expect("encode png");
    format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(out.into_inner())
    )
}

/// Master `um` ("A-Master") holds the picture frame `mimg`; page `p1`
/// applies it and holds `img`, the same picture at half size, and `bare`,
/// a frame whose picture has no transform of its own.
fn idml() -> Vec<u8> {
    let uri = data_uri();
    let image = |id: &str, transform: &str| {
        format!(
            r#"<Image Self="{id}i" ItemTransform="{transform}"><Link Self="{id}l" LinkResourceURI="{uri}"/></Image>"#
        )
    };
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(Cursor::new(&mut buf));
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        let mut put = |name: &str, body: String| {
            zip.start_file(name, opts).unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        };
        put(
            "mimetype",
            "application/vnd.adobe.indesign-idml-package".to_string(),
        );
        put(
            "designmap.xml",
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<Document {NS} Self="d1">
<idPkg:MasterSpread src="MasterSpreads/MasterSpread_um.xml"/>
<idPkg:Spread src="Spreads/Spread_s1.xml"/>
</Document>"#
            ),
        );
        put(
            "MasterSpreads/MasterSpread_um.xml",
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:MasterSpread {NS}><MasterSpread Self="um" Name="A-Master">
<Page Self="ump" Name="A" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>
<Rectangle Self="mimg" GeometricBounds="40 40 76 64" ItemTransform="1 0 0 1 0 0">{}</Rectangle>
</MasterSpread></idPkg:MasterSpread>"#,
                image("mimg", "1 0 0 1 40 40")
            ),
        );
        put(
            "Spreads/Spread_s1.xml",
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread {NS}>
<Spread Self="s1" PageCount="1" ItemTransform="1 0 0 1 0 0">
<Page Self="p1" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0" AppliedMaster="um"/>
<Rectangle Self="img" GeometricBounds="200 100 300 200" ItemTransform="1 0 0 1 0 0">{}</Rectangle>
<Rectangle Self="bare" GeometricBounds="400 100 500 200" ItemTransform="1 0 0 1 0 0"/>
</Spread></idPkg:Spread>"#,
                image("img", "0.5 0 0 0.5 110 210")
            ),
        );
        zip.finish().unwrap();
    }
    buf
}

fn model() -> CanvasModel {
    CanvasModel::load("source-facts", &idml(), CanvasOptions::default()).expect("load")
}

fn rect(id: &str) -> ElementId {
    ElementId::Rectangle(id.into())
}

fn read(m: &CanvasModel, id: &str, path: PropertyPath) -> Option<Value> {
    m.element_properties(&rect(id))
        .expect("element properties")
        .entries
        .into_iter()
        .find(|e| e.path == path)
        .and_then(|e| e.value)
}

fn angle(m: &CanvasModel, id: &str) -> Option<f32> {
    match read(m, id, PropertyPath::ImageContentRotationAngle) {
        Some(Value::Length(a)) => a,
        other => panic!("imageContentRotationAngle of {id}: {other:?}"),
    }
}

fn matrix(m: &CanvasModel, id: &str, path: PropertyPath) -> [f32; 6] {
    match read(m, id, path) {
        Some(Value::Transform(Some(t))) => t,
        other => panic!("{path:?} of {id}: {other:?}"),
    }
}

#[test]
fn a_picture_reads_its_size_in_pixels() {
    let m = model();
    let x = m.explain(&rect("img"), ExplainAspect::All);
    let link = x.link.expect("a link");
    assert_eq!(link.pixel_size, Some([24, 36]));
    assert!(!x.lock.locked, "a page's own item is not locked");
}

#[test]
fn a_masters_item_is_locked_as_inherited_from_the_master() {
    let m = model();
    let x = m.explain(&rect("mimg"), ExplainAspect::All);
    assert!(x.lock.locked);
    assert_eq!(
        x.lock.reasons,
        [LockReason::Master {
            id: "um".into(),
            name: "A-Master".into()
        }]
    );
    assert_eq!(x.link.expect("its picture").pixel_size, Some([24, 36]));
}

/// Direct Layout 11.18's acceptance, engine half: the picture turned to
/// −7.25° keeps its scale and the point under the frame's centre; the
/// frame's angle and box do not change; undo is exact.
#[test]
fn a_pictures_turn_is_a_path_about_the_frames_centre() {
    let mut m = model();
    assert_eq!(angle(&m, "img"), Some(0.0));
    assert_eq!(angle(&m, "bare"), None, "no transform of its own");
    let frame_before = matrix(&m, "img", PropertyPath::FrameTransform);
    let bounds_before = read(&m, "img", PropertyPath::FrameBounds);
    let before = matrix(&m, "img", PropertyPath::ImageContentTransform);
    m.apply_mutation(&Mutation::SetElementProperty {
        element_id: rect("img"),
        path: PropertyPath::ImageContentRotationAngle,
        value: Value::Length(Some(-7.25)),
    })
    .expect("turn the picture");
    assert!((angle(&m, "img").unwrap() + 7.25).abs() < 1e-3);
    let after = matrix(&m, "img", PropertyPath::ImageContentTransform);
    let d = paged_mutate::operation::decompose_transform(Some(after));
    assert!((d.scale_x - 0.5).abs() < 1e-4 && (d.scale_y - 0.5).abs() < 1e-4);
    // The picture's point under the frame's centre (150, 250) stays.
    let under = |t: [f32; 6]| {
        let det = t[0] * t[3] - t[1] * t[2];
        let (x, y) = (150.0 - t[4], 250.0 - t[5]);
        ((t[3] * x - t[2] * y) / det, (t[0] * y - t[1] * x) / det)
    };
    let (a, b) = (under(before), under(after));
    assert!(
        (a.0 - b.0).abs() < 1e-3 && (a.1 - b.1).abs() < 1e-3,
        "{a:?} {b:?}"
    );
    assert_eq!(
        matrix(&m, "img", PropertyPath::FrameTransform),
        frame_before
    );
    assert_eq!(read(&m, "img", PropertyPath::FrameBounds), bounds_before);
    m.undo().expect("undo");
    assert_eq!(
        matrix(&m, "img", PropertyPath::ImageContentTransform),
        before
    );

    // A picture with no transform of its own is not turned.
    assert!(m
        .apply_mutation(&Mutation::SetElementProperty {
            element_id: rect("bare"),
            path: PropertyPath::ImageContentRotationAngle,
            value: Value::Length(Some(10.0)),
        })
        .is_err());
}
