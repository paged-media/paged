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

//! A lexical scan: the fallback for a script the parser refuses (E4X, a
//! syntax only ExtendScript accepts, a fragment), and the detector of E4X
//! syntax for every script. Comments, strings, regular expressions and
//! template literals are skipped; a `.name` token pair is a member, used as a
//! call when `(` follows, as a write when an assignment operator follows.

use crate::usage::{Feature, Usage};

#[derive(Debug, Clone, PartialEq)]
enum Tok {
    Ident(String),
    Punct(&'static str),
    /// A quoted string's contents, escapes left as written.
    Str(String),
    /// A number, regular expression or template literal.
    Literal,
}

const PUNCTS: [&str; 52] = [
    ">>>=", "...", "===", "!==", "**=", "<<=", ">>=", ">>>", "&&=", "||=", "??=", "=>", "==", "!=",
    "<=", ">=", "&&", "||", "??", "?.", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=",
    "<<", ">>", "**", "::", "..", ".", "@", "=", "<", ">", "(", ")", "[", "]", "{", "}", ",", ";",
    ":", "?", "!", "~",
];
const OPERATORS: &str = "+-*/%&|^";

const ASSIGN: [&str; 16] = [
    "=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>=", ">>>=", "**=", "&&=", "||=",
    "??=",
];

/// Keywords after which a `/` starts a regular expression.
const REGEX_AFTER: [&str; 12] = [
    "return",
    "typeof",
    "instanceof",
    "in",
    "of",
    "new",
    "delete",
    "void",
    "throw",
    "case",
    "do",
    "else",
];

fn tokens(src: &str) -> Vec<Tok> {
    let chars: Vec<char> = src.chars().collect();
    let mut out: Vec<Tok> = Vec::new();
    let mut i = 0;
    let n = chars.len();
    while i < n {
        let c = chars[i];
        if c.is_whitespace() {
            i += 1;
        } else if c == '/' && chars.get(i + 1) == Some(&'/') {
            while i < n && chars[i] != '\n' && chars[i] != '\r' {
                i += 1;
            }
        } else if c == '/' && chars.get(i + 1) == Some(&'*') {
            i += 2;
            while i < n && !(chars[i] == '*' && chars.get(i + 1) == Some(&'/')) {
                i += 1;
            }
            i += 2;
        } else if c == '"' || c == '\'' || c == '`' {
            i += 1;
            let start = i;
            while i < n && chars[i] != c {
                if chars[i] == '\\' {
                    i += 1;
                } else if c != '`' && (chars[i] == '\n' || chars[i] == '\r') {
                    break;
                }
                i += 1;
            }
            let text: String = chars[start..i.min(n)].iter().collect();
            i += 1;
            out.push(if c == '`' {
                Tok::Literal
            } else {
                Tok::Str(text)
            });
        } else if c == '/' && regex_allowed(out.last()) {
            i += 1;
            let mut class = false;
            while i < n && chars[i] != '\n' && chars[i] != '\r' {
                match chars[i] {
                    '\\' => i += 1,
                    '[' => class = true,
                    ']' => class = false,
                    '/' if !class => break,
                    _ => {}
                }
                i += 1;
            }
            i += 1;
            while i < n && chars[i].is_alphanumeric() {
                i += 1;
            }
            out.push(Tok::Literal);
        } else if c.is_ascii_digit()
            || (c == '.' && chars.get(i + 1).is_some_and(|d| d.is_ascii_digit()))
        {
            i += 1;
            while i < n
                && (chars[i].is_alphanumeric()
                    || chars[i] == '.'
                    || chars[i] == '_'
                    || ((chars[i] == '+' || chars[i] == '-') && matches!(chars[i - 1], 'e' | 'E')))
            {
                i += 1;
            }
            out.push(Tok::Literal);
        } else if c.is_alphabetic() || c == '_' || c == '$' {
            let start = i;
            while i < n && (chars[i].is_alphanumeric() || chars[i] == '_' || chars[i] == '$') {
                i += 1;
            }
            out.push(Tok::Ident(chars[start..i].iter().collect()));
        } else if let Some(p) = PUNCTS.iter().find(|p| {
            p.chars()
                .enumerate()
                .all(|(k, pc)| chars.get(i + k) == Some(&pc))
        }) {
            i += p.chars().count();
            out.push(Tok::Punct(p));
        } else if OPERATORS.contains(c) {
            i += 1;
            out.push(Tok::Punct(match c {
                '+' => "+",
                '-' => "-",
                '*' => "*",
                '/' => "/",
                '%' => "%",
                '&' => "&",
                '|' => "|",
                _ => "^",
            }));
        } else {
            i += 1;
        }
    }
    out
}

fn regex_allowed(prev: Option<&Tok>) -> bool {
    match prev {
        None => true,
        Some(Tok::Literal | Tok::Str(_)) => false,
        Some(Tok::Ident(w)) => REGEX_AFTER.contains(&w.as_str()),
        Some(Tok::Punct(p)) => !matches!(*p, ")" | "]" | "}" | "++" | "--"),
    }
}

fn is_punct(t: Option<&Tok>, p: &str) -> bool {
    matches!(t, Some(Tok::Punct(q)) if *q == p)
}

/// Whether the source holds E4X syntax: an XML literal where an expression
/// starts, an attribute access (`.@id`), a descendant access (`..item`) or a
/// filter (`.(`).
pub fn has_e4x(src: &str) -> bool {
    let t = tokens(src);
    for i in 0..t.len() {
        let next = t.get(i + 1);
        match &t[i] {
            Tok::Punct(".") if is_punct(next, "@") || is_punct(next, "(") => return true,
            Tok::Punct("..") if matches!(next, Some(Tok::Ident(_))) || is_punct(next, "@") => {
                return true
            }
            Tok::Punct("<") => {
                let starts_expr = match i.checked_sub(1).map(|p| &t[p]) {
                    Some(Tok::Punct(p)) => matches!(*p, "=" | "(" | "," | ":" | "["),
                    Some(Tok::Ident(w)) => w == "return",
                    _ => false,
                };
                if starts_expr && matches!(next, Some(Tok::Ident(_))) {
                    return true;
                }
            }
            _ => {}
        }
    }
    false
}

/// Records a member by the token after it: `(` a call, an assignment
/// operator a write (a compound one a read too), `++` / `--` both.
fn member(u: &mut Usage, name: &str, next: Option<&Tok>) {
    let name = name.to_owned();
    match next {
        Some(Tok::Punct("(")) => {
            u.call.insert(name);
        }
        Some(Tok::Punct(p)) if ASSIGN.contains(p) => {
            if *p != "=" {
                u.get.insert(name.clone());
            }
            u.set.insert(name);
        }
        Some(Tok::Punct("++" | "--")) => {
            u.get.insert(name.clone());
            u.set.insert(name);
        }
        _ => {
            u.get.insert(name);
        }
    }
}

/// The uses a lexical scan finds.
pub fn scan(src: &str) -> Usage {
    let t = tokens(src);
    let mut u = Usage::default();
    for i in 0..t.len() {
        let prev = i.checked_sub(1).map(|p| &t[p]);
        match &t[i] {
            // obj["name"]: a member, as the parser's walk counts it.
            Tok::Punct("[")
                if matches!(prev, Some(Tok::Ident(_)) | Some(Tok::Punct(")" | "]")))
                    && is_punct(t.get(i + 2), "]") =>
            {
                if let Some(Tok::Str(name)) = t.get(i + 1) {
                    member(&mut u, name, t.get(i + 3));
                }
            }
            Tok::Ident(name) if is_punct(prev, ".") || is_punct(prev, "?.") => {
                if let Some(Tok::Ident(app)) = i.checked_sub(2).map(|p| &t[p]) {
                    if app == "app" && is_punct(prev, ".") {
                        match name.as_str() {
                            "activeDocument" => u.flags.insert(Feature::ActiveDocument),
                            "selection" => u.flags.insert(Feature::Selection),
                            "scriptArgs" => u.flags.insert(Feature::ScriptArgs),
                            _ => false,
                        };
                    }
                }
                member(&mut u, name, t.get(i + 1));
            }
            Tok::Ident(name) => {
                u.globals.insert(name.clone());
                // require("indesign"), import ... from "indesign"
                let module = match (name.as_str(), t.get(i + 1), t.get(i + 2)) {
                    ("require", Some(Tok::Punct("(")), Some(Tok::Str(m))) => Some(m),
                    ("from", Some(Tok::Str(m)), _) => Some(m),
                    _ => None,
                };
                if module.is_some_and(|m| m == "indesign" || m == "uxp") {
                    u.flags.insert(Feature::Uxp);
                }
            }
            _ => {}
        }
        // What the script defines, as the parser's walk records it (engine
        // ADR 1359): a function as the value of an object literal's key
        // (`{ name: function`), or assigned to a member (`.name = function`).
        let function_at = |j: usize| matches!(t.get(j), Some(Tok::Ident(f)) if f == "function");
        match (&t[i], prev) {
            (Tok::Ident(name) | Tok::Str(name), Some(Tok::Punct("{" | ",")))
                if is_punct(t.get(i + 1), ":") && function_at(i + 2) =>
            {
                u.defined.insert(name.clone());
            }
            (Tok::Ident(name), Some(Tok::Punct(".")))
                if is_punct(t.get(i + 1), "=") && function_at(i + 2) =>
            {
                u.defined.insert(name.clone());
            }
            _ => {}
        }
    }
    u
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn members_by_use() {
        let u = scan(
            "var d = app.activeDocument; // d.comment()\nd.label = 'a.b()'; d.pages.add(); \
             d.count += 1; x = /a.b/g.test(s); (1.5).toFixed(1); d['name']; m = require('uxp');",
        );
        assert!(
            u.get.contains("activeDocument") && u.get.contains("pages") && u.get.contains("name")
        );
        assert!(u.set.contains("label") && u.set.contains("count") && u.get.contains("count"));
        assert!(u.call.contains("add") && u.call.contains("test") && u.call.contains("toFixed"));
        assert!(!u.call.contains("comment") && !u.call.contains("b"));
        assert!(u.flags.contains(&Feature::ActiveDocument) && u.flags.contains(&Feature::Uxp));
        assert!(u.globals.contains("d") && !u.globals.contains("pages"));
    }

    #[test]
    fn definitions_are_the_parser_s() {
        let u = scan(
            "[PUBLIC]\n({ load: function load_B(){}, 'unload': function(){}, size: 3 });\n\
             $$.trace = function(m){}; o.x = 1; f = c ? a : function(){};",
        );
        let defined: Vec<&str> = u.defined.iter().map(String::as_str).collect();
        assert_eq!(defined, ["load", "trace", "unload"]);
    }

    #[test]
    fn e4x_is_detected_and_division_is_not_a_regex() {
        assert!(has_e4x("var x = <root><a/></root>;"));
        assert!(has_e4x("var id = x.@id;"));
        assert!(has_e4x("var items = x..item;"));
        assert!(has_e4x("var f = x.item.(@id == 1);"));
        assert!(!has_e4x("if (a < b) { c = d / e / f; }"));
        assert!(!has_e4x("var s = '<root/>';"));
        assert!(!has_e4x("for (var i = 0; i<n; i++) {}"));
    }
}
