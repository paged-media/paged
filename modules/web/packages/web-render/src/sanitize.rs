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

//! What HTML from outside may not bring in: script. A web frame never runs
//! any, and what would is taken out as the HTML comes in (a paste, a file),
//! so it is not in the stored source either.
//!
//! It is a scanner, not a parser: it takes any input, and the text it leaves
//! is a fixed point of itself. Out go `<script>` elements, inline event
//! handlers, URLs of the schemes `javascript:`, `vbscript:` and `data:`
//! (a picture on a picture element stays) and `srcdoc`. Everything else
//! passes byte for byte. [`refused_attribute`] holds the attribute rules;
//! the template pass asks it about a value from outside too.

use crate::js;

/// The schemes that run script or carry a document of their own.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scheme {
    Javascript,
    Vbscript,
    Data,
}

impl Scheme {
    pub fn as_str(self) -> &'static str {
        match self {
            Scheme::Javascript => "javascript",
            Scheme::Vbscript => "vbscript",
            Scheme::Data => "data",
        }
    }
}

/// Why an attribute may not stand as written.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    EventHandler,
    Srcdoc,
    Scheme(Scheme),
}

impl Refusal {
    pub fn as_str(self) -> &'static str {
        match self {
            Refusal::EventHandler => "event-handler",
            Refusal::Srcdoc => "srcdoc",
            Refusal::Scheme(s) => s.as_str(),
        }
    }

    /// The class a value refused for it is reported under.
    fn removal(self) -> &'static str {
        match self {
            Refusal::EventHandler => HANDLER,
            Refusal::Srcdoc => "nested document",
            Refusal::Scheme(Scheme::Javascript) => "javascript: URL",
            Refusal::Scheme(Scheme::Vbscript) => "vbscript: URL",
            Refusal::Scheme(Scheme::Data) => "data: URL",
        }
    }
}

const SCRIPT: &str = "<script> element";
const HANDLER: &str = "event-handler attribute";
/// The classes of refused values, in the order they are reported.
const VALUE_REMOVALS: [&str; 4] = [
    "javascript: URL",
    "vbscript: URL",
    "data: URL",
    "nested document",
];

/// The classes taken out, each once, in the order they were first met.
type Removed = Vec<&'static str>;

fn note(removed: &mut Removed, class: &'static str) {
    if !removed.contains(&class) {
        removed.push(class);
    }
}

// ----------------------------------------------------------------- schemes

/// Where reading can go on after what a browser drops or decodes before a
/// URL's scheme: C0 controls and spaces, written plainly or as a character
/// reference.
fn after_pads(b: &[u8], at: usize, out: &mut Vec<usize>) {
    let mut next = vec![at];
    while let Some(i) = next.pop() {
        if out.contains(&i) {
            continue;
        }
        out.push(i);
        match b.get(i) {
            Some(0..=0x20) => next.push(i + 1),
            Some(b'&') => {
                for name in [&b"&tab;"[..], b"&newline;"] {
                    if holds_ci(b, i, name) {
                        next.push(i + name.len());
                    }
                }
                let hex = matches!(b.get(i + 2), Some(b'x' | b'X'));
                if b.get(i + 1) != Some(&b'#') {
                    continue;
                }
                let mut d = i + if hex { 3 } else { 2 };
                while b.get(d) == Some(&b'0') {
                    d += 1;
                }
                // One digit, then two: `&#3` is a pad and so is `&#32`.
                for len in [1, 2] {
                    let value = b.get(d..d + len).and_then(|s| {
                        s.iter().try_fold(0u32, |n, c| {
                            let radix = if hex { 16 } else { 10 };
                            Some(n * radix + char::from(*c).to_digit(radix)?)
                        })
                    });
                    if value.is_some_and(|v| (1..=0x20).contains(&v)) {
                        next.push(d + len);
                        if b.get(d + len) == Some(&b';') {
                            next.push(d + len + 1);
                        }
                    }
                }
            }
            _ => {}
        }
    }
}

fn holds_ci(b: &[u8], at: usize, needle: &[u8]) -> bool {
    b.get(at..at + needle.len())
        .is_some_and(|s| s.eq_ignore_ascii_case(needle))
}

/// Where reading can go on after the scheme character `c` at `at`, written
/// plainly or as a character reference.
fn after_char(b: &[u8], at: usize, c: u8, out: &mut Vec<usize>) {
    if holds_ci(b, at, &[c]) {
        out.push(at + 1);
    }
    if c == b':' && holds_ci(b, at, b"&colon;") {
        out.push(at + 7);
    }
    if !b[at..].starts_with(b"&#") {
        return;
    }
    let hex = matches!(b.get(at + 2), Some(b'x' | b'X'));
    let mut d = at + if hex { 3 } else { 2 };
    while b.get(d) == Some(&b'0') {
        d += 1;
    }
    for code in [c.to_ascii_lowercase(), c.to_ascii_uppercase()] {
        let digits = if hex {
            format!("{code:x}")
        } else {
            code.to_string()
        };
        if holds_ci(b, d, digits.as_bytes()) {
            let end = d + digits.len();
            out.push(end);
            if b.get(end) == Some(&b';') {
                out.push(end + 1);
            }
        }
    }
}

/// Whether a raw attribute value (its character references not decoded)
/// starts with `scheme`, as a browser reads it.
fn starts_scheme(value: &str, scheme: Scheme) -> bool {
    let b = value.as_bytes();
    let mut at = vec![0];
    for c in scheme.as_str().bytes().chain(*b":") {
        let mut padded = Vec::new();
        for i in at {
            after_pads(b, i, &mut padded);
        }
        let mut next = Vec::new();
        for i in padded {
            after_char(b, i, c, &mut next);
        }
        next.sort_unstable();
        next.dedup();
        if next.is_empty() {
            return false;
        }
        at = next;
    }
    true
}

/// The executable scheme a raw attribute value starts with.
pub fn executable_scheme(value: &str) -> Option<Scheme> {
    [Scheme::Javascript, Scheme::Vbscript, Scheme::Data]
        .into_iter()
        .find(|s| starts_scheme(value, *s))
}

// -------------------------------------------------------------- attributes

/// One attribute of an open tag, by position in the scanned text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TagAttribute {
    /// The tag's name, in lower case.
    pub tag: String,
    /// The attribute's name, in lower case.
    pub name: String,
    pub start: usize,
    /// Past the name, or past the value and its closing quote.
    pub end: usize,
    /// The value without its quotes; none for an attribute without `=`.
    pub value: Option<(usize, usize)>,
    /// The quote the value opens with; none for a bare one.
    pub quote: Option<char>,
}

fn is_tag_space(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | 0x0c | b'\r')
}

/// The attributes of every open tag in `html`, split as a browser splits
/// them: white space and `/` part them (`<svg/onload=…>`), a quoted value
/// ends at its quote whatever follows, a bare one at white space or `>`, and
/// a quote that is never closed takes the rest.
///
/// Every `<` before a letter is read as a tag, also in a comment or in
/// another tag's value, because what stands before a fragment decides which
/// of them a browser honours. An attribute position is read once, so the
/// scan is linear.
pub fn scan_tag_attributes(html: &str) -> Vec<TagAttribute> {
    let b = html.as_bytes();
    let n = b.len();
    let mut out = Vec::new();
    let mut seen = vec![false; n + 1];
    let ends = |i: usize| is_tag_space(b[i]) || b[i] == b'/' || b[i] == b'>';
    for lt in 0..n {
        if b[lt] != b'<' || !b.get(lt + 1).is_some_and(u8::is_ascii_alphabetic) {
            continue;
        }
        let mut p = lt + 1;
        while p < n && !ends(p) {
            p += 1;
        }
        let tag = html[lt + 1..p].to_ascii_lowercase();
        loop {
            while p < n && (is_tag_space(b[p]) || b[p] == b'/') {
                p += 1;
            }
            if p >= n || b[p] == b'>' || seen[p] {
                break;
            }
            seen[p] = true;
            let start = p;
            p += 1; // a leading `=` belongs to the name
            while p < n && !ends(p) && b[p] != b'=' {
                p += 1;
            }
            let mut a = TagAttribute {
                tag: tag.clone(),
                name: String::new(),
                start,
                end: p,
                value: None,
                quote: None,
            };
            a.name = html[start..p].to_ascii_lowercase();
            let past_space = |mut q: usize| {
                while q < n && is_tag_space(b[q]) {
                    q += 1;
                }
                q
            };
            let mut q = past_space(p);
            if b.get(q) == Some(&b'=') {
                q = past_space(q + 1);
                match b.get(q) {
                    Some(&c @ (b'"' | b'\'')) => {
                        let close = b[q + 1..].iter().position(|x| *x == c);
                        let end = close.map_or(n, |i| q + 1 + i);
                        p = close.map_or(n, |_| end + 1);
                        a.value = Some((q + 1, end));
                        a.quote = Some(char::from(c));
                    }
                    _ => {
                        p = q;
                        while p < n && !is_tag_space(b[p]) && b[p] != b'>' {
                            p += 1;
                        }
                        a.value = Some((q, p));
                    }
                }
                a.end = p;
            }
            out.push(a);
        }
    }
    out
}

/// `on` and letters, nothing else.
fn is_handler(name: &str) -> bool {
    name.strip_prefix("on")
        .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_lowercase()))
}

/// Attributes whose value is a URL a browser may go to or load.
const URL_ATTRIBUTES: [&str; 14] = [
    "href",
    "xlink:href",
    "src",
    "srcset",
    "action",
    "formaction",
    "poster",
    "data",
    "background",
    "cite",
    "ping",
    "manifest",
    "codebase",
    "longdesc",
];

/// Elements that only ever show a `data:` picture.
const PICTURE_TAGS: [&str; 5] = ["img", "source", "image", "video", "input"];

/// `data:image/<type>` and its `;` or `,`.
fn is_data_picture(value: &str) -> bool {
    let b = value.as_bytes();
    let at = b.iter().position(|c| *c > 0x20).unwrap_or(b.len());
    let rest = &b[at..];
    if !holds_ci(rest, 0, b"data:image/") {
        return false;
    }
    let kind = &rest[11..];
    let n = kind
        .iter()
        .position(|c| !(c.is_ascii_alphanumeric() || matches!(c, b'.' | b'+' | b'-')));
    n.is_some_and(|n| n > 0 && matches!(kind[n], b';' | b','))
}

/// Why an attribute may not stand: an event handler, a `srcdoc`, or a URL
/// that starts an executable scheme. `tag` and `name` are in lower case,
/// `value` as it stands in the markup.
pub fn refused_attribute(tag: &str, name: &str, value: &str) -> Option<Refusal> {
    if is_handler(name) {
        return Some(Refusal::EventHandler);
    }
    if name == "srcdoc" {
        return Some(Refusal::Srcdoc);
    }
    if !URL_ATTRIBUTES.contains(&name) {
        return None;
    }
    if name == "srcset" {
        // A list: each URL after a comma starts a scheme of its own.
        return value
            .split(',')
            .find_map(executable_scheme)
            .map(Refusal::Scheme);
    }
    let scheme = executable_scheme(value)?;
    let picture = scheme == Scheme::Data
        && PICTURE_TAGS.contains(&tag)
        && (if tag == "image" {
            name.ends_with("href")
        } else {
            name != "href"
        })
        && is_data_picture(value);
    (!picture).then_some(Refusal::Scheme(scheme))
}

/// What an attribute is refused for while HTML comes in: a `javascript:`
/// URL in any attribute, not only a URL one.
fn verdict(tag: &str, name: &str, value: &str) -> Option<Refusal> {
    refused_attribute(tag, name, value).or_else(|| {
        starts_scheme(value, Scheme::Javascript).then_some(Refusal::Scheme(Scheme::Javascript))
    })
}

// ---------------------------------------------------------------- one pass

/// The end of a `<script …>` or `</script …>` tag at `at`: past its `>`, or
/// the end of the text.
fn script_tag(text: &str, at: usize, close: bool) -> Option<usize> {
    let mut p = js::skip_space(text, at + 1);
    if close {
        (text.as_bytes().get(p) == Some(&b'/')).then_some(())?;
        p = js::skip_space(text, p + 1);
    }
    if !js::starts_with_ci(text, p, "script") || !js::boundary(text, p + 6) {
        return None;
    }
    Some(text[p..].find('>').map_or(text.len(), |i| p + i + 1))
}

/// The first such tag at or after `from`.
fn next_script(text: &str, from: usize, close: bool) -> Option<(usize, usize)> {
    text[from..]
        .match_indices('<')
        .map(|(i, _)| from + i)
        .find_map(|at| Some((at, script_tag(text, at, close)?)))
}

/// `text` without any such tag.
fn without_script_tags(text: &str, close: bool) -> String {
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    while let Some((start, end)) = next_script(text, at, close) {
        out.push_str(&text[at..start]);
        at = end;
    }
    out.push_str(&text[at..]);
    out
}

/// Inside every tag: drop event handlers, empty every refused value.
fn sanitize_tags(html: String, removed: &mut Removed) -> String {
    struct Edit {
        start: usize,
        end: usize,
        quote: Option<char>,
    }
    let mut edits: Vec<Edit> = Vec::new();
    let mut handler = false;
    let mut values: Removed = Vec::new();
    for a in scan_tag_attributes(&html) {
        let Some((from, to)) = a.value else {
            continue;
        };
        match verdict(&a.tag, &a.name, &html[from..to]) {
            None => {}
            Some(Refusal::EventHandler) => {
                // With the white space before it, so the tag closes up.
                let b = html.as_bytes();
                let mut start = a.start;
                while start > 0 && is_tag_space(b[start - 1]) {
                    start -= 1;
                }
                edits.push(Edit {
                    start,
                    end: a.end,
                    quote: None,
                });
                handler = true;
            }
            Some(why) if to > from => {
                edits.push(Edit {
                    start: from - usize::from(a.quote.is_some()),
                    end: a.end,
                    quote: a.quote,
                });
                note(&mut values, why.removal());
            }
            Some(_) => {}
        }
    }
    if edits.is_empty() {
        return html;
    }
    if handler {
        note(removed, HANDLER);
    }
    for r in VALUE_REMOVALS {
        if values.contains(&r) {
            note(removed, r);
        }
    }
    edits.sort_by(|x, y| x.start.cmp(&y.start).then(y.end.cmp(&x.end)));
    let mut out = String::with_capacity(html.len());
    let mut at = 0;
    for e in edits {
        // Two readings overlap: the earlier, longer edit covers the other.
        if e.start < at {
            at = at.max(e.end);
            continue;
        }
        out.push_str(&html[at..e.start]);
        out.extend(e.quote);
        out.extend(e.quote);
        at = e.end;
    }
    out.push_str(&html[at..]);
    out
}

/// An attribute with a value at a white space boundary, whatever stands
/// around it: how a fragment that begins inside a tag is read.
struct Loose {
    /// The white space before the name.
    start: usize,
    name: (usize, usize),
    /// With its quotes.
    value: (usize, usize),
}

/// The attribute whose white space stands at `at`. `is_name` says what a
/// name may hold.
fn loose_at(text: &str, at: usize, is_name: impl Fn(&[u8], usize) -> usize) -> Option<Loose> {
    let b = text.as_bytes();
    let from = at + js::space_at(text, at)?;
    let to = is_name(b, from);
    (to > from).then_some(())?;
    let eq = js::skip_space(text, to);
    (b.get(eq) == Some(&b'=')).then_some(())?;
    let v = js::skip_space(text, eq + 1);
    let end = match b.get(v) {
        Some(&q @ (b'"' | b'\'')) => b[v + 1..]
            .iter()
            .position(|c| *c == q)
            .map_or(b.len(), |i| v + i + 2),
        _ => {
            let mut e = v;
            while e < b.len() && !matches!(b[e], b'"' | b'\'' | b'>') {
                match js::space_at(text, e) {
                    Some(_) => break,
                    None => e += text[e..].chars().next().map_or(1, char::len_utf8),
                }
            }
            e
        }
    };
    Some(Loose {
        start: at,
        name: (from, to),
        value: (v, end),
    })
}

/// Every such attribute of `text`, in order.
fn loose_attributes(text: &str, is_name: impl Fn(&[u8], usize) -> usize) -> Vec<Loose> {
    let mut out = Vec::new();
    let mut at = 0;
    while at < text.len() {
        match loose_at(text, at, &is_name) {
            Some(l) => {
                at = l.value.1;
                out.push(l);
            }
            None => at += text[at..].chars().next().map_or(1, char::len_utf8),
        }
    }
    out
}

/// The end of an `on<letters>` at `at`, or `at`.
fn handler_name(b: &[u8], at: usize) -> usize {
    if !holds_ci(b, at, b"on") {
        return at;
    }
    let mut end = at + 2;
    while b.get(end).is_some_and(u8::is_ascii_alphabetic) {
        end += 1;
    }
    if end == at + 2 {
        at
    } else {
        end
    }
}

/// The end of an attribute name at `at`, or `at`.
fn attribute_name(b: &[u8], at: usize) -> usize {
    if !b.get(at).is_some_and(u8::is_ascii_alphabetic) {
        return at;
    }
    let mut end = at + 1;
    while b
        .get(end)
        .is_some_and(|c| c.is_ascii_alphanumeric() || matches!(c, b':' | b'-'))
    {
        end += 1;
    }
    end
}

/// Outside a whole tag (a fragment that begins inside one): drop event
/// handlers.
fn drop_loose_handlers(html: String, removed: &mut Removed) -> String {
    let found = loose_attributes(&html, handler_name);
    if found.is_empty() {
        return html;
    }
    note(removed, HANDLER);
    let mut out = String::with_capacity(html.len());
    let mut at = 0;
    for l in found {
        out.push_str(&html[at..l.start]);
        at = l.value.1;
    }
    out.push_str(&html[at..]);
    out
}

/// Outside a whole tag: empty every refused value. The element is unknown
/// there, so never a picture element.
fn empty_loose_values(html: String, removed: &mut Removed) -> String {
    // An attribute the tag scan judged with its element stands as judged.
    let mut depth = vec![0i32; html.len() + 2];
    for a in scan_tag_attributes(&html) {
        if a.value.is_some() {
            depth[a.start] += 1;
            depth[a.end] -= 1;
        }
    }
    let mut sum = 0;
    for d in &mut depth {
        sum += *d;
        *d = sum;
    }
    let mut values: Removed = Vec::new();
    let mut out = String::with_capacity(html.len());
    let mut at = 0;
    for l in loose_attributes(&html, attribute_name) {
        if depth[l.name.0] > 0 {
            continue;
        }
        let whole = &html[l.value.0..l.value.1];
        let quote = whole.chars().next().filter(|c| matches!(c, '"' | '\''));
        let mut inner = &whole[usize::from(quote.is_some())..];
        if let Some(q) = quote {
            inner = inner.strip_suffix(q).unwrap_or(inner);
        }
        let name = html[l.name.0..l.name.1].to_ascii_lowercase();
        let why = match verdict("", &name, inner) {
            Some(why) if !inner.is_empty() && why != Refusal::EventHandler => why,
            _ => continue,
        };
        note(&mut values, why.removal());
        out.push_str(&html[at..l.value.0]);
        out.extend(quote);
        out.extend(quote);
        at = l.value.1;
    }
    out.push_str(&html[at..]);
    for r in VALUE_REMOVALS {
        if values.contains(&r) {
            note(removed, r);
        }
    }
    out
}

fn sanitize_pass(html: &str, removed: &mut Removed) -> String {
    let mut out = html.to_string();
    // Whole `<script>` elements first, so nothing below reads a script's
    // text as markup, then the tags left without a partner.
    while let Some((start, open_end)) = next_script(&out, 0, false) {
        let Some((_, end)) = next_script(&out, open_end, true) else {
            break;
        };
        out.replace_range(start..end, "");
        note(removed, SCRIPT);
    }
    if next_script(&out, 0, false).is_some() || next_script(&out, 0, true).is_some() {
        out = without_script_tags(&without_script_tags(&out, false), true);
        note(removed, SCRIPT);
    }
    out = sanitize_tags(out, removed);
    out = drop_loose_handlers(out, removed);
    empty_loose_values(out, removed)
}

/// Passes after which a removal can still have joined its neighbours into
/// something new. Every pass that changes the text shortens it; the cap
/// bounds the cost of a hostile one.
const MAX_PASSES: usize = 64;

/// `html` without what would run, and the classes of what was taken out.
/// The passes repeat until the text no longer changes; one that does not
/// settle is refused whole.
pub fn sanitize_html(html: &str) -> (String, Vec<&'static str>) {
    let mut removed = Vec::new();
    let mut out = html.to_string();
    for _ in 0..=MAX_PASSES {
        let next = sanitize_pass(&out, &mut removed);
        if next == out {
            return (out, removed);
        }
        out = next;
    }
    (String::new(), removed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_would_run_goes_and_the_rest_stays() {
        for (html, out, classes) in [
            ("<p class=a>x</p>", "<p class=a>x</p>", &[][..]),
            ("a<script>x</script >b", "ab", &[SCRIPT][..]),
            ("<scr<script>x</script>ipt>y", "y", &[SCRIPT]),
            ("a</script>b<script", "ab", &[SCRIPT]),
            ("<svg/onload=x()>", "<svg/>", &[HANDLER]),
            ("<img src=\"a\"onerror=x>", "<img src=\"a\">", &[HANDLER]),
            (
                "<a href=\"java\tscript:x\">",
                "<a href=\"\">",
                &["javascript: URL"],
            ),
            (
                "<a href='&#106;avascript&colon;x'>",
                "<a href=''>",
                &["javascript: URL"],
            ),
            (
                "<p data-x=javascript:1>",
                "<p data-x=>",
                &["javascript: URL"],
            ),
            ("<a href=data:text/html,x>", "<a href=>", &["data: URL"]),
            (
                "<iframe srcdoc=\"<p>\">",
                "<iframe srcdoc=\"\">",
                &["nested document"],
            ),
            (" onclick=\"x\" class=\"a\">t", " class=\"a\">t", &[HANDLER]),
            (" href=\"vbscript:x\">t", " href=\"\">t", &["vbscript: URL"]),
            (
                "<img src=\"data:image/png;base64,AA\">",
                "<img src=\"data:image/png;base64,AA\">",
                &[],
            ),
            ("<p data-online=1>", "<p data-online=1>", &[]),
        ] {
            let (got, removed) = sanitize_html(html);
            assert_eq!((got.as_str(), &removed[..]), (out, classes), "{html}");
            assert_eq!(sanitize_html(&got).0, got, "{html}");
        }
    }
}
