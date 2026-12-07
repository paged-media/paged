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

//! InDesign's GREP dialect onto paged's `pattern` find (engine ADR 1346),
//! as recorded with InDesign (`tests/grep`).
//!
//! paged searches a story as an ECMAScript pattern (flags `u`, and `i`
//! unless the case matters): paragraphs separated by `\n`, a forced line
//! break U+2028, its markers in the private use area. InDesign's dialect is
//! Boost's Perl syntax over the story with its own `~` metacharacters,
//! Unicode classes, paragraph anchors and quirks:
//!
//! - a discretionary hyphen, a discretionary line break (U+200B) and a
//!   non-joiner are invisible: no class or `.` matches them, a match runs
//!   across them (`softhy` finds "soft\u{AD}hy"), only naming them finds
//!   them. Every consuming atom here is preceded by `IGNORABLE*`.
//! - `\w` is letters, marks, decimal digits and `_`; `\d` every decimal
//!   digit; `\s` the spaces, tab and both breaks; `\p{L}` is `\p{Ll}` and
//!   `\p{S}` is `\s` (Boost reads one-letter names as its own classes);
//!   inside a class `\p` is the letter. `[[=e=]]` ignores case and accents.
//! - an invalid pattern finds nothing (the adapter answers no hits);
//!   ECMAScript cannot run conditionals, recursion, branch resets or `\G`
//!   (refused as unsupported). Anchored objects, breaks, variables and the
//!   other markers paged's text has no character for cannot match.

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

/// The characters InDesign's GREP does not see (class contents).
const IGNORABLE: &str = "\\xAD\\u200B\\u200C";
/// What may stand before every consuming atom.
const SKIP: &str = "[\\xAD\\u200B\\u200C]*";
/// Class contents: a word character, white space, horizontal and vertical space.
const WORD: &str = "\\p{L}\\p{M}\\p{Nd}_";
const SPACE: &str = "\\t\\n\\u2028\\p{Zs}";
const HSPACE: &str = "\\t\\p{Zs}";
const VSPACE: &str = "\\n\\u2028";
/// The quotes `"` and `'` stand for.
const DOUBLE_QUOTES: &str = "\"\\u201C\\u201D\\u201E\\xAB\\xBB";
const SINGLE_QUOTES: &str = "'\\u2018\\u2019\\u201A\\u2039\\u203A";
const NEVER: &str = "(?!)";

/// What a metacharacter stands for, as one character.
#[derive(Debug, Clone, PartialEq)]
enum Item {
    /// Class contents: `a`, `a-z`, `\p{L}`.
    Set(String),
    /// Everything but these class contents (and the ignorables).
    Not(String),
    /// Nothing paged's text can hold.
    Never,
}

impl Item {
    fn set(s: &str) -> Item {
        Item::Set(s.to_string())
    }
    fn char(c: char) -> Item {
        Item::Set(class_char(c))
    }
    fn complement(self) -> Item {
        match self {
            Item::Set(s) => Item::Not(s),
            Item::Not(s) => Item::Set(s),
            Item::Never => Item::Not(String::new()),
        }
    }
    fn atom(&self) -> String {
        match self {
            Item::Set(s) => format!("[{s}]"),
            Item::Not(s) => format!("[^{s}{IGNORABLE}]"),
            Item::Never => NEVER.to_string(),
        }
    }
}

fn is_ignorable(c: char) -> bool {
    matches!(c, '\u{AD}' | '\u{200B}' | '\u{200C}')
}

/// `c` as class contents.
fn class_char(c: char) -> String {
    match c {
        '\\' | ']' | '[' | '^' | '-' => format!("\\{c}"),
        c if c.is_ascii_graphic() || c == ' ' => c.to_string(),
        c => format!("\\u{{{:X}}}", c as u32),
    }
}

/// InDesign's `~` metacharacters. Page numbers are U+E018-U+E01A, the
/// section marker U+E01B, a footnote reference U+E01C in paged's text. The
/// quotes `~{` `~}` `~[` `~]` follow the text's language in InDesign (a
/// German text's `~{` is „); here they are English.
fn tilde(c: char) -> Option<Item> {
    let ch = |c: char| Some(Item::char(c));
    match c {
        'b' => ch('\n'),
        'e' => ch('\u{2026}'),
        '8' => ch('\u{2022}'),
        '2' => ch('\u{A9}'),
        'r' => ch('\u{AE}'),
        'd' => ch('\u{2122}'),
        '6' => ch('\u{A7}'),
        '7' => ch('\u{B6}'),
        '_' => ch('\u{2014}'),
        '=' => ch('\u{2013}'),
        '-' => ch('\u{AD}'),
        '~' => ch('\u{2011}'),
        'm' => ch('\u{2003}'),
        '>' => ch('\u{2002}'),
        'f' => ch('\u{2001}'),
        '|' => ch('\u{200A}'),
        'S' => ch('\u{A0}'),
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
        'K' => Some(Item::set("\\p{sc=Han}")),
        '#' => Some(Item::set("\\u{E018}-\\u{E01A}")),
        'N' => ch('\u{E018}'),
        'X' => ch('\u{E019}'),
        'V' => ch('\u{E01A}'),
        'x' => ch('\u{E01B}'),
        'F' => ch('\u{E01C}'),
        // Anchored objects, index markers, end nested style, indent to
        // here, right indent tab, the column, frame and page breaks and the
        // text variables have no character in paged's text.
        'a' | 'I' | 'h' | 'i' | 'y' | 'M' | 'R' | 'P' | 'L' | 'E' | 'v' | 'Y' | 'Z' | 'u' | 'T'
        | 'H' | 'O' | 'o' | 'D' | 'l' | '?' => Some(Item::Never),
        _ => None,
    }
}

/// A class name of `[[:name:]]` or `\p{name}`.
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
        "xdigit" => Item::set("\\p{Nd}A-Fa-f"),
        "blank" | "h" => Item::set(HSPACE),
        "v" => Item::set(VSPACE),
        "cntrl" => Item::set("\\p{Cc}\\u2028"),
        "graph" => Item::Not(SPACE.to_string()),
        "print" => Item::Not(String::new()),
        "unicode" => Item::set("\\u{100}-\\u{10FFFF}"),
        _ => return None,
    })
}

/// `\p{name}`: Boost's class names first (case-insensitive, so `L` is
/// lower case and `S` white space), then the two-letter categories.
fn property(name: &str) -> Option<Item> {
    const CATEGORIES: &[&str] = &[
        "Lu", "Ll", "Lt", "Lm", "Lo", "Mn", "Mc", "Me", "Nd", "Nl", "No", "Pc", "Pd", "Ps", "Pe",
        "Pi", "Pf", "Po", "Sm", "Sc", "Sk", "So", "Zs", "Zl", "Zp", "Cc", "Cf", "Co",
    ];
    if let Some(item) = posix(&name.to_ascii_lowercase()) {
        return Some(item);
    }
    if let Some(c) = CATEGORIES.iter().find(|c| c.eq_ignore_ascii_case(name)) {
        return Some(Item::Set(format!("\\p{{{c}}}")));
    }
    name.eq_ignore_ascii_case("letter")
        .then(|| Item::set("\\p{L}"))
}

/// The base letters `[[=x=]]` folds onto, with every precomposed Latin
/// letter of either case on them (InDesign ignores case and accents).
const EQUIVALENTS: &[(char, &str)] = &[
    ('a', "aàáâãäåāăąAÀÁÂÃÄÅĀĂĄ"),
    ('c', "cçćĉċčCÇĆĈĊČ"),
    ('d', "dďđDĎĐ"),
    ('e', "eèéêëēĕėęěEÈÉÊËĒĔĖĘĚ"),
    ('g', "gĝğġģGĜĞĠĢ"),
    ('h', "hĥħHĤĦ"),
    ('i', "iìíîïĩīĭįIÌÍÎÏĨĪĬĮİ"),
    ('j', "jĵJĴ"),
    ('k', "kķKĶ"),
    ('l', "lĺļľłLĹĻĽŁ"),
    ('n', "nñńņňNÑŃŅŇ"),
    ('o', "oòóôõöøōŏőOÒÓÔÕÖØŌŎŐ"),
    ('r', "rŕŗřRŔŖŘ"),
    ('s', "sśŝşšSŚŜŞŠ"),
    ('t', "tţťTŢŤ"),
    ('u', "uùúûüũūŭůűųUÙÚÛÜŨŪŬŮŰŲ"),
    ('w', "wŵWŴ"),
    ('y', "yýÿŷYÝŸŶ"),
    ('z', "zźżžZŹŻŽ"),
];

fn equivalence(c: char) -> String {
    match EQUIVALENTS.iter().find(|(_, set)| set.contains(c)) {
        Some((_, set)) => set.chars().map(class_char).collect(),
        None => class_char(c),
    }
}

/// The length range of what a pattern matches: Boost refuses a lookbehind
/// whose alternatives or repeats differ in length.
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
            max: self.max.zip(o.max).filter(|(a, b)| a == b).map(|(a, _)| a),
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
    /// The capturing groups opened so far and the names of named ones.
    groups: usize,
    names: Vec<String>,
    /// Groups added to emulate atomic groups and possessive quantifiers.
    extra: usize,
    /// Whether the current top-level alternative names an ignorable.
    names_ignorable: bool,
}

/// `pattern` as paged's pattern source. `case_sensitive` is the case the
/// pattern starts in (InDesign's GREP has no such option: true there); an
/// inline `(?i)` at its start turns it off.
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
        names_ignorable: false,
    };
    // Modes at the very start are the whole pattern's.
    while t.leading_modes() {}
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
        let found = self.peek() == Some(c);
        self.pos += usize::from(found);
        found
    }
    fn ahead(&self, s: &str) -> bool {
        s.chars()
            .enumerate()
            .all(|(i, c)| self.peek_at(i) == Some(c))
    }

    fn leading_modes(&mut self) -> bool {
        let save = self.pos;
        if self.ahead("(?") {
            self.pos += 2;
            if let Some((flags, ')')) = self.modes() {
                self.flags = flags;
                return true;
            }
        }
        self.pos = save;
        false
    }

    /// The letters of a mode group after `(?`, through `)` or `:`.
    fn modes(&mut self) -> Option<(Flags, char)> {
        let save = self.pos;
        let mut flags = self.flags;
        let mut on = true;
        while let Some(c) = self.peek() {
            self.pos += 1;
            match c {
                'i' => flags.icase = on,
                's' => flags.dotall = on,
                'm' => flags.multiline = on,
                'x' => flags.extended = on,
                '-' if on => on = false,
                ')' | ':' if self.pos - save > 1 || c == ':' => return Some((flags, c)),
                _ => break,
            }
        }
        self.pos = save;
        None
    }

    /// Alternatives up to the end of the group (its `)` not consumed).
    fn alternation(&mut self, depth: usize) -> Result<Width, GrepError> {
        // A mode switched inside a group lasts to its end, across `|`.
        let mut wraps: Vec<&'static str> = Vec::new();
        let mut width: Option<Width> = None;
        loop {
            let start = self.out.len();
            self.names_ignorable &= depth > 0;
            let w = self.sequence(depth, &mut wraps, start)?;
            width = Some(width.map_or(w, |x| x.or(w)));
            for _ in &wraps {
                self.out.push(')');
            }
            // A match does not start on a character InDesign does not see.
            if depth == 0 && !self.names_ignorable {
                self.out.insert_str(start, &format!("(?![{IGNORABLE}])"));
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
                    while self.peek().is_some_and(|c| c != '\n' && c != '\r') {
                        self.pos += 1;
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
            match self.peek() {
                None | Some('|') => break,
                Some(')') if depth == 0 => return invalid("unbalanced )"),
                Some(')') => break,
                _ => {}
            }
            // `X\KY`: what came before is a lookbehind.
            if self.ahead("\\K") {
                self.pos += 2;
                if depth > 0 || !wraps.is_empty() {
                    return unsupported("\\K inside a group");
                }
                self.out.insert_str(alt_start, "(?<=");
                self.out.push(')');
                width = Width::ZERO;
                continue;
            }
            // A mode switched in the middle of the pattern.
            if self.ahead("(?") {
                let save = self.pos;
                self.pos += 2;
                if let Some((flags, ')')) = self.modes() {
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
            width = width.then(if quantifiable {
                self.quantifier(w, atom_start, groups_before)?
            } else if matches!(self.peek(), Some('*' | '+' | '?')) {
                return invalid("nothing to repeat");
            } else {
                w
            });
        }
        Ok(width)
    }

    /// A consuming atom: what InDesign does not see may come before it.
    fn consume(&mut self, atom: &str) -> Result<(Width, bool), GrepError> {
        self.out.push_str(SKIP);
        self.out.push_str(atom);
        Ok((Width::ONE, true))
    }

    fn item(&mut self, item: Item) -> Result<(Width, bool), GrepError> {
        if let Item::Set(s) = &item {
            self.names_ignorable |=
                s.contains("\\u{AD}") || s.contains("\\u{200B}") || s.contains("\\u{200C}");
        }
        self.consume(&item.atom())
    }

    /// One atom; answers its width and whether a quantifier may follow.
    fn atom(&mut self, depth: usize) -> Result<(Width, bool), GrepError> {
        let c = self.src[self.pos];
        self.pos += 1;
        let assertion = |t: &mut Self, s: &str| {
            t.out.push_str(s);
            Ok((Width::ZERO, false))
        };
        match c {
            '(' => self.group(depth).map(|w| (w, true)),
            '[' => {
                let item = self.class()?;
                self.consume(&item)
            }
            '\\' => self.escape(),
            '~' => match self.peek().and_then(tilde) {
                Some(item) => {
                    self.pos += 1;
                    self.item(item)
                }
                // An unknown `~x` is a tilde, then `x`.
                None => self.item(Item::char('~')),
            },
            '.' if self.flags.dotall => self.consume(&Item::Not(String::new()).atom()),
            '.' => self.consume(&Item::Not(VSPACE.to_string()).atom()),
            '^' if self.flags.multiline => assertion(self, "(?<![^\\n\\u2028])"),
            '$' if self.flags.multiline => assertion(self, "(?![^\\n\\u2028])"),
            '^' | '$' => assertion(self, if c == '^' { "^" } else { "$" }),
            '"' => self.consume(&format!("[{DOUBLE_QUOTES}]")),
            '\'' => self.consume(&format!("[{SINGLE_QUOTES}]")),
            '*' | '+' | '?' => invalid("nothing to repeat"),
            '{' if self.quantifier_ahead(self.pos - 1) => invalid("nothing to repeat"),
            c => self.item(Item::char(c)),
        }
    }

    /// Whether `{` at `at` starts a quantifier `{n}`, `{n,}` or `{n,m}`.
    fn quantifier_ahead(&self, at: usize) -> bool {
        let digits = |i: usize| {
            (i..self.src.len())
                .find(|&j| !self.src[j].is_ascii_digit())
                .unwrap_or(self.src.len())
        };
        let i = digits(at + 1);
        if i == at + 1 {
            return false;
        }
        let i = if self.src.get(i) == Some(&',') {
            digits(i + 1)
        } else {
            i
        };
        self.src.get(i) == Some(&'}')
    }

    fn number(&mut self) -> Option<u32> {
        let start = self.pos;
        while self.peek().is_some_and(|c| c.is_ascii_digit()) {
            self.pos += 1;
        }
        self.src[start..self.pos]
            .iter()
            .collect::<String>()
            .parse()
            .ok()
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
                    self.number()
                } else {
                    Some(a)
                };
                if b.is_some_and(|b| b < a) {
                    return invalid("a bad repeat range");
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
        // The skip before the atom repeats with it.
        self.out.insert_str(atom_start, "(?:");
        self.out.push(')');
        self.out.push_str(&text);
        if self.eat('?') {
            self.out.push('?');
        } else if self.eat('+') {
            self.atomic(atom_start, groups_before)?;
        }
        if matches!(self.peek(), Some('*' | '+' | '?')) {
            return invalid("a nested quantifier");
        }
        Ok(Width {
            min: w.min * min,
            max: w.max.zip(max).map(|(a, b)| a * b),
        })
    }

    /// An atomic group around the output from `atom_start`: `(?=(X))\n`.
    /// The added group would move the numbers of groups inside or after it,
    /// so those are refused.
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
        let (mut lookbehind, mut zero, mut atomic) = (false, false, false);
        if !self.eat('?') {
            self.capture()?;
            self.out.push('(');
        } else {
            match (self.peek(), self.peek_at(1)) {
                (Some('#'), _) => {
                    while let Some(c) = self.peek() {
                        self.pos += 1;
                        if c == ')' {
                            return Ok(Width::ZERO);
                        }
                    }
                    return invalid("an unterminated comment");
                }
                (Some(':'), _) => {
                    self.pos += 1;
                    self.out.push_str("(?:");
                }
                (Some(c @ ('=' | '!')), _) => {
                    self.pos += 1;
                    self.out.push_str(&format!("(?{c}"));
                    zero = true;
                }
                (Some('<'), Some(c @ ('=' | '!'))) => {
                    self.pos += 2;
                    self.out.push_str(&format!("(?<{c}"));
                    (zero, lookbehind) = (true, true);
                }
                (Some('>'), _) => {
                    self.pos += 1;
                    self.out.push_str("(?:");
                    atomic = true;
                }
                (Some('<'), _) => {
                    self.pos += 1;
                    let name = self.name('>')?;
                    if self.names.contains(&name) {
                        return unsupported(format!("the group name {name} twice"));
                    }
                    self.names.push(name.clone());
                    self.capture()?;
                    self.out.push_str(&format!("(?<{name}>"));
                }
                (Some('('), _) => return unsupported("conditional patterns"),
                (Some('|'), _) => return unsupported("branch reset groups"),
                (Some('R' | '&' | '0'..='9' | '+'), _) => return unsupported("recursive patterns"),
                // `(?'name'…)`, `(?P<name>…)` and `(?P=name)` find nothing in
                // InDesign.
                (Some('\'' | 'P'), _) => return invalid("an unknown group syntax"),
                _ => match self.modes() {
                    Some((flags, ':')) => {
                        self.out.push_str(match (flags.icase, self.flags.icase) {
                            (true, false) => "(?i:",
                            (false, true) => "(?-i:",
                            _ => "(?:",
                        });
                        self.flags = flags;
                    }
                    _ => return invalid("an unknown group"),
                },
            }
        }
        let w = self.alternation(depth + 1)?;
        if !self.eat(')') {
            return invalid("a missing )");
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

    fn capture(&mut self) -> Result<(), GrepError> {
        if self.extra > 0 {
            return unsupported("a capturing group after an atomic group");
        }
        self.groups += 1;
        Ok(())
    }

    fn name(&mut self, close: char) -> Result<String, GrepError> {
        let start = self.pos;
        while let Some(c) = self.peek() {
            self.pos += 1;
            if c == close && self.pos - 1 > start {
                return Ok(self.src[start..self.pos - 1].iter().collect());
            }
            if !(c.is_ascii_alphanumeric() || c == '_') {
                break;
            }
        }
        invalid("a bad group name")
    }

    /// A backslash escape outside a class.
    fn escape(&mut self) -> Result<(Width, bool), GrepError> {
        let Some(c) = self.peek() else {
            return invalid("\\ at the end");
        };
        self.pos += 1;
        let w = format!("[{WORD}]");
        let assertion = |t: &mut Self, s: String| {
            t.out.push_str(&s);
            Ok((Width::ZERO, false))
        };
        match c {
            'b' => assertion(self, format!("(?:(?<={w})(?!{w})|(?<!{w})(?={w}))")),
            'B' => assertion(self, format!("(?:(?<={w})(?={w})|(?<!{w})(?!{w}))")),
            '<' => assertion(self, format!("(?<!{w})(?={w})")),
            '>' => assertion(self, format!("(?<={w})(?!{w})")),
            'A' | '`' => assertion(self, "^".into()),
            'z' => assertion(self, "$".into()),
            'Z' => assertion(self, "(?=[\\n\\u2028]?$)".into()),
            'G' => unsupported("\\G"),
            // A quote escaped outside a class finds nothing in InDesign.
            '"' | '\'' => self.consume(NEVER),
            'E' => Ok((Width::ZERO, false)),
            'Q' => {
                let mut width = Width::ZERO;
                while self.pos < self.src.len() && !self.ahead("\\E") {
                    let c = self.src[self.pos];
                    self.pos += 1;
                    let (w, _) = self.item(Item::char(c))?;
                    width = width.then(w);
                }
                self.pos = (self.pos + 2).min(self.src.len());
                Ok((width, false))
            }
            'X' => self.consume(&format!("(?:[^\\p{{M}}{IGNORABLE}]\\p{{M}}*)")),
            'C' => self.consume(&Item::Not(VSPACE.to_string()).atom()),
            'R' => self.consume(&format!("[{VSPACE}]")),
            '1'..='9' => {
                self.pos -= 1;
                let n = self.number().unwrap_or(0) as usize;
                self.backreference(n)
            }
            'g' => {
                let n = if self.eat('{') {
                    let negative = self.eat('-');
                    if !self.peek().is_some_and(|c| c.is_ascii_digit()) {
                        let name = self.name('}')?;
                        return self.named_backreference(name);
                    }
                    let n = self.number().unwrap_or(0) as i64;
                    if !self.eat('}') {
                        return invalid("a bad \\g");
                    }
                    if negative {
                        self.groups as i64 + 1 - n
                    } else {
                        n
                    }
                } else {
                    i64::from(self.number().unwrap_or(0))
                };
                self.backreference(usize::try_from(n).unwrap_or(0))
            }
            'k' => {
                let close = match self.peek() {
                    Some('<') => '>',
                    Some('\'') => '\'',
                    Some('{') => '}',
                    _ => return invalid("a bad \\k"),
                };
                self.pos += 1;
                let name = self.name(close)?;
                self.named_backreference(name)
            }
            'p' | 'P' => {
                let name: String = if self.eat('{') {
                    let start = self.pos;
                    while self.peek().is_some_and(|c| c != '}') {
                        self.pos += 1;
                    }
                    if !self.eat('}') {
                        return invalid("a bad \\p{}");
                    }
                    self.src[start..self.pos - 1].iter().collect()
                } else {
                    match self.peek() {
                        Some(n) => {
                            self.pos += 1;
                            n.to_string()
                        }
                        None => return invalid("a bad \\p"),
                    }
                };
                match property(&name) {
                    Some(item) if c == 'P' => self.item(item.complement()),
                    Some(item) => self.item(item),
                    None => invalid(format!("an unknown property {name}")),
                }
            }
            _ => {
                self.pos -= 1;
                let item = self.class_escape(false)?;
                self.item(item)
            }
        }
    }

    fn backreference(&mut self, n: usize) -> Result<(Width, bool), GrepError> {
        if n == 0 || n > self.groups {
            return invalid(format!("no group {n}"));
        }
        self.consume(&format!("\\{n}"))?;
        Ok((Width::ANY, true))
    }

    fn named_backreference(&mut self, name: String) -> Result<(Width, bool), GrepError> {
        if !self.names.contains(&name) {
            return invalid(format!("no group {name}"));
        }
        self.consume(&format!("\\k<{name}>"))?;
        Ok((Width::ANY, true))
    }

    fn hex(&mut self) -> Result<Item, GrepError> {
        let start = self.pos;
        let digits: String = if self.eat('{') {
            while self.peek().is_some_and(|c| c.is_ascii_hexdigit()) {
                self.pos += 1;
            }
            if !self.eat('}') {
                return invalid("a bad \\x{}");
            }
            self.src[start + 1..self.pos - 1].iter().collect()
        } else {
            while self.pos - start < 2 && self.peek().is_some_and(|c| c.is_ascii_hexdigit()) {
                self.pos += 1;
            }
            self.src[start..self.pos].iter().collect()
        };
        let code = u32::from_str_radix(&digits, 16).unwrap_or(0);
        match char::from_u32(code) {
            Some(c) => Ok(Item::char(c)),
            // InDesign's text is code points: a surrogate never matches.
            None if (0xD800..0xE000).contains(&code) => Ok(Item::Never),
            None => invalid("a code point beyond Unicode"),
        }
    }

    /// An escape standing for a character or a class, after `\`. In a
    /// class, `\p` is the letter and a quote any quote of its kind.
    fn class_escape(&mut self, in_class: bool) -> Result<Item, GrepError> {
        let Some(c) = self.peek() else {
            return invalid("\\ at the end");
        };
        self.pos += 1;
        Ok(match c {
            'r' => Item::char('\n'),
            'n' => Item::char('\u{2028}'),
            't' => Item::char('\t'),
            'f' => Item::char('\u{C}'),
            'e' => Item::char('\u{1B}'),
            'a' => Item::char('\u{7}'),
            'w' => Item::set(WORD),
            'W' => Item::Not(WORD.into()),
            'd' => Item::set("\\p{Nd}"),
            'D' => Item::Not("\\p{Nd}".into()),
            's' => Item::set(SPACE),
            'S' => Item::Not(SPACE.into()),
            'l' => Item::set("\\p{Ll}"),
            'L' => Item::Not("\\p{Ll}".into()),
            'u' => Item::set("\\p{Lu}"),
            'U' => Item::Not("\\p{Lu}".into()),
            'h' => Item::set(HSPACE),
            'H' => Item::Not(HSPACE.into()),
            'v' => Item::set(VSPACE),
            'V' => Item::Not(VSPACE.into()),
            'x' => self.hex()?,
            '"' if in_class => Item::set(DOUBLE_QUOTES),
            '\'' if in_class => Item::set(SINGLE_QUOTES),
            'c' => match self.peek() {
                Some(l) if l.is_ascii_alphabetic() => {
                    self.pos += 1;
                    Item::char(char::from(l.to_ascii_uppercase() as u8 - 64))
                }
                _ => return invalid("a bad \\c"),
            },
            '0' => {
                let mut v = 0;
                while v < 0o40 && self.peek().is_some_and(|c| ('0'..='7').contains(&c)) {
                    v = v * 8 + self.peek().and_then(|c| c.to_digit(8)).unwrap_or(0);
                    self.pos += 1;
                }
                Item::char(char::from_u32(v).unwrap_or('\0'))
            }
            'b'
            | 'B'
            | 'A'
            | 'z'
            | 'Z'
            | 'G'
            | 'Q'
            | 'E'
            | 'K'
            | 'X'
            | 'C'
            | 'R'
            | 'g'
            | 'k'
            | '1'..='9'
                if in_class =>
            {
                return invalid(format!("\\{c} in a class"))
            }
            // Any other escaped character is itself (`\M` is M, `\-` a hyphen).
            c => Item::char(c),
        })
    }

    /// A bracketed class after `[`, as one atom.
    fn class(&mut self) -> Result<String, GrepError> {
        let negated = self.eat('^');
        let mut items: Vec<Item> = Vec::new();
        let mut first = true;
        loop {
            match self.peek() {
                None => return invalid("a missing ]"),
                Some(']') if !first => {
                    self.pos += 1;
                    break;
                }
                _ => {}
            }
            first = false;
            let (item, single) = self.class_item()?;
            // A range: two single characters around `-`.
            if self.peek() == Some('-') && !matches!(self.peek_at(1), Some(']') | None) {
                let Some(lo) = single else {
                    return invalid("a range from a class");
                };
                self.pos += 1;
                let (_, hi) = self.class_item()?;
                match hi {
                    Some(hi) if hi >= lo => {
                        items.push(Item::Set(format!("{}-{}", class_char(lo), class_char(hi))))
                    }
                    _ => return invalid("a bad range"),
                }
                continue;
            }
            items.push(item);
        }
        let mut sets = String::new();
        let mut nots = Vec::new();
        for item in items {
            match item {
                Item::Set(s) => sets.push_str(&s),
                Item::Not(s) => nots.push(s),
                Item::Never => {}
            }
        }
        self.names_ignorable |= !negated
            && (sets.contains("\\u{AD}")
                || sets.contains("\\u{200B}")
                || sets.contains("\\u{200C}"));
        if nots.is_empty() {
            return Ok(if negated {
                Item::Not(sets).atom()
            } else {
                format!("[{sets}]")
            });
        }
        let union = |ignorable: &str| {
            let mut parts = vec![format!("[{sets}]")];
            parts.extend(nots.iter().map(|n| format!("[^{n}{ignorable}]")));
            parts.join("|")
        };
        Ok(if negated {
            format!("(?:(?!{})[^{IGNORABLE}])", union(""))
        } else {
            format!("(?:{})", union(IGNORABLE))
        })
    }

    /// One member of a class, and the character it is when it is one.
    fn class_item(&mut self) -> Result<(Item, Option<char>), GrepError> {
        for (open, close) in [("[:", ":]"), ("[=", "=]"), ("[.", ".]")] {
            if !self.ahead(open) {
                continue;
            }
            let start = self.pos + 2;
            let close: Vec<char> = close.chars().collect();
            let Some(end) = (start..self.src.len()).find(|&i| self.src[i..].starts_with(&close))
            else {
                return invalid("an unterminated class name");
            };
            let name: String = self.src[start..end].iter().collect();
            self.pos = end + 2;
            let mut chars = name.chars();
            let one = match (chars.next(), chars.next()) {
                (Some(c), None) => Some(c),
                _ => None,
            };
            return match (open, one) {
                ("[:", _) => {
                    let (negated, name) = match name.strip_prefix('^') {
                        Some(n) => (true, n),
                        None => (false, name.as_str()),
                    };
                    match posix(name) {
                        Some(i) if negated => Ok((i.complement(), None)),
                        Some(i) => Ok((i, None)),
                        None => invalid(format!("an unknown class [:{name}:]")),
                    }
                }
                ("[=", Some(c)) => Ok((Item::Set(equivalence(c)), None)),
                ("[.", Some(c)) => Ok((Item::char(c), Some(c))),
                _ => invalid("an unknown collating element"),
            };
        }
        let c = self.src[self.pos];
        self.pos += 1;
        let single = |item: Item| {
            let one = match &item {
                Item::Set(s) => char_of(s),
                _ => None,
            };
            Ok((item, one))
        };
        match c {
            '\\' => {
                let item = self.class_escape(true)?;
                single(item)
            }
            '~' => match self.peek().and_then(tilde) {
                Some(item) => {
                    self.pos += 1;
                    single(item)
                }
                None => single(Item::char('~')),
            },
            '"' => Ok((Item::set(DOUBLE_QUOTES), None)),
            '\'' => Ok((Item::set(SINGLE_QUOTES), None)),
            c => Ok((Item::char(c), Some(c))),
        }
    }
}

/// The one character class contents written by [`class_char`] stand for.
fn char_of(s: &str) -> Option<char> {
    let mut cs = s.chars();
    match (cs.next(), cs.next(), cs.next()) {
        (Some(c), None, _) => Some(c),
        (Some('\\'), Some(c), None) => Some(c),
        _ => s
            .strip_prefix("\\u{")
            .and_then(|h| h.strip_suffix('}'))
            .and_then(|h| u32::from_str_radix(h, 16).ok())
            .and_then(char::from_u32),
    }
}

/// A changeTo string of InDesign's GREP dialect as paged's pattern
/// replacement: `$0` the found text, `$1`…`$9` its groups (one digit: `$10`
/// is group 1 and a zero), `\r` a paragraph, `\n` a forced line break, `\t`,
/// `\x{…}`, `\\`, `\$`, the `~` characters; every other `$` is a dollar and
/// every other escape stays as written. InDesign's case changes (`\u`, `\l`,
/// `\U`, `\L`) and the characters paged's text has none for are refused.
pub(crate) fn change(change_to: &str) -> Result<String, GrepError> {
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
                // A single digit, as InDesign reads it.
                let zero = if src.get(i + 1).is_some_and(char::is_ascii_digit) {
                    "0"
                } else {
                    ""
                };
                out.push_str(&format!("${zero}{d}"));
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
                    '\\' => out.push('\\'),
                    'u' | 'l' | 'U' | 'L' => {
                        return unsupported(format!("the case change \\{n} in a replacement"))
                    }
                    'x' => {
                        let mut t = Translator {
                            src: src.clone(),
                            pos: i,
                            out: String::new(),
                            flags: Flags {
                                icase: false,
                                dotall: false,
                                multiline: true,
                                extended: false,
                            },
                            groups: 0,
                            names: Vec::new(),
                            extra: 0,
                            names_ignorable: false,
                        };
                        match t.hex() {
                            Ok(Item::Set(s)) => out.extend(char_of(&s)),
                            _ => return invalid("a bad \\x in a replacement"),
                        }
                        i = t.pos;
                    }
                    n => {
                        out.push('\\');
                        out.push(n);
                    }
                }
            }
            ('~', Some('#')) => {
                out.push('\u{E018}');
                i += 1;
            }
            // A footnote cannot be put in: InDesign writes the two characters.
            ('~', Some('F')) => out.push('~'),
            ('~', Some(n)) => match tilde(n) {
                Some(Item::Set(s)) if char_of(&s).is_some() => {
                    out.extend(char_of(&s));
                    i += 1;
                }
                // Breaks, end nested style, the tabs to here and to the
                // right indent: InDesign puts them in, paged has none.
                _ if "MRPLEhiy".contains(n) => {
                    return unsupported(format!("~{n} in a replacement"))
                }
                // Anything else stays a tilde, as InDesign writes it.
                _ => out.push('~'),
            },
            (c, _) => out.push(c),
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn src(p: &str) -> String {
        find(p, true).unwrap().source
    }

    /// The translation's matches in paged's spelling of a text.
    fn hits(p: &str, text: &str) -> Vec<String> {
        let g = find(p, true).unwrap_or_else(|e| panic!("{p}: {e:?}"));
        let flags = if g.ignore_case { "iu" } else { "u" };
        let re = regress::Regex::with_flags(&g.source, flags)
            .unwrap_or_else(|e| panic!("{p} -> {}: {e}", g.source));
        re.find_iter(text)
            .map(|m| text[m.range()].to_string())
            .collect()
    }

    fn refused(p: &str) -> GrepError {
        find(p, true).expect_err(p)
    }

    #[test]
    fn every_recorded_pattern_translates_to_a_pattern_paged_compiles() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/grep/patterns.json");
        let patterns: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for p in patterns.as_array().unwrap() {
            let find_what = p["find"].as_str().unwrap();
            if let Ok(g) = find(find_what, true) {
                let flags = if g.ignore_case { "iu" } else { "u" };
                if let Err(e) = regress::Regex::with_flags(&g.source, flags) {
                    panic!("{find_what} -> {}: {e}", g.source);
                }
            }
        }
    }

    #[test]
    fn breaks_classes_and_anchors() {
        let text = "Caf\u{E9} na\u{EF}ve 12\u{2028}soft\u{AD}hy\n\n\u{663}\u{664} x_y \u{B2}";
        assert_eq!(hits("\\r", text), ["\n", "\n"]);
        assert_eq!(hits("\\n", text), ["\u{2028}"]);
        assert_eq!(hits("\\w+", text)[..3], ["Caf\u{E9}", "na\u{EF}ve", "12"]);
        assert_eq!(hits("\\d+", text), ["12", "\u{663}\u{664}"]);
        assert_eq!(
            hits("^\\w+", text),
            ["Caf\u{E9}", "soft\u{AD}hy", "\u{663}\u{664}"]
        );
        assert_eq!(hits("\\w+$", text), ["12", "soft\u{AD}hy"]);
        assert_eq!(hits("(?-m)^\\w+", text), ["Caf\u{E9}"]);
        assert_eq!(hits("softhy|soft.hy", text), ["soft\u{AD}hy"]);
        assert_eq!(hits("~-", text), ["\u{AD}"]);
        assert_eq!(hits("\\bx_y\\b|\\<n|e\\>", text), ["n", "e", "x_y"]);
        assert_eq!(hits("[[:punct:][:alpha:]]+", text)[3], "x_y");
        assert_eq!(
            hits("[[=E=]]", "e\u{E9}E\u{C9}\u{EA}a"),
            ["e", "\u{E9}", "E", "\u{C9}", "\u{EA}"]
        );
        assert_eq!(hits("\\p{L}+|\\p{Letter}+", "aB"), ["a", "B"]);
        assert_eq!(hits("[\\p{L}]", "pLa{"), ["p", "L", "{"]);
        assert_eq!(hits(".", "a\u{AD}\u{200B}\nb"), ["a", "b"]);
        assert_eq!(hits("(?s).", "a\n"), ["a", "\n"]);
        assert_eq!(hits("[^a]", "ab\u{200C}"), ["b"]);
        assert_eq!(hits("[^\\w\\s]", "a ,\u{AD}"), [","]);
        assert_eq!(hits("[\\W\\d]", "a1,"), ["1", ","]);
    }

    #[test]
    fn metacharacters_quotes_and_markers() {
        assert_eq!(
            hits("~_~=~e~8", "\u{2014}\u{2013}\u{2026}\u{2022}"),
            ["\u{2014}\u{2013}\u{2026}\u{2022}"]
        );
        assert_eq!(
            hits("~S|~s|~<|~|", "\u{A0}\u{202F}\u{2009}\u{200A}").len(),
            4
        );
        assert_eq!(
            hits("\"", "\"\u{201C}\u{201D}\u{201E}\u{AB}'"),
            ["\"", "\u{201C}", "\u{201D}", "\u{201E}", "\u{AB}"]
        );
        assert_eq!(
            hits("'", "'\u{2018}\u{2019}\u{201A}\u{2039}\""),
            ["'", "\u{2018}", "\u{2019}", "\u{201A}", "\u{2039}"]
        );
        assert_eq!(hits("~\"|~'", "\"\u{201C}'"), ["\"", "'"]);
        assert_eq!(
            hits("~#", "1\u{E018}\u{E019}\u{E01A}"),
            ["\u{E018}", "\u{E019}", "\u{E01A}"]
        );
        assert_eq!(hits("~x|~F", "\u{E01B}\u{E01C}"), ["\u{E01B}", "\u{E01C}"]);
        assert_eq!(
            hits("~K+", "\u{6771}\u{4EAC}\u{306E}"),
            ["\u{6771}\u{4EAC}"]
        );
        assert_eq!(hits("a~a|~M|~v", "a\u{FFFC}b"), Vec::<String>::new());
        assert_eq!(hits("~!", "a~!b"), ["~!"]);
        assert_eq!(
            hits("\\x{e9}\\xe9|\\x{1F600}", "\u{E9}\u{E9} \u{1F600}"),
            ["\u{E9}\u{E9}", "\u{1F600}"]
        );
        assert_eq!(hits("\\x{d83d}", "\u{1F600}"), Vec::<String>::new());
        assert_eq!(hits("\\M\\-\\@", "M-@"), ["M-@"]);
        assert_eq!(hits("\\Qa.b\\E", "a.b axb"), ["a.b"]);
    }

    #[test]
    fn groups_lookaround_quantifiers_and_modes() {
        assert_eq!(hits("(\\w+) \\1", "the the cat"), ["the the"]);
        assert_eq!(
            hits("(?<w>\\w+) \\k<w>|(x) \\g{-1}", "aa aa x x"),
            ["aa aa", "x x"]
        );
        assert_eq!(hits("\\$\\K\\d+", "$5 6"), ["5"]);
        assert_eq!(hits("(?<=\\$)\\d+(?=%)", "$5% 6%"), ["5"]);
        assert_eq!(
            hits("<b>.*?</b>", "<b>1</b><b>2</b>"),
            ["<b>1</b>", "<b>2</b>"]
        );
        assert_eq!(hits("\\d*+5|(?>\\d+)5", "12345"), Vec::<String>::new());
        assert_eq!(hits("\\d++", "123 4"), ["123", "4"]);
        assert_eq!(hits("(?i)abc", "ABC abc Abc"), ["ABC", "abc", "Abc"]);
        assert_eq!(hits("a(?i)BC", "ABC abc Abc"), ["abc"]);
        assert_eq!(hits("(?i:A)bc", "ABC abc Abc"), ["abc", "Abc"]);
        assert_eq!(hits("(?x) a b # c", "ab a b"), ["ab"]);
        assert!(find("(?i)abc", true).unwrap().ignore_case);
        assert_eq!(
            src("a{,2}"),
            format!("(?![{IGNORABLE}]){SKIP}[a]{SKIP}[{{]{SKIP}[,]{SKIP}[2]{SKIP}[}}]")
        );
    }

    #[test]
    fn what_indesign_refuses_and_what_paged_cannot_run() {
        for p in [
            "",
            "(",
            "[a",
            "a{2,1}",
            "*a",
            "\\",
            "(?<=a|bc)t",
            "(?<=a+)b",
            "[z-a]",
            "[\\w-z]",
            "\\1",
            "(?P<w>a)",
            "(?'w'a)",
            "\\p{Greek}",
            "\\p{N}",
            "[[.hyphen.]]",
        ] {
            assert!(!refused(p).unsupported, "{p}");
        }
        for p in [
            "(a)?(?(1)b|c)",
            "(?R)",
            "\\G\\w",
            "(?|(a)|(b))",
            "(?>(a))",
            "(?>a)(b)",
        ] {
            assert!(refused(p).unsupported, "{p}");
        }
    }

    #[test]
    fn replacements() {
        let ok = |c: &str| change(c).unwrap();
        assert_eq!(ok("$0[$1]$10"), "$&[$1]$010");
        assert_eq!(ok("$$ $a \\$ $&"), "$$$$ $$a $$ $$&");
        assert_eq!(ok("a\\rb\\nc\\td\\\\e"), "a\nb\u{2028}c\td\\e");
        assert_eq!(ok("\\d\\0\\x{41}"), "\\d\\0A");
        assert_eq!(
            ok("~_~e~#~x~b~k"),
            "\u{2014}\u{2026}\u{E018}\u{E01B}\n\u{200B}"
        );
        assert_eq!(ok("~a~F~v~z~"), "~a~F~v~z~");
        assert!(change("\\u$1").unwrap_err().unsupported);
        assert!(change("~M").unwrap_err().unsupported);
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
        let patterns: Vec<Value> = serde_json::from_str(
            &std::fs::read_to_string(std::env::var("P3B_GREP_PATTERNS").unwrap()).unwrap(),
        )
        .unwrap();
        let recorded: Value = serde_json::from_str(
            &std::fs::read_to_string(std::env::var("P3B_GREP_RECORDED").unwrap()).unwrap(),
        )
        .unwrap();
        let only = std::env::var("P3B_GREP_ONLY").ok();
        let pt: String = text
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
        let cp = |t: &str, b: usize| t[..b].chars().count();
        let contents = |s: String| -> Value {
            if s == "\n" {
                json!({"enum": "FORCED_LINE_BREAK"})
            } else {
                Value::String(s)
            }
        };
        let (mut same, mut total) = (0, 0);
        for p in &patterns {
            let id = p["id"].as_str().unwrap();
            if only.as_ref().is_some_and(|o| !id.starts_with(o.as_str())) {
                continue;
            }
            let theirs = &recorded["results"][id];
            if theirs.is_null() {
                continue;
            }
            total += 1;
            let f = p["find"].as_str().unwrap();
            let ours: Value = match find(f, true) {
                Err(e) if !e.unsupported => {
                    let mut v = json!({"hits": [], "_note": e.message});
                    if !p["change"].is_null() {
                        v["changed"] = json!([]);
                        v["after"] = Value::String(text.clone());
                    }
                    v
                }
                Err(e) => json!({"error": {"number": "unsupported", "message": e.message}}),
                Ok(g) => {
                    let flags = if g.ignore_case { "iu" } else { "u" };
                    match regress::Regex::with_flags(&g.source, flags) {
                        Err(e) => json!({"error": {"number": "compile", "message": format!("{e}: {}", g.source)}}),
                        Ok(re) => {
                            let ms: Vec<_> = re.find_iter(&pt).collect();
                            let hits: Vec<Value> = ms
                                .iter()
                                .map(|m| json!([cp(&pt, m.start()), contents(back(&pt[m.range()]))]))
                                .collect();
                            let mut v = json!({"hits": hits, "_src": g.source});
                            if let Some(c) = p["change"].as_str() {
                                match change(c) {
                                    Err(e) => {
                                        v = json!({"error": {"number": "unsupported-change", "message": e.message}})
                                    }
                                    Ok(rep) => {
                                        let mut t = pt.clone();
                                        let mut spans = Vec::new();
                                        for m in ms.iter().rev() {
                                            let hit = paged_wire::FindHit {
                                                text: pt[m.range()].to_string(),
                                                groups: (1..m.groups().count())
                                                    .map(|g| m.group(g).map(|r| pt[r].to_string()))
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
                                                cp(&pt, m.start()),
                                                r.chars().count(),
                                                pt[m.range()].chars().count(),
                                            ));
                                        }
                                        spans.reverse();
                                        let after = back(&t);
                                        let chars: Vec<char> = after.chars().collect();
                                        let last = spans.last().map_or(0, |x| x.1);
                                        let mut shift = 0usize;
                                        let changed: Vec<Value> = spans
                                            .iter()
                                            .map(|&(s0, _, hl)| {
                                                let s = s0 - shift;
                                                shift += hl.saturating_sub(last);
                                                let e = (s + last).min(chars.len());
                                                let s2 = s.min(chars.len());
                                                json!([s, contents(chars[s2..e].iter().collect())])
                                            })
                                            .collect();
                                        v["changed"] = Value::Array(changed);
                                        v["after"] = Value::String(after);
                                    }
                                }
                            }
                            v
                        }
                    }
                }
            };
            // Enumerations compare as the character they name.
            let norm = |v: Option<&Value>| -> Option<Value> {
                let mut v = v.cloned()?;
                if let Some(a) = v.as_array_mut() {
                    for h in a.iter_mut() {
                        if h[1].is_object() {
                            h[1] = json!("<enum>");
                        }
                    }
                }
                Some(v)
            };
            let mut diff = None;
            for key in ["error", "hits", "changed", "after"] {
                let (a, b) = if key == "error" {
                    (
                        ours.get(key).map(|e| e["number"].clone()),
                        theirs.get(key).map(|e| e["number"].clone()),
                    )
                } else if std::env::var("P3B_GREP_ENUMS").is_ok() {
                    (ours.get(key).cloned(), theirs.get(key).cloned())
                } else {
                    (norm(ours.get(key)), norm(theirs.get(key)))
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
                        s.chars().take(300).collect::<String>()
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
