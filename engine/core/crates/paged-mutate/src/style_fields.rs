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

//! A paragraph or character style's own fields, one value per path its
//! setters take, in their shapes: `""`, `Length(None)` or no colour where
//! the definition does not say. The read beside `set_paragraph_style_field`
//! and `set_character_style_field`: the property read of a style, and what
//! a file writer compares with the style it imported.

use crate::{PropertyPath, Value};

/// The run-level fields both paragraph and character styles carry, in the
/// style setters' shapes (`""` / `Length(None)` / the IDML default for a
/// bool the setter cannot clear).
macro_rules! style_run_entries {
    ($d:expr) => {{
        use PropertyPath as P;
        use Value as V;
        let d = $d;
        let text = |o: &Option<String>| V::Text(o.clone().unwrap_or_default());
        vec![
            (P::CharacterFontFamily, text(&d.font)),
            (P::CharacterFontStyle, text(&d.font_style)),
            (P::CharacterFontSize, V::Length(d.point_size)),
            (P::CharacterLeading, V::Length(d.leading)),
            (P::CharacterTracking, V::Length(d.tracking)),
            (P::CharacterFillColor, V::ColorRef(d.fill_color.clone())),
            (P::CharacterStrokeColor, V::ColorRef(d.stroke_color.clone())),
            (P::CharacterStrokeWeight, V::Length(d.stroke_weight)),
            (P::CharacterCase, text(&d.capitalization)),
            (P::CharacterPosition, text(&d.position)),
            (P::CharacterBaselineShift, V::Length(d.baseline_shift)),
            (P::CharacterUnderline, V::Bool(d.underline.unwrap_or(false))),
            (
                P::CharacterStrikethru,
                V::Bool(d.strikethru.unwrap_or(false)),
            ),
            (
                P::CharacterLigatures,
                V::Bool(d.ligatures_on.unwrap_or(true)),
            ),
            (P::CharacterKerningMethod, text(&d.kerning_method)),
        ]
    }};
}

/// Engine ADR 1018 — the five character additions of one level as the
/// setters read them back: a flag unset is `""`, a colour unset `None`,
/// the underline kind its name (`""` unset).
pub fn decorations(d: &paged_model::CharacterDecorations) -> [(PropertyPath, Value); 5] {
    use PropertyPath as P;
    use Value as V;
    let flag = |o: Option<bool>| o.map(V::Bool).unwrap_or(V::Text(String::new()));
    [
        (
            P::CharacterHighlightColor,
            V::ColorRef(d.highlight_color.clone()),
        ),
        (P::CharacterHidden, flag(d.hidden)),
        (
            P::CharacterUnderlineType,
            V::Text(
                d.underline_kind
                    .map(|k| k.as_name().to_string())
                    .unwrap_or_default(),
            ),
        ),
        (
            P::CharacterUnderlineColor,
            V::ColorRef(d.underline_color.clone()),
        ),
        (
            P::CharacterDoubleStrikethrough,
            flag(d.double_strikethrough),
        ),
    ]
}

/// Engine ADR 1051 — a level's script slots and direction as the setters
/// read them back (`""` / `None` unset).
pub fn scripts(s: &paged_model::ScriptProperties) -> [(PropertyPath, Value); 8] {
    use PropertyPath as P;
    use Value as V;
    let flag = |o: Option<bool>| o.map(V::Bool).unwrap_or(V::Text(String::new()));
    let text = |o: &Option<String>| V::Text(o.clone().unwrap_or_default());
    [
        (
            P::CharacterDirection,
            V::Text(s.direction.map(|d| d.as_name()).unwrap_or("").to_string()),
        ),
        (P::CharacterEastAsianFont, text(&s.east_asian_font)),
        (P::CharacterComplexFont, text(&s.complex_font)),
        (P::CharacterComplexFontSize, V::Length(s.complex_point_size)),
        (P::CharacterComplexBold, flag(s.complex_bold)),
        (P::CharacterComplexItalic, flag(s.complex_italic)),
        (P::CharacterComplexScript, flag(s.complex)),
        (
            P::CharacterFontHint,
            V::Text(s.hint.map(|h| h.as_name()).unwrap_or("").to_string()),
        ),
    ]
}

/// Engine ADR 1051 — a paragraph's base direction, read back.
pub fn direction(d: Option<paged_model::ParagraphDirection>) -> [(PropertyPath, Value); 1] {
    [(
        PropertyPath::ParagraphDirection,
        Value::Text(d.map(|d| d.as_name()).unwrap_or("").to_string()),
    )]
}

/// Engine ADR 1018 — a level's shading and border paths, read back.
pub fn shading_and_border(
    s: &paged_model::ParagraphShading,
    b: &paged_model::ParagraphBorder,
) -> [(PropertyPath, Value); 6] {
    use PropertyPath as P;
    use Value as V;
    let flag = |o: Option<bool>| o.map(V::Bool).unwrap_or(V::Text(String::new()));
    [
        (P::ParagraphShadingOn, flag(s.on)),
        (P::ParagraphShadingColor, V::ColorRef(s.color.clone())),
        (P::ParagraphShadingTint, V::Length(s.tint)),
        (P::ParagraphBorderOn, flag(b.on)),
        (P::ParagraphBorderColor, V::ColorRef(b.color.clone())),
        (P::ParagraphBorderWeight, V::Length(b.weight)),
    ]
}

pub fn character(d: &paged_model::CharacterStyleDef) -> Vec<(PropertyPath, Value)> {
    let mut pairs = style_run_entries!(d);
    pairs.push((
        PropertyPath::CharacterNoBreak,
        Value::Bool(d.no_break.unwrap_or(false)),
    ));
    pairs.extend(decorations(&d.decorations));
    pairs.extend(scripts(&d.script));
    pairs
}

/// Every path `set_paragraph_style_field` accepts, read off the definition.
/// `style_properties_cover_every_settable_style_path` (tests/it/style_properties.rs)
/// fails when the setter learns a path this list does not read.
pub fn paragraph(d: &paged_model::ParagraphStyleDef) -> Vec<(PropertyPath, Value)> {
    use PropertyPath as P;
    use Value as V;
    let text = |o: &Option<String>| V::Text(o.clone().unwrap_or_default());
    let count = |o: Option<u32>| V::Length(o.map(|n| n as f32));
    let span = &d.span_columns;
    let mut pairs = style_run_entries!(d);
    pairs.extend(decorations(&d.decorations));
    pairs.extend(shading_and_border(&d.shading, &d.border));
    pairs.extend(scripts(&d.script));
    pairs.extend(direction(d.direction));
    pairs.extend([
        (
            P::ParagraphJustification,
            V::Text(
                d.justification
                    .map(|j| j.as_idml().to_string())
                    .unwrap_or_default(),
            ),
        ),
        (P::ParagraphSpaceBefore, V::Length(d.space_before)),
        (P::ParagraphSpaceAfter, V::Length(d.space_after)),
        (P::ParagraphFirstLineIndent, V::Length(d.first_line_indent)),
        (P::ParagraphLeftIndent, V::Length(d.left_indent)),
        (P::ParagraphRightIndent, V::Length(d.right_indent)),
        (P::ParagraphStyleNextStyle, text(&d.next_style)),
        (P::ParagraphStylePdfExportTag, text(&d.pdf_export_tag)),
        (
            P::ParagraphHyphenation,
            V::Bool(d.hyphenation.unwrap_or(true)),
        ),
        (P::ParagraphHyphenationZone, V::Length(d.hyphenation_zone)),
        (
            P::ParagraphComposer,
            V::Text(
                d.composer
                    .as_ref()
                    .map(|c| c.as_idml().to_string())
                    .unwrap_or_default(),
            ),
        ),
        (
            P::ParagraphKeepLinesTogether,
            V::Bool(d.keep_lines_together.unwrap_or(false)),
        ),
        (
            P::ParagraphKeepAllLinesTogether,
            V::Bool(d.keep_all_lines_together.unwrap_or(false)),
        ),
        (P::ParagraphKeepFirstLines, count(d.keep_first_lines)),
        (P::ParagraphKeepLastLines, count(d.keep_last_lines)),
        (P::ParagraphKeepWithNext, count(d.keep_with_next)),
        (
            P::ParagraphStartParagraph,
            V::Text(
                d.start_paragraph
                    .map(|sp| sp.as_idml().to_string())
                    .unwrap_or_default(),
            ),
        ),
        (
            P::ParagraphSpanColumnType,
            V::Text(
                span.column_type
                    .map(|t| t.as_idml().to_string())
                    .unwrap_or_default(),
            ),
        ),
        (
            P::ParagraphSpanSplitColumnCount,
            V::Text(span.count.map(|c| c.as_idml()).unwrap_or_default()),
        ),
        (
            P::ParagraphSpanColumnMinSpaceBefore,
            V::Length(span.min_space_before),
        ),
        (
            P::ParagraphSpanColumnMinSpaceAfter,
            V::Length(span.min_space_after),
        ),
        (
            P::ParagraphSplitColumnInsideGutter,
            V::Length(span.inside_gutter),
        ),
        (
            P::ParagraphSplitColumnOutsideGutter,
            V::Length(span.outside_gutter),
        ),
        (P::ParagraphListType, text(&d.bullets_list_type)),
        (
            P::ParagraphBulletCharacter,
            V::Text(
                d.bullet_character
                    .and_then(char::from_u32)
                    .map(|c| c.to_string())
                    .unwrap_or_default(),
            ),
        ),
        (P::ParagraphNumberingFormat, text(&d.numbering_format)),
        (
            P::ParagraphAppliedNumberingList,
            text(&d.applied_numbering_list),
        ),
        (P::ParagraphBulletsTextAfter, text(&d.bullets_text_after)),
        (
            P::ParagraphNumberingExpression,
            text(&d.numbering_expression),
        ),
        (
            P::ParagraphNumberingStartAt,
            V::Length(d.numbering_start_at.map(|n| n as f32)),
        ),
        (
            P::ParagraphNumberingContinue,
            d.numbering_continue
                .map(V::Bool)
                .unwrap_or(V::Text(String::new())),
        ),
        (
            P::ParagraphBulletsCharacterStyle,
            text(&d.bullets_character_style),
        ),
        (
            P::ParagraphNumberingCharacterStyle,
            text(&d.bullets_and_numbering_digits_character_style),
        ),
        (
            P::ParagraphTabStops,
            V::TabStops(
                d.tab_list
                    .iter()
                    .map(crate::operation::TabStopSpec::from_parse)
                    .collect(),
            ),
        ),
    ]);
    pairs.extend(line_settings(&d.line_setting));
    pairs.extend(list_level(&d.list_level));
    pairs
}

/// The list-level paths (ADR 158), read off a paragraph's or a paragraph
/// style's own [`paged_model::ListLevel`]: the level as `Length(None)` and
/// the restart flag as `Text("")` when the level does not say.
fn list_level(ll: &paged_model::ListLevel) -> [(PropertyPath, Value); 2] {
    use PropertyPath as P;
    use Value as V;
    [
        (
            P::ParagraphNumberingLevel,
            V::Length(ll.level.map(|n| n as f32)),
        ),
        (
            P::ParagraphNumberingApplyRestartPolicy,
            ll.apply_restart
                .map(V::Bool)
                .unwrap_or(V::Text(String::new())),
        ),
    ]
}

/// The line-setting paths (ADR 153), read off a paragraph's or a
/// paragraph style's own [`paged_model::LineSetting`]: lengths as
/// `Length(None)` and enums as `""` when the level does not say.
fn line_settings(ls: &paged_model::LineSetting) -> [(PropertyPath, Value); 4] {
    use PropertyPath as P;
    use Value as V;
    [
        (P::ParagraphAutoLeading, V::Length(ls.auto_leading)),
        (
            P::ParagraphSingleWordJustification,
            V::Text(
                ls.single_word
                    .map(|w| w.as_idml().to_string())
                    .unwrap_or_default(),
            ),
        ),
        (P::ParagraphLastLineIndent, V::Length(ls.last_line_indent)),
        (
            P::ParagraphBalanceRaggedLines,
            V::Text(
                ls.balance
                    .map(|b| b.as_idml().to_string())
                    .unwrap_or_default(),
            ),
        ),
    ]
}
