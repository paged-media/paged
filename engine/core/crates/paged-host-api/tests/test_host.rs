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

//! Engine ADR 1319 — the test host opens, saves, exports and closes
//! documents through the trait, in a temporary directory.

use paged_host_api::{
    DocumentHost, ExportFormat, ExportRequest, HostErrorKind, NewDocument, OpenOptions, PageRange,
    PdfSettings, ProfileKind, SaveChoice, TestHost, VPath,
};

fn p(s: &str) -> VPath {
    VPath::parse(s).unwrap()
}

fn host_with_template() -> (tempfile::TempDir, TestHost) {
    let dir = tempfile::tempdir().unwrap();
    let mut host = TestHost::new(dir.path());
    let idml = paged_canvas::blank::blank_idml_layout(400.0, 300.0, 2, false, &Default::default());
    host.fs().write(&p("/templates/card.idml"), &idml).unwrap();
    (dir, host)
}

#[test]
fn a_document_opens_saves_and_reopens() {
    let (_dir, mut host) = host_with_template();
    let doc = host
        .open(&p("/templates/card.idml"), &OpenOptions::default())
        .unwrap();
    let info = host.info(doc).unwrap();
    assert_eq!(info.name, "card.idml");
    assert_eq!(info.path, Some(p("/templates/card.idml")));
    assert_eq!(info.pages, 2);
    assert!(!info.modified);
    assert_eq!(host.documents(), vec![doc]);

    // A write through the model makes it modified; saving clears that.
    let mutation = paged_canvas::channel::Mutation::InsertPage {
        after_page_id: None,
        master_id: None,
    };
    host.model(doc).unwrap().apply_mutation(&mutation).unwrap();
    assert!(host.info(doc).unwrap().modified);
    let saved = host.save(doc, Some(&p("/out/card.paged")), false).unwrap();
    assert_eq!(saved, p("/out/card.paged"));
    let info = host.info(doc).unwrap();
    assert!(!info.modified);
    assert_eq!(info.name, "card.paged");
    host.close(doc, SaveChoice::Discard).unwrap();
    assert!(host.documents().is_empty());
    assert_eq!(host.info(doc).unwrap_err().kind, HostErrorKind::NotFound);

    // The saved document reopens with the page the write added.
    let again = host
        .open(&p("/out/card.paged"), &OpenOptions::default())
        .unwrap();
    assert_ne!(again, doc);
    assert_eq!(host.info(again).unwrap().pages, 3);
}

#[test]
fn a_copy_is_untitled_and_cannot_save_to_itself() {
    let (_dir, mut host) = host_with_template();
    let doc = host
        .open(
            &p("/templates/card.idml"),
            &OpenOptions {
                copy: true,
                ..OpenOptions::default()
            },
        )
        .unwrap();
    let info = host.info(doc).unwrap();
    assert_eq!(info.path, None);
    assert_eq!(info.name, "Untitled-1");
    assert_eq!(
        host.save(doc, None, false).unwrap_err().kind,
        HostErrorKind::Invalid
    );
    assert_eq!(
        host.close(doc, SaveChoice::Save).unwrap_err().kind,
        HostErrorKind::Invalid
    );
    // Saving a copy leaves the document untitled.
    host.save(doc, Some(&p("/out/copy.idml")), true).unwrap();
    assert_eq!(host.info(doc).unwrap().path, None);
    assert!(host.fs().exists(&p("/out/copy.idml")));
}

#[test]
fn a_document_exports_pdf_idml_and_paged() {
    let (_dir, mut host) = host_with_template();
    let doc = host
        .open(&p("/templates/card.idml"), &OpenOptions::default())
        .unwrap();
    assert!(host
        .export_profiles(ProfileKind::Pdf)
        .iter()
        .any(|profile| profile.name == "standard"));
    let report = host
        .export(
            doc,
            &ExportRequest::Pdf {
                settings: PdfSettings::Profile("standard".into()),
                pages: PageRange::Span { first: 1, last: 1 },
                to: p("/out/card.pdf"),
            },
        )
        .unwrap();
    assert_eq!(report.files, vec![p("/out/card.pdf")]);
    assert_eq!(report.pages, 1);
    let pdf = host.fs().read(&p("/out/card.pdf")).unwrap();
    assert!(pdf.starts_with(b"%PDF-"));
    assert_eq!(report.bytes, pdf.len() as u64);

    let unknown = host.export(
        doc,
        &ExportRequest::Pdf {
            settings: PdfSettings::Profile("no such profile".into()),
            pages: PageRange::All,
            to: p("/out/x.pdf"),
        },
    );
    assert_eq!(unknown.unwrap_err().kind, HostErrorKind::NotFound);

    for request in [
        ExportRequest::File {
            format: ExportFormat::Idml,
            to: p("/out/card.idml"),
        },
        ExportRequest::File {
            format: ExportFormat::Paged,
            to: p("/out/card2.paged"),
        },
    ] {
        let report = host.export(doc, &request).unwrap();
        let bytes = host.fs().read(&report.files[0]).unwrap();
        assert!(bytes.starts_with(b"PK"), "a zip container");
    }
    let image = host.export(
        doc,
        &ExportRequest::Image {
            options: Box::default(),
            to: p("/out/card.png"),
        },
    );
    assert_eq!(image.unwrap_err().kind, HostErrorKind::Unsupported);
}

#[test]
fn a_new_document_is_created_untitled() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = TestHost::new(dir.path());
    let doc = host
        .create(&NewDocument {
            pages: 4,
            facing: true,
            ..NewDocument::default()
        })
        .unwrap();
    let info = host.info(doc).unwrap();
    assert_eq!(info.pages, 4);
    assert_eq!(info.path, None);
    assert!(host.now_ms() >= 0.0);
    assert_eq!(host.host_info().name, "paged");
}
