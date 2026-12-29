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

//! The faces a document carries (engine ADR 1535): fonts its source file
//! embedded, kept in the container so its text is set in them wherever it
//! is opened.
//!
//! Each face is one file under [`FONT_PART_PREFIX`], named by its content;
//! [`FONT_INDEX_PART`] lists the families and styles they serve. A reader
//! that finds an index it does not know, or a face it names missing, leaves
//! those faces out: the text falls back as it does without them.

use bytes::Bytes;
use serde::{Deserialize, Serialize};

/// Container namespace of the carried faces.
pub const FONT_PART_PREFIX: &str = "paged/core/fonts/";
/// The part that lists them.
pub const FONT_INDEX_PART: &str = "paged/core/fonts/fonts.json";

/// The version of the index this build writes and reads.
const INDEX_VERSION: u32 = 1;

/// A face a document carries.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CarriedFace {
    /// The family the document's text names.
    pub family: String,
    /// The style (`Bold Italic`); `None` serves any style of the family.
    pub style: Option<String>,
    /// The font file.
    pub bytes: Bytes,
}

#[derive(Serialize, Deserialize)]
struct Index {
    v: u32,
    faces: Vec<Entry>,
}

#[derive(Serialize, Deserialize)]
struct Entry {
    family: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    style: Option<String>,
    part: String,
}

/// The container parts that carry `faces`: none for no faces. A file two
/// styles share is written once.
pub fn parts(faces: &[CarriedFace]) -> crate::BlobParts {
    let mut out = crate::BlobParts::new();
    if faces.is_empty() {
        return out;
    }
    let mut index = Index {
        v: INDEX_VERSION,
        faces: Vec::with_capacity(faces.len()),
    };
    for face in faces {
        let part = format!("{FONT_PART_PREFIX}{}.font", crate::blob_name(&face.bytes));
        index.faces.push(Entry {
            family: face.family.clone(),
            style: face.style.clone(),
            part: part.clone(),
        });
        out.insert(part, face.bytes.clone());
    }
    let json = serde_json::to_vec(&index).expect("plain strings serialize");
    out.insert(FONT_INDEX_PART.into(), json.into());
    out
}

/// The faces a container carries, `part` answering a part's bytes.
pub fn carried_faces(part: impl Fn(&str) -> Option<Bytes>) -> Vec<CarriedFace> {
    let index = part(FONT_INDEX_PART).and_then(|b| serde_json::from_slice::<Index>(&b).ok());
    let Some(index) = index.filter(|i| i.v == INDEX_VERSION) else {
        return Vec::new();
    };
    index
        .faces
        .into_iter()
        .filter(|f| f.part.starts_with(FONT_PART_PREFIX))
        .filter_map(|f| {
            Some(CarriedFace {
                bytes: part(&f.part)?,
                family: f.family,
                style: f.style,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn face(family: &str, style: Option<&str>, bytes: &'static [u8]) -> CarriedFace {
        CarriedFace {
            family: family.into(),
            style: style.map(Into::into),
            bytes: Bytes::from_static(bytes),
        }
    }

    #[test]
    fn faces_come_back_as_they_were_carried() {
        let faces = [
            face("Lora", None, b"one"),
            face("Lora", Some("Bold"), b"two"),
            // One file serves two styles.
            face("Lora", Some("Black"), b"two"),
        ];
        let parts = parts(&faces);
        assert_eq!(parts.len(), 3, "two files and the index");
        assert_eq!(carried_faces(|p| parts.get(p).cloned()), faces);
        assert!(super::parts(&[]).is_empty());
    }

    #[test]
    fn what_cannot_be_read_is_left_out() {
        let faces = [face("A", None, b"a"), face("B", None, b"b")];
        let mut parts = parts(&faces);
        let gone = parts
            .iter()
            .find(|(_, b)| b[..] == *b"a")
            .map(|(p, _)| p.clone())
            .unwrap();
        parts.remove(&gone);
        assert_eq!(carried_faces(|p| parts.get(p).cloned()), faces[1..]);
        let newer = Bytes::from_static(br#"{"v":2,"faces":[]}"#);
        assert!(carried_faces(|_| Some(newer.clone())).is_empty());
        let elsewhere =
            Bytes::from_static(br#"{"v":1,"faces":[{"family":"A","part":"designmap.xml"}]}"#);
        assert!(carried_faces(|_| Some(elsewhere.clone())).is_empty());
        assert!(carried_faces(|_| None).is_empty());
    }
}
