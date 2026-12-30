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

//! The font registry (engine ADR 1331): a document's faces come from its
//! `Document fonts/`, the options' font folders, the system's folders, or
//! the fallback; the report says which; reloading holds no more.

use std::path::{Path, PathBuf};

use paged_host::links::{self, FontOrigin, FontStatus};
use paged_host::{DocSession, NoticeSink, OpenOptions};

fn corpus_font(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../corpus/fonts")
        .join(name)
}

/// The generator's `text` sample (set in Open Sans), at `dir/text.idml`.
fn text_document(dir: &Path) -> PathBuf {
    let sample = paged_gen::samples::build("text").expect("the text sample");
    let path = dir.join("text.idml");
    std::fs::write(&path, paged_gen::write_idml(&sample).unwrap()).unwrap();
    path
}

fn quiet() -> OpenOptions {
    OpenOptions {
        no_system_fonts: true,
        ..OpenOptions::default()
    }
}

fn report(doc: &Path, opts: &OpenOptions) -> (Vec<links::DocumentFont>, usize) {
    let mut session = DocSession::with_sink(NoticeSink::Keep);
    let handle = session.open(doc, opts).expect("open");
    (links::fonts(&session).unwrap(), handle.stats.glyphs)
}

#[test]
fn a_document_finds_its_faces_where_they_are_and_says_where() {
    let dir = tempfile::tempdir().unwrap();
    let doc = text_document(dir.path());

    // Nothing serves Open Sans: the bundled fallback sets it.
    let (rows, _) = report(&doc, &quiet());
    let open_sans: Vec<_> = rows.iter().filter(|r| r.family == "Open Sans").collect();
    assert!(!open_sans.is_empty(), "{rows:?}");
    assert!(open_sans
        .iter()
        .all(|r| r.status == FontStatus::Substituted && r.origin == Some(FontOrigin::Fallback)));

    // Without a fallback, nothing does.
    let none = OpenOptions {
        no_default_font: true,
        ..quiet()
    };
    let (rows, glyphs) = report(&doc, &none);
    assert_eq!(glyphs, 0);
    assert!(rows
        .iter()
        .all(|r| r.status == FontStatus::Missing && r.origin.is_none()));

    // A font folder of the options serves it, read when the text asks.
    let folder = tempfile::tempdir().unwrap();
    std::fs::copy(
        corpus_font("OpenSans.ttf"),
        folder.path().join("OpenSans.ttf"),
    )
    .unwrap();
    let with_folder = OpenOptions {
        font_folders: vec![folder.path().to_path_buf()],
        ..none.clone()
    };
    let (rows, glyphs) = report(&doc, &with_folder);
    assert!(glyphs > 0, "the text is set");
    let regular = rows
        .iter()
        .find(|r| r.family == "Open Sans" && r.style == "Regular")
        .unwrap();
    assert_eq!(regular.status, FontStatus::Installed);
    assert_eq!(regular.origin, Some(FontOrigin::Folder));
    assert!(regular.path.as_deref().unwrap().ends_with("OpenSans.ttf"));
    assert!(regular.postscript_name.is_some());

    // The document's own `Document fonts/` comes first.
    let fonts = dir.path().join("Document fonts");
    std::fs::create_dir(&fonts).unwrap();
    std::fs::copy(corpus_font("OpenSans.ttf"), fonts.join("OpenSans.ttf")).unwrap();
    let (rows, _) = report(&doc, &with_folder);
    let regular = rows
        .iter()
        .find(|r| r.family == "Open Sans" && r.style == "Regular")
        .unwrap();
    assert_eq!(regular.origin, Some(FontOrigin::Document));

    // A registered face wins over every source.
    let registered = OpenOptions {
        fonts: vec![corpus_font("OpenSans.ttf")],
        ..with_folder
    };
    let (rows, _) = report(&doc, &registered);
    let regular = rows
        .iter()
        .find(|r| r.family == "Open Sans" && r.style == "Regular")
        .unwrap();
    assert_eq!(regular.origin, Some(FontOrigin::Registered));
    let path = regular.path.as_deref().expect("a registered face's file");
    assert_eq!(Path::new(path), corpus_font("OpenSans.ttf"));
}

/// Engine ADR 1527: a package holds the faces the text is set in, wherever
/// the open found them, so the document draws the same from the package on a
/// machine that has none of them.
#[test]
fn a_package_draws_as_the_document_did() {
    let page = |doc: &Path, opts: &OpenOptions, out: &Path| {
        let mut session = DocSession::with_sink(NoticeSink::Keep);
        let handle = session.open(doc, opts).expect("open");
        paged_host::render::render_pages(
            &mut session,
            &handle,
            &paged_host::RenderOptions::default(),
            out,
            |_| {},
        )
        .expect("render");
        (std::fs::read(out).unwrap(), session)
    };
    let dir = tempfile::tempdir().unwrap();
    let doc = text_document(dir.path());
    let (substitute, _) = page(&doc, &quiet(), &dir.path().join("substitute.png"));

    let beside = dir.path().join("Document fonts");
    let folder = dir.path().join("elsewhere");
    let sources: [(&Path, OpenOptions); 3] = [
        (&beside, quiet()),
        (
            &folder,
            OpenOptions {
                font_folders: vec![folder.clone()],
                ..quiet()
            },
        ),
        (
            &folder,
            OpenOptions {
                fonts: vec![folder.clone()],
                ..quiet()
            },
        ),
    ];
    for (i, (fonts, opts)) in sources.iter().enumerate() {
        std::fs::create_dir(fonts).unwrap();
        for f in ["OpenSans.ttf", "OpenSans-Italic.ttf", "Lora.ttf"] {
            std::fs::copy(corpus_font(f), fonts.join(f)).unwrap();
        }
        let (drawn, mut session) = page(&doc, opts, &dir.path().join("page.png"));
        assert_ne!(drawn, substitute, "the face changes the page");
        let elsewhere = tempfile::tempdir().unwrap();
        let out = elsewhere.path().join("pkg");
        let made = paged_host::package::into_folder(
            &mut session,
            &doc,
            opts,
            &out,
            &paged_host::PackageOptions::default(),
            &[],
        )
        .expect("package");
        std::fs::remove_dir_all(fonts).unwrap();

        assert!(out.join("Document fonts/OpenSans.ttf").is_file());
        assert!(
            !out.join("Document fonts/Lora.ttf").exists(),
            "a face no text is set in"
        );
        let rows = made.report["fonts"].as_array().unwrap();
        let open_sans = rows.iter().find(|r| r["family"] == "Open Sans").unwrap();
        assert_eq!(open_sans["status"], "copied", "{i}: {open_sans}");
        for copy in ["text.idml", "text.paged"] {
            let (packaged, _) = page(
                &out.join(copy),
                &quiet(),
                &elsewhere.path().join("page.png"),
            );
            assert!(packaged == drawn, "{i}: {copy} draws another page");
        }
    }
}

/// Engine ADR 1318's soak through the registry: a face a source serves is
/// one buffer of the registry's, so reloading the document holds no more.
#[test]
fn reloading_a_document_set_in_sourced_faces_holds_no_more() {
    let dir = tempfile::tempdir().unwrap();
    let doc = text_document(dir.path());
    let fonts = dir.path().join("Document fonts");
    std::fs::create_dir(&fonts).unwrap();
    for f in ["OpenSans.ttf", "OpenSans-Italic.ttf"] {
        std::fs::copy(corpus_font(f), fonts.join(f)).unwrap();
    }
    let opts = quiet();
    let mut held = Vec::new();
    for _ in 0..8 {
        // A new session per load, as an application host opens documents.
        let mut session = DocSession::with_sink(NoticeSink::Keep);
        let handle = session.open(&doc, &opts).expect("open");
        assert!(handle.stats.glyphs > 0);
        let memo = paged_renderer::font_id_memo();
        let (files, bytes) = paged_host::fonts::shared().held();
        held.push((memo.entries, memo.bytes, files, bytes));
    }
    // The registry is the process's, so another test may add a face
    // meanwhile; a reload that holds more adds one every time.
    assert!(
        held[1..].windows(2).any(|h| h[0] == h[1]),
        "every load holds more than the one before: {held:?}"
    );
}
