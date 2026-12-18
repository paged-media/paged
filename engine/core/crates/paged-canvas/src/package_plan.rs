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

//! The package of a document (engine ADR 1392): one folder holding the
//! document, every file its pictures link to and the faces it sets in,
//! with a report of what could not be collected. [`plan`] decides it —
//! every file by its path in the folder, the report as JSON and as the
//! text a printer reads — and does no I/O: `paged package` writes the
//! plan to disk (paged-host), the editor writes it into a folder the user
//! picked. Both ask for it with `RequestPackagePlan`, so the layout, the
//! names, the font licence rule and the report are decided here once.
//!
//! The folder follows the layout print shops expect: `<name>.idml`,
//! `Links/`, `Document fonts/`, `Instructions.txt` and `<name>
//! Report.txt`, beside `<name>.paged`, the whole document with the module
//! content an IDML cannot carry. A face whose licence says Restricted
//! (OS/2 `fsType` 2) is not copied and the report says why.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tsify_next::Tsify;

use crate::channel::ByteBuf;

/// The folder a package writes the fonts into.
pub const FONTS_DIR: &str = "Document fonts";
/// The folder a package writes the links into.
pub const LINKS_DIR: &str = "Links";
/// The container's own native model part: not module content.
pub const CORE_PARTS: &str = "paged/core/";
/// What `Instructions.txt` says when the host names nothing else.
pub const INSTRUCTIONS: &str =
    "Open the .idml in this folder. Its images link into Links/; install \
     the faces in Document fonts/ (or make them available to the \
     application) before opening. The .paged file is the whole \
     document, with the module content an IDML cannot carry; open it \
     in paged.\n";

/// `RequestPackagePlan`: the package of the open document.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PackagePlanQuery {
    /// The document's name, without its extension: the package's files
    /// are named after it.
    pub name: String,
    /// Where the IDML's links point: the package's `Links/` folder as the
    /// host spells it (a path on its disk). Absent: `Links`, relative to
    /// the IDML.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub link_base: Option<String>,
    /// No `<name>.idml`.
    #[serde(default)]
    #[tsify(optional)]
    pub no_idml: bool,
    /// No `<name>.paged`.
    #[serde(default)]
    #[tsify(optional)]
    pub no_paged: bool,
    /// No linked files: each link is reported `notCollected`.
    #[serde(default)]
    #[tsify(optional)]
    pub no_links: bool,
    /// No faces: each family is reported `notCollected`.
    #[serde(default)]
    #[tsify(optional)]
    pub no_fonts: bool,
    /// No `<name> Report.txt`.
    #[serde(default)]
    #[tsify(optional)]
    pub no_report: bool,
    /// What `Instructions.txt` says instead of [`INSTRUCTIONS`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub instructions: Option<String>,
    /// The faces to collect, from the host's files. Absent: the faces
    /// registered with the engine (`RegisterFont`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub faces: Option<Vec<PackageFace>>,
    /// Files the host can copy for links the document holds no bytes
    /// for, by the link's URI: the plan names them and the host copies.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub link_sources: Vec<PackageLinkSource>,
    /// A PDF of the document to include as `<name>.pdf`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional, type = "number[] | null")]
    pub pdf: Option<ByteBuf>,
}

/// A face the host offers a package.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PackageFace {
    pub family: String,
    #[serde(default)]
    pub style: Option<String>,
    /// Its file name. Absent: one is made from the family and style.
    #[serde(default)]
    pub file: Option<String>,
    /// Where it came from, as the report says it.
    #[serde(default)]
    pub from: Option<String>,
    #[tsify(type = "number[]")]
    pub bytes: ByteBuf,
}

/// A file the host can copy for a link, named by the link's URI.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PackageLinkSource {
    pub source_uri: String,
    /// The file, as the host names it and the report says it.
    pub from: String,
}

/// `PackagePlan`: what the package holds.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PackagePlan {
    pub name: String,
    /// Every file, in the order they are written.
    pub files: Vec<PackagePlanFile>,
    /// The files' bytes, one after another: a file is its
    /// [`PackagePlanFile::offset`] and [`PackagePlanFile::size`] in them.
    /// One buffer, so the reply hands it over whole (the detached door).
    #[tsify(type = "number[]")]
    pub bytes: ByteBuf,
    /// What was collected and what was not: `document`, `pdf` and `paged`
    /// (paths in the folder), `links`, `fonts`, `inks`, `lost` (what the
    /// IDML does not carry) and `moduleParts`.
    #[tsify(type = "any")]
    pub report: Value,
    /// The report as `<name> Report.txt` holds it.
    pub report_text: String,
}

/// One file of a package.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PackagePlanFile {
    /// Its path in the folder, `/`-separated (`Links/logo.png`).
    pub path: String,
    /// Where its bytes start in [`PackagePlan::bytes`].
    pub offset: u64,
    pub size: u64,
    /// A link the host copies: its [`PackageLinkSource::from`]; `size`
    /// is 0 then.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub copy_from: Option<String>,
}

impl PackagePlan {
    /// The bytes of `file`, one of [`Self::files`].
    pub fn bytes_of(&self, file: &PackagePlanFile) -> &[u8] {
        let start = file.offset as usize;
        self.bytes
            .as_slice()
            .get(start..start + file.size as usize)
            .unwrap_or_default()
    }
}

/// The files of a plan as they are made: each one's bytes appended to the
/// plan's one buffer.
#[derive(Default)]
struct Files {
    files: Vec<PackagePlanFile>,
    bytes: Vec<u8>,
}

impl Files {
    fn add(&mut self, path: String, bytes: &[u8]) {
        self.files.push(PackagePlanFile {
            path,
            offset: self.bytes.len() as u64,
            size: bytes.len() as u64,
            copy_from: None,
        });
        self.bytes.extend_from_slice(bytes);
    }

    fn copy(&mut self, path: String, from: String) {
        self.files.push(PackagePlanFile {
            path,
            offset: self.bytes.len() as u64,
            size: 0,
            copy_from: Some(from),
        });
    }
}

/// One link of the document's IDML export.
pub struct PlanLink {
    pub file_name: String,
    pub source_uri: String,
    pub bytes: Option<Vec<u8>>,
}

/// What [`plan`] packs: the query, and what the engine read for it.
pub struct PlanInput {
    pub query: PackagePlanQuery,
    pub idml: Vec<u8>,
    pub links: Vec<PlanLink>,
    pub lost: Value,
    pub paged: Option<Vec<u8>>,
    pub module_parts: Vec<String>,
    /// The `fonts` collection: the families the document sets in.
    pub fonts_used: Value,
    pub faces: Vec<PackageFace>,
    /// The `inks` collection.
    pub inks: Value,
}

/// The package: its files and its report.
pub fn plan(input: PlanInput) -> PackagePlan {
    let PlanInput {
        query: q,
        idml,
        links,
        lost,
        paged,
        module_parts,
        fonts_used,
        faces,
        inks,
    } = input;
    let name = q.name.clone();
    let mut files = Files::default();

    let idml_path = (!q.no_idml).then(|| format!("{name}.idml"));
    if let Some(path) = &idml_path {
        files.add(path.clone(), &idml);
    }
    let pdf_path = q.pdf.as_ref().map(|_| format!("{name}.pdf"));
    if let (Some(path), Some(pdf)) = (&pdf_path, &q.pdf) {
        files.add(path.clone(), pdf.as_slice());
    }
    // `noPaged` holds whatever the caller read.
    let paged = paged.filter(|_| !q.no_paged);
    let paged_path = paged.as_ref().map(|_| format!("{name}.paged"));
    if let (Some(path), Some(bytes)) = (&paged_path, &paged) {
        files.add(path.clone(), bytes);
    }

    let mut link_rows = Vec::new();
    for link in links {
        // The exporter already hands out one-segment names; the name is
        // still the document's, so it is held to that here.
        let file_name = safe_file_name(&link.file_name);
        let path = format!("{LINKS_DIR}/{file_name}");
        let (status, from) = if q.no_links {
            ("notCollected", None)
        } else if let Some(bytes) = &link.bytes {
            files.add(path, bytes);
            ("written", None)
        } else {
            match q
                .link_sources
                .iter()
                .find(|s| s.source_uri == link.source_uri)
            {
                Some(source) => {
                    files.copy(path, source.from.clone());
                    ("copied", Some(source.from.clone()))
                }
                None => ("missing", None),
            }
        };
        link_rows.push(json!({
            "fileName": file_name,
            "sourceUri": link.source_uri,
            "status": status,
            "from": from,
        }));
    }

    // Fonts: every family the document sets in, matched against the faces
    // offered.
    let families: BTreeSet<String> = fonts_used
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|f| f["family"].as_str().map(str::to_string))
        .collect();
    let mut font_rows = Vec::new();
    for family in &families {
        if q.no_fonts {
            font_rows.push(json!({ "family": family, "status": "notCollected", "files": [] }));
            continue;
        }
        let mut rows = Vec::new();
        let mut names = BTreeSet::new();
        for face in faces.iter().filter(|f| &f.family == family) {
            let file_name = match &face.file {
                Some(file) => file.clone(),
                None => safe_file_name(&format!(
                    "{family}{}.{}",
                    face.style
                        .as_deref()
                        .map(|s| format!("-{s}"))
                        .unwrap_or_default(),
                    font_extension(face.bytes.as_slice())
                )),
            };
            if face.file.is_none() && !names.insert(file_name.clone()) {
                continue;
            }
            let embedding = crate::model::font_embedding(face.bytes.as_slice());
            let restricted = embedding == Some("restricted");
            if !restricted {
                files.add(format!("{FONTS_DIR}/{file_name}"), face.bytes.as_slice());
            }
            rows.push(json!({
                "file": file_name,
                "from": face.from,
                "style": face.style,
                "embedding": embedding,
                "copied": !restricted,
            }));
        }
        if rows.is_empty() {
            font_rows.push(json!({ "family": family, "status": "missing", "files": [] }));
            continue;
        }
        let all_copied = rows.iter().all(|r| r["copied"] == json!(true));
        font_rows.push(json!({
            "family": family,
            "status": if all_copied { "copied" } else { "restricted" },
            "files": rows,
        }));
    }

    let report = json!({
        "document": idml_path,
        "pdf": pdf_path,
        "links": link_rows,
        "fonts": font_rows,
        "inks": inks,
        "lost": lost,
        "paged": paged_path,
        "moduleParts": module_parts,
    });
    let report_text = report_text(&name, &report);
    files.add(
        "Instructions.txt".into(),
        q.instructions.as_deref().unwrap_or(INSTRUCTIONS).as_bytes(),
    );
    if !q.no_report {
        files.add(format!("{name} Report.txt"), report_text.as_bytes());
    }
    PackagePlan {
        name,
        files: files.files,
        bytes: ByteBuf(files.bytes),
        report,
        report_text,
    }
}

/// A face's file extension, from its first bytes.
fn font_extension(bytes: &[u8]) -> &'static str {
    match bytes.get(..4) {
        Some(b"OTTO") => "otf",
        Some(b"ttcf") => "ttc",
        Some(b"wOFF") => "woff",
        Some(b"wOF2") => "woff2",
        _ => "ttf",
    }
}

/// `name` as ONE file name inside the folder it is written to: the part
/// after the last separator, without control characters or the `:` of a
/// drive or stream prefix, and never empty, `.` or `..`. The same rule as
/// the IDML exporter's link names, so a name it made passes unchanged.
pub fn safe_file_name(name: &str) -> String {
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

/// The file name of a report path: the part after the last separator.
fn base_name(path: &str) -> &str {
    path.rsplit(['/', '\\']).next().unwrap_or(path)
}

/// The report as a package's report file holds it: a plain text file a
/// printer reads, grouped by what was collected and what was not.
pub fn report_text(name: &str, report: &Value) -> String {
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

    let paged = report["paged"].as_str().map(base_name);
    let lost = rows("lost");
    if !lost.is_empty() {
        s.push_str(&format!(
            "\nNot carried by IDML: {}{}\n",
            lost.len(),
            paged.map(|p| format!(" (kept in {p})")).unwrap_or_default()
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
        match paged {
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
    if let Some(p) = paged {
        s.push_str(&format!("\nPaged document: {p} (the whole document)\n"));
    }
    s
}

#[cfg(test)]
mod tests;
