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

//! The document's own structure: its metadata, text variables, XML tags and
//! conditions.

use super::*;

impl CanvasModel {
    pub(super) fn translate_document(
        &self,
        mutation: &Mutation,
        mint_offset: &mut u64,
    ) -> Option<paged_mutate::Operation> {
        use paged_mutate::Operation;
        match mutation {
            Mutation::SetDocumentMetadata { key, value, caller } => {
                Some(Operation::SetDocumentMetadata {
                    key: key.clone(),
                    value: value.clone(),
                    caller: caller.clone(),
                })
            }
            // Engine ADR 1389 — the text defaults are a document label: one
            // undoable write, saved with the document.
            Mutation::SetTextDefaults {
                paragraph_style,
                character_style,
                font_family,
                font_style,
                point_size,
                leading,
                text_column_count,
            } => {
                let defaults = paged_mutate::text_defaults::TextDefaults {
                    paragraph_style: paragraph_style.clone().filter(|s| !s.is_empty()),
                    character_style: character_style.clone().filter(|s| !s.is_empty()),
                    font_family: font_family.clone().filter(|s| !s.is_empty()),
                    font_style: font_style.clone().filter(|s| !s.is_empty()),
                    point_size: *point_size,
                    leading: *leading,
                    // One column is no default of its own.
                    text_column_count: text_column_count.filter(|n| *n > 1),
                };
                Some(Operation::SetDocumentMetadata {
                    key: paged_mutate::text_defaults::TEXT_DEFAULTS_KEY.to_string(),
                    value: defaults.envelope(),
                    caller: None,
                })
            }
            Mutation::CreateTextVariable {
                name,
                contents,
                text_before,
                text_after,
            } => Some(Operation::CreateTextVariable {
                self_id: format!("dTextVariablen{name}"),
                name: name.clone(),
                variable_type: None,
                contents: contents.clone(),
                text_before: text_before.clone(),
                text_after: text_after.clone(),
            }),
            Mutation::DeleteTextVariable { variable_id } => Some(Operation::DeleteTextVariable {
                variable_id: variable_id.clone(),
            }),
            Mutation::CreateXmlTag { name, color } => Some(Operation::CreateXmlTag {
                name: name.clone(),
                color: color.clone(),
            }),
            Mutation::DeleteXmlTag { name } => Some(Operation::DeleteXmlTag { name: name.clone() }),
            Mutation::TagItem { item, tag, self_id } => Some(Operation::TagItem {
                item: item.clone(),
                tag: tag.clone(),
                self_id: self_id
                    .clone()
                    .unwrap_or_else(|| self.mint_xml_element_id(mint_offset)),
            }),
            Mutation::UntagItem { item } => Some(Operation::UntagItem { item: item.clone() }),
            Mutation::TagRange {
                story_id,
                start,
                end,
                tag,
                self_id,
            } => Some(Operation::TagRange {
                story_id: story_id.clone(),
                start: *start,
                end: *end,
                tag: tag.clone(),
                self_id: self_id
                    .clone()
                    .unwrap_or_else(|| self.mint_xml_element_id(mint_offset)),
            }),
            Mutation::UntagRange { element } => Some(Operation::UntagRange {
                element: element.clone(),
            }),
            Mutation::SetXmlAttribute {
                element,
                name,
                value,
            } => Some(Operation::SetXmlAttribute {
                element: element.clone(),
                name: name.clone(),
                value: value.clone(),
            }),
            Mutation::SetConditionVisible { condition, visible } => {
                Some(Operation::SetConditionVisible {
                    condition: condition.clone(),
                    visible: *visible,
                })
            }
            Mutation::ActivateConditionSet { set } => {
                Some(Operation::ActivateConditionSet { set: set.clone() })
            }
            _ => None,
        }
    }
}
