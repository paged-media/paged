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

//! What each property of the lowering sets on the model, one table for text
//! and styles: a paragraph and a paragraph style have the same fields, and so
//! have a run and the two styles that format it. (With a table each, the text
//! lacked the columns of a section and direct tab stops.)

use docx_lower::ir::{PropValue, StyleProp};
use paged_model::script::{CharacterDirection, FontHint};
use paged_model::{
    CharacterRun, CharacterStyleDef, Composer, Justification, Paragraph, ParagraphDirection,
    ParagraphStyleDef, SpanColumnType, SpanSplitColumnCount, StartParagraph, TabStop,
};

pub(crate) fn len(v: &PropValue) -> Option<f32> {
    match v {
        PropValue::Length(f) => Some(*f),
        _ => None,
    }
}

pub(crate) fn flag(v: &PropValue) -> Option<bool> {
    match v {
        PropValue::Bool(b) => Some(*b),
        _ => None,
    }
}

pub(crate) fn text(v: &PropValue) -> Option<&str> {
    match v {
        PropValue::Text(t) => Some(t),
        _ => None,
    }
}

/// A text slot: `""` clears it.
pub(crate) fn slot(v: &PropValue) -> Option<Option<String>> {
    text(v).map(|t| (!t.is_empty()).then(|| t.to_owned()))
}

pub(crate) fn count(f: f32) -> u32 {
    f.max(0.0).round() as u32
}

/// The character properties of a run and of both kinds of style, under the
/// names the three definitions share. `true`: handled.
///
/// `characterLanguage` is left out, and noted (doc ADR 614): the engine never
/// took it from this module, and setting it would hyphenate text that Word's
/// file and every earlier version of this reader left whole.
macro_rules! character_prop {
    ($d:expr, $p:expr) => {{
        let v = &$p.value;
        match $p.path.as_str() {
            "characterFontFamily" => slot(v).map(|x| $d.font = x).is_some(),
            "characterFontStyle" => slot(v).map(|x| $d.font_style = x).is_some(),
            "characterFontSize" => len(v).map(|x| $d.point_size = Some(x)).is_some(),
            "characterLeading" => len(v).map(|x| $d.leading = Some(x)).is_some(),
            "characterTracking" => len(v).map(|x| $d.tracking = Some(x)).is_some(),
            "characterFillColor" => match v {
                PropValue::ColorRef(c) => {
                    $d.fill_color = Some(c.clone());
                    true
                }
                _ => false,
            },
            "characterCase" => slot(v).map(|x| $d.capitalization = x).is_some(),
            "characterPosition" => slot(v).map(|x| $d.position = x).is_some(),
            "characterBaselineShift" => len(v).map(|x| $d.baseline_shift = Some(x)).is_some(),
            "characterUnderline" => flag(v).map(|x| $d.underline = Some(x)).is_some(),
            "characterStrikethru" => flag(v).map(|x| $d.strikethru = Some(x)).is_some(),
            "characterLigatures" => flag(v).map(|x| $d.ligatures_on = Some(x)).is_some(),
            "characterKerningMethod" => slot(v).map(|x| $d.kerning_method = x).is_some(),
            "characterEastAsianFont" => slot(v).map(|x| $d.script.east_asian_font = x).is_some(),
            "characterComplexFont" => slot(v).map(|x| $d.script.complex_font = x).is_some(),
            "characterComplexFontSize" => len(v)
                .filter(|f| f.is_finite() && *f > 0.0)
                .map(|x| $d.script.complex_point_size = Some(x))
                .is_some(),
            "characterComplexBold" => flag(v).map(|x| $d.script.complex_bold = Some(x)).is_some(),
            "characterComplexItalic" => flag(v)
                .map(|x| $d.script.complex_italic = Some(x))
                .is_some(),
            "characterComplexScript" => flag(v).map(|x| $d.script.complex = Some(x)).is_some(),
            "characterDirection" => text(v)
                .and_then(CharacterDirection::from_name)
                .map(|x| $d.script.direction = Some(x))
                .is_some(),
            "characterFontHint" => text(v)
                .and_then(FontHint::from_name)
                .map(|x| $d.script.hint = Some(x))
                .is_some(),
            _ => false,
        }
    }};
}

/// The paragraph properties of a paragraph and of a paragraph style.
macro_rules! paragraph_prop {
    ($d:expr, $p:expr) => {{
        let v = &$p.value;
        match $p.path.as_str() {
            "paragraphSpaceBefore" => len(v).map(|x| $d.space_before = Some(x)).is_some(),
            "paragraphSpaceAfter" => len(v).map(|x| $d.space_after = Some(x)).is_some(),
            "paragraphLeftIndent" => len(v).map(|x| $d.left_indent = Some(x)).is_some(),
            "paragraphRightIndent" => len(v).map(|x| $d.right_indent = Some(x)).is_some(),
            "paragraphFirstLineIndent" => len(v).map(|x| $d.first_line_indent = Some(x)).is_some(),
            "paragraphJustification" => text(v)
                .and_then(Justification::from_idml)
                .map(|x| $d.justification = Some(x))
                .is_some(),
            "paragraphKeepWithNext" => len(v).map(|x| $d.keep_with_next = Some(count(x))).is_some(),
            "paragraphKeepFirstLines" => len(v)
                .map(|x| $d.keep_first_lines = Some(count(x)))
                .is_some(),
            "paragraphKeepLastLines" => len(v)
                .map(|x| $d.keep_last_lines = Some(count(x)))
                .is_some(),
            "paragraphKeepLinesTogether" => {
                flag(v).map(|x| $d.keep_lines_together = Some(x)).is_some()
            }
            "paragraphKeepAllLinesTogether" => flag(v)
                .map(|x| $d.keep_all_lines_together = Some(x))
                .is_some(),
            "paragraphHyphenation" => flag(v).map(|x| $d.hyphenation = Some(x)).is_some(),
            "paragraphAutoLeading" => len(v)
                .map(|x| $d.line_setting.auto_leading = Some(x))
                .is_some(),
            "paragraphStartParagraph" => text(v)
                .and_then(StartParagraph::from_idml)
                .map(|x| $d.start_paragraph = Some(x))
                .is_some(),
            "paragraphComposer" => text(v)
                .map(|x| $d.composer = (!x.is_empty()).then(|| Composer::from_idml(x)))
                .is_some(),
            "paragraphListType" => slot(v).map(|x| $d.bullets_list_type = x).is_some(),
            "paragraphNumberingFormat" => slot(v).map(|x| $d.numbering_format = x).is_some(),
            "paragraphBulletCharacter" => text(v)
                .map(|x| $d.bullet_character = x.chars().next().map(|c| c as u32))
                .is_some(),
            "paragraphDirection" => text(v)
                .and_then(ParagraphDirection::from_name)
                .map(|x| $d.direction = Some(x))
                .is_some(),
            "paragraphSpanColumnType" => text(v)
                .and_then(SpanColumnType::from_idml)
                .map(|x| $d.span_columns.column_type = Some(x))
                .is_some(),
            "paragraphSpanSplitColumnCount" => match v {
                PropValue::Text(t) => SpanSplitColumnCount::from_idml(t)
                    .map(|x| $d.span_columns.count = Some(x))
                    .is_some(),
                PropValue::Length(n) if n.is_finite() && *n >= 1.0 && n.fract() == 0.0 => {
                    $d.span_columns.count = Some(SpanSplitColumnCount::Count(*n as u32));
                    true
                }
                _ => false,
            },
            "paragraphSplitColumnInsideGutter" => len(v)
                .map(|x| $d.span_columns.inside_gutter = Some(x))
                .is_some(),
            "paragraphSplitColumnOutsideGutter" => len(v)
                .map(|x| $d.span_columns.outside_gutter = Some(x))
                .is_some(),
            "paragraphTabStops" => match v {
                PropValue::TabStops(stops) => {
                    $d.tab_list = stops
                        .iter()
                        .map(|s| TabStop {
                            position: s.position,
                            alignment: s.alignment.clone(),
                            alignment_character: s.alignment_character.clone(),
                            leader: s.leader.clone(),
                        })
                        .collect();
                    true
                }
                _ => false,
            },
            _ => false,
        }
    }};
}

/// Set one property on a character style; false when it has no field.
pub(crate) fn on_character_style(d: &mut CharacterStyleDef, p: &StyleProp) -> bool {
    character_prop!(d, p)
}

/// Set one property on a paragraph style, which formats characters too.
pub(crate) fn on_paragraph_style(d: &mut ParagraphStyleDef, p: &StyleProp) -> bool {
    if p.path == "paragraphStylePdfExportTag" {
        return slot(&p.value).map(|x| d.pdf_export_tag = x).is_some();
    }
    character_prop!(d, p) || paragraph_prop!(d, p)
}

/// Set one property on a run.
pub(crate) fn on_run(r: &mut CharacterRun, p: &StyleProp) -> bool {
    character_prop!(r, p)
}

/// Set one property on a paragraph.
pub(crate) fn on_paragraph(d: &mut Paragraph, p: &StyleProp) -> bool {
    paragraph_prop!(d, p)
}
