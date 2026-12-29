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

//! The Word OPEN-CHECK lane: Word opens what Paged writes without a repair
//! or an error.
//!
//! Three steps, the middle one a maintainer's (macOS + Microsoft Word, with
//! no document open):
//!
//! ```text
//! PAGED_ORACLE_BUILD=<dir> cargo nextest run -p docx-conformance \
//!     --run-ignored only word_opencheck::write_the_paged_files
//! modules/doc/scripts/word-opencheck.sh <dir>
//! PAGED_ORACLE_BUILD=<dir> cargo nextest run -p docx-conformance \
//!     --run-ignored only word_opencheck::record_what_word_made_of_them
//! ```
//!
//! The recording (`oracle/word/recorded/opencheck.tsv`) is committed, with
//! a hash of each file Word was given. The replay test writes every case
//! again: a case whose bytes are no longer the recorded ones was not opened
//! by Word as it is written now, and the lane says so until it is recorded
//! again. A deliberately broken control file proves the lane sees a file
//! Word does not take.
//!
//! Every case gates but the `RULINGS`: the cases whose fixture holds what
//! Word refuses by design, recorded with Word's answer to the fixture as the
//! evidence. A case whose fixture Word refuses and that is not a ruling
//! fails the replay: its fixture is to be fixed, not the case skipped.

use std::path::PathBuf;

use docx_conformance::{
    content_controls_docx, headers_docx, hidden_text_docx, inline_wrappers_docx,
    nested_wrappers_docx, real_docx_docx, structure_docx, theme_docx, tracked_changes_docx,
};
use docx_export::{EditSet, RunEdit, StructuralEdit};
use paged_ooxml::OpcPackage;

use crate::written::DocSession;

fn build_dir() -> PathBuf {
    std::env::var_os("PAGED_ORACLE_BUILD")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("oracle/word/build/opencheck")
        })
}

fn recorded() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("oracle/word/recorded/opencheck.tsv")
}

/// FNV-1a, 64 bit, of a written file.
fn hash(bytes: &[u8]) -> String {
    format!("{:016x}", paged_pixel::fnv1a_64(bytes))
}

/// One written file, and the fixture it was written from (none for a file
/// written whole).
struct Case {
    name: &'static str,
    fixture: Option<(&'static str, Vec<u8>)>,
    written: Vec<u8>,
}

/// A fixture saved after `edits`, every edit applied.
fn edited(name: &'static str, fixture: (&'static str, Vec<u8>), edits: EditSet) -> Case {
    let session = DocSession::load(&fixture.1).unwrap();
    let (written, skips) = session.save_edited(&edits).unwrap();
    assert!(skips.is_empty(), "{name}: {skips:?}");
    assert!(written != fixture.1, "{name}: nothing was written");
    Case {
        name,
        fixture: Some(fixture),
        written,
    }
}

fn text(block: usize, run: usize, new: &str) -> EditSet {
    EditSet {
        runs: vec![RunEdit::text(block, run, new)],
        ..Default::default()
    }
}

/// A document written from the editor's model, with no `.docx` behind it.
fn native() -> Vec<u8> {
    let input: docx_export::NativeDocIn = serde_json::from_value(serde_json::json!({
        "stories": [{
            "selfId": "Story/u1",
            "paragraphs": [
                { "paragraphStyle": "ParagraphStyle/Heading 1", "runs": [{ "text": "Plan" }] },
                { "paragraphStyle": "ParagraphStyle/$ID/NormalParagraphStyle", "runs": [
                    { "text": "Ship it " },
                    { "text": "now", "fontStyle": "Bold", "fillColor": "Color/Red" }
                ] },
                { "paragraphStyle": "ParagraphStyle/Bullet", "runs": [{ "text": "One" }] }
            ]
        }],
        "styles": [
            { "collection": "paragraph", "styleId": "ParagraphStyle/Heading 1", "name": "Heading 1",
              "basedOn": "ParagraphStyle/$ID/NormalParagraphStyle",
              "entries": [
                { "path": "characterFontSize", "value": { "type": "length", "value": 20 } },
                { "path": "characterFontStyle", "value": { "type": "text", "value": "Bold" } }
              ] },
            { "collection": "paragraph", "styleId": "ParagraphStyle/Bullet", "name": "Bullet",
              "entries": [ { "path": "paragraphListType", "value": { "type": "enum", "value": "BulletList" } } ] }
        ],
        "colors": { "Color/Red": "FF0000" },
        "page": { "widthPt": 595.0, "heightPt": 842.0, "marginTopPt": 72.0, "marginLeftPt": 54.0 }
    }))
    .unwrap();
    doc_file::files::native_docx(&input).unwrap().0
}

/// The cases Word cannot open for what their fixture is made of, by design:
/// recorded, with Word refusing the fixture itself as the evidence, and
/// never a gate.
///
/// Custom XML markup (`w:customXml`). Word 16 answers a document that holds
/// it with a prompt before it opens it, whatever else the document holds.
/// Found by halving with Word 16.115.2 (2026-11-30): the inline wrappers
/// fixture without its one custom XML element opens, the same fixture with
/// only that element left among its wrappers does not. The recording
/// carries both fixtures refused (`orig-wrappers`, `orig-nested-wrappers`)
/// and opened with their custom XML elements as smart tags
/// (`orig-smart-tags`, `orig-nested-smart-tags`). The importer's tests need
/// the elements, so the two fixtures keep them; the smart tag versions are
/// cases that gate (`smart-tags-edit`, `nested-smart-tags-edit`,
/// `delete-paragraph`).
const RULINGS: &[&str] = &["wrappers-edit", "nested-wrappers-edit"];

/// A wrappers fixture with its custom XML elements written as smart tags
/// (the same `w:uri` and `w:element`), which Word takes.
fn smart_tags(docx: Vec<u8>) -> Vec<u8> {
    let mut pkg = OpcPackage::read(&docx).unwrap();
    let xml = String::from_utf8(pkg.part("word/document.xml").unwrap().to_vec()).unwrap();
    assert!(xml.contains("<w:customXml "), "no custom XML to write");
    let xml = xml
        .replace("<w:customXml ", "<w:smartTag ")
        .replace("</w:customXml>", "</w:smartTag>");
    pkg.set_part("word/document.xml", xml.into_bytes());
    pkg.write().unwrap()
}

/// The written files Word is given: the save-back patch on a Word-saved
/// document and on the constructs it steps around, a paragraph removed, and
/// the two writers that make a whole package.
fn cases() -> Vec<Case> {
    vec![
        edited(
            "real-edit",
            ("real", real_docx_docx()),
            text(0, 0, "Edited"),
        ),
        edited(
            "wrappers-edit",
            ("wrappers", inline_wrappers_docx()),
            text(0, 4, "!"),
        ),
        edited(
            "nested-wrappers-edit",
            ("nested-wrappers", nested_wrappers_docx()),
            text(2, 2, " done"),
        ),
        edited(
            "smart-tags-edit",
            ("smart-tags", smart_tags(inline_wrappers_docx())),
            text(0, 4, "!"),
        ),
        edited(
            "nested-smart-tags-edit",
            ("nested-smart-tags", smart_tags(nested_wrappers_docx())),
            text(2, 2, " done"),
        ),
        edited(
            "tracked-edit",
            ("tracked", tracked_changes_docx()),
            text(1, 0, "Before! "),
        ),
        edited(
            "delete-paragraph",
            ("smart-tags", smart_tags(inline_wrappers_docx())),
            EditSet {
                structural: vec![StructuralEdit::DeleteParagraph { block: 3 }],
                ..Default::default()
            },
        ),
        edited("theme-edit", ("theme", theme_docx()), text(0, 0, "Edited")),
        edited(
            "structure-edit",
            ("structure", structure_docx()),
            text(0, 0, "Edited"),
        ),
        edited(
            "headers-edit",
            ("headers", headers_docx()),
            text(0, 0, "Edited"),
        ),
        edited(
            "controls-edit",
            ("controls", content_controls_docx()),
            text(0, 0, "Edited"),
        ),
        edited(
            "hidden-edit",
            ("hidden", hidden_text_docx()),
            text(3, 0, "Edited"),
        ),
        Case {
            name: "native",
            fixture: None,
            written: native(),
        },
        Case {
            name: "rewrite",
            fixture: None,
            written: docx_export::write_docx(&docx_import::import_docx(&headers_docx()).unwrap())
                .unwrap()
                .0,
        },
    ]
}

/// A file Word must not take as it is: a fixture Word opens, its main part
/// cut off mid-element.
fn broken_control() -> Vec<u8> {
    let mut pkg = OpcPackage::read(&real_docx_docx()).unwrap();
    let xml = pkg.part("word/document.xml").unwrap().to_vec();
    pkg.set_part("word/document.xml", xml[..xml.len() / 2].to_vec());
    pkg.write().unwrap()
}

#[test]
#[ignore = "maintainer: writes the open-check lane's Paged files: PAGED_ORACLE_BUILD=<dir> cargo nextest run -p docx-conformance --run-ignored only word_opencheck::write_the_paged_files, then modules/doc/scripts/word-opencheck.sh <dir>"]
fn write_the_paged_files() {
    let dir = build_dir();
    std::fs::create_dir_all(&dir).unwrap();
    for case in cases() {
        std::fs::write(dir.join(format!("{}.docx", case.name)), &case.written).unwrap();
        // The fixture as it is, for a baseline: a case made from a fixture
        // Word does not take says nothing about the writer.
        if let Some((fixture, bytes)) = &case.fixture {
            std::fs::write(dir.join(format!("orig-{fixture}.docx")), bytes).unwrap();
        }
    }
    std::fs::write(dir.join("control-broken.docx"), broken_control()).unwrap();
}

#[test]
#[ignore = "maintainer: records the open-check lane after modules/doc/scripts/word-opencheck.sh <dir>: PAGED_ORACLE_BUILD=<dir> cargo nextest run -p docx-conformance --run-ignored only word_opencheck::record_what_word_made_of_them"]
fn record_what_word_made_of_them() {
    let dir = build_dir();
    let mut rows = vec!["case\thash\topened\trepaired\tbaseline\tword".to_string()];
    let took = |case: &str| -> bool {
        std::fs::read_to_string(dir.join(format!("{case}.meta")))
            .unwrap_or_default()
            .contains(" OK name=")
    };
    let cases = cases();
    let mut names: Vec<String> = std::fs::read_dir(&dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.ends_with(".docx"))
        .collect();
    names.sort();
    for n in names {
        let case = n.trim_end_matches(".docx");
        let bytes = std::fs::read(dir.join(&n)).unwrap();
        // The driver's line: `OK name=<name> paragraphs=<n>`, or what Word
        // answered instead (an error, or nothing before the timeout).
        let meta = std::fs::read_to_string(dir.join(format!("{case}.meta"))).unwrap_or_default();
        let meta = meta.lines().next().unwrap_or("").trim().to_string();
        let opened = meta.contains(" OK name=");
        let repaired = !opened || meta.to_lowercase().contains("repair");
        // Whether Word took the fixture the case was written from.
        let baseline = match cases.iter().find(|c| c.name == case) {
            Some(Case {
                fixture: Some((fixture, _)),
                ..
            }) => {
                if took(&format!("orig-{fixture}")) {
                    "opens"
                } else {
                    "refused"
                }
            }
            _ => "-",
        };
        rows.push(format!(
            "{case}\t{}\t{}\t{}\t{baseline}\t{}",
            hash(&bytes),
            if opened { "yes" } else { "no" },
            if repaired { "yes" } else { "no" },
            if meta.is_empty() { "-" } else { &meta }
        ));
    }
    std::fs::create_dir_all(recorded().parent().unwrap()).unwrap();
    std::fs::write(recorded(), rows.join("\n") + "\n").unwrap();
}

/// CI: Word opened every case without a repair, the files are still the
/// ones it opened, and the broken control was caught.
#[test]
#[allow(non_snake_case)]
fn word_opens_what_paged_writes_without_repair__feat__plugin_doc_save_back() {
    let text = std::fs::read_to_string(recorded()).expect("recorded/opencheck.tsv");
    let rows: Vec<Vec<&str>> = text
        .lines()
        .skip(1)
        .map(|l| l.split('\t').collect())
        .collect();
    let row = |case: &str| rows.iter().find(|r| r[0] == case);
    let control = row("control-broken").expect("the broken control was not recorded");
    assert_eq!(
        (control[2], control[3]),
        ("no", "yes"),
        "the lane must see a file Word does not take"
    );
    let cases = cases();
    assert!(cases.len() >= 9);
    for ruling in RULINGS {
        assert!(
            cases.iter().any(|c| c.name == *ruling),
            "{ruling}: a ruling names no case"
        );
    }
    let mut gated = 0;
    for case in &cases {
        let name = case.name;
        let r = row(name).unwrap_or_else(|| panic!("{name}: not recorded"));
        assert_eq!(
            r[1],
            hash(&case.written),
            "{name}: the written file is not the one Word opened; run the lane again \
             (this file's header)"
        );
        if RULINGS.contains(&name) {
            // Word refuses the fixture itself, by design: recorded, not a
            // gate. A ruling whose fixture Word opens is a case that gates.
            assert_eq!(
                r[4], "refused",
                "{name}: Word opened the fixture; take the case off RULINGS"
            );
            continue;
        }
        assert_ne!(
            r[4], "refused",
            "{name}: Word refused the fixture itself; fix the fixture (or record a ruling)"
        );
        gated += 1;
        assert_eq!((r[2], r[3]), ("yes", "no"), "{name}: {}", r[5]);
    }
    assert_eq!(gated, cases.len() - RULINGS.len(), "{gated} cases gate");
}
