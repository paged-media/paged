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

//! Cells whose text is turned (sheet ADR 518). A table cell takes its
//! rotation from its cell style, and turns by quarters: 45° and more is 90°,
//! less stays upright, downward text 270°.

use std::collections::HashMap;

use dml_native::ops::{text, KnownIds, TableRef};
use paged_mutate::{PropertyPath, StyleCollection, Value};
use paged_wire::Mutation;

use super::content::PageContent;

/// The table angle of a workbook's rotation (91 to 180 turns downwards by 1
/// to 90 degrees, 255 stacks the letters).
pub fn table_angle(rotation: Option<u32>) -> u32 {
    match rotation.unwrap_or(0) {
        45..=90 => 90,
        135..=180 => 270,
        _ => 0,
    }
}

fn style_id(angle: u32) -> String {
    format!("CellStyle/paged.sheet rotate {angle}")
}

/// The cells that turn, by table position. A cell in a document cell style
/// keeps that one.
fn turned(content: &PageContent) -> Vec<(usize, usize, u32)> {
    let angles: HashMap<u32, u32> = content
        .overrides()
        .filter(|s| s.doc_cell_style.is_none())
        .map(|s| (s.key, table_angle(s.rotation)))
        .filter(|(_, a)| *a != 0)
        .collect();
    if angles.is_empty() {
        return Vec::new();
    }
    let pos = content.col_pos();
    let rows = content.cells.rows.iter().enumerate();
    rows.flat_map(|(r, row)| row.cells.iter().map(move |c| (r, c)))
        .filter_map(|(r, c)| Some((r, *pos.get(&c.col)?, *angles.get(&c.style_key)?)))
        .collect()
}

/// Whether any cell turns.
pub fn needs_styles(content: &PageContent) -> bool {
    !turned(content).is_empty()
}

/// The rotation styles the document lacks, then the cells they apply to.
/// Nothing when the document's cell styles could not be read.
pub fn rotation_ops(content: &PageContent, table: &TableRef, known: KnownIds) -> Vec<Mutation> {
    let Some(known) = known else {
        return Vec::new();
    };
    let cells = turned(content);
    let mut ops = Vec::new();
    let mut made: Vec<u32> = Vec::new();
    for &(_, _, angle) in &cells {
        let id = style_id(angle);
        if made.contains(&angle) || known.contains(&id) {
            continue;
        }
        made.push(angle);
        ops.push(Mutation::CreateCellStyle {
            self_id: Some(id.clone()),
            name: Some(format!("Sheet · rotate {angle}°")),
            based_on: None,
        });
        ops.push(Mutation::SetStyleProperty {
            collection: StyleCollection::Cell,
            style_id: id,
            path: PropertyPath::CellStyleRotationAngle,
            value: Value::Length(Some(angle as f32)),
        });
    }
    ops.extend(cells.iter().map(|&(row, col, angle)| {
        table.set(
            row,
            col,
            PropertyPath::AppliedCellStyle,
            text(style_id(angle)),
        )
    }));
    ops
}
