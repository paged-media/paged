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

//! A resolved target, its address kind, its canonical address, and the
//! target an address names: the two directions between `VirtualTarget`
//! and `Address` (ADR 131).

use super::*;

/// ADR 132 — the RESOLVED target of a `Mutation::Set` / a property
/// read: every object kind a property can live on, named by the ids the
/// dedicated operations take.
///
/// The wire names a target by [`Address`] (ADR 131); the engine resolves
/// that against the document into this enum ([`crate::query::Index::to_virtual_target`],
/// total over every core address kind) — `frame:` finds its kind,
/// `page:#n` its page id, a style's display name its `Self`, and a
/// `table:`/`cell:` the story that owns the table. `Element` carries the
/// six page-item kinds plus `storyRange:` through the existing `ElementId`.
///
/// This enum's JSON (`{ "kind": "layer", "layerId": "ua" }`) was the
/// `Set` target at protocol 70 before addresses landed; it is still
/// accepted in that position as a DEPRECATED alias (see
/// [`From<VirtualTarget> for Address`](Address)). The id fields are spelled
/// `…Id` so batch handle substitution (`$h:`) reaches them.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum VirtualTarget {
    /// The document: defaults, colour management, setup, labels.
    Doc,
    Page {
        page_id: String,
    },
    Layer {
        layer_id: String,
    },
    Master {
        master_id: String,
    },
    Story {
        story_id: String,
    },
    /// A text field anchored at a story offset.
    Field {
        story_id: String,
        offset: u32,
    },
    Swatch {
        swatch_id: String,
    },
    Gradient {
        gradient_id: String,
    },
    ColorGroup {
        group_id: String,
    },
    NumberingList {
        list_id: String,
    },
    Style {
        family: StyleFamily,
        style_id: String,
    },
    Section {
        section_id: String,
    },
    Guide {
        guide_id: String,
    },
    Condition {
        condition_id: String,
    },
    TextVariable {
        variable_id: String,
    },
    Spread {
        spread_id: String,
    },
    ConditionSet {
        set_id: String,
    },
    Hyperlink {
        hyperlink_id: String,
    },
    Table {
        story_id: String,
        table_id: String,
    },
    Cell {
        story_id: String,
        table_id: String,
        row: u32,
        col: u32,
    },
    /// A page item or a story range — every `SetElementProperty` path,
    /// plus the frame-level virtual paths (`imageUri`, `labels[key]`,
    /// `groupTransform`).
    Element {
        element_id: ElementId,
    },
}

impl VirtualTarget {
    /// The ADR 131 address kind this target is (`"doc"`, `"page"`, …).
    /// Element targets answer `"frame"`, `"group"` or `"storyRange"`.
    pub fn address_kind(&self) -> &'static str {
        match self {
            VirtualTarget::Doc => "doc",
            VirtualTarget::Page { .. } => "page",
            VirtualTarget::Layer { .. } => "layer",
            VirtualTarget::Master { .. } => "master",
            VirtualTarget::Story { .. } => "story",
            VirtualTarget::Field { .. } => "field",
            VirtualTarget::Swatch { .. } => "swatch",
            VirtualTarget::Gradient { .. } => "gradient",
            VirtualTarget::ColorGroup { .. } => "colorGroup",
            VirtualTarget::NumberingList { .. } => "numberingList",
            VirtualTarget::Style { .. } => "style",
            VirtualTarget::Section { .. } => "section",
            VirtualTarget::Guide { .. } => "guide",
            VirtualTarget::Condition { .. } => "condition",
            VirtualTarget::TextVariable { .. } => "textVariable",
            VirtualTarget::Spread { .. } => "spread",
            VirtualTarget::ConditionSet { .. } => "conditionSet",
            VirtualTarget::Hyperlink { .. } => "hyperlink",
            VirtualTarget::Table { .. } => "table",
            VirtualTarget::Cell { .. } => "cell",
            VirtualTarget::Element { element_id } => match element_id {
                ElementId::Group(_) => "group",
                ElementId::Instance(_) => "instance",
                ElementId::StoryRange { .. } => "storyRange",
                ElementId::Table { .. } => "table",
                ElementId::TableCell { .. } => "cell",
                _ => "frame",
            },
        }
    }
}

/// Total: every resolved target has exactly one canonical address. This
/// is what keeps the protocol-70 JSON target form working as an alias of
/// the address string (and it is the inverse of the document resolver
/// for every target that resolver produces).
impl From<VirtualTarget> for Address {
    fn from(t: VirtualTarget) -> Self {
        match t {
            VirtualTarget::Doc => Address::Doc,
            VirtualTarget::Page { page_id } => Address::Page { id: page_id },
            VirtualTarget::Layer { layer_id } => Address::Layer { id: layer_id },
            VirtualTarget::Master { master_id } => Address::Master { id: master_id },
            VirtualTarget::Story { story_id } => Address::Story { id: story_id },
            VirtualTarget::Field { story_id, offset } => Address::Field { story_id, offset },
            VirtualTarget::Swatch { swatch_id } => Address::Swatch { id: swatch_id },
            VirtualTarget::Gradient { gradient_id } => Address::Gradient { id: gradient_id },
            VirtualTarget::ColorGroup { group_id } => Address::ColorGroup { id: group_id },
            VirtualTarget::NumberingList { list_id } => Address::NumberingList { id: list_id },
            VirtualTarget::Style { family, style_id } => Address::Style {
                family,
                id: style_id,
            },
            VirtualTarget::Section { section_id } => Address::Section { id: section_id },
            VirtualTarget::Guide { guide_id } => Address::Guide { id: guide_id },
            VirtualTarget::Condition { condition_id } => Address::Condition { id: condition_id },
            VirtualTarget::TextVariable { variable_id } => {
                Address::TextVariable { id: variable_id }
            }
            VirtualTarget::Spread { spread_id } => Address::Spread { id: spread_id },
            VirtualTarget::ConditionSet { set_id } => Address::ConditionSet { id: set_id },
            VirtualTarget::Hyperlink { hyperlink_id } => Address::Hyperlink { id: hyperlink_id },
            VirtualTarget::Table { table_id, .. } => Address::Table { id: table_id },
            VirtualTarget::Cell {
                table_id, row, col, ..
            } => Address::Cell { table_id, row, col },
            VirtualTarget::Element { element_id } => Address::from(element_id),
        }
    }
}

impl VirtualTarget {
    /// The target an address names WITHOUT consulting a document, for
    /// every kind whose address already carries the ids the operations
    /// take. `Ok(None)` for the kinds that need the document to resolve —
    /// `frame:` (its kind), `page:#n` (its id), `style:` (a display name
    /// may stand for the `Self`), `table:` / `cell:` (the owning story);
    /// [`query::Index::to_virtual_target`] handles those. `Err` for the
    /// two kinds that are never a core target: a plugin object (routed by
    /// the host registry) and an unresolved batch handle.
    pub fn from_address_direct(a: &Address) -> Result<Option<VirtualTarget>, String> {
        Ok(Some(match a {
            Address::Doc => VirtualTarget::Doc,
            Address::TextFrame { .. }
            | Address::Rectangle { .. }
            | Address::Oval { .. }
            | Address::Polygon { .. }
            | Address::GraphicLine { .. }
            | Address::Group { .. }
            | Address::Instance { .. }
            | Address::StoryRange { .. } => VirtualTarget::Element {
                element_id: a.to_element_id().expect("a page item or a story range"),
            },
            Address::OnMaster { item, .. } => match item.to_element_id() {
                Some(element_id) => VirtualTarget::Element { element_id },
                None => return Ok(None),
            },
            Address::Page { id } => VirtualTarget::Page {
                page_id: id.clone(),
            },
            Address::Spread { id } => VirtualTarget::Spread {
                spread_id: id.clone(),
            },
            Address::Layer { id } => VirtualTarget::Layer {
                layer_id: id.clone(),
            },
            Address::Master { id } => VirtualTarget::Master {
                master_id: id.clone(),
            },
            Address::Story { id } => VirtualTarget::Story {
                story_id: id.clone(),
            },
            Address::Field { story_id, offset } => VirtualTarget::Field {
                story_id: story_id.clone(),
                offset: *offset,
            },
            Address::Swatch { id } => VirtualTarget::Swatch {
                swatch_id: id.clone(),
            },
            Address::Gradient { id } => VirtualTarget::Gradient {
                gradient_id: id.clone(),
            },
            Address::ColorGroup { id } => VirtualTarget::ColorGroup {
                group_id: id.clone(),
            },
            Address::NumberingList { id } => VirtualTarget::NumberingList {
                list_id: id.clone(),
            },
            Address::Guide { id } => VirtualTarget::Guide {
                guide_id: id.clone(),
            },
            Address::Condition { id } => VirtualTarget::Condition {
                condition_id: id.clone(),
            },
            Address::ConditionSet { id } => VirtualTarget::ConditionSet { set_id: id.clone() },
            Address::Section { id } => VirtualTarget::Section {
                section_id: id.clone(),
            },
            Address::Hyperlink { id } => VirtualTarget::Hyperlink {
                hyperlink_id: id.clone(),
            },
            Address::TextVariable { id } => VirtualTarget::TextVariable {
                variable_id: id.clone(),
            },
            Address::Frame { .. }
            | Address::PageNumber { .. }
            | Address::Style { .. }
            | Address::Table { .. }
            | Address::Cell { .. } => return Ok(None),
            Address::Plugin { plugin_id, .. } => {
                return Err(format!(
                    "{a} is a {plugin_id} object, not a core one — plugin objects are set \
                     through the host's object registry, not the engine"
                ))
            }
            Address::Handle { name } => {
                return Err(format!(
                    "$h:{name} is a batch handle with nothing bound — a handle resolves only \
                     inside the batch that bound it"
                ))
            }
        }))
    }
}
