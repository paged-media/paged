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

//! An `.html` file as a web frame's source: its `<style>` elements become
//! the CSS, its body's content the HTML (the shell around a body means
//! nothing inside a frame), and what would run is taken out
//! ([`crate::sanitize`]).
//!
//! The scan walks tags as a browser does: a comment and the content of a
//! raw-text element (`<script>`, `<style>`, `<title>`, …) are text, so a
//! `<style>` a comment only names is not read as one.

use crate::js;
use crate::sanitize::sanitize_html;
use crate::source::Source;

/// Elements whose content is text up to their end tag.
const RAW_TEXT: [&str; 9] = [
    "script",
    "style",
    "title",
    "textarea",
    "xmp",
    "iframe",
    "noembed",
    "noframes",
    "plaintext",
];

/// A `<style>` element: `[start, end)` with its tags, and its content.
struct Style<'a> {
    start: usize,
    end: usize,
    css: &'a str,
}

#[derive(Default)]
struct Scan<'a> {
    styles: Vec<Style<'a>>,
    body_start: Option<usize>,
    body_end: Option<usize>,
}

/// Past the `>` that closes the tag starting at `from` (a quoted value may
/// hold one), or the text's end.
fn tag_end(text: &str, from: usize) -> usize {
    let mut quote = None;
    for (i, &b) in text.as_bytes().iter().enumerate().skip(from) {
        match quote {
            Some(q) if q == b => quote = None,
            Some(_) => {}
            None if b == b'"' || b == b'\'' => quote = Some(b),
            None if b == b'>' => return i + 1,
            None => {}
        }
    }
    text.len()
}

/// The start of `</name` at or after `from`.
fn end_tag(text: &str, name: &str, from: usize) -> Option<usize> {
    let needle = format!("</{name}");
    let mut at = from;
    while let Some(i) = js::find_ci(text, &needle, at) {
        let after = i + needle.len();
        if matches!(text.as_bytes().get(after), None | Some(b'>' | b'/'))
            || js::space_at(text, after).is_some()
        {
            return Some(i);
        }
        at = i + 1;
    }
    None
}

fn scan(text: &str) -> Scan<'_> {
    let b = text.as_bytes();
    let mut out = Scan::default();
    let mut at = 0;
    while let Some(lt) = text[at..].find('<').map(|i| at + i) {
        if text[lt..].starts_with("<!--") {
            // A comment that is never closed runs to the end.
            match text[lt + 4..].find("-->") {
                Some(i) => at = lt + 4 + i + 3,
                None => break,
            }
            continue;
        }
        let closing = b.get(lt + 1) == Some(&b'/');
        let from = lt + 1 + usize::from(closing);
        if !b.get(from).is_some_and(u8::is_ascii_alphabetic) {
            // `<!doctype …>`, `<?…>`, a stray `<`.
            at = match b.get(lt + 1) {
                Some(b'!' | b'?') => tag_end(text, lt),
                _ => lt + 1,
            };
            continue;
        }
        let len = b[from..]
            .iter()
            .position(|c| !(c.is_ascii_alphanumeric() || matches!(c, b':' | b'-')))
            .unwrap_or(b.len() - from);
        let name = text[from..from + len].to_ascii_lowercase();
        let end = tag_end(text, lt);
        at = end;
        if closing {
            if name == "body" && out.body_start.is_some() && out.body_end.is_none() {
                out.body_end = Some(lt);
            }
            continue;
        }
        if name == "body" && out.body_start.is_none() {
            out.body_start = Some(end);
        }
        if RAW_TEXT.contains(&&*name) {
            let close = end_tag(text, &name, end);
            at = close.map_or(text.len(), |c| tag_end(text, c));
            if name == "style" {
                out.styles.push(Style {
                    start: lt,
                    end: at,
                    css: &text[end..close.unwrap_or(text.len())],
                });
            }
        }
    }
    out
}

/// Where a trailing `</html>` stands in `text`.
fn trailing_html(text: &str) -> Option<usize> {
    let t = text.trim_end_matches(js::is_space).strip_suffix('>')?;
    let t = t.trim_end_matches(js::is_space);
    let at = t.len().checked_sub(6)?;
    js::starts_with_ci(t, at, "</html").then_some(at)
}

/// The source of an `.html` file, and the classes of what was taken out of
/// it. Any text answers one: without a `<body>` the whole text is the HTML.
pub fn source_from_html(text: &str) -> (Source, Vec<&'static str>) {
    let found = scan(text);
    let css: Vec<&str> = found
        .styles
        .iter()
        .map(|s| js::trim(s.css))
        .filter(|c| !c.is_empty())
        .collect();
    let (from, to) = match (found.body_start, found.body_end) {
        (None, _) => (0, text.len()),
        (Some(from), Some(to)) => (from, to),
        (Some(from), None) => (
            from,
            trailing_html(&text[from..]).map_or(text.len(), |i| from + i),
        ),
    };
    let mut raw = String::new();
    let mut at = from;
    for s in &found.styles {
        if s.end <= from || s.start >= to {
            continue;
        }
        raw.push_str(&text[at..s.start.max(at)]);
        at = at.max(s.end);
    }
    raw.push_str(&text[at..to.max(at)]);
    let (html, removed) = sanitize_html(js::trim(&raw));
    let source = Source {
        html,
        css: css.join("\n\n"),
        ..Source::default()
    };
    (source, removed)
}

/// The source of an `.html` file's bytes, read as UTF-8 (a byte order mark
/// is dropped).
pub fn source_from_bytes(bytes: &[u8]) -> (Source, Vec<&'static str>) {
    let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    source_from_html(&String::from_utf8_lossy(bytes))
}

/// A source as an `.html` file of its own, which [`source_from_html`] reads
/// back as the same source, the white space around its HTML aside.
pub fn html_file(title: &str, html: &str, css: &str) -> String {
    let style = match css {
        "" => String::new(),
        css => format!("<style>\n{css}\n</style>\n"),
    };
    format!(
        "<!doctype html>\n<html>\n<head>\n<meta charset=\"utf-8\">\n<title>{}</title>\n{style}\
         </head>\n<body>\n{html}\n</body>\n</html>\n",
        paged_fmt::xml::escape_text(title)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_splits_into_its_css_and_its_body() {
        let (s, removed) = source_from_bytes(
            b"\xef\xbb\xbf<!doctype html><html><head><!-- the <style> block -->\
              <title><style></title><STYLE type='a>b'> p { margin: 0 } </STYLE></head>\
              <body class=\"x>y\"><h1 onclick=x()>T</h1><style>h1{}</style><script>1</script>\
              </body></html>",
        );
        assert_eq!(s.css, "p { margin: 0 }\n\nh1{}");
        assert_eq!(s.html, "<h1>T</h1>");
        assert_eq!(removed, ["<script> element", "event-handler attribute"]);
    }

    #[test]
    fn a_source_written_as_a_file_is_read_back() {
        let source = Source {
            html: "<h1>A &amp; b</h1>\n<p>Two</p>".into(),
            css: "@page { size: A5 }\n\nh1 { margin: 0 }".into(),
            ..Source::default()
        };
        let file = html_file("A < b", &source.html, &source.css);
        assert!(file.contains("<title>A &lt; b</title>"), "{file}");
        assert_eq!(source_from_html(&file), (source, vec![]));
        assert!(!html_file("", "x", "").contains("<style>"));
    }

    #[test]
    fn a_body_that_never_closes_ends_before_the_html_end_tag() {
        assert_eq!(source_from_html("<body>a</html>\n").0.html, "a");
        assert_eq!(source_from_html("<p>a").0.html, "<p>a");
        assert_eq!(source_from_html("").0, Source::default());
    }
}
