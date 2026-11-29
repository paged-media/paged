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

//! Payloads of the table operations: the restore mirrors of a removed line, cell addresses, Word table widths.

use super::*;

/// W3.A1 — `Deserialize`-able mirror of a `paged_model::TableCell`'s
/// structure and style (spans, insets, fill, per-edge strokes, applied
/// style, vertical justification), as the `DeleteTable{Row,Column}`
/// restore blob first carried a cell. It leaves out the cell's id and
/// its `paragraphs`, so a restore from it alone returns an empty cell;
/// the blob now carries the whole cell beside it
/// ([`RemovedTableLine::whole_cells`]) and this mirror decodes the blobs
/// written before that.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TableCellSpec {
    pub name: Option<String>,
    pub row_span: u32,
    pub column_span: u32,
    pub text_top_inset: f32,
    pub text_left_inset: f32,
    pub text_bottom_inset: f32,
    pub text_right_inset: f32,
    pub applied_cell_style: Option<String>,
    pub fill_color: Option<String>,
    pub vertical_justification: Option<String>,
    /// Per-edge strokes. Added when the row / column inserts started
    /// minting cells that DECLARE their edges (see
    /// `path_topology::new_table_cell`): without these the inverse of a
    /// delete handed back a cell whose gridlines had silently gone.
    /// `#[serde(default)]` so a blob written before they existed still
    /// decodes.
    #[serde(default)]
    pub top_edge_stroke_color: Option<String>,
    #[serde(default)]
    pub top_edge_stroke_weight: Option<f32>,
    #[serde(default)]
    pub top_edge_stroke_tint: Option<f32>,
    #[serde(default)]
    pub bottom_edge_stroke_color: Option<String>,
    #[serde(default)]
    pub bottom_edge_stroke_weight: Option<f32>,
    #[serde(default)]
    pub bottom_edge_stroke_tint: Option<f32>,
    #[serde(default)]
    pub left_edge_stroke_color: Option<String>,
    #[serde(default)]
    pub left_edge_stroke_weight: Option<f32>,
    #[serde(default)]
    pub left_edge_stroke_tint: Option<f32>,
    #[serde(default)]
    pub right_edge_stroke_color: Option<String>,
    #[serde(default)]
    pub right_edge_stroke_weight: Option<f32>,
    #[serde(default)]
    pub right_edge_stroke_tint: Option<f32>,
}

impl TableCellSpec {
    pub fn from_parse(c: &paged_model::TableCell) -> Self {
        Self {
            name: c.name.clone(),
            row_span: c.row_span,
            column_span: c.column_span,
            text_top_inset: c.text_top_inset,
            text_left_inset: c.text_left_inset,
            text_bottom_inset: c.text_bottom_inset,
            text_right_inset: c.text_right_inset,
            applied_cell_style: c.applied_cell_style.clone(),
            fill_color: c.fill_color.clone(),
            vertical_justification: c.vertical_justification.clone(),
            top_edge_stroke_color: c.top_edge_stroke_color.clone(),
            top_edge_stroke_weight: c.top_edge_stroke_weight,
            top_edge_stroke_tint: c.top_edge_stroke_tint,
            bottom_edge_stroke_color: c.bottom_edge_stroke_color.clone(),
            bottom_edge_stroke_weight: c.bottom_edge_stroke_weight,
            bottom_edge_stroke_tint: c.bottom_edge_stroke_tint,
            left_edge_stroke_color: c.left_edge_stroke_color.clone(),
            left_edge_stroke_weight: c.left_edge_stroke_weight,
            left_edge_stroke_tint: c.left_edge_stroke_tint,
            right_edge_stroke_color: c.right_edge_stroke_color.clone(),
            right_edge_stroke_weight: c.right_edge_stroke_weight,
            right_edge_stroke_tint: c.right_edge_stroke_tint,
        }
    }
    pub fn to_parse(&self) -> paged_model::TableCell {
        paged_model::TableCell {
            name: self.name.clone(),
            row_span: self.row_span.max(1),
            column_span: self.column_span.max(1),
            text_top_inset: self.text_top_inset,
            text_left_inset: self.text_left_inset,
            text_bottom_inset: self.text_bottom_inset,
            text_right_inset: self.text_right_inset,
            applied_cell_style: self.applied_cell_style.clone(),
            fill_color: self.fill_color.clone(),
            vertical_justification: self.vertical_justification.clone(),
            top_edge_stroke_color: self.top_edge_stroke_color.clone(),
            top_edge_stroke_weight: self.top_edge_stroke_weight,
            top_edge_stroke_tint: self.top_edge_stroke_tint,
            bottom_edge_stroke_color: self.bottom_edge_stroke_color.clone(),
            bottom_edge_stroke_weight: self.bottom_edge_stroke_weight,
            bottom_edge_stroke_tint: self.bottom_edge_stroke_tint,
            left_edge_stroke_color: self.left_edge_stroke_color.clone(),
            left_edge_stroke_weight: self.left_edge_stroke_weight,
            left_edge_stroke_tint: self.left_edge_stroke_tint,
            right_edge_stroke_color: self.right_edge_stroke_color.clone(),
            right_edge_stroke_weight: self.right_edge_stroke_weight,
            right_edge_stroke_tint: self.right_edge_stroke_tint,
            ..Default::default()
        }
    }
}

/// W3.A1 — `Deserialize`-able mirror of a `paged_model::TableRow`'s
/// round-trippable fields, for the `DeleteTableRow` restore blob.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TableRowSpec {
    pub name: Option<String>,
    pub single_row_height: Option<f32>,
    pub minimum_height: Option<f32>,
    pub maximum_height: Option<f32>,
    /// `AutoGrow` / `KeepWithNextRow`, so undoing a row delete brings a
    /// fixed or kept row back as it was.
    #[serde(default)]
    pub auto_grow: Option<bool>,
    #[serde(default)]
    pub keep_with_next_row: Option<bool>,
}

impl TableRowSpec {
    pub fn from_parse(r: &paged_model::TableRow) -> Self {
        Self {
            name: r.name.clone(),
            single_row_height: r.single_row_height,
            minimum_height: r.minimum_height,
            maximum_height: r.maximum_height,
            auto_grow: r.auto_grow,
            keep_with_next_row: r.keep_with_next_row,
        }
    }
    pub fn to_parse(&self) -> paged_model::TableRow {
        paged_model::TableRow {
            name: self.name.clone(),
            single_row_height: self.single_row_height,
            minimum_height: self.minimum_height,
            maximum_height: self.maximum_height,
            auto_grow: self.auto_grow,
            keep_with_next_row: self.keep_with_next_row,
            ..Default::default()
        }
    }
}

/// W3.A1 — `Deserialize`-able mirror of a `paged_model::TableColumn`,
/// for the `DeleteTableColumn` restore blob.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TableColumnSpec {
    pub name: Option<String>,
    pub single_column_width: Option<f32>,
}

impl TableColumnSpec {
    pub fn from_parse(c: &paged_model::TableColumn) -> Self {
        Self {
            name: c.name.clone(),
            single_column_width: c.single_column_width,
        }
    }
    pub fn to_parse(&self) -> paged_model::TableColumn {
        paged_model::TableColumn {
            name: self.name.clone(),
            single_column_width: self.single_column_width,
            ..Default::default()
        }
    }
}

/// W3.A1 — the captured content of a removed table row or column. JSON-
/// encoded into the `restore` blob on `DeleteTable{Row,Column}`'s
/// inverse.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct RemovedTableLine {
    pub row: Option<TableRowSpec>,
    pub column: Option<TableColumnSpec>,
    pub cells: Vec<TableCellSpec>,
    /// Where each of `cells` stood in the table's cell list, ascending:
    /// the restore puts each one back at its index, so the table equals
    /// its before-state, order included (finding SCR-7). Empty in a blob
    /// written before it existed; the cells are then appended.
    #[serde(default)]
    pub positions: Vec<usize>,
    /// The removed row, column and cells as the model held them: cell
    /// text, ids and every attribute the specs above leave out. The
    /// restore reads these and falls back to the specs only for a blob
    /// written before they existed, so undoing a delete returns the
    /// table it found rather than empty cells.
    #[serde(default)]
    pub whole_row: Option<paged_model::TableRow>,
    #[serde(default)]
    pub whole_column: Option<paged_model::TableColumn>,
    #[serde(default)]
    pub whole_cells: Vec<paged_model::TableCell>,
}

impl RemovedTableLine {
    /// The capture of a removed row and the cells that stood in it.
    pub fn of_row(
        row: paged_model::TableRow,
        cells: Vec<paged_model::TableCell>,
        positions: Vec<usize>,
    ) -> Self {
        Self {
            whole_row: Some(row),
            whole_cells: cells,
            positions,
            ..Default::default()
        }
    }

    /// The capture of a removed column and the cells that stood in it.
    pub fn of_column(
        column: paged_model::TableColumn,
        cells: Vec<paged_model::TableCell>,
        positions: Vec<usize>,
    ) -> Self {
        Self {
            whole_column: Some(column),
            whole_cells: cells,
            positions,
            ..Default::default()
        }
    }

    /// The cells to put back: the whole ones, else the specs' rebuild.
    pub fn restored_cells(&self) -> Vec<paged_model::TableCell> {
        if self.whole_cells.is_empty() {
            self.cells.iter().map(TableCellSpec::to_parse).collect()
        } else {
            self.whole_cells.clone()
        }
    }

    /// The row to put back.
    pub fn restored_row(&self) -> paged_model::TableRow {
        self.whole_row
            .clone()
            .or_else(|| self.row.as_ref().map(TableRowSpec::to_parse))
            .unwrap_or_default()
    }

    /// The column to put back.
    pub fn restored_column(&self) -> paged_model::TableColumn {
        self.whole_column
            .clone()
            .or_else(|| self.column.as_ref().map(TableColumnSpec::to_parse))
            .unwrap_or_default()
    }
}

/// v55 — a table-cell address for cell-qualified range ops. Mirrors
/// `paged_canvas::selection::TextCellAddr` (which paged-mutate cannot depend on:
/// paged-canvas depends on THIS crate, not the other way round).
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct CellAddr {
    /// The hosting `<Table>`'s `Self` id.
    pub table_id: String,
    pub row: u32,
    pub col: u32,
}

/// Engine ADR 1025 — a preferred width as Word states it (`w:tblW`, `w:tcW`).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(tag = "unit", content = "value", rename_all = "camelCase")]
pub enum TableWidthSpec {
    Auto,
    /// pt.
    Points(f32),
    /// Percent of the room the table stands in (of the table, for a cell).
    Percent(f32),
}

impl TableWidthSpec {
    fn to_model(self) -> paged_model::TableWidth {
        match self {
            Self::Auto => paged_model::TableWidth::Auto,
            Self::Points(v) => paged_model::TableWidth::Points(v),
            Self::Percent(v) => paged_model::TableWidth::Percent(v),
        }
    }
}

/// Engine ADR 1025 — one cell's preferred width.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct CellWidthSpec {
    pub row: u32,
    pub col: u32,
    pub width: TableWidthSpec,
}

/// Engine ADR 1025 — a table laid out by Word's rules
/// (`paged_model::WordTableLayout` on the wire): rows split across frames
/// unless listed in `cant_split_rows`, columns autofit their content when
/// `autofit`, the table indented by `indent` pt.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct WordTableSpec {
    #[serde(default)]
    pub indent: f32,
    #[serde(default)]
    pub autofit: bool,
    #[serde(default)]
    pub width: Option<TableWidthSpec>,
    #[serde(default)]
    pub cell_widths: Vec<CellWidthSpec>,
    #[serde(default)]
    pub cant_split_rows: Vec<u32>,
}

impl WordTableSpec {
    /// The model's layout this spec describes.
    pub fn to_model(&self) -> paged_model::WordTableLayout {
        paged_model::WordTableLayout {
            indent: self.indent,
            autofit: self.autofit,
            width: self.width.map(TableWidthSpec::to_model),
            cell_widths: self
                .cell_widths
                .iter()
                .map(|c| paged_model::CellWidth {
                    row: c.row,
                    col: c.col,
                    width: c.width.to_model(),
                })
                .collect(),
            cant_split_rows: self.cant_split_rows.clone(),
        }
    }
}
