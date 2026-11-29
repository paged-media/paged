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

//! Payloads of the paragraph and list operations: rules, tab stops, numbering, fields.

use super::*;

/// W0.2 — wire mirror of `paged_model::ParagraphRule` (the
/// AST type predates `Tsify`; the mirror keeps the op wire-shaped,
/// the `GradientFeatherSpec` precedent). Carries every field the
/// parser models so the whole-struct `ParagraphRuleAbove` /
/// `ParagraphRuleBelow` paths round-trip a paragraph's rule verbatim.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ParagraphRuleSpec {
    #[serde(default)]
    pub on: Option<bool>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub tint: Option<f32>,
    #[serde(default)]
    pub weight: Option<f32>,
    #[serde(default)]
    pub offset: Option<f32>,
    #[serde(default)]
    pub left_indent: Option<f32>,
    #[serde(default)]
    pub right_indent: Option<f32>,
    #[serde(default)]
    pub width: Option<String>,
}

impl ParagraphRuleSpec {
    pub fn from_parse(p: &paged_model::ParagraphRule) -> Self {
        Self {
            on: p.on,
            color: p.color.clone(),
            tint: p.tint,
            weight: p.weight,
            offset: p.offset,
            left_indent: p.left_indent,
            right_indent: p.right_indent,
            width: p.width.clone(),
        }
    }
    pub fn to_parse(&self) -> paged_model::ParagraphRule {
        paged_model::ParagraphRule {
            on: self.on,
            color: self.color.clone(),
            tint: self.tint,
            weight: self.weight,
            offset: self.offset,
            left_indent: self.left_indent,
            right_indent: self.right_indent,
            width: self.width.clone(),
        }
    }
}

/// W0.2 — wire mirror of `paged_model::TabStop`. The `ParagraphTabStops`
/// path replaces the paragraph's whole `<TabList>` in one op; `Value`
/// has no per-element list-edit form, so the UI sends the full new
/// stop list (the gradient-feather stop-list precedent).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TabStopSpec {
    pub position: f32,
    #[serde(default)]
    pub alignment: Option<String>,
    #[serde(default)]
    pub alignment_character: Option<String>,
    #[serde(default)]
    pub leader: Option<String>,
}

impl TabStopSpec {
    pub fn from_parse(t: &paged_model::TabStop) -> Self {
        Self {
            position: t.position,
            alignment: t.alignment.clone(),
            alignment_character: t.alignment_character.clone(),
            leader: t.leader.clone(),
        }
    }
    pub fn to_parse(&self) -> paged_model::TabStop {
        paged_model::TabStop {
            position: self.position,
            alignment: self.alignment.clone(),
            alignment_character: self.alignment_character.clone(),
            leader: self.leader.clone(),
        }
    }
}

/// W1.22 (engine gap 22) — wire description of a `<NumberingList>`
/// resource, mirroring `paged_model::NumberingListDef`. The
/// CRUD ops (`CreateNumberingList` / `EditNumberingList` /
/// `DeleteNumberingList`) carry this. `self_id` is minted
/// (`NumberingList/u<n>`) when absent on create; echoed resolved in
/// the applied op. `continue_across_stories` is the field the renderer
/// reads for cross-story numbering continuity.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct NumberingListSpec {
    #[serde(default)]
    pub self_id: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    /// `ContinueNumbersAcrossStories`. `None` ⇒ false (default).
    #[serde(default)]
    pub continue_across_stories: Option<bool>,
    /// `ContinueNumbersAcrossDocuments` (round-trip only). `None` ⇒ false.
    #[serde(default)]
    pub continue_across_documents: Option<bool>,
    /// Engine ADR 1018 — Word's per-level definitions, level 1 first.
    /// Additive: absent reads as none (an InDesign list).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub levels: Vec<NumberingLevelSpec>,
}

/// Engine ADR 1018 — one level of a Word list on the wire, mirroring
/// `paged_model::NumberingLevelDef`. Every field but `level` optional.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct NumberingLevelSpec {
    /// 1 to 9.
    pub level: u32,
    /// `NumberedList`, `BulletList` or `NoList`.
    #[serde(default)]
    pub list_type: Option<String>,
    /// An InDesign sample string (`"1, 2, 3, 4..."`) or Word's numFmt name
    /// (`decimal`, `lowerRoman`, `upperLetter`, …).
    #[serde(default)]
    pub format: Option<String>,
    /// The marker: `^1.^2.` (InDesign) or `%1.%2.` (Word).
    #[serde(default)]
    pub expression: Option<String>,
    /// `tab`, `space` or `nothing`: what follows the marker.
    #[serde(default)]
    pub suffix: Option<String>,
    #[serde(default)]
    pub start_at: Option<i32>,
    /// Word's lvlRestart: restart after a paragraph at level `1..=k`; 0 never.
    #[serde(default)]
    pub restart_after: Option<u32>,
    #[serde(default)]
    pub left_indent: Option<f32>,
    #[serde(default)]
    pub first_line_indent: Option<f32>,
    #[serde(default)]
    pub tab_position: Option<f32>,
    /// The bullet as a one-character string.
    #[serde(default)]
    pub bullet_character: Option<String>,
    #[serde(default)]
    pub bullet_font: Option<String>,
    #[serde(default)]
    pub marker_character_style: Option<String>,
}

impl NumberingLevelSpec {
    pub fn to_def(&self) -> paged_model::NumberingLevelDef {
        paged_model::NumberingLevelDef {
            level: self.level,
            list_type: self.list_type.clone(),
            format: self.format.clone(),
            expression: self.expression.clone(),
            suffix: self
                .suffix
                .as_deref()
                .and_then(paged_model::ListSuffix::from_name),
            start_at: self.start_at,
            restart_after: self.restart_after,
            left_indent: self.left_indent,
            first_line_indent: self.first_line_indent,
            tab_position: self.tab_position,
            bullet_character: self
                .bullet_character
                .as_deref()
                .and_then(|s| s.chars().next())
                .map(|c| c as u32),
            bullet_font: self.bullet_font.clone(),
            marker_character_style: self.marker_character_style.clone(),
        }
    }

    pub fn from_def(d: &paged_model::NumberingLevelDef) -> Self {
        Self {
            level: d.level,
            list_type: d.list_type.clone(),
            format: d.format.clone(),
            expression: d.expression.clone(),
            suffix: d.suffix.map(|s| s.as_name().to_string()),
            start_at: d.start_at,
            restart_after: d.restart_after,
            left_indent: d.left_indent,
            first_line_indent: d.first_line_indent,
            tab_position: d.tab_position,
            bullet_character: d
                .bullet_character
                .and_then(char::from_u32)
                .map(|c| c.to_string()),
            bullet_font: d.bullet_font.clone(),
            marker_character_style: d.marker_character_style.clone(),
        }
    }
}

/// Engine ADR 1018 — one paragraph's list state, exactly as the model
/// holds it (`None` is "inherit"), for `SetParagraphListState`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ParagraphListState {
    /// The paragraph's index in the story.
    pub paragraph: u32,
    #[serde(default)]
    pub level: Option<u32>,
    #[serde(default)]
    pub numbering_continue: Option<bool>,
    #[serde(default)]
    pub numbering_start_at: Option<i32>,
}

/// W0.5 — the kind of field marker inserted by
/// [`Operation::InsertField`]. v1 implemented the two page-number
/// built-ins (single private-use marker chars the renderer
/// substitutes); v43 (D-01) adds the plugin `Placeholder` — a tagged,
/// edit-surviving anchor run whose text is the field's cached display
/// value (see `paged_model::PlaceholderField`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum FieldKind {
    PageNumber,
    NextPageNumber,
    /// v43 (D-01) — a plugin-owned tagged placeholder. Inserts a
    /// dedicated run tagged `(plugin, key)` whose text displays
    /// `value` (or the `<key>` token while `value` is `None`); the
    /// engine never re-resolves it — `Operation::SetFieldValue`
    /// updates the cached display.
    Placeholder {
        plugin: String,
        key: String,
        #[serde(default)]
        value: Option<String>,
    },
    /// v71 — an instance of a `<TextVariable>` (IDML
    /// `<TextVariableInstance AssociatedTextVariable>`): its own run,
    /// tagged with the variable's `Self`, whose text is the variable's
    /// resolved value. InDesign keeps it on save, unlike a placeholder.
    #[serde(rename_all = "camelCase")]
    TextVariable {
        variable_id: String,
    },
    /// Engine ADR 1022 — a Word field: its own run, tagged with the field
    /// read out of `code` (Word's instruction, `PAGEREF _Ref1 \h`), whose
    /// text is `result`. Without a result the canvas computes one before
    /// it inserts (a bare model shows the code in braces). // rides v77.
    Word {
        code: String,
        #[serde(default)]
        result: Option<String>,
    },
}

impl FieldKind {
    /// The Unicode marker char the parser uses to represent this field
    /// in a story's flattened text (mirrors
    /// `paged_model::AUTO_PAGE_NUMBER_MARKER` etc.). `None` for
    /// `Placeholder` — that field is a tagged run carrying its display
    /// text, not a single substituted marker char.
    pub fn marker_char(&self) -> Option<char> {
        match self {
            // U+E018 — IDML `<?ACE 18?>` auto current-page-number.
            FieldKind::PageNumber => Some('\u{E018}'),
            // U+E019 — IDML `<?ACE 19?>` next-page-number marker.
            FieldKind::NextPageNumber => Some('\u{E019}'),
            FieldKind::Placeholder { .. }
            | FieldKind::TextVariable { .. }
            | FieldKind::Word { .. } => None,
        }
    }
}
