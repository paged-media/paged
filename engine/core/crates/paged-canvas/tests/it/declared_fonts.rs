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

//! Engine ADR 1500 — the `declaredFonts` lookup: the font list of the IDML
//! a document was opened from (`Resources/Fonts.xml`), each font with its
//! style, PostScript name and the status InDesign recorded, and whether
//! this editor has the family; none for a document with no such list.

use std::io::{Cursor, Read, Write};

use paged_canvas::lookup::{LookupAnswer, LookupQuery};
use paged_canvas::{CanvasModel, CanvasOptions};

const FONTS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<idPkg:Fonts xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0">
  <FontFamily Self="di1" Name="Inter">
    <Font Self="di1a" FontFamily="Inter" Name="Inter Regular" PostScriptName="Inter-Regular" Status="Installed" FontStyleName="Regular" FontType="TrueType"/>
  </FontFamily>
  <FontFamily Self="di2" Name="Minion Pro">
    <Font Self="di2a" FontFamily="Minion Pro" Name="Minion Pro Bold" PostScriptName="MinionPro-Bold" Status="NotAvailable" FontStyleName="Bold" FontType="OpenTypeCFF"/>
  </FontFamily>
</idPkg:Fonts>"#;

/// A blank IDML with `extra` parts added, each in place of the blank's
/// part of that name.
fn with_parts(extra: &[(&str, &str)]) -> Vec<u8> {
    let blank = paged_canvas::blank::blank_idml(612.0, 792.0);
    let mut src = zip::ZipArchive::new(Cursor::new(blank)).expect("a zip");
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(Cursor::new(&mut buf));
        for i in 0..src.len() {
            let mut f = src.by_index(i).expect("an entry");
            let name = f.name().expect("its name").to_string();
            if extra.iter().any(|(n, _)| *n == name) {
                continue;
            }
            let method = if name == "mimetype" {
                zip::CompressionMethod::Stored
            } else {
                zip::CompressionMethod::Deflated
            };
            let mut body = Vec::new();
            f.read_to_end(&mut body).expect("read");
            zip.start_file(
                name,
                zip::write::SimpleFileOptions::default().compression_method(method),
            )
            .unwrap();
            zip.write_all(&body).unwrap();
        }
        for (name, body) in extra {
            zip.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }
    buf
}

/// A declared font: family, style, PostScript name, status, and whether
/// this editor has it.
type Declared = (String, Option<String>, Option<String>, Option<String>, bool);

fn declared(m: &CanvasModel) -> Vec<Declared> {
    match m.lookup(&LookupQuery::DeclaredFonts) {
        LookupAnswer::DeclaredFonts(fonts) => fonts
            .into_iter()
            .map(|f| (f.family, f.style, f.post_script_name, f.status, f.available))
            .collect(),
        other => panic!("another answer: {other:?}"),
    }
}

#[test]
fn an_idmls_font_list_is_declared_with_its_status_and_what_this_editor_has() {
    let inter = std::fs::read(
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf"),
    )
    .expect("read Inter.ttf");
    let mut m = CanvasModel::load(
        "declared",
        &with_parts(&[("Resources/Fonts.xml", FONTS)]),
        CanvasOptions::default(),
    )
    .expect("load");
    m.register_font(paged_canvas::FontEntry {
        family: "Inter".into(),
        style: None,
        bytes: inter.into(),
    })
    .expect("register Inter");
    let s = |v: &str| Some(v.to_string());
    assert_eq!(
        declared(&m),
        [
            (
                "Inter".into(),
                s("Regular"),
                s("Inter-Regular"),
                s("Installed"),
                true
            ),
            (
                "Minion Pro".into(),
                s("Bold"),
                s("MinionPro-Bold"),
                s("NotAvailable"),
                false
            ),
        ]
    );
    // The query and its answer travel as the wire spells them.
    let q: LookupQuery =
        serde_json::from_value(serde_json::json!({ "kind": "declaredFonts" })).expect("a query");
    let a = serde_json::to_value(m.lookup(&q)).expect("json");
    assert_eq!(a["kind"], "declaredFonts");
    assert_eq!(a["answer"][1]["postScriptName"], "MinionPro-Bold");
}

#[test]
fn a_document_without_a_font_list_declares_none() {
    let m = CanvasModel::load(
        "blank",
        &paged_canvas::blank::blank_idml(612.0, 792.0),
        CanvasOptions::default(),
    )
    .expect("load");
    assert!(declared(&m).is_empty());
}
