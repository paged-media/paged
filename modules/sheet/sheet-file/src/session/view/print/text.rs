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

//! The codes of a header or footer: `&L`, `&C` and `&R` begin its three
//! sections, the others set the text or stand for a value
//! (ECMA-376 §18.3.1.46).

use super::Sections;

/// A piece of a section in one look.
#[derive(Debug, Clone, PartialEq, Default)]
pub(super) struct Piece {
    pub text: String,
    pub font: Option<String>,
    pub size: Option<f32>,
    pub bold: bool,
    pub italic: bool,
    /// Single, or double.
    pub underline: Option<bool>,
    pub strike: bool,
    /// Above the line, or below it.
    pub raised: Option<bool>,
    pub color: Option<Color>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Color {
    Rgb(u32),
    /// A colour of the theme, lighter or darker.
    Theme(u32, f64),
}

/// What the codes stand for on one page.
pub(super) struct Values<'a> {
    pub page: u32,
    pub pages: usize,
    pub sheet: &'a str,
    pub file: &'a str,
    pub path: &'a str,
    pub date: &'a str,
    pub time: &'a str,
}

/// The three sections of a header or footer, each with its codes. Text
/// before the first section's code is in the centre.
pub(super) fn split(text: &str) -> Sections {
    let mut out = Sections::default();
    let mut into = 'C';
    let mut rest = text.chars();
    while let Some(c) = rest.next() {
        let own = match into {
            'L' => &mut out.left,
            'R' => &mut out.right,
            _ => &mut out.center,
        };
        if c != '&' {
            own.push(c);
            continue;
        }
        match rest.next() {
            Some(section @ ('L' | 'C' | 'R')) => into = section,
            Some('"') => {
                own.push_str("&\"");
                for c in rest.by_ref() {
                    own.push(c);
                    if c == '"' {
                        break;
                    }
                }
            }
            Some(code) => own.extend(['&', code]),
            None => own.push('&'),
        }
    }
    out
}

/// The three sections as one text.
pub(super) fn join(s: &Sections) -> String {
    let mut out = String::new();
    for (code, text) in [("&L", &s.left), ("&C", &s.center), ("&R", &s.right)] {
        if !text.is_empty() {
            out.push_str(code);
            out.push_str(text);
        }
    }
    out
}

/// Take the digits `rest` starts with, `most` of them.
fn digits(rest: &mut std::iter::Peekable<std::str::Chars<'_>>, most: usize) -> String {
    let mut out = String::new();
    while out.len() < most {
        match rest.next_if(char::is_ascii_digit) {
            Some(d) => out.push(d),
            None => break,
        }
    }
    out
}

/// `RRGGBB`, or a theme colour and how far from it: `04-024`.
fn color(rest: &mut std::iter::Peekable<std::str::Chars<'_>>) -> Option<Color> {
    let ahead: String = rest.clone().take(6).collect();
    let theme = ahead.as_bytes().get(2).copied();
    let found = if let Some(sign @ (b'+' | b'-')) = theme {
        let index = ahead.get(..2)?.parse().ok()?;
        let by: f64 = ahead.get(3..)?.parse().ok()?;
        let by = if sign == b'-' { -by } else { by };
        Color::Theme(index, (by / 100.0).clamp(-1.0, 1.0))
    } else {
        let hex = ahead.len() == 6 && ahead.chars().all(|c| c.is_ascii_hexdigit());
        Color::Rgb(u32::from_str_radix(&ahead, 16).ok().filter(|_| hex)?)
    };
    rest.nth(5);
    Some(found)
}

/// The text of a section on a page.
pub(super) fn pieces(section: &str, v: &Values<'_>) -> Vec<Piece> {
    let mut out: Vec<Piece> = Vec::new();
    let mut look = Piece::default();
    let mut text = String::new();
    // What was read so far keeps the look it was read in.
    let mut done = |look: &Piece, text: &mut String| {
        if !text.is_empty() {
            out.push(Piece {
                text: std::mem::take(text),
                ..look.clone()
            });
        }
    };
    let mut rest = section.chars().peekable();
    while let Some(c) = rest.next() {
        if c != '&' {
            if c != '\r' {
                text.push(c);
            }
            continue;
        }
        let Some(code) = rest.next() else { break };
        match code {
            '&' => text.push('&'),
            'P' => {
                let mut page = i64::from(v.page);
                // `&P+2` is the page after the next.
                let sign = rest.peek().copied().filter(|s| matches!(s, '+' | '-'));
                if let Some(sign) = sign {
                    let mut ahead = rest.clone();
                    ahead.next();
                    let by = digits(&mut ahead, 9);
                    if let Ok(by) = by.parse::<i64>() {
                        page += if sign == '-' { -by } else { by };
                        rest = ahead;
                    }
                }
                text.push_str(&page.to_string());
            }
            'N' => text.push_str(&v.pages.to_string()),
            'A' => text.push_str(v.sheet),
            'F' => text.push_str(v.file),
            'Z' => text.push_str(v.path),
            'D' => text.push_str(v.date),
            'T' => text.push_str(v.time),
            _ => {
                done(&look, &mut text);
                match code {
                    'B' => look.bold = !look.bold,
                    'I' => look.italic = !look.italic,
                    'S' => look.strike = !look.strike,
                    'U' | 'E' => {
                        let own = Some(code == 'E');
                        look.underline = own.filter(|_| look.underline != own);
                    }
                    'X' | 'Y' => {
                        let own = Some(code == 'X');
                        look.raised = own.filter(|_| look.raised != own);
                    }
                    'K' => look.color = color(&mut rest).or(look.color),
                    '"' => {
                        let name: String = rest.by_ref().take_while(|c| *c != '"').collect();
                        let (font, style) = name.split_once(',').unwrap_or((&name, ""));
                        if !matches!(font, "" | "-") {
                            look.font = Some(font.to_string());
                        }
                        let style = style.to_lowercase();
                        look.bold = ["bold", "fett"].iter().any(|s| style.contains(s));
                        let slanted = ["ital", "kursiv", "oblique"];
                        look.italic = slanted.iter().any(|s| style.contains(s));
                    }
                    d if d.is_ascii_digit() => {
                        let size = format!("{d}{}", digits(&mut rest, 2));
                        look.size = size.parse().ok().filter(|s| *s > 0.0);
                    }
                    // A picture (`&G`), an outline, a shadow: not drawn.
                    _ => {}
                }
            }
        }
    }
    done(&look, &mut text);
    out
}
