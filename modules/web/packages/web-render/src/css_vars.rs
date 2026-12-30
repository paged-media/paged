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
//! CSS custom properties as a view over a source's CSS. The text is the
//! truth: a scan finds the `--name: value` declarations inside blocks, at any
//! depth and past comments and strings, and a write puts one value in the
//! place of another and leaves every other byte as the author wrote it.

use crate::js;

/// One `--name: value` declaration.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CssVar {
    /// With its dashes: `--brand`.
    pub name: String,
    /// As written, trimmed, without a closing `!important`.
    pub value: String,
    /// `[start, end)` of the value in the CSS, in bytes.
    pub start: usize,
    pub end: usize,
    pub important: bool,
    /// What stands before the blocks around it, outermost first:
    /// `["@media print", ":root"]`.
    pub context: Vec<String>,
}

/// The length of the custom property name at `at`, 0 where none starts.
fn name_at(css: &str, at: usize) -> usize {
    let rest = &css.as_bytes()[at..];
    if !rest.starts_with(b"--") {
        return 0;
    }
    let ident = |b: &&u8| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-');
    match rest[2..].iter().take_while(ident).count() {
        0 => 0,
        n => n + 2,
    }
}

/// Whether `name` is a custom property's: two dashes, then letters, digits,
/// `_` and `-`.
pub fn is_css_var_name(name: &str) -> bool {
    !name.is_empty() && name_at(name, 0) == name.len()
}

/// Past the comment or string at `at`, and whether it is closed; one that is
/// not runs to the end.
fn opaque(css: &str, at: usize) -> Option<(usize, bool)> {
    let b = css.as_bytes();
    if b[at..].starts_with(b"/*") {
        return Some(match css[at + 2..].find("*/") {
            Some(i) => (at + 2 + i + 2, true),
            None => (b.len(), false),
        });
    }
    let quote = *b.get(at).filter(|c| matches!(c, b'"' | b'\''))?;
    let mut i = at + 1;
    while i < b.len() && b[i] != quote {
        i += 1 + usize::from(b[i] == b'\\');
    }
    Some(if i < b.len() {
        (i + 1, true)
    } else {
        (b.len(), false)
    })
}

/// `text` without its comments, trimmed.
fn bare(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(open) = rest.find("/*") {
        let Some(close) = rest[open + 2..].find("*/") else {
            break;
        };
        out.push_str(&rest[..open]);
        rest = &rest[open + 2 + close + 2..];
    }
    out.push_str(rest);
    js::trim(&out).to_string()
}

/// The end of the value at `from`: its `;` or its block's `}`.
fn value_end(css: &str, from: usize) -> usize {
    let b = css.as_bytes();
    let (mut at, mut depth) = (from, 0usize);
    while at < b.len() {
        if let Some((end, _)) = opaque(css, at) {
            at = end;
            continue;
        }
        match b[at] {
            b'(' | b'[' | b'{' => depth += 1,
            b')' | b']' => depth = depth.saturating_sub(1),
            b'}' | b';' if depth == 0 => break,
            b'}' => depth -= 1,
            _ => {}
        }
        at += 1;
    }
    at
}

/// `value` without a closing `!important`, if it has one.
fn without_important(value: &str) -> Option<&str> {
    let end = |t: &str| t.trim_end_matches(js::is_space).len();
    let text = &value[..end(value)];
    let word = text.len().checked_sub("important".len())?;
    js::starts_with_ci(text, word, "important").then_some(())?;
    let text = text[..end(&text[..word])].strip_suffix('!')?;
    Some(&text[..end(text)])
}

/// Every custom property declared in `css`, in order.
pub fn css_vars(css: &str) -> Vec<CssVar> {
    let b = css.as_bytes();
    let mut out = Vec::new();
    let mut blocks: Vec<String> = Vec::new();
    // Where what stands before a block, or a declaration, begins.
    let mut statement = 0;
    let mut at = 0;
    while at < b.len() {
        if let Some((end, _)) = opaque(css, at) {
            at = end;
            continue;
        }
        match b[at] {
            b'{' => blocks.push(bare(&css[statement..at])),
            b'}' => {
                blocks.pop();
            }
            b';' => {}
            b'-' if !blocks.is_empty() => {
                let len = name_at(css, at);
                let colon = js::skip_space(css, at + len);
                let declares =
                    len > 0 && b.get(colon) == Some(&b':') && bare(&css[statement..at]).is_empty();
                if !declares {
                    at += 1;
                    continue;
                }
                let end = value_end(css, colon + 1);
                let written = &css[colon + 1..end];
                let kept = without_important(written);
                let text = kept.unwrap_or(written);
                let lead = text.len() - text.trim_start_matches(js::is_space).len();
                let value = js::trim(text);
                let start = colon + 1 + lead;
                out.push(CssVar {
                    name: css[at..at + len].to_string(),
                    value: value.to_string(),
                    start,
                    end: start + value.len(),
                    important: kept.is_some(),
                    context: blocks.clone(),
                });
                at = end;
                continue;
            }
            _ => {
                at += 1;
                continue;
            }
        }
        at += 1;
        statement = at;
    }
    out
}

/// The names `css` declares, each once, in order.
pub fn css_var_names(css: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for var in css_vars(css) {
        if !names.contains(&var.name) {
            names.push(var.name);
        }
    }
    names
}

/// Why `value` cannot stand as a declaration's value: it would end the
/// declaration or its block, or open a comment or a string it does not close.
pub fn css_var_problem(value: &str) -> Option<String> {
    if js::trim(value).is_empty() {
        return Some("a custom property value may not be empty".into());
    }
    let b = value.as_bytes();
    let (mut at, mut depth) = (0, 0usize);
    while at < b.len() {
        if b[at..].starts_with(b"/*") || b[at..].starts_with(b"*/") {
            return Some("a value may not contain a comment".into());
        }
        if let Some((end, closed)) = opaque(value, at) {
            if !closed {
                return Some("a value may not leave a string open".into());
            }
            at = end;
            continue;
        }
        match b[at] {
            b';' => return Some("a value may not contain \";\"".into()),
            b'(' | b'[' | b'{' => depth += 1,
            c @ (b')' | b']' | b'}') => match depth.checked_sub(1) {
                Some(left) => depth = left,
                None => {
                    return Some(format!(
                        "a value may not close a bracket it did not open (\"{}\")",
                        char::from(c)
                    ))
                }
            },
            _ => {}
        }
        at += 1;
    }
    (depth > 0).then(|| "a value may not leave a bracket open".into())
}

/// `css` with the first declaration of `name` set to `value`; a name it does
/// not declare is added as a `:root` rule. `Err` says why not.
pub fn set_css_var(css: &str, name: &str, value: &str) -> Result<String, String> {
    if !is_css_var_name(name) {
        return Err(format!(
            "\"{name}\" is not a custom property name (--ident)"
        ));
    }
    if let Some(problem) = css_var_problem(value) {
        return Err(problem);
    }
    let value = js::trim(value);
    Ok(match css_vars(css).iter().find(|v| v.name == name) {
        Some(first) => format!("{}{value}{}", &css[..first.start], &css[first.end..]),
        None => {
            let line = if css.is_empty() || css.ends_with('\n') {
                ""
            } else {
                "\n"
            };
            format!("{css}{line}:root {{ {name}: {value}; }}\n")
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const CSS: &str = r#"/* --not: a var */
:root { --brand: #c00; --gap:  12px !important }
@media print {
  :root { --brand: black; }
  p::before { content: "--fake: 1;"; --label: "a;b"; }
}
p { color: var(--brand); margin: var(--gap) }
"#;

    #[test]
    fn declarations_are_found_past_comments_and_strings() {
        let vars = css_vars(CSS);
        let found: Vec<(&str, &str)> = vars.iter().map(|v| (&*v.name, &*v.value)).collect();
        assert_eq!(
            found,
            [
                ("--brand", "#c00"),
                ("--gap", "12px"),
                ("--brand", "black"),
                ("--label", "\"a;b\""),
            ]
        );
        assert!(vars[1].important && !vars[0].important);
        assert_eq!(vars[2].context, ["@media print", ":root"]);
        assert_eq!(&CSS[vars[0].start..vars[0].end], "#c00");
        assert_eq!(css_var_names(CSS), ["--brand", "--gap", "--label"]);
        assert_eq!(
            css_vars("p{--a:url(;}) !IMPORTANT ;--é:1;--b:}")[0].value,
            "url(;})"
        );
    }

    #[test]
    fn a_write_replaces_one_value_and_nothing_else() {
        let set = |name: &str, value: &str| set_css_var(CSS, name, value);
        let brand = CSS.replacen("--brand: #c00", "--brand: rebeccapurple", 1);
        assert_eq!(set("--brand", " rebeccapurple "), Ok(brand));
        let gap = set("--gap", "4pt").expect("a value");
        assert!(gap.contains("--gap:  4pt !important"), "{gap}");
        assert_eq!(
            set_css_var("p { color: red }", "--accent", "teal").as_deref(),
            Ok("p { color: red }\n:root { --accent: teal; }\n")
        );
    }

    #[test]
    fn a_value_that_would_leave_its_place_is_refused() {
        for bad in [
            "red; color: blue",
            "a }",
            "/* x */",
            "\"open",
            "\"open\\\"",
            "(",
            "",
            "x)",
        ] {
            assert!(css_var_problem(bad).is_some(), "{bad}");
            assert!(set_css_var(CSS, "--brand", bad).is_err(), "{bad}");
        }
        assert!(set_css_var(CSS, "brand", "red").is_err());
        assert_eq!(css_var_problem("url(\"a;b.png\")"), None);
    }
}
