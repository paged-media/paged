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

//! Links read from disk when a document draws (engine ADR 1330): every
//! kind of linked file draws as it does embedded, a link's status follows
//! its file, and relink, update and embed act on one link.

use std::path::Path;

use paged_host::links::{self, LinkStatus};
use paged_host::{App, AppOptions, ConsoleSink, Mount, NoticeSink, OpenOptions};
use paged_host_api::VPath;
use paged_script::ScriptBudget;

/// The linked files the document places, one of each kind.
pub const FILES: &[&str] = &[
    "photo.jpg",
    "photo.png",
    "photo.tif",
    "photo.psd",
    "art.eps",
    "art.ai",
    "art.pdf",
];

/// A 48 × 32 picture with a pattern a misplaced or rescaled draw would
/// change: RGBA, opaque.
fn pixels(shift: u8) -> Vec<u8> {
    let (w, h) = (48u32, 32u32);
    let mut out = Vec::with_capacity((w * h * 4) as usize);
    for y in 0..h {
        for x in 0..w {
            let band = ((x / 8 + y / 8) % 2) as u8;
            out.extend_from_slice(&[
                (x as u8 * 5).wrapping_add(shift),
                if band == 1 { 200 } else { 40 },
                (y as u8 * 7).wrapping_add(shift),
                255,
            ]);
        }
    }
    out
}

pub fn png(shift: u8) -> Vec<u8> {
    paged_raster::encode_rgba8_png(&pixels(shift), 48, 32).expect("png")
}

fn reencode(format: paged_raster::EncodeFormat) -> Vec<u8> {
    let img =
        paged_raster::decode(&png(0), paged_raster::DecodeOptions::default()).expect("decode");
    paged_raster::encode(&img, format, &Default::default()).expect("encode")
}

/// A PSD of the picture: an RGB composite, raw, no layers.
fn psd() -> Vec<u8> {
    let (w, h) = (48u32, 32u32);
    let rgba = pixels(0);
    let mut out = b"8BPS".to_vec();
    out.extend_from_slice(&1u16.to_be_bytes());
    out.extend_from_slice(&[0; 6]);
    out.extend_from_slice(&3u16.to_be_bytes());
    out.extend_from_slice(&h.to_be_bytes());
    out.extend_from_slice(&w.to_be_bytes());
    out.extend_from_slice(&8u16.to_be_bytes());
    out.extend_from_slice(&3u16.to_be_bytes());
    out.extend_from_slice(&[0; 12]); // colour mode data, resources, layers
    out.extend_from_slice(&0u16.to_be_bytes()); // raw
    for channel in 0..3 {
        out.extend(rgba.chunks(4).map(|px| px[channel]));
    }
    out
}

const EPS: &str = "%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 120 80\n%%EndComments\n\
0.2 0.4 0.8 setrgbcolor\n0 0 120 80 rectfill\n1 0 0 setrgbcolor\n\
10 10 moveto 110 70 lineto 110 10 lineto closepath fill\nshowpage\n%%EOF\n";

/// A one-page PDF: two filled boxes.
fn pdf() -> Vec<u8> {
    let content = "0.2 0.6 0.3 rg 0 0 120 80 re f 1 0.8 0 rg 20 20 40 40 re f";
    let objects = [
        "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 80] /Contents 4 0 R /Resources << >> >>"
            .to_string(),
        format!(
            "<< /Length {} >>\nstream\n{content}\nendstream",
            content.len()
        ),
    ];
    let mut out = b"%PDF-1.4\n".to_vec();
    let mut offsets = Vec::new();
    for (i, body) in objects.iter().enumerate() {
        offsets.push(out.len());
        out.extend_from_slice(format!("{} 0 obj\n{body}\nendobj\n", i + 1).as_bytes());
    }
    let xref = out.len();
    out.extend_from_slice(
        format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).as_bytes(),
    );
    for at in offsets {
        out.extend_from_slice(format!("{at:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n",
            objects.len() + 1
        )
        .as_bytes(),
    );
    out
}

/// The bytes of a linked file of [`FILES`].
pub fn file(name: &str) -> Vec<u8> {
    use paged_raster::EncodeFormat;
    match name {
        "photo.jpg" => reencode(EncodeFormat::Jpeg),
        "photo.png" => png(0),
        "photo.tif" => reencode(EncodeFormat::Tiff),
        "photo.psd" => psd(),
        "art.eps" => EPS.as_bytes().to_vec(),
        "art.ai" | "art.pdf" => pdf(),
        other => panic!("no fixture {other}"),
    }
}

/// A host whose sandbox is `dir`, read-write, at `/`.
pub fn host(dir: &Path, assets: OpenOptions) -> App {
    App::new(AppOptions {
        mounts: vec![Mount {
            at: VPath::root(),
            dir: dir.to_path_buf(),
            writable: true,
        }],
        assets,
        notices: NoticeSink::Keep,
        console: ConsoleSink::Keep,
        profiles: Vec::new(),
    })
}

/// No font of the machine's: the pictures are what is compared.
pub fn quiet() -> OpenOptions {
    OpenOptions {
        no_system_fonts: true,
        ..OpenOptions::default()
    }
}

/// `doc.paged` in `dir`, a page with a frame per file of [`FILES`] linked
/// as `Links/<name>`, and the files in `Links/`.
pub fn linked_document(dir: &Path) {
    std::fs::create_dir_all(dir.join("Links")).unwrap();
    for name in FILES {
        std::fs::write(dir.join("Links").join(name), file(name)).unwrap();
    }
    let names: Vec<String> = FILES.iter().map(|n| format!("{n:?}")).collect();
    let source = format!(
        r#"
        const doc = paged.create({{ size: "600x500" }});
        const page = doc.pages.item(0);
        [{}].forEach((name, i) => {{
          const top = 20 + Math.floor(i / 3) * 150, left = 20 + (i % 3) * 190;
          const frame = page.insertFrame([top, left, top + 130, left + 170]);
          if (!paged.placeImage(frame.address, "Links/" + name)) throw new Error(name);
        }});
        doc.save("/doc.paged");
        "#,
        names.join(", ")
    );
    let mut app = host(dir, quiet());
    let result = app.run_script(&source, ScriptBudget::default());
    assert_eq!(result.error, None, "{:?}", result.output);
}

fn page_png(app: &mut App, doc: paged_host_api::DocHandle) -> Vec<u8> {
    let session = app.session(doc).unwrap();
    let page = session.model().unwrap().built().pages[0].id.clone();
    paged_host::render::snapshot(session, &page, 600.0, 72.0, "page 1")
        .unwrap()
        .png_bytes
}

#[test]
fn every_kind_of_link_draws_from_disk_as_it_draws_embedded() {
    let dir = tempfile::tempdir().unwrap();
    linked_document(dir.path());
    let mut app = host(dir.path(), quiet());
    let doc = app
        .open_file(&dir.path().join("doc.paged"), &quiet())
        .unwrap();
    let rows = links::list(app.session(doc).unwrap()).unwrap();
    assert_eq!(rows.len(), FILES.len());
    for (row, name) in rows.iter().zip(FILES) {
        assert_eq!(&row.name, name);
        assert_eq!(row.status, LinkStatus::Normal, "{row:?}");
        assert!(row.drawn, "{name} draws: {row:?}");
        let expected = dir.path().join("Links").join(name);
        assert_eq!(row.path.as_deref(), Some(expected.to_str().unwrap()));
        assert_eq!(row.size, Some(file(name).len() as u64));
    }
    let linked = page_png(&mut app, doc);

    for row in &rows {
        let embedded = links::embed(app.session(doc).unwrap(), &row.id).unwrap();
        assert_eq!(embedded.status, LinkStatus::Embedded);
        assert_eq!(embedded.uri, row.uri, "the link keeps its name");
    }
    let embedded = page_png(&mut app, doc);
    assert!(
        linked == embedded,
        "a linked page draws as the embedded one"
    );

    // Each embed is one undo step; undone, the links draw from disk again.
    let session = app.session(doc).unwrap();
    for _ in &rows {
        let reply = session
            .send(paged_canvas::channel::MainToWorkerKind::Undo)
            .unwrap();
        assert!(
            matches!(
                reply,
                paged_canvas::channel::WorkerToMainKind::UndoApplied { .. }
            ),
            "{reply:?}"
        );
    }
    let again = links::list(app.session(doc).unwrap()).unwrap();
    assert!(
        again.iter().all(|r| r.status == LinkStatus::Normal),
        "{again:?}"
    );
}

#[test]
fn a_link_follows_its_file() {
    let dir = tempfile::tempdir().unwrap();
    linked_document(dir.path());
    let png_link = dir.path().join("Links/photo.png");
    let mut app = host(dir.path(), quiet());
    let doc = app
        .open_file(&dir.path().join("doc.paged"), &quiet())
        .unwrap();
    let id = |app: &mut App, name: &str| {
        links::list(app.session(doc).unwrap())
            .unwrap()
            .into_iter()
            .find(|r| r.name == name)
            .unwrap()
    };
    let before = page_png(&mut app, doc);

    // The file changes on disk: the link is out of date until updated.
    std::fs::write(&png_link, png(90)).unwrap();
    let stale = id(&mut app, "photo.png");
    assert_eq!(stale.status, LinkStatus::OutOfDate);
    let updated = links::update(app.session(doc).unwrap(), &stale.id).unwrap();
    assert_eq!(updated.status, LinkStatus::Normal);
    let after = page_png(&mut app, doc);
    assert!(before != after, "the updated file draws");

    // Gone: missing, and nothing to update.
    std::fs::remove_file(&png_link).unwrap();
    let gone = id(&mut app, "photo.png");
    assert_eq!(gone.status, LinkStatus::Missing);
    assert_eq!(gone.path, None);
    assert!(links::update(app.session(doc).unwrap(), &gone.id).is_err());

    // Relinked to another file: the link names it and draws it.
    let other = dir.path().join("elsewhere/replacement.png");
    std::fs::create_dir_all(other.parent().unwrap()).unwrap();
    std::fs::write(&other, png(30)).unwrap();
    let relinked = links::relink(app.session(doc).unwrap(), &gone.id, &other).unwrap();
    assert_eq!(relinked.name, "replacement.png");
    assert_eq!(relinked.status, LinkStatus::Normal);
    assert!(relinked.drawn);
    assert!(relinked.uri.starts_with("file:/"), "{}", relinked.uri);

    // A document opened again keeps its links as links.
    app.save_file(doc, None, false).unwrap();
    let mut fresh = host(dir.path(), quiet());
    let reopened = fresh
        .open_file(&dir.path().join("doc.paged"), &quiet())
        .unwrap();
    let rows = links::list(fresh.session(reopened).unwrap()).unwrap();
    assert!(
        rows.iter().all(|r| r.status == LinkStatus::Normal),
        "{rows:?}"
    );
}

#[test]
fn a_link_of_another_machine_is_found_by_folder_and_by_map() {
    let dir = tempfile::tempdir().unwrap();
    let elsewhere = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(elsewhere.path().join("Jobs/2026")).unwrap();
    std::fs::write(elsewhere.path().join("Jobs/2026/photo.png"), png(0)).unwrap();
    std::fs::write(elsewhere.path().join("logo.png"), png(10)).unwrap();
    let mut app = host(dir.path(), quiet());
    let result = app.run_script(
        r#"
        const doc = paged.create({ size: "300x300" });
        const page = doc.pages.item(0);
        const a = page.insertFrame([10, 10, 100, 100]);
        const b = page.insertFrame([110, 10, 200, 100]);
        paged.placeImage(a.address, "file:/mnt/fileserver/Jobs/2026/photo.png");
        paged.placeImage(b.address, "file:C:/Design/logo.png");
        doc.save("/doc.paged");
        "#,
        ScriptBudget::default(),
    );
    assert_eq!(result.error, None, "{:?}", result.output);
    let opts = OpenOptions {
        link_map: vec![format!(
            "/mnt/fileserver/Jobs={}",
            elsewhere.path().join("Jobs").display()
        )],
        link_folders: vec![elsewhere.path().to_path_buf()],
        ..quiet()
    };
    let doc = app.open_file(&dir.path().join("doc.paged"), &opts).unwrap();
    let rows = links::list(app.session(doc).unwrap()).unwrap();
    assert_eq!(rows.len(), 2);
    assert!(
        rows.iter()
            .all(|r| r.status == LinkStatus::Normal && r.drawn),
        "{rows:?}"
    );
    assert!(rows[0]
        .path
        .as_deref()
        .unwrap()
        .ends_with("Jobs/2026/photo.png"));
    assert!(rows[1].path.as_deref().unwrap().ends_with("logo.png"));
}
