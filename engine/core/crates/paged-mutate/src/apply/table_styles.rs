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

//! The cell and table style definitions' fields `SetStyleProperty` writes.

use super::layer::{style_color, style_count, style_length, style_node_marker, style_text};
use crate::error::OperationError;
use crate::operation::{PropertyPath, Value};

pub(super) fn set_cell_style_field(
    def: &mut paged_model::CellStyleDef,
    path: PropertyPath,
    value: &Value,
    style_id: &str,
) -> Result<Value, OperationError> {
    match path {
        PropertyPath::CellFillColor => style_color(path, value, &mut def.fill_color),
        PropertyPath::CellFillTint => style_length(path, value, &mut def.fill_tint),
        PropertyPath::CellVerticalJustification => {
            style_text(path, value, &mut def.vertical_justification)
        }
        PropertyPath::CellStyleRotationAngle => style_length(path, value, &mut def.rotation_angle),
        // Engine ADR 1394 — the style's text insets.
        PropertyPath::CellInsetTop => style_length(path, value, &mut def.text_top_inset),
        PropertyPath::CellInsetLeft => style_length(path, value, &mut def.text_left_inset),
        PropertyPath::CellInsetBottom => style_length(path, value, &mut def.text_bottom_inset),
        PropertyPath::CellInsetRight => style_length(path, value, &mut def.text_right_inset),
        PropertyPath::CellTopEdgeStrokeColor => {
            style_color(path, value, &mut def.top_edge_stroke_color)
        }
        PropertyPath::CellTopEdgeStrokeWeight => {
            style_length(path, value, &mut def.top_edge_stroke_weight)
        }
        PropertyPath::CellBottomEdgeStrokeColor => {
            style_color(path, value, &mut def.bottom_edge_stroke_color)
        }
        PropertyPath::CellBottomEdgeStrokeWeight => {
            style_length(path, value, &mut def.bottom_edge_stroke_weight)
        }
        PropertyPath::CellLeftEdgeStrokeColor => {
            style_color(path, value, &mut def.left_edge_stroke_color)
        }
        PropertyPath::CellLeftEdgeStrokeWeight => {
            style_length(path, value, &mut def.left_edge_stroke_weight)
        }
        PropertyPath::CellRightEdgeStrokeColor => {
            style_color(path, value, &mut def.right_edge_stroke_color)
        }
        PropertyPath::CellRightEdgeStrokeWeight => {
            style_length(path, value, &mut def.right_edge_stroke_weight)
        }
        _ => Err(OperationError::UnsupportedProperty {
            node: style_node_marker(style_id),
            path,
        }),
    }
}

pub(super) fn set_table_style_field(
    def: &mut paged_model::TableStyleDef,
    path: PropertyPath,
    value: &Value,
    style_id: &str,
) -> Result<Value, OperationError> {
    use PropertyPath as P;
    match path {
        P::TableStyleHeaderRegionCellStyle => {
            style_text(path, value, &mut def.header_region_cell_style)
        }
        P::TableStyleBodyRegionCellStyle => {
            style_text(path, value, &mut def.body_region_cell_style)
        }
        P::TableStyleFooterRegionCellStyle => {
            style_text(path, value, &mut def.footer_region_cell_style)
        }
        P::TableStyleLeftColumnRegionCellStyle => {
            style_text(path, value, &mut def.left_column_region_cell_style)
        }
        P::TableStyleRightColumnRegionCellStyle => {
            style_text(path, value, &mut def.right_column_region_cell_style)
        }
        P::TableStyleTopBorderStrokeColor => {
            style_color(path, value, &mut def.top_border_stroke_color)
        }
        P::TableStyleTopBorderStrokeWeight => {
            style_length(path, value, &mut def.top_border_stroke_weight)
        }
        P::TableStyleBottomBorderStrokeColor => {
            style_color(path, value, &mut def.bottom_border_stroke_color)
        }
        P::TableStyleBottomBorderStrokeWeight => {
            style_length(path, value, &mut def.bottom_border_stroke_weight)
        }
        P::TableStyleLeftBorderStrokeColor => {
            style_color(path, value, &mut def.left_border_stroke_color)
        }
        P::TableStyleLeftBorderStrokeWeight => {
            style_length(path, value, &mut def.left_border_stroke_weight)
        }
        P::TableStyleRightBorderStrokeColor => {
            style_color(path, value, &mut def.right_border_stroke_color)
        }
        P::TableStyleRightBorderStrokeWeight => {
            style_length(path, value, &mut def.right_border_stroke_weight)
        }
        P::TableStyleAlternatingFills => style_text(path, value, &mut def.alternating_fills),
        P::TableStyleStartRowFillColor => style_color(path, value, &mut def.start_row_fill_color),
        P::TableStyleStartRowFillCount => {
            style_count(path, value, &mut def.start_row_fill_count, style_id)
        }
        P::TableStyleStartRowFillTint => style_length(path, value, &mut def.start_row_fill_tint),
        P::TableStyleEndRowFillColor => style_color(path, value, &mut def.end_row_fill_color),
        P::TableStyleEndRowFillCount => {
            style_count(path, value, &mut def.end_row_fill_count, style_id)
        }
        P::TableStyleEndRowFillTint => style_length(path, value, &mut def.end_row_fill_tint),
        _ => Err(OperationError::UnsupportedProperty {
            node: style_node_marker(style_id),
            path,
        }),
    }
}
