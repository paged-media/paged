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
//! What a source's text says about itself before anything is laid out: tags
//! that do not balance, what a web frame never runs, and what its CSS
//! Regions rules (`flow-into`, `flow-from`) come to.
//!
//! A linter, not a parser: it reads tags by their shape and never fails.

use crate::flow_syntax::named_flows;
use crate::js;
use crate::sanitize::{refused_attribute, scan_tag_attributes, Refusal};
use crate::template::Diagnostic;

/// Elements without an end tag.
const VOID: [&str; 13] = [
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track",
    "wbr",
];

/// A tag as it is written: `[start, end)` with its angle brackets.
struct Tag<'a> {
    end: usize,
    closing: bool,
    name: &'a str,
    /// What stands between the name and the end.
    rest: &'a str,
    self_closing: bool,
}

/// The tag that starts at the `<` at `at`, if one does. A quoted value may
/// hold a `>`.
fn tag_at(html: &str, at: usize) -> Option<Tag<'_>> {
    let b = html.as_bytes();
    let mut name = js::skip_space(html, at + 1);
    let closing = b.get(name) == Some(&b'/');
    if closing {
        name = js::skip_space(html, name + 1);
    }
    b.get(name).filter(|c| c.is_ascii_alphabetic())?;
    let ident = |c: &&u8| c.is_ascii_alphanumeric() || **c == b'-';
    let rest = name + b[name..].iter().take_while(ident).count();
    let mut p = rest;
    loop {
        let slash = b.get(p) == Some(&b'/');
        let end = js::skip_space(html, p + usize::from(slash));
        if b.get(end) == Some(&b'>') {
            return Some(Tag {
                end: end + 1,
                closing,
                name: &html[name..rest],
                rest: &html[rest..p],
                self_closing: slash,
            });
        }
        p = match *b.get(p)? {
            quote @ (b'"' | b'\'') => {
                let close = b[p + 1..].iter().position(|c| *c == quote)?;
                p + 1 + close + 1
            }
            // White space that no `>` follows is read in one go.
            _ if !slash && end > p => end,
            _ => p + 1,
        };
    }
}

/// Whether a tag writes an event handler: as an attribute, or as a word in a
/// value a browser would not read as one.
fn has_handler(tag: &str, rest: &str) -> bool {
    let word = |(at, space): (usize, &str)| {
        let after = &rest[at + space.len()..];
        let name = after.strip_prefix("on");
        let end = name.map(|n| n.trim_start_matches(|c: char| c.is_ascii_lowercase()));
        end.is_some_and(|end| {
            end.len() + 2 < after.len() && end.trim_start_matches(js::is_space).starts_with('=')
        })
    };
    rest.match_indices(js::is_space).any(word)
        || scan_tag_attributes(tag).iter().any(|a| {
            a.value.is_some() && refused_attribute("", &a.name, "") == Some(Refusal::EventHandler)
        })
}

/// Where a tag stands: its 1-based line, and its column and length in UTF-16
/// units, as an editor counts them.
#[derive(Clone, Copy)]
struct Place {
    line: usize,
    column: usize,
    length: usize,
}

/// Counts lines and columns while the tags go by.
struct Places<'a> {
    html: &'a str,
    at: usize,
    line: usize,
    column: usize,
}

impl Places<'_> {
    fn of(&mut self, start: usize, end: usize) -> Place {
        for c in self.html[self.at..start].chars() {
            if c == '\n' {
                self.line += 1;
                self.column = 1;
            } else {
                self.column += c.len_utf16();
            }
        }
        self.at = start;
        Place {
            line: self.line,
            column: self.column,
            length: self.html[start..end].encode_utf16().count(),
        }
    }
}

fn finding(severity: &'static str, message: String, at: Place) -> Diagnostic {
    Diagnostic {
        severity,
        message,
        source: "html",
        line: Some(at.line),
        column: Some(at.column),
        length: Some(at.length),
    }
}

/// What is wrong with the tags of `html`: scripts, event handlers, and tags
/// that do not balance.
pub fn html_findings(html: &str) -> Vec<Diagnostic> {
    if js::trim(html).is_empty() {
        return vec![Diagnostic::plain("info", "empty web frame", "html")];
    }
    let mut out = Vec::new();
    let never_closed =
        |(tag, at): &(String, Place)| finding("warning", format!("<{tag}> is never closed"), *at);
    let mut open: Vec<(String, Place)> = Vec::new();
    let mut places = Places {
        html,
        at: 0,
        line: 1,
        column: 1,
    };
    let mut at = 0;
    while let Some(start) = html[at..].find('<').map(|i| at + i) {
        let Some(tag) = tag_at(html, start) else {
            at = start + 1;
            continue;
        };
        at = tag.end;
        let place = places.of(start, tag.end);
        let name = tag.name.to_ascii_lowercase();
        if name == "script" {
            if !tag.closing {
                let message = "page JavaScript never executes in a web frame (platform policy) \
                               — remove <script>";
                out.push(finding("error", message.into(), place));
            }
            continue;
        }
        if !tag.closing && has_handler(&html[start..tag.end], tag.rest) {
            let message =
                format!("event-handler attribute on <{name}> is ignored (no page JavaScript)");
            out.push(finding("warning", message, place));
        }
        if VOID.contains(&name.as_str()) || tag.self_closing {
            continue;
        }
        if !tag.closing {
            open.push((name, place));
            continue;
        }
        match open.iter().rposition(|(tag, _)| *tag == name) {
            Some(i) => {
                out.extend(open[i + 1..].iter().rev().map(never_closed));
                open.truncate(i);
            }
            None => {
                let message = format!("</{name}> has no matching open tag");
                out.push(finding("warning", message, place));
            }
        }
    }
    out.extend(open.iter().map(never_closed));
    out
}

/// What the CSS Regions rules of `css` come to: which content flows where,
/// that there are further named flows, and that a region of the HTML itself
/// receives none (the frames of the chain do).
pub fn flow_findings(css: &str) -> Vec<Diagnostic> {
    let into = named_flows(css, "flow-into");
    let info = |message: String| Diagnostic::plain("info", message, "css");
    let mut out = Vec::new();
    if let Some(first) = into.first() {
        out.push(info(format!(
            "CSS Regions: '{}' flows into '{}' across the frame chain",
            first.selector, first.name
        )));
    }
    let mut names: Vec<&str> = Vec::new();
    for rule in &into {
        if !names.contains(&&*rule.name) {
            names.push(&rule.name);
        }
    }
    if names.len() > 1 {
        out.push(info(format!(
            "multiple named flows ({}); thread frames into any of them via the Web frame \
             panel's flow picker",
            names.join(", ")
        )));
    }
    for rule in named_flows(css, "flow-from") {
        out.push(info(format!(
            "flow-from '{}' on '{}' — DOM regions are not used; the frame chain receives the \
             flow",
            rule.name, rule.selector
        )));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn said(html: &str) -> Vec<String> {
        html_findings(html).into_iter().map(|d| d.message).collect()
    }

    #[test]
    fn what_never_runs_is_said_with_its_place() {
        let d = html_findings("<p>ok</p>\n<script>alert(1)</script>");
        assert_eq!((d.len(), d[0].severity, d[0].line), (1, "error", Some(2)));
        assert!(d[0].message.contains("never executes"));
        for html in [
            "<button onclick=\"x()\">hi</button>",
            "<svg/onload=x></svg>",
            "<img ONLOAD = 1>",
        ] {
            let d = html_findings(html);
            assert!(d[0].message.starts_with("event-handler"), "{html}: {d:?}");
        }
    }

    #[test]
    fn tags_that_do_not_balance_are_named() {
        assert_eq!(
            said("<div>\n<p>text"),
            ["<div> is never closed", "<p> is never closed"]
        );
        assert_eq!(said("<p>x</p></div>"), ["</div> has no matching open tag"]);
        assert_eq!(said("<div><span>x</div>"), ["<span> is never closed"]);
        assert!(said("<br><hr/><meta charset=\"utf-8\"><p>x</p>").is_empty());
        assert!(said("<div class=\"a>b\"><p>x <b>y</b></p><img src=\"i.png\"></div>").is_empty());
        assert_eq!(said("  \n"), ["empty web frame"]);
    }

    #[test]
    fn a_finding_stands_at_its_tag() {
        let html = "<article>\n  <h2>Fold 😀 guide</h3>\n</article>";
        let d = html_findings(html);
        let place = |d: &Diagnostic| (d.line, d.column, d.length);
        assert_eq!(d[0].message, "</h3> has no matching open tag");
        assert_eq!(place(&d[0]), (Some(2), Some(20), Some(5)));
        assert_eq!(d[1].message, "<h2> is never closed");
        assert_eq!(place(&d[1]), (Some(2), Some(3), Some(4)));
    }

    #[test]
    fn regions_rules_are_explained() {
        let css = "article { flow-into: main } aside { flow-into: notes } div { flow-from: main }";
        let said: Vec<String> = flow_findings(css).into_iter().map(|d| d.message).collect();
        assert_eq!(said.len(), 3);
        assert!(said[0].contains("'article' flows into 'main'"));
        assert!(said[1].contains("(main, notes)"));
        assert!(said[2].contains("flow-from 'main' on 'div'"));
        assert!(flow_findings("p { color: red }").is_empty());
    }
}
