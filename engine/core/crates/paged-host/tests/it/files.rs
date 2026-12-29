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

//! Engine ADR 1535 — another application's file opens as a document through
//! the host's one door, carries its fonts, and is written back.

use std::path::{Path, PathBuf};

use paged_host::export::ExportFormat;
use paged_host::links::{fonts, FontOrigin, FontStatus};
use paged_host::{
    App, AppOptions, ErrorKind, MadeFrom, Notice, NoticeSink, OpenOptions, PdfExportOptions,
};

fn deck(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/slide/slide-conformance/fixtures")
        .join(name)
}

fn app() -> App {
    App::new(AppOptions {
        notices: NoticeSink::Keep,
        assets: OpenOptions {
            no_system_fonts: true,
            ..OpenOptions::default()
        },
        ..AppOptions::default()
    })
}

fn slides(pptx: &[u8]) -> usize {
    pptx_import::import_pptx(pptx).unwrap().slides.len()
}

#[test]
fn a_presentation_opens_by_its_content_and_is_written_back() {
    let dir = tempfile::tempdir().unwrap();
    // The name says nothing.
    let file = dir.path().join("Quarterly review.bin");
    std::fs::copy(deck("charts.pptx"), &file).unwrap();
    let source = std::fs::read(&file).unwrap();

    let mut app = app();
    let doc = app.open_file(&file, &OpenOptions::default()).unwrap();
    let pages = app.session(doc).unwrap().model().unwrap().page_count();
    assert_eq!(pages, slides(&source));
    assert_eq!(app.session(doc).unwrap().made_from(), MadeFrom::File);
    // It opens without an edit, and has no file to save to.
    assert!(!app.modified(doc).unwrap());
    let e = app.save_file(doc, None, false).unwrap_err();
    assert_eq!(e.kind(), ErrorKind::Invalid);
    assert!(
        e.to_string().starts_with("Quarterly review has no file"),
        "{e}"
    );
    assert_eq!(std::fs::read(&file).unwrap(), source);

    // Saved, it is a document like any other, and still the deck.
    let own = dir.path().join("review.paged");
    app.save_file(doc, Some(&own), false).unwrap();
    let again = app.open_file(&own, &OpenOptions::default()).unwrap();
    assert_eq!(app.session(again).unwrap().made_from(), MadeFrom::Itself);
    let options = PdfExportOptions::default();
    for doc in [doc, again] {
        let out = app.export_bytes(doc, ExportFormat::Pptx, &options).unwrap();
        assert_eq!(slides(&out), pages);
    }

    // As a template it opens as a new document.
    let template = dir.path().join("review.potx");
    app.export_file(doc, &template, ExportFormat::Potx, &options)
        .unwrap();
    let new = app.open_file(&template, &OpenOptions::default()).unwrap();
    assert_eq!(app.session(new).unwrap().made_from(), MadeFrom::Template);
    let e = app.save_file(new, None, false).unwrap_err();
    assert!(e.to_string().starts_with("Untitled-1 has no file"), "{e}");
}

#[test]
fn a_document_from_no_presentation_is_not_written_as_one() {
    let mut app = app();
    let doc = app.create_document(&Default::default()).unwrap();
    let e = app
        .export_bytes(doc, ExportFormat::Pptx, &PdfExportOptions::default())
        .unwrap_err();
    assert_eq!(e.kind(), ErrorKind::Invalid);
    assert!(e.to_string().contains("PowerPoint"), "{e}");
}

#[test]
fn what_a_reader_leaves_out_is_a_notice() {
    let mut app = app();
    let doc = app
        .open_file(&deck("media.pptx"), &OpenOptions::default())
        .unwrap();
    let session = app.session(doc).unwrap();
    let said = session.take_notices();
    let losses = slide_file::open(&std::fs::read(deck("media.pptx")).unwrap(), "media")
        .unwrap()
        .report
        .diagnostics;
    let told = said
        .iter()
        .filter(|n| {
            matches!(
                n,
                Notice::FileLoss {
                    format: ExportFormat::Pptx,
                    ..
                }
            )
        })
        .count();
    assert_eq!(told, losses.len(), "{said:?}");
}

/// A deck that embeds its fonts is set in them on a machine that has none.
#[test]
fn a_document_is_set_in_the_faces_it_carries() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = app();
    let doc = app
        .open_file(&deck("fonts.pptx"), &OpenOptions::default())
        .unwrap();
    let saved = dir.path().join("fonts.paged");
    app.save_file(doc, Some(&saved), false).unwrap();
    let again = app.open_file(&saved, &OpenOptions::default()).unwrap();
    for doc in [doc, again] {
        let rows = fonts(app.session(doc).unwrap()).unwrap();
        let lato: Vec<_> = rows.iter().filter(|r| r.family == "Lato").collect();
        assert!(!lato.is_empty(), "{rows:?}");
        for row in lato {
            assert_eq!(row.status, FontStatus::Installed, "{row:?}");
            assert_eq!(row.origin, Some(FontOrigin::Document));
            assert_eq!(row.path, None);
        }
    }

    // A package collects them.
    let out = dir.path().join("package");
    app.package_folder(again, &out, &Default::default())
        .unwrap();
    let packed = std::fs::read_dir(out.join("Document fonts")).unwrap();
    let names: Vec<String> = packed
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert!(names.iter().any(|n| n.contains("Lato")), "{names:?}");
}

/// A deck document saved before it carried its faces gets them from the
/// source deck it keeps, and its next save has them.
#[test]
fn an_older_deck_document_gets_its_faces_back() {
    let dir = tempfile::tempdir().unwrap();
    let source = std::fs::read(deck("fonts.pptx")).unwrap();
    let whole = slide_file::open(&source, "fonts").unwrap().paged;
    let old = dir.path().join("old.paged");
    std::fs::write(&old, without_fonts(&whole)).unwrap();
    assert!(slide_file::embedded_faces(&std::fs::read(&old).unwrap()).len() > 1);

    let mut app = app();
    let doc = app.open_file(&old, &OpenOptions::default()).unwrap();
    assert!(!app.modified(doc).unwrap());
    let rows = fonts(app.session(doc).unwrap()).unwrap();
    assert!(rows
        .iter()
        .any(|r| r.family == "Lato" && r.origin == Some(FontOrigin::Document)));
    let saved = app
        .export_bytes(doc, ExportFormat::Paged, &PdfExportOptions::default())
        .unwrap();
    let mut package = zip::ZipArchive::new(std::io::Cursor::new(saved)).unwrap();
    package
        .by_name(paged_store::fonts::FONT_INDEX_PART)
        .unwrap();
}

/// The container without the fonts it carries.
fn without_fonts(paged: &[u8]) -> Vec<u8> {
    let mut from = zip::ZipArchive::new(std::io::Cursor::new(paged)).unwrap();
    let mut to = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for i in 0..from.len() {
        let entry = from.by_index_raw(i).unwrap();
        let font = entry
            .name()
            .unwrap()
            .starts_with(paged_store::fonts::FONT_PART_PREFIX);
        if !font {
            to.raw_copy_file(entry).unwrap();
        }
    }
    to.finish().unwrap().into_inner()
}
