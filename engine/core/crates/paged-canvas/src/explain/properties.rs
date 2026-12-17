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

//! The text properties X-Ray explains: where each level of the cascade
//! keeps a character or paragraph property, the path that writes it, and
//! the engine default.

use super::*;

/// A character property: where each level keeps it, and the engine's
/// default when none sets it.
pub(super) struct CharacterProperty {
    pub(super) name: &'static str,
    /// The object-model path that writes it, if one does.
    pub(super) path: Option<&'static str>,
    pub(super) unit: Option<&'static str>,
    pub(super) run: fn(&CharacterRun) -> Option<Json>,
    pub(super) character_style: fn(&CharacterStyleDef) -> Option<Json>,
    pub(super) paragraph_style: fn(&ParagraphStyleDef) -> Option<Json>,
    pub(super) default: fn() -> Json,
}

/// A paragraph property: the paragraph's own value, then its style chain.
pub(super) struct ParagraphProperty {
    pub(super) name: &'static str,
    pub(super) path: Option<&'static str>,
    pub(super) unit: Option<&'static str>,
    pub(super) paragraph: fn(&Paragraph) -> Option<Json>,
    pub(super) paragraph_style: fn(&ParagraphStyleDef) -> Option<Json>,
    pub(super) default: fn() -> Json,
}

macro_rules! character_property {
    ($name:literal, $path:expr, $unit:expr, $field:ident, $default:expr) => {
        CharacterProperty {
            name: $name,
            path: $path,
            unit: $unit,
            run: |r| r.$field.as_ref().map(json),
            character_style: |s| s.$field.as_ref().map(json),
            paragraph_style: |s| s.$field.as_ref().map(json),
            default: || $default,
        }
    };
}

macro_rules! paragraph_property {
    ($name:literal, $path:expr, $unit:expr, $field:ident, $default:expr) => {
        ParagraphProperty {
            name: $name,
            path: $path,
            unit: $unit,
            paragraph: |p| p.$field.as_ref().map(json),
            paragraph_style: |s| s.$field.as_ref().map(json),
            default: || $default,
        }
    };
}

/// The character properties X-Ray explains, with the defaults the
/// renderer applies when the cascade leaves them unset (12 pt type, auto
/// leading, black text: InDesign's `[No paragraph style]` defaults).
pub(super) fn character_properties() -> [CharacterProperty; 11] {
    [
        character_property!("font", Some("characterFontFamily"), None, font, Json::Null),
        character_property!(
            "fontStyle",
            Some("characterFontStyle"),
            None,
            font_style,
            Json::from("Regular")
        ),
        character_property!(
            "pointSize",
            Some("characterFontSize"),
            Some("pt"),
            point_size,
            Json::from(12.0)
        ),
        character_property!(
            "leading",
            Some("characterLeading"),
            Some("pt"),
            leading,
            Json::from("auto")
        ),
        character_property!(
            "fillColor",
            Some("characterFillColor"),
            None,
            fill_color,
            Json::from("Color/Black")
        ),
        character_property!("fillTint", None, Some("%"), fill_tint, Json::from(100.0)),
        character_property!("strokeColor", None, None, stroke_color, Json::Null),
        character_property!(
            "tracking",
            Some("characterTracking"),
            Some("em/1000"),
            tracking,
            Json::from(0.0)
        ),
        character_property!(
            "horizontalScale",
            Some("characterHorizontalScale"),
            Some("%"),
            horizontal_scale,
            Json::from(100.0)
        ),
        character_property!(
            "baselineShift",
            Some("characterBaselineShift"),
            Some("pt"),
            baseline_shift,
            Json::from(0.0)
        ),
        character_property!(
            "capitalization",
            Some("characterCase"),
            None,
            capitalization,
            Json::from("Normal")
        ),
    ]
}

/// The paragraph properties X-Ray explains, with InDesign's defaults.
pub(super) fn paragraph_properties() -> [ParagraphProperty; 14] {
    [
        paragraph_property!(
            "justification",
            Some("paragraphJustification"),
            None,
            justification,
            Json::from("LeftAlign")
        ),
        paragraph_property!(
            "leftIndent",
            Some("paragraphLeftIndent"),
            Some("pt"),
            left_indent,
            Json::from(0.0)
        ),
        paragraph_property!(
            "rightIndent",
            Some("paragraphRightIndent"),
            Some("pt"),
            right_indent,
            Json::from(0.0)
        ),
        paragraph_property!(
            "firstLineIndent",
            Some("paragraphFirstLineIndent"),
            Some("pt"),
            first_line_indent,
            Json::from(0.0)
        ),
        paragraph_property!(
            "spaceBefore",
            Some("paragraphSpaceBefore"),
            Some("pt"),
            space_before,
            Json::from(0.0)
        ),
        paragraph_property!(
            "spaceAfter",
            Some("paragraphSpaceAfter"),
            Some("pt"),
            space_after,
            Json::from(0.0)
        ),
        paragraph_property!(
            "hyphenation",
            Some("paragraphHyphenation"),
            None,
            hyphenation,
            Json::from(true)
        ),
        paragraph_property!(
            "hyphenationZone",
            Some("paragraphHyphenationZone"),
            Some("pt"),
            hyphenation_zone,
            Json::Null
        ),
        paragraph_property!(
            "composer",
            Some("paragraphComposer"),
            None,
            composer,
            Json::from("HL Composer")
        ),
        paragraph_property!(
            "minimumWordSpacing",
            None,
            Some("%"),
            minimum_word_spacing,
            Json::from(80.0)
        ),
        paragraph_property!(
            "desiredWordSpacing",
            None,
            Some("%"),
            desired_word_spacing,
            Json::from(100.0)
        ),
        paragraph_property!(
            "maximumWordSpacing",
            None,
            Some("%"),
            maximum_word_spacing,
            Json::from(133.0)
        ),
        paragraph_property!(
            "desiredLetterSpacing",
            None,
            Some("%"),
            desired_letter_spacing,
            Json::from(0.0)
        ),
        paragraph_property!(
            "gridAlignment",
            None,
            None,
            grid_alignment,
            Json::from("None")
        ),
    ]
}
