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

//! How a frame's layers are stored in the document (image ADR 462): every
//! buffer in a part named by its content (`px/<sha>.bin`), a record per
//! revision (`f/<frame>/r<rev>-<sha>.json`) that lists them, and a marker in
//! the frame's label that names the record. The marker and the frame's
//! picture move together in one undo step, so an undo lands on a revision
//! whose parts are still there. The layers are the frame's only while its
//! picture is the one that revision composed.

use std::collections::BTreeMap;
use std::sync::Arc;

use paged_action::sha256_hex;
use serde::{Deserialize, Serialize};

/// The label the marker is kept in.
pub const LABEL_KEY: &str = "x-paged:media.paged.image";
/// Where the module's parts are in the document.
pub const PARTS: &str = "paged/media.paged.image/";

fn is_false(b: &bool) -> bool {
    !b
}

/// What a frame's label says of its layers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Marker {
    pub owns: String,
    #[serde(default)]
    pub rev: u32,
    /// The part the revision's record is.
    pub record: String,
    /// The SHA-256 of the picture it composed.
    pub baked: String,
    /// The frame shows an older picture: this revision's was never composed
    /// (a document written before image ADR 497).
    #[serde(default, skip_serializing_if = "is_false")]
    pub pending: bool,
}

#[derive(Serialize, Deserialize)]
struct Envelope<T> {
    v: u32,
    data: T,
}

impl Marker {
    /// The marker in a label's value; `None` for a frame without committed
    /// layers (a session's first form carries none).
    pub fn read(label: &str) -> Option<Marker> {
        let e: Envelope<Marker> = serde_json::from_str(label).ok()?;
        (e.v == 2 && !e.data.record.is_empty() && !e.data.baked.is_empty()).then_some(e.data)
    }

    /// The label's value (ASCII: a record's name is).
    pub fn write(&self) -> String {
        serde_json::to_string(&Envelope { v: 2, data: self }).unwrap_or_default()
    }

    /// The record to read for a frame that shows the picture with this
    /// SHA-256: only the revision that composed it.
    pub fn record_of(&self, placed: &str) -> Option<&str> {
        (self.baked == placed).then_some(self.record.as_str())
    }
}

/// One stored revision.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub v: u32,
    pub width: u32,
    pub height: u32,
    /// The hash of the layer manifest, and of each buffer in slot order.
    pub manifest: String,
    pub buffers: Vec<String>,
    /// Their sizes in bytes, the manifest first (since ADR 491).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sizes: Vec<u64>,
    pub baked: String,
    /// The picture last put into each layer, by its id, where it is short
    /// enough to say (`smart:<id>` for a smart object's contents).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub sources: BTreeMap<String, String>,
    /// Smart objects drawn from an older source (before image ADR 497).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pending_render: Vec<u32>,
}

impl Record {
    /// Read a record; the reason when it is none this version reads.
    pub fn read(path: &str, bytes: &[u8]) -> Result<Record, String> {
        let unreadable = || format!("the stored session {path} is not readable");
        let raw: serde_json::Value = serde_json::from_slice(bytes).map_err(|_| unreadable())?;
        match raw["v"].as_u64() {
            Some(1) => serde_json::from_value(raw).map_err(|_| unreadable()),
            _ => Err(format!("stored session version {}", raw["v"])),
        }
    }

    /// The parts its manifest and buffers are, the manifest first.
    pub fn parts(&self) -> Vec<String> {
        let all = std::iter::once(&self.manifest).chain(&self.buffers);
        all.map(|sha| blob_path(sha)).collect()
    }
}

/// The part a buffer with this hash is.
pub fn blob_path(sha: &str) -> String {
    format!("px/{sha}.bin")
}

/// The part a revision's record is: an undo followed by another edit gives
/// two revisions of one number, and both stay (ADR 491).
fn record_path(frame: &str, rev: u32, record: &[u8]) -> String {
    let frame: String = frame
        .chars()
        .map(|c| match c {
            'A'..='Z' | 'a'..='z' | '0'..='9' | '_' | '-' => c,
            _ => '_',
        })
        .collect();
    format!("f/{frame}/r{rev}-{}.json", &sha256_hex(record)[..16])
}

/// A buffer read back, checked against the hash its part is named by.
pub fn checked(sha: &str, bytes: Option<&[u8]>) -> Result<Arc<[u8]>, String> {
    let short = &sha[..sha.len().min(12)];
    let bytes = bytes.ok_or_else(|| format!("stored layer data {short}… is missing"))?;
    if sha256_hex(bytes) != sha {
        return Err(format!("stored layer data {short}… is damaged"));
    }
    Ok(Arc::from(bytes))
}

/// A revision as it is stored: its record's part, and the marker that names
/// it.
pub struct Stored {
    pub path: String,
    pub record: Vec<u8>,
    pub marker: Marker,
}

/// Name `record` as revision `rev` of `frame`.
pub fn store(frame: &str, rev: u32, record: &Record) -> Stored {
    let bytes = serde_json::to_vec(record).unwrap_or_default();
    let path = record_path(frame, rev, &bytes);
    let marker = Marker {
        owns: "pixels".into(),
        rev,
        record: path.clone(),
        baked: record.baked.clone(),
        pending: false,
    };
    Stored {
        path,
        record: bytes,
        marker,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record() -> Record {
        Record {
            v: 1,
            width: 4,
            height: 2,
            manifest: "aa".into(),
            buffers: vec!["bb".into()],
            sizes: vec![10, 32],
            baked: "cc".into(),
            sources: BTreeMap::new(),
            pending_render: Vec::new(),
        }
    }

    #[test]
    fn a_revision_is_named_by_its_content_and_read_back() {
        let one = store("u5/x", 3, &record());
        assert!(one.path.starts_with("f/u5_x/r3-"), "{}", one.path);
        assert_eq!(Record::read(&one.path, &one.record), Ok(record()));
        assert_eq!(record().parts(), ["px/aa.bin", "px/bb.bin"]);
        let label = one.marker.write();
        assert!(label.starts_with(r#"{"v":2,"data":{"owns":"pixels","rev":3,"record":"f/u5_x/r3-"#));
        assert_eq!(Marker::read(&label), Some(one.marker.clone()));
        assert_eq!(one.marker.record_of("cc"), Some(one.path.as_str()));
        assert_eq!(one.marker.record_of("dd"), None);
    }

    #[test]
    fn what_is_no_revision_says_so() {
        assert_eq!(Marker::read(r#"{"v":1,"data":{}}"#), None);
        assert_eq!(
            Record::read("f/a/r1.json", b"{").unwrap_err(),
            "the stored session f/a/r1.json is not readable"
        );
        assert_eq!(
            Record::read("f/a/r1.json", br#"{"v":7}"#).unwrap_err(),
            "stored session version 7"
        );
        let sha = sha256_hex(b"x");
        assert!(checked(&sha, Some(b"x")).is_ok());
        assert!(checked(&sha, Some(b"y"))
            .unwrap_err()
            .ends_with("is damaged"));
        assert!(checked(&sha, None).unwrap_err().ends_with("is missing"));
    }
}
