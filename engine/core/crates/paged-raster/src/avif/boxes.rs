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

//! The sizes and counts of an AVIF container (ISOBMFF boxes), checked
//! before `avif-parse` reads it.
//!
//! `avif-parse` reserves what a header declares before it reads what is
//! there: a box's whole declared size (`mdat`, `iloc`, `auxC`), a count's
//! worth of entries (`iinf`, `iloc`), and every byte the `iloc` extents
//! name, copied once per extent. So a 558-byte file whose `mdat` declares
//! 2 GB asks for 2 GB. Here every box must fit inside the box (or the
//! file) that holds it, every count must fit in the bytes left for it, and
//! the extents may name no more bytes than the file holds; a file that
//! breaks one of these is refused as malformed before `avif-parse` sees
//! it. A well-formed file passes untouched. A box or an `iloc` item count
//! past its bytes is a file `avif-parse` refuses too, only after the
//! allocation; an `iinf` count past its bytes, and extents that name the
//! same bytes over and over, it would read, at the cost of the claim.

use crate::{Error, Format, Result};

/// The smallest box: its 32-bit size and its type.
const HEADER: usize = 8;

/// The fewest bytes an `iloc` item takes: a 16-bit item id, data
/// reference index and extent count (version 0, with no base offset and
/// one extent of no width).
const ILOC_ITEM_MIN: usize = 6;

fn malformed(detail: impl Into<String>) -> Error {
    Error::Malformed {
        format: Format::Avif,
        detail: detail.into(),
    }
}

/// One box: its type and its content after the header.
struct Bmff<'a> {
    kind: [u8; 4],
    body: &'a [u8],
}

fn be(data: &[u8], at: usize, len: usize) -> Option<u64> {
    let bytes = data.get(at..at.checked_add(len)?)?;
    Some(bytes.iter().fold(0u64, |v, &b| (v << 8) | u64::from(b)))
}

/// The boxes `data` holds, in order. A box that runs past the end of
/// `data` is an error; fewer bytes than a header at the end end the list,
/// as they end `avif-parse`'s.
fn boxes(data: &[u8]) -> Result<Vec<Bmff<'_>>> {
    let mut out = Vec::new();
    let mut at = 0;
    while data.len() - at >= HEADER {
        let left = data.len() - at;
        let kind: [u8; 4] = [data[at + 4], data[at + 5], data[at + 6], data[at + 7]];
        let (header, size) = match be(data, at, 4).unwrap_or(0) {
            // To the end of what holds it (`avif-parse` refuses it).
            0 => (HEADER, left as u64),
            1 => match be(data, at + HEADER, 8) {
                Some(large) => (HEADER + 8, large),
                None => break,
            },
            n => (HEADER, n),
        };
        if size < header as u64 {
            return Err(malformed(format!(
                "a `{}` box smaller than its header",
                String::from_utf8_lossy(&kind)
            )));
        }
        if size > left as u64 {
            return Err(malformed(format!(
                "a `{}` box of {size} bytes runs past the end of what holds it ({left} bytes)",
                String::from_utf8_lossy(&kind)
            )));
        }
        let size = size as usize;
        out.push(Bmff {
            kind,
            body: &data[at + header..at + size],
        });
        at += size;
    }
    Ok(out)
}

/// A full box's version and the content after its version and flags.
fn full(body: &[u8]) -> Option<(u8, &[u8])> {
    Some((*body.first()?, body.get(4..)?))
}

/// Check the boxes of an AVIF file before it is parsed.
pub(super) fn check(bytes: &[u8]) -> Result<()> {
    for b in boxes(bytes)? {
        if &b.kind == b"meta" {
            if let Some((_, body)) = full(b.body) {
                meta(body, bytes.len())?;
            }
        }
    }
    Ok(())
}

/// The boxes of `meta` that `avif-parse` reads into memory by their
/// declared sizes and counts, and the containers that hold them.
fn meta(body: &[u8], file_len: usize) -> Result<()> {
    for b in boxes(body)? {
        match &b.kind {
            b"iprp" => {
                for p in boxes(b.body)? {
                    if &p.kind == b"ipco" {
                        boxes(p.body)?;
                    }
                }
            }
            b"iinf" => iinf(b.body)?,
            b"iloc" => iloc(b.body, file_len)?,
            _ => {}
        }
    }
    Ok(())
}

/// An item information box's entry count: each entry is a box of its own,
/// so no more of them than headers fit in the bytes after the count.
fn iinf(body: &[u8]) -> Result<()> {
    let Some((version, rest)) = full(body) else {
        return Ok(());
    };
    let width = match version {
        0 => 2,
        1 => 4,
        _ => return Ok(()),
    };
    let Some(count) = be(rest, 0, width) else {
        return Ok(());
    };
    if count > ((rest.len() - width) / HEADER) as u64 {
        return Err(malformed(format!(
            "an `iinf` box counts {count} entries in {} bytes",
            rest.len() - width
        )));
    }
    Ok(())
}

/// An item location box: its item count, its extents and the bytes they
/// name, read as `avif-parse` reads them (every field is a whole number
/// of bytes). An item may have one extent of no width (offset and length
/// left out: the rest of the file), not more; and the extents together
/// may name no more bytes than the file holds, since `avif-parse` copies
/// each one out.
fn iloc(body: &[u8], file_len: usize) -> Result<()> {
    let Some((version, rest)) = full(body) else {
        return Ok(());
    };
    if version > 2 {
        return Ok(());
    }
    let (Some(&sizes), Some(&more)) = (rest.first(), rest.get(1)) else {
        return Ok(());
    };
    let field = |nibble: u8| matches!(nibble, 0 | 4 | 8).then_some(usize::from(nibble));
    let (Some(offset_size), Some(length_size), Some(base_size)) =
        (field(sizes >> 4), field(sizes & 15), field(more >> 4))
    else {
        // `avif-parse` refuses another field size before it reserves.
        return Ok(());
    };
    let index_size = if version == 0 {
        0
    } else {
        match field(more & 15) {
            Some(n) => n,
            None => return Ok(()),
        }
    };
    let id_size = if version == 2 { 4 } else { 2 };
    let Some(count) = be(rest, 2, id_size) else {
        return Ok(());
    };
    let items = &rest[2 + id_size..];
    if count > (items.len() / ILOC_ITEM_MIN) as u64 {
        return Err(malformed(format!(
            "an `iloc` box counts {count} items in {} bytes",
            items.len()
        )));
    }
    let width = index_size + offset_size + length_size;
    let mut named = 0u64;
    let mut at = 0;
    for _ in 0..count {
        at += id_size + if version == 0 { 2 } else { 4 };
        let Some(base) = be(items, at, base_size) else {
            break;
        };
        at += base_size;
        let Some(extents) = be(items, at, 2) else {
            break;
        };
        at += 2;
        if width == 0 && extents > 1 {
            return Err(malformed(format!(
                "an `iloc` item of {extents} extents with no offset or length"
            )));
        }
        for _ in 0..extents {
            let (Some(offset), Some(length)) = (
                be(items, at + index_size, offset_size),
                be(items, at + index_size + offset_size, length_size),
            ) else {
                // `avif-parse` stops here too.
                return Ok(());
            };
            at += width;
            // A length of 0 is the rest of the file from the extent's start.
            let start = base.saturating_add(offset);
            let span = if length == 0 {
                (file_len as u64).saturating_sub(start)
            } else {
                length
            };
            named = named.saturating_add(span);
            if named > file_len as u64 {
                return Err(malformed(format!(
                    "the `iloc` extents name more bytes than the file's {file_len}"
                )));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEN_BIT: &[u8] = include_bytes!("../../tests/fixtures/bars-420-10bit.avif");
    const LOSSLESS: &[u8] = include_bytes!("../../tests/fixtures/bars-lossless.avif");

    /// The 10-bit fixture's `mdat` header: its size field.
    const MDAT_SIZE_AT: usize = 0x1a6;

    fn sized(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
        let mut out = ((body.len() + HEADER) as u32).to_be_bytes().to_vec();
        out.extend_from_slice(kind);
        out.extend_from_slice(body);
        out
    }

    fn full_box(kind: &[u8; 4], version: u8, body: &[u8]) -> Vec<u8> {
        let mut content = vec![version, 0, 0, 0];
        content.extend_from_slice(body);
        sized(kind, &content)
    }

    fn file(meta_children: &[Vec<u8>], tail: &[u8]) -> Vec<u8> {
        let mut out = sized(b"ftyp", b"avif\0\0\0\0avifmif1");
        out.extend(full_box(b"meta", 0, &meta_children.concat()));
        out.extend_from_slice(tail);
        out
    }

    #[test]
    fn the_fixtures_pass() {
        check(TEN_BIT).unwrap();
        check(LOSSLESS).unwrap();
        assert_eq!(&TEN_BIT[MDAT_SIZE_AT + 4..MDAT_SIZE_AT + 8], b"mdat");
    }

    /// The fuzzer's finding: the fixture with its `mdat` declaring
    /// 0x8600_0088 bytes, which `avif-parse` reserved in full.
    #[test]
    fn an_mdat_past_the_end_of_the_file_is_refused() {
        let mut bad = TEN_BIT.to_vec();
        bad[MDAT_SIZE_AT] = 0x86;
        let err = check(&bad).unwrap_err().to_string();
        assert!(err.contains("`mdat` box of 2248147080 bytes"), "{err}");
        // Cut short: the same box no longer fits.
        assert!(check(&TEN_BIT[..TEN_BIT.len() - 1]).is_err());
        // A 64-bit size past the end, and a size smaller than a header.
        let mut wide = TEN_BIT[..MDAT_SIZE_AT].to_vec();
        wide.extend_from_slice(&[0, 0, 0, 1]);
        wide.extend_from_slice(b"mdat");
        wide.extend_from_slice(&u64::MAX.to_be_bytes());
        assert!(check(&wide).is_err());
        let mut small = TEN_BIT.to_vec();
        small[MDAT_SIZE_AT..MDAT_SIZE_AT + 4].copy_from_slice(&[0, 0, 0, 4]);
        assert!(check(&small).is_err());
    }

    #[test]
    fn a_box_past_the_end_of_its_container_is_refused() {
        // An `auxC` inside `ipco` that declares more than `ipco` holds.
        let mut aux = full_box(b"auxC", 0, b"urn:x");
        aux[..4].copy_from_slice(&0x7fff_0000u32.to_be_bytes());
        let ipco = sized(b"ipco", &aux);
        let iprp = sized(b"iprp", &ipco);
        let err = check(&file(&[iprp], &[])).unwrap_err().to_string();
        assert!(err.contains("`auxC`"), "{err}");
        // An `iloc` that declares more than `meta` holds.
        let mut iloc = full_box(b"iloc", 0, &[0x44, 0, 0, 0]);
        iloc[..4].copy_from_slice(&0x7fff_0000u32.to_be_bytes());
        let err = check(&file(&[iloc], &[])).unwrap_err().to_string();
        assert!(err.contains("`iloc`"), "{err}");
    }

    #[test]
    fn counts_past_their_bytes_are_refused() {
        let iinf = full_box(b"iinf", 1, &u32::MAX.to_be_bytes());
        let err = check(&file(&[iinf], &[])).unwrap_err().to_string();
        assert!(err.contains("`iinf` box counts 4294967295"), "{err}");
        let mut body = vec![0x44, 0];
        body.extend_from_slice(&u32::MAX.to_be_bytes());
        let iloc = full_box(b"iloc", 2, &body);
        let err = check(&file(&[iloc], &[])).unwrap_err().to_string();
        assert!(err.contains("`iloc` box counts 4294967295"), "{err}");
    }

    /// Version 0, 4-byte offsets and lengths, no base offset: one item
    /// with `extents` extents of `length` bytes each from offset 0.
    fn iloc_v0(extents: u16, length: u32) -> Vec<u8> {
        let mut body = vec![0x44, 0x00, 0, 1, 0, 1, 0, 0];
        body.extend_from_slice(&extents.to_be_bytes());
        for _ in 0..extents {
            body.extend_from_slice(&0u32.to_be_bytes());
            body.extend_from_slice(&length.to_be_bytes());
        }
        full_box(b"iloc", 0, &body)
    }

    #[test]
    fn extents_that_name_more_than_the_file_are_refused() {
        let tail = vec![0u8; 256];
        check(&file(&[iloc_v0(1, 200)], &tail)).unwrap();
        // The same 200 bytes named again and again.
        let err = check(&file(&[iloc_v0(64, 200)], &tail))
            .unwrap_err()
            .to_string();
        assert!(err.contains("name more bytes"), "{err}");
        // Extents of no width: every one is the whole file.
        let mut body = vec![0x00, 0x00, 0, 1, 0, 1, 0, 0];
        body.extend_from_slice(&u16::MAX.to_be_bytes());
        let err = check(&file(&[full_box(b"iloc", 0, &body)], &tail))
            .unwrap_err()
            .to_string();
        assert!(err.contains("no offset or length"), "{err}");
    }
}
