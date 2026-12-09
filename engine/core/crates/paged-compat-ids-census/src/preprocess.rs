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

//! The ExtendScript preprocessor, as far as the census needs it: the
//! directive lines (`#target`, `#targetengine`, `#include`, `#includepath`,
//! `#script`, `#strict`, `#engine` and their `//@` spellings) are recorded and
//! blanked, so a JavaScript parser reads the rest with its line numbers kept,
//! and a compiled (`@JSXBIN@`) script is recognised.

/// The application a script names in `#target`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Host {
    /// No `#target`.
    Unnamed,
    /// InDesign, InDesign Server or InCopy (one object model).
    InDesign,
    Illustrator,
    Photoshop,
    AfterEffects,
    Bridge,
    /// Any other application.
    Other,
}

impl Host {
    pub fn name(self) -> &'static str {
        match self {
            Host::Unnamed => "unnamed",
            Host::InDesign => "indesign",
            Host::Illustrator => "illustrator",
            Host::Photoshop => "photoshop",
            Host::AfterEffects => "aftereffects",
            Host::Bridge => "bridge",
            Host::Other => "other",
        }
    }

    /// Whether a script with this target speaks InDesign's object model.
    pub fn is_indesign(self) -> bool {
        matches!(self, Host::Unnamed | Host::InDesign)
    }

    fn from_target(value: &str) -> Host {
        let v = value
            .trim()
            .trim_matches(|c| c == '"' || c == '\'' || c == ';')
            .to_ascii_lowercase();
        if v.starts_with("indesign") || v.starts_with("incopy") {
            Host::InDesign
        } else if v.starts_with("illustrator") {
            Host::Illustrator
        } else if v.starts_with("photoshop") {
            Host::Photoshop
        } else if v.starts_with("aftereffects") || v.starts_with("after effects") {
            Host::AfterEffects
        } else if v.starts_with("bridge") {
            Host::Bridge
        } else {
            Host::Other
        }
    }
}

/// What the directives of one script say.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Directives {
    pub host: Host,
    /// `#targetengine` (or `//@targetengine`) is present.
    pub target_engine: bool,
    /// `#include`, `#includepath` and their `//@` spellings.
    pub includes: usize,
    /// The files `#include` names, as written (engine ADR 1370).
    pub include_files: Vec<String>,
    /// The folders `#includepath` names, as written.
    pub include_dirs: Vec<String>,
    /// The file is compiled ExtendScript (`@JSXBIN@`).
    pub jsxbin: bool,
    /// ExtendScript's multi-line string literals (`'''…'''`, `"""…"""`).
    pub triple_quoted: usize,
    /// E4X `for each (… in …)` loops.
    pub for_each: usize,
}

/// A script's text with its directive lines blanked, and what they said.
#[derive(Debug, Clone)]
pub struct Preprocessed {
    pub source: String,
    pub directives: Directives,
}

/// Decodes a script's bytes: UTF-16 with a byte-order mark, else UTF-8 (a
/// leading BOM dropped), else Latin-1, which the older scripts are written in.
pub fn decode(bytes: &[u8]) -> String {
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        return utf16(rest, u16::from_le_bytes);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        return utf16(rest, u16::from_be_bytes);
    }
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_owned(),
        Err(_) => bytes.iter().map(|&b| b as char).collect(),
    }
}

fn utf16(bytes: &[u8], word: fn([u8; 2]) -> u16) -> String {
    let units: Vec<u16> = bytes.as_chunks::<2>().0.iter().map(|c| word(*c)).collect();
    String::from_utf16_lossy(&units)
}

/// The directive a line holds, as (name, value), for `#name value` and
/// `//@name value` lines.
fn directive(line: &str) -> Option<(&str, &str)> {
    let t = line.trim_start();
    let rest = t.strip_prefix('#').or_else(|| t.strip_prefix("//@"))?;
    let end = rest
        .find(|c: char| !c.is_ascii_alphabetic())
        .unwrap_or(rest.len());
    let (name, value) = rest.split_at(end);
    match name {
        "target" | "targetengine" | "include" | "includepath" | "script" | "strict" | "engine" => {
            Some((name, value))
        }
        _ => None,
    }
}

/// A directive's value without its quotes and a closing `;`.
fn unquoted(value: &str) -> &str {
    value
        .trim()
        .trim_end_matches(';')
        .trim()
        .trim_matches(|c| c == '"' || c == '\'')
}

/// Replaces each triple-quoted string with an empty string literal, keeping
/// its line breaks; returns the text and how many it replaced.
fn triple_quotes(text: &str) -> (String, usize) {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    let mut n = 0;
    loop {
        let open = [rest.find("'''"), rest.find("\"\"\"")]
            .into_iter()
            .flatten()
            .min();
        let Some(open) = open else { break };
        let quote = &rest[open..open + 3];
        let Some(len) = rest[open + 3..].find(quote) else {
            break;
        };
        out.push_str(&rest[..open]);
        out.push_str("''");
        out.extend(
            rest[open + 3..open + 3 + len]
                .chars()
                .filter(|c| matches!(c, '\n' | '\r')),
        );
        rest = &rest[open + 3 + len + 3..];
        n += 1;
    }
    out.push_str(rest);
    (out, n)
}

/// Rewrites E4X's `for each (` as `for (`, padded to the same columns: the
/// loop's members are what the census reads, not its iteration order.
fn for_each(text: &str) -> (String, usize) {
    let mut out = String::with_capacity(text.len());
    let mut n = 0;
    let mut i = 0;
    let b = text.as_bytes();
    while let Some(k) = text[i..].find("for") {
        let at = i + k;
        let word_start = at == 0
            || !(b[at - 1].is_ascii_alphanumeric() || b[at - 1] == b'_' || b[at - 1] == b'$');
        let after = &text[at + 3..];
        let spaced = after.trim_start();
        if word_start && after.len() != spaced.len() && spaced.starts_with("each") {
            let tail = spaced[4..].trim_start();
            if tail.starts_with('(') {
                let skipped = text.len() - tail.len() - at;
                out.push_str(&text[i..at]);
                out.push_str("for");
                out.extend(std::iter::repeat_n(' ', skipped - 3));
                i = text.len() - tail.len();
                n += 1;
                continue;
            }
        }
        out.push_str(&text[i..at + 3]);
        i = at + 3;
    }
    out.push_str(&text[i..]);
    (out, n)
}

/// Splits a script into its directives and the JavaScript the parser reads.
/// Line breaks are kept, CR-only files included. ExtendScript's own syntax
/// the parser does not know is rewritten where that keeps every member use:
/// a triple-quoted string becomes an empty one, `for each (` becomes `for (`.
pub fn preprocess(text: &str) -> Preprocessed {
    let jsxbin = text.trim_start().starts_with("@JSXBIN@")
        || text
            .lines()
            .take(8)
            .any(|l| l.trim_start().starts_with("@JSXBIN@"));
    let (text, triple_quoted) = triple_quotes(text);
    let (text, for_each) = for_each(&text);
    let text = text.as_str();
    let mut d = Directives {
        host: Host::Unnamed,
        target_engine: false,
        includes: 0,
        include_files: Vec::new(),
        include_dirs: Vec::new(),
        jsxbin,
        triple_quoted,
        for_each,
    };
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while !rest.is_empty() {
        let end = rest.find(['\n', '\r']).unwrap_or(rest.len());
        let (line, tail) = rest.split_at(end);
        let brk = if tail.starts_with("\r\n") {
            2
        } else {
            usize::from(!tail.is_empty())
        };
        match directive(line) {
            Some((name, value)) => {
                match name {
                    "target" => d.host = Host::from_target(value),
                    "targetengine" => d.target_engine = true,
                    "include" => {
                        d.includes += 1;
                        d.include_files.push(unquoted(value).to_owned());
                    }
                    "includepath" => {
                        d.includes += 1;
                        d.include_dirs.extend(
                            unquoted(value)
                                .split(';')
                                .map(str::trim)
                                .filter(|p| !p.is_empty())
                                .map(str::to_owned),
                        );
                    }
                    _ => {}
                }
                out.extend(std::iter::repeat_n(' ', line.chars().count()));
            }
            None => out.push_str(line),
        }
        out.push_str(&tail[..brk]);
        rest = &tail[brk..];
    }
    Preprocessed {
        source: out,
        directives: d,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn directives_are_blanked_and_recorded() {
        let p = preprocess(
            "#target \"InDesign\"\r#targetengine session\n//@include \"lib.jsxinc\"\n#includepath \"a;b\"\nvar a = 1;\n",
        );
        assert_eq!(p.directives.host, Host::InDesign);
        assert!(p.directives.target_engine);
        assert_eq!(p.directives.includes, 2);
        assert_eq!(p.directives.include_files, ["lib.jsxinc"]);
        assert_eq!(p.directives.include_dirs, ["a", "b"]);
        assert!(!p.directives.jsxbin);
        assert_eq!(p.source.matches(['\n', '\r']).count(), 5);
        assert!(p.source.ends_with("var a = 1;\n"));
        assert!(!p.source.contains('#'));
    }

    #[test]
    fn extendscript_syntax_is_rewritten() {
        let p = preprocess(
            "var s = '''\n<YALT>\n''';\nfor each (var x in list) x.go();\nvar format = 1;",
        );
        assert_eq!(p.directives.triple_quoted, 1);
        assert_eq!(p.directives.for_each, 1);
        // `for each ` and `for` plus six spaces are both nine columns.
        assert_eq!(
            p.source,
            "var s = ''\n\n;\nfor      (var x in list) x.go();\nvar format = 1;"
        );
    }

    #[test]
    fn a_compiled_script_is_recognised() {
        assert!(
            preprocess("@JSXBIN@ES@2.0@MyBbyBn0ABJAnA")
                .directives
                .jsxbin
        );
        assert!(
            preprocess("#target indesign\n@JSXBIN@ES@2.0@MyBb")
                .directives
                .jsxbin
        );
    }

    #[test]
    fn other_hosts_and_encodings() {
        assert_eq!(
            preprocess("#target photoshop\n").directives.host,
            Host::Photoshop
        );
        assert_eq!(
            preprocess("//@target illustrator-27\n").directives.host,
            Host::Illustrator
        );
        assert_eq!(decode(&[0xEF, 0xBB, 0xBF, b'a']), "a");
        assert_eq!(decode(&[0xFF, 0xFE, b'a', 0]), "a");
        assert_eq!(decode(&[b'c', b'a', b'f', 0xE9]), "caf\u{e9}");
    }
}
