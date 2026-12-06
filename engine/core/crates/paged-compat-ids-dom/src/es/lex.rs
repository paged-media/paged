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

//! A tokenizer for ExtendScript source, as far as the preprocessor's
//! rewrites need it: it finds strings (ExtendScript's triple-quoted ones
//! included), comments, regular expression literals, template literals,
//! identifiers and punctuators, with their byte offsets, so a rewrite never
//! touches text inside a string or a comment. It is tolerant: text it does
//! not know becomes a one-character punctuator, and an unterminated literal
//! runs to the end of its line (the parser reports the error later).

/// What a token is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    Ident,
    Number,
    /// A string in single or double quotes.
    Str,
    /// ExtendScript's `"""…"""` or `'''…'''`.
    Triple,
    Template,
    Regex,
    Punct,
    Comment,
}

/// One token: its kind, its byte range, and whether a line break comes
/// between it and the token before.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Token {
    pub kind: Kind,
    pub start: usize,
    pub end: usize,
    pub newline_before: bool,
}

impl Token {
    pub fn text<'a>(&self, src: &'a str) -> &'a str {
        &src[self.start..self.end]
    }

    pub fn is(&self, src: &str, text: &str) -> bool {
        self.text(src) == text
    }
}

const PUNCTS: [&str; 41] = [
    ">>>=", "...", "===", "!==", "**=", "<<=", ">>=", ">>>", "&&=", "||=", "??=", "=>", "==", "!=",
    "<=", ">=", "&&", "||", "??", "?.", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=",
    "<<", ">>", "**", "{", "}", "(", ")", "[", "]", ";", ",",
];

/// The keywords after which a `/` starts a regular expression.
const REGEX_AFTER: [&str; 13] = [
    "return",
    "typeof",
    "case",
    "do",
    "else",
    "in",
    "of",
    "new",
    "delete",
    "void",
    "throw",
    "instanceof",
    "yield",
];

/// The reserved words: never the name of a binding or the start of an
/// assignment target.
pub(crate) const KEYWORDS: [&str; 32] = [
    "break",
    "case",
    "catch",
    "class",
    "const",
    "continue",
    "debugger",
    "default",
    "delete",
    "do",
    "else",
    "export",
    "extends",
    "finally",
    "for",
    "function",
    "if",
    "import",
    "in",
    "instanceof",
    "new",
    "return",
    "super",
    "switch",
    "throw",
    "try",
    "typeof",
    "var",
    "void",
    "while",
    "with",
    "let",
];

fn ident_start(c: char) -> bool {
    c.is_alphabetic() || c == '_' || c == '$' || c == '\\'
}

fn ident_part(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '$' || c == '\\' || c == '\u{200c}' || c == '\u{200d}'
}

/// Whether a `/` after `prev` starts a regular expression literal.
fn regex_allowed(src: &str, prev: Option<&Token>) -> bool {
    let Some(prev) = prev else { return true };
    match prev.kind {
        Kind::Number | Kind::Str | Kind::Triple | Kind::Template | Kind::Regex => false,
        Kind::Ident => REGEX_AFTER.contains(&prev.text(src)),
        Kind::Punct => !matches!(prev.text(src), ")" | "]" | "++" | "--"),
        Kind::Comment => true,
    }
}

/// The end of a quoted string that starts at `start` with `quote`: past the
/// closing quote, or at the line break (or the end) of an unterminated one.
fn string_end(src: &str, start: usize, quote: char) -> usize {
    let mut chars = src[start + 1..].char_indices();
    while let Some((i, c)) = chars.next() {
        match c {
            '\\' => {
                chars.next();
            }
            '\n' => return start + 1 + i,
            c if c == quote => return start + 1 + i + 1,
            _ => {}
        }
    }
    src.len()
}

/// The end of a triple-quoted string at `start`, past its closing quotes.
fn triple_end(src: &str, start: usize, quote: &str) -> usize {
    let body = start + 3;
    let mut i = body;
    while i < src.len() {
        if src[i..].starts_with('\\') {
            i += 1 + src[i + 1..].chars().next().map_or(0, char::len_utf8);
            continue;
        }
        if src[i..].starts_with(quote) {
            return i + 3;
        }
        i += src[i..].chars().next().map_or(1, char::len_utf8);
    }
    src.len()
}

fn regex_end(src: &str, start: usize) -> usize {
    let mut in_class = false;
    let mut chars = src[start + 1..].char_indices();
    while let Some((i, c)) = chars.next() {
        match c {
            '\\' => {
                chars.next();
            }
            '\n' => return start + 1 + i,
            '[' => in_class = true,
            ']' => in_class = false,
            '/' if !in_class => {
                let mut end = start + 1 + i + 1;
                for f in src[end..].chars() {
                    if !ident_part(f) {
                        break;
                    }
                    end += f.len_utf8();
                }
                return end;
            }
            _ => {}
        }
    }
    src.len()
}

fn template_end(src: &str, start: usize) -> usize {
    let mut depth = 0usize;
    let mut chars = src[start + 1..].char_indices().peekable();
    while let Some((i, c)) = chars.next() {
        match c {
            '\\' => {
                chars.next();
            }
            '$' if depth == 0 && chars.peek().map(|p| p.1) == Some('{') => {
                chars.next();
                depth = 1;
            }
            '{' if depth > 0 => depth += 1,
            '}' if depth > 0 => depth -= 1,
            '`' if depth == 0 => return start + 1 + i + 1,
            _ => {}
        }
    }
    src.len()
}

fn number_end(src: &str, start: usize) -> usize {
    let mut end = start;
    let mut prev = ' ';
    for c in src[start..].chars() {
        let exponent_sign = (c == '+' || c == '-') && (prev == 'e' || prev == 'E');
        if !(c.is_ascii_alphanumeric() || c == '.' || c == '_' || exponent_sign) {
            break;
        }
        // A hexadecimal literal's `e` is a digit, not an exponent.
        if exponent_sign && src[start..end].starts_with("0x") {
            break;
        }
        end += c.len_utf8();
        prev = c;
    }
    end
}

/// The tokens of `src`, comments included.
pub(crate) fn tokens(src: &str) -> Vec<Token> {
    let mut out: Vec<Token> = Vec::new();
    let mut i = 0;
    let mut newline = false;
    while i < src.len() {
        let rest = &src[i..];
        let c = rest.chars().next().unwrap_or(' ');
        if c == '\n' || c == '\r' || c == '\u{2028}' || c == '\u{2029}' {
            newline = true;
            i += c.len_utf8();
            continue;
        }
        if c.is_whitespace() || c == '\u{feff}' {
            i += c.len_utf8();
            continue;
        }
        let prev = out.iter().rev().find(|t| t.kind != Kind::Comment);
        let (kind, end) = if rest.starts_with("//") {
            (Kind::Comment, i + rest.find('\n').unwrap_or(rest.len()))
        } else if let Some(body) = rest.strip_prefix("/*") {
            let end = body.find("*/").map_or(src.len(), |e| i + 2 + e + 2);
            if src[i..end].contains('\n') {
                newline = true;
            }
            (Kind::Comment, end)
        } else if rest.starts_with("\"\"\"") || rest.starts_with("'''") {
            (Kind::Triple, triple_end(src, i, &rest[..3]))
        } else if c == '"' || c == '\'' {
            (Kind::Str, string_end(src, i, c))
        } else if c == '`' {
            (Kind::Template, template_end(src, i))
        } else if c.is_ascii_digit()
            || (c == '.' && rest[1..].starts_with(|d: char| d.is_ascii_digit()))
        {
            (Kind::Number, number_end(src, i))
        } else if ident_start(c) {
            let mut end = i;
            for d in rest.chars() {
                if !ident_part(d) {
                    break;
                }
                end += d.len_utf8();
            }
            (Kind::Ident, end)
        } else if c == '/' && regex_allowed(src, prev) {
            (Kind::Regex, regex_end(src, i))
        } else {
            let len = PUNCTS
                .iter()
                .find(|p| rest.starts_with(*p))
                .map_or(c.len_utf8(), |p| p.len());
            (Kind::Punct, i + len)
        };
        let end = end.max(i + c.len_utf8());
        out.push(Token {
            kind,
            start: i,
            end,
            newline_before: newline,
        });
        newline = kind == Kind::Comment && src[i..end].contains('\n');
        i = end;
    }
    out
}

/// The tokens of `src` without its comments.
pub(crate) fn significant(src: &str) -> Vec<Token> {
    tokens(src)
        .into_iter()
        .filter(|t| t.kind != Kind::Comment)
        .collect()
}

/// An edit of a source: insert `text` at `at`, after removing `remove`
/// bytes there.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Edit {
    pub at: usize,
    pub remove: usize,
    pub text: String,
}

/// `src` with `edits` applied; edits at one offset apply in their order.
pub(crate) fn apply(src: &str, mut edits: Vec<Edit>) -> String {
    edits.sort_by_key(|e| e.at);
    let mut out = String::with_capacity(src.len() + edits.len() * 8);
    let mut at = 0;
    for e in edits {
        if e.at < at {
            continue;
        }
        out.push_str(&src[at..e.at]);
        out.push_str(&e.text);
        at = e.at + e.remove;
    }
    out.push_str(&src[at.min(src.len())..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kinds(src: &str) -> Vec<(Kind, &str)> {
        tokens(src).iter().map(|t| (t.kind, t.text(src))).collect()
    }

    #[test]
    fn strings_comments_and_regexes_are_one_token_each() {
        let src = "var s = 'a // b' + \"c\\\"d\"; // tail\nx = a / b / c; r = /[/]x/g.test(s); /* m\n */ y";
        let k = kinds(src);
        assert!(k.contains(&(Kind::Str, "'a // b'")));
        assert!(k.contains(&(Kind::Str, "\"c\\\"d\"")));
        assert!(k.contains(&(Kind::Comment, "// tail")));
        assert!(k.contains(&(Kind::Regex, "/[/]x/g")));
        assert_eq!(k.iter().filter(|t| t.1 == "/").count(), 2);
        let y = tokens(src).into_iter().last().unwrap();
        assert!(y.newline_before);
    }

    #[test]
    fn triple_quoted_strings_span_lines() {
        let src = "var t = \"\"\"one\n'two' \"x\" \"\"\"; f('''it's''')";
        let k = kinds(src);
        assert_eq!(k[3], (Kind::Triple, "\"\"\"one\n'two' \"x\" \"\"\""));
        assert!(k.contains(&(Kind::Triple, "'''it's'''")));
    }

    #[test]
    fn edits_apply_in_order() {
        let out = apply(
            "a || b = c;",
            vec![
                Edit {
                    at: 10,
                    remove: 0,
                    text: ")".into(),
                },
                Edit {
                    at: 5,
                    remove: 0,
                    text: "(".into(),
                },
            ],
        );
        assert_eq!(out, "a || (b = c);");
    }
}
