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

//! The formatting the document's paragraphs have of their own, as the
//! save-back compares it with the Word paragraphs they were (doc ADR 633,
//! `docx_export::para_format`).

use std::collections::{BTreeMap, BTreeSet};

use docx_core::{Justification as WordJustification, ListKind};
use docx_export::numbering::{word_format, Level};
use docx_export::para_format::{Borders, Leading, Line, List, ParaFormat, Start};
use docx_export::TableParagraphs;
use docx_lower::ir::LoweredDoc;
use docx_skeleton::Built;
use paged_model::{Justification, NumberingLevelDef, Paragraph, ParagraphRule, Table};
use paged_scene::Document;

use crate::read::{paragraph_count, Colors};

/// The bullet of a list that names none.
const BULLET: char = '\u{2022}';

/// The formatting `p` has of its own.
pub fn of(doc: &Document, p: &Paragraph, shown: &Colors) -> ParaFormat {
    ParaFormat {
        justification: p.justification.map(justification),
        left_indent: p.left_indent,
        right_indent: p.right_indent,
        first_line_indent: p.first_line_indent,
        space_before: p.space_before,
        space_after: p.space_after,
        leading: leading(doc, p),
        list: list(doc, p),
        shading: p.shading.on.map(|on| {
            let fill = color(p.shading.color.as_deref(), p.shading.tint, shown);
            on.then_some(fill).flatten()
        }),
        borders: borders(p, shown),
        links: p
            .runs
            .iter()
            .filter_map(|r| r.hyperlink_source.clone())
            .collect(),
        objects: p
            .anchored_frames
            .iter()
            .map(|f| f.self_id.clone().unwrap_or_default())
            .collect(),
        other: other(p),
    }
}

/// The settings of `p` and of its text that the save does not write.
fn other(p: &Paragraph) -> BTreeMap<&'static str, BTreeSet<String>> {
    let mut out: BTreeMap<_, BTreeSet<String>> = BTreeMap::new();
    let mut met = |name: &'static str, set: bool, value: &dyn std::fmt::Debug| {
        if set {
            out.entry(name).or_default().insert(format!("{value:?}"));
        }
    };
    met("tab stops", !p.tab_list.is_empty(), &p.tab_list);
    let drop_cap = (p.drop_cap_lines, p.drop_cap_characters);
    met("drop cap", drop_cap.0 > 1 && drop_cap.1 > 0, &drop_cap);
    met("hyphenation", p.hyphenation.is_some(), &p.hyphenation);
    // Not where the paragraph starts: that is how its page break is read.
    let keep = (
        p.keep_with_next,
        p.keep_lines_together,
        p.keep_all_lines_together,
    );
    let keeps = keep.0.is_some() || keep.1.is_some() || keep.2.is_some();
    met("lines kept together", keeps, &keep);
    for r in p.runs.iter().filter(|r| !r.text.is_empty()) {
        let d = &r.decorations;
        met("highlight", d.highlight_color.is_some(), &d.highlight_color);
        met("hidden text", d.hidden.is_some(), &d.hidden);
        let line = (&d.underline_kind, &d.underline_color);
        met(
            "underline style",
            line.0.is_some() || line.1.is_some(),
            &line,
        );
        let double = &d.double_strikethrough;
        met("double strikethrough", double.is_some(), double);
        let scale = (r.horizontal_scale, r.vertical_scale, r.skew);
        let scaled = scale.0.is_some() || scale.1.is_some() || scale.2.is_some();
        met("character scale", scaled, &scale);
        met("no break", r.no_break.is_some(), &r.no_break);
        let outline = (&r.stroke_color, r.stroke_weight);
        met("text outline", outline.0.is_some(), &outline);
        met(
            "language",
            r.applied_language.is_some(),
            &r.applied_language,
        );
    }
    out
}

/// The binding side is the left one on a right-hand page, where a document
/// of single pages has them all.
fn justification(j: Justification) -> WordJustification {
    match j {
        Justification::LeftAlign | Justification::ToBindingSide => WordJustification::Left,
        Justification::CenterAlign => WordJustification::Center,
        Justification::RightAlign | Justification::AwayFromBindingSide => WordJustification::Right,
        Justification::LeftJustified
        | Justification::CenterJustified
        | Justification::RightJustified => WordJustification::Both,
        Justification::FullyJustified => WordJustification::Distribute,
    }
}

fn leading(doc: &Document, p: &Paragraph) -> Leading {
    let with_text = || p.runs.iter().filter(|r| !r.text.is_empty());
    let mut met: Vec<i64> = with_text()
        .filter_map(|r| r.leading)
        .map(|pt| (f64::from(pt) * 100.0).round() as i64)
        .collect();
    let all = met.len() == with_text().count();
    met.sort_unstable();
    met.dedup();
    let line = match met.as_slice() {
        [one] if all => {
            let size = with_text().filter_map(|r| doc.resolved_run_attrs(p, r).point_size);
            Some(line(*one as f32 / 100.0, size.fold(0.0, f32::max)))
        }
        _ => None,
    };
    Leading {
        met,
        line,
        text: with_text().next().is_some(),
    }
}

/// `leading` of text of `size`: one of Word's line spacings, whose single
/// one the canvas sets as 1.2 times the size, else the points.
fn line(leading: f32, size: f32) -> Line {
    let named = [1.0, 1.15, 1.5, 2.0, 2.5, 3.0];
    let near = |n: &f32| size > 0.0 && (size * 1.2 * n - leading).abs() < 0.26;
    match named.into_iter().find(near) {
        Some(times) => Line::Times(times),
        None => Line::Points(leading),
    }
}

fn list(doc: &Document, p: &Paragraph) -> Option<List> {
    let id = p.applied_numbering_list.as_deref();
    let id = id.filter(|id| !id.is_empty() && !id.ends_with("$ID/[Default]"));
    let def = id.and_then(|id| doc.styles.numbering_lists.get(id));
    let levels = def.map(|d| d.levels.as_slice()).unwrap_or_default();
    let level = p.list_level.level.map_or(0, |l| l.clamp(1, 9) as u8 - 1);
    let here = levels.iter().find(|l| l.level == u32::from(level) + 1);
    let said = p.bullets_list_type.as_deref();
    let kind = match said.or(here.and_then(|l| l.list_type.as_deref()))? {
        "BulletList" => ListKind::Bullet,
        "NumberedList" => ListKind::Numbered,
        _ => return Some(List::default()),
    };
    let marker = match kind {
        ListKind::Bullet => p
            .bullet_character
            .and_then(char::from_u32)
            .map(String::from),
        ListKind::Numbered => p.numbering_format.as_deref().map(|f| word_format(f).into()),
    };
    Some(List {
        kind: Some(kind),
        level,
        of: id.filter(|_| !levels.is_empty()).map(|id| {
            let of_level = |n: u8| {
                let def = levels.iter().find(|l| l.level == u32::from(n) + 1);
                def.map_or_else(|| Level::word(kind, n), |l| level_of(l, kind, n))
            };
            (id.to_string(), (0..9).map(of_level).collect())
        }),
        marker,
        start: match p.numbering_continue {
            Some(true) => Start::On,
            Some(false) => Start::Again(p.numbering_start_at.unwrap_or(1)),
            None => match p.numbering_start_at {
                Some(n) if n != 1 => Start::Again(n),
                _ => Start::Next,
            },
        },
    })
}

/// A level of a document's list, as Word defines it.
fn level_of(l: &NumberingLevelDef, kind: ListKind, ilvl: u8) -> Level {
    let word = Level::word(kind, ilvl);
    let twips = |pt: f32| (pt * 20.0).round() as i32;
    let bullet = l.list_type.as_deref() == Some("BulletList")
        || (l.list_type.is_none() && kind == ListKind::Bullet);
    let (format, text) = if bullet {
        let glyph = l.bullet_character.and_then(char::from_u32);
        ("bullet".to_string(), glyph.unwrap_or(BULLET).to_string())
    } else {
        let format = l.format.as_deref().map_or("decimal", word_format);
        let own = format!("%{}", ilvl + 1);
        let text = l
            .expression
            .as_deref()
            .map_or_else(|| format!("{own}."), |e| level_text(e, &own));
        (format.to_string(), text)
    };
    Level {
        format,
        text,
        font: l.bullet_font.clone(),
        half_points: None,
        start: l.start_at.unwrap_or(1),
        left: l.left_indent.map_or(word.left, twips),
        first: l.first_line_indent.map_or(word.first, twips),
    }
}

/// A numbering expression in Word's spelling: `^1.^2.^t` is `%1.%2.`. What
/// stands after the number is the level's suffix.
fn level_text(expression: &str, own: &str) -> String {
    let mut out = String::new();
    let mut chars = expression.chars();
    while let Some(c) = chars.next() {
        match c {
            '^' => match chars.next() {
                Some('#') => out.push_str(own),
                Some(n @ '1'..='9') => out.extend(['%', n]),
                Some('^') => out.push('^'),
                _ => {}
            },
            _ => out.push(c),
        }
    }
    out.trim_end().to_string()
}

fn borders(p: &Paragraph, shown: &Colors) -> Option<Borders> {
    let (b, above, below) = (&p.border, &p.rule_above, &p.rule_below);
    if b.on.is_none() && above.on.is_none() && below.on.is_none() {
        return None;
    }
    let line = |weight: Option<f32>, c: &Option<String>, tint| {
        let c = color(c.as_deref(), tint, shown).unwrap_or_else(|| "auto".into());
        (weight.unwrap_or(1.0), c)
    };
    let rule = |r: &ParagraphRule| {
        let on = r.on == Some(true);
        on.then(|| line(r.weight, &r.color, r.tint))
    };
    Some(Borders {
        all: (b.on == Some(true)).then(|| line(b.weight, &b.color, b.tint)),
        above: rule(above),
        below: rule(below),
    })
}

/// What a swatch shows as with a tint (percent); none for no colour.
fn color(id: Option<&str>, tint: Option<f32>, shown: &Colors) -> Option<String> {
    let rgb = shown.get(id?)?;
    let Some(tint) = tint.filter(|t| (0.0..100.0).contains(t)) else {
        return Some(rgb.to_ascii_uppercase());
    };
    let rgb = u32::from_str_radix(rgb, 16).ok()?;
    let mix = |shift: u32| {
        let c = ((rgb >> shift) & 0xFF) as f32;
        (255.0 - (255.0 - c) * tint / 100.0).round() as u32
    };
    Some(format!("{:02X}{:02X}{:02X}", mix(16), mix(8), mix(0)))
}

/// The document as it was opened: the native paragraph each block of the
/// Word body became (its first part).
fn blocks<'a>(opened: &'a Built, ir: &LoweredDoc) -> BTreeMap<usize, &'a Paragraph> {
    let mut out = BTreeMap::new();
    let starts = ir.story_starts();
    let end = ir.story.blocks.len();
    for (k, id) in opened.stories.iter().enumerate() {
        let story = opened.document.stories.iter().find(|s| s.self_id == *id);
        let mut left = story
            .map(|s| s.story.paragraphs.as_slice())
            .unwrap_or_default();
        let to = starts.get(k + 1).copied().unwrap_or(end);
        for b in starts.get(k).copied().unwrap_or(end)..to {
            let Some(first) = left.first() else { break };
            out.insert(b, first);
            let n = paragraph_count(&ir.story.blocks[b..=b], TableParagraphs::Own);
            left = left.get(n..).unwrap_or_default();
        }
    }
    out
}

/// The formatting each block was opened with, and the tables that hold
/// formatting set since: those are not written.
pub fn opened(
    opened: &Built,
    ir: &LoweredDoc,
    tables: &BTreeMap<usize, (&Document, &Table)>,
    shown: &Colors,
) -> (BTreeMap<usize, ParaFormat>, Vec<String>) {
    let (mut formats, mut skips) = (BTreeMap::new(), Vec::new());
    for (b, p) in blocks(opened, ir) {
        if let (Some(was), Some((doc, now))) = (&p.table, tables.get(&b)) {
            let cells = changed_cells(&opened.document, was, doc, now, shown);
            if cells > 0 {
                skips.push(format!(
                    "block {b}: the paragraph formatting set in {cells} of the table's cells is \
                     not written"
                ));
            }
        }
        formats.insert(b, of(&opened.document, p, shown));
    }
    (formats, skips)
}

/// How many cells of `now` have a paragraph formatted otherwise than in
/// `was`. A cell with other paragraphs than it had is not compared.
fn changed_cells(
    opened: &Document,
    was: &Table,
    doc: &Document,
    now: &Table,
    shown: &Colors,
) -> usize {
    let looks = |doc: &Document, paragraphs: &[Paragraph]| -> Vec<ParaFormat> {
        let plain = |p| ParaFormat {
            leading: Leading::default(),
            ..of(doc, p, shown)
        };
        paragraphs.iter().map(plain).collect()
    };
    let changed = now.cells.iter().filter(|cell| {
        let was = was.cells.iter().find(|c| c.coords() == cell.coords());
        was.is_some_and(|was| {
            was.paragraphs.len() == cell.paragraphs.len()
                && looks(opened, &was.paragraphs) != looks(doc, &cell.paragraphs)
        })
    });
    changed.count()
}
