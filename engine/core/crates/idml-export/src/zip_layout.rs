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

//! The ZIP layout a saved package is written in.
//!
//! Save-back is a byte splice: entries the model did not touch are copied
//! with their compressed bytes, and an unmutated package must come back
//! byte-identical. The container records around those bytes are written by
//! the `zip` crate, and their layout is part of that contract.
//!
//! The layout is the one zip 2.4 wrote. zip 9's raw copy carries more of the
//! source entry over than zip 2's did: the host system, the external
//! attributes, the extra fields and the comment. An InDesign package, made
//! on "MS-DOS" with no attributes, would then save with different
//! version-made-by and attribute bytes in every central record. So every
//! raw copy goes through [`copy_entry`], and every writer that uses it is
//! closed with [`finish`]:
//!
//! * [`copy_entry`] copies through `raw_copy_file_touch` with the timestamp
//!   and Unix mode zip 2 derived from the source.
//! * [`finish`] drops the extra fields a copy brought along (zip 9.1.1 and
//!   later keep them; zip 2 wrote none but its own ZIP64 one) and restores
//!   the central-directory fields zip 2 wrote for
//!   every entry and zip 9 can take from a source instead: host system
//!   Unix, attributes holding only the Unix mode of a regular file (no
//!   MS-DOS attribute byte, no directory or link type), no entry comment, the UTF-8 flag set by the name alone, and
//!   the version zip 2 needed for an MS-DOS directory entry. Entries
//!   written with `start_file` already have these values; the pass leaves
//!   them as they are.

use std::io::{Cursor, Read, Seek, Write};

use zip::read::ZipFile;
use zip::result::{ZipError, ZipResult};
use zip::write::ZipWriter;
use zip::{DateTime, System};

const LOCAL_SIG: u32 = 0x0403_4b50;
const CENTRAL_SIG: u32 = 0x0201_4b50;
const EOCD_SIG: u32 = 0x0605_4b50;
const ZIP64_EOCD_SIG: u32 = 0x0606_4b50;
const ZIP64_LOCATOR_SIG: u32 = 0x0706_4b50;
const ZIP64_EXTRA_ID: u16 = 0x0001;
const CENTRAL_LEN: usize = 46;
const EOCD_LEN: usize = 22;
const ZIP64_LOCATOR_LEN: usize = 20;
const UTF8_FLAG: u16 = 1 << 11;
const HOST_UNIX: u8 = 3;
const REGULAR_FILE: u32 = 0o100_000;
const PERMISSIONS: u32 = 0o7777;
const LOCAL_LEN: usize = 30;
const DOS_DIRECTORY: u32 = 0x10;
const DOS_READ_ONLY: u32 = 0x01;
const METHOD_STORED: u16 = 0;
const VERSION_STORED: u16 = 10;
const VERSION_DIRECTORY: u16 = 20;

/// How a written part is deflated. A part that is mostly embedded pictures
/// (their files in base64) holds little to find a repetition in: the fastest
/// level comes within some 2 % of the default's size, in half the time.
pub(crate) fn deflated(body: &[u8]) -> zip::write::SimpleFileOptions {
    /// Text between two tags this long is a picture's, not a story's.
    const PICTURE: usize = 64 * 1024;
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    let pictures: usize = body
        .split(|b| *b == b'<')
        .map(<[u8]>::len)
        .filter(|n| *n >= PICTURE)
        .sum();
    if pictures > body.len() / 2 {
        options.compression_level(Some(1))
    } else {
        options
    }
}

/// Copy `entry` (from `by_index_raw`) into `zip` without recompressing it,
/// with the timestamp and Unix mode zip 2 gave a raw copy.
pub fn copy_entry<W: Write + Seek, R: Read>(
    zip: &mut ZipWriter<W>,
    entry: ZipFile<'_, R>,
) -> ZipResult<()> {
    let modified = entry
        .last_modified()
        .filter(DateTime::is_valid)
        .unwrap_or_default();
    let mode = zip2_unix_mode(entry.system(), entry.external_attributes());
    zip.raw_copy_file_touch(entry, modified, Some(mode))
}

/// Finish `zip` and return its bytes in zip 2's layout (see the module docs).
pub fn finish(zip: ZipWriter<Cursor<Vec<u8>>>) -> ZipResult<Vec<u8>> {
    let mut bytes = drop_copied_extra_fields(zip.finish()?.into_inner())?;
    restore_central_directory(&mut bytes)?;
    Ok(bytes)
}

/// The permission bits zip 2 gave a raw copy: its reading of the source's
/// mode (Unix: the high half of the attributes; MS-DOS: 0o775 for a
/// directory, else 0o664, write bits off when read-only; any other host,
/// or no attributes: none), defaulting to 0o644.
fn zip2_unix_mode(system: System, attributes: u32) -> u32 {
    let mode = match system {
        _ if attributes == 0 => 0o644,
        System::Unix => attributes >> 16,
        System::Dos => {
            let mode = if attributes & DOS_DIRECTORY != 0 {
                0o775
            } else {
                0o664
            };
            if attributes & DOS_READ_ONLY != 0 {
                mode & 0o555
            } else {
                mode
            }
        }
        _ => 0o644,
    };
    mode & 0o777
}

fn invalid(what: &'static str) -> ZipError {
    ZipError::InvalidArchive(what.into())
}

fn u16_at(b: &[u8], at: usize) -> ZipResult<u16> {
    b.get(at..at + 2)
        .map(|s| u16::from_le_bytes([s[0], s[1]]))
        .ok_or_else(|| invalid("truncated record"))
}

fn u32_at(b: &[u8], at: usize) -> ZipResult<u32> {
    b.get(at..at + 4)
        .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
        .ok_or_else(|| invalid("truncated record"))
}

fn u64_at(b: &[u8], at: usize) -> ZipResult<u64> {
    b.get(at..at + 8)
        .map(|s| u64::from_le_bytes(s.try_into().expect("8 bytes")))
        .ok_or_else(|| invalid("truncated record"))
}

fn usize_of(v: u64) -> ZipResult<usize> {
    usize::try_from(v).map_err(|_| invalid("offset out of range"))
}

/// Where the central directory sits and how many records it holds, read
/// from the end records of an archive `ZipWriter` just wrote (no archive
/// comment, so the end record is the last 22 bytes).
struct Directory {
    start: usize,
    size: usize,
    entries: u64,
    /// Offset of the ZIP64 end record, when the archive has one.
    zip64_end: Option<usize>,
}

fn directory(bytes: &[u8]) -> ZipResult<Directory> {
    let eocd = bytes
        .len()
        .checked_sub(EOCD_LEN)
        .ok_or_else(|| invalid("no end record"))?;
    if u32_at(bytes, eocd)? != EOCD_SIG || u16_at(bytes, eocd + 20)? != 0 {
        return Err(invalid("end record is not where ZipWriter puts it"));
    }
    let zip64_end = match eocd.checked_sub(ZIP64_LOCATOR_LEN) {
        Some(locator) if u32_at(bytes, locator)? == ZIP64_LOCATOR_SIG => {
            let end = usize_of(u64_at(bytes, locator + 8)?)?;
            if u32_at(bytes, end)? != ZIP64_EOCD_SIG {
                return Err(invalid("ZIP64 locator points at no end record"));
            }
            Some(end)
        }
        _ => None,
    };
    Ok(match zip64_end {
        Some(end) => Directory {
            start: usize_of(u64_at(bytes, end + 48)?)?,
            size: usize_of(u64_at(bytes, end + 40)?)?,
            entries: u64_at(bytes, end + 32)?,
            zip64_end,
        },
        None => Directory {
            start: u32_at(bytes, eocd + 16)? as usize,
            size: u32_at(bytes, eocd + 12)? as usize,
            entries: u64::from(u16_at(bytes, eocd + 10)?),
            zip64_end,
        },
    })
}

/// The local header offset of a central record: the 32-bit field, or the
/// ZIP64 extra field's value when that field holds the sentinel.
fn local_offset(record: &[u8], name_len: usize, extra_len: usize) -> ZipResult<usize> {
    let offset = u32_at(record, 42)?;
    if offset != u32::MAX {
        return Ok(offset as usize);
    }
    let extra = record
        .get(CENTRAL_LEN + name_len..CENTRAL_LEN + name_len + extra_len)
        .ok_or_else(|| invalid("truncated extra field"))?;
    let mut at = 0;
    while at + 4 <= extra.len() {
        let id = u16_at(extra, at)?;
        let len = u16_at(extra, at + 2)? as usize;
        if id == ZIP64_EXTRA_ID {
            // Values appear in a fixed order, each only when its 32-bit
            // field holds the sentinel: sizes first, then the offset.
            let mut value = at + 4;
            if u32_at(record, 24)? == u32::MAX {
                value += 8;
            }
            if u32_at(record, 20)? == u32::MAX {
                value += 8;
            }
            return usize_of(u64_at(extra, value)?);
        }
        at += 4 + len;
    }
    Err(invalid("offset sentinel without a ZIP64 extra field"))
}

/// The ZIP64 field of `extra`, the only one zip 2 wrote.
fn zip64_field(extra: &[u8]) -> ZipResult<&[u8]> {
    let mut at = 0;
    while at + 4 <= extra.len() {
        let next = at + 4 + u16_at(extra, at + 2)? as usize;
        if u16_at(extra, at)? == ZIP64_EXTRA_ID {
            return extra
                .get(at..next)
                .ok_or_else(|| invalid("truncated extra field"));
        }
        at = next;
    }
    Ok(&[])
}

/// The archive without the extra fields its copied entries brought along.
/// `ZipWriter` writes the entries one after another, in directory order, so
/// an entry reaches to the next one's header.
fn drop_copied_extra_fields(bytes: Vec<u8>) -> ZipResult<Vec<u8>> {
    let dir = directory(&bytes)?;
    let slice = |from: usize, to: usize| {
        bytes
            .get(from..to)
            .ok_or_else(|| invalid("truncated record"))
    };
    let mut records = Vec::new();
    let mut at = dir.start;
    let mut foreign = false;
    for _ in 0..dir.entries {
        let name_len = u16_at(&bytes, at + 28)? as usize;
        let extra_len = u16_at(&bytes, at + 30)? as usize;
        let comment_len = u16_at(&bytes, at + 32)? as usize;
        let next = at + CENTRAL_LEN + name_len + extra_len + comment_len;
        let record = slice(at, next)?;
        let local = local_offset(record, name_len, extra_len)?;
        let name_end = local + LOCAL_LEN + u16_at(&bytes, local + 26)? as usize;
        let data = name_end + u16_at(&bytes, local + 28)? as usize;
        let extra_at = CENTRAL_LEN + name_len;
        foreign |= zip64_field(slice(name_end, data)?)?.len() != data - name_end
            || zip64_field(&record[extra_at..extra_at + extra_len])?.len() != extra_len;
        records.push((record, name_len, extra_len, local, name_end, data));
        at = next;
    }
    if !foreign {
        return Ok(bytes);
    }

    let mut out = Vec::with_capacity(bytes.len());
    let mut central = Vec::with_capacity(dir.size);
    for (i, &(record, name_len, extra_len, local, name_end, data)) in records.iter().enumerate() {
        let entry_end = records.get(i + 1).map_or(dir.start, |next| next.3);
        let offset = out.len();
        let extra = zip64_field(slice(name_end, data)?)?;
        out.extend_from_slice(slice(local, name_end)?);
        out[offset + 28..offset + 30].copy_from_slice(&(extra.len() as u16).to_le_bytes());
        out.extend_from_slice(extra);
        out.extend_from_slice(slice(data, entry_end)?);

        let extra_at = CENTRAL_LEN + name_len;
        let extra = zip64_field(&record[extra_at..extra_at + extra_len])?;
        let from = central.len();
        central.extend_from_slice(&record[..extra_at]);
        central[from + 30..from + 32].copy_from_slice(&(extra.len() as u16).to_le_bytes());
        central.extend_from_slice(extra);
        if u32_at(record, 42)? == u32::MAX {
            // The offset is the ZIP64 field's last value.
            let end = central.len();
            central[end - 8..].copy_from_slice(&(offset as u64).to_le_bytes());
        } else {
            central[from + 42..from + 46].copy_from_slice(&(offset as u32).to_le_bytes());
        }
        central.extend_from_slice(&record[extra_at + extra_len..]);
    }

    let start = out.len();
    let tail = start + central.len();
    out.extend_from_slice(&central);
    out.extend_from_slice(slice(dir.start + dir.size, bytes.len())?);
    let eocd = out.len() - EOCD_LEN;
    for (field, value) in [(12, central.len()), (16, start)] {
        if u32_at(&out, eocd + field)? != u32::MAX {
            out[eocd + field..eocd + field + 4].copy_from_slice(&(value as u32).to_le_bytes());
        }
    }
    if dir.zip64_end.is_some() {
        out[tail + 40..tail + 48].copy_from_slice(&(central.len() as u64).to_le_bytes());
        out[tail + 48..tail + 56].copy_from_slice(&(start as u64).to_le_bytes());
        let locator = eocd - ZIP64_LOCATOR_LEN;
        out[locator + 8..locator + 16].copy_from_slice(&(tail as u64).to_le_bytes());
    }
    Ok(out)
}

fn restore_central_directory(bytes: &mut Vec<u8>) -> ZipResult<()> {
    let dir = directory(bytes)?;
    let end = dir.start + dir.size;
    let mut central = Vec::with_capacity(dir.size);
    let mut at = dir.start;
    for _ in 0..dir.entries {
        if at + CENTRAL_LEN > end || u32_at(bytes, at)? != CENTRAL_SIG {
            return Err(invalid("central record expected"));
        }
        let name_len = u16_at(bytes, at + 28)? as usize;
        let extra_len = u16_at(bytes, at + 30)? as usize;
        let comment_len = u16_at(bytes, at + 32)? as usize;
        let kept = CENTRAL_LEN + name_len + extra_len;
        let next = at + kept + comment_len;
        if next > end {
            return Err(invalid("central record runs past the directory"));
        }
        let mut record = bytes[at..at + kept].to_vec();
        let name = &record[CENTRAL_LEN..CENTRAL_LEN + name_len];

        let mode = u32_at(&record, 38)? >> 16;
        let mut version_needed = u16_at(&record, 6)?;
        // zip 9 counts a directory toward the version needed; zip 2 gave the
        // copy a file mode, so a stored entry needed 1.0.
        if name.ends_with(b"/")
            && u16_at(&record, 10)? == METHOD_STORED
            && version_needed == VERSION_DIRECTORY
        {
            version_needed = VERSION_STORED;
        }
        let utf8 = std::str::from_utf8(name).is_ok() && !name.is_ascii();
        let flags = (u16_at(&record, 8)? & !UTF8_FLAG) | if utf8 { UTF8_FLAG } else { 0 };

        record[4] = version_needed as u8;
        record[5] = HOST_UNIX;
        record[6..8].copy_from_slice(&version_needed.to_le_bytes());
        record[8..10].copy_from_slice(&flags.to_le_bytes());
        record[32..34].copy_from_slice(&0u16.to_le_bytes());
        let mode = REGULAR_FILE | (mode & PERMISSIONS);
        record[38..42].copy_from_slice(&(mode << 16).to_le_bytes());

        // The local header repeats the version needed and the flags.
        let local = local_offset(&record, name_len, extra_len)?;
        if u32_at(bytes, local)? != LOCAL_SIG {
            return Err(invalid("central record points at no local header"));
        }
        bytes[local + 4..local + 6].copy_from_slice(&version_needed.to_le_bytes());
        bytes[local + 6..local + 8].copy_from_slice(&flags.to_le_bytes());

        central.extend_from_slice(&record);
        at = next;
    }
    if at != end {
        return Err(invalid("central directory size disagrees with its records"));
    }

    let shrink = dir.size - central.len();
    let tail = bytes.split_off(end);
    bytes.truncate(dir.start);
    bytes.extend_from_slice(&central);
    bytes.extend_from_slice(&tail);
    if shrink > 0 {
        // Dropped comments shorten the directory; the end records follow
        // it, so their size fields and the ZIP64 end record's offset move.
        let eocd = bytes.len() - EOCD_LEN;
        let size = u32_at(bytes, eocd + 12)?;
        if size != u32::MAX {
            let size = size - shrink as u32;
            bytes[eocd + 12..eocd + 16].copy_from_slice(&size.to_le_bytes());
        }
        if let Some(old_end) = dir.zip64_end {
            let zip64_end = old_end - shrink;
            let size = (dir.size - shrink) as u64;
            bytes[zip64_end + 40..zip64_end + 48].copy_from_slice(&size.to_le_bytes());
            let locator = eocd - ZIP64_LOCATOR_LEN;
            bytes[locator + 8..locator + 16].copy_from_slice(&(zip64_end as u64).to_le_bytes());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::write::SimpleFileOptions;
    use zip::CompressionMethod;

    #[test]
    fn zip2_modes() {
        assert_eq!(zip2_unix_mode(System::Dos, 0), 0o644);
        assert_eq!(zip2_unix_mode(System::Dos, 0x20), 0o664);
        assert_eq!(zip2_unix_mode(System::Dos, 0x21), 0o444);
        assert_eq!(zip2_unix_mode(System::Dos, 0x10), 0o775);
        assert_eq!(zip2_unix_mode(System::Unix, 0o100_640 << 16), 0o640);
        assert_eq!(zip2_unix_mode(System::Unix, 0o104_755 << 16), 0o755);
        assert_eq!(zip2_unix_mode(System::WindowsNTFS, 0o100_600 << 16), 0o644);
    }

    /// A package `start_file` wrote is already in zip 2's layout; the pass
    /// leaves every byte where it is.
    #[test]
    fn start_file_output_is_left_alone() {
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        zip.start_file("mimetype", stored).unwrap();
        zip.write_all(b"application/vnd.adobe.indesign-idml-package")
            .unwrap();
        let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        zip.start_file("designmap.xml", deflated).unwrap();
        zip.write_all(b"<Document/>").unwrap();
        let plain = zip.finish().unwrap().into_inner();
        let mut restored = plain.clone();
        restore_central_directory(&mut restored).unwrap();
        assert_eq!(restored, plain);
    }

    /// The ZIP64 field of an entry survives while a copied entry's own extra
    /// fields go, and the entries behind it are still found.
    #[test]
    fn dropping_extra_fields_keeps_zip64_and_the_offsets() {
        let source = include_bytes!("../tests/fixtures/zip-layout/source.zip");
        let mut src = zip::ZipArchive::new(Cursor::new(&source[..])).unwrap();
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        let mut names = Vec::new();
        for i in 0..src.len() {
            let entry = src.by_index_raw(i).unwrap();
            names.push(entry.name_raw().to_vec());
            copy_entry(&mut zip, entry).unwrap();
        }
        let large = SimpleFileOptions::default().large_file(true);
        zip.start_file("large.xml", large).unwrap();
        zip.write_all(b"<Large/>").unwrap();
        zip.start_file("last.xml", SimpleFileOptions::default())
            .unwrap();
        zip.write_all(b"<Last/>").unwrap();
        names.extend([b"large.xml".to_vec(), b"last.xml".to_vec()]);

        let out = finish(zip).unwrap();
        let mut saved = zip::ZipArchive::new(Cursor::new(&out)).unwrap();
        assert_eq!(saved.len(), names.len());
        for (i, name) in names.iter().enumerate() {
            let mut entry = saved.by_index(i).unwrap();
            assert_eq!(entry.name_raw(), &name[..]);
            let mut content = Vec::new();
            entry.read_to_end(&mut content).unwrap();
            match &name[..] {
                b"large.xml" => assert_eq!(content, b"<Large/>"),
                b"last.xml" => assert_eq!(content, b"<Last/>"),
                _ => {}
            }
        }
        let at = out.windows(9).position(|w| w == b"large.xml").unwrap();
        assert_eq!(u16_at(&out, at + 9).unwrap(), ZIP64_EXTRA_ID);
    }
}
