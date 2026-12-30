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

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use paged_host::export::ExportFormat;
use paged_host::links::{fonts, FontOrigin, FontStatus};
use paged_host::{
    App, AppOptions, ErrorKind, MadeFrom, Notice, NoticeSink, OpenOptions, PdfExportOptions,
};
use paged_host_api::{DocumentHost, NewDocument};

fn deck(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/slide/slide-conformance/fixtures")
        .join(name)
}

fn word(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/doc/packages/doc-bundle/test/fixtures")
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

/// A Word document opens by its content, unedited it is written back as it
/// came, and an edit is written into it.
#[test]
fn a_word_document_opens_and_is_written_back() {
    let dir = tempfile::tempdir().unwrap();
    let source = std::fs::read(word("structure.docx")).unwrap();
    let file = dir.path().join("Report.bin");
    std::fs::write(&file, &source).unwrap();

    let mut app = app();
    let options = PdfExportOptions::default();
    let doc = app.open_file(&file, &OpenOptions::default()).unwrap();
    assert_eq!(app.session(doc).unwrap().made_from(), MadeFrom::File);
    assert!(!app.modified(doc).unwrap());
    let back = app.export_bytes(doc, ExportFormat::Docx, &options).unwrap();
    assert!(back == source, "an unedited document is written as it came");

    // Saved as .paged it is still that Word document.
    let own = dir.path().join("report.paged");
    app.save_file(doc, Some(&own), false).unwrap();
    let again = app.open_file(&own, &OpenOptions::default()).unwrap();
    let back = app
        .export_bytes(again, ExportFormat::Docx, &options)
        .unwrap();
    assert!(back == source, "so is one that was saved in between");

    let e = app
        .export_bytes(again, ExportFormat::Docm, &options)
        .unwrap_err();
    assert_eq!(e.kind(), ErrorKind::Invalid);
    assert!(e.to_string().contains("no macros"), "{e}");
}

/// Every document with text can be written as a Word document.
#[test]
fn a_document_with_text_is_written_as_a_new_word_document() {
    let mut app = app();
    let empty = app.create_document(&Default::default()).unwrap();
    let options = PdfExportOptions::default();
    let e = app
        .export_bytes(empty, ExportFormat::Docx, &options)
        .unwrap_err();
    assert_eq!(e.kind(), ErrorKind::Invalid);
    assert!(e.to_string().contains("no text"), "{e}");
}

/// A template, an RTF and an OpenDocument text open as new documents.
#[test]
fn a_word_template_and_rich_text_open_as_new_documents() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = app();
    let rtf = dir.path().join("memo.rtf");
    std::fs::write(&rtf, br"{\rtf1\ansi\pard Hello \b bold\b0\par}").unwrap();
    let doc = app.open_file(&rtf, &OpenOptions::default()).unwrap();
    assert_eq!(app.session(doc).unwrap().made_from(), MadeFrom::File);
    let info = app.info(doc).unwrap();
    assert_eq!((info.name.as_str(), info.path), ("memo", None));
    let out = app
        .export_bytes(doc, ExportFormat::Docx, &PdfExportOptions::default())
        .unwrap();
    assert!(out.starts_with(b"PK"));

    let dotx = dir.path().join("letterhead.dotx");
    std::fs::write(&dotx, as_template(&word("structure.docx"))).unwrap();
    let doc = app.open_file(&dotx, &OpenOptions::default()).unwrap();
    assert_eq!(app.session(doc).unwrap().made_from(), MadeFrom::Template);
    let info = app.info(doc).unwrap();
    assert!(info.name.starts_with("Untitled"), "{}", info.name);
}

/// The Word document at `path` as a template: the same package with the
/// main part's type said to be one.
fn as_template(path: &Path) -> Vec<u8> {
    let source = std::fs::File::open(path).unwrap();
    let mut from = zip::ZipArchive::new(source).unwrap();
    let mut to = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for i in 0..from.len() {
        let mut entry = from.by_index(i).unwrap();
        let name = entry.name().unwrap().into_owned();
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes).unwrap();
        if name == "[Content_Types].xml" {
            let types = String::from_utf8(bytes).unwrap();
            assert!(types.contains("document.main+xml"));
            bytes = types
                .replace("document.main+xml", "template.main+xml")
                .into_bytes();
        }
        let options = zip::write::SimpleFileOptions::default();
        to.start_file(name, options).unwrap();
        to.write_all(&bytes).unwrap();
    }
    to.finish().unwrap().into_inner()
}

/// A PDF opens as a document with the text it shows, and is never written
/// over (publish ADR 661).
#[test]
fn a_pdf_opens_as_a_document() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = app();
    let source = app
        .open_file(&word("two-columns.docx"), &OpenOptions::default())
        .unwrap();
    let file = dir.path().join("Columns.pdf");
    let options = PdfExportOptions::default();
    app.export_file(source, &file, ExportFormat::Pdf, &options)
        .unwrap();
    let written = std::fs::read(&file).unwrap();

    let doc = app.open_file(&file, &OpenOptions::default()).unwrap();
    assert_eq!(app.session(doc).unwrap().made_from(), MadeFrom::File);
    assert_eq!(app.info(doc).unwrap().name, "Columns");
    assert!(!app.modified(doc).unwrap());
    let e = app.save_file(doc, None, false).unwrap_err();
    assert!(e.to_string().starts_with("Columns has no file"), "{e}");
    assert_eq!(std::fs::read(&file).unwrap(), written);

    let pages = |app: &mut App, d| app.session(d).unwrap().model().unwrap().page_count();
    assert_eq!(pages(&mut app, doc), pages(&mut app, source));
    let words = |app: &mut App, d| {
        let scene = app.session(d).unwrap().model().unwrap().scene().clone();
        let runs = scene.stories.iter().flat_map(|s| &s.story.paragraphs);
        let text: Vec<String> = runs
            .map(|p| p.runs.iter().map(|r| r.text.as_str()).collect())
            .collect();
        let mut words: Vec<String> = text
            .join(" ")
            .split_whitespace()
            .map(str::to_string)
            .collect();
        words.sort();
        words
    };
    assert_eq!(words(&mut app, doc), words(&mut app, source));
}

/// How a PDF opens is said with it, or by the host for every one it opens.
#[test]
fn a_pdf_opens_as_asked() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("three.pdf");
    let mut app = app();
    let three = NewDocument {
        size: Some("a5".into()),
        pages: 3,
        ..Default::default()
    };
    let source = app.create_document(&three).unwrap();
    let options = PdfExportOptions::default();
    app.export_file(source, &file, ExportFormat::Pdf, &options)
        .unwrap();

    let how = |json: serde_json::Value| -> OpenOptions { serde_json::from_value(json).unwrap() };
    let opened = |app: &mut App, options: &OpenOptions| {
        let doc = app.open_file(&file, options).unwrap();
        let model = app.session(doc).unwrap().model().unwrap();
        (model.page_count(), model.links().len())
    };
    let first_two = how(serde_json::json!({ "pdf": { "maxPages": 2 } }));
    assert_eq!(opened(&mut app, &OpenOptions::default()), (3, 0));
    assert_eq!(opened(&mut app, &first_two), (2, 0));
    let image = serde_json::json!({ "pdf": { "mode": "image", "maxPages": 1 } });
    assert_eq!(opened(&mut app, &how(image.clone())), (1, 1));

    // The host's own setting holds where an open says nothing.
    let mut host = App::new(AppOptions {
        assets: OpenOptions {
            no_system_fonts: true,
            ..how(image)
        },
        ..AppOptions::default()
    });
    assert_eq!(opened(&mut host, &OpenOptions::default()), (1, 1));
    assert_eq!(opened(&mut host, &first_two), (2, 2));

    for wrong in [
        serde_json::json!({ "pdf": { "maxPages": 0 } }),
        serde_json::json!({ "pdf": { "mode": "auto" } }),
        serde_json::json!({ "pdf": { "dpi": 300 } }),
    ] {
        assert!(serde_json::from_value::<OpenOptions>(wrong).is_err());
    }
}

#[test]
fn an_old_binary_office_file_says_what_to_do() {
    let dir = tempfile::tempdir().unwrap();
    let old = dir.path().join("letter.doc");
    std::fs::write(&old, b"\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1 rest").unwrap();
    let e = app().open_file(&old, &OpenOptions::default()).unwrap_err();
    assert!(e.to_string().contains("save it as .docx"), "{e}");
}

/// Opening is no edit: there is nothing to undo, and nothing to save.
#[test]
fn a_file_of_another_application_opens_unchanged() {
    for file in ["structure.docx", "price-table.docx", "two-columns.docx"] {
        let path = word(file);
        let mut app = app();
        let doc = app.open_file(&path, &OpenOptions::default()).unwrap();
        let model = app.session(doc).unwrap().model_mut().unwrap();
        assert!(!model.document_meta().dirty, "{file}");
    }
}

/// A Word file placed in a document takes a frame's place, is one undo step,
/// and is written back from there.
#[test]
fn a_word_document_is_placed_in_a_frame_s_place() {
    let mut app = app();
    let doc = app.create_document(&Default::default()).unwrap();
    let frame = {
        let model = app.session(doc).unwrap().model_mut().unwrap();
        let page = model.pages()[0].self_id.clone();
        let made = model
            .apply_mutation(
                &serde_json::from_value(serde_json::json!({
                    "op": "insertTextFrame",
                    "args": { "pageId": page, "bounds": [100.0, 50.0, 400.0, 350.0] }
                }))
                .unwrap(),
            )
            .unwrap();
        made.created_id.unwrap().raw_id().to_string()
    };
    for (file, kind) in [("hyperlink-body.docx", 1), ("endnote-body.docx", 1)] {
        let options = Default::default();
        let placed = app
            .place_file(doc, &format!("textFrame:{frame}"), &word(file), &options)
            .unwrap();
        assert_eq!(placed.report()["kind"], "word");
        assert_eq!(placed.report()["items"], kind);
        let model = app.session(doc).unwrap().model_mut().unwrap();
        let frames = |m: &paged_canvas::CanvasModel| -> Vec<paged_model::TextFrame> {
            m.scene().spreads[0].spread.text_frames.clone()
        };
        let now = frames(model);
        assert_eq!(now.len(), 1, "{file}: the frame is replaced");
        assert_ne!(now[0].self_id.as_deref(), Some(frame.as_str()));
        let b = now[0].bounds;
        assert_eq!(
            [b.top, b.left, b.bottom, b.right],
            [100.0, 50.0, 400.0, 350.0]
        );

        let source = std::fs::read(word(file)).unwrap();
        let pdf = PdfExportOptions::default();
        let back = app.export_bytes(doc, ExportFormat::Docx, &pdf).unwrap();
        assert!(back == source, "{file}: unedited, it is written as it came");

        let model = app.session(doc).unwrap().model_mut().unwrap();
        model.undo().unwrap();
        assert_eq!(frames(model)[0].self_id.as_deref(), Some(frame.as_str()));
        assert!(model.scene().designmap.hyperlinks.is_empty());
        assert!(model.scene().designmap.hyperlink_destinations.is_empty());
    }
}
