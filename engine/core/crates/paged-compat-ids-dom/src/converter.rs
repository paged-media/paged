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

//! InDesign documents in paged (PM-0022 §3, engine ADR 1332): paged reads
//! IDML, never INDD. This is the adapter's half of it:
//!
//! * [`script`] — `paged ids converter`'s script, which customers run in
//!   their own InDesign to convert a folder of `.indd`/`.indt` documents to
//!   IDML once (`<name>.indd.idml`), with `conversion-report.json`.
//! * [`redirect`] — `app.open` of an `.indd`/`.indt` path: the sibling IDML
//!   the converter wrote (`<name>.indd.idml`, then `<stem>.idml`), opened
//!   under the requested name, or the error that names the converter.
//!   Saving such a document in place writes paged's own bytes under the
//!   `.indd` name, which paged opens again.
//!
//! The generic half is paged's: opening a document under a name that is
//! not its source's (`OpenOptions::save_to`) and saving in paged's format
//! under any name.

use paged_host_api::{SandboxFs, VPath};
use serde::Serialize;

use crate::IdsError;

/// The converter's source text, its configuration left out.
pub const SOURCE: &str = include_str!("converter.jsx");

/// How the converter runs when no script argument says otherwise.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct ConverterOptions {
    /// The folder to convert; `None` asks.
    pub source: Option<String>,
    /// The folder to write into; `None` is the source.
    pub target: Option<String>,
    /// The source's subfolders too.
    pub recursive: bool,
    /// A PDF preset's name: a reference PDF beside each IDML.
    pub pdf: Option<String>,
    /// Convert a document whose IDML is there again.
    pub overwrite: bool,
}

/// The converter, with `options` as its defaults.
pub fn script(options: &ConverterOptions) -> String {
    #[derive(Serialize)]
    struct Config<'a> {
        #[serde(flatten)]
        options: &'a ConverterOptions,
        version: String,
    }
    let config = serde_json::to_string(&Config {
        options,
        version: format!("paged {}", env!("CARGO_PKG_VERSION")),
    })
    .expect("the configuration is plain data");
    SOURCE.replacen("/*PAGED_CONVERTER_CONFIG*/ null", &config, 1)
}

/// The InDesign document extensions paged redirects.
pub const INDESIGN_EXTENSIONS: &[&str] = &["indd", "indt"];

/// Whether `path` names an InDesign document.
pub fn is_indesign_document(path: &VPath) -> bool {
    path.extension().is_some_and(|e| {
        INDESIGN_EXTENSIONS
            .iter()
            .any(|x| x.eq_ignore_ascii_case(e))
    })
}

/// What opening an InDesign document's path reads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Redirect {
    /// The path holds a document paged wrote (saved under the `.indd`
    /// name): open it as it is.
    Own,
    /// The converter's IDML beside it: open that under the `.indd` name.
    Sibling(VPath),
}

/// Whether `bytes` start as a paged or IDML package does (a zip): what a
/// save under an `.indd` name writes, and an InDesign document never is.
fn is_package(bytes: &[u8]) -> bool {
    bytes.starts_with(b"PK\x03\x04")
}

/// Where `app.open(path)` of an InDesign document reads from: the path
/// itself when paged wrote it, else `<name>.indd.idml`, else
/// `<stem>.idml` beside it; or the error that names the converter.
pub fn redirect(fs: &mut dyn SandboxFs, path: &VPath) -> Result<Redirect, IdsError> {
    if fs.stat(path).is_ok() {
        if let Ok(bytes) = fs.read(path) {
            if is_package(&bytes) {
                return Ok(Redirect::Own);
            }
        }
    }
    let parent = path.parent().unwrap_or_else(VPath::root);
    let name = path.file_name().unwrap_or_default();
    let stem = path.stem().unwrap_or_default();
    for candidate in [format!("{name}.idml"), format!("{stem}.idml")] {
        let Ok(sibling) = parent.join(&candidate) else {
            continue;
        };
        if fs.stat(&sibling).is_ok() {
            return Ok(Redirect::Sibling(sibling));
        }
    }
    Err(IdsError::of(
        "io",
        "Application",
        "open",
        &format!(
            "Cannot open {path}: paged reads IDML, not InDesign documents. Convert it once with \
             the script `paged ids converter` prints, run in InDesign: it writes {name}.idml \
             beside it, which opens in its place."
        ),
        None,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use paged_host_api::MemFs;

    #[test]
    fn the_script_carries_its_configuration() {
        let text = script(&ConverterOptions {
            source: Some("/jobs/templates".into()),
            recursive: true,
            ..ConverterOptions::default()
        });
        assert!(text.contains(r#"var CONFIG = {"source":"/jobs/templates","target":null,"recursive":true,"pdf":null,"overwrite":false,"version":"paged "#));
        assert!(!text.contains("PAGED_CONVERTER_CONFIG"));
        assert!(text.contains("conversion-report.json"));
    }

    fn p(s: &str) -> VPath {
        VPath::parse(s).unwrap()
    }

    #[test]
    fn an_indesign_path_opens_its_sibling_idml_or_names_the_converter() {
        let mut fs = MemFs::default();
        fs.write(&p("/jobs/a.indd.idml"), b"PK\x03\x04idml")
            .unwrap();
        fs.write(&p("/jobs/b.idml"), b"PK\x03\x04idml").unwrap();
        fs.write(&p("/jobs/b.indd"), b"\x06\x06\xed\xf5 binary")
            .unwrap();
        fs.write(&p("/jobs/c.indd"), b"PK\x03\x04paged").unwrap();
        assert!(is_indesign_document(&p("/jobs/x.INDT")));
        assert!(!is_indesign_document(&p("/jobs/x.idml")));
        assert_eq!(
            redirect(&mut fs, &p("/jobs/a.indd")).unwrap(),
            Redirect::Sibling(p("/jobs/a.indd.idml"))
        );
        assert_eq!(
            redirect(&mut fs, &p("/jobs/b.indd")).unwrap(),
            Redirect::Sibling(p("/jobs/b.idml"))
        );
        assert_eq!(
            redirect(&mut fs, &p("/jobs/c.indd")).unwrap(),
            Redirect::Own
        );
        let err = redirect(&mut fs, &p("/jobs/d.indt")).unwrap_err();
        assert!(err.message.contains("paged ids converter"), "{err:?}");
    }
}
