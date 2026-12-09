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
//! The engine does no I/O (ADR 109), so the collecting happens here: the
//! engine is asked for the IDML with its links pointed into the package's
//! `Links/` folder and for the `fonts`, `links` and `inks` collections;
//! the host copies the files. Fonts can only come from the faces the
//! document was opened with ([`OpenOptions`]) — an IDML names its fonts
//! but carries none of them.
//!
//! The folder follows the layout print shops expect: `<name>.idml`,
//! `Links/`, `Document fonts/`, `Instructions.txt` and `<name>
//! Report.txt`. A face whose licence says Restricted (OS/2 `fsType` 2) is
//! not copied and the report says why.
//!
//! Beside them, `<name>.paged`: the whole document, with the module
//! content (the container's `paged/` parts: a sheet, a drawing, a web
//! frame) an IDML cannot carry. It is written by default because a
//! package is the document's archive, and leaving the only lossless copy
//! out would turn the report's "not carried" list into a loss;
//! [`PackageOptions::no_paged`] leaves it out for a printer who wants the
//! IDML alone. Its links keep the document's own spelling; the IDML's are
//! the ones pointed into `Links/`.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use paged_canvas::channel::{CollectionName, MainToWorkerKind, WorkerToMainKind};
use serde_json::{json, Value};

use crate::error::{IoContext, Result};
use crate::expect_reply;
use crate::export::{export_idml, export_paged};
use crate::link::LinkResolution;
use crate::open::{FontBinding, OpenOptions};
use crate::session::DocSession;
pub use paged_host_api::options::PackageOptions;

/// The folder a package writes the fonts into.
pub const FONTS_DIR: &str = "Document fonts";
/// The folder a package writes the links into.
pub const LINKS_DIR: &str = "Links";
/// The container's own native model part: not module content.
const CORE_PARTS: &str = "paged/core/";

/// A written package: the document's name and the report, as JSON.
pub struct Packaged {
    pub name: String,
    pub report: Value,
}

impl Packaged {
    /// The report as `<name> Report.txt` holds it.
    pub fn text(&self) -> String {
        report_text(&self.name, &self.report)
    }
}

/// Refuse a package folder that exists and is not empty: a package goes
/// into a new folder.
pub fn check_folder(out: &Path) -> Result<()> {
    if out.exists()
        && std::fs::read_dir(out)
            .io_context(|| format!("read {}", out.display()))?
            .next()
            .is_some()
    {
        return Err(crate::Error::invalid(format!(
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
    let doc_dir = doc
        .canonicalize()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| PathBuf::from("."));

    // The document, its links re-pointed at the package's own folder —
    // the spelling a layout application resolves when the package is
    // opened.
    let links_dir = out.join(LINKS_DIR);
    let idml = export_idml(session, Some(links_dir.to_string_lossy().into_owned()))?;
    let idml_path = (!pkg.no_idml).then(|| out.join(format!("{name}.idml")));
    if let Some(path) = &idml_path {
        std::fs::write(path, idml.bytes.as_slice())
            .io_context(|| format!("write {}", path.display()))?;
    }
    // The PDF, with the export options the package names.
    let pdf_path = match &pkg.pdf {
        Some(pdf) => {
            let options = crate::profiles::resolve_pdf_with(pdf, profiles)?;
            let bytes = crate::export::export(session, crate::ExportFormat::Pdf, &options)?;
            let path = out.join(format!("{name}.pdf"));
            std::fs::write(&path, &bytes).io_context(|| format!("write {}", path.display()))?;
            Some(path)
        }
        None => None,
    };

    // The whole document, module content and all (see the module doc).
    let paged_path = if pkg.no_paged {
        None
    } else {
        let bytes = export_paged(session)?;
        let path = out.join(format!("{name}.paged"));
        std::fs::write(&path, bytes.as_slice())
            .io_context(|| format!("write {}", path.display()))?;
        Some(path)
    };
    let reply = session.send(MainToWorkerKind::ListPagedParts {
        prefix: "paged/".into(),
    })?;
    let module_parts: Vec<String> = expect_reply!(reply,
        WorkerToMainKind::PagedPartList { paths } => paths,
        "list paged parts")?
    .into_iter()
    .filter(|p| !p.starts_with(CORE_PARTS))
    .collect();

    // A confined host's package copies no file from outside its sandbox
    // (engine ADR 1366): such a link is missing, as when the document drew.
    let beside_doc = match &opts.link_roots {
        Some(roots) => LinkResolution::new(vec![doc_dir]).confined_to(roots),
        None => LinkResolution::new(vec![doc_dir]),
    };
    let mut link_rows = Vec::new();
    for link in &idml.links {
        // The exporter already hands out one-segment names; the name is
        // still the document's, so it is held to that here, where it is
        // joined onto a directory and written.
        let file_name = safe_link_name(&link.file_name);
        let target = links_dir.join(&file_name);
        let (status, from) = if pkg.no_links {
            ("notCollected", None)
        } else if link.has_bytes {
            std::fs::write(&target, link.bytes.as_slice())
                .io_context(|| format!("write {}", target.display()))?;
            ("written", None)
        } else {
            match beside_doc.resolve(&link.source_uri) {
                Some(src) => {
                    std::fs::copy(&src, &target)
                        .io_context(|| format!("copy {} to {}", src.display(), target.display()))?;
                    ("copied", Some(src))
                }
                None => ("missing", None),
            }
        };
        link_rows.push(json!({
            "fileName": file_name,
            "sourceUri": link.source_uri,
            "status": status,
            "from": from.map(|p| p.display().to_string()),
        }));
    }

    // Fonts: every family the document sets in, matched against the
    // faces this document was opened with.
    let used = collection(session, CollectionName::Fonts)?;
    let families: BTreeSet<String> = used
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|f| f["family"].as_str().map(str::to_string))
        .collect();
    let mut font_rows = Vec::new();
    let mut copied_any = false;
    let available = font_sources(opts)?;
    for family in &families {
        let files: Vec<&paged_canvas::FontFile> = available
            .iter()
            .filter(|f| &f.family == family && !pkg.no_fonts)
            .collect();
        if pkg.no_fonts {
            font_rows.push(json!({ "family": family, "status": "notCollected", "files": [] }));
            continue;
        }
        if files.is_empty() {
            font_rows.push(json!({ "family": family, "status": "missing", "files": [] }));
            continue;
        }
        let mut rows = Vec::new();
        for file in files {
            let file_name = file
                .path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let restricted = file.embedding == Some("restricted");
            if !restricted {
                let dir = out.join(FONTS_DIR);
                std::fs::create_dir_all(&dir)?;
                std::fs::write(dir.join(&file_name), &file.bytes)
                    .io_context(|| format!("write font {file_name}"))?;
                copied_any = true;
            }
            rows.push(json!({
                "file": file_name,
                "from": file.path.display().to_string(),
                "style": file.style,
                "embedding": file.embedding,
                "copied": !restricted,
            }));
        }
        let all_copied = rows.iter().all(|r| r["copied"] == json!(true));
        font_rows.push(json!({
            "family": family,
            "status": if all_copied { "copied" } else { "restricted" },
            "files": rows,
        }));
    }
    if !copied_any {
        let _ = std::fs::remove_dir(out.join(FONTS_DIR));
    }

    let inks = collection(session, CollectionName::Inks)?;
    if pkg.no_links {
        let _ = std::fs::remove_dir(&links_dir);
    }
    let report = json!({
        "document": idml_path.as_ref().map(|p| p.display().to_string()),
        "pdf": pdf_path.as_ref().map(|p| p.display().to_string()),
        "links": link_rows,
        "fonts": font_rows,
        "inks": inks,
        "lost": idml.lost,
        "paged": paged_path.as_ref().map(|p| p.display().to_string()),
        "moduleParts": module_parts,
    });

    std::fs::write(
        out.join("Instructions.txt"),
        pkg.instructions.as_deref().unwrap_or(
            "Open the .idml in this folder. Its images link into Links/; install \
             the faces in Document fonts/ (or make them available to the \
             application) before opening. The .paged file is the whole \
             document, with the module content an IDML cannot carry; open it \
             in paged.\n",
        ),
    )?;
    if !pkg.no_report {
        std::fs::write(
            out.join(format!("{name} Report.txt")),
            report_text(&name, &report),
        )?;
    }
    Ok(Packaged { name, report })
}

fn collection(session: &mut DocSession, name: CollectionName) -> Result<Value> {
    let reply = session.send(MainToWorkerKind::RequestCollection { name })?;
    expect_reply!(reply, WorkerToMainKind::CollectionReply { items, .. } => items,
        "read collection")
}

/// Every face the document was opened with, with the files they came
/// from: `fonts` scanned, `font_family` bound by name, `font` scanned.
fn font_sources(opts: &OpenOptions) -> Result<Vec<paged_canvas::FontFile>> {
    let mut files = paged_canvas::font_files_from_paths(&opts.fonts);
    for spec in &opts.font_family {
        let Some(FontBinding {
            family,
            style,
            path,
        }) = FontBinding::parse(spec)
        else {
            continue;
        };
        let scanned = paged_canvas::font_files_from_paths(std::slice::from_ref(&path));
        let embedding = scanned.first().and_then(|f| f.embedding);
        let bytes = std::fs::read(&path).io_context(|| format!("read font {}", path.display()))?;
        files.push(paged_canvas::FontFile {
            path,
            family,
            style,
            embedding,
            bytes,
        });
    }
    if let Some(font) = &opts.font {
        files.extend(paged_canvas::font_files_from_paths(std::slice::from_ref(
            font,
        )));
    }
    // One file answering twice (scanned and bound) is copied once.
    let mut seen = BTreeSet::new();
    files.retain(|f| seen.insert((f.path.clone(), f.family.clone())));
    Ok(files)
}

/// `name` as ONE file name inside the folder it is written to: the part
/// after the last separator, without control characters or the `:` of a
/// drive or stream prefix, and never empty, `.` or `..`. The same rule as
/// the IDML exporter's link names, so a name it made passes unchanged.
fn safe_link_name(name: &str) -> String {
    let tail = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let cleaned: String = tail
        .chars()
        .map(|c| if c == ':' || c.is_control() { '_' } else { c })
        .collect();
    if cleaned.chars().all(|c| c == '.' || c == ' ') {
        return "link".to_string();
    }
    cleaned
}

/// The report as a package's report file holds it: a plain text file a
/// printer reads, grouped by what was collected and what was not.
fn report_text(name: &str, report: &Value) -> String {
    let mut s = format!("Package report — {name}\n\n");
    let rows = |key: &str| report[key].as_array().cloned().unwrap_or_default();

    let fonts = rows("fonts");
    s.push_str(&format!("Fonts: {} used\n", fonts.len()));
    for f in &fonts {
        s.push_str(&format!(
            "  {:<32} {}\n",
            f["family"].as_str().unwrap_or(""),
            f["status"].as_str().unwrap_or("")
        ));
        for file in f["files"].as_array().into_iter().flatten() {
            s.push_str(&format!(
                "    {}{}\n",
                file["file"].as_str().unwrap_or(""),
                match file["embedding"].as_str() {
                    Some("restricted") => " — licence restricts copying; not collected",
                    _ => "",
                }
            ));
        }
    }

    let links = rows("links");
    s.push_str(&format!("\nLinks: {}\n", links.len()));
    for l in &links {
        s.push_str(&format!(
            "  {:<32} {}\n",
            l["fileName"].as_str().unwrap_or(""),
            l["status"].as_str().unwrap_or("")
        ));
    }

    let inks = rows("inks");
    s.push_str(&format!("\nSpot inks: {}\n", inks.len()));
    for i in &inks {
        s.push_str(&format!(
            "  {}{}\n",
            i["name"].as_str().unwrap_or(""),
            if i["convertToProcess"] == json!(true) {
                " (converted to process)"
            } else {
                ""
            }
        ));
    }

    let paged = report["paged"].as_str().map(|p| {
        Path::new(p)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default()
    });
    let lost = rows("lost");
    if !lost.is_empty() {
        s.push_str(&format!(
            "\nNot carried by IDML: {}{}\n",
            lost.len(),
            paged
                .as_ref()
                .map(|p| format!(" (kept in {p})"))
                .unwrap_or_default()
        ));
        for l in &lost {
            // A loss entry (engine ADR 1097): its sentence, or its code.
            let line = l["message"]
                .as_str()
                .or_else(|| l["code"].as_str())
                .unwrap_or("");
            s.push_str(&format!("  {line}\n"));
        }
    }
    let parts = rows("moduleParts");
    if !parts.is_empty() {
        match &paged {
            Some(p) => s.push_str(&format!(
                "\nModule content: {} part(s), in {p} (IDML does not carry them)\n",
                parts.len()
            )),
            None => s.push_str(&format!(
                "\nModule content not carried by IDML: {} part(s) (left out: --no-paged)\n",
                parts.len()
            )),
        }
        for part in &parts {
            s.push_str(&format!("  {}\n", part.as_str().unwrap_or("")));
        }
    }
    if let Some(p) = &paged {
        s.push_str(&format!("\nPaged document: {p} (the whole document)\n"));
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A link's name is document data. Joined onto `Links/`, none of these
    /// may name a file outside it.
    #[test]
    fn a_link_name_cannot_leave_the_links_folder() {
        let base = std::path::Path::new("/pkg/Links");
        for hostile in [
            "../../etc/cron.d/job",
            "..\\..\\Windows\\win.ini",
            "/etc/passwd",
            "C:\\Windows\\win.ini",
            "C:evil.txt",
            "..",
            ".",
            "",
            "a/../../b.png",
            "photo.png\0.sh",
        ] {
            let name = safe_link_name(hostile);
            assert!(!name.is_empty(), "{hostile:?}");
            assert!(
                !name.contains(['/', '\\', ':', '\0']) && name != "." && name != "..",
                "{hostile:?} became {name:?}"
            );
            let target = base.join(&name);
            assert_eq!(target.parent(), Some(base), "{hostile:?} became {name:?}");
        }
        // What the exporter hands out passes unchanged.
        for plain in ["CODE 1.jpg", "logo-2.png", "Rectangle_u12.png", "Grüße.png"] {
            assert_eq!(safe_link_name(plain), plain);
        }
    }
}
