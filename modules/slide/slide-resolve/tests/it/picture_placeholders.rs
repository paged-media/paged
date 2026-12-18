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

//! A picture placeholder stays the layout's placeholder (slide ADR 712,
//! amended 2026-12-18): an empty one on a slide is an item, drawn as
//! nothing, in the layout's box; a filled one (`p:pic` with `p:ph
//! type="pic"`) is a picture that keeps its placeholder's type and index.

use std::path::Path;

use paged_ooxml::opc::OpcPackage;
use slide_resolve::model::{Item, ItemKind, Paint};

/// `placeholders.pptx`: slide 8 is the Picture with Caption layout, its
/// picture placeholder (`p:ph type="pic" idx="1"`) empty.
fn fixture() -> Vec<u8> {
    std::fs::read(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../slide-conformance/fixtures/placeholders.pptx"),
    )
    .unwrap()
}

/// The empty picture placeholder of slide 8 as PowerPoint writes it once a
/// picture is put in it: a `p:pic` named "Paper fold" with the same `p:ph`,
/// its box still the layout's.
fn filled() -> Vec<u8> {
    let mut pkg = OpcPackage::read(&fixture()).unwrap();
    let text =
        |pkg: &OpcPackage, name: &str| String::from_utf8(pkg.part(name).unwrap().to_vec()).unwrap();
    let slide = text(&pkg, "ppt/slides/slide8.xml");
    let start = slide.find(r#"<p:sp><p:nvSpPr><p:cNvPr id="6""#).unwrap();
    let end = start + slide[start..].find("</p:sp>").unwrap() + "</p:sp>".len();
    let pic = r#"<p:pic><p:nvPicPr><p:cNvPr id="6" name="Paper fold"/><p:cNvPicPr><a:picLocks noGrp="1" noChangeAspect="1"/></p:cNvPicPr><p:nvPr><p:ph type="pic" idx="1"/></p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr/></p:pic>"#;
    let slide = format!("{}{pic}{}", &slide[..start], &slide[end..]);
    let rels = text(&pkg, "ppt/slides/_rels/slide8.xml.rels").replace(
        "</Relationships>",
        r#"<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/paper-fold.jpeg"/></Relationships>"#,
    );
    let jpeg = pkg.part("docProps/thumbnail.jpeg").unwrap().to_vec();
    pkg.set_part("ppt/slides/slide8.xml", slide.into_bytes());
    pkg.set_part("ppt/slides/_rels/slide8.xml.rels", rels.into_bytes());
    pkg.set_part("ppt/media/paper-fold.jpeg", jpeg);
    pkg.write().unwrap()
}

fn slide8(bytes: &[u8]) -> Vec<Item> {
    let deck = slide_resolve::resolve(&pptx_import::import_pptx(bytes).unwrap());
    deck.slides[7].items.clone()
}

/// The item's box on the page (no rotation here).
fn bbox(it: &Item) -> (f64, f64, f64, f64) {
    (it.transform[4], it.transform[5], it.w, it.h)
}

fn near(a: (f64, f64, f64, f64), b: (f64, f64, f64, f64)) -> bool {
    [(a.0, b.0), (a.1, b.1), (a.2, b.2), (a.3, b.3)]
        .iter()
        .all(|(x, y)| (x - y).abs() < 1.0)
}

/// PowerPoint's box of the picture placeholder on slide 8
/// (`placeholders.ppt.json`).
const LAYOUT_BOX: (f64, f64, f64, f64) = (408.125, 77.75, 486.0, 383.75);

#[test]
fn an_empty_picture_placeholder_on_a_slide_is_an_item_drawn_as_nothing() {
    let items = slide8(&fixture());
    let slot = items
        .iter()
        .find(|it| it.meta.shape_id == 6)
        .expect("the empty picture placeholder is kept");
    assert_eq!(slot.meta.placeholder, Some(("pic".to_string(), Some(1))));
    let ItemKind::Shape {
        fill, stroke, text, ..
    } = &slot.kind
    else {
        panic!("an empty placeholder is a shape: {:?}", slot.kind)
    };
    assert!(matches!(fill, Paint::None));
    assert!(stroke.is_none() && text.is_none());
    assert!(near(bbox(slot), LAYOUT_BOX), "{:?}", bbox(slot));
    // The title and the caption beside it are what they were.
    let placeholders: Vec<_> = items
        .iter()
        .filter_map(|it| it.meta.placeholder.clone())
        .collect();
    assert_eq!(
        placeholders,
        vec![
            ("title".to_string(), None),
            ("pic".to_string(), Some(1)),
            ("body".to_string(), Some(2)),
        ]
    );
}

#[test]
fn a_filled_picture_placeholder_is_a_picture_that_keeps_its_placeholder() {
    let items = slide8(&filled());
    let pic = items
        .iter()
        .find(|it| it.meta.shape_id == 6)
        .expect("the picture is drawn");
    assert_eq!(pic.name, "Paper fold");
    let ItemKind::Picture { image_part, .. } = &pic.kind else {
        panic!("a filled placeholder is a picture: {:?}", pic.kind)
    };
    assert_eq!(image_part, "ppt/media/paper-fold.jpeg");
    assert_eq!(pic.meta.placeholder, Some(("pic".to_string(), Some(1))));
    // No box of its own: the layout's.
    assert!(near(bbox(pic), LAYOUT_BOX), "{:?}", bbox(pic));
}
