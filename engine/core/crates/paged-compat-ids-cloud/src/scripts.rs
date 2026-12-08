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

//! Custom script bundles (engine ADR 1364): a ZIP file of a manifest and
//! scripts, registered under the manifest's name, kept on disk below the
//! job store (`ids-cloud/scripts/<id>/`), run as a job by name.
//!
//! The manifest is checked as the description gives it: version `1.0.0`;
//! a name of 3 to 255 characters of `A-Z a-z 0-9 - _ . /`, the slash only
//! between segments; a version `x.y.z` of 0 to 99 each; the host
//! `indesign`; at most one entry point of the one type, `capability`
//! (`script.js` in ExtendScript when none is given). A name registered
//! again takes a higher version and keeps its id.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::schema::{EntryPoint, Manifest};

/// The largest bundle registered.
pub const MAX_BUNDLE: usize = 5 * 1024 * 1024;
/// The most bytes a bundle unpacks to.
pub const MAX_UNPACKED: u64 = 64 * 1024 * 1024;
/// The most files a bundle holds.
pub const MAX_FILES: usize = 1000;

/// A bundle's files: each path in the bundle and its bytes.
pub type BundleFiles = Vec<(String, Vec<u8>)>;

/// Why a bundle is not registered, or a script not found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScriptError {
    Invalid(String),
    NotFound(String),
    /// A version not above the one registered.
    Conflict(String),
    Io(String),
}

/// A registered script.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub id: String,
    pub name: String,
    pub version: String,
    pub created: String,
    pub app_version_strategy: String,
    #[serde(default)]
    pub major_app_version: Option<String>,
    #[serde(default)]
    pub minor_app_version: Option<String>,
    pub entry: EntryPoint,
}

/// The registry.
pub struct Scripts {
    dir: PathBuf,
    lock: Mutex<()>,
}

/// Whether `name` is a capability name the description allows.
pub fn valid_name(name: &str) -> bool {
    (3..=255).contains(&name.len())
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'/'))
        && !name.starts_with('/')
        && !name.ends_with('/')
        && !name.contains("//")
}

/// `x.y.z`, each 0 to 99.
pub fn parse_version(v: &str) -> Option<[u8; 3]> {
    let parts: Vec<&str> = v.split('.').collect();
    if parts.len() != 3 {
        return None;
    }
    let mut out = [0u8; 3];
    for (i, p) in parts.iter().enumerate() {
        if p.is_empty() || p.len() > 2 || !p.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        out[i] = p.parse().ok()?;
    }
    Some(out)
}

fn version_text(v: &Option<serde_json::Value>) -> Option<String> {
    match v {
        None | Some(serde_json::Value::Null) => None,
        Some(serde_json::Value::String(s)) => Some(s.clone()),
        Some(other) => Some(other.to_string()),
    }
}

/// The strategy and versions, checked.
pub fn strategy(
    strategy: Option<&str>,
    major: Option<String>,
    minor: Option<String>,
) -> Result<(String, Option<String>, Option<String>), String> {
    let s = strategy.unwrap_or("latest_version");
    let number = |v: &Option<String>| v.as_deref().is_some_and(|t| t.parse::<u32>().is_ok());
    match s {
        "latest_version" => Ok((s.into(), None, None)),
        "fixed_major_version" if number(&major) => Ok((s.into(), major, None)),
        "fixed_major_and_minor_version" if number(&major) && number(&minor) => {
            Ok((s.into(), major, minor))
        }
        "fixed_major_version" => Err("fixed_major_version needs majorAppVersion".into()),
        "fixed_major_and_minor_version" => {
            Err("fixed_major_and_minor_version needs majorAppVersion and minorAppVersion".into())
        }
        other => Err(format!(
            "appVersionStrategy {other:?} is not latest_version, fixed_major_version or \
             fixed_major_and_minor_version"
        )),
    }
}

/// A bundle's files by their path, `manifest.json` checked.
pub fn read_bundle(zip: &[u8]) -> Result<(Manifest, EntryPoint, BundleFiles), String> {
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(zip))
        .map_err(|e| format!("the bundle is not a ZIP file: {e}"))?;
    if archive.len() > MAX_FILES {
        return Err(format!("the bundle holds more than {MAX_FILES} files"));
    }
    let mut files = Vec::new();
    let mut total = 0u64;
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("the bundle's entry {i}: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        let name = entry
            .name()
            .map_err(|e| format!("the bundle's entry {i}: {e}"))?
            .replace('\\', "/");
        if !paged_jobs::spec::plain_relative(&name) {
            return Err(format!(
                "the bundle's entry {name:?} is not a plain relative path"
            ));
        }
        total += entry.size();
        if total > MAX_UNPACKED {
            return Err(format!(
                "the bundle unpacks to more than {MAX_UNPACKED} bytes"
            ));
        }
        let mut bytes = Vec::new();
        (&mut entry)
            .take(MAX_UNPACKED)
            .read_to_end(&mut bytes)
            .map_err(|e| format!("the bundle's entry {name:?}: {e}"))?;
        files.push((name, bytes));
    }
    // The manifest at the root, or in the one folder the ZIP was made of.
    let manifest_at = files
        .iter()
        .map(|(n, _)| n.as_str())
        .filter(|n| {
            *n == "manifest.json" || n.matches('/').count() == 1 && n.ends_with("/manifest.json")
        })
        .min_by_key(|n| n.len())
        .map(str::to_string)
        .ok_or("the bundle has no manifest.json")?;
    let root = manifest_at.trim_end_matches("manifest.json").to_string();
    let files: BundleFiles = files
        .into_iter()
        .filter_map(|(n, b)| n.strip_prefix(&root).map(|n| (n.to_string(), b)))
        .collect();
    let manifest_bytes = &files
        .iter()
        .find(|(n, _)| n == "manifest.json")
        .expect("the manifest")
        .1;
    let manifest: Manifest =
        serde_json::from_slice(manifest_bytes).map_err(|e| format!("manifest.json: {e}"))?;
    let entry = check_manifest(&manifest)?;
    if !files.iter().any(|(n, _)| *n == entry.path) {
        return Err(format!(
            "manifest.json: the entry point {:?} is not in the bundle",
            entry.path
        ));
    }
    Ok((manifest, entry, files))
}

/// The manifest's entry point, the manifest checked.
pub fn check_manifest(m: &Manifest) -> Result<EntryPoint, String> {
    if m.manifest_version != "1.0.0" {
        return Err("manifest.json: manifestVersion is 1.0.0".into());
    }
    if !valid_name(&m.name) {
        return Err(format!(
            "manifest.json: the name {:?} is not 3 to 255 characters of A-Z a-z 0-9 - _ . / \
             (the slash only between segments)",
            m.name
        ));
    }
    if parse_version(&m.version).is_none() {
        return Err(format!(
            "manifest.json: the version {:?} is not x.y.z, each 0 to 99",
            m.version
        ));
    }
    if m.host.app != "indesign" {
        return Err("manifest.json: host.app is indesign".into());
    }
    strategy(
        m.host.app_version_strategy.as_deref(),
        version_text(&m.host.major_app_version),
        version_text(&m.host.minor_app_version),
    )
    .map_err(|e| format!("manifest.json: {e}"))?;
    if m.api_entry_points.len() > 1 {
        return Err("manifest.json: one entry point of type capability at most".into());
    }
    let entry = m.api_entry_points.first().cloned().unwrap_or(EntryPoint {
        kind: "capability".into(),
        path: "script.js".into(),
        language: "extendscript".into(),
    });
    if entry.kind != "capability" {
        return Err(format!(
            "manifest.json: the entry point's type {:?} is not capability",
            entry.kind
        ));
    }
    let path = entry.path.replace('\\', "/");
    let path = path.trim_start_matches("./");
    if !paged_jobs::spec::plain_relative(path) {
        return Err(format!(
            "manifest.json: the entry point's path {:?} is not a path in the bundle",
            entry.path
        ));
    }
    match entry.language.to_ascii_lowercase().as_str() {
        "extendscript" | "javascript" | "uxp" | "uxpscript" => {}
        other => {
            return Err(format!(
                "manifest.json: the language {other:?} is not extendscript, javascript or uxpscript"
            ))
        }
    }
    Ok(EntryPoint {
        path: path.to_string(),
        language: entry.language.to_ascii_lowercase(),
        ..entry
    })
}

/// A multipart body's part `name`, as `curl -F name=@file` sends it.
pub fn multipart_part<'a>(content_type: &str, body: &'a [u8], name: &str) -> Option<&'a [u8]> {
    let boundary = content_type.split(';').map(str::trim).find_map(|p| {
        p.strip_prefix("boundary=")
            .map(|b| b.trim_matches('"').to_string())
    })?;
    let delimiter = format!("--{boundary}");
    let d = delimiter.as_bytes();
    let mut at = find(body, d, 0)?;
    loop {
        let start = at + d.len();
        if body.get(start..start + 2) == Some(b"--") {
            return None;
        }
        let headers_end = find(body, b"\r\n\r\n", start)?;
        let headers = String::from_utf8_lossy(&body[start..headers_end]).to_ascii_lowercase();
        let content = headers_end + 4;
        let next = find(body, d, content)?;
        // The part ends with the CRLF before the next delimiter.
        let end = next.checked_sub(2).filter(|e| *e >= content)?;
        let named = headers.lines().any(|l| {
            l.starts_with("content-disposition:")
                && (l.contains(&format!("name=\"{name}\"")) || l.contains(&format!("name={name};")))
        });
        if named {
            return Some(&body[content..end]);
        }
        at = next;
    }
}

fn find(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if from > hay.len() || needle.is_empty() {
        return None;
    }
    hay[from..]
        .windows(needle.len())
        .position(|w| w == needle)
        .map(|p| p + from)
}

impl Scripts {
    /// The registry below `store`.
    pub fn open(store: &Path) -> Result<Scripts, String> {
        let dir = store.join("ids-cloud").join("scripts");
        std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        Ok(Scripts {
            dir,
            lock: Mutex::new(()),
        })
    }

    fn guard(&self) -> std::sync::MutexGuard<'_, ()> {
        self.lock.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn records(&self) -> Vec<Record> {
        let mut out = Vec::new();
        let Ok(entries) = std::fs::read_dir(&self.dir) else {
            return out;
        };
        for e in entries.flatten() {
            let path = e.path().join("record.json");
            if let Some(r) = std::fs::read(&path)
                .ok()
                .and_then(|b| serde_json::from_slice::<Record>(&b).ok())
            {
                out.push(r);
            }
        }
        out.sort_by(|a, b| a.created.cmp(&b.created).then(a.name.cmp(&b.name)));
        out
    }

    /// Every script, the oldest first.
    pub fn list(&self) -> Vec<Record> {
        let _g = self.guard();
        self.records()
    }

    /// The script named `name`.
    pub fn get(&self, name: &str) -> Option<Record> {
        let _g = self.guard();
        self.records().into_iter().find(|r| r.name == name)
    }

    /// The script `id` named `name` (as its URL names it) and its bundle's
    /// files.
    pub fn bundle(&self, id: &str, name: &str) -> Result<(Record, BundleFiles), ScriptError> {
        let _g = self.guard();
        let record = self
            .records()
            .into_iter()
            .find(|r| r.id == id && r.name == name)
            .ok_or_else(|| ScriptError::NotFound(format!("no script {id}/{name}")))?;
        let zip = std::fs::read(self.dir.join(&record.id).join("bundle.zip"))
            .map_err(|e| ScriptError::Io(e.to_string()))?;
        let (_, _, files) = read_bundle(&zip).map_err(ScriptError::Io)?;
        Ok((record, files))
    }

    /// The bundle of the script `id`, as it was registered.
    pub fn zip(&self, id: &str) -> Option<Vec<u8>> {
        let _g = self.guard();
        let record = self.records().into_iter().find(|r| r.id == id)?;
        std::fs::read(self.dir.join(&record.id).join("bundle.zip")).ok()
    }

    /// Register a bundle.
    pub fn register(&self, zip: &[u8], now: &str) -> Result<Record, ScriptError> {
        if zip.len() > MAX_BUNDLE {
            return Err(ScriptError::Invalid(format!(
                "the bundle is larger than {MAX_BUNDLE} bytes"
            )));
        }
        let (manifest, entry, _) = read_bundle(zip).map_err(ScriptError::Invalid)?;
        let (strategy, major, minor) = strategy(
            manifest.host.app_version_strategy.as_deref(),
            version_text(&manifest.host.major_app_version),
            version_text(&manifest.host.minor_app_version),
        )
        .map_err(ScriptError::Invalid)?;
        let _g = self.guard();
        let existing = self.records().into_iter().find(|r| r.name == manifest.name);
        let id = match &existing {
            Some(r) => {
                let (old, new) = (parse_version(&r.version), parse_version(&manifest.version));
                if new <= old {
                    return Err(ScriptError::Conflict(format!(
                        "{} is registered at version {}: register a higher version",
                        r.name, r.version
                    )));
                }
                r.id.clone()
            }
            None => {
                let b = paged_jobs::random_bytes::<8>();
                b.iter().map(|x| format!("{x:02x}")).collect()
            }
        };
        let record = Record {
            id: id.clone(),
            name: manifest.name.clone(),
            version: manifest.version.clone(),
            created: now.to_string(),
            app_version_strategy: strategy,
            major_app_version: major,
            minor_app_version: minor,
            entry,
        };
        let dir = self.dir.join(&id);
        std::fs::create_dir_all(&dir).map_err(|e| ScriptError::Io(e.to_string()))?;
        std::fs::write(dir.join("bundle.zip"), zip).map_err(|e| ScriptError::Io(e.to_string()))?;
        std::fs::write(
            dir.join("record.json"),
            serde_json::to_vec_pretty(&record).unwrap_or_default(),
        )
        .map_err(|e| ScriptError::Io(e.to_string()))?;
        Ok(record)
    }

    /// Remove the script `name`.
    pub fn delete(&self, name: &str) -> Result<(), ScriptError> {
        let _g = self.guard();
        let record = self
            .records()
            .into_iter()
            .find(|r| r.name == name)
            .ok_or_else(|| ScriptError::NotFound(format!("no script {name}")))?;
        std::fs::remove_dir_all(self.dir.join(&record.id))
            .map_err(|e| ScriptError::Io(e.to_string()))
    }

    /// Set the script's app version strategy.
    pub fn set_app_version(
        &self,
        name: &str,
        strategy_name: &str,
        major: Option<String>,
        minor: Option<String>,
    ) -> Result<Record, ScriptError> {
        let (s, major, minor) =
            strategy(Some(strategy_name), major, minor).map_err(ScriptError::Invalid)?;
        let _g = self.guard();
        let mut record = self
            .records()
            .into_iter()
            .find(|r| r.name == name)
            .ok_or_else(|| ScriptError::NotFound(format!("no script {name}")))?;
        record.app_version_strategy = s;
        record.major_app_version = major;
        record.minor_app_version = minor;
        std::fs::write(
            self.dir.join(&record.id).join("record.json"),
            serde_json::to_vec_pretty(&record).unwrap_or_default(),
        )
        .map_err(|e| ScriptError::Io(e.to_string()))?;
        Ok(record)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_follow_the_rules() {
        for ok in [
            "my-script",
            "export_to_idml",
            "Rendition.v1",
            "a/b/c",
            "x.y/z",
        ] {
            assert!(valid_name(ok), "{ok}");
        }
        for bad in [
            "ab",
            "my script",
            "a@b",
            "a#2",
            "a//b",
            "/ab",
            "ab/",
            "caf\u{e9}",
        ] {
            assert!(!valid_name(bad), "{bad}");
        }
    }

    #[test]
    fn versions_are_three_small_numbers() {
        assert_eq!(parse_version("1.0.2"), Some([1, 0, 2]));
        assert_eq!(parse_version("99.99.99"), Some([99, 99, 99]));
        for bad in ["1.0", "1.0.0.0", "100.0.0", "a.b.c", "1..0", "-1.0.0"] {
            assert_eq!(parse_version(bad), None, "{bad}");
        }
        assert!(parse_version("1.2.0") > parse_version("1.1.9"));
    }

    #[test]
    fn strategies_need_their_versions() {
        assert!(strategy(None, None, None).is_ok());
        assert!(strategy(Some("fixed_major_version"), None, None).is_err());
        assert!(strategy(Some("fixed_major_version"), Some("20".into()), None).is_ok());
        assert!(strategy(
            Some("fixed_major_and_minor_version"),
            Some("20".into()),
            None
        )
        .is_err());
        assert!(strategy(Some("newest"), None, None).is_err());
    }

    #[test]
    fn a_multipart_part_is_found() {
        let body = b"--XyZ\r\nContent-Disposition: form-data; name=\"other\"\r\n\r\nno\r\n--XyZ\r\nContent-Disposition: form-data; name=\"file\"; filename=\"b.zip\"\r\nContent-Type: application/zip\r\n\r\nPK\x03\x04data\r\n--XyZ--\r\n";
        let part = multipart_part("multipart/form-data; boundary=XyZ", body, "file");
        assert_eq!(part, Some(&b"PK\x03\x04data"[..]));
        assert_eq!(
            multipart_part("multipart/form-data; boundary=XyZ", body, "none"),
            None
        );
        assert_eq!(multipart_part("application/zip", body, "file"), None);
    }
}
