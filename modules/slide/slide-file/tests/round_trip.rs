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

//! A PowerPoint file as a whole Paged document, and back (slide ADR 728).

// Test names carry their feature (`__feat__…`, the cockpit's test map).
#![allow(non_snake_case)]

use std::collections::BTreeMap;
use std::path::PathBuf;

use paged_ooxml::opc::ZipEntry;
use paged_ooxml::OpcPackage;
use slide_file::{parts, Format};

fn fixture(name: &str) -> Vec<u8> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../slide-conformance/fixtures");
    std::fs::read(dir.join(name)).unwrap()
}

#[test]
fn a_document_keeps_the_deck_its_report_and_every_workbook__feat__plugin_slide_charts() {
    let bytes = fixture("charts.pptx");
    let deck = slide_file::open(&bytes, "charts").unwrap();
    let kept = parts::of(&deck.paged);
    assert_eq!(kept[parts::SOURCE], bytes);
    let report: serde_json::Value = serde_json::from_slice(&kept[parts::REPORT]).unwrap();
    assert_eq!(report, serde_json::to_value(&deck.report).unwrap());

    let index: parts::Charts = serde_json::from_slice(&kept[parts::CHARTS]).unwrap();
    assert_eq!(index.charts.len(), 5);
    assert_eq!(deck.report.charts.len(), 5);
    let pkg = OpcPackage::read(&bytes).unwrap();
    for c in &deck.report.charts {
        let chart = &index.charts[&c.part];
        assert!(!chart.edited);
        let xlsx = &kept[&format!("{}{}", parts::PREFIX, chart.workbook)];
        assert!(xlsx.starts_with(b"PK"), "{}", c.part);
        match c.origin {
            // An embedded workbook is kept as the deck has it.
            slide_sheet::Origin::Embedded => assert_eq!(
                Some(&xlsx[..]),
                c.embedded_part.as_deref().and_then(|p| pkg.part(p))
            ),
            slide_sheet::Origin::Synthesized => assert_eq!(c.part, "ppt/charts/chart5.xml"),
        }
    }
    let by = |p: &str| {
        let chart = deck.report.charts.iter().find(|c| c.part == p);
        chart.unwrap().drawn_by
    };
    assert_eq!(by("ppt/charts/chart2.xml"), "slide");
    assert_eq!(by("ppt/charts/chart4.xml"), "sheet");
}

#[test]
fn a_document_carries_the_faces_its_deck_embeds() {
    let bytes = fixture("fonts.pptx");
    let deck = slide_file::open(&bytes, "fonts").unwrap();
    let archive = entries(&deck.paged);
    let faces = paged_store::fonts::carried_faces(|p| archive.get(p).cloned().map(Into::into));
    assert_eq!(faces.len(), 7);
    assert!(faces.iter().all(|f| f.bytes.starts_with(&[0, 1, 0, 0])));
    assert_eq!(faces, slide_file::embedded_faces(&deck.paged));
    assert_eq!(faces, slide_file::deck_faces(&bytes));
}

/// Every part of a container.
fn entries(paged: &[u8]) -> BTreeMap<String, Vec<u8>> {
    let entries = paged_ooxml::opc::read_zip(paged, 1 << 30).unwrap();
    entries
        .into_iter()
        .filter_map(|e| match e {
            ZipEntry::File { name, bytes } => Some((name, bytes)),
            ZipEntry::Dir { .. } => None,
        })
        .collect()
}

/// The slides of a package in show order: part, hidden, notes.
fn slides(pptx: &[u8]) -> Vec<(String, bool, String)> {
    pptx_import::import_pptx(pptx)
        .unwrap()
        .slides
        .iter()
        .map(|s| (s.part.clone(), s.hidden, format!("{:?}", s.notes)))
        .collect()
}

#[test]
fn a_deck_nobody_edited_is_written_as_it_was() {
    for name in [
        "charts.pptx",
        "comments.pptx",
        "animations.pptx",
        "motion.pptx",
        "fonts.pptx",
    ] {
        let bytes = fixture(name);
        let deck = slide_file::open(&bytes, name).unwrap();
        let out = slide_file::export(&deck.paged, Format::Pptx, &BTreeMap::new()).unwrap();
        assert_eq!(slides(&out.bytes), slides(&bytes), "{name}");
        let (before, after) = (
            OpcPackage::read(&bytes).unwrap(),
            OpcPackage::read(&out.bytes).unwrap(),
        );
        for part in before.names().filter(|n| n.starts_with("ppt/slides/")) {
            assert_eq!(before.part(part), after.part(part), "{name}: {part}");
        }
    }
}

#[test]
fn a_template_says_so_by_its_content() {
    let bytes = fixture("charts.pptx");
    let deck = slide_file::open(&bytes, "charts").unwrap();
    assert!(!deck.template);
    for (format, template) in [(Format::Potx, true), (Format::Ppsx, false)] {
        let out = slide_file::export(&deck.paged, format, &BTreeMap::new()).unwrap();
        let again = slide_file::open(&out.bytes, "charts").unwrap();
        assert_eq!(again.template, template, "{format:?}");
        assert_eq!(slides(&out.bytes), slides(&bytes));
    }
}

#[test]
fn a_document_from_no_deck_has_none_to_write() {
    let doc = paged_scene::Document::default();
    let paged = paged_store::package::wrap_document(&doc, "plain", 100.0, 100.0).unwrap();
    assert!(!slide_file::is_deck(&paged));
    let e = slide_file::export(&paged, Format::Pptx, &BTreeMap::new()).unwrap_err();
    assert_eq!(e, slide_file::NOT_FROM_A_DECK);
}
