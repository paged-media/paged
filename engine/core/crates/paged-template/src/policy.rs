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

//! The stored policy: the document's and each item's, in the
//! `x-paged:template` label, inside the `{ "v": n, "data": … }` envelope
//! every `x-paged:` label uses (`paged-mutate`'s plugin metadata gate).
//! Labels survive `.paged` save and load, IDML export and import, and an
//! InDesign open and save, which is why the policy lives there.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::permission::{PermSet, Permission};

/// The label key, on the document and on items.
pub const TEMPLATE_KEY: &str = "x-paged:template";

/// The label key on a field's target that records the remedy in force
/// there (engine ADR 1399): written by `applyFieldRemedy`, a filler's
/// choice, not the author's policy.
pub const REMEDY_KEY: &str = "x-paged:template-remedy";

/// The envelope version this crate writes and reads.
const ENVELOPE_VERSION: u64 = 1;

/// What kind of value a field takes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub enum TemplateFieldKind {
    /// A whole text frame's story.
    Text,
    /// A placeholder run inside a story.
    TextRun,
    /// A custom text variable, wherever it is inserted.
    Variable,
    /// A graphic frame's picture.
    Image,
    /// One of an allowed list of values for a property.
    Choice,
    /// An item shown or hidden.
    Visibility,
    /// A `paged.data` binding.
    Data,
    /// A part of a module's content (a sheet's cell, a doc's block, an
    /// edited image's picture): the field's `module` names the module's
    /// field kind, which reads and writes the value through its own door.
    Module,
    /// One of several items (alternates): the filler picks one member, the
    /// others are hidden. The field's `members` name the items (engine ADR
    /// 1017); the field lives in the document's policy, not on an item.
    Alternates,
}

impl TemplateFieldKind {
    /// The permissions a field of this kind grants on its item: what filling
    /// it in takes. The author may grant more on the item.
    pub fn grants(self) -> PermSet {
        use Permission as P;
        match self {
            TemplateFieldKind::Text | TemplateFieldKind::TextRun | TemplateFieldKind::Variable => {
                PermSet::of([P::Select, P::TextEdit])
            }
            TemplateFieldKind::Image => PermSet::of([P::Select, P::ImageReplace]),
            TemplateFieldKind::Choice => PermSet::of([P::Select]),
            TemplateFieldKind::Visibility => PermSet::of([P::Select, P::ItemVisibility]),
            TemplateFieldKind::Data => PermSet::of([P::Select, P::TextEdit, P::ImageReplace]),
            // A module keeps its content in its own label on the item.
            TemplateFieldKind::Module => PermSet::of([P::Select, P::DocumentMetadata]),
            // What each member of an alternates field is granted: being
            // shown or hidden, and nothing else.
            TemplateFieldKind::Alternates => PermSet::of([P::ItemVisibility]),
        }
    }
}

/// What happens when a text field's value does not fit its frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "kebab-case")]
pub enum OverflowRule {
    /// The value is refused.
    Refuse,
    /// The point size steps down, to a minimum, until it fits.
    Shrink,
    /// The value is taken and preflight reports the overset text.
    AllowAndFlag,
}

/// A remedy the author approves for a text field whose value does not fit
/// one of its targets (engine ADR 1399). Nothing applies one unasked: the
/// filler chooses it for the target that does not fit, and the value stays
/// whole.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum OverflowRemedy {
    /// The value may take up to `lines` lines in the target: its frame
    /// grows in height to hold them, and the type keeps its size.
    Lines { lines: u32 },
}

impl OverflowRemedy {
    /// The lines a target may take with this remedy in force.
    pub fn lines(self) -> u32 {
        match self {
            OverflowRemedy::Lines { lines } => lines,
        }
    }
}

/// How far a filler may zoom a picture field's picture inside its frame
/// (engine ADR 1399): its scale against the scale at which it fills the
/// frame, in percent (100: the picture just covers the frame).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ZoomBounds {
    pub min: f32,
    pub max: f32,
}

impl ZoomBounds {
    /// Whether `zoom` (percent) lies within the bounds, to a hundredth of
    /// a percent.
    pub fn holds(self, zoom: f32) -> bool {
        zoom >= self.min - 0.01 && zoom <= self.max + 0.01
    }
}

/// A further item a field's value goes to (engine ADR 1399): the same
/// value, with its own fit check.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FieldTarget {
    /// The item, by its IDML `Name` (as an alternates member is named).
    pub item: String,
    /// The author's name for where it is (`Back`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub place: Option<String>,
}

/// Which breaks a text field's value may hold (engine ADR 1017). Each
/// takes the ones before it: a field that takes paragraph breaks takes
/// line breaks too.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub enum TextBreaks {
    /// One line: no breaks at all.
    None,
    /// Forced line breaks (U+2028), inside one paragraph.
    Line,
    /// Paragraph breaks as well.
    Paragraph,
}

impl TextBreaks {
    /// The most a text holds: a paragraph break (`\n`, `\r`, U+2029), else
    /// a line break (U+2028), else none.
    pub fn of_text(text: &str) -> TextBreaks {
        if text.contains(['\n', '\r', '\u{2029}']) {
            TextBreaks::Paragraph
        } else if text.contains('\u{2028}') {
            TextBreaks::Line
        } else {
            TextBreaks::None
        }
    }
}

/// What a field's value must meet.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase", default)]
pub struct Constraints {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_length: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_lines: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pattern: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub overflow: Option<OverflowRule>,
    /// Minimum effective resolution of a picture at its placed size.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_ppi: Option<f32>,
    /// A choice field's allowed values.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub allowed: Vec<String>,
    /// The fit applied after a picture is replaced (ADR 257's names).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fit: Option<String>,
    /// The character styles a text field's value may be written in, by
    /// style id (`CharacterStyle/Bold`) or name (`Bold`) (engine ADR 1017).
    /// Empty: none, the value takes the frame's own style only.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub allowed_styles: Vec<String>,
    /// The breaks a text field's value may hold; absent, any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub breaks: Option<TextBreaks>,
    /// The remedies the author approves for a text field's value that does
    /// not fit a target (engine ADR 1399), in the order to offer them.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub remedies: Vec<OverflowRemedy>,
    /// A picture field's zoom bounds (engine ADR 1399); absent, any zoom.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zoom: Option<ZoomBounds>,
}

/// A module field's own part of its definition. The engine lists the field
/// and grants its permissions; the module reads and writes its value.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ModuleField {
    /// The module's field kind, `<module id>.<name>`
    /// (`media.paged.sheet.cell`).
    pub kind: String,
    /// What filling the field takes beyond selecting the item and writing
    /// the module's label on it (`text.edit` for a cell's text). The
    /// template's own permission is never granted this way.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub grants: Vec<Permission>,
    /// The module's definition: which part of its content is open (a cell
    /// reference, a block anchor, a layer name).
    #[serde(default)]
    #[tsify(type = "unknown")]
    pub def: serde_json::Value,
}

/// A field: an open part of the template.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FieldDef {
    /// The field's name; for an item field, the item's IDML `Name`.
    pub name: String,
    pub kind: TemplateFieldKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub help: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub required: bool,
    #[serde(default)]
    pub constraints: Constraints,
    /// A module field's kind and definition (`kind` is `module`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub module: Option<ModuleField>,
    /// An alternates field's members, by item name (`kind` is
    /// `alternates`): the filler shows one of them and the others are
    /// hidden.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub members: Vec<String>,
    /// The further items the value goes to (engine ADR 1399): a text,
    /// picture or visibility field set in several places, each checked on
    /// its own. The field's own item is its first target.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub targets: Vec<FieldTarget>,
    /// The author's name for where the field's own item is (`Front`), when
    /// it has further targets.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub place: Option<String>,
}

impl FieldDef {
    /// A field of `kind` called `name`, with nothing else said about it.
    pub fn new(name: &str, kind: TemplateFieldKind) -> Self {
        Self {
            name: name.to_string(),
            kind,
            label: None,
            help: None,
            group: None,
            required: false,
            constraints: Constraints::default(),
            module: None,
            members: Vec::new(),
            targets: Vec::new(),
            place: None,
        }
    }

    /// Whether a field of this kind can go to further targets: one whose
    /// value is the item's own (a text frame's story, a frame's picture,
    /// an item's visibility).
    pub fn takes_targets(&self) -> bool {
        matches!(
            self.kind,
            TemplateFieldKind::Text | TemplateFieldKind::Image | TemplateFieldKind::Visibility
        )
    }

    /// The permissions this field grants on its item: its kind's, and for
    /// a module field the ones its module declares.
    pub fn grants(&self) -> PermSet {
        let mut set = self.kind.grants();
        if let (TemplateFieldKind::Module, Some(module)) = (self.kind, &self.module) {
            set = set.union(PermSet::of(
                module
                    .grants
                    .iter()
                    .copied()
                    .filter(|p| *p != Permission::TemplateAuthor),
            ));
        }
        set
    }
}

/// One item's policy.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase", default)]
pub struct ItemPolicy {
    /// The field this item is, if it is one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<FieldDef>,
    /// Permissions granted beyond the document's defaults and the field's.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub allow: Vec<Permission>,
    /// Permissions taken away, whatever granted them.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub deny: Vec<Permission>,
}

/// The document's policy.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase", default)]
pub struct DocumentPolicy {
    /// What a filler may do to every item and the document; the default is
    /// nothing.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub defaults: Vec<Permission>,
    /// Field names in the order a form lists them.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub order: Vec<String>,
    /// Fields that are text variables, by variable `Self` id.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub variables: BTreeMap<String, FieldDef>,
    /// Fields that are runs of text inside a story (`text-run`), by the
    /// key of the placeholder run that holds the value: the `Self` of the
    /// XML element tagging the range for a field made from a tag (engine
    /// ADR 1002), or a plugin placeholder's key.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub runs: BTreeMap<String, FieldDef>,
    /// Fields that choose one of several items (`alternates`), by field
    /// name (engine ADR 1017). Their members stay ordinary items, hidden
    /// but the one shown, so an IDML reader sees hidden page items.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub alternates: BTreeMap<String, FieldDef>,
}

/// A policy label that could not be read. The document still opens; the
/// item (or the document) then has no policy, which for a filler means
/// nothing is permitted there.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PolicyProblem {
    /// The item's `Self` id, or `None` for the document's label.
    pub item: Option<String>,
    pub message: String,
}

/// Reads a policy label's envelope and its data.
pub(crate) fn read_envelope<T: for<'de> Deserialize<'de>>(raw: &str) -> Result<T, String> {
    let value: serde_json::Value =
        serde_json::from_str(raw).map_err(|e| format!("not JSON: {e}"))?;
    let v = value
        .get("v")
        .and_then(serde_json::Value::as_u64)
        .ok_or("no envelope version `v`")?;
    if v > ENVELOPE_VERSION {
        return Err(format!(
            "envelope version {v} is newer than {ENVELOPE_VERSION}"
        ));
    }
    let data = value.get("data").ok_or("no envelope `data`")?;
    serde_json::from_value(data.clone()).map_err(|e| format!("bad policy: {e}"))
}

/// Writes a policy as a label value.
pub fn write_envelope<T: Serialize>(policy: &T) -> String {
    serde_json::json!({ "v": ENVELOPE_VERSION, "data": policy }).to_string()
}

/// What a target's remedy label records (engine ADR 1399): the remedy in
/// force, and the frame's auto-sizing before it, which taking the remedy
/// away puts back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemedyRecord {
    pub field: String,
    pub remedy: OverflowRemedy,
    /// The frame's `AutoSizingType` before the remedy, as IDML spells it;
    /// absent, none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_sizing: Option<String>,
}

impl RemedyRecord {
    /// The label value that stores this record.
    pub fn to_label(&self) -> String {
        write_envelope(self)
    }

    /// The record a remedy label holds, when it can be read.
    pub fn from_label(raw: &str) -> Option<RemedyRecord> {
        read_envelope(raw).ok()
    }
}

impl DocumentPolicy {
    pub fn defaults_set(&self) -> PermSet {
        PermSet::of(self.defaults.iter().copied())
    }

    /// The label value that stores this policy.
    pub fn to_label(&self) -> String {
        write_envelope(self)
    }
}

impl ItemPolicy {
    /// The label value that stores this policy.
    pub fn to_label(&self) -> String {
        write_envelope(self)
    }
}

#[cfg(test)]
mod tests {
    use super::TextBreaks;

    #[test]
    fn breaks_are_ordered_and_read_from_text() {
        assert_eq!(TextBreaks::of_text("one line"), TextBreaks::None);
        assert_eq!(TextBreaks::of_text("a\u{2028}b"), TextBreaks::Line);
        assert_eq!(TextBreaks::of_text("a\u{2028}b\nc"), TextBreaks::Paragraph);
        assert_eq!(TextBreaks::of_text("a\u{2029}b"), TextBreaks::Paragraph);
        assert!(TextBreaks::None < TextBreaks::Line && TextBreaks::Line < TextBreaks::Paragraph);
    }
}
