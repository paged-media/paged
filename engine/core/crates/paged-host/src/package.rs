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

//! A package: one folder holding the document, every file its images link
//! to, and the fonts it sets in, with a report of what could not be
//! collected.
//!
//! The engine decides the package (`RequestPackagePlan`,
//! `paged_canvas::package_plan`, engine ADR 1392): its files by path, the
//! report and its text, the names and the font licence rule, as it does
//! for the editor. The engine does no I/O (ADR 109), so the host hands it
//! what only a disk has — the files of the faces the document's text is
//! set in, wherever the open found them (engine ADR 1527; an IDML names its
//! fonts but carries none of them), the files its links resolve to, the
//! PDF — and writes the plan into the folder.
//!
//! The folder follows the layout print shops expect: `<name>.idml`,
//! `Links/`, `Document fonts/`, `Instructions.txt` and `<name>
//! Report.txt`, beside `<name>.paged`, the whole document with the module
//! content an IDML cannot carry. It is written by default because a
//! package is the document's archive; [`PackageOptions::no_paged`] leaves
//! it out for a printer who wants the IDML alone.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use paged_canvas::channel::{CollectionName, MainToWorkerKind, WorkerToMainKind};
use paged_canvas::package_plan::{PackageFace, PackageLinkSource, PackagePlan, PackagePlanQuery};
use serde_json::{json, Value};

use crate::error::{Error, ErrorKind, IoContext, Result};
use crate::expect_reply;
use crate::link::LinkResolution;
use crate::links::FontOrigin;
use crate::open::OpenOptions;
use crate::session::DocSession;
pub use paged_canvas::package_plan::{FONTS_DIR, LINKS_DIR};
pub use paged_host_api::options::PackageOptions;

/// A written package: the document's name and the report, as JSON.
pub struct Packaged {
    pub name: String,
    pub report: Value,
    text: String,
}

impl Packaged {
    /// The report as `<name> Report.txt` holds it.
    pub fn text(&self) -> String {
        self.text.clone()
    }
}

/// Refuse a package folder called as a file is (`x.zip`, engine ADR 1526),
/// or one that exists and is not empty: a package goes into a new folder.
pub fn check_folder(out: &Path) -> Result<()> {
    crate::output::check_folder_name(out, "a package")?;
    if out.exists()
        && std::fs::read_dir(out)
            .io_context(|| format!("read {}", out.display()))?
            .next()
            .is_some()
    {
        return Err(Error::invalid(format!(
            "{} is not empty — a package goes into a new folder",
            out.display()
        )));
    }
    Ok(())
}

/// The package of the document `doc` into the folder `out`, new or empty:
/// the folder made, the package [`build`] there, and on a failure what it
/// made taken back, so a retry may use the same folder. What `paged
/// package` and a script's `doc.package(folder)` write (engine ADR 1323).
pub fn into_folder(
    session: &mut DocSession,
    doc: &Path,
    opts: &OpenOptions,
    out: &Path,
    pkg: &PackageOptions,
    profiles: &[crate::profiles::NamedProfile],
) -> Result<Packaged> {
    check_folder(out)?;
    let existed = out.exists();
    std::fs::create_dir_all(out.join(LINKS_DIR))
        .io_context(|| format!("create {}", out.display()))?;
    let result = out
        .canonicalize()
        .io_context(|| format!("resolve {}", out.display()))
        .and_then(|resolved| build(session, doc, opts, &resolved, pkg, profiles));
    if result.is_err() {
        // The folder was new or empty, so all it holds is this run's.
        if existed {
            if let Ok(entries) = std::fs::read_dir(out) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    let _ = if path.is_dir() {
                        std::fs::remove_dir_all(&path)
                    } else {
                        std::fs::remove_file(&path)
                    };
                }
            }
        } else {
            let _ = std::fs::remove_dir_all(out);
        }
    }
    result
}

/// The package of the document `doc`, open in `session` with `opts`,
/// into the folder `out` (made, empty, resolved). A `pdf` profile names one
/// of paged's or of `profiles` (the operator's).
pub fn build(
    session: &mut DocSession,
    doc: &Path,
    opts: &OpenOptions,
    out: &Path,
    pkg: &PackageOptions,
    profiles: &[crate::profiles::NamedProfile],
) -> Result<Packaged> {
    let name = doc
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("document")
        .to_string();
    // The IDML's links point at the package's own folder — the spelling a
    // layout application resolves when the package is opened.
    let links_dir = out.join(LINKS_DIR);
    // The PDF, with the export options the package names.
    let pdf = match &pkg.pdf {
        Some(pdf) => {
            let options = crate::profiles::resolve_pdf_with(pdf, profiles)?;
            Some(crate::export::export(
                session,
                crate::ExportFormat::Pdf,
                &options,
            )?)
        }
        None => None,
    };
    let mut query = PackagePlanQuery {
        name: name.clone(),
        link_base: Some(links_dir.to_string_lossy().into_owned()),
        no_idml: pkg.no_idml,
        no_paged: pkg.no_paged,
        no_links: pkg.no_links,
        no_fonts: pkg.no_fonts,
        no_report: pkg.no_report,
        instructions: pkg.instructions.clone(),
        faces: Some(if pkg.no_fonts {
            Vec::new()
        } else {
            used_faces(session, opts)?
        }),
        link_sources: Vec::new(),
        pdf: pdf.map(Into::into),
    };

    // The files the document's links name, looked for where they were when
    // it opened: beside it, then in the options' link folders, through
    // their path maps. A confined host's package copies no file from
    // outside its sandbox (engine ADR 1366): such a link is missing, as
    // when the document drew.
    let located = doc.canonicalize();
    let resolution = LinkResolution::for_document(Some(located.as_deref().unwrap_or(doc)), opts)?;
    let mut sources: BTreeMap<String, PathBuf> = BTreeMap::new();
    let mut resolve = |uri: &str, query: &mut PackagePlanQuery| {
        if query.no_links || query.link_sources.iter().any(|s| s.source_uri == uri) {
            return false;
        }
        let Some(src) = resolution.resolve(uri) else {
            return false;
        };
        let from = src.display().to_string();
        query.link_sources.push(PackageLinkSource {
            source_uri: uri.to_string(),
            from: from.clone(),
        });
        sources.insert(from, src);
        true
    };
    let links = collection(session, CollectionName::Links)?;
    for row in links.as_array().into_iter().flatten() {
        if let Some(uri) = row["uri"].as_str() {
            resolve(uri, &mut query);
        }
    }
    let mut plan = package_plan(session, query.clone())?;
    // A link the export writes that the links collection does not list:
    // asked again with its file, once.
    let mut more = false;
    for row in plan.report["links"].as_array().into_iter().flatten() {
        if row["status"] == "missing" {
            more |= resolve(row["sourceUri"].as_str().unwrap_or(""), &mut query);
        }
    }
    if more {
        plan = package_plan(session, query)?;
    }

    for file in &plan.files {
        let target = file
            .path
            .split('/')
            .fold(out.to_path_buf(), |p, s| p.join(s));
        if let Some(dir) = target.parent() {
            std::fs::create_dir_all(dir).io_context(|| format!("create {}", dir.display()))?;
        }
        match file.copy_from.as_ref().and_then(|from| sources.get(from)) {
            Some(src) => {
                std::fs::copy(src, &target)
                    .io_context(|| format!("copy {} to {}", src.display(), target.display()))?;
            }
            None => std::fs::write(&target, plan.bytes_of(file))
                .io_context(|| format!("write {}", target.display()))?,
        }
    }
    if pkg.no_links {
        let _ = std::fs::remove_dir(&links_dir);
    }
    // The report names the package's files where they were written.
    let PackagePlan {
        mut report,
        report_text: text,
        ..
    } = plan;
    for key in ["document", "pdf", "paged"] {
        if let Some(file) = report[key].as_str().map(str::to_string) {
            report[key] = json!(out.join(file).display().to_string());
        }
    }
    Ok(Packaged { name, report, text })
}

fn package_plan(session: &mut DocSession, query: PackagePlanQuery) -> Result<PackagePlan> {
    let reply = session.send(MainToWorkerKind::RequestPackagePlan(Box::new(query)))?;
    expect_reply!(reply, WorkerToMainKind::PackagePlan(plan) => *plan, "package")
}

fn collection(session: &mut DocSession, name: CollectionName) -> Result<Value> {
    let reply = session.send(MainToWorkerKind::RequestCollection { name })?;
    expect_reply!(reply, WorkerToMainKind::CollectionReply { items, .. } => items,
        "read collection")
}

/// The faces the document's text is set in, as [`crate::links::fonts`]
/// reports them: each file under the family the text asks for, and the
/// fallback face where it serves its own family (not where it stands in for
/// a missing one).
fn used_faces(session: &DocSession, opts: &OpenOptions) -> Result<Vec<PackageFace>> {
    let registry = crate::fonts::shared();
    let model = session.model()?;
    let fallback = model.default_font_bytes();
    let mut faces: Vec<PackageFace> = Vec::new();
    let mut seen = BTreeSet::new();
    let mut names: BTreeMap<String, PathBuf> = BTreeMap::new();
    for row in crate::links::fonts(session)? {
        // A face the document carries (engine ADR 1535) has no file of its own.
        if row.path.is_none() && row.origin == Some(FontOrigin::Document) {
            let style = Some(row.style.as_str());
            let carried = model.carried_fonts();
            if let Some(face) = paged_canvas::font_face_lookup(carried, &row.family, style) {
                faces.push(PackageFace {
                    file: None,
                    from: None,
                    family: row.family,
                    style: face.style.clone(),
                    bytes: Vec::from(face.bytes.clone()).into(),
                });
            }
            continue;
        }
        let path = match &row.path {
            Some(path) => Some(PathBuf::from(path)),
            None if row.origin == Some(FontOrigin::Fallback)
                && fallback
                    .is_some_and(|b| paged_renderer::asset::face_is_family(b, &row.family)) =>
            {
                opts.font.clone()
            }
            None => continue,
        };
        if !seen.insert((path.clone(), row.family.clone())) {
            continue;
        }
        let Some(path) = path else {
            // The bundled face: no file on disk.
            faces.push(PackageFace {
                file: None,
                from: None,
                family: row.family,
                style: None,
                bytes: Vec::from(fallback.cloned().unwrap_or_default()).into(),
            });
            continue;
        };
        let (style, bytes) = match registry.named_face(&path) {
            Some((_, style, bytes)) => (style, Some(bytes)),
            None => (None, registry.face_bytes(&path)),
        };
        let bytes = bytes
            .ok_or_else(|| Error::new(ErrorKind::Io, format!("read font {}", path.display())))?;
        faces.push(PackageFace {
            file: Some(name_in_folder(&path, &mut names)),
            from: Some(path.display().to_string()),
            family: row.family,
            style,
            bytes: Vec::from(bytes).into(),
        });
    }
    Ok(faces)
}

/// The name of the file `path` in a folder that holds the files `names`
/// already: its own, numbered when a file from elsewhere has it.
fn name_in_folder(path: &Path, names: &mut BTreeMap<String, PathBuf>) -> String {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let ext = path.extension().map(|e| e.to_string_lossy());
    let ext = ext.map(|e| format!(".{e}")).unwrap_or_default();
    (1..)
        .map(|n| match n {
            1 => format!("{stem}{ext}"),
            n => format!("{stem}-{n}{ext}"),
        })
        .find(|name| {
            // One name for one file, whatever the file system folds.
            names
                .entry(name.to_lowercase())
                .or_insert_with(|| path.to_path_buf())
                == path
        })
        .expect("a free name")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn two_files_of_one_name_are_both_kept() {
        let mut names = BTreeMap::new();
        let mut name = |path: &str| name_in_folder(Path::new(path), &mut names);
        assert_eq!(name("/a/Text.otf"), "Text.otf");
        assert_eq!(name("/b/text.otf"), "text-2.otf");
        assert_eq!(name("/a/Text.otf"), "Text.otf");
        assert_eq!(name("/c/Text.otf"), "Text-3.otf");
    }
}
