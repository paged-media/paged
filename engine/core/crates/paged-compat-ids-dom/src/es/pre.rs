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

//! The preprocessor: a script and the files it includes become one source
//! the engine runs (a [`Unit`]), with a line map back to the files.
//!
//! - The directives (`#target`, `#targetengine`, `#strict`, `#script`,
//!   `#engine`, `#include`, `#includepath`, and their `//@` spellings) are
//!   read and their lines blanked.
//! - `#include "file"` is textual: the file's lines take the directive's
//!   place, wherever it stands (also in the middle of an expression). The
//!   file is looked up relative to the including file's folder, then along
//!   the `#includepath` folders, through the host's sandbox. A missing file
//!   is ExtendScript's error 48 (`IOError`, "File or folder does not
//!   exist") at the directive's line; an include that closes a cycle, or
//!   nests deeper than [`MAX_DEPTH`], its error 27 ("Stack overrun"), as
//!   InDesign reports both. A file included twice is included twice.
//! - Each file's ExtendScript syntax is rewritten ([`super::dialect`]),
//!   line for line, and the unit's completion value made ExtendScript's.
//!
//! Every line the engine runs maps to a file and a line of it
//! ([`Unit::origin`]), so errors, `$.line` and `$.fileName` name what the
//! script's author wrote.

use paged_host_api::{SandboxFs, VPath};

use super::path::{self, Folders};
use super::{dialect, Directive};
use crate::error::IdsError;

/// The deepest `#include` nesting.
pub const MAX_DEPTH: usize = 32;

/// A file a unit was made from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourceFile {
    /// Where it lives; `None` for script text a client sent.
    pub path: Option<VPath>,
    /// Its text as written (decoded).
    pub text: String,
}

/// A script ready to run: the source the engine evaluates and where each
/// of its lines comes from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Unit {
    pub source: String,
    pub directives: Vec<Directive>,
    /// The files, the unit's own first.
    pub files: Vec<SourceFile>,
    /// For each line of `source`, the file (an index into `files`) and its
    /// 1-based line there.
    pub lines: Vec<(u32, u32)>,
    /// The `#includepath` folders, in order.
    pub include_path: Vec<VPath>,
}

impl Unit {
    /// A source run as it is (a UXP script): each line its own.
    pub fn plain(text: &str, path: Option<VPath>) -> Unit {
        let text = text.strip_prefix('\u{feff}').unwrap_or(text);
        Unit {
            source: text.to_string(),
            directives: Vec::new(),
            files: vec![SourceFile {
                path,
                text: text.to_string(),
            }],
            lines: (1..=text.split('\n').count() as u32)
                .map(|l| (0, l))
                .collect(),
            include_path: Vec::new(),
        }
    }

    /// The file and line that line `line` (1-based) of `source` comes
    /// from; a line past the end maps to the unit's own last line.
    pub fn origin(&self, line: u32) -> (Option<&VPath>, u32) {
        let at = (line.max(1) as usize - 1).min(self.lines.len().saturating_sub(1));
        match self.lines.get(at) {
            Some(&(file, l)) => (self.files[file as usize].path.as_ref(), l),
            None => (self.files.first().and_then(|f| f.path.as_ref()), line),
        }
    }

    /// The text of the file a line of `source` comes from.
    pub fn file_text(&self, line: u32) -> &str {
        let at = (line.max(1) as usize - 1).min(self.lines.len().saturating_sub(1));
        let file = self.lines.get(at).map_or(0, |&(f, _)| f as usize);
        self.files.get(file).map_or("", |f| f.text.as_str())
    }
}

/// A script's bytes as text: UTF-16 with a byte-order mark, UTF-8 (a mark
/// dropped), else Windows-1252.
pub fn decode(bytes: &[u8]) -> String {
    if bytes.starts_with(&[0xFF, 0xFE]) || bytes.starts_with(&[0xFE, 0xFF]) {
        let (text, _, _) = encoding_rs::UTF_16LE.decode(bytes);
        return text.into_owned();
    }
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(_) => encoding_rs::WINDOWS_1252
            .decode_without_bom_handling(bytes)
            .0
            .into_owned(),
    }
}

/// The directive a line holds, as (name, argument).
fn directive(line: &str) -> Option<(String, String)> {
    let t = line.trim_start();
    let (body, at) = match t.strip_prefix('#') {
        Some(b) => (b, false),
        None => (t.strip_prefix("//@")?, true),
    };
    let end = body
        .find(|c: char| !c.is_ascii_alphabetic())
        .unwrap_or(body.len());
    let name = &body[..end];
    let known = matches!(
        name.to_ascii_lowercase().as_str(),
        "target" | "targetengine" | "include" | "includepath" | "script" | "strict" | "engine"
    );
    if name.is_empty() || (at && !known) {
        return None;
    }
    let arg = body[end..]
        .trim()
        .trim_end_matches(';')
        .trim()
        .trim_matches(|c| c == '"' || c == '\'')
        .to_string();
    Some((name.to_string(), arg))
}

fn parse_directive(name: String, arg: String) -> Directive {
    match name.to_ascii_lowercase().as_str() {
        "target" => Directive::Target(arg),
        "targetengine" => Directive::TargetEngine(arg),
        "include" => Directive::Include(arg),
        "includepath" => Directive::IncludePath(arg),
        _ => Directive::Other(name, arg),
    }
}

/// The error a directive raises, at its line.
fn at_line(code: &str, detail: &str, file: Option<&VPath>, line: u32) -> IdsError {
    let mut e = IdsError::of(code, "", "", detail, file.map(ToString::to_string));
    e.line = Some(line);
    e
}

struct Builder<'a> {
    fs: &'a dyn SandboxFs,
    folders: &'a Folders,
    /// Where a file without a path resolves its includes.
    current: VPath,
    unit: Unit,
    stack: Vec<VPath>,
}

impl Builder<'_> {
    fn folder_of(&self, file: Option<&VPath>) -> VPath {
        file.and_then(VPath::parent)
            .unwrap_or_else(|| self.current.clone())
    }

    /// The file an `#include` names, or the error at its line.
    fn find(&self, arg: &str, from: Option<&VPath>, line: u32) -> Result<VPath, IdsError> {
        let missing = || at_line("include", "File or folder does not exist", from, line);
        let here = self.folder_of(from);
        let first = path::resolve(arg, &here, self.folders).map_err(|_| missing())?;
        let absolute = arg.starts_with(['/', '\\', '~']) || arg.as_bytes().get(1) == Some(&b':');
        let mut candidates = vec![first];
        if !absolute {
            for dir in &self.unit.include_path {
                if let Ok(p) = path::resolve(arg, dir, self.folders) {
                    candidates.push(p);
                }
            }
        }
        candidates
            .into_iter()
            .find(|p| {
                self.fs
                    .stat(p)
                    .is_ok_and(|s| s.kind == paged_host_api::EntryKind::File)
            })
            .ok_or_else(missing)
    }

    fn file(&mut self, text: &str, path: Option<VPath>) -> Result<(), IdsError> {
        let index = self.unit.files.len() as u32;
        self.unit.files.push(SourceFile {
            path: path.clone(),
            text: text.to_string(),
        });
        let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
        let mut lines: Vec<&str> = normalized.split('\n').collect();
        if normalized.ends_with('\n') {
            lines.pop();
        }
        let directives: Vec<Option<Directive>> = lines
            .iter()
            .map(|l| directive(l).map(|(n, a)| parse_directive(n, a)))
            .collect();
        let blanked: Vec<&str> = lines
            .iter()
            .zip(&directives)
            .map(|(l, d)| if d.is_some() { "" } else { *l })
            .collect();
        let joined = blanked.join("\n");
        let here = path.as_ref().map(ToString::to_string).unwrap_or_default();
        let rewritten = dialect::rewrite(&joined, &here);
        let out_lines: Vec<&str> = if rewritten.split('\n').count() == blanked.len() {
            rewritten.split('\n').collect()
        } else {
            blanked.clone()
        };
        for (i, (line, d)) in out_lines.iter().zip(directives).enumerate() {
            let n = i as u32 + 1;
            match d {
                Some(Directive::Include(arg)) => {
                    let target = self.find(&arg, path.as_ref(), n)?;
                    if self.stack.contains(&target) || self.stack.len() >= MAX_DEPTH {
                        return Err(at_line("stackOverrun", "", path.as_ref(), n));
                    }
                    let bytes = self.fs.read(&target).map_err(|_| {
                        at_line("include", "File or folder does not exist", path.as_ref(), n)
                    })?;
                    self.unit.directives.push(Directive::Include(arg));
                    self.stack.push(target.clone());
                    self.file(&decode(&bytes), Some(target))?;
                    self.stack.pop();
                }
                Some(d) => {
                    if let Directive::IncludePath(list) = &d {
                        let here = self.folder_of(path.as_ref());
                        for entry in list.split(';').filter(|e| !e.trim().is_empty()) {
                            if let Ok(p) = path::resolve(entry.trim(), &here, self.folders) {
                                self.unit.include_path.push(p);
                            }
                        }
                    }
                    self.unit.directives.push(d);
                    self.push("", index, n);
                }
                None => self.push(line, index, n),
            }
        }
        Ok(())
    }

    fn push(&mut self, line: &str, file: u32, n: u32) {
        if !self.unit.lines.is_empty() {
            self.unit.source.push('\n');
        }
        self.unit.source.push_str(line);
        self.unit.lines.push((file, n));
    }
}

/// Preprocess the script `text` (from `path`, when it is a file of the
/// sandbox): see the module documentation. A script without a path
/// resolves its includes against `current`.
pub fn preprocess(
    text: &str,
    path: Option<&VPath>,
    fs: &dyn SandboxFs,
    folders: &Folders,
    current: &VPath,
) -> Result<Unit, IdsError> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut b = Builder {
        fs,
        folders,
        current: current.clone(),
        unit: Unit {
            source: String::new(),
            directives: Vec::new(),
            files: Vec::new(),
            lines: Vec::new(),
            include_path: Vec::new(),
        },
        stack: path.cloned().into_iter().collect(),
    };
    b.file(text, path.cloned())?;
    let mut unit = b.unit;
    unit.source = dialect::completion(&unit.source);
    Ok(unit)
}

#[cfg(test)]
mod tests {
    use super::*;
    use paged_host_api::MemFs;

    fn p(s: &str) -> VPath {
        VPath::parse(s).unwrap()
    }

    fn fs() -> MemFs {
        let mut fs = MemFs::new();
        fs.write(
            &p("/s/lib/a.jsxinc"),
            b"var a = 1;\n#include \"b.jsxinc\"\n",
        )
        .unwrap();
        fs.write(&p("/s/lib/b.jsxinc"), b"var b = 2;").unwrap();
        fs.write(&p("/s/other/c.jsxinc"), b"var c = 3;\r\nvar c2 = 4;")
            .unwrap();
        fs.write(&p("/s/data.txt"), b"1, 2").unwrap();
        fs.write(&p("/s/cycle1.jsxinc"), b"#include \"cycle2.jsxinc\"")
            .unwrap();
        fs.write(&p("/s/cycle2.jsxinc"), b"x;\n#include \"cycle1.jsxinc\"")
            .unwrap();
        fs
    }

    fn run(text: &str) -> Result<Unit, IdsError> {
        let fs = fs();
        preprocess(
            text,
            Some(&p("/s/main.jsx")),
            &fs,
            &Folders::default(),
            &VPath::root(),
        )
    }

    #[test]
    fn directives_are_read_and_blanked_keeping_lines() {
        let u =
            run("#target indesign\n#targetengine \"session\"\n//@strict on\nvar a = 1;\n").unwrap();
        assert_eq!(u.source, "\n\n\nvar a = 1;\nvoid 0;");
        assert_eq!(
            u.directives,
            vec![
                Directive::Target("indesign".into()),
                Directive::TargetEngine("session".into()),
                Directive::Other("strict".into(), "on".into()),
            ]
        );
        assert_eq!(u.origin(4), (Some(&p("/s/main.jsx")), 4));
        // `#` inside code is not a directive line.
        let u = run("s = '#x';\n").unwrap();
        assert_eq!(u.source, "s = '#x';");
    }

    #[test]
    fn includes_splice_their_files_and_map_their_lines() {
        let u = run("var m = 0;\n#include \"lib/a.jsxinc\"\n#includepath \"other\"\n//@include 'c.jsxinc'\nm;").unwrap();
        assert_eq!(
            u.source,
            "var m = 0;\nvar a = 1;\nvar b = 2;\n\nvar c = 3;\nvar c2 = 4;\nm;"
        );
        assert_eq!(u.origin(1), (Some(&p("/s/main.jsx")), 1));
        assert_eq!(u.origin(2), (Some(&p("/s/lib/a.jsxinc")), 1));
        assert_eq!(u.origin(3), (Some(&p("/s/lib/b.jsxinc")), 1));
        assert_eq!(u.origin(4), (Some(&p("/s/main.jsx")), 3));
        assert_eq!(u.origin(6), (Some(&p("/s/other/c.jsxinc")), 2));
        assert_eq!(u.origin(7), (Some(&p("/s/main.jsx")), 5));
        assert_eq!(u.include_path, vec![p("/s/other")]);
        // In the middle of an expression.
        let u = run("var d = [\n#include \"data.txt\"\n];\nd.length").unwrap();
        assert_eq!(u.source, "var d = [\n1, 2\n];\nd.length");
    }

    #[test]
    fn a_missing_include_and_a_cycle_are_extendscripts_errors() {
        let e = run("var a;\n#include \"nope.jsxinc\"\n").unwrap_err();
        assert_eq!(
            (e.number, e.line, e.paged_code.as_str()),
            (48, Some(2), "include")
        );
        assert_eq!(e.file.as_deref(), Some("/s/main.jsx"));
        assert_eq!(e.message, "File or folder does not exist");
        let e = run("\n#include \"cycle1.jsxinc\"").unwrap_err();
        assert_eq!(
            (e.number, e.line, e.paged_code.as_str()),
            (27, Some(2), "stackOverrun")
        );
        assert_eq!(e.file.as_deref(), Some("/s/cycle2.jsxinc"));
    }

    #[test]
    fn extendscript_syntax_is_rewritten_on_its_lines() {
        let u = run("var s = \"\"\"a\nb\"\"\";\nvar t; t || t = 5;\nt").unwrap();
        assert_eq!(u.source, "var s = \"a\\n\\\nb\";\nvar t; t || (t = 5);\nt");
        assert_eq!(u.lines.len(), 4);
    }
}
