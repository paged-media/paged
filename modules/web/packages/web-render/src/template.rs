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

//! The template pass before a layout: `{{name}}` and
//! `{{name | filter | filter:arg}}` in a source's HTML and CSS, and nothing
//! more. It has no expressions, no loops and no clock, so its output depends
//! on the text and the values alone, and a placeholder it cannot resolve
//! stays as written and is reported.
//!
//! Values come from the source's own variables and from outside it (the
//! document, the frame, a data set) under the reserved names `doc.…`,
//! `frame.…` and `data.…`. A value from outside is escaped for the place it
//! lands in, and left out where it would run or load something
//! ([`crate::sanitize::refused_attribute`]).

use std::collections::{BTreeMap, HashMap, HashSet};

use paged_fmt::json::js_number;
use serde::Serialize;

use crate::js;
use crate::sanitize::{refused_attribute, scan_tag_attributes, Refusal};
use crate::source::{Source, Vars};

/// The filters, and the only ones.
pub const FILTERS: [&str; 4] = ["upper", "lower", "trim", "number-format"];

/// Something to tell the author.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Diagnostic {
    pub severity: &'static str,
    pub message: String,
    pub source: &'static str,
    /// The 1-based line of the HTML it stands on; none for the CSS.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<usize>,
    /// The tag it is about: its 1-based column on that line and its length.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub column: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub length: Option<usize>,
    /// What was found and what it is about, for a host that says it in the
    /// words of its own language. `message` is the English sentence.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<&'static str>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub values: BTreeMap<&'static str, String>,
}

impl Diagnostic {
    /// One about no place in particular.
    pub(crate) fn plain(
        severity: &'static str,
        message: impl Into<String>,
        source: &'static str,
    ) -> Diagnostic {
        Diagnostic {
            severity,
            message: message.into(),
            source,
            line: None,
            column: None,
            length: None,
            code: None,
            values: BTreeMap::new(),
        }
    }

    /// The same, named and with what it is about.
    pub(crate) fn about<const N: usize>(
        self,
        code: &'static str,
        values: [(&'static str, &str); N],
    ) -> Diagnostic {
        Diagnostic {
            code: Some(code),
            values: values.map(|(name, v)| (name, v.to_owned())).into(),
            ..self
        }
    }

    /// A warning of the template pass.
    fn template(message: String, line: usize) -> Diagnostic {
        Diagnostic {
            line: Some(line),
            ..Diagnostic::plain("warning", message, "template")
        }
    }
}

/// A source with its placeholders resolved.
#[derive(Debug, Clone, PartialEq)]
pub struct Rendered {
    pub html: String,
    pub css: String,
    pub diagnostics: Vec<Diagnostic>,
    /// Whether the pass ran: a source without variables and without names
    /// from outside stays byte for byte what it was.
    pub applied: bool,
}

type Values<'a> = HashMap<&'a str, String>;

/// A placeholder in a text: `[start, end)` with its braces.
struct Placeholder<'a> {
    start: usize,
    end: usize,
    inner: &'a str,
}

/// The placeholders of `text` (`{{…}}` with no brace inside), in order.
fn placeholders(text: &str) -> Vec<Placeholder<'_>> {
    let b = text.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i + 1 < b.len() {
        if b[i] != b'{' || b[i + 1] != b'{' {
            i += 1;
            continue;
        }
        let mut end = i + 2;
        while end < b.len() && b[end] != b'{' && b[end] != b'}' {
            end += 1;
        }
        if b[end..].starts_with(b"}}") {
            out.push(Placeholder {
                start: i,
                end: end + 2,
                inner: &text[i + 2..end],
            });
            i = end + 2;
        } else {
            i += 1;
        }
    }
    out
}

/// The 1-based line of `at`.
fn line_of(text: &str, at: usize) -> usize {
    1 + text.as_bytes()[..at]
        .iter()
        .filter(|&&b| b == b'\n')
        .count()
}

/// A variable's name: a letter or `_`, then letters, digits, `_`, `.`, `-`.
/// The dot is part of the name; nothing is looked up inside a value.
pub fn is_name(text: &str) -> bool {
    let b = text.as_bytes();
    b.first()
        .is_some_and(|c| c.is_ascii_alphabetic() || *c == b'_')
        && b.iter().all(is_name_byte)
}

fn is_name_byte(b: &u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-')
}

/// A filter's name and argument.
type Filter<'a> = (&'a str, Option<&'a str>);

/// `name | filter | filter:arg` apart.
fn parse(inner: &str) -> Option<(&str, Vec<Filter<'_>>)> {
    let mut parts = inner.split('|').map(js::trim);
    let name = parts.next().filter(|n| is_name(n))?;
    let mut filters = Vec::new();
    for part in parts {
        if part.is_empty() {
            return None;
        }
        filters.push(match part.split_once(':') {
            Some((name, arg)) => (js::trim(name), Some(js::trim(arg))),
            None => (part, None),
        });
    }
    Some((name, filters))
}

/// `n` with `,` between thousands and `.` before the decimals, on every
/// machine the same.
fn format_number(n: f64, decimals: Option<usize>) -> String {
    let abs = n.abs();
    let fixed = match decimals {
        Some(d) => js::to_fixed(abs, d),
        None => js_number(abs),
    };
    let (int, frac) = fixed.split_once('.').unwrap_or((&fixed, ""));
    let mut out = String::new();
    if n.is_sign_negative() {
        out.push('-');
    }
    // A number written with an exponent stays as it is.
    if int.bytes().all(|b| b.is_ascii_digit()) {
        for (i, c) in int.chars().enumerate() {
            if i > 0 && (int.len() - i) % 3 == 0 {
                out.push(',');
            }
            out.push(c);
        }
    } else {
        out.push_str(int);
    }
    if !frac.is_empty() {
        out.push('.');
        out.push_str(frac);
    }
    out
}

/// Resolve the placeholders of `text`; `value` answers a name standing at a
/// position, `None` for one nobody gave.
fn resolve(
    text: &str,
    value: impl Fn(&str, usize) -> Option<String>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    for p in placeholders(text) {
        out.push_str(&text[at..p.start]);
        at = p.end;
        let whole = &text[p.start..p.end];
        match resolve_one(text, &p, &value, diagnostics) {
            Some(v) => out.push_str(&v),
            None => out.push_str(whole),
        }
    }
    out.push_str(&text[at..]);
    out
}

fn resolve_one(
    text: &str,
    p: &Placeholder<'_>,
    value: impl Fn(&str, usize) -> Option<String>,
    diagnostics: &mut Vec<Diagnostic>,
) -> Option<String> {
    let line = line_of(text, p.start);
    let mut warn = |message: String| diagnostics.push(Diagnostic::template(message, line));
    let Some((name, filters)) = parse(p.inner) else {
        warn(format!(
            "malformed template placeholder {} — expected {{{{name}}}} or {{{{name | filter}}}}",
            &text[p.start..p.end]
        ));
        return None;
    };
    let Some(mut v) = value(name, p.start) else {
        warn(format!(
            "unknown template variable “{name}” — add it in the Variables section"
        ));
        return None;
    };
    for (filter, arg) in filters {
        match filter {
            "upper" => v = v.to_uppercase(),
            "lower" => v = v.to_lowercase(),
            "trim" => v = js::trim(&v).to_string(),
            "number-format" => {
                let Some(n) = js::number(&v).filter(|n| n.is_finite()) else {
                    warn(format!(
                        "number-format: “{v}” is not a number — value passed through unformatted"
                    ));
                    continue;
                };
                let mut decimals = None;
                if let Some(arg) = arg.filter(|a| !a.is_empty()) {
                    match js::number(arg) {
                        Some(d) if d.fract() == 0.0 && (0.0..=20.0).contains(&d) => {
                            decimals = Some(d as usize)
                        }
                        _ => warn(format!(
                            "number-format: invalid decimals “{arg}” (0–20) — ignored"
                        )),
                    }
                }
                v = format_number(n, decimals);
            }
            _ => {
                warn(format!(
                    "unknown template filter “{filter}” — available: {} (scripted transforms \
                     are not supported yet)",
                    FILTERS.join(", ")
                ));
                return None;
            }
        }
    }
    Some(v)
}

/// The template pass over one text.
pub fn apply(text: &str, vars: &Vars) -> (String, Vec<Diagnostic>) {
    let mut diagnostics = Vec::new();
    let values: HashMap<&str, &str> = vars.iter().map(|(k, v)| (&**k, &**v)).collect();
    let out = resolve(
        text,
        |name, _| values.get(name).map(|v| v.to_string()),
        &mut diagnostics,
    );
    (out, diagnostics)
}

/// The template pass over a source, with the values `bound` from outside it
/// (a variable of the source's own wins over one of the same name).
pub fn render(source: &Source, bound: &Vars) -> Rendered {
    let bound: &[(String, String)] =
        if !bound.is_empty() && references_bound(&source.html, &source.css) {
            bound
        } else {
            &[]
        };
    if source.vars.is_none() && bound.is_empty() {
        return Rendered {
            html: source.html.clone(),
            css: source.css.clone(),
            diagnostics: Vec::new(),
            applied: false,
        };
    }
    let mut for_html: Values = HashMap::new();
    for (k, v) in source.vars.iter().flatten() {
        for_html.insert(k, v.clone());
    }
    let mut for_css = for_html.clone();
    let mut outside: HashSet<&str> = HashSet::new();
    for (k, v) in bound {
        if outside.contains(&**k) || !for_html.contains_key(&**k) {
            outside.insert(k);
            for_html.insert(k, escape_html(v));
            for_css.insert(k, escape_css(v));
        }
    }
    let mut diagnostics = Vec::new();
    let mut refused = Vec::new();
    let places = if outside.is_empty() {
        Vec::new()
    } else {
        bound_places(&source.html, &for_html, &outside, &mut refused)
    };
    let html = resolve(
        &source.html,
        |name, at| {
            let plain = for_html.get(name)?;
            if !outside.contains(name) {
                return Some(plain.clone());
            }
            let here = || places.iter().filter(|p| at >= p.start && at < p.end);
            Some(if here().any(|p| p.refused) {
                String::new()
            } else if here().next().is_some() {
                // A CSS escape holds no character HTML reads as syntax.
                for_css.get(name).cloned().unwrap_or_default()
            } else {
                plain.clone()
            })
        },
        &mut diagnostics,
    );
    diagnostics.append(&mut refused);
    let mut in_css = Vec::new();
    let css = resolve(
        &source.css,
        |name, _| for_css.get(name).cloned(),
        &mut in_css,
    );
    diagnostics.extend(in_css.into_iter().map(|d| Diagnostic {
        message: format!("css: {}", d.message),
        line: None,
        ..d
    }));
    Rendered {
        html,
        css,
        diagnostics,
        applied: true,
    }
}

/// A part of the HTML in which a value from outside is not plain text: CSS,
/// or a place it may not stand in.
struct Place {
    start: usize,
    end: usize,
    refused: bool,
}

/// The places of `html` that hold a value from outside and are CSS (a
/// `style` attribute, a `<style>` element) or refuse it: a URL attribute
/// whose value would start an executable scheme, an event handler, a
/// `srcdoc`.
fn bound_places(
    html: &str,
    values: &Values,
    outside: &HashSet<&str>,
    diagnostics: &mut Vec<Diagnostic>,
) -> Vec<Place> {
    // A placeholder holds no markup: masked, one in a bare attribute value
    // (`style={{ data.c }}`) stays inside that value.
    let mut masked = String::with_capacity(html.len());
    let mut at = 0;
    for p in placeholders(html) {
        masked.push_str(&html[at..p.start]);
        masked.extend(std::iter::repeat_n('x', p.end - p.start));
        at = p.end;
    }
    masked.push_str(&html[at..]);
    let holds_bound = |text: &str| {
        placeholders(text)
            .iter()
            .any(|p| parse(p.inner).is_some_and(|(name, _)| outside.contains(name)))
    };
    let mut out = Vec::new();
    for a in scan_tag_attributes(&masked) {
        let Some((start, end)) = a.value else {
            continue;
        };
        let value = &html[start..end];
        if !holds_bound(value) {
            continue;
        }
        if a.name == "style" {
            out.push(Place {
                start,
                end,
                refused: false,
            });
            continue;
        }
        let resolved = resolve(value, |name, _| values.get(name).cloned(), &mut Vec::new());
        let Some(refusal) = refused_attribute(&a.tag, &a.name, &resolved) else {
            continue;
        };
        out.push(Place {
            start,
            end,
            refused: true,
        });
        let why = match refusal {
            Refusal::EventHandler => "an event handler".to_string(),
            Refusal::Srcdoc => "a nested document".to_string(),
            Refusal::Scheme(s) => format!("a {}: URL", s.as_str()),
        };
        diagnostics.push(Diagnostic::template(
            format!(
                "bound value left out of {} on <{}> — it would be {why}",
                a.name, a.tag
            ),
            line_of(html, a.start),
        ));
    }
    let mut at = 0;
    while let Some(open) = js::find_ci(&masked, "<style", at) {
        at = open + 6;
        if !js::boundary(&masked, at) {
            continue;
        }
        let Some(gt) = masked[at..].find('>') else {
            break;
        };
        let start = at + gt + 1;
        let mut end = start;
        end = loop {
            match js::find_ci(&masked, "</style", end) {
                Some(close) if js::boundary(&masked, close + 7) => break close,
                Some(close) => end = close + 1,
                None => break masked.len(),
            }
        };
        out.push(Place {
            start,
            end,
            refused: false,
        });
        at = end;
    }
    out
}

/// The namespaces of the values that come from outside a source.
const NAMESPACES: [&str; 3] = ["doc.", "frame.", "data."];

/// The name a placeholder takes from outside, if it is one.
fn bound_name<'a>(p: &Placeholder<'a>) -> Option<&'a str> {
    let name = js::trim(p.inner.split('|').next()?);
    let key = NAMESPACES.iter().find_map(|n| name.strip_prefix(n))?;
    (!key.is_empty() && key.as_bytes().iter().all(is_name_byte)).then_some(name)
}

/// Whether a source names any value from outside it.
pub fn references_bound(html: &str, css: &str) -> bool {
    [html, css]
        .into_iter()
        .any(|text| placeholders(text).iter().any(|p| bound_name(p).is_some()))
}

/// The names of the values a source takes from outside, in the order they
/// first stand in it.
pub fn bound_names(html: &str, css: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for text in [html, css] {
        for name in placeholders(text).iter().filter_map(bound_name) {
            if !out.iter().any(|n| n == name) {
                out.push(name.to_string());
            }
        }
    }
    out
}

/// A value from outside as HTML text or as one attribute value, quoted or
/// not: it can neither close the attribute it stands in nor start another.
pub fn escape_html(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in paged_fmt::xml::escape_text(value).chars() {
        match c {
            '"' | '\'' | '`' | '=' => out.push_str(&format!("&#{};", u32::from(c))),
            c => out.push(c),
        }
    }
    out
}

/// A value from outside as one CSS token: every character outside a small
/// plain set is written as a CSS escape, which is never syntax. A number, a
/// length, a hex colour, a keyword or a family name comes through as it is;
/// a function does not survive as one.
pub fn escape_css(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        if c.is_ascii_alphanumeric() || " _.,#%+-".contains(c) || c >= '\u{a0}' {
            out.push(c);
        } else {
            out.push_str(&format!("\\{:06x}", u32::from(c)));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars(list: &[(&str, &str)]) -> Vars {
        list.iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    fn source(html: &str, css: &str) -> Source {
        Source {
            html: html.into(),
            css: css.into(),
            ..Source::default()
        }
    }

    #[test]
    fn placeholders_resolve_and_what_does_not_stays() {
        let v = vars(&[("name", " Ada "), ("n", "-1234567.891"), ("w", "big")]);
        for (text, out, said) in [
            ("{{ name | trim | upper }}", "ADA", 0),
            ("{{n | number-format:2}}", "-1,234,567.89", 0),
            ("{{n | number-format}}", "-1,234,567.891", 0),
            ("{{{name}}}", "{ Ada }", 0),
            ("{{nobody}}", "{{nobody}}", 1),
            ("{{a b}}", "{{a b}}", 1),
            ("{{name | shout}}", "{{name | shout}}", 1),
            ("{{w | number-format}}", "big", 1),
            ("{{n | number-format:99}}", "-1,234,567.891", 1),
            ("a { b } {{", "a { b } {{", 0),
        ] {
            let (got, diagnostics) = apply(text, &v);
            assert_eq!((got.as_str(), diagnostics.len()), (out, said), "{text}");
        }
    }

    #[test]
    fn a_source_without_values_stays_as_it_is() {
        let r = render(&source("<p>{{x}}</p>", "p{}"), &vars(&[("doc.title", "T")]));
        assert_eq!((r.applied, r.html.as_str()), (false, "<p>{{x}}</p>"));
    }

    #[test]
    fn a_value_from_outside_is_escaped_for_the_place_it_stands_in() {
        let bound = vars(&[("doc.t", "\"><b>"), ("doc.u", "javascript:alert(1)")]);
        let s = source(
            "<p title=\"{{doc.t}}\" style=\"color:{{doc.t}}\">{{doc.t}}</p>\n<a href={{doc.u}}>x</a>",
            "p { content: {{doc.t}} }",
        );
        let r = render(&s, &bound);
        assert_eq!(
            r.html,
            "<p title=\"&#34;&gt;&lt;b&gt;\" style=\"color:\\000022\\00003e\\00003cb\\00003e\">\
             &#34;&gt;&lt;b&gt;</p>\n<a href=>x</a>"
        );
        assert_eq!(r.css, "p { content: \\000022\\00003e\\00003cb\\00003e }");
        assert_eq!(r.diagnostics.len(), 1);
        assert_eq!(r.diagnostics[0].line, Some(2));
        // A variable of the source's own wins, and is its author's text.
        let own = Source {
            vars: Some(vars(&[("doc.t", "<i>")])),
            ..s
        };
        assert!(render(&own, &bound).html.contains("><i></p>"));
    }
}
