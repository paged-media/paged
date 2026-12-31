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

//! What a page item, a page and a table's cell are named by, and an element's
//! id as the rest of the engine reads it: the bare `Self` id, the address it
//! parses from and prints as, and its kind's label.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::Address;

#[derive(
    Debug,
    Default,
    Clone,
    Hash,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    serde::Serialize,
    serde::Deserialize,
    tsify_next::Tsify,
)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
pub struct PageId(pub String);

impl PageId {
    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn synthetic(spread_idx: usize, local_idx: usize) -> Self {
        Self(format!("page-{spread_idx}-{local_idx}"))
    }
}

impl std::fmt::Display for PageId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

/// Element address the user can select OR a `SetElementProperty`
/// mutation can target. The first six variants are page items
/// (selection state holds these); `StoryRange` is the half-open
/// character range that character / paragraph property writes
/// address. Selection state today never holds `StoryRange` (the
/// text-side caret + range live in `ContentSelection`); the
/// variant exists so the apply layer can be reached via the
/// existing `Mutation::SetElementProperty` wire shape — see
/// the editor's client-SDK implementation plan §3c.1 (not published).
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(tag = "kind", content = "id", rename_all = "camelCase")]
pub enum ElementId {
    TextFrame(String),
    Rectangle(String),
    Oval(String),
    Polygon(String),
    GraphicLine(String),
    Group(String),
    /// Engine ADR 1039 — a symbol instance. Rides v78 as an additive
    /// enum member.
    Instance(String),
    /// SDK Phase 3 — addresses a half-open `[start, end)` character
    /// range inside a story for character / paragraph property
    /// writes. Maps to `paged_mutate::NodeId::StoryRange { ... }`.
    StoryRange {
        story_id: String,
        start: u32,
        end: u32,
        /// Engine ADR 1098 — the cell qualifier (rides v78, additive;
        /// absent ⇒ the story body). `Some` ⇒ `[start, end)` is a
        /// cell-local range of that table cell's own paragraphs, as
        /// `ApplyStyle.cell` addresses it: a cell's text takes direct
        /// character and paragraph properties through it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cell: Option<TextCellAddr>,
        /// Engine ADR 1098, amendment — the paragraph a caret names
        /// (`start == end`): a paragraph path writes and reads exactly
        /// paragraph `i` of the stream, as `applyStyle`'s `paragraph` (v65)
        /// styles it. Absent ⇒ the caret's offset decides, as before.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        paragraph: Option<u32>,
    },
    /// W3.A1 — a `<Table>` addressed by `(story_id, table_id)`. Maps to
    /// `paged_mutate::NodeId::Table`. Backs `AppliedTableStyle` writes
    /// and the table-structure Mutations.
    Table {
        story_id: String,
        table_id: String,
    },
    /// W3.A1 — a table cell addressed by `(story_id, table_id, row,
    /// col)`. Maps to `paged_mutate::NodeId::TableCell`. Backs the
    /// cell-scoped `SetElementProperty` writes (fill / insets / vertical
    /// justify / applied cell style).
    TableCell {
        story_id: String,
        table_id: String,
        row: u32,
        col: u32,
    },
}

/// W1.13 — cell qualifier for a content address that points INTO a
/// table cell rather than the story's main paragraph flow.
///
/// ## The two-stream addressing model
///
/// Table-cell text is stored out of band on `Table.cells[].paragraphs`
/// (see `idml_import`), disjoint from `Story.paragraphs`. So a content
/// address needs to say *which* paragraph stream its byte offsets index:
///
/// - `ContentSelection.cell == None` — offsets are story-local bytes
///   over `story.paragraphs` (the body flow). Unchanged from before.
/// - `ContentSelection.cell == Some(addr)` — offsets are CELL-LOCAL
///   bytes over `cell.paragraphs`, under the same story-offset contract
///   (run bytes + one synthetic `\n` per inter-paragraph boundary,
///   counted within the cell). The owning story is still `story_id`;
///   `addr` picks the cell within that story's table.
///
/// `table_id` / `row` / `col` are the SAME identifiers the hit-test
/// surface emits (`HitResult.table_context` / `TableHitContext`) and
/// that the renderer stamps onto cell `LineLayout`s
/// (`paged_renderer::CellAddr`), so a hit that lands in a cell hands
/// back exactly the qualifier the caret/edit address needs — no second
/// query.
///
/// ## Why a qualifier and not a re-numbered flat offset
///
/// The alternative — fold cells into one flat story-offset space via a
/// reserved high-bit/region scheme — was rejected: it makes
/// `shift_for_insert`/`shift_for_delete`, undo inverse offsets, and the
/// existing body-only consumers (BreakRecord, the A/B harness, every
/// `RequestWordBounds`/`RequestLineBounds` caller) all have to learn the
/// encoding, and a single arithmetic slip silently routes an edit into
/// the wrong cell. The qualifier keeps body addressing byte-identical
/// (the field defaults to `None` and is `#[serde(default)]`, so it
/// rides v35 additively — old senders omit it) and makes "which stream"
/// an explicit, type-checked decision. Undo is trivially correct
/// because the inverse op carries the same `cell` qualifier.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TextCellAddr {
    /// `<Table Self="...">` id within `story_id`.
    pub table_id: String,
    /// Template row (0-based); span-origin row for spanned cells.
    pub row: u32,
    /// Column (0-based); span-origin column for spanned cells.
    pub col: u32,
}

impl ElementId {
    /// The bare `Self` id, regardless of kind. Useful when matching
    /// against parser/scene structures that only expose the string.
    /// For `StoryRange` this returns the story id; callers needing
    /// the range bounds should match on the variant.
    pub fn raw_id(&self) -> &str {
        match self {
            ElementId::TextFrame(id)
            | ElementId::Rectangle(id)
            | ElementId::Oval(id)
            | ElementId::Polygon(id)
            | ElementId::GraphicLine(id)
            | ElementId::Group(id)
            | ElementId::Instance(id) => id,
            ElementId::StoryRange { story_id, .. } => story_id,
            // The story is the container; table / cell ids ride the
            // variant. `raw_id` returns the story for table addresses
            // (callers needing the table / cell coords match on the
            // variant) — consistent with `StoryRange`.
            ElementId::Table { story_id, .. } | ElementId::TableCell { story_id, .. } => story_id,
        }
    }

    /// Parse an address (ADR 131, see [`Address`]) and keep it when it
    /// names an `ElementId` without needing a document: the six page-item
    /// forms (`textFrame:<id>`, `rectangle:<id>` — alias `rect:`, `oval:`,
    /// `polygon:`, `graphicLine:`, `group:`; also master-scoped) and
    /// `storyRange:<storyId>@<start>..<end>` (alias `story:…@…`).
    ///
    /// The grammar itself lives in [`Address::parse`], so this, the Boa
    /// bridge, the CLI and the catalog cannot disagree about it. A table
    /// or cell address (`table:<id>`, `cell:<id>/<r>,<c>`) needs the
    /// document to find its story and is resolved by the query module,
    /// not here; `frame:<id>` likewise needs the document for its kind.
    ///
    /// `None` on anything else — this is user input, so a bad address
    /// is an answer, never a panic.
    pub fn parse(s: &str) -> Option<Self> {
        Address::parse(s).ok()?.to_element_id()
    }

    /// The canonical address string ([`Address`]'s `Display`). Always
    /// `Some` since ADR 131 gave table and cell a form; the `Option` is
    /// kept so no call site moves. A table or cell address drops the
    /// story (the table `Self` is unique per document), so it parses back
    /// through a document's resolver, not through [`ElementId::parse`].
    pub fn to_address(&self) -> Option<String> {
        Some(Address::from(self.clone()).to_string())
    }

    /// What a person calls it, for a message: "text frame", "line".
    pub fn noun(&self) -> &'static str {
        match self {
            ElementId::TextFrame(_) => "text frame",
            ElementId::Rectangle(_) => "rectangle",
            ElementId::Oval(_) => "ellipse",
            ElementId::Polygon(_) => "path",
            ElementId::GraphicLine(_) => "line",
            ElementId::Group(_) => "group",
            ElementId::Instance(_) => "instance",
            ElementId::StoryRange { .. } => "text",
            ElementId::Table { .. } => "table",
            ElementId::TableCell { .. } => "table cell",
        }
    }

    /// Short human-readable kind label used by the Inspector panel
    /// and scene tree. Matches the IDML element name conventionally
    /// shown to designers.
    pub fn kind_label(&self) -> &'static str {
        match self {
            ElementId::TextFrame(_) => "TextFrame",
            ElementId::Rectangle(_) => "Rectangle",
            ElementId::Oval(_) => "Oval",
            ElementId::Polygon(_) => "Polygon",
            ElementId::GraphicLine(_) => "GraphicLine",
            ElementId::Group(_) => "Group",
            ElementId::Instance(_) => "Instance",
            ElementId::StoryRange { .. } => "StoryRange",
            ElementId::Table { .. } => "Table",
            ElementId::TableCell { .. } => "TableCell",
        }
    }
}
