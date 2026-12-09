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

//! Engine ADR 1370 — UCF containers: the ZIP packages IDML is and scripts
//! pack and unpack (InDesign's `packageUCF` and `unpackageUCF`). A
//! container's `mimetype` entry comes first and is stored; the rest are
//! deflated. Unpacking gives the files, in the container's order, each
//! by its path inside it; a path that would leave the folder it is
//! unpacked into is refused, and so is a container that unpacks to more
//! than [`MAX_UNPACKED`] bytes.

use std::io::{Cursor, Read, Write};

use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

/// The most a container may unpack to, in bytes.
pub const MAX_UNPACKED: u64 = 1 << 30;

/// Whether `path` stays inside the folder it is relative to: no root, no
/// drive, no `..`, no empty step.
fn inside(path: &str) -> bool {
    !path.is_empty()
        && !path.starts_with('/')
        && !path.contains(':')
        && path
            .split('/')
            .all(|step| !step.is_empty() && step != "." && step != "..")
}

/// The files of a container, in its order: each one's path (forward
/// slashes) and bytes. Folders are not listed; their files name them.
pub fn unpack(bytes: &[u8]) -> Result<Vec<(String, Vec<u8>)>, String> {
    let mut archive = ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| format!("not a UCF (ZIP) container: {e}"))?;
    let mut files = Vec::new();
    let mut total = 0u64;
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("the container's entry {i}: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        let name = entry
            .name()
            .map_err(|e| format!("the container's entry {i}: {e}"))?
            .replace('\\', "/");
        if !inside(&name) {
            return Err(format!("the container's entry {name:?} leaves its folder"));
        }
        let mut data = Vec::new();
        (&mut entry)
            .take(MAX_UNPACKED + 1 - total)
            .read_to_end(&mut data)
            .map_err(|e| format!("the container's entry {name:?}: {e}"))?;
        total += data.len() as u64;
        if total > MAX_UNPACKED {
            return Err(format!(
                "the container unpacks to more than {MAX_UNPACKED} bytes"
            ));
        }
        files.push((name, data));
    }
    Ok(files)
}

/// A container of `files` (paths inside it, forward slashes) with the MIME
/// type `mimetype`: its `mimetype` entry first, stored, then the files in
/// the order given, deflated. A file of the list named `mimetype` is left
/// out: the type given names it.
pub fn pack(mimetype: &str, files: &[(String, Vec<u8>)]) -> Result<Vec<u8>, String> {
    let fail = |e: &dyn std::fmt::Display| format!("the container could not be written: {e}");
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    zip.start_file("mimetype", stored).map_err(|e| fail(&e))?;
    zip.write_all(mimetype.as_bytes()).map_err(|e| fail(&e))?;
    for (name, bytes) in files {
        if name == "mimetype" {
            continue;
        }
        if !inside(name) {
            return Err(format!("{name:?} is not a path inside the container"));
        }
        zip.start_file(name.as_str(), deflated)
            .map_err(|e| fail(&e))?;
        zip.write_all(bytes).map_err(|e| fail(&e))?;
    }
    Ok(zip.finish().map_err(|e| fail(&e))?.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_packed_container_unpacks_to_its_files_after_its_type() {
        let files = vec![
            ("a.txt".to_string(), b"alpha".to_vec()),
            ("sub/b.xml".to_string(), b"<b/>".to_vec()),
            ("mimetype".to_string(), b"ignored".to_vec()),
        ];
        let bytes = pack("application/x-test", &files).unwrap();
        // The type is the first entry, stored, at the container's start.
        assert_eq!(&bytes[30..38], b"mimetype");
        assert_eq!(&bytes[38..56], b"application/x-test");
        assert_eq!(
            unpack(&bytes).unwrap(),
            vec![
                ("mimetype".to_string(), b"application/x-test".to_vec()),
                ("a.txt".to_string(), b"alpha".to_vec()),
                ("sub/b.xml".to_string(), b"<b/>".to_vec()),
            ]
        );
    }

    #[test]
    fn a_path_leaving_the_folder_is_refused() {
        for bad in ["../x", "/abs", "a/../../b", "c:/x", "a//b"] {
            assert!(!inside(bad), "{bad}");
            assert!(pack("t", &[(bad.to_string(), Vec::new())]).is_err());
        }
        assert!(unpack(b"not a zip").is_err());
    }
}
