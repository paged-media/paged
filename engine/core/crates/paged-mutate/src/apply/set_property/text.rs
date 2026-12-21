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

//! `SetProperty` — character and paragraph properties of a story range.

use super::*;

pub(super) fn apply(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    match (node, path) {
        (
            NodeId::StoryRange {
                story_id,
                start,
                end,
                cell,
                ..
            },
            PropertyPath::CharacterFontSize
            | PropertyPath::CharacterLeading
            | PropertyPath::CharacterTracking
            | PropertyPath::CharacterFillColor
            | PropertyPath::CharacterFillTint
            | PropertyPath::CharacterStrokeColor
            | PropertyPath::CharacterStrokeWeight
            | PropertyPath::AppliedCharacterStyle
            | PropertyPath::AppliedConditions
            | PropertyPath::CharacterFontFamily
            | PropertyPath::CharacterFontStyle
            | PropertyPath::CharacterKerningMethod
            | PropertyPath::CharacterCase
            | PropertyPath::CharacterPosition
            | PropertyPath::CharacterLanguage
            | PropertyPath::CharacterBaselineShift
            | PropertyPath::CharacterHorizontalScale
            | PropertyPath::CharacterVerticalScale
            | PropertyPath::CharacterSkew
            | PropertyPath::CharacterUnderline
            | PropertyPath::CharacterStrikethru
            | PropertyPath::CharacterNoBreak
            | PropertyPath::CharacterLigatures
            | PropertyPath::CharacterOtfFeatures
            | PropertyPath::CharacterHighlightColor
            | PropertyPath::CharacterHidden
            | PropertyPath::CharacterUnderlineType
            | PropertyPath::CharacterUnderlineColor
            | PropertyPath::CharacterDoubleStrikethrough
            | PropertyPath::CharacterDirection
            | PropertyPath::CharacterEastAsianFont
            | PropertyPath::CharacterComplexFont
            | PropertyPath::CharacterComplexFontSize
            | PropertyPath::CharacterComplexBold
            | PropertyPath::CharacterComplexItalic
            | PropertyPath::CharacterComplexScript
            | PropertyPath::CharacterFontHint
            | PropertyPath::CharacterContentControl,
        ) => {
            if path == PropertyPath::CharacterContentControl {
                if let Err(reason) = super::content_control::parse_control(value) {
                    return Err(OperationError::InvalidValue {
                        node: node.clone(),
                        path,
                        reason,
                    });
                }
            }
            // Engine ADR 1051 — a bad value is refused before any run splits.
            if super::script::is_script_path(path) {
                if let Err(reason) = super::script::validate(path, value) {
                    return Err(OperationError::InvalidValue {
                        node: node.clone(),
                        path,
                        reason,
                    });
                }
            }
            // Contradictory OpenType tags too (engine ADR 134, amendment).
            if let (PropertyPath::CharacterOtfFeatures, Value::Text(t)) = (path, value) {
                if let Err(reason) = paged_model::otf_tags::parse(t) {
                    return Err(OperationError::InvalidValue {
                        node: node.clone(),
                        path,
                        reason,
                    });
                }
            }
            // An unknown underline kind is refused before any run splits.
            if let (PropertyPath::CharacterUnderlineType, Value::Text(t)) = (path, value) {
                if let Err(reason) = super::word::parse_underline_type(t) {
                    return Err(OperationError::InvalidValue {
                        node: node.clone(),
                        path,
                        reason,
                    });
                }
            }
            apply_character_property_in(
                doc,
                story_id,
                cell.as_ref(),
                *start,
                *end,
                node,
                path,
                value,
            )
        }
        (
            NodeId::StoryRange {
                story_id,
                start,
                end,
                cell,
                paragraph,
            },
            PropertyPath::ParagraphSpaceBefore
            | PropertyPath::ParagraphSpaceAfter
            | PropertyPath::ParagraphFirstLineIndent
            | PropertyPath::AppliedParagraphStyle
            | PropertyPath::ParagraphJustification
            | PropertyPath::ParagraphLeftIndent
            | PropertyPath::ParagraphRightIndent
            | PropertyPath::ParagraphDropCapCharacters
            | PropertyPath::ParagraphDropCapLines
            | PropertyPath::ParagraphHyphenation
            | PropertyPath::ParagraphHyphenationZone
            | PropertyPath::ParagraphKeepLinesTogether
            | PropertyPath::ParagraphKeepWithNext
            | PropertyPath::ParagraphKeepAllLinesTogether
            | PropertyPath::ParagraphKeepFirstLines
            | PropertyPath::ParagraphKeepLastLines
            | PropertyPath::ParagraphStartParagraph
            | PropertyPath::ParagraphSpanColumnType
            | PropertyPath::ParagraphSpanSplitColumnCount
            | PropertyPath::ParagraphSpanColumnMinSpaceBefore
            | PropertyPath::ParagraphSpanColumnMinSpaceAfter
            | PropertyPath::ParagraphSplitColumnInsideGutter
            | PropertyPath::ParagraphSplitColumnOutsideGutter
            | PropertyPath::ParagraphRuleAbove
            | PropertyPath::ParagraphRuleBelow
            | PropertyPath::ParagraphTabStops
            | PropertyPath::ParagraphListType
            | PropertyPath::ParagraphBulletCharacter
            | PropertyPath::ParagraphNumberingFormat
            | PropertyPath::ParagraphBulletsTextAfter
            | PropertyPath::ParagraphNumberingExpression
            | PropertyPath::ParagraphNumberingStartAt
            | PropertyPath::ParagraphNumberingContinue
            | PropertyPath::ParagraphNumberingLevel
            | PropertyPath::ParagraphNumberingApplyRestartPolicy
            | PropertyPath::ParagraphBulletsCharacterStyle
            | PropertyPath::ParagraphNumberingCharacterStyle
            | PropertyPath::ParagraphComposer
            | PropertyPath::ParagraphAutoLeading
            | PropertyPath::ParagraphSingleWordJustification
            | PropertyPath::ParagraphLastLineIndent
            | PropertyPath::ParagraphBalanceRaggedLines
            | PropertyPath::ParagraphAppliedNumberingList
            | PropertyPath::ParagraphShadingOn
            | PropertyPath::ParagraphShadingColor
            | PropertyPath::ParagraphShadingTint
            | PropertyPath::ParagraphBorderOn
            | PropertyPath::ParagraphBorderColor
            | PropertyPath::ParagraphBorderWeight
            | PropertyPath::ParagraphDirection,
        ) => {
            if path == PropertyPath::ParagraphDirection {
                if let Err(reason) = super::script::validate(path, value) {
                    return Err(OperationError::InvalidValue {
                        node: node.clone(),
                        path,
                        reason,
                    });
                }
            }
            apply_paragraph_property_in(
                doc,
                story_id,
                cell.as_ref(),
                *start,
                *end,
                *paragraph,
                node,
                path,
                value,
            )
        }
        _ => Err(OperationError::UnsupportedProperty {
            node: node.clone(),
            path,
        }),
    }
}
