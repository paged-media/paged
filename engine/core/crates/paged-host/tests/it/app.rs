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

//! The application host (engine ADR 1323): several documents, the sandbox,
//! the document lifecycle from a script, one undo step per document per run.

use std::path::Path;

use paged_host::{App, AppOptions, ConsoleSink, ExportFormat, Mount, NoticeSink};
use paged_host_api::{
    DocumentHost, ExportRequest, HostErrorKind, NewDocument, OpenOptions, PageRange, PdfSettings,
    ProfileKind, RenderOptions, SaveChoice, VPath,
};
use paged_script::ScriptBudget;

fn sample(name: &str) -> Vec<u8> {
    let sample = paged_gen::samples::build(name).expect("the sample builds");
    paged_gen::write_idml(&sample).expect("the sample writes")
}

fn p(s: &str) -> VPath {
    VPath::parse(s).unwrap()
}

/// A host whose sandbox is `/in` (read-only, holding `a.idml` and `b.idml`)
/// and `/out` (read-write).
fn host(dir: &Path) -> App {
    let input = dir.join("in");
    let output = dir.join("out");
    std::fs::create_dir_all(&input).unwrap();
    std::fs::create_dir_all(&output).unwrap();
    std::fs::write(input.join("a.idml"), sample("text")).unwrap();
    std::fs::write(input.join("b.idml"), sample("geometry")).unwrap();
    App::new(AppOptions {
        mounts: vec![
            Mount {
                at: p("/in"),
                dir: input,
                writable: false,
            },
            Mount {
                at: p("/out"),
                dir: output,
                writable: true,
            },
        ],
        assets: OpenOptions::default(),
        notices: NoticeSink::Keep,
        console: ConsoleSink::Keep,
        profiles: Vec::new(),
    })
}

fn run(app: &mut App, source: &str) -> paged_script::ScriptResult {
    let result = app.run_script(
        source,
        ScriptBudget {
            wall_clock_ms: None,
            ..ScriptBudget::default()
        },
    );
    assert_eq!(result.error, None, "{source}\n{:?}", result.output);
    result
}

#[test]
fn documents_open_save_and_close_through_the_sandbox() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = host(dir.path());
    let a = app.open(&p("/in/a.idml"), &OpenOptions::default()).unwrap();
    let b = app
        .open(
            &p("/in/b.idml"),
            &OpenOptions {
                copy: true,
                ..OpenOptions::default()
            },
        )
        .unwrap();
    assert_eq!(app.documents(), vec![a, b]);
    let info = app.info(a).unwrap();
    assert_eq!(
        (info.name.as_str(), info.path),
        ("a.idml", Some(p("/in/a.idml")))
    );
    assert!(!info.modified);
    let copy = app.info(b).unwrap();
    assert_eq!((copy.name.as_str(), copy.path), ("Untitled-1", None));

    // The read-only mount refuses a save in place; a copy goes to /out.
    assert_eq!(
        app.save(a, None, false).unwrap_err().kind,
        HostErrorKind::Denied
    );
    assert_eq!(
        app.save(b, None, false).unwrap_err().kind,
        HostErrorKind::Invalid
    );
    let saved = app.save(b, Some(&p("/out/b.paged")), true).unwrap();
    assert_eq!(saved, p("/out/b.paged"));
    assert_eq!(
        app.info(b).unwrap().path,
        None,
        "a copy keeps the document untitled"
    );
    app.save(b, Some(&p("/out/b2.idml")), false).unwrap();
    assert_eq!(app.info(b).unwrap().path, Some(p("/out/b2.idml")));
    assert!(dir.path().join("out/b.paged").is_file());
    assert!(dir.path().join("out/b2.idml").is_file());

    // A path outside every mount does not exist; `..` never leaves.
    assert_eq!(
        app.open(&p("/etc/passwd"), &OpenOptions::default())
            .unwrap_err()
            .kind,
        HostErrorKind::NotFound
    );
    app.close(b, SaveChoice::Discard).unwrap();
    assert_eq!(app.documents(), vec![a]);
    assert_eq!(app.info(b).unwrap_err().kind, HostErrorKind::Invalid);
}

#[test]
fn exports_go_through_the_command_line_s_functions() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = host(dir.path());
    let a = app.open(&p("/in/a.idml"), &OpenOptions::default()).unwrap();
    let report = app
        .export(
            a,
            &ExportRequest::Pdf {
                settings: PdfSettings::Profile("screen".into()),
                pages: PageRange::All,
                to: p("/out/a.pdf"),
            },
        )
        .unwrap();
    assert_eq!(report.files, vec![p("/out/a.pdf")]);
    let via_host = std::fs::read(dir.path().join("out/a.pdf")).unwrap();
    // The same document exported by the command line's own function.
    let native = dir.path().join("out/native.pdf");
    let resolved = paged_host::profiles::pdf_profile("screen").unwrap();
    app.export_file(a, &native, ExportFormat::Pdf, &resolved)
        .unwrap();
    assert_eq!(via_host, std::fs::read(&native).unwrap());
    assert_eq!(
        app.export(
            a,
            &ExportRequest::Pdf {
                settings: PdfSettings::Profile("PDF/X-1a:2001".into()),
                pages: PageRange::All,
                to: p("/out/x.pdf"),
            },
        )
        .unwrap_err()
        .kind,
        HostErrorKind::Invalid
    );
    for (to, request) in [
        (
            "/out/a.idml",
            ExportRequest::Idml {
                to: p("/out/a.idml"),
            },
        ),
        (
            "/out/a.paged",
            ExportRequest::Paged {
                to: p("/out/a.paged"),
            },
        ),
    ] {
        let report = app.export(a, &request).unwrap();
        assert_eq!(report.files, vec![p(to)]);
        assert!(report.bytes > 0);
    }
    let render = app
        .render(
            a,
            &p("/out/p.png"),
            &RenderOptions {
                dpi: 36.0,
                ..RenderOptions::default()
            },
        )
        .unwrap();
    assert_eq!((render.files, render.pages), (vec![p("/out/p.png")], 1));
    // Engine ADR 1357 — a document from a profile, a flag over it.
    let made = app
        .create(&paged_host_api::NewDocument {
            profile: Some("print-a4".into()),
            pages: 3,
            columns: Some(2),
            bleed: Some([9.0; 4]),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(app.info(made).unwrap().pages, 3);
    let model = app.session(made).unwrap().model().unwrap();
    assert_eq!(model.handle().page_sizes_pt[0].0.round(), 595.0);
    assert_eq!(model.document_preference().bleed_top, 9.0);
    assert_eq!(model.document_preference().facing_pages, Some(true));
    // Engine ADR 1356 — a JPEG by its extension, at the resolution asked:
    // the sample's 595.3 pt (A4) page at 36 ppi is 298 pixels wide.
    let jpeg = app
        .export(
            a,
            &ExportRequest::Image {
                options: Box::new(RenderOptions {
                    dpi: 36.0,
                    quality: Some(80),
                    color_space: Some("gray".into()),
                    ..RenderOptions::default()
                }),
                to: p("/out/p.jpg"),
            },
        )
        .unwrap();
    assert_eq!(jpeg.files, vec![p("/out/p.jpg")]);
    let bytes = std::fs::read(dir.path().join("out/p.jpg")).unwrap();
    let info = paged_raster::probe(&bytes).unwrap();
    assert_eq!(info.color_model, paged_raster::ColorModel::Gray);
    assert_eq!(info.width, 298);
    assert!(app
        .render(
            a,
            &p("/out/t.jpg"),
            &RenderOptions {
                transparent: true,
                ..RenderOptions::default()
            },
        )
        .is_err());
    assert_eq!(
        app.export(
            a,
            &ExportRequest::Pdf {
                settings: PdfSettings::Options(Box::default()),
                pages: PageRange::All,
                to: p("/in/a.pdf"),
            },
        )
        .unwrap_err()
        .kind,
        HostErrorKind::Denied
    );
    let names: Vec<String> = app
        .export_profiles(ProfileKind::Pdf)
        .into_iter()
        .map(|p| p.name)
        .collect();
    assert_eq!(
        names,
        [
            "standard",
            "print",
            "print-marks",
            "print-x1a",
            "print-x3",
            "press",
            "proof",
            "small",
            "screen"
        ]
    );
}

#[test]
fn a_new_document_is_untitled_and_sized() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = host(dir.path());
    let doc = app
        .create(&NewDocument {
            size: Some("a4".into()),
            pages: 3,
            ..NewDocument::default()
        })
        .unwrap();
    let info = app.info(doc).unwrap();
    assert_eq!((info.name.as_str(), info.pages), ("Untitled-1", 3));
    let model = app.model(doc).unwrap();
    assert_eq!(model.pages()[0].size_pt, [595.28, 841.89]);
    assert_eq!(
        app.create(&NewDocument {
            size: Some("huge".into()),
            ..NewDocument::default()
        })
        .unwrap_err()
        .kind,
        HostErrorKind::Invalid
    );
}

#[test]
fn a_script_opens_exports_and_closes_documents_itself() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = host(dir.path());
    let result = run(
        &mut app,
        r#"
        const a = paged.open("/in/a.idml");
        const b = paged.open("/in/b.idml", { copy: true });
        console.log(paged.documents().length, paged.activeDocument() === b, a.name, b.name);
        a.export("/out/a.pdf", { profile: "screen" });
        b.saveCopy("/out/b.paged");
        const fresh = paged.create({ size: "letter", pages: 2 });
        fresh.save("/out/fresh.idml");
        console.log(fresh.name, fresh.path, fresh.pageCount);
        fresh.close();
        b.close();
        console.log(paged.documents().map(d => d.name).join(","));
        "#,
    );
    assert_eq!(
        result.output,
        [
            "[log] 2 true a.idml Untitled-1",
            "[log] fresh.idml /out/fresh.idml 2",
            "[log] a.idml"
        ]
    );
    for f in ["a.pdf", "b.paged", "fresh.idml"] {
        assert!(dir.path().join("out").join(f).is_file(), "{f}");
    }
    // The documents and the active one outlive the run.
    assert_eq!(app.documents().len(), 1);
    assert!(app.active().is_none(), "the active document was closed");
}

#[test]
fn a_script_with_no_document_says_so() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = host(dir.path());
    let result = app.run_script("paged.pages()", ScriptBudget::default());
    let error = result.error.expect("no document");
    assert!(error.contains("no document is open"), "{error}");
    let result = app.run_script(
        r#"try { paged.open("/in/nope.idml") } catch (e) { console.log(e.code) }
           try { paged.open("/in/a.idml", { fontz: [] }) } catch (e) { console.log(e.code) }
           try { paged.create({ size: "a4" }).export("/out/x.png", { dpix: 1 }) }
           catch (e) { console.log(e.code) }
           try { paged.read({ kind: "nonsense" }) } catch (e) { console.log(e.code) }
           try { paged.read({ kind: "newBlankDocument", payload: {} }) }
           catch (e) { console.log(e.code) }
           console.log(JSON.parse(paged.read({ kind: "requestLayers" })).kind);"#,
        ScriptBudget::default(),
    );
    assert_eq!(result.error, None);
    assert_eq!(
        result.output,
        [
            "[log] notFound",
            "[log] invalidOptions",
            "[log] invalidOptions",
            "[log] invalid",
            "[log] invalid",
            "[log] layers"
        ]
    );
}

#[test]
fn every_document_a_run_writes_is_one_undo_step() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = host(dir.path());
    let a = app.open(&p("/in/a.idml"), &OpenOptions::default()).unwrap();
    let b = app.open(&p("/in/b.idml"), &OpenOptions::default()).unwrap();
    app.activate(Some(a));
    let before_a = app.model(a).unwrap().current_state_hash();
    let before_b = app.model(b).unwrap().current_state_hash();
    let result = run(
        &mut app,
        r#"
        const [a, b] = paged.documents();
        for (const d of [a, b]) {
            d.within(() => {
                const page = JSON.parse(paged.pages())[0].selfId;
                paged.insertTextFrame(page, [10, 10, 50, 100]);
                paged.insertTextFrame(page, [60, 10, 90, 100]);
            });
        }
        "#,
    );
    assert_eq!(result.writes, Some(4));
    for (doc, before) in [(a, before_a), (b, before_b)] {
        assert!(app.modified(doc).unwrap());
        let model = app.model(doc).unwrap();
        assert_ne!(model.current_state_hash(), before);
        model.undo().expect("one step to undo");
        assert_eq!(model.current_state_hash(), before, "{doc}: one undo step");
    }
}
