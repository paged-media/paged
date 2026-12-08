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

//! A conformance case (`<case>/case.toml`) and its InDesign recording
//! (`<case>/recorded/indesign.json`), as
//! `tooling/oracle/indesign/scripting/conformance.mjs` writes it.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

/// The placeholder of the job's folder in arguments and recordings.
pub const WORK: &str = "{work}";

/// How the run's error is compared: which of its fields.
fn default_error_fields() -> Vec<String> {
    vec!["number".into(), "line".into()]
}

fn yes() -> bool {
    true
}

/// Which dimensions a case compares.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Policy {
    #[serde(default = "yes")]
    pub result: bool,
    #[serde(default = "yes")]
    pub console: bool,
    #[serde(default = "yes")]
    pub state: bool,
    #[serde(default = "default_error_fields")]
    pub error: Vec<String>,
    /// Points either way a state's geometry may differ.
    #[serde(default = "geometry")]
    pub geometry: f64,
    /// How far either way a number of the result may differ: 0, it is
    /// InDesign's as printed; a case that counts what composition decides
    /// (copy fitting's steps) names what it accepts.
    #[serde(default)]
    pub numbers: f64,
}

fn geometry() -> f64 {
    0.01
}

impl Default for Policy {
    fn default() -> Self {
        Policy {
            result: true,
            console: true,
            state: true,
            error: default_error_fields(),
            geometry: geometry(),
            numbers: 0.0,
        }
    }
}

/// The thresholds of a PDF comparison (`paged-fidelity`'s measures, per
/// page, both PDFs rasterised by `pdftoppm`). The defaults are
/// `paged-fidelity`'s own pass criteria; a case loosens them only with a
/// stated reason.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PdfPolicy {
    #[serde(default = "dpi")]
    pub dpi: u32,
    #[serde(default = "max_mean_de")]
    pub max_mean_de: f64,
    #[serde(default = "max_p99_de")]
    pub max_p99_de: f64,
    #[serde(default = "min_ssim")]
    pub min_ssim: f64,
}

fn dpi() -> u32 {
    72
}
fn max_mean_de() -> f64 {
    paged_fidelity::MEAN_DELTA_E_THRESHOLD
}
fn max_p99_de() -> f64 {
    paged_fidelity::P99_DELTA_E_THRESHOLD
}
fn min_ssim() -> f64 {
    paged_fidelity::SSIM_THRESHOLD
}

impl Default for PdfPolicy {
    fn default() -> Self {
        PdfPolicy {
            dpi: dpi(),
            max_mean_de: max_mean_de(),
            max_p99_de: max_p99_de(),
            min_ssim: min_ssim(),
        }
    }
}

/// A file copied into the job's folder before the run.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Mount {
    /// Relative to the case's folder: a file or a folder.
    pub from: String,
    /// Relative to the job's folder.
    pub to: String,
}

/// How a file the run leaves is compared.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExportCompare {
    /// Byte for byte.
    Bytes,
    /// Page by page, rasterised.
    Pdf,
    /// Present (InDesign's own formats).
    Exists,
}

/// A file the run must leave.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Export {
    /// Relative to the job's folder.
    pub path: String,
    pub compare: ExportCompare,
}

/// The language of a case's script.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Extendscript,
    Uxp,
}

/// `case.toml`.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub description: String,
    #[serde(default)]
    pub covers: Vec<String>,
    pub kind: Kind,
    pub script: String,
    /// Font files of `corpus/fonts` the host registers.
    #[serde(default)]
    pub fonts: Vec<String>,
    /// The script arguments, `{work}` the job's folder.
    #[serde(default)]
    pub args: BTreeMap<String, String>,
    #[serde(default)]
    pub mount: Vec<Mount>,
    #[serde(default)]
    pub export: Vec<Export>,
    #[serde(default)]
    pub compare: Policy,
    #[serde(default)]
    pub pdf: PdfPolicy,
}

/// A case.
#[derive(Debug, Clone)]
pub struct Case {
    pub name: String,
    pub dir: PathBuf,
    pub config: Config,
}

/// The files below `dir`, `/`-separated and relative to it, sorted; a
/// top-level folder `skip` names is left out.
pub fn files(dir: &Path, skip: Option<&str>) -> Vec<String> {
    fn walk(root: &Path, dir: &Path, skip: Option<&str>, out: &mut Vec<String>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let rel = path
                .strip_prefix(root)
                .expect("below the root")
                .components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/");
            if skip == Some(rel.as_str()) {
                continue;
            }
            if path.is_dir() {
                walk(root, &path, skip, out);
            } else {
                out.push(rel);
            }
        }
    }
    let mut out = Vec::new();
    walk(dir, dir, skip, &mut out);
    out.sort();
    out
}

/// The cases below `root`: every folder that holds a `case.toml`.
pub fn load_cases(root: &Path) -> Result<Vec<Case>, String> {
    let mut cases = Vec::new();
    for f in files(root, None) {
        let Some(dir) = f.strip_suffix("/case.toml") else {
            continue;
        };
        let dir = root.join(dir);
        let text = std::fs::read_to_string(dir.join("case.toml")).map_err(|e| e.to_string())?;
        let config: Config =
            toml::from_str(&text).map_err(|e| format!("{}: {e}", dir.display()))?;
        let name = dir
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        cases.push(Case { name, dir, config });
    }
    Ok(cases)
}

fn sha256(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub fn digest(bytes: &[u8]) -> String {
    sha256(bytes)
}

impl Case {
    /// The digest of what the recording depends on: the case's files, its
    /// mounts and `dump-state.jsx`, as `conformance.mjs` computes it.
    pub fn inputs_hash(&self, dump_state: &Path) -> Result<String, String> {
        let read = |p: &Path| std::fs::read(p).map_err(|e| format!("{}: {e}", p.display()));
        let mut entries: Vec<(String, String)> = Vec::new();
        for f in files(&self.dir, Some("recorded")) {
            entries.push((f.clone(), sha256(&read(&self.dir.join(&f))?)));
        }
        for m in &self.config.mount {
            let from = self.dir.join(&m.from);
            if from.is_dir() {
                for f in files(&from, None) {
                    entries.push((
                        format!("mount:{}/{f}", m.to),
                        sha256(&read(&from.join(&f))?),
                    ));
                }
            } else {
                entries.push((format!("mount:{}", m.to), sha256(&read(&from)?)));
            }
        }
        entries.push(("dump-state.jsx".into(), sha256(&read(dump_state)?)));
        entries.sort();
        let text: String = entries.iter().map(|(n, h)| format!("{n}\n{h}\n")).collect();
        Ok(sha256(text.as_bytes()))
    }

    /// Lay the job's folder out at `work`: the case's files, then its
    /// mounts.
    pub fn layout(&self, work: &Path) -> Result<(), String> {
        let copy = |from: &Path, to: &Path| -> Result<(), String> {
            if let Some(parent) = to.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            std::fs::copy(from, to)
                .map(|_| ())
                .map_err(|e| format!("{}: {e}", from.display()))
        };
        for f in files(&self.dir, Some("recorded")) {
            copy(&self.dir.join(&f), &work.join(&f))?;
        }
        for m in &self.config.mount {
            let from = self.dir.join(&m.from);
            let to = work.join(&m.to);
            if from.is_dir() {
                for f in files(&from, None) {
                    copy(&from.join(&f), &to.join(&f))?;
                }
            } else {
                copy(&from, &to)?;
            }
        }
        Ok(())
    }

    /// The script arguments with `{work}` set to `work`.
    pub fn args(&self, work: &str) -> Vec<(String, String)> {
        self.config
            .args
            .iter()
            .map(|(k, v)| (k.clone(), v.replace(WORK, work)))
            .collect()
    }

    pub fn recording_path(&self) -> PathBuf {
        self.dir.join("recorded").join("indesign.json")
    }

    /// The recording, or why there is none.
    pub fn recording(&self) -> Result<Recording, String> {
        let path = self.recording_path();
        let text = std::fs::read_to_string(&path)
            .map_err(|e| format!("no recording ({}): {e}", path.display()))?;
        serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))
    }
}

/// A file the run left, as the recording lists it.
#[derive(Debug, Clone, Deserialize)]
pub struct RecordedExport {
    pub path: String,
    pub bytes: u64,
    pub sha256: String,
}

/// `recorded/indesign.json`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recording {
    pub schema: String,
    pub case: String,
    pub inputs: String,
    pub result: Value,
    pub result_type: String,
    pub console: String,
    pub error: Option<Value>,
    pub state: Option<Value>,
    pub exports: Vec<RecordedExport>,
}
