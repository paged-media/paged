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

//! `write_paged` writes the container's own parts through the format's
//! one writer (`paged_store::package`): the manifest after the IDML half,
//! then the new parts in path order, already-compressed media stored; and
//! the IDML-parts hash it records is the one a natively wrapped document
//! records.

use std::collections::BTreeMap;
use std::io::{Cursor, Read};

use crate::pkg;

use idml_export::{idml_parts_hash, write_paged, MANIFEST_NAME};

/// `(name, stored, bytes)` of every entry, in order.
fn entries(package: &[u8]) -> Vec<(String, bool, Vec<u8>)> {
    let mut zip = zip::ZipArchive::new(Cursor::new(package)).expect("zip");
    (0..zip.len())
        .map(|i| {
            let mut e = zip.by_index(i).expect("entry");
            let mut body = Vec::new();
            e.read_to_end(&mut body).expect("read");
            (
                e.name().expect("name").into_owned(),
                e.compression() == zip::CompressionMethod::Stored,
                body,
            )
        })
        .collect()
}

#[test]
fn new_parts_follow_the_manifest_in_path_order_media_stored() {
    let src = pkg::simple("", pkg::STORY_BODY, pkg::STYLES);
    let doc = pkg::open(&src);
    let clip = b"\0\0\0\x18ftypmp42 a small clip".to_vec();
    let media = paged_store::media_part_path(&clip, "mp4");
    let mut parts = BTreeMap::new();
    parts.insert(
        "paged/media.paged.sheet/obj1/spec.json".to_string(),
        br#"{"v":1}"#.to_vec(),
    );
    parts.insert(media.clone(), clip.clone());
    let out = write_paged(&doc, &src, &parts, 61).expect("write_paged");
    let all = entries(&out);

    assert_eq!(all[0].0, "mimetype");
    assert!(all[0].1, "mimetype stored");
    let manifest_at = all
        .iter()
        .position(|(n, _, _)| n == MANIFEST_NAME)
        .expect("a manifest");
    let after: Vec<&str> = all[manifest_at + 1..]
        .iter()
        .map(|(n, _, _)| n.as_str())
        .collect();
    let mut want: Vec<&str> = parts.keys().map(String::as_str).collect();
    want.sort_unstable();
    assert_eq!(
        after, want,
        "the new parts, in path order, after the manifest"
    );
    for (name, stored, _) in &all[manifest_at + 1..] {
        assert_eq!(
            *stored,
            paged_store::package::is_stored_part(name),
            "{name}"
        );
    }
    assert!(all.iter().any(|(n, s, b)| *n == media && *s && *b == clip));

    let m: serde_json::Value = serde_json::from_slice(&all[manifest_at].2).expect("json");
    assert_eq!(m["pagedProtocol"], serde_json::json!(61));
    assert_eq!(
        m["idmlPartsHash"],
        serde_json::json!(idml_parts_hash(&out).expect("hash"))
    );
}

/// One hash definition: the hash a natively wrapped document's manifest
/// records is the one the IDML writer computes over that package.
#[test]
fn a_wrapped_documents_manifest_hash_is_the_writers() {
    let doc = pkg::open(&pkg::simple("", pkg::STORY_BODY, pkg::STYLES));
    let wrapped = paged_store::package::wrap_document(&doc, "doc", 612.0, 792.0).expect("wrap");
    let all = entries(&wrapped);
    let (_, _, manifest) = all
        .iter()
        .find(|(n, _, _)| n == MANIFEST_NAME)
        .expect("a manifest");
    let m: serde_json::Value = serde_json::from_slice(manifest).expect("json");
    assert_eq!(
        m["idmlPartsHash"],
        serde_json::json!(idml_parts_hash(&wrapped).expect("hash"))
    );
}
