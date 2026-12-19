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

//! A table's shape (engine ADR 1390): its rows and columns, its header
//! and footer rows, and per cell its span, cell style and the properties
//! set on the cell itself.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::model::CanvasModel;

/// `LookupQuery::Table`'s answer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TableFacts {
    pub table_id: String,
    pub story_id: String,
    pub rows: u32,
    pub columns: u32,
    pub header_rows: u32,
    pub footer_rows: u32,
    pub body_rows: u32,
    pub table_style: Option<String>,
    /// Each cell the table holds (a merged cell once, at its top-left
    /// position), row by row.
    pub cells: Vec<TableCellFacts>,
}

/// One cell of [`TableFacts`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TableCellFacts {
    pub row: u32,
    pub column: u32,
    pub row_span: u32,
    pub column_span: u32,
    /// The cell style applied to the cell itself.
    pub cell_style: Option<String>,
    /// The cell style the table style gives its region (header, footer,
    /// left or right column, body): what sets the cell without its own.
    pub region_cell_style: Option<String>,
    /// The properties set on the cell itself, over its cell style: the
    /// model's field names in camelCase (`fillColor`, `topEdgeStrokeWeight`).
    pub overrides: Vec<String>,
    /// v92 (engine ADR 1394) — the paragraph styles the cell's text holds,
    /// as object-model addresses (`style:paragraph/ParagraphStyle/Body`),
    /// each once, in text order: one is the cell's style, more are mixed,
    /// none is a cell without text. What a table text bar shows and
    /// `paged.get`/`set` address.
    #[serde(default)]
    pub paragraph_styles: Vec<String>,
    /// v92 (engine ADR 1394) — the character styles its runs hold, alike.
    #[serde(default)]
    pub character_styles: Vec<String>,
    /// v92 (engine ADR 1394) — the cell's plain text, its paragraphs
    /// joined by `\n` as a story's text reads; empty for an empty cell.
    #[serde(default)]
    pub text: String,
}

/// Cell fields that are the cell's place, content or style, not a
/// formatting override.
const NOT_OVERRIDES: [&str; 6] = [
    "name",
    "row_span",
    "column_span",
    "applied_cell_style",
    "paragraphs",
    "self_id",
];

impl CanvasModel {
    pub(crate) fn table_facts(&self, table_id: &str, story_id: Option<&str>) -> Option<TableFacts> {
        let (story, table) = self
            .scene
            .stories
            .iter()
            .filter(|s| story_id.is_none_or(|id| s.self_id == id))
            .find_map(|s| {
                paged_model::table_in(&s.story.paragraphs, table_id).map(|t| (s.self_id.clone(), t))
            })?;
        let resolved = table
            .applied_table_style
            .as_deref()
            .map(|id| self.scene.styles.resolve_table(id))
            .unwrap_or_default();
        let rows = table.rows.len() as u32;
        let columns = table.column_count.max(table.columns.len() as u32);
        let blank = as_json(&paged_model::TableCell::default());
        let mut cells: Vec<TableCellFacts> = table
            .cells
            .iter()
            .filter_map(|cell| {
                let (column, row) = cell.coords()?;
                let region = region_cell_style(&resolved, table, columns, column, row);
                let own = as_json(cell);
                let overrides = match (own.as_object(), blank.as_object()) {
                    (Some(own), Some(blank)) => own
                        .iter()
                        .filter(|(k, v)| {
                            !NOT_OVERRIDES.contains(&k.as_str())
                                && !v.is_null()
                                && blank.get(k.as_str()) != Some(*v)
                        })
                        .map(|(k, _)| camel(k))
                        .collect(),
                    _ => Vec::new(),
                };
                Some(TableCellFacts {
                    row,
                    column,
                    row_span: cell.row_span.max(1),
                    column_span: cell.column_span.max(1),
                    cell_style: cell
                        .applied_cell_style
                        .clone()
                        .filter(|s| !is_none_cell_style(s)),
                    region_cell_style: region.map(str::to_string),
                    overrides,
                    paragraph_styles: held_styles(&cell.paragraphs, Family::Paragraph),
                    character_styles: held_styles(&cell.paragraphs, Family::Character),
                    text: cell
                        .paragraphs
                        .iter()
                        .map(|p| p.runs.iter().map(|r| r.text.as_str()).collect::<String>())
                        .collect::<Vec<_>>()
                        .join("\n"),
                })
            })
            .collect();
        cells.sort_by_key(|c| (c.row, c.column));
        Some(TableFacts {
            table_id: table_id.to_string(),
            story_id: story,
            rows,
            columns,
            header_rows: table.header_row_count,
            footer_rows: table.footer_row_count,
            body_rows: table.body_row_count,
            table_style: table.applied_table_style.clone(),
            cells,
        })
    }
}

use paged_wire::StyleFamily as Family;

/// The styles of `family` the paragraphs (their runs, for character
/// styles) hold, as addresses, each once, in text order.
fn held_styles(paragraphs: &[paged_model::Paragraph], family: Family) -> Vec<String> {
    let ids = paragraphs.iter().flat_map(|p| match family {
        Family::Paragraph => vec![p.paragraph_style.as_deref()],
        _ => p
            .runs
            .iter()
            .map(|r| r.character_style.as_deref())
            .collect(),
    });
    let mut out: Vec<String> = Vec::new();
    for id in ids.flatten() {
        let address = paged_wire::Address::Style {
            family,
            id: id.to_string(),
        }
        .to_string();
        if !out.contains(&address) {
            out.push(address);
        }
    }
    out
}

/// `CellStyle/$ID/[None]` and the empty ref: no cell style.
fn is_none_cell_style(id: &str) -> bool {
    id.is_empty() || id == "CellStyle/$ID/[None]" || id == "CellStyle/n"
}

/// The table style's region cell style for `(column, row)`, as the
/// renderer picks it: header and footer rows first, then the left and
/// right columns, then the body.
fn region_cell_style<'a>(
    resolved: &'a paged_model::ResolvedTable,
    table: &paged_model::Table,
    columns: u32,
    column: u32,
    row: u32,
) -> Option<&'a str> {
    let rows = table.rows.len() as u32;
    if row < table.header_row_count {
        return resolved.header_region_cell_style.as_deref();
    }
    if table.footer_row_count > 0 && row + table.footer_row_count >= rows {
        return resolved.footer_region_cell_style.as_deref();
    }
    if column == 0 {
        if let Some(s) = resolved.left_column_region_cell_style.as_deref() {
            return Some(s);
        }
    }
    if column + 1 == columns {
        if let Some(s) = resolved.right_column_region_cell_style.as_deref() {
            return Some(s);
        }
    }
    resolved.body_region_cell_style.as_deref()
}

/// `top_edge_stroke_weight` → `topEdgeStrokeWeight`.
fn camel(snake: &str) -> String {
    let mut out = String::with_capacity(snake.len());
    let mut up = false;
    for ch in snake.chars() {
        if ch == '_' {
            up = true;
        } else if up {
            out.extend(ch.to_uppercase());
            up = false;
        } else {
            out.push(ch);
        }
    }
    out
}

/// A cell as JSON, through the compact serializer a story's text already
/// uses (no second serializer of the model in the wasm).
fn as_json(cell: &paged_model::TableCell) -> serde_json::Value {
    serde_json::to_string(cell)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}
