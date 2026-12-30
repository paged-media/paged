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

//! Engine ADR 1537 — what a picture is, its content says: it opens as a
//! document of its size, and is placed as a picture or as page items.

use std::num::NonZeroU32;
use std::path::PathBuf;

use paged_host::export::ExportFormat;
use paged_host::{
    App, AppOptions, MadeFrom, Notice, NoticeSink, OpenOptions, PdfExportOptions, PlaceOptions,
};
use paged_host_api::{DocHandle, NewDocument};

const SVG: &[u8] = b"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"80\" height=\"40\">\
    <rect width=\"80\" height=\"40\" fill=\"#f00\"/><circle cx=\"40\" cy=\"20\" r=\"9\"/></svg>";
const EPS: &[u8] = b"%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 10 20 110 70\n%%EndComments\n\
    1 0 0 setrgbcolor 10 20 100 50 rectfill\n0 0 1 setrgbcolor 20 30 40 20 rectfill\n\
    showpage\n%%EOF\n";
/// A line, a circle and a text style the reader does not take, in points.
const DXF: &[u8] = b"0\nSECTION\n2\nENTITIES\n\
    0\nLINE\n8\nwalls\n10\n0\n20\n0\n11\n60\n21\n30\n\
    0\nCIRCLE\n8\nwalls\n10\n30\n20\n15\n40\n10\n\
    0\nBODY\n8\nsolids\n0\nENDSEC\n0\nEOF\n";

fn png(w: u32, h: u32) -> Vec<u8> {
    let px = [200u8, 30, 30, 255].repeat((w * h) as usize);
    paged_raster::encode_rgba8_png(&px, w, h).unwrap()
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

/// A folder with `bytes` in a file whose name says nothing.
fn file(bytes: &[u8]) -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Artwork.bin");
    std::fs::write(&path, bytes).unwrap();
    (dir, path)
}

#[test]
fn a_picture_opens_as_a_document_of_its_size() {
    for (bytes, size) in [
        (png(30, 20), Some([30.0, 20.0])),
        (SVG.to_vec(), Some([80.0, 40.0])),
        (EPS.to_vec(), Some([100.0, 50.0])),
        (DXF.to_vec(), None),
    ] {
        let (_dir, path) = file(&bytes);
        let mut app = app();
        let doc = app.open_file(&path, &OpenOptions::default()).unwrap();
        assert!(!app.modified(doc).unwrap());
        let session = app.session(doc).unwrap();
        // The picture is never written over by a save.
        assert_eq!(session.made_from(), MadeFrom::File);
        let pages = session.model().unwrap().pages();
        assert_eq!(pages.len(), 1);
        if let Some(size) = size {
            assert_eq!(pages[0].size_pt, size);
        }
        let e = app.save_file(doc, None, false).unwrap_err();
        assert!(e.to_string().starts_with("Artwork has no file"), "{e}");
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
    }
}

#[test]
fn what_a_drawing_loses_is_a_notice() {
    let (_dir, path) = file(DXF);
    let mut app = app();
    let doc = app.open_file(&path, &OpenOptions::default()).unwrap();
    let said = app.session(doc).unwrap().take_notices();
    let lost = |n: &Notice| matches!(n, Notice::FileLoss { format: "dxf", message } if message.contains("BODY"));
    assert!(said.iter().any(lost), "{said:?}");
}

/// A document with one graphic frame, and its address.
pub(super) fn framed(app: &mut App) -> (DocHandle, String) {
    let doc = app.create_document(&NewDocument::default()).unwrap();
    let session = app.session(doc).unwrap();
    let page = session.model().unwrap().page_ids().next().unwrap().clone();
    let reply = session
        .send(paged_canvas::channel::MainToWorkerKind::Mutate(
            paged_canvas::channel::Mutation::InsertFrame {
                page_id: page,
                bounds: (50.0, 50.0, 150.0, 250.0),
            },
        ))
        .unwrap();
    let id = match reply {
        paged_canvas::channel::WorkerToMainKind::MutationApplied { created_id, .. } => {
            created_id.expect("a frame")
        }
        other => panic!("{other:?}"),
    };
    (doc, format!("rectangle:{}", id.raw_id()))
}

/// What placing `bytes` with `opts` answers, and whether the frame is still
/// there.
fn placed(bytes: &[u8], opts: &PlaceOptions) -> (serde_json::Value, bool) {
    let (_dir, path) = file(bytes);
    let mut app = app();
    let (doc, frame) = framed(&mut app);
    let count = |app: &mut App| {
        let session = app.session(doc).unwrap();
        session.model().unwrap().links().len()
    };
    let report = app
        .place_file(doc, &frame, &path, opts)
        .unwrap_or_else(|e| panic!("{e}"))
        .report();
    let kept = count(&mut app) == 1;
    (report, kept)
}

#[test]
fn a_file_is_placed_as_what_it_is() {
    let pdf = {
        let mut app = app();
        let (doc, frame) = framed(&mut app);
        let (_dir, art) = file(SVG);
        app.place_file(doc, &frame, &art, &PlaceOptions::default())
            .unwrap();
        let options = PdfExportOptions::default();
        app.export_bytes(doc, ExportFormat::Pdf, &options).unwrap()
    };
    let plain = PlaceOptions::default();
    let artwork = PlaceOptions {
        artwork: true,
        ..PlaceOptions::default()
    };
    // What it is, whether it is a picture in the frame, how many items.
    for (bytes, opts, kind, in_frame, items) in [
        (&png(30, 20)[..], &plain, "raster", true, 0),
        (&pdf[..], &plain, "raster", true, 0),
        (EPS, &plain, "raster", true, 0),
        (SVG, &plain, "svg", false, 3),
        (SVG, &artwork, "svg", false, 3),
        (DXF, &plain, "dxf", false, 3),
        (&pdf[..], &artwork, "pdf", false, 3),
        // Its bounding box clips it: the group, its outline and the paths.
        (EPS, &artwork, "eps", false, 5),
    ] {
        let (report, kept) = placed(bytes, opts);
        assert_eq!(report["kind"], kind, "{report}");
        assert_eq!(kept, in_frame, "{report}");
        assert_eq!(report["items"].as_u64().unwrap_or(0), items, "{report}");
    }
}

#[test]
fn a_page_of_a_pdf_is_placed_by_its_number() {
    let pdf = {
        let mut app = app();
        let two = NewDocument {
            pages: 2,
            ..NewDocument::default()
        };
        let doc = app.create_document(&two).unwrap();
        let options = PdfExportOptions::default();
        app.export_bytes(doc, ExportFormat::Pdf, &options).unwrap()
    };
    let (_dir, path) = file(&pdf);
    let mut app = app();
    let (doc, frame) = framed(&mut app);
    let page = |n| PlaceOptions {
        page: NonZeroU32::new(n),
        ..PlaceOptions::default()
    };
    app.place_file(doc, &frame, &path, &page(2)).unwrap();
    let element = paged_canvas::ElementId::parse(&frame).unwrap();
    let properties = app
        .session(doc)
        .unwrap()
        .model()
        .unwrap()
        .element_properties(&element);
    let shown = serde_json::to_value(&properties).unwrap().to_string();
    assert!(shown.contains("\"framePdfPage\""), "{shown}");
    let refused = app.place_file(doc, &frame, &path, &page(3));
    let e = refused.err().expect("no such page");
    assert!(e.to_string().ends_with("has no page 3"), "{e}");
}
