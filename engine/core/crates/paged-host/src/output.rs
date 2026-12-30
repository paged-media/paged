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
//! What an output's name says it is (engine ADR 1526).
//!
//! A surface names a file, and may name its format beside it. The two must
//! agree: `c.docx` is not written as a PDF, and a package, which is a
//! folder, is not called `x.zip`. The rule is here, behind every surface
//! that writes ([`crate::ExportFormat`], [`crate::render::image_format`],
//! [`crate::package::check_folder`]); its refusals are
//! [`ErrorKind::Output`].

use std::path::Path;

use crate::error::{Error, ErrorKind, Result};
use crate::link::extension;

/// Extensions that name a file format besides the pictures': paged's own,
/// and those of the files that sit beside a publication. An extension not
/// listed (`book.v2`, `Report 1.5`) is part of a name.
const FILE_FORMATS: &[&str] = &[
    "7z", "csv", "doc", "docm", "docx", "dotm", "dotx", "epub", "gz", "heic", "htm", "html",
    "icml", "idml", "idms", "indd", "indt", "json", "key", "md", "numbers", "odp", "ods", "odt",
    "ots", "ott", "paged", "pages", "pot", "potx", "ppsx", "ppt", "pptx", "ps", "rar", "rtf",
    "tar", "tgz", "tsv", "txt", "xls", "xlsm", "xlsx", "xltm", "xltx", "xml", "zip",
];

fn names_a_format(ext: &str) -> bool {
    FILE_FORMATS.contains(&ext) || paged_sniff::picture::picture_with_extension(ext).is_some()
}

fn refused(message: String) -> Error {
    Error::new(ErrorKind::Output, message)
}

/// Refuse `out` as the name of a file in the format `format`, written with
/// the extensions `own` (the usual one first), when its extension names
/// another format.
pub(crate) fn check_file(out: &Path, format: &str, own: &[&str]) -> Result<()> {
    let ext = extension(out);
    if own.contains(&ext.as_str()) || !names_a_format(&ext) {
        return Ok(());
    }
    Err(refused(format!(
        "the format {format} contradicts {}: name it .{}, not .{ext}",
        out.display(),
        own[0]
    )))
}

/// The refusal of a name whose extension is no format written here;
/// `writes` lists the ones that are.
pub(crate) fn not_written(out: &Path, writes: &str) -> Error {
    let ext = extension(out);
    refused(if ext.is_empty() {
        format!("{} names no format: name it {writes}", out.display())
    } else {
        format!(
            "{} cannot be written: name it {writes}, not .{ext}",
            out.display()
        )
    })
}

/// The refusal of a format that is not written here.
pub(crate) fn unknown_format(asked: &str, writes: &str) -> Error {
    refused(format!("unsupported format {asked:?} ({writes})"))
}

/// Refuse `out` as the name of a folder when its extension names a file
/// format. A folder that is there keeps its name.
pub(crate) fn check_folder_name(out: &Path, what: &str) -> Result<()> {
    let ext = extension(out);
    if out.is_dir() || !names_a_format(&ext) {
        return Ok(());
    }
    Err(refused(format!(
        "{} is a file's name: {what} is a folder, name it without .{ext}",
        out.display()
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_is_sorted_and_lower_case() {
        assert!(FILE_FORMATS.windows(2).all(|w| w[0] < w[1]));
        assert!(FILE_FORMATS.iter().all(|f| *f == f.to_lowercase()));
    }

    #[test]
    fn a_package_is_not_called_as_a_file() {
        let folder = |out: &str| check_folder_name(Path::new(out), "a package");
        for out in ["pkg", "/a/Job 1.5", "a.b/pkg.v2"] {
            folder(out).unwrap();
        }
        let e = folder("a/x.ZIP").unwrap_err();
        assert_eq!(e.kind(), ErrorKind::Output);
        assert_eq!(
            e.to_string(),
            "a/x.ZIP is a file's name: a package is a folder, name it without .zip"
        );
        let there = tempfile::tempdir().unwrap();
        let named = there.path().join("x.zip");
        std::fs::create_dir(&named).unwrap();
        check_folder_name(&named, "a package").unwrap();
    }
}
