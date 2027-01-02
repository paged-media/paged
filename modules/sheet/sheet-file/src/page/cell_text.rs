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

//! The formatting of a placed cell's text (engine ADR 1098).
//!
//! A bold header, a red negative, a right-aligned number, an indent or a
//! repeat fill is the cell's DIRECT formatting: one property per facet on the
//! cell's own text. No style is minted for them. What the workbook names as a
//! document style (sheet ADR 518) is applied as that style, its further
//! facets direct on top.
//!
//! A refresh writes EVERY facet of the cells it touches, the value or its
//! clear, so a cell that lost its format comes back plain.

use std::collections::{HashMap, HashSet};

use dml_native::ops::{color_ref, len, set, text, TableRef};
use paged_mutate::operation::{StyleScope, TabStopSpec};
use paged_mutate::{PropertyPath, Value};
use paged_wire::Mutation;
use sheet_core::Align;
use sheet_lower::{LoweredCell, LoweredStyle};

use super::content::PageContent;
use super::palette::cell_text_ref;

/// Cells by their table position.
pub type Cells = HashSet<(usize, usize)>;

/// The gap (pt) between a repeat fill's tab stop and the cell's right edge,
/// so the tab never wraps the line.
const FILL_TAB_GAP_PT: f64 = 1.0;

/// A text's format: a document style, and the direct properties on top.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct TextFormat {
    doc_style: Option<String>,
    pub(crate) props: Vec<(PropertyPath, Value)>,
}

impl TextFormat {
    fn is_plain(&self) -> bool {
        self.doc_style.is_none() && self.props.is_empty()
    }
}

/// Which text a format covers: its facets with the value that clears each,
/// and the style an unformatted text goes back to.
struct Lane {
    scope: StyleScope,
    no_style: &'static str,
    clears: Vec<(PropertyPath, Value)>,
}

impl Lane {
    fn character() -> Self {
        use PropertyPath as P;
        Lane {
            scope: StyleScope::Character,
            no_style: "CharacterStyle/$ID/[No character style]",
            clears: vec![
                (P::CharacterFontStyle, text("")),
                (P::CharacterFontFamily, text("")),
                (P::CharacterFontSize, Value::Length(None)),
                (P::CharacterUnderline, Value::Bool(false)),
                (P::CharacterFillColor, Value::ColorRef(None)),
                (P::CharacterStrikethru, Value::Bool(false)),
                (P::CharacterPosition, text("")),
            ],
        }
    }

    fn paragraph() -> Self {
        use PropertyPath as P;
        Lane {
            scope: StyleScope::Paragraph,
            no_style: "ParagraphStyle/$ID/[No paragraph style]",
            clears: vec![
                (P::ParagraphJustification, text("")),
                (P::ParagraphLeftIndent, Value::Length(None)),
                (P::ParagraphRightIndent, Value::Length(None)),
                (P::ParagraphTabStops, Value::TabStops(Vec::new())),
            ],
        }
    }

    /// Give characters `[start, end)` of a cell the format `f`; `reset`
    /// writes every facet and always applies a style.
    fn write(
        &self,
        ops: &mut Vec<Mutation>,
        table: &TableRef,
        (row, col): (usize, usize),
        (start, end): (u32, u32),
        f: &TextFormat,
        reset: bool,
    ) {
        if f.doc_style.is_some() || reset {
            ops.push(Mutation::ApplyStyle {
                story_id: table.story.into(),
                start,
                end,
                style: f.doc_style.clone().unwrap_or_else(|| self.no_style.into()),
                scope: self.scope,
                cell: Some(table.addr(row, col)),
                paragraph: None,
            });
        }
        let at = table.text_range(row, col, start, end);
        if !reset {
            ops.extend(f.props.iter().map(|(p, v)| set(&at, *p, v.clone())));
            return;
        }
        for (path, clear) in &self.clears {
            let own = f.props.iter().find(|(p, _)| p == path).map(|(_, v)| v);
            ops.push(set(&at, *path, own.unwrap_or(clear).clone()));
        }
    }
}

/// The character facets a style states.
pub(crate) fn character_format(s: &LoweredStyle) -> TextFormat {
    use PropertyPath as P;
    // A document character style is applied as it is: the cell's own font is
    // what a reader without the document shows, not an override.
    if s.doc_char_style.is_some() {
        return TextFormat {
            doc_style: s.doc_char_style.clone(),
            props: Vec::new(),
        };
    }
    let mut props = Vec::new();
    let face = match (s.bold, s.italic) {
        (true, true) => Some("Bold Italic"),
        (true, false) => Some("Bold"),
        (false, true) => Some("Italic"),
        (false, false) => None,
    };
    if let Some(f) = face {
        props.push((P::CharacterFontStyle, text(f)));
    }
    if let Some(n) = &s.font_name {
        props.push((P::CharacterFontFamily, text(n)));
    }
    if let Some(pt) = s.font_size_pt {
        props.push((P::CharacterFontSize, len(pt)));
    }
    if s.underline {
        props.push((P::CharacterUnderline, Value::Bool(true)));
    }
    if let Some(id) = cell_text_ref(s) {
        props.push((P::CharacterFillColor, color_ref(id)));
    }
    if s.strike {
        props.push((P::CharacterStrikethru, Value::Bool(true)));
    }
    match s.vert_align.as_deref() {
        Some("superscript") => props.push((P::CharacterPosition, text("Superscript"))),
        Some("subscript") => props.push((P::CharacterPosition, text("Subscript"))),
        _ => {}
    }
    TextFormat {
        doc_style: None,
        props,
    }
}

/// One cell's text in the pieces that share a format: the whole of it, or a
/// piece per rich-text run.
struct CellText<'a> {
    at: (usize, usize),
    text: &'a str,
    pieces: Vec<(TextFormat, &'a str)>,
    /// The cell has runs of its own.
    rich: bool,
}

impl CellText<'_> {
    fn is_plain(&self) -> bool {
        self.pieces.iter().all(|(f, _)| f.is_plain())
    }

    fn same_format(&self, other: &Self) -> bool {
        self.rich == other.rich
            && self.pieces.len() == other.pieces.len()
            && self
                .pieces
                .iter()
                .zip(&other.pieces)
                .all(|(a, b)| a.0 == b.0)
    }
}

fn character_texts(content: &PageContent) -> Vec<CellText<'_>> {
    let formats: HashMap<u32, TextFormat> = content
        .overrides()
        .map(|s| (s.key, character_format(s)))
        .collect();
    let of = |key: u32| formats.get(&key).cloned().unwrap_or_default();
    content
        .texts()
        .map(|(row, col, cell)| CellText {
            at: (row, col),
            text: &cell.text,
            pieces: match &cell.runs {
                Some(runs) => runs
                    .iter()
                    .map(|r| (of(r.style_key), r.text.as_str()))
                    .collect(),
                None => vec![(of(cell.style_key), cell.text.as_str())],
            },
            rich: cell.runs.is_some(),
        })
        .collect()
}

/// Whether any cell's text carries a format of its own.
pub fn has_character_formats(content: &PageContent) -> bool {
    character_texts(content).iter().any(|t| !t.is_plain())
}

fn chars(s: &str) -> u32 {
    s.chars().count() as u32
}

/// The character formatting of the cells: of every formatted cell of a fresh
/// table, or, given `cells`, every facet of those (a refresh).
pub fn character_ops(
    content: &PageContent,
    table: &TableRef,
    cells: Option<&Cells>,
) -> Vec<Mutation> {
    let lane = Lane::character();
    let mut ops = Vec::new();
    for t in character_texts(content) {
        if cells.is_some_and(|c| !c.contains(&t.at)) {
            continue;
        }
        let mut start = 0;
        for (format, piece) in &t.pieces {
            let end = start + chars(piece);
            if end > start && (cells.is_some() || !format.is_plain()) {
                lane.write(&mut ops, table, t.at, (start, end), format, cells.is_some());
            }
            start = end;
        }
    }
    ops
}

/// The cells whose characters a refresh formats again: the format changed,
/// or a text was poured anew where the old or the new one is formatted (it
/// may inherit the old run's).
pub fn cells_to_restyle(prev: &PageContent, next: &PageContent) -> Cells {
    let before = character_texts(prev);
    let before: HashMap<_, _> = before.iter().map(|t| (t.at, t)).collect();
    character_texts(next)
        .iter()
        .filter(|now| match before.get(&now.at) {
            None => !now.is_plain(),
            Some(old) => {
                (!old.is_plain() || !now.is_plain())
                    && (old.text != now.text || !old.same_format(now))
            }
        })
        .map(|t| t.at)
        .collect()
}

/// The paragraph format a cell needs; plain is left or general, without an
/// indent, a fill or a document style. A repeat fill is a right tab stop at
/// the cell's inner width with the fill character as its leader (the text
/// carries a tab there).
fn paragraph_format(cell: &LoweredCell, width: f64, style: Option<&LoweredStyle>) -> TextFormat {
    use PropertyPath as P;
    let fill = cell.fill.as_deref().filter(|_| cell.text.contains('\t'));
    let align = if fill.is_some() {
        Align::Left
    } else {
        cell.align
    };
    let mut props = Vec::new();
    let named = style.and_then(|s| s.h_align.as_deref());
    let justification = match (named.filter(|_| fill.is_none()), align) {
        (Some("justify"), _) => Some("LeftJustified"),
        (Some("distributed"), _) if cell.text.contains(' ') => Some("FullyJustified"),
        // One word is in the middle.
        (Some("distributed"), _) | (_, Align::Center) => Some("CenterAlign"),
        (_, Align::Right) => Some("RightAlign"),
        _ => None,
    };
    props.extend(justification.map(|j| (P::ParagraphJustification, text(j))));
    let indent = style.and_then(|s| s.indent_pt).unwrap_or(0.0);
    if indent > 0.0 {
        // Excel indents from the edge the text is aligned to.
        let path = if align == Align::Right {
            P::ParagraphRightIndent
        } else {
            P::ParagraphLeftIndent
        };
        props.push((path, len(indent)));
    }
    if let Some(leader) = fill {
        let at = ((width - FILL_TAB_GAP_PT).max(0.0) * 100.0).round() / 100.0;
        props.push((
            P::ParagraphTabStops,
            Value::TabStops(vec![TabStopSpec {
                position: at as f32,
                alignment: Some("RightAlign".into()),
                alignment_character: None,
                leader: (leader != " ").then(|| leader.into()),
            }]),
        ));
    }
    TextFormat {
        doc_style: style.and_then(|s| s.doc_para_style.clone()),
        props,
    }
}

fn paragraph_texts(content: &PageContent) -> Vec<((usize, usize), &str, TextFormat)> {
    let col_w = content.col_widths();
    // A merged area's text has the area's width.
    let merged: HashMap<(u32, u32), f64> = content
        .cells
        .merges
        .iter()
        .map(|m| {
            let cols = m.col..m.col.saturating_add(m.col_span);
            let w = cols.filter_map(|c| col_w.get(&c)).sum();
            ((m.row, m.col), w)
        })
        .collect();
    let styles = content.styles();
    content
        .texts()
        .map(|(r, c, cell)| {
            let row = content.cells.rows[r].index;
            let width = merged
                .get(&(row, cell.col))
                .or_else(|| col_w.get(&cell.col))
                .copied()
                .unwrap_or(0.0);
            let style = styles.get(&cell.style_key).copied();
            (
                (r, c),
                cell.text.as_str(),
                paragraph_format(cell, width, style),
            )
        })
        .collect()
}

/// The paragraph formatting of the cells, as [`character_ops`].
pub fn paragraph_ops(
    content: &PageContent,
    table: &TableRef,
    cells: Option<&Cells>,
) -> Vec<Mutation> {
    let lane = Lane::paragraph();
    let mut ops = Vec::new();
    let texts = paragraph_texts(content);
    // A cell that lost its text takes the next one with no format of its own.
    let mut emptied: Vec<_> = cells.into_iter().flatten().copied().collect();
    emptied.retain(|at| !texts.iter().any(|(held, ..)| held == at));
    emptied.sort_unstable();
    for at in emptied {
        lane.write(&mut ops, table, at, (0, 0), &TextFormat::default(), true);
    }
    for (at, t, format) in texts {
        let write = match cells {
            Some(c) => c.contains(&at),
            None => !format.is_plain(),
        };
        if write {
            lane.write(&mut ops, table, at, (0, chars(t)), &format, cells.is_some());
        }
    }
    ops
}

/// The cells whose paragraphs a refresh formats again.
pub fn cells_to_realign(prev: &PageContent, next: &PageContent) -> Cells {
    let before: HashMap<_, _> = paragraph_texts(prev)
        .into_iter()
        .map(|(at, t, f)| (at, (t, f)))
        .collect();
    let now = paragraph_texts(next);
    let has_cell = |(r, c): (usize, usize)| {
        let row = next.cells.rows.get(r);
        row.is_some_and(|row| c < row.cells.len())
    };
    let emptied: Vec<_> = before
        .iter()
        .filter(|(at, (_, old))| !old.is_plain() && has_cell(**at))
        .filter(|(at, _)| !now.iter().any(|(held, ..)| held == *at))
        .map(|(at, _)| *at)
        .collect();
    now.into_iter()
        .filter(|(at, t, f)| match before.get(at) {
            None => !f.is_plain(),
            Some((was, old)) => old != f || (was != t && !f.is_plain()),
        })
        .map(|(at, _, _)| at)
        .chain(emptied)
        .collect()
}
