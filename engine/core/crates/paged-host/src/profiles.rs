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

//! paged's own export profiles (engine ADR 1323), defined once in
//! `paged-host-api` (`paged_host_api::profiles`, engine ADR 1327), where
//! every host and the wasm-clean scripting reach them; the command line's
//! resolution of `--profile`, and the operator's profiles beside paged's
//! (engine ADR 1328), are here.

use paged_host_api::options::PdfExportOptions;
pub use paged_host_api::profiles::{
    document_profile, export_profiles, pdf_profile, DOCUMENT_PROFILES, PDF_PROFILES,
};
use paged_host_api::NewDocument;

use crate::error::{Error, Result};

/// `options` with the profile it names applied under it (a field given away
/// from its default wins over the profile's); options that name no profile
/// are returned as they are.
pub fn resolve_pdf(options: &PdfExportOptions) -> Result<PdfExportOptions> {
    let Some(name) = &options.profile else {
        return Ok(options.clone());
    };
    let profile = pdf_profile(name).ok_or_else(|| {
        let names = paged_host_api::profiles::pdf_profile_names();
        Error::invalid(format!(
            "--profile {name:?} is not a PDF profile: {}",
            names.join(", ")
        ))
    })?;
    Ok(options.over(&profile))
}

/// A profile of the operator's: paged's PDF options under a name of their
/// own, read from a configuration home's `profiles/<name>.json` (engine ADR
/// 1328), or a new document's settings from `profiles/documents/<name>.json`
/// (engine ADR 1357). Its options may name one of paged's profiles as their
/// base (`"profile": "print"`).
#[derive(Debug, Clone, PartialEq)]
pub struct NamedProfile {
    pub name: String,
    pub options: ProfileOptions,
}

/// What a [`NamedProfile`] sets.
#[derive(Debug, Clone, PartialEq)]
pub enum ProfileOptions {
    Pdf(Box<PdfExportOptions>),
    Document(NewDocument),
}

impl NamedProfile {
    /// The PDF options of a PDF profile.
    pub fn pdf(&self) -> Option<&PdfExportOptions> {
        match &self.options {
            ProfileOptions::Pdf(pdf) => Some(pdf.as_ref()),
            ProfileOptions::Document(_) => None,
        }
    }

    /// The settings of a document profile.
    pub fn document(&self) -> Option<&NewDocument> {
        match &self.options {
            ProfileOptions::Document(doc) => Some(doc),
            ProfileOptions::Pdf(_) => None,
        }
    }
}

/// The profiles in `dir`: each `<name>.json` holds paged's PDF options (as
/// a script's option object spells them), each `documents/<name>.json` a
/// new document's settings. A file that does not parse, or that takes one
/// of paged's own names, is an error.
pub fn load_profiles(dir: &std::path::Path) -> Result<Vec<NamedProfile>> {
    let mut out = Vec::new();
    for (file, name) in json_files(dir)? {
        if pdf_profile(&name).is_some() {
            return Err(Error::invalid(format!(
                "{}: `{name}` is one of paged's own profiles; name the file otherwise",
                file.display()
            )));
        }
        let pdf: PdfExportOptions = read_json(&file)?;
        resolve_pdf(&pdf)?;
        out.push(NamedProfile {
            name,
            options: ProfileOptions::Pdf(Box::new(pdf)),
        });
    }
    let documents = dir.join("documents");
    if documents.is_dir() {
        for (file, name) in json_files(&documents)? {
            if document_profile(&name).is_some() {
                return Err(Error::invalid(format!(
                    "{}: `{name}` is one of paged's own document profiles; name the file \
                     otherwise",
                    file.display()
                )));
            }
            let doc: NewDocument = read_json(&file)?;
            let resolved = resolve_document_with(&doc, &out)?;
            resolved
                .page_size()
                .map_err(|e| Error::invalid(format!("{}: {e}", file.display())))?;
            out.push(NamedProfile {
                name,
                options: ProfileOptions::Document(doc),
            });
        }
    }
    Ok(out)
}

/// The settings of the PDF profile file at `path`, the profile it starts
/// from (`"profile": "print"`) applied under them: what `--profile
/// <file>.json` names, and what the editor's Export dialog saves (engine ADR
/// 1531).
pub fn read_pdf_profile(path: &std::path::Path) -> Result<PdfExportOptions> {
    let file: PdfExportOptions = read_json(path)?;
    resolve_pdf(&file).map_err(|e| Error::invalid(format!("{}: {e}", path.display())))
}

fn read_json<T: serde::de::DeserializeOwned>(file: &std::path::Path) -> Result<T> {
    let text = std::fs::read_to_string(file)
        .map_err(|e| Error::invalid(format!("{}: {e}", file.display())))?;
    serde_json::from_str(&text).map_err(|e| Error::invalid(format!("{}: {e}", file.display())))
}

/// The `.json` files directly in `dir`, sorted, with their stems.
fn json_files(dir: &std::path::Path) -> Result<Vec<(std::path::PathBuf, String)>> {
    let mut files: Vec<std::path::PathBuf> = std::fs::read_dir(dir)
        .map_err(|e| Error::invalid(format!("{}: {e}", dir.display())))?
        .filter_map(std::result::Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("json"))
        })
        .collect();
    files.sort();
    Ok(files
        .into_iter()
        .map(|file| {
            let name = file
                .file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_default();
            (file, name)
        })
        .collect())
}

/// Engine ADR 1357 — `spec` with the document profile it names applied
/// under it (the operator's in `extra`, else paged's); a spec that names no
/// profile is returned as it is.
pub fn resolve_document_with(spec: &NewDocument, extra: &[NamedProfile]) -> Result<NewDocument> {
    let Some(name) = &spec.profile else {
        return Ok(spec.clone());
    };
    if let Some(found) = extra
        .iter()
        .find(|p| &p.name == name)
        .and_then(NamedProfile::document)
    {
        let base = resolve_document_with(found, &[])?;
        return Ok(spec.over(&base));
    }
    let base = document_profile(name).ok_or_else(|| {
        let mut names: Vec<String> = export_profiles(paged_host_api::ProfileKind::NewDocument)
            .into_iter()
            .map(|p| p.name)
            .collect();
        names.extend(
            extra
                .iter()
                .filter(|p| p.document().is_some())
                .map(|p| p.name.clone()),
        );
        Error::invalid(format!(
            "profile {name:?} is not a document profile: {}",
            names.join(", ")
        ))
    })?;
    Ok(spec.over(&base))
}

/// [`resolve_pdf`] with the operator's profiles `extra` beside paged's.
pub fn resolve_pdf_with(
    options: &PdfExportOptions,
    extra: &[NamedProfile],
) -> Result<PdfExportOptions> {
    if let Some(found) = options.profile.as_ref().and_then(|name| {
        extra
            .iter()
            .find(|p| &p.name == name)
            .and_then(NamedProfile::pdf)
    }) {
        let base = resolve_pdf(found)?;
        return Ok(options.over(&base));
    }
    resolve_pdf(options)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Engine ADR 1531: a profile file sets what it says over the profile it
    /// starts from; one that is no profile names itself.
    #[test]
    fn a_profile_file_is_read_with_its_base() {
        let dir = tempfile::tempdir().unwrap();
        let write = |name: &str, text: &str| {
            let path = dir.path().join(name);
            std::fs::write(&path, text).unwrap();
            path
        };
        let read = read_pdf_profile(&write(
            "house.json",
            r#"{ "profile": "print", "cropMarks": true, "outputIntent": "House" }"#,
        ))
        .unwrap();
        assert_eq!(read.standard, "pdfx4");
        assert!(read.crop_marks && !read.color_bars);
        assert_eq!(read.output_intent.as_deref(), Some("House"));
        assert_eq!(read.profile, None);

        for (name, text) in [
            ("odd.json", r#"{ "downsample": 300 }"#),
            ("base.json", r#"{ "profile": "nonesuch" }"#),
        ] {
            let error = read_pdf_profile(&write(name, text))
                .unwrap_err()
                .to_string();
            assert!(error.contains(name), "{error}");
        }
    }

    #[test]
    fn an_operators_profiles_are_read_and_resolve_over_paged_s() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("house.json"),
            r#"{"profile":"print","bookmarks":true}"#,
        )
        .unwrap();
        let extra = load_profiles(dir.path()).unwrap();
        assert_eq!(extra.len(), 1);
        let given = PdfExportOptions {
            profile: Some("house".into()),
            tagged: true,
            ..PdfExportOptions::default()
        };
        let resolved = resolve_pdf_with(&given, &extra).unwrap();
        assert_eq!(resolved.standard, "pdfx4", "the base profile's");
        assert!(resolved.bookmarks, "the operator's");
        assert!(resolved.tagged, "what was given");
        // Engine ADR 1357 — a document profile beside them.
        std::fs::create_dir(dir.path().join("documents")).unwrap();
        std::fs::write(
            dir.path().join("documents/house-book.json"),
            r#"{"profile":"print-a4","pages":8,"bleed":[9,9,9,9]}"#,
        )
        .unwrap();
        let extra = load_profiles(dir.path()).unwrap();
        assert_eq!(extra.len(), 2);
        let spec = resolve_document_with(
            &NewDocument {
                profile: Some("house-book".into()),
                columns: Some(2),
                ..NewDocument::default()
            },
            &extra,
        )
        .unwrap();
        assert_eq!(spec.pages, 8, "the operator's");
        assert!(spec.facing, "paged's base profile's");
        assert_eq!(spec.columns, Some(2), "what was given");
        assert_eq!(spec.bleed, Some([9.0; 4]));
        assert!(resolve_document_with(
            &NewDocument {
                profile: Some("house".into()),
                ..NewDocument::default()
            },
            &extra
        )
        .is_err());
        std::fs::write(dir.path().join("documents/a4.json"), "{}").unwrap();
        assert!(load_profiles(dir.path()).is_err(), "a page size is paged's");
        std::fs::remove_file(dir.path().join("documents/a4.json")).unwrap();
        std::fs::write(dir.path().join("print.json"), "{}").unwrap();
        assert!(
            load_profiles(dir.path()).is_err(),
            "paged's own names stay paged's"
        );
    }

    #[test]
    fn a_profile_resolves_under_what_was_given() {
        let given = PdfExportOptions {
            profile: Some("print-marks".into()),
            page_from: Some(1),
            page_to: Some(1),
            ..Default::default()
        };
        let resolved = resolve_pdf(&given).unwrap();
        assert_eq!(resolved.standard, "pdfx4");
        assert!(resolved.marks);
        assert_eq!((resolved.page_from, resolved.page_to), (Some(1), Some(1)));
        assert_eq!(resolved.profile, None);
        let unknown = resolve_pdf(&PdfExportOptions {
            profile: Some("PDF/X-4:2008".into()),
            ..Default::default()
        })
        .unwrap_err();
        assert!(unknown.to_string().contains(
            "standard, print, print-marks, print-coated, print-x1a, print-x3, press, proof, small, screen"
        ));
    }
}
