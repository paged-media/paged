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

//! The public input set: `sources.toml` names openly licensed repositories
//! by URL, commit, SPDX licence and globs. They are fetched into a cache
//! outside the repository (`$PAGED_IDS_CENSUS_CACHE`, default
//! `$HOME/.paged-scratch/ids-census-cache`); only derived counts are
//! committed.

use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Deserialize;
use sha2::{Digest, Sha256};

/// OSI-approved licences a source may carry (SPDX identifiers).
pub const OSI_LICENSES: [&str; 14] = [
    "MIT",
    "BSD-2-Clause",
    "BSD-3-Clause",
    "Apache-2.0",
    "GPL-2.0",
    "GPL-3.0",
    "LGPL-2.1",
    "LGPL-3.0",
    "AGPL-3.0",
    "MPL-2.0",
    "EUPL-1.2",
    "ISC",
    "0BSD",
    "Zlib",
];

/// The globs a source without `include` reads: its scripts and the
/// libraries they include (`.jsxlib`, read for their definitions only).
pub const DEFAULT_INCLUDE: [&str; 6] = [
    "**/*.jsx",
    "**/*.jsxinc",
    "**/*.js",
    "**/*.idjs",
    "**/*.jsxbin",
    "**/*.jsxlib",
];

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SourcesFile {
    pub census: CensusSection,
    #[serde(rename = "source")]
    pub sources: Vec<Source>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CensusSection {
    /// Globs left out of every source: vendored libraries and generated code
    /// that are not scripts of their repository.
    #[serde(default)]
    pub exclude: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Source {
    /// `owner/repository`.
    pub name: String,
    pub url: String,
    /// The commit read, 40 hex digits.
    pub commit: String,
    /// The repository's licence, an SPDX identifier.
    pub license: String,
    #[serde(default)]
    pub include: Vec<String>,
    #[serde(default)]
    pub exclude: Vec<String>,
}

impl Source {
    /// The globs this source reads.
    pub fn includes(&self) -> Vec<String> {
        if self.include.is_empty() {
            DEFAULT_INCLUDE.iter().map(|s| s.to_string()).collect()
        } else {
            self.include.clone()
        }
    }
}

/// `sources.toml`, beside this crate's manifest.
pub fn sources_path() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("sources.toml")
}

/// Reads and checks a sources file; returns it with the sha256 of its bytes.
pub fn load(path: &Path) -> Result<(SourcesFile, String), String> {
    let bytes = std::fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let text = std::str::from_utf8(&bytes).map_err(|e| format!("{}: {e}", path.display()))?;
    let file: SourcesFile = toml::from_str(text).map_err(|e| format!("{}: {e}", path.display()))?;
    check(&file)?;
    Ok((file, hex(&Sha256::digest(&bytes))))
}

/// The rules every entry keeps: an OSI licence, a pinned commit, an https
/// URL that names the repository, unique names.
pub fn check(file: &SourcesFile) -> Result<(), String> {
    let mut names = std::collections::BTreeSet::new();
    for s in &file.sources {
        if !names.insert(s.name.as_str()) {
            return Err(format!("{}: listed twice", s.name));
        }
        if !OSI_LICENSES.contains(&s.license.as_str()) {
            return Err(format!(
                "{}: {} is not an OSI licence this census takes",
                s.name, s.license
            ));
        }
        if s.commit.len() != 40 || !s.commit.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(format!("{}: the commit must be 40 hex digits", s.name));
        }
        if s.url != format!("https://github.com/{}", s.name) {
            return Err(format!(
                "{}: the url must be https://github.com/{}",
                s.name, s.name
            ));
        }
    }
    Ok(())
}

/// Lower-case hex of a digest.
pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The cache the sources are fetched into.
pub fn cache_dir() -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os("PAGED_IDS_CENSUS_CACHE") {
        return Ok(PathBuf::from(dir));
    }
    let home = std::env::var_os("HOME").ok_or("neither PAGED_IDS_CENSUS_CACHE nor HOME is set")?;
    Ok(PathBuf::from(home).join(".paged-scratch/ids-census-cache"))
}

/// Where a source's commit is checked out in the cache.
pub fn checkout(cache: &Path, s: &Source) -> PathBuf {
    cache.join(s.name.replace('/', "__")).join(&s.commit)
}

/// Fetches a source's commit into the cache (a shallow fetch of that one
/// commit), unless it is there already. Returns whether it fetched.
pub fn fetch(cache: &Path, s: &Source) -> Result<bool, String> {
    let dir = checkout(cache, s);
    if dir.join(".paged-census-complete").is_file() {
        return Ok(false);
    }
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let git = |args: &[&str]| -> Result<(), String> {
        let out = Command::new("git")
            .arg("-C")
            .arg(&dir)
            .args(args)
            .output()
            .map_err(|e| format!("git: {e}"))?;
        if out.status.success() {
            Ok(())
        } else {
            Err(format!(
                "{}: git {}: {}",
                s.name,
                args.join(" "),
                String::from_utf8_lossy(&out.stderr).trim()
            ))
        }
    };
    git(&["init", "-q"])?;
    git(&["fetch", "-q", "--depth", "1", &s.url, &s.commit])?;
    git(&[
        "-c",
        "advice.detachedHead=false",
        "checkout",
        "-q",
        "FETCH_HEAD",
    ])?;
    std::fs::write(dir.join(".paged-census-complete"), &s.commit)
        .map_err(|e| format!("{}: {e}", dir.display()))?;
    Ok(true)
}

/// The files under `root` that one of `include` matches and none of
/// `exclude` does, as (path relative to `root` with `/`, absolute path),
/// sorted by the relative path. `.git` is never entered.
pub fn files(root: &Path, include: &[String], exclude: &[String]) -> Vec<(String, PathBuf)> {
    let inc: Vec<Glob> = include.iter().map(|g| Glob::new(g)).collect();
    let exc: Vec<Glob> = exclude.iter().map(|g| Glob::new(g)).collect();
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                if entry.file_name() != ".git" {
                    stack.push(path);
                }
            } else if kind.is_file() {
                let Ok(rel) = path.strip_prefix(root) else {
                    continue;
                };
                let rel = rel
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy())
                    .collect::<Vec<_>>()
                    .join("/");
                if inc.iter().any(|g| g.matches(&rel)) && !exc.iter().any(|g| g.matches(&rel)) {
                    out.push((rel, path));
                }
            }
        }
    }
    out.sort();
    out
}

/// A path glob, matched case-insensitively against a `/`-separated path:
/// `**/` is any number of directories, `**` anything, `*` anything but `/`,
/// `?` one character but `/`, `{a,b}` either.
pub struct Glob {
    alternatives: Vec<Vec<char>>,
}

impl Glob {
    pub fn new(pattern: &str) -> Glob {
        Glob {
            alternatives: expand(&pattern.to_lowercase())
                .into_iter()
                .map(|p| p.chars().collect())
                .collect(),
        }
    }

    pub fn matches(&self, path: &str) -> bool {
        let path: Vec<char> = path.to_lowercase().chars().collect();
        self.alternatives.iter().any(|p| glob_match(p, &path))
    }
}

/// Expands the first `{a,b}` group, recursively.
fn expand(p: &str) -> Vec<String> {
    let Some(open) = p.find('{') else {
        return vec![p.to_owned()];
    };
    let Some(close) = p[open..].find('}').map(|c| open + c) else {
        return vec![p.to_owned()];
    };
    p[open + 1..close]
        .split(',')
        .flat_map(|alt| expand(&format!("{}{}{}", &p[..open], alt, &p[close + 1..])))
        .collect()
}

fn glob_match(p: &[char], s: &[char]) -> bool {
    match p.first() {
        None => s.is_empty(),
        Some('*') if p.get(1) == Some(&'*') => {
            let rest = if p.get(2) == Some(&'/') {
                &p[3..]
            } else {
                &p[2..]
            };
            // `**/` also matches no directory at all.
            (0..=s.len()).any(|k| {
                (k == 0 || s[k - 1] == '/' || p.get(2) != Some(&'/')) && glob_match(rest, &s[k..])
            })
        }
        Some('*') => (0..=s.len())
            .take_while(|&k| k == 0 || s[k - 1] != '/')
            .any(|k| glob_match(&p[1..], &s[k..])),
        Some('?') => !s.is_empty() && s[0] != '/' && glob_match(&p[1..], &s[1..]),
        Some(c) => s.first() == Some(c) && glob_match(&p[1..], &s[1..]),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn globs() {
        let g = Glob::new("**/*.{jsx,jsxinc}");
        assert!(g.matches("a.jsx") && g.matches("lib/b/c.JSXINC") && !g.matches("a.js"));
        let g = Glob::new("src/**");
        assert!(g.matches("src/a/b.js") && !g.matches("lib/src.js"));
        let g = Glob::new("*/lib/*.js");
        assert!(g.matches("x/lib/a.js") && !g.matches("x/y/lib/a.js"));
        assert!(Glob::new("**/json2.js*").matches("deep/dir/json2.jsx"));
        assert!(
            Glob::new("a?c.jsx").matches("abc.jsx") && !Glob::new("a?c.jsx").matches("a/c.jsx")
        );
    }

    #[test]
    fn the_committed_sources_keep_the_rules() {
        let (file, sha) = load(&sources_path()).expect("sources.toml");
        assert_eq!(sha.len(), 64);
        assert!(file.sources.len() >= 15, "{} sources", file.sources.len());
    }
}
