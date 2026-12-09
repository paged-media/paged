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

//! The census of many scripts (`paged.ids-census/1`): totals per source,
//! script counts by extension, language, host and feature, and each member's
//! document frequency (the scripts that use it, the repositories they come
//! from, and how many of them read, write or call it).
//!
//! The privacy rule follows the IDML census's (aggregate counts only, a
//! value kept only where several documents carry it): a member name is
//! published only when at least [`Rules::min_scripts`] scripts from at least
//! [`Rules::min_repositories`] repositories use it. Nothing else of a script
//! is kept: no snippet, path, identifier or comment. A file whose bytes an
//! earlier file already had is counted once, so a vendored copy is not
//! weighted twice; a script whose `#target` names another application is
//! left out.
//!
//! A script takes in what it `#include`s, transitively (engine ADR 1370): the
//! members an included file uses are the including script's too, in its row
//! and in the member counts, once per including script.

use std::collections::{BTreeMap, BTreeSet, HashSet};

use sha2::{Digest, Sha256};

use crate::sources::hex;
use crate::usage::Feature;
use crate::{analyse, Language, Method, ScriptReport};

/// When a member name may be published.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rules {
    pub min_scripts: usize,
    pub min_repositories: usize,
}

impl Rules {
    /// The rule of the committed census.
    pub const PUBLIC: Rules = Rules {
        min_scripts: 3,
        min_repositories: 2,
    };
    /// Every name: for a census that stays on the machine (`target/`).
    pub const LOCAL: Rules = Rules {
        min_scripts: 1,
        min_repositories: 1,
    };
}

#[derive(Debug, Clone, Default)]
struct MemberCount {
    scripts: usize,
    repos: BTreeSet<String>,
    get: usize,
    set: usize,
    call: usize,
}

/// Counts of one source (a repository, or a directory of the private lane).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SourceCount {
    pub name: String,
    pub commit: Option<String>,
    pub license: Option<String>,
    /// Files the globs selected.
    pub files: usize,
    /// Files counted as scripts (not duplicates, not another host's).
    pub scripts: usize,
    pub duplicates: usize,
    pub other_host: usize,
    pub parsed: usize,
    pub lexical: usize,
    pub jsxbin: usize,
}

/// A census in the making.
#[derive(Debug, Default)]
pub struct Census {
    sources: Vec<SourceCount>,
    seen: HashSet<[u8; 32]>,
    input: Vec<String>,
    by_extension: BTreeMap<String, usize>,
    by_language: BTreeMap<&'static str, usize>,
    by_host: BTreeMap<&'static str, usize>,
    by_method: BTreeMap<&'static str, usize>,
    features: BTreeMap<Feature, usize>,
    /// Each script and whether it uses ScriptUI (engine ADR 1359), its
    /// member names resolved with what it includes: kept to say how many
    /// scripts every member they use is
    /// served for. Published as the kept members' indices only.
    scripts: Vec<ScriptMembers>,
    /// The member names each source's scripts define (engine ADR 1359): a
    /// framework defines in one file what the scripts beside it use.
    defined: Vec<BTreeSet<String>>,
    /// Every file of each source by its path, a duplicate's too: the
    /// members it uses and what it includes (engine ADR 1370), for the
    /// scripts that include it. Never published.
    files: Vec<BTreeMap<String, FileUses>>,
}

/// What one file uses and includes (engine ADR 1370).
#[derive(Debug, Clone, Default)]
struct FileUses {
    get: BTreeSet<String>,
    set: BTreeSet<String>,
    call: BTreeSet<String>,
    include_files: Vec<String>,
    include_dirs: Vec<String>,
}

impl FileUses {
    fn of(report: &ScriptReport) -> FileUses {
        let keep =
            |names: &BTreeSet<String>| names.iter().filter(|n| reportable(n)).cloned().collect();
        FileUses {
            get: keep(&report.usage.get),
            set: keep(&report.usage.set),
            call: keep(&report.usage.call),
            include_files: report.include_files.clone(),
            include_dirs: report.include_dirs.clone(),
        }
    }
}

/// The member counts and the scripts' member sets with what each script
/// includes taken in (engine ADR 1370).
#[derive(Debug, Default)]
struct Resolved {
    members: BTreeMap<String, MemberCount>,
    scripts: Vec<ScriptMembers>,
}

/// How many `#include`s of the files read name a file of their source, and
/// how many name none (another source's, a missing or an absolute path).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Includes {
    pub followed: usize,
    pub unresolved: usize,
}

/// `rel` joined onto the folder `base`, `.` and `..` resolved; `None` when
/// it climbs above the source's root.
fn join(base: &str, rel: &str) -> Option<String> {
    let mut parts: Vec<&str> = base.split('/').filter(|p| !p.is_empty()).collect();
    for p in rel.split('/') {
        match p {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            p => parts.push(p),
        }
    }
    Some(parts.join("/"))
}

/// The file of `files` that `#include spec` in the file `from` names:
/// beside `from`, then in each `#includepath` folder (relative to `from`);
/// a name's case ignored, as the Mac's file system ignores it.
fn resolve_include(
    files: &BTreeMap<String, FileUses>,
    from: &str,
    spec: &str,
    dirs: &[String],
) -> Option<String> {
    let absolute =
        |p: &str| p.is_empty() || p.starts_with('/') || p.starts_with('~') || p.contains(':');
    let spec = spec.replace('\\', "/");
    if absolute(&spec) {
        return None;
    }
    let base = from.rsplit_once('/').map_or("", |(d, _)| d);
    let mut tries = vec![join(base, &spec)];
    for d in dirs {
        let d = d.replace('\\', "/");
        if !absolute(&d) {
            tries.push(join(base, &d).and_then(|folder| join(&folder, &spec)));
        }
    }
    tries.into_iter().flatten().find_map(|t| {
        if files.contains_key(&t) {
            return Some(t);
        }
        files.keys().find(|k| k.eq_ignore_ascii_case(&t)).cloned()
    })
}

/// One script's member set (engine ADR 1359): its reportable member names
/// (those a script of its source defines are left out of its row), and
/// whether it uses ScriptUI (`Window`, `ScriptUI`) or is compiled
/// (`jsxbin`), which no compatible runtime runs.
#[derive(Debug, Clone, Default, PartialEq, Eq, PartialOrd, Ord)]
struct ScriptMembers {
    /// The source the script belongs to and its path there (never
    /// published).
    source: usize,
    rel: String,
    names: BTreeSet<String>,
    script_ui: bool,
    jsxbin: bool,
}

/// A member name the census reports: an identifier, not a computed key.
fn reportable(name: &str) -> bool {
    let mut chars = name.chars();
    name.len() <= 64
        && chars
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic() || c == '_' || c == '$')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
}

impl Census {
    pub fn new() -> Census {
        Census::default()
    }

    /// Starts a source; the files added next belong to it.
    pub fn source(&mut self, name: &str, commit: Option<&str>, license: Option<&str>) {
        self.sources.push(SourceCount {
            name: name.to_owned(),
            commit: commit.map(str::to_owned),
            license: license.map(str::to_owned),
            ..SourceCount::default()
        });
    }

    /// Adds one library file of the current source (engine ADR 1370): the
    /// names it defines leave the rows of the source's scripts, as a
    /// script's own definitions do; it is no script of its own.
    pub fn define(&mut self, rel: &str, bytes: &[u8]) {
        let digest: [u8; 32] = Sha256::digest(bytes).into();
        let source = self.sources.last().expect("a source before its files");
        self.input
            .push(format!("{}\t{}\t{}\n", source.name, rel, hex(&digest)));
        let report = analyse("jsx", bytes);
        let source_index = self.sources.len() - 1;
        self.file(source_index, rel, &report);
        self.defined[source_index].extend(report.usage.defined.iter().cloned());
    }

    /// Records what the file `rel` of source `source` uses and includes.
    fn file(&mut self, source: usize, rel: &str, report: &ScriptReport) {
        if self.defined.len() <= source {
            self.defined.resize_with(source + 1, BTreeSet::new);
        }
        if self.files.len() <= source {
            self.files.resize_with(source + 1, BTreeMap::new);
        }
        self.files[source].insert(rel.replace('\\', "/"), FileUses::of(report));
    }

    /// Adds one file of the current source.
    pub fn add(&mut self, rel: &str, extension: &str, bytes: &[u8]) {
        let digest: [u8; 32] = Sha256::digest(bytes).into();
        let source = self.sources.last().expect("a source before its files");
        self.input
            .push(format!("{}\t{}\t{}\n", source.name, rel, hex(&digest)));
        let report = analyse(extension, bytes);
        let source_index = self.sources.len() - 1;
        // A duplicate's uses too: a script may include it by its own path.
        self.file(source_index, rel, &report);
        let source = &mut self.sources[source_index];
        source.files += 1;
        if !self.seen.insert(digest) {
            source.duplicates += 1;
            return;
        }
        // A local aid; the census itself keeps no path.
        if std::env::var_os("PAGED_IDS_CENSUS_DEBUG").is_some() {
            eprintln!(
                "{}\t{}\t{}\t{}\t{}",
                source.name,
                rel,
                report.method.name(),
                report.host.name(),
                report.parse_error.as_deref().unwrap_or("")
            );
        }
        *self.by_host.entry(report.host.name()).or_default() += 1;
        if !report.host.is_indesign() {
            source.other_host += 1;
            return;
        }
        source.scripts += 1;
        match report.method {
            Method::Parsed => source.parsed += 1,
            Method::Lexical => source.lexical += 1,
            Method::Jsxbin => source.jsxbin += 1,
        }
        *self
            .by_extension
            .entry(report.extension.clone())
            .or_default() += 1;
        *self.by_language.entry(report.language.name()).or_default() += 1;
        *self.by_method.entry(report.method.name()).or_default() += 1;
        for f in &report.usage.flags {
            *self.features.entry(*f).or_default() += 1;
        }
        let u = &report.usage;
        self.defined[source_index].extend(u.defined.iter().cloned());
        self.scripts.push(ScriptMembers {
            source: source_index,
            rel: rel.replace('\\', "/"),
            script_ui: u.flags.contains(&Feature::ScriptUi),
            jsxbin: report.method == Method::Jsxbin,
            ..ScriptMembers::default()
        });
    }

    /// Each script's members with those of the files it includes,
    /// transitively, and the member counts over those sets: a member counts
    /// once for each script that uses it, itself or through what it
    /// includes (engine ADRs 1344, 1370).
    fn resolved(&self) -> Resolved {
        let mut r = Resolved::default();
        for s in &self.scripts {
            let files = &self.files[s.source];
            let mut uses = FileUses::default();
            let mut seen: BTreeSet<String> = BTreeSet::new();
            let mut stack = vec![s.rel.clone()];
            while let Some(rel) = stack.pop() {
                if !seen.insert(rel.clone()) {
                    continue;
                }
                let Some(f) = files.get(&rel) else { continue };
                uses.get.extend(f.get.iter().cloned());
                uses.set.extend(f.set.iter().cloned());
                uses.call.extend(f.call.iter().cloned());
                stack.extend(
                    f.include_files
                        .iter()
                        .filter_map(|i| resolve_include(files, &rel, i, &f.include_dirs)),
                );
            }
            let names: BTreeSet<String> = uses
                .get
                .iter()
                .chain(&uses.set)
                .chain(&uses.call)
                .cloned()
                .collect();
            let repo = &self.sources[s.source].name;
            for name in &names {
                let m = r.members.entry(name.clone()).or_default();
                m.scripts += 1;
                m.repos.insert(repo.clone());
                m.get += usize::from(uses.get.contains(name));
                m.set += usize::from(uses.set.contains(name));
                m.call += usize::from(uses.call.contains(name));
            }
            r.scripts.push(ScriptMembers { names, ..s.clone() });
        }
        r
    }

    /// The `#include`s of every file read: followed to a file of their
    /// source, or not found there.
    pub fn includes(&self) -> Includes {
        let mut n = Includes::default();
        for files in &self.files {
            for (rel, f) in files {
                for i in &f.include_files {
                    if resolve_include(files, rel, i, &f.include_dirs).is_some() {
                        n.followed += 1;
                    } else {
                        n.unresolved += 1;
                    }
                }
            }
        }
        n
    }

    /// The sha256 of the input set: every file's source, path and content
    /// hash, sorted. It changes when any input byte does.
    pub fn input_sha256(&self) -> String {
        let mut lines = self.input.clone();
        lines.sort();
        let mut h = Sha256::new();
        for l in &lines {
            h.update(l.as_bytes());
        }
        hex(&h.finalize())
    }

    pub fn sources(&self) -> &[SourceCount] {
        &self.sources
    }

    /// Scripts counted (all sources).
    pub fn scripts(&self) -> usize {
        self.sources.iter().map(|s| s.scripts).sum()
    }

    pub fn method_count(&self, m: Method) -> usize {
        self.by_method.get(m.name()).copied().unwrap_or(0)
    }

    pub fn language_count(&self, l: Language) -> usize {
        self.by_language.get(l.name()).copied().unwrap_or(0)
    }

    pub fn feature_count(&self, f: Feature) -> usize {
        self.features.get(&f).copied().unwrap_or(0)
    }

    fn kept(
        members: &BTreeMap<String, MemberCount>,
        rules: Rules,
    ) -> impl Iterator<Item = (&String, &MemberCount)> {
        members.iter().filter(move |(_, m)| {
            m.scripts >= rules.min_scripts && m.repos.len() >= rules.min_repositories
        })
    }

    /// The `n` members most scripts use that the rules publish, as (name,
    /// scripts, repositories).
    pub fn top(&self, rules: Rules, n: usize) -> Vec<(String, usize, usize)> {
        let resolved = self.resolved();
        let mut all: Vec<_> = Census::kept(&resolved.members, rules)
            .map(|(k, m)| (k.clone(), m.scripts, m.repos.len()))
            .collect();
        all.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        all.truncate(n);
        all
    }

    /// The census as `paged.ids-census/1` JSON, deterministic: no date, no
    /// machine path; members one per line, by name.
    pub fn to_json(&self, rules: Rules, sources_file: &str, sources_sha256: &str) -> String {
        let q = |s: &str| serde_json::to_string(s).expect("string");
        let map = |m: &BTreeMap<&'static str, usize>| {
            let parts: Vec<String> = m.iter().map(|(k, v)| format!("{}: {v}", q(k))).collect();
            format!("{{{}}}", parts.join(", "))
        };
        let files: usize = self.sources.iter().map(|s| s.files).sum();
        let duplicates: usize = self.sources.iter().map(|s| s.duplicates).sum();
        let other: usize = self.sources.iter().map(|s| s.other_host).sum();
        let resolved = self.resolved();
        let kept = Census::kept(&resolved.members, rules).count();
        let includes = self.includes();
        let mut o = String::new();
        o.push_str("{\n  \"schema\": \"paged.ids-census/1\",\n");
        o.push_str(&format!(
            "  \"input\": {{\"sources\": {}, \"sourcesSha256\": {}, \"inputSha256\": {}}},\n",
            q(sources_file),
            q(sources_sha256),
            q(&self.input_sha256())
        ));
        o.push_str(&format!(
            "  \"rules\": {{\"minScripts\": {}, \"minRepositories\": {}, \
             \"duplicates\": \"a file whose bytes an earlier file had is counted once\", \
             \"hosts\": \"a script whose #target names another application is left out\", \
             \"members\": \"identifier names only, with counts; no snippet, path, script identifier or comment\", \
             \"includes\": \"a script takes in the members of the files it #includes, transitively: in its row and in the counts, once per including script\"}},\n",
            rules.min_scripts, rules.min_repositories
        ));
        o.push_str(&format!(
            "  \"totals\": {{\"sources\": {}, \"files\": {files}, \"duplicates\": {duplicates}, \"otherHost\": {other}, \
             \"scripts\": {}, \"parsed\": {}, \"lexical\": {}, \"jsxbin\": {}, \"membersSeen\": {}, \"membersKept\": {kept}, \
             \"includesFollowed\": {}, \"includesUnresolved\": {}}},\n",
            self.sources.len(),
            self.scripts(),
            self.method_count(Method::Parsed),
            self.method_count(Method::Lexical),
            self.method_count(Method::Jsxbin),
            resolved.members.len(),
            includes.followed,
            includes.unresolved,
        ));
        let parts: Vec<String> = self
            .by_extension
            .iter()
            .map(|(k, v)| format!("{}: {v}", q(k)))
            .collect();
        o.push_str(&format!("  \"byExtension\": {{{}}},\n", parts.join(", ")));
        o.push_str(&format!("  \"byLanguage\": {},\n", map(&self.by_language)));
        o.push_str(&format!("  \"byHost\": {},\n", map(&self.by_host)));
        let feats: Vec<String> = Feature::ALL
            .iter()
            .map(|f| format!("{}: {}", q(f.name()), self.feature_count(*f)))
            .collect();
        o.push_str(&format!("  \"features\": {{{}}},\n", feats.join(", ")));
        o.push_str("  \"sources\": [\n");
        let rows: Vec<String> = self
            .sources
            .iter()
            .map(|s| {
                let opt = |v: &Option<String>| v.as_deref().map(q).unwrap_or_else(|| "null".into());
                format!(
                    "    {{\"name\": {}, \"commit\": {}, \"license\": {}, \"files\": {}, \"scripts\": {}, \
                     \"duplicates\": {}, \"otherHost\": {}, \"parsed\": {}, \"lexical\": {}, \"jsxbin\": {}}}",
                    q(&s.name),
                    opt(&s.commit),
                    opt(&s.license),
                    s.files,
                    s.scripts,
                    s.duplicates,
                    s.other_host,
                    s.parsed,
                    s.lexical,
                    s.jsxbin
                )
            })
            .collect();
        o.push_str(&rows.join(",\n"));
        o.push_str("\n  ],\n  \"members\": {\n");
        let rows: Vec<String> = Census::kept(&resolved.members, rules)
            .map(|(k, m)| {
                format!(
                    "    {}: {{\"scripts\": {}, \"repos\": {}, \"get\": {}, \"set\": {}, \"call\": {}}}",
                    q(k),
                    m.scripts,
                    m.repos.len(),
                    m.get,
                    m.set,
                    m.call
                )
            })
            .collect();
        o.push_str(&rows.join(",\n"));
        o.push_str("\n  },\n");
        o.push_str(&self.scripts_json(&resolved, rules));
        o.push_str("}\n");
        o
    }

    /// Engine ADR 1359 — every script's member set as indices into the kept
    /// members (by name), with its ScriptUI and jsxbin marks: one row per
    /// script, the rows sorted, so neither a path nor the order of the
    /// sources is kept. A member the rules do not publish is left out of
    /// its row, as it is out of `members`, and so is a member a script of
    /// the same source defines (a function assigned to it, an object
    /// literal's method or key): the script's own, not the object model's.
    fn scripts_json(&self, resolved: &Resolved, rules: Rules) -> String {
        let kept: BTreeMap<&str, usize> = Census::kept(&resolved.members, rules)
            .enumerate()
            .map(|(i, (k, _))| (k.as_str(), i))
            .collect();
        let mut rows: Vec<(Vec<usize>, bool, bool)> = resolved
            .scripts
            .iter()
            .map(|s| {
                let defined = self.defined.get(s.source);
                let idx: Vec<usize> = s
                    .names
                    .iter()
                    .filter(|n| !defined.is_some_and(|d| d.contains(*n)))
                    .filter_map(|n| kept.get(n.as_str()).copied())
                    .collect();
                (idx, s.script_ui, s.jsxbin)
            })
            .collect();
        rows.sort();
        let lines: Vec<String> = rows
            .iter()
            .map(|(idx, ui, bin)| {
                let list: Vec<String> = idx.iter().map(usize::to_string).collect();
                let mut marks = String::new();
                if *ui {
                    marks.push_str(", \"scriptUI\": true");
                }
                if *bin {
                    marks.push_str(", \"jsxbin\": true");
                }
                format!("    {{\"m\": [{}]{marks}}}", list.join(","))
            })
            .collect();
        format!(
            "  \"scripts\": {{\"about\": \"one row per script, sorted: the indices of the members it uses \
             in `members` (by name), what it includes taken in, but those a script of its source defines, and whether it uses \
             ScriptUI or is compiled; no path, order or identifier of a script\", \"rows\": [\n{}\n  ]}}\n",
            lines.join(",\n")
        )
    }
}

/// A census with each directory under `root` as one source: the private
/// lane, where a directory stands for a project as a repository does.
pub fn of_children(root: &std::path::Path) -> Result<Census, String> {
    let mut c = Census::new();
    let mut dirs: Vec<std::path::PathBuf> = std::fs::read_dir(root)
        .map_err(|e| format!("{}: {e}", root.display()))?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    dirs.sort();
    for d in &dirs {
        let name = d
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        add_dir(&mut c, &name, d);
    }
    Ok(c)
}

/// Adds every script file under `dir` as one source.
pub fn add_dir(census: &mut Census, name: &str, dir: &std::path::Path) {
    census.source(name, None, None);
    let globs: Vec<String> = crate::sources::DEFAULT_INCLUDE
        .iter()
        .map(|s| s.to_string())
        .collect();
    for (rel, path) in crate::sources::files(dir, &globs, &[]) {
        let Ok(bytes) = std::fs::read(&path) else {
            continue;
        };
        if let Some(ext) = crate::is_script(&rel) {
            census.add(&rel, &ext, &bytes);
        } else if crate::is_library(&rel) {
            census.define(&rel, &bytes);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_needs_three_scripts_from_two_repositories() {
        let mut c = Census::new();
        c.source("a", None, None);
        c.add("1.jsx", "jsx", b"x.onlyHere; x.shared; x.rare;");
        c.add("2.jsx", "jsx", b"x.onlyHere(); x.shared = 1;");
        c.add("3.jsx", "jsx", b"x.onlyHere = 2;");
        c.add("4.jsx", "jsx", b"x.onlyHere = 2;");
        c.add("5.jsx", "jsx", b"x.onlyHere += 2;");
        c.source("b", None, None);
        c.add("6.jsx", "jsx", b"x.shared(); x.rare;");
        let kept: Vec<String> = c.top(Rules::PUBLIC, 10).into_iter().map(|t| t.0).collect();
        assert_eq!(kept, ["shared"]);
        // 4.jsx repeats 3.jsx byte for byte: counted once.
        assert_eq!(c.sources()[0].duplicates, 1);
        assert_eq!(c.top(Rules::LOCAL, 10).len(), 3);
        let json = c.to_json(Rules::PUBLIC, "-", "-");
        assert!(json.contains(
            "\"shared\": {\"scripts\": 3, \"repos\": 2, \"get\": 1, \"set\": 1, \"call\": 1}"
        ));
        assert!(!json.contains("onlyHere") && !json.contains("rare") && !json.contains("1.jsx"));
        // One row per script (the duplicate counted once), the kept member
        // by its index, the rest left out.
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        let rows = v["scripts"]["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 5);
        let with_shared = rows
            .iter()
            .filter(|r| r["m"] == serde_json::json!([0]))
            .count();
        assert_eq!(with_shared, 3);
        assert!(rows.iter().all(|r| r.get("scriptUI").is_none()));
    }

    /// Engine ADR 1370 — a `.jsxlib` library defines for its source's
    /// scripts (IdExtenso's `$$.unload` in an object literal) and is no
    /// script itself.
    #[test]
    fn a_library_defines_and_is_no_script() {
        let mut c = Census::new();
        c.source("a", None, None);
        c.define(
            "core/$$.Root.jsxlib",
            b"var api = { unload: function unload_b_B() { return 1; } };",
        );
        for n in 0..3 {
            c.add(
                &format!("{n}.jsx"),
                "jsx",
                format!("$$.unload(); app.quit(); // {n}").as_bytes(),
            );
        }
        c.source("b", None, None);
        c.add("x.jsx", "jsx", b"$$.unload(); app.quit();");
        let v: serde_json::Value =
            serde_json::from_str(&c.to_json(Rules::PUBLIC, "-", "-")).unwrap();
        let rows = v["scripts"]["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 4, "the library is no script");
        let members: Vec<&String> = v["members"].as_object().unwrap().keys().collect();
        let quit = members.iter().position(|m| *m == "quit").unwrap();
        let unload = members.iter().position(|m| *m == "unload").unwrap();
        // Source a's scripts use quit only; b, without the library, both.
        assert_eq!(
            rows.iter()
                .filter(|r| r["m"] == serde_json::json!([quit]))
                .count(),
            3
        );
        assert_eq!(
            rows.iter()
                .filter(|r| r["m"].as_array().unwrap().len() == 2
                    && r["m"]
                        .as_array()
                        .unwrap()
                        .contains(&serde_json::json!(unload)))
                .count(),
            1
        );
        assert!(crate::is_library("lib/$$.Root.JSXLIB") && !crate::is_library("a.jsxinc"));
    }

    /// Engine ADR 1370 — a script takes in what it includes, transitively
    /// (IdExtenso's scripts include `$$.jsxinc`, which includes the core
    /// libraries): their members are in its row and count once for it; a
    /// library's definitions still leave the row.
    #[test]
    fn a_script_takes_in_what_it_includes() {
        let mut c = Census::new();
        c.source("a", None, None);
        c.add("$$.jsxinc", "jsxinc", b"#include 'core/$$.Root.jsxlib'\n");
        c.define(
            "core/$$.Root.jsxlib",
            b"var api = { unload: function () { app.panels.add(); } };\n#include 'Env.jsxlib'\n",
        );
        c.define("core/Env.jsxlib", b"$.global.os = $.os.name;\n");
        c.add(
            "tests/T.jsx",
            "jsx",
            b"#include '../$$.jsxinc'\n#include '~/elsewhere.jsx'\n$$.unload(); app.quit();\n",
        );
        c.add(
            "tests/Lone.jsx",
            "jsx",
            b"#include '../CORE/env.JSXLIB'\napp.quit();\n",
        );
        let v: serde_json::Value =
            serde_json::from_str(&c.to_json(Rules::LOCAL, "-", "-")).unwrap();
        let members = v["members"].as_object().unwrap();
        let names: Vec<&String> = members.keys().collect();
        let count = |n: &str| members[n]["scripts"].as_u64().unwrap();
        // The jsxinc and T take in Root; all three take in Env.
        assert_eq!((count("panels"), count("name"), count("quit")), (2, 3, 2));
        assert_eq!(
            count("unload"),
            1,
            "the library's key defines, it is no use"
        );
        let row = |want: &[&str]| -> serde_json::Value {
            want.iter()
                .map(|w| names.iter().position(|n| n == w).unwrap())
                .collect()
        };
        let rows = v["scripts"]["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 3, "libraries are no scripts");
        for want in [
            &["add", "global", "name", "os", "panels"][..],
            &["add", "global", "name", "os", "panels", "quit"],
            &["global", "name", "os", "quit"],
        ] {
            assert!(
                rows.iter().any(|r| r["m"] == row(want)),
                "{want:?} in {rows:?}"
            );
        }
        assert_eq!(
            c.includes(),
            Includes {
                followed: 4,
                unresolved: 1
            }
        );
        assert_eq!(v["totals"]["includesFollowed"], 4);
    }

    #[test]
    fn a_member_its_source_defines_leaves_a_script_s_row() {
        let mut c = Census::new();
        for repo in ["a", "b"] {
            c.source(repo, None, None);
            c.add(
                "lib.jsx",
                "jsx",
                format!("$$.run = function () {{}}; // {repo}").as_bytes(),
            );
            c.add(
                "1.jsx",
                "jsx",
                format!("$$.run(); app.quit(); // {repo}").as_bytes(),
            );
            c.add(
                "2.jsx",
                "jsx",
                format!("$$.run(); app.quit(); // {repo}2").as_bytes(),
            );
        }
        let v: serde_json::Value =
            serde_json::from_str(&c.to_json(Rules::PUBLIC, "-", "-")).unwrap();
        let members: Vec<&String> = v["members"].as_object().unwrap().keys().collect();
        assert_eq!(members, ["quit", "run"], "both counted");
        let rows = v["scripts"]["rows"].as_array().unwrap();
        // quit is 0: the scripts' rows hold it alone; the libraries' are empty.
        assert_eq!(
            rows.iter()
                .filter(|r| r["m"] == serde_json::json!([0]))
                .count(),
            4
        );
        assert_eq!(
            rows.iter()
                .filter(|r| r["m"] == serde_json::json!([]))
                .count(),
            2
        );
    }

    #[test]
    fn a_script_row_marks_script_ui() {
        let mut c = Census::new();
        for (repo, files) in [("a", 2), ("b", 1)] {
            c.source(repo, None, None);
            for i in 0..files {
                c.add(
                    &format!("{i}.jsx"),
                    "jsx",
                    format!("var w = new Window('dialog'); w.show(); // {repo}{i}").as_bytes(),
                );
            }
        }
        let v: serde_json::Value =
            serde_json::from_str(&c.to_json(Rules::PUBLIC, "-", "-")).unwrap();
        let rows = v["scripts"]["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 3);
        assert!(rows
            .iter()
            .all(|r| r["scriptUI"] == true && r["m"] == serde_json::json!([0])));
    }
}
