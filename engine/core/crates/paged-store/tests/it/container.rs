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

//! The `.paged` container a native document is wrapped in follows the
//! format `paged_store::package` owns: `mimetype` first and stored, the
//! fallback skeleton, `manifest.json`, then the container's parts in path
//! order, image blobs and media stored and everything else deflated.

use std::io::{Cursor, Read};

use idml_import::{Bounds, Rectangle, Spread};
use paged_scene::{Document, ParsedSpread};
use paged_store::package::{self, MANIFEST_NAME, MIMETYPE};

/// A one-rectangle document whose rectangle holds an image, so the
/// container carries one blob.
fn doc() -> Document {
    let mut spread = Spread::default();
    spread.rectangles.push(Rectangle {
        image_bytes: Some(b"\x89PNG\r\n\x1a\n not really a png".to_vec().into()),
        ..Rectangle::new(
            "rect",
            Bounds {
                top: 0.0,
                left: 0.0,
                bottom: 90.0,
                right: 160.0,
            },
        )
    });
    Document {
        spreads: vec![ParsedSpread {
            src: "Spreads/Spread_s1.xml".into(),
            spread,
        }],
        ..Default::default()
    }
}

struct Entry {
    name: String,
    stored: bool,
    body: Vec<u8>,
}

fn entries(bytes: &[u8]) -> Vec<Entry> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).expect("zip");
    (0..zip.len())
        .map(|i| {
            let mut e = zip.by_index(i).expect("entry");
            let mut body = Vec::new();
            e.read_to_end(&mut body).expect("read");
            Entry {
                name: e.name().expect("name").into_owned(),
                stored: e.compression() == zip::CompressionMethod::Stored,
                body,
            }
        })
        .collect()
}

#[test]
fn a_wrapped_document_is_laid_out_as_the_format_says() {
    let clip = b"\0\0\0\x18ftypmp42 a small clip".to_vec();
    let media = paged_store::media_part_path(&clip, "mp4");
    let mut parts = paged_store::BlobParts::new();
    parts.insert(media.clone(), clip.into());
    let bytes =
        package::wrap_document_with_parts(&doc(), "doc", 612.0, 792.0, &parts).expect("wrap");
    let all = entries(&bytes);

    assert_eq!(all[0].name, "mimetype");
    assert!(all[0].stored, "mimetype stored");
    assert_eq!(all[0].body, MIMETYPE.as_bytes());

    // The IDML half, then the manifest, then the container's parts by path.
    let manifest_at = all
        .iter()
        .position(|e| e.name == MANIFEST_NAME)
        .expect("a manifest");
    assert!(all[1..manifest_at]
        .iter()
        .all(|e| package::is_idml_part(&e.name)));
    let own: Vec<&str> = all[manifest_at + 1..]
        .iter()
        .map(|e| e.name.as_str())
        .collect();
    let mut sorted = own.clone();
    sorted.sort_unstable();
    assert_eq!(own, sorted, "the container's parts in path order");
    assert!(own.contains(&paged_store::DOCUMENT_PGM_PATH));
    assert!(own.contains(&media.as_str()));
    assert_eq!(
        own.iter()
            .filter(|n| paged_store::blob_name_of(n).is_some())
            .count(),
        1,
        "the image is a blob part"
    );

    // Already-compressed media and blobs are stored; the rest deflated.
    for e in &all[1..] {
        assert_eq!(e.stored, package::is_stored_part(&e.name), "{}", e.name);
    }
    assert!(all.iter().any(|e| e.stored && e.name == media));

    // The manifest names the container, hashes the IDML half (as the IDML
    // writer hashes it) and indexes every part. No session saved this
    // document, so it names no protocol.
    let m: serde_json::Value = serde_json::from_slice(&all[manifest_at].body).expect("json");
    assert_eq!(m["format"], serde_json::json!("paged-container"));
    assert_eq!(m["domVersion"], serde_json::json!("20.0"));
    assert!(m.get("pagedProtocol").is_none(), "{m}");
    let hash = package::hash_idml_parts(all.iter().map(|e| (e.name.as_str(), e.body.as_slice())));
    assert_eq!(m["idmlPartsHash"], serde_json::json!(hash));
    let indexed: Vec<&str> = m["parts"]
        .as_array()
        .expect("parts")
        .iter()
        .map(|p| p["path"].as_str().expect("path"))
        .collect();
    assert_eq!(indexed, own);

    // Equal documents, equal bytes; and the model reads back.
    let again =
        package::wrap_document_with_parts(&doc(), "doc", 612.0, 792.0, &parts).expect("wrap");
    assert_eq!(bytes, again);
    let back = package::read_document(&bytes).expect("read");
    assert_eq!(back.canonical_hash(), doc().canonical_hash());
}

/// The IDML-parts hash covers the IDML parts only, in any order.
#[test]
fn the_idml_parts_hash_ignores_the_container_and_the_order() {
    let a = package::hash_idml_parts([
        ("designmap.xml", &b"<d/>"[..]),
        ("Spreads/Spread_s1.xml", b"<s/>"),
    ]);
    let b = package::hash_idml_parts([
        ("mimetype", &b"x"[..]),
        ("Spreads/Spread_s1.xml", b"<s/>"),
        (MANIFEST_NAME, b"{}"),
        ("paged/core/model/document.pgm", b"{}"),
        ("designmap.xml", b"<d/>"),
    ]);
    assert_eq!(a, b);
    assert!(a.starts_with("fnv1a64:"));
    let c = package::hash_idml_parts([
        ("designmap.xml", &b"<d/>"[..]),
        ("Spreads/Spread_s1.xml", b"<s />"),
    ]);
    assert_ne!(a, c, "an IDML part's bytes count");
}

/// The container's stored-part rule (`paged_ocf`) names the paths the model
/// and the store write blobs and media at: the three spellings are one.
#[test]
fn the_stored_part_rule_names_the_model_s_blob_and_media_paths() {
    assert_eq!(paged_store::BLOB_PREFIX, paged_ocf::PAGED_BLOB_PREFIX);
    assert_eq!(
        paged_model::media::MEDIA_PART_PREFIX,
        paged_ocf::PAGED_MEDIA_PREFIX
    );
}
