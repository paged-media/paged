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

//! What a source needs besides its HTML: the faces its CSS names and the
//! files it points at. The engine never goes to the network
//! ([`crate::resources`]), so a host reads here what to look up in the
//! document and hands it over.

use serde::Serialize;

use crate::js;

/// CSS families that name no face of a document.
const GENERIC: [&str; 19] = [
    "serif",
    "sans-serif",
    "monospace",
    "cursive",
    "fantasy",
    "system-ui",
    "ui-serif",
    "ui-sans-serif",
    "ui-monospace",
    "ui-rounded",
    "math",
    "emoji",
    "fangsong",
    "inherit",
    "initial",
    "unset",
    "revert",
    "revert-layer",
    "default",
];

/// Words of a `font:` shorthand that are no family.
const SHORTHAND_WORDS: [&str; 30] = [
    "normal",
    "italic",
    "oblique",
    "small-caps",
    "bold",
    "bolder",
    "lighter",
    "100",
    "200",
    "300",
    "400",
    "500",
    "600",
    "700",
    "800",
    "900",
    "ultra-condensed",
    "extra-condensed",
    "condensed",
    "semi-condensed",
    "semi-expanded",
    "expanded",
    "extra-expanded",
    "ultra-expanded",
    "caption",
    "icon",
    "menu",
    "message-box",
    "small-caption",
    "status-bar",
];

// ---------------------------------------------------------------- families

/// `css` without its comments; one that is never closed takes the rest.
fn strip_comments(css: &str) -> String {
    let mut out = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(open) = rest.find("/*") {
        out.push_str(&rest[..open]);
        let Some(close) = rest[open + 2..].find("*/") else {
            return out;
        };
        rest = &rest[open + 2 + close + 2..];
    }
    out + rest
}

/// The words of `text`, split at white space.
fn words(text: &str) -> impl Iterator<Item = &str> {
    text.split(js::is_space).filter(|w| !w.is_empty())
}

/// The names of a comma separated family list, without their quotes.
fn split_families(list: &str) -> Vec<String> {
    list.split(',')
        .map(|raw| {
            let t = js::trim(raw);
            let quoted = ['"', '\'']
                .into_iter()
                .any(|q| t.starts_with(q) && t.ends_with(q));
            if quoted {
                js::trim(t.get(1..t.len().max(2) - 1).unwrap_or("")).to_string()
            } else {
                words(t).collect::<Vec<_>>().join(" ")
            }
        })
        .filter(|t| !t.is_empty())
        .collect()
}

/// The families of a `font:` shorthand: what stands after the line height,
/// or after the last word with a digit in it (the size).
fn shorthand_families(value: &str) -> Vec<String> {
    let tail = match value.rsplit_once('/') {
        Some((_, after)) => js::trim(after)
            .split_once(' ')
            .map_or(String::new(), |(_, t)| t.to_string()),
        None => {
            let (head, rest) = match value.split_once(',') {
                Some((head, rest)) => (head, format!(",{rest}")),
                None => (value, String::new()),
            };
            let head: Vec<&str> = words(head).collect();
            let size = head
                .iter()
                .rposition(|t| t.bytes().any(|b| b.is_ascii_digit()));
            head[size.map_or(0, |i| i + 1)..].join(" ") + &rest
        }
    };
    let mut out = split_families(&tail);
    out.retain(|f| !SHORTHAND_WORDS.contains(&&*f.to_ascii_lowercase()));
    out
}

/// The families `css` (or a whole document) asks for, in order, each once;
/// generic ones are left out.
pub fn families_used(css: &str) -> Vec<String> {
    let clean = strip_comments(css);
    let b = clean.as_bytes();
    let mut out: Vec<String> = Vec::new();
    let mut at = 0;
    while let Some(i) = js::find_ci(&clean, "font", at) {
        at = i + 1;
        let before = clean[..i].chars().next_back();
        if !before.is_none_or(|c| matches!(c, ';' | '{' | '}') || js::is_space(c)) {
            continue;
        }
        let longhand = js::starts_with_ci(&clean, i + 4, "-family");
        let colon = js::skip_space(&clean, i + if longhand { 11 } else { 4 });
        if b.get(colon) != Some(&b':') {
            continue;
        }
        let end = clean[colon..]
            .find([';', '{', '}'])
            .map_or(clean.len(), |n| colon + n);
        let value = &clean[colon + 1..end];
        at = end;
        let families = if longhand {
            split_families(value)
        } else {
            shorthand_families(value)
        };
        for f in families {
            let key = f.to_lowercase();
            if !GENERIC.contains(&&*key) && !out.iter().any(|x| x.to_lowercase() == key) {
                out.push(f);
            }
        }
    }
    out
}

/// The styles of each family a document may shape with: the regular one
/// (`None`), and the bold and the italic one where it asks for them.
pub fn styles_used(doc: &str) -> Vec<Option<&'static str>> {
    let tag = |names: &[&str]| {
        names.iter().any(|name| {
            let needle = format!("<{name}");
            let mut at = 0;
            while let Some(i) = js::find_ci(doc, &needle, at) {
                at = i + needle.len();
                if doc.as_bytes().get(at) == Some(&b'>') || js::space_at(doc, at).is_some() {
                    return true;
                }
            }
            false
        })
    };
    let set = |property: &str, values: &[&str]| {
        let mut at = 0;
        while let Some(i) = js::find_ci(doc, property, at) {
            at = i + property.len();
            let colon = js::skip_space(doc, at);
            if doc.as_bytes().get(colon) != Some(&b':') {
                continue;
            }
            let v = js::skip_space(doc, colon + 1);
            let holds = |w: &&str| js::starts_with_ci(doc, v, w) && js::boundary(doc, v + w.len());
            if values.iter().any(|w| holds(w)) {
                return true;
            }
        }
        false
    };
    let bold = tag(&["b", "strong", "h1", "h2", "h3", "h4", "h5", "h6", "th"])
        || set(
            "font-weight",
            &["bold", "bolder", "600", "700", "800", "900"],
        );
    let italic = tag(&["i", "em", "cite", "var", "dfn", "address"])
        || set("font-style", &["italic", "oblique"]);
    let mut out = vec![None];
    if bold {
        out.push(Some("Bold"));
    }
    if italic {
        out.push(Some("Italic"));
    }
    if bold && italic {
        out.push(Some("Bold Italic"));
    }
    out
}

// -------------------------------------------------------------- @font-face

/// One `@font-face` rule that names a family and a file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CssFace {
    pub family: String,
    /// Its `url()` sources, in order.
    pub srcs: Vec<String>,
    /// Its weight and slope as a face name (`Light Italic`); none for a
    /// regular face or a range of weights.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
    /// The directory its URLs resolve against.
    pub base: String,
}

/// The declarations of a rule's body, the last of a name counting. A `;` in
/// parentheses or quotes ends none (a `data:` URL has its own).
fn declaration(block: &str, name: &str) -> Option<String> {
    let mut found = None;
    let mut take = |decl: &str| {
        if let Some((key, value)) = decl.split_once(':') {
            if !key.is_empty() && js::trim(key).eq_ignore_ascii_case(name) {
                found = Some(js::trim(value).to_string());
            }
        }
    };
    let mut depth = 0usize;
    let mut quote = None;
    let mut start = 0;
    for (i, &c) in block.as_bytes().iter().enumerate() {
        match (quote, c) {
            (Some(q), _) if q == c => quote = None,
            (Some(_), _) => {}
            (None, b'"' | b'\'') => quote = Some(c),
            (None, b'(') => depth += 1,
            (None, b')') => depth = depth.saturating_sub(1),
            (None, b';') if depth == 0 => {
                take(&block[start..i]);
                start = i + 1;
            }
            _ => {}
        }
    }
    take(&block[start..]);
    found
}

/// The face name of a CSS weight and slope.
pub fn face_style(weight: Option<&str>, slope: Option<&str>) -> Option<String> {
    let w = js::trim(weight.unwrap_or("normal")).to_ascii_lowercase();
    let slope = js::trim(slope.unwrap_or(""));
    let italic = ["italic", "oblique"]
        .iter()
        .any(|s| js::starts_with_ci(slope, 0, s) && js::boundary(slope, s.len()));
    let italic_only = || italic.then(|| "Italic".to_string());
    // A range (`100 900`) covers every weight: no one style.
    let mut range = words(&w);
    let number = |t: &str| {
        let (int, frac) = t.split_once('.').unwrap_or((t, "0"));
        [int, frac]
            .iter()
            .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
    };
    if range.next().is_some_and(number)
        && range
            .next()
            .is_some_and(|t| t.starts_with(|c: char| c.is_ascii_digit()))
    {
        return italic_only();
    }
    let n = match &*w {
        "bold" => 700.0,
        "normal" => 400.0,
        _ => js::parse_float(&w).unwrap_or(400.0),
    };
    let name = match (js::round(n / 100.0) * 100.0).clamp(100.0, 900.0) as u32 {
        100 => "Thin",
        200 => "ExtraLight",
        300 => "Light",
        500 => "Medium",
        600 => "SemiBold",
        700 => "Bold",
        800 => "ExtraBold",
        900 => "Black",
        _ => return italic_only(),
    };
    Some(if italic {
        format!("{name} Italic")
    } else {
        name.to_string()
    })
}

/// The `@font-face` rules of `text` (a stylesheet, or a document with its
/// CSS inline) that name a family and a file.
pub fn font_faces(text: &str, base: &str) -> Vec<CssFace> {
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(i) = js::find_ci(text, "@font-face", at) {
        at = i + 10;
        let open = js::skip_space(text, at);
        if text.as_bytes().get(open) != Some(&b'{') {
            continue;
        }
        let Some(len) = text[open..].find('}') else {
            break;
        };
        let block = &text[open + 1..open + len];
        at = open + len + 1;
        let family = declaration(block, "font-family").unwrap_or_default();
        let family = unquote(&family).to_string();
        let srcs: Vec<String> = css_urls(&declaration(block, "src").unwrap_or_default())
            .into_iter()
            .filter(|u| !u.is_empty())
            .collect();
        if family.is_empty() || srcs.is_empty() {
            continue;
        }
        out.push(CssFace {
            family,
            srcs,
            style: face_style(
                declaration(block, "font-weight").as_deref(),
                declaration(block, "font-style").as_deref(),
            ),
            base: base.to_string(),
        });
    }
    out
}

/// A value without the quotes around it.
fn unquote(value: &str) -> &str {
    let t = js::trim(value);
    let quoted = t.len() >= 2
        && ['"', '\'']
            .into_iter()
            .any(|q| t.starts_with(q) && t.ends_with(q))
        && !t.contains(['\n', '\r', '\u{2028}', '\u{2029}']);
    if quoted {
        &t[1..t.len() - 1]
    } else {
        t
    }
}

/// A face file's container, by its first bytes.
pub fn font_format(bytes: &[u8]) -> Option<&'static str> {
    match bytes.get(..4)? {
        b"wOFF" => Some("woff"),
        b"wOF2" => Some("woff2"),
        b"OTTO" | b"true" | b"ttcf" | b"\0\x01\0\0" => Some("sfnt"),
        _ => None,
    }
}

// --------------------------------------------------------------- resources

/// A value at `at`: in quotes, or bare up to white space or `stop`. Answers
/// it and where it ends.
fn value_at(text: &str, at: usize, stop: u8) -> (&str, usize) {
    let b = text.as_bytes();
    if let Some(&q @ (b'"' | b'\'')) = b.get(at) {
        if let Some(len) = b[at + 1..].iter().position(|c| *c == q) {
            return (&text[at + 1..at + 1 + len], at + len + 2);
        }
    }
    let mut end = at;
    while end < b.len() && b[end] != stop && js::space_at(text, end).is_none() {
        end += text[end..].chars().next().map_or(1, char::len_utf8);
    }
    (&text[at..end], end)
}

/// The value of the attribute `name` in `text[from..]`, up to a `>` outside
/// a value: `(value, end)`.
fn attribute<'a>(text: &'a str, name: &str, from: usize) -> Option<(&'a str, usize)> {
    let stop = text[from..].find('>').map_or(text.len(), |i| from + i);
    let mut at = from;
    while let Some(i) = js::find_ci(text, name, at).filter(|i| *i <= stop) {
        at = i + 1;
        let eq = js::skip_space(text, i + name.len());
        if !js::boundary(text, i) || text.as_bytes().get(eq) != Some(&b'=') {
            continue;
        }
        let start = js::skip_space(text, eq + 1);
        let (value, end) = value_at(text, start, b'>');
        if end > start {
            return Some((value, end));
        }
    }
    None
}

/// The targets of every `url(…)` in `text`.
fn css_urls(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(i) = js::find_ci(text, "url(", at) {
        let start = js::skip_space(text, i + 4);
        let closed = |(value, end): (&str, usize)| {
            let close = js::skip_space(text, end);
            (text.as_bytes().get(close) == Some(&b')')).then(|| (value.to_string(), close + 1))
        };
        let bare = || {
            let len = text[start..]
                .find(|c| c == ')' || js::is_space(c))
                .unwrap_or(text.len() - start);
            closed((&text[start..start + len], start + len))
        };
        match closed(value_at(text, start, b')')).or_else(bare) {
            Some((url, end)) => {
                out.push(js::trim(&url).to_string());
                at = end;
            }
            None => at = i + 1,
        }
    }
    out
}

/// The URLs a document or a stylesheet writes (`<img src>`, `<source src>`,
/// `<link rel=stylesheet href>`, `url()`, `@import`), each once.
pub fn resource_urls(text: &str) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    let tags = |name: &str| {
        let mut out = Vec::new();
        let mut at = 0;
        while let Some(i) = js::find_ci(text, name, at) {
            at = i + name.len();
            if js::boundary(text, at) {
                out.push(at);
            }
        }
        out
    };
    let mut pictures = [tags("<img"), tags("<source")].concat();
    pictures.sort_unstable();
    let mut past = 0;
    for from in pictures {
        // One inside the value of another is not a tag.
        if from < past {
            continue;
        }
        if let Some((value, end)) = attribute(text, "src", from) {
            found.push(js::trim(value).to_string());
            past = end;
        }
    }
    for from in tags("<link") {
        let Some(len) = text[from..].find('>') else {
            continue;
        };
        let tag = &text[from - 5..from + len + 1];
        if links_a_stylesheet(tag) {
            if let Some((value, _)) = attribute(tag, "href", 5) {
                found.push(js::trim(value).to_string());
            }
        }
    }
    found.extend(css_urls(text));
    let mut at = 0;
    while let Some(i) = js::find_ci(text, "@import", at) {
        at = i + 7;
        let start = js::skip_space(text, at);
        if start > at && matches!(text.as_bytes().get(start), Some(b'"' | b'\'')) {
            let quote = text.as_bytes()[start];
            if let Some(len) = text.as_bytes()[start + 1..]
                .iter()
                .position(|c| *c == quote)
            {
                found.push(js::trim(&text[start + 1..start + 1 + len]).to_string());
                at = start + len + 2;
            }
        }
    }
    let mut out: Vec<String> = Vec::new();
    for u in found {
        if !u.is_empty() && !out.contains(&u) {
            out.push(u);
        }
    }
    out
}

/// Whether a `<link …>` tag's `rel` holds the word `stylesheet`.
fn links_a_stylesheet(tag: &str) -> bool {
    let mut at = 0;
    while let Some(i) = js::find_ci(tag, "rel", at) {
        at = i + 1;
        let eq = js::skip_space(tag, i + 3);
        if !js::boundary(tag, i) || tag.as_bytes().get(eq) != Some(&b'=') {
            continue;
        }
        let mut from = js::skip_space(tag, eq + 1);
        if matches!(tag.as_bytes().get(from), Some(b'"' | b'\'')) {
            from += 1;
        }
        let to = tag[from..]
            .find(['"', '\'', '>'])
            .map_or(tag.len(), |n| from + n);
        let mut w = from;
        while let Some(j) = js::find_ci(tag, "stylesheet", w).filter(|j| *j < to) {
            if js::boundary(tag, j) && js::boundary(tag, j + 10) {
                return true;
            }
            w = j + 1;
        }
    }
    false
}

/// Whether `url` has a scheme (`https:`, `paged-image:`).
fn has_scheme(url: &str) -> bool {
    url.split_once(':').is_some_and(|(scheme, _)| {
        scheme.starts_with(|c: char| c.is_ascii_alphabetic())
            && scheme
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'.' | b'-'))
    })
}

/// The path of a URL relative to the source (`./img/a.png?x` is
/// `img/a.png`), resolved against `base`, the directory of the stylesheet
/// that wrote it. `None` for a URL that leaves the document.
pub fn relative_path(url: &str, base: &str) -> Option<String> {
    if has_scheme(url) || url.starts_with("//") || url.starts_with('#') {
        return None;
    }
    let clean = url.split(['?', '#']).next().unwrap_or("");
    let base = if clean.starts_with('/') { "" } else { base };
    let mut out: Vec<&str> = Vec::new();
    for part in base.split('/').chain(clean.split('/')) {
        match part {
            "" | "." => {}
            ".." => {
                out.pop();
            }
            part => out.push(part),
        }
    }
    (!out.is_empty()).then(|| out.join("/"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn families_come_from_both_forms_in_order() {
        let css = "p{font:italic 700 12px/1.4 \"Brand Sans\", Georgia , serif}\n\
                   /* font-family: Gone */ h1 { FONT-FAMILY: georgia, 'IBM  Plex', Fira   Code }\
                   b{font:bold 1em Zed}";
        assert_eq!(
            families_used(css),
            ["Brand Sans", "Georgia", "IBM  Plex", "Fira Code", "Zed"]
        );
        assert_eq!(styles_used("<p>x</p>"), [None]);
        assert_eq!(
            styles_used("<h2>x</h2><style>p{font-style : Oblique}</style>"),
            [None, Some("Bold"), Some("Italic"), Some("Bold Italic")]
        );
    }

    #[test]
    fn a_font_face_rule_names_its_files_and_its_style() {
        let css = "@font-face { font-family: 'A;b'; font-weight: 650; font-style: italic;\
                   src: url( \"data:font/ttf;base64,AA==\" ) format('x'), url(a.ttf) }\
                   @font-face{font-family:B;font-weight:100 900;src:url('b.otf')}\
                   @font-face{src:url(c.ttf)}";
        let faces = font_faces(css, "css/");
        assert_eq!(faces.len(), 2);
        assert_eq!(faces[0].family, "A;b");
        assert_eq!(faces[0].srcs, ["data:font/ttf;base64,AA==", "a.ttf"]);
        assert_eq!(faces[0].style.as_deref(), Some("Bold Italic"));
        assert_eq!((faces[1].style.as_deref(), &*faces[1].base), (None, "css/"));
    }

    #[test]
    fn a_document_points_at_files_of_its_own() {
        let doc = "<img alt=a src=\"a.png\"><source SRC=b.png><link rel='x StyleSheet' href=c.css>\
                   <link rel=icon href=d.ico><style>@import 'e.css';p{background:url( f.png )}\
                   </style><img src='a.png'>";
        assert_eq!(
            resource_urls(doc),
            ["a.png", "b.png", "c.css", "f.png", "e.css"]
        );
        for (url, base, path) in [
            ("./img/a.png?x#y", "", Some("img/a.png")),
            ("../a.png", "css/deep/", Some("css/a.png")),
            ("/a.png", "css/", Some("a.png")),
            ("https://x.org/a.png", "", None),
            ("//x.org/a.png", "", None),
            ("#a", "", None),
            ("data:,x", "", None),
        ] {
            assert_eq!(relative_path(url, base).as_deref(), path, "{url}");
        }
    }
}
