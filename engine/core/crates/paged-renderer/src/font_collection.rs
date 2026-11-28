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

//! Font collections (`.ttc` / `.otc`): the face a `(family, style)` asks
//! for, taken out as a font of its own.
//!
//! A collection is one file of several faces that share tables. Every
//! consumer of font bytes here (shaping, outlines, metrics, the PDF
//! exporter's subsetter) reads the face at index 0 and names a face by
//! the hash of its bytes, so a face further in was out of reach and all
//! faces of a collection were one identity. [`face_of_collection`] picks
//! the face by name and writes it as a standalone font: its bytes are
//! that face alone, at index 0, with an identity of its own.

use bytes::Bytes;

use crate::asset::{face_family_names_at, FaceStyles};

const TTC_TAG: &[u8; 4] = b"ttcf";

/// Whether `bytes` start a font collection.
pub fn is_collection(bytes: &[u8]) -> bool {
    bytes.get(..4) == Some(TTC_TAG)
}

fn u16_at(b: &[u8], at: usize) -> Option<u16> {
    b.get(at..at.checked_add(2)?)
        .map(|s| u16::from_be_bytes([s[0], s[1]]))
}

fn u32_at(b: &[u8], at: usize) -> Option<u32> {
    b.get(at..at.checked_add(4)?)
        .map(|s| u32::from_be_bytes([s[0], s[1], s[2], s[3]]))
}

/// The index of the face of `collection` that `(family, style)` asks
/// for: a face of the family that has the style, else the family's first
/// face, else (no face of the family) the first that has the style, else
/// face 0, which is what a reader that knows no collections sees.
pub fn pick_face(collection: &[u8], family: &str, style: Option<&str>) -> u32 {
    let count = ttf_parser::fonts_in_collection(collection).unwrap_or(0);
    let family = family.trim();
    let of_family = |i: u32| {
        face_family_names_at(collection, i)
            .iter()
            .any(|n| n.eq_ignore_ascii_case(family))
    };
    let has_style = |i: u32| FaceStyles::of_index(collection, i).is_some_and(|s| s.supplies(style));
    let faces = || 0..count;
    faces()
        .find(|&i| of_family(i) && has_style(i))
        .or_else(|| faces().find(|&i| of_family(i)))
        .or_else(|| faces().find(|&i| has_style(i)))
        .unwrap_or(0)
}

/// Face `index` of `collection` as a font of its own: the face's table
/// directory with every table it names copied behind it. `None` when the
/// bytes are no collection, have no such face, or name a table outside
/// the file.
pub fn extract_face(collection: &[u8], index: u32) -> Option<Vec<u8>> {
    if !is_collection(collection) {
        return None;
    }
    let count = u32_at(collection, 8)?;
    if index >= count {
        return None;
    }
    let dir = u32_at(collection, 12usize.checked_add(index as usize * 4)?)? as usize;
    let version = u32_at(collection, dir)?;
    let tables = usize::from(u16_at(collection, dir.checked_add(4)?)?);
    // (tag, source slice), in the directory's order (ascending by tag).
    let mut parts: Vec<([u8; 4], &[u8])> = Vec::with_capacity(tables);
    let mut total = 12 + 16 * tables;
    for t in 0..tables {
        let rec = dir.checked_add(12 + 16 * t)?;
        let tag: [u8; 4] = collection.get(rec..rec.checked_add(4)?)?.try_into().ok()?;
        let offset = u32_at(collection, rec + 8)? as usize;
        let length = u32_at(collection, rec + 12)? as usize;
        let data = collection.get(offset..offset.checked_add(length)?)?;
        total = total.checked_add(length.checked_add(3)? & !3)?;
        parts.push((tag, data));
    }
    // An sfnt's offsets are 32 bits.
    u32::try_from(total).ok()?;

    let mut out = Vec::with_capacity(total);
    out.extend_from_slice(&version.to_be_bytes());
    let n = tables as u16;
    // The binary-search fields of the header, from the table count.
    let entry_selector = if n == 0 {
        0
    } else {
        15 - n.leading_zeros() as u16
    };
    let search_range = if n == 0 { 0 } else { 16u16 << entry_selector };
    out.extend_from_slice(&n.to_be_bytes());
    out.extend_from_slice(&search_range.to_be_bytes());
    out.extend_from_slice(&entry_selector.to_be_bytes());
    out.extend_from_slice(&(n.wrapping_mul(16).wrapping_sub(search_range)).to_be_bytes());
    let mut at = 12 + 16 * tables;
    let mut head_at = None;
    for (tag, data) in &parts {
        if tag == b"head" && data.len() >= 12 {
            head_at = Some(at);
        }
        out.extend_from_slice(tag);
        out.extend_from_slice(&table_checksum(tag, data).to_be_bytes());
        out.extend_from_slice(&(at as u32).to_be_bytes());
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        at += (data.len() + 3) & !3;
    }
    for (_, data) in &parts {
        out.extend_from_slice(data);
        out.resize((out.len() + 3) & !3, 0);
    }
    // `head.checkSumAdjustment` is of the whole file, which is another
    // file now: 0xB1B0AFBA less the sum of the font with the field zero.
    if let Some(head) = head_at {
        out[head + 8..head + 12].fill(0);
        let adjustment = 0xB1B0_AFBAu32.wrapping_sub(sum_u32(&out));
        out[head + 8..head + 12].copy_from_slice(&adjustment.to_be_bytes());
    }
    Some(out)
}

/// The sum of `data` as big-endian 32-bit words, zero-padded.
fn sum_u32(data: &[u8]) -> u32 {
    let (words, rest) = data.as_chunks::<4>();
    let mut sum = words
        .iter()
        .fold(0u32, |s, w| s.wrapping_add(u32::from_be_bytes(*w)));
    if !rest.is_empty() {
        let mut last = [0u8; 4];
        last[..rest.len()].copy_from_slice(rest);
        sum = sum.wrapping_add(u32::from_be_bytes(last));
    }
    sum
}

/// A table's checksum; `head`'s is taken with its adjustment field zero.
fn table_checksum(tag: &[u8; 4], data: &[u8]) -> u32 {
    let sum = sum_u32(data);
    if tag == b"head" && data.len() >= 12 {
        let field = u32::from_be_bytes([data[8], data[9], data[10], data[11]]);
        sum.wrapping_sub(field)
    } else {
        sum
    }
}

/// The bytes to set `(family, style)` in: `bytes` themselves when they
/// are a single font, the asked-for face as a font of its own when they
/// are a collection (see the module). A collection whose face cannot be
/// taken out is returned as it is, and reads as its face 0.
pub fn face_of_collection(bytes: Bytes, family: &str, style: Option<&str>) -> Bytes {
    if !is_collection(&bytes) {
        return bytes;
    }
    let index = pick_face(&bytes, family, style);
    match extract_face(&bytes, index) {
        Some(face) => Bytes::from(face),
        None => bytes,
    }
}

/// A collection of the given fonts, each a standalone sfnt: a header,
/// the faces' table directories, then every font's tables (not shared).
/// For tests and tools; `None` when a font does not parse as an sfnt.
pub fn build_collection(fonts: &[&[u8]]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    out.extend_from_slice(TTC_TAG);
    out.extend_from_slice(&[0, 1, 0, 0]);
    out.extend_from_slice(&(fonts.len() as u32).to_be_bytes());
    let dirs_at = out.len();
    out.resize(dirs_at + 4 * fonts.len(), 0);
    // Each font's directory first (offsets patched below), then its tables.
    let mut pending: Vec<(usize, &[u8], usize, usize)> = Vec::new();
    for (i, font) in fonts.iter().enumerate() {
        let tables = usize::from(u16_at(font, 4)?);
        let dir = out.len();
        out[dirs_at + 4 * i..dirs_at + 4 * i + 4].copy_from_slice(&(dir as u32).to_be_bytes());
        out.extend_from_slice(font.get(..12 + 16 * tables)?);
        for t in 0..tables {
            let rec = 12 + 16 * t;
            let offset = u32_at(font, rec + 8)? as usize;
            let length = u32_at(font, rec + 12)? as usize;
            font.get(offset..offset.checked_add(length)?)?;
            pending.push((dir + rec + 8, font, offset, length));
        }
    }
    for (field, font, offset, length) in pending {
        out.resize((out.len() + 3) & !3, 0);
        let at = u32::try_from(out.len()).ok()?;
        out[field..field + 4].copy_from_slice(&at.to_be_bytes());
        out.extend_from_slice(&font[offset..offset + length]);
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn font(name: &str) -> Vec<u8> {
        let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../corpus/fonts")
            .join(name);
        std::fs::read(&path).unwrap_or_else(|e| panic!("read {name}: {e}"))
    }

    /// No licence-clear collection ships in `corpus/fonts`, so one is
    /// built here from two of its fonts: face 0 Roboto Regular, face 1
    /// Roboto Bold, face 2 Open Sans.
    fn collection() -> (Vec<u8>, [Vec<u8>; 3]) {
        let parts = [
            font("Roboto-Regular.ttf"),
            font("Roboto-Bold.ttf"),
            font("OpenSans.ttf"),
        ];
        let ttc = build_collection(&[&parts[0], &parts[1], &parts[2]]).expect("a collection");
        (ttc, parts)
    }

    fn outline_len(bytes: &[u8], index: u32, c: char) -> (u16, Option<ttf_parser::Rect>) {
        struct Sink;
        impl ttf_parser::OutlineBuilder for Sink {
            fn move_to(&mut self, _: f32, _: f32) {}
            fn line_to(&mut self, _: f32, _: f32) {}
            fn quad_to(&mut self, _: f32, _: f32, _: f32, _: f32) {}
            fn curve_to(&mut self, _: f32, _: f32, _: f32, _: f32, _: f32, _: f32) {}
            fn close(&mut self) {}
        }
        let face = ttf_parser::Face::parse(bytes, index).expect("face");
        let g = face.glyph_index(c).expect("glyph");
        (
            face.glyph_hor_advance(g).expect("advance"),
            face.outline_glyph(g, &mut Sink),
        )
    }

    #[test]
    fn the_built_collection_reads_as_three_faces() {
        let (ttc, parts) = collection();
        assert!(is_collection(&ttc));
        assert_eq!(ttf_parser::fonts_in_collection(&ttc), Some(3));
        for (i, part) in parts.iter().enumerate() {
            assert_eq!(
                outline_len(&ttc, i as u32, 'B'),
                outline_len(part, 0, 'B'),
                "face {i}"
            );
        }
    }

    #[test]
    fn a_family_and_style_pick_their_face() {
        let (ttc, _) = collection();
        assert_eq!(pick_face(&ttc, "Roboto", None), 0);
        assert_eq!(pick_face(&ttc, "Roboto", Some("Regular")), 0);
        assert_eq!(pick_face(&ttc, "Roboto", Some("Bold")), 1);
        assert_eq!(pick_face(&ttc, "roboto", Some("Bold")), 1);
        assert_eq!(pick_face(&ttc, "Open Sans", None), 2);
        assert_eq!(pick_face(&ttc, "Open Sans", Some("Regular")), 2);
        // A family the collection does not hold: the style decides, then
        // face 0.
        assert_eq!(pick_face(&ttc, "Nope", Some("Bold")), 1);
        assert_eq!(pick_face(&ttc, "Nope", Some("Condensed Black Italic")), 0);
    }

    #[test]
    fn a_later_face_comes_out_as_a_font_of_its_own() {
        let (ttc, parts) = collection();
        for (i, part) in parts.iter().enumerate() {
            let face = extract_face(&ttc, i as u32).expect("extract");
            assert!(!is_collection(&face));
            assert_eq!(ttf_parser::fonts_in_collection(&face), None);
            // The same face as the source font: names, metrics, outlines.
            assert_eq!(
                crate::asset::face_family_names(&face),
                crate::asset::face_family_names(part)
            );
            for c in ['B', 'g', '&'] {
                assert_eq!(outline_len(&face, 0, c), outline_len(part, 0, c));
            }
            // A well-formed sfnt: the whole file sums to the magic.
            assert_eq!(sum_u32(&face), 0xB1B0_AFBA, "face {i} checksum");
        }
        assert!(extract_face(&ttc, 3).is_none());
        assert!(extract_face(&parts[0], 0).is_none(), "no collection");
    }

    #[test]
    fn faces_of_one_collection_have_identities_of_their_own() {
        let (ttc, _) = collection();
        let ttc = Bytes::from(ttc);
        let regular = face_of_collection(ttc.clone(), "Roboto", None);
        let bold = face_of_collection(ttc.clone(), "Roboto", Some("Bold"));
        let sans = face_of_collection(ttc.clone(), "Open Sans", None);
        // A face's identity is the hash of its bytes: other bytes each.
        assert!(regular != bold && bold != sans && regular != sans);
        // The same ask gives the same bytes, so the same identity.
        assert_eq!(
            face_of_collection(ttc.clone(), "Roboto", Some("Bold")),
            bold
        );
        assert_eq!(crate::asset::face_family_names(&sans), ["Open Sans"]);
        assert!(FaceStyles::of(&bold).is_some_and(|s| s.supplies(Some("Bold"))));
    }

    /// A collection standing in as the catch-all font is the asked-for
    /// face when one of its faces is, not only when face 0 is.
    #[test]
    fn a_collection_supplies_what_any_of_its_faces_does() {
        let (ttc, _) = collection();
        assert!(crate::asset::face_supplies(&ttc, "Roboto", Some("Bold")));
        assert!(crate::asset::face_supplies(&ttc, "Open Sans", None));
        assert!(!crate::asset::face_supplies(&ttc, "Lora", None));
        assert!(!crate::asset::face_supplies(&ttc, "Roboto", Some("Italic")));
    }

    #[test]
    fn a_damaged_collection_is_refused_not_read_out_of_bounds() {
        let (ttc, _) = collection();
        // Every prefix: a directory or table past the end is `None`.
        for cut in [0, 3, 4, 11, 12, 20, 40, 300, ttc.len() / 2, ttc.len() - 1] {
            for i in 0..3 {
                let _ = extract_face(&ttc[..cut], i);
                let _ = pick_face(&ttc[..cut], "Roboto", Some("Bold"));
            }
        }
        let mut wild = ttc.clone();
        // Face 1's directory offset points past the file.
        wild[16..20].copy_from_slice(&u32::MAX.to_be_bytes());
        assert!(extract_face(&wild, 1).is_none());
        // A single font passes through untouched.
        let single = Bytes::from(font("Roboto-Regular.ttf"));
        assert_eq!(
            face_of_collection(single.clone(), "Roboto", Some("Bold")),
            single
        );
    }
}
