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

//! `NodeId`, the address of a node.

use super::*;

/// Stable identifier for a scene-graph node. The string payload is the
/// IDML `Self` attribute (e.g. `"TextFrame/u14"`) — stable for the
/// lifetime of the document. Operations reference nodes by ID, never
/// by path or index, so an Op generated on one client applies
/// meaningfully on another even after the tree has shuffled.
///
/// Variants today cover the page-item kinds the inspector mutates plus
/// the structural containers an `InsertNode`/`MoveNode` Op can target
/// as a parent.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(tag = "kind", content = "id")]
pub enum NodeId {
    // Page items.
    TextFrame(String),
    Rectangle(String),
    Oval(String),
    Polygon(String),
    GraphicLine(String),
    Group(String),
    /// Engine ADR 1039 — a symbol instance (`Spread::instances`).
    Instance(String),
    // Structural parents — addressable so InsertNode / MoveNode can
    // name where a node lands.
    Spread(String),
    Page(String),
    /// S-03 — a `<Story>` addressed by its IDML `Self`. The only
    /// structural parent an `InsertNode { node: NodeSpec::Table }`
    /// targets: a table lives INSIDE a story (it hangs off
    /// `Paragraph::table`), not on a spread. Unlike the page-item
    /// kinds, a story is never itself inserted/removed by these ops —
    /// it is purely the create-target container for `NodeSpec::Table`.
    Story(String),
    /// Track M — `<Layer>` defined in the `designmap.xml`. The
    /// associated `String` is the layer's IDML `Self` id.
    Layer(String),
    /// SDK Phase 3 — a half-open `[start, end)` character range inside
    /// a Story. The address Character / Paragraph `PropertyPath`s
    /// operate against: a `SetProperty { node: StoryRange, path:
    /// CharacterFontSize, value: Length(Some(12.0)) }` writes 12pt
    /// to every `CharacterRun` covered by the range, splitting runs
    /// at the boundaries when needed. Offsets are character indices
    /// in the story (IDML's native convention — matches the
    /// `<CharacterStyleRange>` / `<ParagraphStyleRange>` serialization).
    /// Paragraph paths round the addressed range to paragraph
    /// boundaries (paragraphs are atomic in IDML) before applying.
    StoryRange {
        story_id: String,
        start: u32,
        end: u32,
        /// Engine ADR 1098 — the cell qualifier. `None` (absent on the
        /// wire) ⇒ `[start, end)` is a range of the story's BODY; `Some` ⇒
        /// a cell-local range of the named table cell's own paragraphs,
        /// as `ApplyStyle.cell` and `InsertText.cell` address it. A cell's
        /// text takes direct character and paragraph properties through it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cell: Option<CellAddr>,
        /// Engine ADR 1098, amendment — the paragraph a CARET names.
        /// `Some(i)` with `start == end` makes a paragraph path write
        /// exactly paragraph `i` of the stream (the body, or `cell`'s own),
        /// as `ApplyStyle.paragraph` (v65) does: consecutive empty
        /// paragraphs share one contiguous offset, and a table's own
        /// paragraph has none. Ignored on a range and by character paths.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        paragraph: Option<u32>,
    },
    /// W3.A1 — a `<Table>` nested inside a story paragraph. Tables are
    /// NOT in the story's character/run space (they hang off
    /// `Paragraph::table`), so they're addressed by `(story_id,
    /// table_id)` rather than a story offset. `table_id` is the table's
    /// IDML `Self`. The `Table*` `PropertyPath`s (e.g.
    /// `AppliedTableStyle`) and the table-structure Operations
    /// (`SetRowHeight`, `InsertTableRow`, …) target this variant.
    Table {
        story_id: String,
        table_id: String,
    },
    /// W3.A1 — one cell of a table, addressed by its zero-indexed
    /// `(row, col)` (IDML serialises cell `Name="col:row"`; we expose
    /// the row-major `(row, col)` order designers think in). Cell-scoped
    /// scalar `PropertyPath`s (`CellFillColor`, `CellInsets*`,
    /// `CellVerticalJustification`, `AppliedCellStyle`) write here — the
    /// index rides the NodeId so the fieldless `PropertyPath` enum stays
    /// payload-free.
    TableCell {
        story_id: String,
        table_id: String,
        row: u32,
        col: u32,
    },
    /// ADR 132 — the document itself (its `<DocumentPreference>`). The
    /// string is unused and empty; it keeps the `{ kind, id }` shape.
    Document(String),
    /// ADR 132 — a `<TextVariable>` by its self id.
    TextVariable(String),
}

impl NodeId {
    /// Returns the IDML `Self` string identifying the **container**
    /// of this node — the story id for `StoryRange`, the page-item
    /// or layer self_id otherwise. Range bounds are carried as
    /// metadata on the variant itself; callers needing them should
    /// match on the variant.
    pub fn self_id(&self) -> &str {
        match self {
            NodeId::TextFrame(s)
            | NodeId::Rectangle(s)
            | NodeId::Oval(s)
            | NodeId::Polygon(s)
            | NodeId::GraphicLine(s)
            | NodeId::Group(s)
            | NodeId::Instance(s)
            | NodeId::Spread(s)
            | NodeId::Page(s)
            | NodeId::Story(s)
            | NodeId::Layer(s)
            | NodeId::Document(s)
            | NodeId::TextVariable(s) => s,
            NodeId::StoryRange { story_id, .. } => story_id,
            // The story is the container that owns the table; table /
            // cell ids are carried as metadata on the variant.
            NodeId::Table { story_id, .. } | NodeId::TableCell { story_id, .. } => story_id,
        }
    }

    pub fn kind(&self) -> &'static str {
        match self {
            NodeId::TextFrame(_) => "TextFrame",
            NodeId::Rectangle(_) => "Rectangle",
            NodeId::Oval(_) => "Oval",
            NodeId::Polygon(_) => "Polygon",
            NodeId::GraphicLine(_) => "GraphicLine",
            NodeId::Group(_) => "Group",
            NodeId::Instance(_) => "Instance",
            NodeId::Spread(_) => "Spread",
            NodeId::Page(_) => "Page",
            NodeId::Story(_) => "Story",
            NodeId::Layer(_) => "Layer",
            NodeId::Document(_) => "Document",
            NodeId::TextVariable(_) => "TextVariable",
            NodeId::StoryRange { .. } => "StoryRange",
            NodeId::Table { .. } => "Table",
            NodeId::TableCell { .. } => "TableCell",
        }
    }
}
