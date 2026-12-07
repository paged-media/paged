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

//! InDesign's GREP dialect onto paged's `pattern` find (engine ADR 1346).
//!
//! paged searches a story's text as an ECMAScript pattern (flags `u`, and
//! `i` unless the case matters): paragraphs separated by `\n`, a forced
//! line break U+2028, the markers in the private use area. InDesign's
//! dialect is Boost's Perl syntax with its own `~` metacharacters, Unicode
//! classes and line anchors; this module rewrites one into the other, as
//! recorded with InDesign (`tests/grep`). What paged's text has no
//! character for (anchored objects, breaks, variables) cannot match; what
//! ECMAScript cannot express is refused as unsupported.

#![allow(dead_code)]

/// A find pattern of InDesign's GREP dialect, as paged's `pattern` mode reads it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Grep {
    pub source: String,
    pub ignore_case: bool,
}

/// Why a pattern cannot be translated (InDesign would also refuse it, or paged cannot serve it).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct GrepError {
    pub message: String,
    pub unsupported: bool,
}

fn invalid<T>(message: impl Into<String>) -> Result<T, GrepError> {
    Err(GrepError {
        message: message.into(),
        unsupported: false,
    })
}

fn unsupported<T>(message: impl Into<String>) -> Result<T, GrepError> {
    Err(GrepError {
        message: message.into(),
        unsupported: true,
    })
}

/// Inside a class: what InDesign counts as a word character.
const WORD: &str = "\\p{L}\\p{N}\\p{M}_";
/// Inside a class: InDesign's white space.
const SPACE: &str = "\\t\\n\\u2028\\p{Zs}";
/// Inside a class: horizontal and vertical space (`\h`, `\v`).
const HSPACE: &str = "\\t\\p{Zs}";
const VSPACE: &str = "\\n\\u2028";
/// Never matches.
const NEVER: &str = "(?!)";

/// A metacharacter's meaning inside or outside a class.
#[derive(Debug, Clone)]
enum Item {
    /// Class contents: `a`, `a-z`, `\p{L}`.
    Set(String),
    /// A complete atom for what a class cannot hold (a complement of a union).
    Not(String),
    /// Nothing paged's text can hold.
    Never,
}

impl Item {
    fn set(s: &str) -> Item {
        Item::Set(s.to_string())
    }
    fn not(s: &str) -> Item {
        Item::Not(format!("[^{s}]"))
    }
    fn atom(&self) -> String {
        match self {
            Item::Set(s) => format!("[{s}]"),
            Item::Not(s) => s.clone(),
            Item::Never => NEVER.to_string(),
        }
    }
}

/// `c` as class contents.
fn class_char(c: char) -> String {
    match c {
        '\\' | ']' | '[' | '^' | '-' => format!("\\{c}"),
        '\n' => "\\n".into(),
        '\u{2028}' => "\\u2028".into(),
        _ => c.to_string(),
    }
}

/// `c` as a literal atom.
fn literal(c: char) -> String {
    match c {
        '^' | '$' | '\\' | '.' | '*' | '+' | '?' | '(' | ')' | '[' | ']' | '{' | '}' | '|'
        | '/' => format!("\\{c}"),
        '\n' => "\\n".into(),
        '\u{2028}' => "\\u2028".into(),
        _ => c.to_string(),
    }
}

/// InDesign's `~` metacharacters, as one item (engine ADR 1346's markers:
/// page numbers U+E018-U+E01A, the section marker U+E01B, a footnote
/// reference U+E01C).
fn tilde(c: char) -> Option<Item> {
    let ch = |c: char| Some(Item::Set(class_char(c)));
    match c {
        'b' => ch('\n'),
        'e' => ch('\u{2026}'),
        '8' => ch('\u{2022}'),
        '2' => ch('\u{00A9}'),
        'r' => ch('\u{00AE}'),
        'd' => ch('\u{2122}'),
        '6' => ch('\u{00A7}'),
        '7' => ch('\u{00B6}'),
        '_' => ch('\u{2014}'),
        '=' => ch('\u{2013}'),
        '-' => ch('\u{00AD}'),
        '~' => ch('\u{2011}'),
        'm' => ch('\u{2003}'),
        '>' => ch('\u{2002}'),
        'f' => ch('\u{2001}'),
        '|' => ch('\u{200A}'),
        'S' => ch('\u{00A0}'),
        's' => ch('\u{202F}'),
        '<' => ch('\u{2009}'),
        '/' => ch('\u{2007}'),
        '.' => ch('\u{2008}'),
        '3' => ch('\u{2004}'),
        '4' => ch('\u{2005}'),
        '%' => ch('\u{2006}'),
        '{' => ch('\u{201C}'),
        '}' => ch('\u{201D}'),
        '[' => ch('\u{2018}'),
        ']' => ch('\u{2019}'),
        '"' => ch('"'),
        '\'' => ch('\''),
        'k' => ch('\u{200B}'),
        'j' => ch('\u{200C}'),
        '#' => Some(Item::set("\u{E018}-\u{E01A}")),
        'N' => ch('\u{E018}'),
        'X' => ch('\u{E019}'),
        'V' => ch('\u{E01A}'),
        'x' => ch('\u{E01B}'),
        'F' => ch('\u{E01C}'),
        // Anchored objects, index markers, end nested style, indent to
        // here, right indent tab, the column, frame and page breaks and the
        // text variables have no character in paged's text.
        'a' | 'I' | 'h' | 'i' | 'y' | 'M' | 'R' | 'P' | 'L' | 'E' | 'v' | 'Y' | 'Z' | 'u' | 'T'
        | 'H' | 'O' | 'o' | 'D' | 'l' => Some(Item::Never),
        _ => None,
    }
}

/// The quotes InDesign's `"` and `'` stand for.
const DOUBLE_QUOTES: &str = "\"\u{201C}\u{201D}";
const SINGLE_QUOTES: &str = "'\u{2018}\u{2019}";

/// A POSIX class's contents.
fn posix(name: &str) -> Option<Item> {
    Some(match name {
        "alpha" => Item::set("\\p{L}"),
        "digit" | "d" => Item::set("\\p{Nd}"),
        "alnum" => Item::set("\\p{L}\\p{Nd}"),
        "space" | "s" => Item::set(SPACE),
        "upper" | "u" => Item::set("\\p{Lu}"),
        "lower" | "l" => Item::set("\\p{Ll}"),
        "punct" => Item::set("\\p{P}"),
        "word" | "w" => Item::set(WORD),
        "xdigit" => Item::set("0-9A-Fa-f"),
        "blank" | "h" => Item::set(HSPACE),
        "v" => Item::set(VSPACE),
        "cntrl" => Item::set("\\p{Cc}"),
        "graph" => Item::not("\\p{Z}\\p{C}\\n\\u2028"),
        "print" => Item::not("\\p{C}\\n\\u2028"),
        _ => return None,
    })
}

/// The letters an equivalence class `[=x=]` stands for: `x` with every
/// precomposed Latin letter that decomposes onto it (InDesign keeps the
/// case: `[=e=]` is not `E`).
const EQUIVALENTS: &[(char, &str)] = &[
    ('a', "àáâãäåāăą"),
    ('c', "çćĉċč"),
    ('d', "ď"),
    ('e', "èéêëēĕėęě"),
    ('g', "ĝğġģ"),
    ('h', "ĥ"),
    ('i', "ìíîïĩīĭįı"),
    ('j', "ĵ"),
    ('k', "ķ"),
    ('l', "ĺļľ"),
    ('n', "ñńņňŉ"),
    ('o', "òóôõöōŏő"),
    ('r', "ŕŗř"),
    ('s', "śŝşš"),
    ('t', "ţť"),
    ('u', "ùúûüũūŭůűų"),
    ('w', "ŵ"),
    ('y', "ýÿŷ"),
    ('z', "źżž"),
    ('A', "ÀÁÂÃÄÅĀĂĄ"),
    ('C', "ÇĆĈĊČ"),
    ('D', "Ď"),
    ('E', "ÈÉÊËĒĔĖĘĚ"),
    ('G', "ĜĞĠĢ"),
    ('H', "Ĥ"),
    ('I', "ÌÍÎÏĨĪĬĮİ"),
    ('J', "Ĵ"),
    ('K', "Ķ"),
    ('L', "ĹĻĽ"),
    ('N', "ÑŃŅŇ"),
    ('O', "ÒÓÔÕÖŌŎŐ"),
    ('R', "ŔŖŘ"),
    ('S', "ŚŜŞŠ"),
    ('T', "ŢŤ"),
    ('U', "ÙÚÛÜŨŪŬŮŰŲ"),
    ('W', "Ŵ"),
    ('Y', "ÝŸŶ"),
    ('Z', "ŹŻŽ"),
];

fn equivalence(c: char) -> String {
    let base = EQUIVALENTS
        .iter()
        .find(|(b, set)| *b == c || set.contains(c))
        .map(|(b, _)| *b);
    match base {
        Some(b) => {
            let set = EQUIVALENTS.iter().find(|(x, _)| *x == b).unwrap().1;
            std::iter::once(b)
                .chain(set.chars())
                .map(class_char)
                .collect()
        }
        None => class_char(c),
    }
}

/// The length range of what a pattern matches, for lookbehind (Boost
/// refuses a lookbehind of variable length).
#[derive(Debug, Clone, Copy, PartialEq)]
struct Width {
    min: u32,
    max: Option<u32>,
}

impl Width {
    const ZERO: Width = Width {
        min: 0,
        max: Some(0),
    };
    const ONE: Width = Width {
        min: 1,
        max: Some(1),
    };
    const ANY: Width = Width { min: 0, max: None };
    fn then(self, o: Width) -> Width {
        Width {
            min: self.min + o.min,
            max: self.max.zip(o.max).map(|(a, b)| a + b),
        }
    }
    fn or(self, o: Width) -> Width {
        Width {
            min: self.min.min(o.min),
            max: self.max.zip(o.max).map(|(a, b)| a.max(b)),
        }
    }
}

#[derive(Debug, Clone, Copy)]
struct Flags {
    icase: bool,
    dotall: bool,
    multiline: bool,
    extended: bool,
}

struct Translator {
    src: Vec<char>,
    pos: usize,
    out: String,
    flags: Flags,
    /// The capturing groups the pattern opened, and the names of named ones.
    groups: usize,
    names: Vec<String>,
    /// Groups added to emulate atomic groups and possessive quantifiers.
    extra: usize,
}

/// `pattern` as paged's pattern source. `case_sensitive` is the case the
/// pattern starts in (InDesign's GREP has no option for it: always true
/// there); an inline `(?i)` at its start turns it off.
pub(crate) fn find(pattern: &str, case_sensitive: bool) -> Result<Grep, GrepError> {
    if pattern.is_empty() {
        return invalid("nothing to find");
    }
    let mut t = Translator {
        src: pattern.chars().collect(),
        pos: 0,
        out: String::new(),
        flags: Flags {
            icase: !case_sensitive,
            dotall: false,
            multiline: true,
            extended: false,
        },
        groups: 0,
        names: Vec::new(),
        extra: 0,
    };
    // Modes at the very start set the whole pattern's.
    while t.leading_modes()? {}
    let ignore_case = t.flags.icase;
    t.alternation(0)?;
    if t.pos < t.src.len() {
        return invalid("unbalanced )");
    }
    Ok(Grep {
        source: t.out,
        ignore_case,
    })
}

impl Translator {
    fn peek(&self) -> Option<char> {
        self.src.get(self.pos).copied()
    }
    fn peek_at(&self, n: usize) -> Option<char> {
        self.src.get(self.pos + n).copied()
    }
    fn eat(&mut self, c: char) -> bool {
        if self.peek() == Some(c) {
            self.pos += 1;
            true
        } else {
            false
        }
    }
    fn rest_starts(&self, s: &str) -> bool {
        s.chars()
            .enumerate()
            .all(|(i, c)| self.peek_at(i) == Some(c))
    }

    /// `(?imsx-imsx)` at the current position: applies it and answers
    /// whether there was one.
    fn leading_modes(&mut self) -> Result<bool, GrepError> {
        let save = self.pos;
        if !(self.rest_starts("(?")) {
            return Ok(false);
        }
        self.pos += 2;
        match self.modes()? {
            Some((flags, ')')) => {
                self.flags = flags;
                Ok(true)
            }
            _ => {
                self.pos = save;
                Ok(false)
            }
        }
    }

    /// The letters of a mode group after `(?`, up to `)` or `:`.
    fn modes(&mut self) -> Result<Option<(Flags, char)>, GrepError> {
        let save = self.pos;
        let mut flags = self.flags;
        let mut on = true;
        let mut any = false;
        while let Some(c) = self.peek() {
            self.pos += 1;
            match c {
                'i' => flags.icase = on,
                's' => flags.dotall = on,
                'm' => flags.multiline = on,
                'x' => flags.extended = on,
                '-' if on => on = false,
                ')' | ':' if any || c == ':' => return Ok(Some((flags, c))),
                _ => break,
            }
            any = true;
        }
        self.pos = save;
        Ok(None)
    }

    /// Alternatives up to the end of the group (`)` not consumed).
    fn alternation(&mut self, depth: usize) -> Result<Width, GrepError> {
        // Modes switched inside the group last to its end, across `|`.
        let mut wraps: Vec<&'static str> = Vec::new();
        let mut width: Option<Width> = None;
        loop {
            let start = self.out.len();
            let w = self.sequence(depth, &mut wraps, start)?;
            width = Some(width.map_or(w, |x| x.or(w)));
            for _ in &wraps {
                self.out.push(')');
            }
            if !self.eat('|') {
                break;
            }
            self.out.push('|');
            for w in &wraps {
                self.out.push_str(w);
            }
        }
        Ok(width.unwrap_or(Width::ZERO))
    }

    fn skip_extended(&mut self) {
        while self.flags.extended {
            match self.peek() {
                Some(c) if c.is_whitespace() => self.pos += 1,
                Some('#') => {
                    while let Some(c) = self.peek() {
                        self.pos += 1;
                        if c == '\n' || c == '\r' {
                            break;
                        }
                    }
                }
                _ => break,
            }
        }
    }

    fn sequence(
        &mut self,
        depth: usize,
        wraps: &mut Vec<&'static str>,
        alt_start: usize,
    ) -> Result<Width, GrepError> {
        let mut width = Width::ZERO;
        loop {
            self.skip_extended();
            let Some(c) = self.peek() else { break };
            if c == '|' || c == ')' {
                if c == ')' && depth == 0 {
                    return invalid("unbalanced )");
                }
                break;
            }
            // `X\KY`: what came before is a lookbehind.
            if c == '\\' && self.peek_at(1) == Some('K') {
                self.pos += 2;
                if depth > 0 || !wraps.is_empty() {
                    return unsupported("\\K inside a group");
                }
                self.out.insert_str(alt_start, "(?<=");
                self.out.push(')');
                width = Width::ZERO;
                continue;
            }
            // A mode switch in the middle of the pattern.
            if self.rest_starts("(?") {
                let save = self.pos;
                self.pos += 2;
                if let Some((flags, ')')) = self.modes()? {
                    if flags.icase != self.flags.icase {
                        let w = if flags.icase { "(?i:" } else { "(?-i:" };
                        self.out.push_str(w);
                        wraps.push(w);
                    }
                    self.flags = flags;
                    continue;
                }
                self.pos = save;
            }
            let atom_start = self.out.len();
            let groups_before = self.groups + self.extra;
            let (w, quantifiable) = self.atom(depth)?;
            self.skip_extended();
            let w = if quantifiable {
                self.quantifier(w, atom_start, groups_before)?
            } else {
                if matches!(self.peek(), Some('*' | '+' | '?')) {
                    return invalid("nothing to repeat");
                }
                w
            };
            width = width.then(w);
        }
        Ok(width)
    }

    /// One atom; answers its width and whether a quantifier may follow.
    fn atom(&mut self, depth: usize) -> Result<(Width, bool), GrepError> {
        let c = self.peek().unwrap();
        self.pos += 1;
        match c {
            '(' => self.group(depth).map(|w| (w, true)),
            '[' => {
                let atom = self.class()?;
                self.out.push_str(&atom);
                Ok((Width::ONE, true))
            }
            '\\' => self.escape(),
            '~' => match self.peek() {
                Some(n) => {
                    self.pos += 1;
                    match tilde(n) {
                        Some(item) => {
                            self.out.push_str(&item.atom());
                            Ok((Width::ONE, true))
                        }
                        None => invalid(format!("unknown metacharacter ~{n}")),
                    }
                }
                None => invalid("~ at the end"),
            },
            '.' => {
                self.out.push_str(if self.flags.dotall {
                    "[^]"
                } else {
                    "[^\\n\\u2028]"
                });
                Ok((Width::ONE, true))
            }
            '^' => {
                self.out.push_str(if self.flags.multiline {
                    "(?<![^\\n\\u2028])"
                } else {
                    "^"
                });
                Ok((Width::ZERO, false))
            }
            '$' => {
                self.out.push_str(if self.flags.multiline {
                    "(?![^\\n\\u2028])"
                } else {
                    "$"
                });
                Ok((Width::ZERO, false))
            }
            '"' => {
                self.out.push_str(&format!("[{DOUBLE_QUOTES}]"));
                Ok((Width::ONE, true))
            }
            '\'' => {
                self.out.push_str(&format!("[{SINGLE_QUOTES}]"));
                Ok((Width::ONE, true))
            }
            '*' | '+' | '?' => invalid("nothing to repeat"),
            '{' if self.quantifier_ahead(self.pos - 1) => invalid("nothing to repeat"),
            _ => {
                self.out.push_str(&literal(c));
                Ok((Width::ONE, true))
            }
        }
    }

    /// Whether `{` at `at` starts a quantifier.
    fn quantifier_ahead(&self, at: usize) -> bool {
        let mut i = at + 1;
        let mut digits = 0;
        while self.src.get(i).is_some_and(|c| c.is_ascii_digit()) {
            i += 1;
            digits += 1;
        }
        if digits == 0 {
            return false;
        }
        if self.src.get(i) == Some(&',') {
            i += 1;
            while self.src.get(i).is_some_and(|c| c.is_ascii_digit()) {
                i += 1;
            }
        }
        self.src.get(i) == Some(&'}')
    }

    fn number(&mut self) -> Option<u32> {
        let start = self.pos;
        while self.peek().is_some_and(|c| c.is_ascii_digit()) {
            self.pos += 1;
        }
        let s: String = self.src[start..self.pos].iter().collect();
        s.parse().ok()
    }

    /// A quantifier after the atom that starts at `atom_start` in the output.
    fn quantifier(
        &mut self,
        w: Width,
        atom_start: usize,
        groups_before: usize,
    ) -> Result<Width, GrepError> {
        let (text, min, max) = match self.peek() {
            Some('*') => ("*".to_string(), 0, None),
            Some('+') => ("+".to_string(), 1, None),
            Some('?') => ("?".to_string(), 0, Some(1)),
            Some('{') if self.quantifier_ahead(self.pos) => {
                self.pos += 1;
                let a = self.number().unwrap_or(0);
                let b = if self.eat(',') {
                    if self.peek() == Some('}') {
                        None
                    } else {
                        self.number()
                    }
                } else {
                    Some(a)
                };
                if b.is_some_and(|b| b < a) {
                    return invalid("bad repeat range");
                }
                let text = match b {
                    Some(b) if b == a => format!("{{{a}}}"),
                    Some(b) => format!("{{{a},{b}}}"),
                    None => format!("{{{a},}}"),
                };
                (text, a, b)
            }
            _ => return Ok(w),
        };
        self.pos += 1;
        self.out.push_str(&text);
        if self.eat('?') {
            self.out.push('?');
        } else if self.eat('+') {
            // Possessive: what the loop took is kept.
            self.atomic(atom_start, groups_before)?;
        }
        if matches!(self.peek(), Some('*' | '+' | '?')) {
            return invalid("nested quantifier");
        }
        Ok(Width {
            min: w.min * min,
            max: w.max.zip(max).map(|(a, b)| a * b),
        })
    }

    /// Emulates an atomic group around the output from `atom_start`:
    /// `(?=(X))\n`. The added group shifts the numbers of the groups after
    /// it, so a capturing group inside it or after it is refused.
    fn atomic(&mut self, atom_start: usize, groups_before: usize) -> Result<(), GrepError> {
        if self.groups + self.extra != groups_before {
            return unsupported("a capturing group inside an atomic group");
        }
        self.extra += 1;
        let n = self.groups + self.extra;
        self.out.insert_str(atom_start, "(?=(");
        self.out.push_str(&format!("))\\{n}"));
        Ok(())
    }

    fn group(&mut self, depth: usize) -> Result<Width, GrepError> {
        let saved = self.flags;
        let atom_start = self.out.len();
        let groups_before = self.groups + self.extra;
        let mut lookbehind = false;
        let mut zero = false;
        let mut atomic = false;
        if self.eat('?') {
            match self.peek() {
                Some('#') => {
                    while let Some(c) = self.peek() {
                        self.pos += 1;
                        if c == ')' {
                            return Ok(Width::ZERO);
                        }
                    }
                    return invalid("unterminated comment");
                }
                Some(':') => {
                    self.pos += 1;
                    self.out.push_str("(?:");
                }
                Some('=' | '!') => {
                    let c = self.peek().unwrap();
                    self.pos += 1;
                    self.out.push_str(&format!("(?{c}"));
                    zero = true;
                }
                Some('<') if matches!(self.peek_at(1), Some('=' | '!')) => {
                    let c = self.peek_at(1).unwrap();
                    self.pos += 2;
                    self.out.push_str(&format!("(?<{c}"));
                    zero = true;
                    lookbehind = true;
                }
                Some('>') => {
                    self.pos += 1;
                    self.out.push_str("(?:");
                    atomic = true;
                }
                Some('<' | '\'') | Some('P') if self.peek_at(1) != Some('=') => {
                    let (close, skip) = match (self.peek(), self.peek_at(1)) {
                        (Some('\''), _) => ('\'', 1),
                        (Some('<'), _) => ('>', 1),
                        (_, Some('<')) => ('>', 2),
                        _ => return unsupported("recursive patterns"),
                    };
                    self.pos += skip;
                    let name = self.name(close)?;
                    if self.names.contains(&name) {
                        return unsupported(format!("the group name {name} twice"));
                    }
                    self.names.push(name.clone());
                    self.capture()?;
                    self.out.push_str(&format!("(?<{name}>"));
                }
                Some('P') if self.peek_at(1) == Some('=') => {
                    self.pos += 2;
                    let name = self.name(')')?;
                    self.out.push_str(&format!("\\k<{name}>"));
                    return Ok(Width::ANY);
                }
                Some('(') => return unsupported("conditional patterns"),
                Some('|') => return unsupported("branch reset groups"),
                Some('R' | '&' | '0'..='9' | '+') => return unsupported("recursive patterns"),
                Some('-') if self.peek_at(1).is_some_and(|c| c.is_ascii_digit()) => {
                    return unsupported("recursive patterns")
                }
                _ => match self.modes()? {
                    Some((flags, ':')) => {
                        if flags.icase != self.flags.icase {
                            self.out
                                .push_str(if flags.icase { "(?i:" } else { "(?-i:" });
                        } else {
                            self.out.push_str("(?:");
                        }
                        self.flags = flags;
                    }
                    _ => return invalid("unknown group"),
                },
            }
        } else {
            self.capture()?;
            self.out.push('(');
        }
        let w = self.alternation(depth + 1)?;
        if !self.eat(')') {
            return invalid("missing )");
        }
        self.out.push(')');
        self.flags = saved;
        if lookbehind && w.max != Some(w.min) {
            return invalid("a lookbehind of variable length");
        }
        if atomic {
            self.atomic(atom_start, groups_before)?;
        }
        Ok(if zero { Width::ZERO } else { w })
    }

    /// A capturing group opens: its number must not have moved.
    fn capture(&mut self) -> Result<(), GrepError> {
        if self.extra > 0 {
            return unsupported("a capturing group after an atomic group");
        }
        self.groups += 1;
        Ok(())
    }

    fn name(&mut self, close: char) -> Result<String, GrepError> {
        let mut name = String::new();
        while let Some(c) = self.peek() {
            self.pos += 1;
            if c == close {
                if name.is_empty() {
                    return invalid("an empty group name");
                }
                return Ok(name);
            }
            if !(c.is_ascii_alphanumeric() || c == '_') {
                return invalid("a bad group name");
            }
            name.push(c);
        }
        invalid("an unterminated group name")
    }

    /// A backslash escape outside a class.
    fn escape(&mut self) -> Result<(Width, bool), GrepError> {
        let Some(c) = self.peek() else {
            return invalid("\\ at the end");
        };
        self.pos += 1;
        let assertion = |t: &mut Self, s: String| {
            t.out.push_str(&s);
            Ok((Width::ZERO, false))
        };
        let w = format!("[{WORD}]");
        match c {
            'b' => assertion(self, format!("(?:(?<={w})(?!{w})|(?<!{w})(?={w}))")),
            'B' => assertion(self, format!("(?:(?<={w})(?={w})|(?<!{w})(?!{w}))")),
            '<' => assertion(self, format!("(?<!{w})(?={w})")),
            '>' => assertion(self, format!("(?<={w})(?!{w})")),
            'A' | '`' => assertion(self, "^".into()),
            'z' | '\'' => assertion(self, "$".into()),
            'Z' => assertion(self, "(?=[\\n\\u2028]?$)".into()),
            'G' => unsupported("\\G"),
            'Q' => {
                while self.pos < self.src.len() && !self.rest_starts("\\E") {
                    let c = self.src[self.pos];
                    self.out.push_str(&literal(c));
                    self.pos += 1;
                }
                self.pos = (self.pos + 2).min(self.src.len());
                Ok((Width::ANY, false))
            }
            'E' => Ok((Width::ZERO, false)),
            'X' => {
                self.out.push_str("(?:\\P{M}\\p{M}*)");
                Ok((Width::ANY, true))
            }
            'R' => {
                self.out.push_str("[\\n\\u2028]");
                Ok((Width::ONE, true))
            }
            '1'..='9' => {
                self.pos -= 1;
                let n = self.number().unwrap_or(0) as usize;
                self.backreference(n)
            }
            'g' => {
                let n = if self.eat('{') {
                    let neg = self.eat('-');
                    if self.peek().is_some_and(|c| c.is_ascii_digit()) {
                        let n = self.number().unwrap_or(0) as i64;
                        if !self.eat('}') {
                            return invalid("bad \\g");
                        }
                        if neg {
                            self.groups as i64 + 1 - n
                        } else {
                            n
                        }
                    } else {
                        let name = self.name('}')?;
                        return self.named_backreference(name);
                    }
                } else {
                    self.number().unwrap_or(0) as i64
                };
                if n < 1 {
                    return invalid("bad \\g");
                }
                self.backreference(n as usize)
            }
            'k' => {
                let close = match self.peek() {
                    Some('<') => '>',
                    Some('\'') => '\'',
                    Some('{') => '}',
                    _ => return invalid("bad \\k"),
                };
                self.pos += 1;
                let name = self.name(close)?;
                self.named_backreference(name)
            }
            _ => {
                self.pos -= 1;
                let item = self.class_escape()?;
                self.out.push_str(&item.atom());
                Ok((Width::ONE, true))
            }
        }
    }

    fn backreference(&mut self, n: usize) -> Result<(Width, bool), GrepError> {
        if n > self.groups {
            return invalid(format!("no group {n}"));
        }
        self.out.push_str(&format!("\\{n}"));
        Ok((Width::ANY, true))
    }

    fn named_backreference(&mut self, name: String) -> Result<(Width, bool), GrepError> {
        if !self.names.contains(&name) {
            return invalid(format!("no group {name}"));
        }
        self.out.push_str(&format!("\\k<{name}>"));
        Ok((Width::ANY, true))
    }

    fn hex(&mut self) -> Result<char, GrepError> {
        let digits: String = if self.eat('{') {
            let mut s = String::new();
            loop {
                match self.peek() {
                    Some('}') => {
                        self.pos += 1;
                        break;
                    }
                    Some(c) if c.is_ascii_hexdigit() => {
                        s.push(c);
                        self.pos += 1;
                    }
                    _ => return invalid("bad \\x{}"),
                }
            }
            s
        } else {
            let mut s = String::new();
            while s.len() < 2 && self.peek().is_some_and(|c| c.is_ascii_hexdigit()) {
                s.push(self.peek().unwrap());
                self.pos += 1;
            }
            s
        };
        u32::from_str_radix(&digits, 16)
            .ok()
            .and_then(char::from_u32)
            .map_or_else(|| unsupported("a code point paged's text cannot hold"), Ok)
    }

    /// An escape that stands for one character or a class, after `\`.
    fn class_escape(&mut self) -> Result<Item, GrepError> {
        let Some(c) = self.peek() else {
            return invalid("\\ at the end");
        };
        self.pos += 1;
        let ch = |c: char| Ok(Item::Set(class_char(c)));
        match c {
            'r' => ch('\n'),
            'n' => ch('\u{2028}'),
            't' => ch('\t'),
            'f' => ch('\u{000C}'),
            'e' => ch('\u{001B}'),
            'a' => ch('\u{0007}'),
            'w' => Ok(Item::set(WORD)),
            'W' => Ok(Item::not(WORD)),
            'd' => Ok(Item::set("\\p{Nd}")),
            'D' => Ok(Item::set("\\P{Nd}")),
            's' => Ok(Item::set(SPACE)),
            'S' => Ok(Item::not(SPACE)),
            'l' => Ok(Item::set("\\p{Ll}")),
            'L' => Ok(Item::set("\\P{Ll}")),
            'u' => Ok(Item::set("\\p{Lu}")),
            'U' => Ok(Item::set("\\P{Lu}")),
            'h' => Ok(Item::set(HSPACE)),
            'H' => Ok(Item::not(HSPACE)),
            'v' => Ok(Item::set(VSPACE)),
            'V' => Ok(Item::not(VSPACE)),
            'x' => self.hex().map(|c| Item::Set(class_char(c))),
            'p' | 'P' => {
                let name: String = if self.eat('{') {
                    let mut s = String::new();
                    loop {
                        match self.peek() {
                            Some('}') => {
                                self.pos += 1;
                                break;
                            }
                            Some(c) => {
                                s.push(c);
                                self.pos += 1;
                            }
                            None => return invalid("bad \\p{}"),
                        }
                    }
                    s
                } else {
                    match self.peek() {
                        Some(c) => {
                            self.pos += 1;
                            c.to_string()
                        }
                        None => return invalid("bad \\p"),
                    }
                };
                let Some(item) = property(&name) else {
                    return invalid(format!("unknown property {name}"));
                };
                Ok(if c == 'P' { complement(item) } else { item })
            }
            'c' => match self.peek() {
                Some(l) if l.is_ascii_alphabetic() => {
                    self.pos += 1;
                    ch(char::from_u32(l.to_ascii_uppercase() as u32 - 64).unwrap())
                }
                _ => invalid("bad \\c"),
            },
            '0' => {
                let mut v = 0u32;
                let mut n = 0;
                while n < 3 && self.peek().is_some_and(|c| ('0'..='7').contains(&c)) {
                    v = v * 8 + self.peek().unwrap().to_digit(8).unwrap();
                    self.pos += 1;
                    n += 1;
                }
                ch(char::from_u32(v).unwrap())
            }
            c if c.is_ascii_alphanumeric() => invalid(format!("unknown escape \\{c}")),
            c => ch(c),
        }
    }

    /// A bracketed class after `[`, as one atom.
    fn class(&mut self) -> Result<String, GrepError> {
        let negated = self.eat('^');
        let mut items: Vec<Item> = Vec::new();
        let mut first = true;
        loop {
            let Some(c) = self.peek() else {
                return invalid("missing ]");
            };
            if c == ']' && !first {
                self.pos += 1;
                break;
            }
            first = false;
            let item = self.class_item()?;
            // A range: two single characters around `-`.
            if self.peek() == Some('-') && !matches!(self.peek_at(1), Some(']') | None) {
                if let Item::Set(lo) = &item {
                    if let Some(lo) = single(lo) {
                        self.pos += 1;
                        let hi = self.class_item()?;
                        let Some(hi) = (match &hi {
                            Item::Set(h) => single(h),
                            _ => None,
                        }) else {
                            return invalid("a bad range");
                        };
                        if hi < lo {
                            return invalid("a bad range");
                        }
                        items.push(Item::Set(format!("{}-{}", class_char(lo), class_char(hi))));
                        continue;
                    }
                }
            }
            items.push(item);
        }
        let sets: String = items
            .iter()
            .filter_map(|i| match i {
                Item::Set(s) => Some(s.as_str()),
                _ => None,
            })
            .collect();
        let nots: Vec<&str> = items
            .iter()
            .filter_map(|i| match i {
                Item::Not(s) => Some(s.as_str()),
                _ => None,
            })
            .collect();
        if nots.is_empty() {
            return Ok(format!("[{}{sets}]", if negated { "^" } else { "" }));
        }
        let mut union: Vec<String> = Vec::new();
        if !sets.is_empty() {
            union.push(format!("[{sets}]"));
        }
        union.extend(nots.iter().map(|s| s.to_string()));
        let union = union.join("|");
        Ok(if negated {
            format!("(?:(?!{union})[^])")
        } else {
            format!("(?:{union})")
        })
    }

    /// One member of a class.
    fn class_item(&mut self) -> Result<Item, GrepError> {
        let c = self.peek().unwrap();
        if c == '[' {
            for (open, close) in [("[:", ":]"), ("[=", "=]"), ("[.", ".]")] {
                if self.rest_starts(open) {
                    let start = self.pos + 2;
                    let end = (start..self.src.len())
                        .find(|&i| self.src[i..].starts_with(&close.chars().collect::<Vec<_>>()));
                    let Some(end) = end else {
                        return invalid("an unterminated class name");
                    };
                    let name: String = self.src[start..end].iter().collect();
                    self.pos = end + 2;
                    return match open {
                        "[:" => {
                            let (neg, name) = match name.strip_prefix('^') {
                                Some(n) => (true, n),
                                None => (false, name.as_str()),
                            };
                            match posix(name) {
                                Some(i) if neg => Ok(complement(i)),
                                Some(i) => Ok(i),
                                None => invalid(format!("unknown class [:{name}:]")),
                            }
                        }
                        "[=" => {
                            let mut cs = name.chars();
                            match (cs.next(), cs.next()) {
                                (Some(c), None) => Ok(Item::Set(equivalence(c))),
                                _ => invalid("a bad equivalence class"),
                            }
                        }
                        _ => {
                            let mut cs = name.chars();
                            match (cs.next(), cs.next()) {
                                (Some(c), None) => Ok(Item::Set(class_char(c))),
                                _ => invalid("an unknown collating element"),
                            }
                        }
                    };
                }
            }
        }
        self.pos += 1;
        match c {
            '\\' => self.class_escape(),
            '~' => match self.peek() {
                Some(n) => {
                    self.pos += 1;
                    tilde(n).map_or_else(|| invalid(format!("unknown metacharacter ~{n}")), Ok)
                }
                None => invalid("~ at the end"),
            },
            '"' => Ok(Item::set(DOUBLE_QUOTES)),
            '\'' => Ok(Item::set(SINGLE_QUOTES)),
            c => Ok(Item::Set(class_char(c))),
        }
    }
}

/// The one character a class item stands for, if it is one.
fn single(s: &str) -> Option<char> {
    let mut cs = s.chars();
    match (cs.next(), cs.next(), cs.next()) {
        (Some(c), None, _) => Some(c),
        (Some('\\'), Some(c), None) => Some(match c {
            'n' => '\n',
            't' => '\t',
            c => c,
        }),
        _ if s == "\\u2028" => Some('\u{2028}'),
        _ => None,
    }
}

fn complement(item: Item) -> Item {
    match item {
        Item::Set(s) => Item::Not(format!("[^{s}]")),
        Item::Not(s) => Item::Set(s[2..s.len() - 1].to_string()),
        Item::Never => Item::set("\\s\\S"),
    }
}

/// A `\p{..}` name InDesign knows, as class contents.
fn property(name: &str) -> Option<Item> {
    const CATEGORIES: &[&str] = &[
        "L", "Lu", "Ll", "Lt", "Lm", "Lo", "M", "Mn", "Mc", "Me", "N", "Nd", "Nl", "No", "P", "Pc",
        "Pd", "Ps", "Pe", "Pi", "Pf", "Po", "S", "Sm", "Sc", "Sk", "So", "Z", "Zs", "Zl", "Zp",
        "C", "Cc", "Cf", "Co", "Cn",
    ];
    if CATEGORIES.contains(&name) {
        return Some(Item::Set(format!("\\p{{{name}}}")));
    }
    posix(name)
}

/// A changeTo string of InDesign's GREP dialect as paged's pattern replacement.
pub(crate) fn change(change_to: &str) -> String {
    let src: Vec<char> = change_to.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < src.len() {
        let c = src[i];
        let next = src.get(i + 1).copied();
        i += 1;
        match (c, next) {
            ('$', Some('0')) => {
                out.push_str("$&");
                i += 1;
            }
            ('$', Some(d)) if d.is_ascii_digit() => {
                out.push('$');
                out.push(d);
                i += 1;
            }
            ('$', _) => out.push_str("$$"),
            ('\\', Some(n)) => {
                i += 1;
                match n {
                    'r' => out.push('\n'),
                    'n' => out.push('\u{2028}'),
                    't' => out.push('\t'),
                    '$' => out.push_str("$$"),
                    c => out.push(c),
                }
            }
            ('~', Some(n)) => match tilde(n) {
                Some(Item::Set(s)) => {
                    i += 1;
                    out.push(single(&s).unwrap_or(n));
                }
                Some(_) => i += 1,
                None => out.push('~'),
            },
            (c, _) => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn src(p: &str) -> String {
        find(p, true).unwrap().source
    }

    #[test]
    fn placeholder() {
        assert_eq!(src("abc"), "abc");
    }

    // SCRATCH-HARNESS-BEGIN
    #[test]
    fn scratch_compare() {
        use serde_json::{json, Value};
        let Ok(dir) = std::env::var("P3B_GREP_SCRATCH") else {
            return;
        };
        let path = std::path::Path::new(&dir);
        let text: String = serde_json::from_str(
            &std::fs::read_to_string(path.join("p3b-grep-text.json")).unwrap(),
        )
        .unwrap();
        let pfile = std::env::var("P3B_GREP_PATTERNS").unwrap();
        let rfile = std::env::var("P3B_GREP_RECORDED").unwrap();
        let patterns: Vec<Value> =
            serde_json::from_str(&std::fs::read_to_string(&pfile).unwrap()).unwrap();
        let recorded: Value =
            serde_json::from_str(&std::fs::read_to_string(&rfile).unwrap()).unwrap();
        let only = std::env::var("P3B_GREP_ONLY").ok();
        let paged_text: String = text
            .chars()
            .map(|c| match c {
                '\r' => '\n',
                '\n' => '\u{2028}',
                c => c,
            })
            .collect();
        let back = |s: &str| -> String {
            s.chars()
                .map(|c| match c {
                    '\n' => '\r',
                    '\u{2028}' => '\n',
                    c => c,
                })
                .collect()
        };
        let u16i = |t: &str, b: usize| t[..b].encode_utf16().count();
        let contents = |s: String| -> Value {
            if s == "\n" {
                json!({"enum": "FORCED_LINE_BREAK"})
            } else {
                Value::String(s)
            }
        };
        let mut same = 0;
        let mut total = 0;
        for p in &patterns {
            let id = p["id"].as_str().unwrap();
            if let Some(o) = &only {
                if !id.starts_with(o.as_str()) {
                    continue;
                }
            }
            total += 1;
            let f = p["find"].as_str().unwrap();
            let theirs = &recorded["results"][id];
            let ours: Value = match find(f, true) {
                Err(e) if !e.unsupported => {
                    let mut v = json!({"hits": []});
                    if !p["change"].is_null() {
                        v["changed"] = json!([]);
                        v["after"] = Value::String(text.clone());
                    }
                    v["_note"] = Value::String(e.message);
                    v
                }
                Err(e) => json!({"error": {"number": "unsupported", "message": e.message}}),
                Ok(g) => {
                    let flags = if g.ignore_case { "iu" } else { "u" };
                    match regress::Regex::with_flags(&g.source, flags) {
                        Err(e) => {
                            json!({"error": {"number": "compile", "message": format!("{e}: {}", g.source)}})
                        }
                        Ok(re) => {
                            let ms: Vec<_> = re.find_iter(&paged_text).collect();
                            let hits: Vec<Value> = ms
                                .iter()
                                .map(|m| {
                                    json!([
                                        u16i(&paged_text, m.start()),
                                        contents(back(&paged_text[m.range()]))
                                    ])
                                })
                                .collect();
                            let mut v = json!({"hits": hits, "_src": g.source});
                            if let Some(c) = p["change"].as_str() {
                                let rep = change(c);
                                let mut t = paged_text.clone();
                                let mut spans = Vec::new();
                                for m in ms.iter().rev() {
                                    let hit = paged_wire::FindHit {
                                        text: paged_text[m.range()].to_string(),
                                        groups: (1..m.groups().count())
                                            .map(|g| m.group(g).map(|r| paged_text[r].to_string()))
                                            .collect(),
                                        ..Default::default()
                                    };
                                    let r = paged_canvas::find::replacement_text(
                                        &rep,
                                        paged_wire::FindMode::Pattern,
                                        &hit,
                                    )
                                    .unwrap();
                                    t.replace_range(m.range(), &r);
                                    spans.push((
                                        u16i(&paged_text, m.start()),
                                        r.encode_utf16().count(),
                                        paged_text[m.range()].encode_utf16().count(),
                                    ));
                                }
                                spans.reverse();
                                let after = back(&t);
                                let units: Vec<u16> = after.encode_utf16().collect();
                                let last = spans.last().map_or(0, |x| x.1);
                                let mut shift = 0usize;
                                let changed: Vec<Value> = spans
                                    .iter()
                                    .map(|&(s0, _, hl)| {
                                        let s = s0 - shift;
                                        shift += hl.saturating_sub(last);
                                        let l = last;
                                        let e = (s + l).min(units.len());
                                        let s2 = s.min(units.len());
                                        json!([
                                            s,
                                            contents(String::from_utf16_lossy(&units[s2..e]))
                                        ])
                                    })
                                    .collect();
                                v["changed"] = Value::Array(changed);
                                v["after"] = Value::String(after);
                            }
                            v
                        }
                    }
                }
            };
            let mut diff = None;
            for key in ["error", "hits", "changed", "after"] {
                let a = ours.get(key);
                let b = theirs.get(key);
                let a = if key == "error" {
                    a.map(|e| e["number"].clone())
                } else {
                    a.cloned()
                };
                let b = if key == "error" {
                    b.map(|e| e["number"].clone())
                } else {
                    b.cloned()
                };
                if a != b {
                    diff = Some(key);
                    break;
                }
            }
            match diff {
                None => same += 1,
                Some(k) => {
                    let s = |v: Option<&Value>| {
                        let s = v.map_or("-".to_string(), |v| v.to_string());
                        s.chars().take(400).collect::<String>()
                    };
                    println!(
                        "DIFF {id} {f:?} [{k}] src={}\n   ours  ={}\n   theirs={}",
                        s(ours.get("_src").or(ours.get("_note"))),
                        s(ours.get(k).or(ours.get("error"))),
                        s(theirs.get(k).or(theirs.get("error")))
                    );
                }
            }
        }
        println!("SAME {same} / {total}");
    }
    // SCRATCH-HARNESS-END
}
