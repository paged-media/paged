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

//! Opening a `.paged` container (ADR 181): the native model part is the
//! model truth when it carries one this engine reads; otherwise the IDML
//! parts are imported, a stale part never failing the load.

use std::collections::BTreeMap;
use std::io::{Read, Write};

use paged_renderer::container::open_document;
use paged_store::package;
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

fn idml() -> Vec<u8> {
    paged_gen::write_idml(&paged_gen::samples::geometry::build()).expect("idml")
}

/// The package's parts, plus `pgm` as the native model part, written by
/// the container's one writer.
fn container(idml: &[u8], pgm: &[u8]) -> Vec<u8> {
    let mut src = ZipArchive::new(std::io::Cursor::new(idml)).expect("zip");
    let mut out = ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let mut parts = Vec::new();
    for i in 0..src.len() {
        let mut f = src.by_index(i).expect("entry");
        let method = if f.name().unwrap() == "mimetype" {
            CompressionMethod::Stored
        } else {
            CompressionMethod::Deflated
        };
        let name = f.name().unwrap().to_string();
        let mut body = Vec::new();
        f.read_to_end(&mut body).expect("read");
        out.start_file(
            name.as_str(),
            SimpleFileOptions::default().compression_method(method),
        )
        .expect("start");
        out.write_all(&body).expect("write");
        parts.push((name, body));
    }
    let hash = package::hash_idml_parts(parts.iter().map(|(n, b)| (n.as_str(), b.as_slice())));
    let fields = package::ManifestFields {
        paged_protocol: None,
        idml_parts_hash: &hash,
        dom_version: "20.0",
    };
    let model = BTreeMap::from([(paged_store::DOCUMENT_PGM_PATH, pgm)]);
    package::write_container_parts(&mut out, None, &fields, &BTreeMap::new(), &model)
        .expect("container parts");
    out.finish().expect("finish").into_inner()
}

#[test]
fn an_idml_package_is_imported() {
    let opened = open_document(&idml()).expect("open");
    assert!(!opened.from_model_part);
    assert!(!opened.document.spreads.is_empty());
}

#[test]
fn a_container_opens_from_its_model_part() {
    let bytes = idml();
    let mut doc = idml_import::import_idml_doc(&bytes).expect("import");
    let spreads = doc.spreads.len();
    assert!(spreads > 1, "the fixture has more than one spread");
    // An edit the IDML parts do not carry: the model part's truth wins.
    doc.spreads.truncate(1);
    let pgm = paged_store::to_bytes(&doc).expect("pgm");
    let opened = open_document(&container(&bytes, &pgm)).expect("open");
    assert!(opened.from_model_part);
    assert_eq!(opened.document.spreads.len(), 1);
}

/// A part that is not a model falls back to the IDML parts, and the open
/// says so: the caller shows the reason before a save replaces the part.
#[test]
fn a_corrupt_part_falls_back_to_the_idml_parts_and_says_so() {
    let bytes = idml();
    let spreads = idml_import::import_idml_doc(&bytes)
        .expect("import")
        .spreads
        .len();
    let opened = open_document(&container(&bytes, b"{\"not\":\"a model\"}")).expect("open");
    assert!(!opened.from_model_part);
    assert_eq!(opened.document.spreads.len(), spreads);
    assert!(matches!(
        opened.model_part_fallback,
        Some(paged_store::PgmError::Corrupt(_))
    ));
    let warning = opened.fallback_warning().expect("a warning");
    assert!(warning.contains("IDML parts"), "{warning}");
}

/// A model part whose image blob is gone from the container: the same
/// fallback, with the blob named.
#[test]
fn a_part_missing_its_image_blob_falls_back_and_says_so() {
    let bytes = idml();
    let mut doc = idml_import::import_idml_doc(&bytes).expect("import");
    let mut spread = paged_model::Spread::default();
    let mut rect = paged_model::Rectangle::new("blobbed", paged_model::Bounds::ZERO);
    rect.image_bytes = Some(vec![9, 8, 7].into());
    spread.rectangles.push(rect);
    doc.spreads.push(paged_scene::ParsedSpread {
        src: "Spreads/Spread_blobbed.xml".into(),
        spread,
    });
    // The model part alone, without the blob part it names.
    let (pgm, blobs) = paged_store::to_parts(&doc).expect("parts");
    assert_eq!(blobs.len(), 1);
    let opened = open_document(&container(&bytes, &pgm)).expect("open");
    assert!(!opened.from_model_part);
    assert!(matches!(
        opened.model_part_fallback,
        Some(paged_store::PgmError::MissingBlob { .. })
    ));
    assert!(opened.fallback_warning().is_some());
}

/// A part older than this engine reads is stale, not newer: it falls back,
/// with the warning.
#[test]
fn a_stale_part_falls_back_and_says_so() {
    let bytes = idml();
    let opened =
        open_document(&container(&bytes, b"{\"format_version\":1,\"model\":{}}")).expect("open");
    assert!(!opened.from_model_part);
    assert!(matches!(
        opened.model_part_fallback,
        Some(paged_store::PgmError::StaleVersion { found: 1, .. })
    ));
}

/// A part written by a NEWER engine refuses to open: importing the IDML
/// parts instead would downgrade the document without a word, and the next
/// save would write the downgrade over the model.
#[test]
fn a_part_from_a_newer_engine_refuses_to_open() {
    let bytes = idml();
    let doc = idml_import::import_idml_doc(&bytes).expect("import");
    let mut pgm: serde_json::Value =
        serde_json::from_slice(&paged_store::to_bytes(&doc).expect("pgm")).expect("json");
    let newer = paged_store::PGM_FORMAT_VERSION + 1;
    pgm["format_version"] = serde_json::json!(newer);
    let pgm = serde_json::to_vec(&pgm).expect("json");
    let err = match open_document(&container(&bytes, &pgm)) {
        Ok(_) => panic!("a newer model part must not open"),
        Err(e) => e,
    };
    assert_eq!(
        err,
        paged_renderer::container::OpenError::NewerModel {
            found: newer,
            supported: paged_store::PGM_FORMAT_VERSION,
        }
    );
    assert!(err.to_string().contains("newer"), "{err}");
}

/// An IDML package and a container that opened from its model part carry no
/// fallback.
#[test]
fn an_open_without_a_fallback_carries_no_warning() {
    let bytes = idml();
    assert!(open_document(&bytes)
        .expect("open")
        .fallback_warning()
        .is_none());
    let doc = idml_import::import_idml_doc(&bytes).expect("import");
    let pgm = paged_store::to_bytes(&doc).expect("pgm");
    assert!(open_document(&container(&bytes, &pgm))
        .expect("open")
        .fallback_warning()
        .is_none());
}
