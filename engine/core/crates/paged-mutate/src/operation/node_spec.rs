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

//! `NodeSpec`, what an `InsertNode` builds, and the payloads that place, group and order nodes.

use super::*;

/// Description of a node about to be inserted. The per-kind variants
/// carry what a CREATION names — geometry, the fill/stroke triple, the
/// path tables, a transform — and everything else takes its default.
///
/// They used to double as what `RemoveNode` captured for its inverse,
/// which is how a delete → undo brought back a bare frame: opacity,
/// effects, corners, a placed image, every field outside this short
/// list re-defaulted (RFI C-75; the transform had been added for the
/// same reason one field at a time). A removed node is now captured
/// WHOLE, as [`NodeSpec::Captured`], and these variants describe new
/// nodes only.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum NodeSpec {
    TextFrame {
        self_id: String,
        bounds: [f32; 4],
        #[serde(default)]
        fill_color: Option<String>,
        #[serde(default)]
        stroke_color: Option<String>,
        #[serde(default)]
        stroke_weight: Option<f32>,
        /// 6-element affine `[a b c d tx ty]` — preserved across
        /// RemoveNode → undo so the frame re-inserts in place.
        #[serde(default)]
        item_transform: Option<[f32; 6]>,
        /// `ParentStory` id. `Some(id)` naming a story the document does
        /// NOT yet have ⇒ the apply layer MINTS an empty story under
        /// that id and attaches it — every text frame carries a story,
        /// InDesign's model (a fresh frame used to carry none, so
        /// `hitTest` answered `storyId: null` and no caller could ever
        /// pour text into it — found live by the sheets K-1 e2e). The
        /// canvas layer supplies the fresh id on `insertTextFrame`.
        /// `Some(id)` naming an EXISTING story ⇒ attach to it, which is
        /// how the RemoveNode-built spec makes undo of a delete
        /// REATTACH the original. `None` ⇒ no story at all; that is the
        /// shape the internal helpers use for synthetic frames, not a
        /// mint request.
        ///
        /// (This doc used to say `None` triggered the mint. It never
        /// did — `apply_insert_node` only mints under `Some`.)
        #[serde(default)]
        parent_story: Option<String>,
    },
    Rectangle {
        self_id: String,
        bounds: [f32; 4],
        #[serde(default)]
        fill_color: Option<String>,
        #[serde(default)]
        stroke_color: Option<String>,
        #[serde(default)]
        stroke_weight: Option<f32>,
        /// 6-element affine `[a b c d tx ty]` — preserved across
        /// RemoveNode → undo so the frame re-inserts in place.
        #[serde(default)]
        item_transform: Option<[f32; 6]>,
    },
    /// W0.5 — an ellipse (`<Oval>`). Mirrors `Rectangle`'s spec arm:
    /// bounds + the same fill/stroke triple + an optional
    /// `item_transform` so RemoveNode → undo re-inserts byte-identically.
    /// The Ellipse tool's only structural difference from Rectangle is
    /// the kind vec it lands in (`Spread::ovals`) and how the renderer
    /// fills the bounds (an ellipse rather than a rect).
    Oval {
        self_id: String,
        bounds: [f32; 4],
        #[serde(default)]
        fill_color: Option<String>,
        #[serde(default)]
        stroke_color: Option<String>,
        #[serde(default)]
        stroke_weight: Option<f32>,
        #[serde(default)]
        item_transform: Option<[f32; 6]>,
    },
    /// Editor-ops — a graphic line. `anchors` carries the explicit
    /// path (two corner anchors for the Line tool; possibly more for
    /// captured lines) in spread coordinates with an identity
    /// `item_transform`; empty anchors fall back to the renderer's
    /// bounds-diagonal. `bounds` is the anchors' bounding box (used
    /// for hit-testing / selection chrome).
    GraphicLine {
        self_id: String,
        bounds: [f32; 4],
        #[serde(default)]
        anchors: Vec<PathAnchorSpec>,
        #[serde(default)]
        subpath_starts: Vec<usize>,
        #[serde(default)]
        subpath_open: Vec<bool>,
        #[serde(default)]
        stroke_color: Option<String>,
        #[serde(default)]
        stroke_weight: Option<f32>,
        /// Captured-node transform (RemoveNode → undo). New Line-tool
        /// creations pass `None` (anchors are already spread-space).
        #[serde(default)]
        item_transform: Option<[f32; 6]>,
    },
    /// Editor-ops — a polygon (the Pencil/freehand and captured-path
    /// kind). Carries the full path tables so `RemoveNode` → undo
    /// round-trips compound/open paths byte-identically.
    Polygon {
        self_id: String,
        bounds: [f32; 4],
        #[serde(default)]
        anchors: Vec<PathAnchorSpec>,
        #[serde(default)]
        subpath_starts: Vec<usize>,
        #[serde(default)]
        subpath_open: Vec<bool>,
        #[serde(default)]
        fill_color: Option<String>,
        #[serde(default)]
        stroke_color: Option<String>,
        #[serde(default)]
        stroke_weight: Option<f32>,
        /// Captured-node transform (RemoveNode → undo). Freehand
        /// creations pass `None`.
        #[serde(default)]
        item_transform: Option<[f32; 6]>,
    },
    /// Phase H — deep-clone the `source` node into a new node with
    /// `self_id`, shifting its bounds (or its item_transform's tx/ty
    /// for rotated frames) by `(dx, dy)`. The clone preserves every
    /// other field — fill, stroke, image link/bytes, item transform,
    /// the inner `image_item_transform`, etc. — so the duplicate
    /// looks identical to the original at the new position. Used by
    /// the canvas's Alt-drag-to-duplicate gesture; never serialised
    /// from a script.
    ///
    /// Track K — `destination_spread_id` lets the apply layer route
    /// the clone to a different spread than the source's. When
    /// `Some`, `dx`/`dy` are still world-space pointer deltas; the
    /// apply path additionally corrects for the source-vs-destination
    /// spread-origin offset so the inserted clone lands at the right
    /// page-local position on the destination. `None` preserves the
    /// Phase H.4 behaviour (clone into source's spread).
    CloneTranslate {
        self_id: String,
        source: NodeId,
        dx: f32,
        dy: f32,
        #[serde(default)]
        destination_spread_id: Option<String>,
    },
    /// C-75 — a page item captured WHOLE: what `RemoveNode` (and
    /// `MoveNode`) hand their inverse, so re-insertion restores the node
    /// that was removed rather than a re-derivation of it. `node` says
    /// which kind and id; `json` is that kind's model struct
    /// (`TextFrame`, `Rectangle`, `Oval`, `GraphicLine`, `Polygon`)
    /// serialised as it stood, beside the rows of the spread's side maps
    /// that are keyed by the item's id (its labels — the plugin-metadata
    /// carrier — and its image metadata), which leave the spread with
    /// the item and return with it. Because the struct itself is
    /// captured, a field the model gains later is covered here without
    /// anyone remembering to list it.
    ///
    /// `image_bytes` rides beside the JSON rather than inside it: an
    /// inline image is megabytes, and as a JSON number array it would be
    /// four times that, re-encoded on every delete.
    ///
    /// Inverse-only. A caller creating a node uses the variants above.
    Captured {
        node: NodeId,
        json: String,
        #[serde(default)]
        #[tsify(type = "number[] | null")]
        image_bytes: Option<bytes::Bytes>,
    },
    /// S-03 — a `<Table>` created inside a story (parent
    /// `NodeId::Story`). Unlike the frame arms there is NO
    /// `item_transform`: a table is in-story content (it hangs off
    /// `Paragraph::table`), not a page item with its own affine. The
    /// apply layer builds a `paged_model::Table` of `rows × cols` empty
    /// `TableCell`s (coordinate `Name="col:row"`, wearing InDesign's
    /// new-table edges), sets the header / footer band counts, and
    /// applies the per-column / per-row sizing.
    /// `column_widths` / `row_heights` are pt; a short / empty vec leaves
    /// the trailing lines unsized (`SingleColumnWidth` / `SingleRowHeight`
    /// `None`). `self_id` becomes the table's IDML `Self` (the table_id).
    Table {
        self_id: String,
        rows: u32,
        cols: u32,
        #[serde(default)]
        header_rows: u32,
        #[serde(default)]
        footer_rows: u32,
        #[serde(default)]
        column_widths: Vec<f32>,
        #[serde(default)]
        row_heights: Vec<f32>,
        /// Engine ADR 1050 — the cell the table goes into (a nested
        /// table); `None`: the story's end, as before.
        #[serde(default)]
        cell: Option<CellAddr>,
        /// Engine ADR 1050 — with `cell`: the cell paragraph the table
        /// takes when it is empty, else a new paragraph inserted there.
        /// `None`: the cell's last paragraph when empty, else a new one at
        /// its end.
        #[serde(default)]
        cell_paragraph: Option<u32>,
        /// Engine ADR 1025 — lay the table out by Word's rules.
        #[serde(default)]
        word: Option<WordTableSpec>,
    },
}

impl NodeSpec {
    /// The `NodeId` this spec will own once inserted.
    ///
    /// For the page-item kinds (frames, shapes, clone) the id is fully
    /// determined by the spec. For `NodeSpec::Table` the id is NOT — a
    /// table NodeId also needs the parent story id, which the spec
    /// alone doesn't carry. Callers that need a table's full
    /// `NodeId::Table` use [`NodeSpec::node_id_in_story`] with the
    /// parent story; this bare accessor returns a placeholder
    /// `NodeId::Table` whose `story_id` is empty (the apply layer never
    /// routes a Table insert through the generic `invert_insert_node`
    /// path — it builds the inverse from the parent story directly).
    pub fn node_id(&self) -> NodeId {
        match self {
            NodeSpec::TextFrame { self_id, .. } => NodeId::TextFrame(self_id.clone()),
            NodeSpec::Rectangle { self_id, .. } => NodeId::Rectangle(self_id.clone()),
            NodeSpec::Oval { self_id, .. } => NodeId::Oval(self_id.clone()),
            NodeSpec::GraphicLine { self_id, .. } => NodeId::GraphicLine(self_id.clone()),
            NodeSpec::Polygon { self_id, .. } => NodeId::Polygon(self_id.clone()),
            NodeSpec::Captured { node, .. } => node.clone(),
            NodeSpec::Table { self_id, .. } => NodeId::Table {
                story_id: String::new(),
                table_id: self_id.clone(),
            },
            NodeSpec::CloneTranslate {
                self_id, source, ..
            } => match source {
                NodeId::TextFrame(_) => NodeId::TextFrame(self_id.clone()),
                NodeId::Rectangle(_) => NodeId::Rectangle(self_id.clone()),
                // Other shape kinds aren't supported yet — apply.rs
                // raises UnsupportedProperty on them.
                _ => source.clone(),
            },
        }
    }

    /// S-03 — the full `NodeId::Table { story_id, table_id }` a
    /// `NodeSpec::Table` owns once inserted into `story_id`. Returns the
    /// bare [`NodeSpec::node_id`] for every non-table spec (they don't
    /// nest in a story).
    pub fn node_id_in_story(&self, story_id: &str) -> NodeId {
        match self {
            NodeSpec::Table { self_id, .. } => NodeId::Table {
                story_id: story_id.to_string(),
                table_id: self_id.clone(),
            },
            other => other.node_id(),
        }
    }

    /// S-03 — build a `paged_model::Table` of `rows × cols` empty cells
    /// from a `NodeSpec::Table`. Cells are keyed `Name="col:row"` (the
    /// IDML convention, column-major document order) and carry
    /// InDesign's new-table edges. Header / footer band counts and
    /// per-line sizing are honoured; the body row count is the rows not
    /// covered by a band. Panics if called on a non-table spec (apply
    /// only calls it inside the Table arm).
    pub fn to_parse_table(&self) -> paged_model::Table {
        let NodeSpec::Table {
            self_id,
            rows,
            cols,
            header_rows,
            footer_rows,
            column_widths,
            row_heights,
            word,
            ..
        } = self
        else {
            unreachable!("to_parse_table called on a non-Table NodeSpec");
        };
        let rows = *rows;
        let cols = *cols;
        // Bands can't exceed the row count; the body absorbs the rest.
        let header = (*header_rows).min(rows);
        let footer = (*footer_rows).min(rows.saturating_sub(header));
        let body = rows.saturating_sub(header).saturating_sub(footer);

        let parse_rows: Vec<paged_model::TableRow> = (0..rows)
            .map(|r| paged_model::TableRow {
                name: Some(r.to_string()),
                single_row_height: row_heights.get(r as usize).copied(),
                ..Default::default()
            })
            .collect();
        let parse_columns: Vec<paged_model::TableColumn> = (0..cols)
            .map(|c| paged_model::TableColumn {
                name: Some(c.to_string()),
                single_column_width: column_widths.get(c as usize).copied(),
                ..Default::default()
            })
            .collect();
        // Column-major document order: all cells in column 0, then 1, ….
        // Each cell carries InDesign's new-table edges explicitly — see
        // `new_table_cell`. Minted bare, a table was a fully-formed grid
        // with real row heights and column widths that painted nothing:
        // no content, no fills, and per-edge strokes the renderer reads
        // as absent rather than as inherited.
        let mut cells: Vec<paged_model::TableCell> = Vec::with_capacity((rows * cols) as usize);
        for c in 0..cols {
            for r in 0..rows {
                cells.push(crate::apply::new_table_cell(c, r));
            }
        }
        paged_model::Table {
            word: word.as_ref().map(WordTableSpec::to_model),
            self_id: Some(self_id.clone()),
            header_row_count: header,
            footer_row_count: footer,
            body_row_count: body,
            column_count: cols,
            rows: parse_rows,
            columns: parse_columns,
            cells,
            ..Default::default()
        }
    }
}

/// B-04 — creation spec for a page-item group. Members are NodeIds
/// of page items: leaf shapes OR (v2 / W1.20) existing `Group`s, so
/// `createGroup` can nest a group-of-groups. The apply layer resolves
/// them to `FrameRef`s, orders them by current document order, and
/// performs the `frames_in_order` surgery so z-order is provably
/// unchanged (the new group takes the slot of its topmost member —
/// the InDesign semantic, identical to the flat v1 rule). `self_id`
/// follows the page-item `u<hex>` convention (minted when absent;
/// echoed resolved in the applied op so the wire reports `createdId`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GroupSpec {
    #[serde(default)]
    pub self_id: Option<String>,
    pub members: Vec<NodeId>,
    /// W1.20 inverse-only — when the group being (re)created is NESTED
    /// inside a parent group, this carries `(parent_group_id,
    /// index_in_parent_members)` so `apply_create_group` re-nests it
    /// into the parent's `members` at the exact slot (rather than the
    /// default top-level `frames_in_order` placement). Wire callers
    /// creating a fresh top-level group omit it; it is filled by the
    /// `DissolveGroup` inverse so undo of a nested ungroup restores the
    /// parent→child link bytewise. `members` is likewise the captured
    /// `Group`'s own member NodeIds, so the group's transform + member
    /// order survive the round-trip.
    #[serde(default)]
    pub parent: Option<NestedParent>,
    /// W1.20 inverse-only — the group's own `ItemTransform` to restore
    /// on re-creation (a nested group carries its own transform, which
    /// a fresh top-level create never has). `None` ⇒ identity.
    #[serde(default)]
    pub item_transform: Option<[f32; 6]>,
    /// C-63 inverse-only — the group's own `<BlendingSetting Opacity>`
    /// to restore on re-creation. Group opacity became settable
    /// (`FrameOpacity` on a `NodeId::Group`), and ungrouping drops the
    /// wrapper that carried it; without this an undo of that ungroup
    /// brought the group back fully opaque. A fresh create omits it.
    #[serde(default)]
    pub opacity: Option<f32>,
    /// C-63 inverse-only — the group's own `<BlendingSetting
    /// BlendMode>`; see [`GroupSpec::opacity`].
    #[serde(default)]
    pub blend_mode: Option<String>,
    /// Engine ADR 1010 — make the group a CLIP GROUP (Illustrator's
    /// Make Clipping Mask): the top-most member clips the others and is
    /// not painted itself. The top-most member must be a Rectangle, Oval
    /// or Polygon that hosts no pasted-in content; anything else is
    /// refused. Also what the `DissolveGroup` inverse carries, so undo of
    /// an ungroup brings the clip back.
    #[serde(default)]
    pub clip: bool,
}

/// W1.20 — `(parent_group_id, index_within_parent_members)` carried by
/// a `GroupSpec` when a group must be (re)created nested inside another
/// group rather than at the spread's top level. Inverse-only.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct NestedParent {
    pub group_id: String,
    pub index: u32,
}

/// v59 — where [`Operation::ReorderNode`] puts its target inside the
/// sibling list it already belongs to.
///
/// **Both forms deliberately ship.** The four RELATIVE verbs are what a
/// UI and a plugin can actually express: they are read-modify-write
/// against whatever the list happens to be at apply time, so a
/// concurrent insert or delete between "the caller read the order" and
/// "the engine applied the op" cannot silently restack the wrong item —
/// there is no stale index to be wrong. They map 1:1 onto the Arrange
/// menu every DTP app ships (Illustrator's Object ▸ Arrange, InDesign's
/// Object ▸ Arrange, PowerPoint's Bring Forward…).
///
/// [`ZOrderTarget::Index`] is the absolute form, and it is what makes
/// the inverse EXACT: the apply layer records the slot the node came
/// from and hands back `Index(that slot)`. It is also the honest way to
/// express "restore this exact order" for a drag in a layers panel.
/// Because an absolute index CAN go stale, an out-of-range `Index` is
/// rejected loudly (`OperationError::InvalidPosition`) instead of being
/// clamped — a caller working from a stale model should hear about it.
///
/// Serialised externally-tagged (the [`FieldKind`] convention):
/// `"front"` / `"back"` / `"forward"` / `"backward"` / `{"index": 3}`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum ZOrderTarget {
    /// Bring to front — the last slot, painted over everything else.
    Front,
    /// Send to back — slot 0, painted first.
    Back,
    /// Bring forward one slot. Already frontmost ⇒ a successful no-op
    /// (Illustrator's behaviour), whose inverse is still exact.
    Forward,
    /// Send backward one slot. Already backmost ⇒ a successful no-op.
    Backward,
    /// The node's FINAL slot in the resulting list, 0 = backmost.
    /// Out of range is an error, never a clamp.
    Index(usize),
}

/// W0.5 — wire mirror of `paged_model::GuideOrientation`
/// (which is `Deserialize` but lives in the parse crate; kept here so
/// the operation wire type doesn't depend on the parser's
/// serialization shape).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum GuideOrientationSpec {
    Vertical,
    Horizontal,
}

impl GuideOrientationSpec {
    pub fn to_parse(self) -> paged_model::GuideOrientation {
        match self {
            GuideOrientationSpec::Vertical => paged_model::GuideOrientation::Vertical,
            GuideOrientationSpec::Horizontal => paged_model::GuideOrientation::Horizontal,
        }
    }
    pub fn from_parse(o: paged_model::GuideOrientation) -> Self {
        match o {
            paged_model::GuideOrientation::Vertical => GuideOrientationSpec::Vertical,
            paged_model::GuideOrientation::Horizontal => GuideOrientationSpec::Horizontal,
        }
    }
}

/// A spread's place in the document: its id and transform.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct SpreadPlacement {
    pub self_id: String,
    #[serde(default)]
    pub item_transform: Option<[f32; 6]>,
}
