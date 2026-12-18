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

//! The read twin of `Set` on a style definition (ADR 132): a path of a
//! paragraph, character, object, cell or table style.

use paged_introspect::catalog::{lookup_path, wire_name};
use paged_introspect::virtual_paths::style_paths;
use paged_mutate::{PropertyPath, Value};
use paged_wire::StyleFamily;

use super::virtual_set::{addressed_path, family_collection, ReadError};
use super::CanvasModel;

impl CanvasModel {
    /// The settable fields of an object, cell or table style definition as
    /// inspector rows — what `style_properties` publishes for those
    /// families, read by the same arms `get_property` uses.
    pub(super) fn definition_entries(
        &self,
        family: StyleFamily,
        style_id: &str,
    ) -> Vec<crate::channel::PropertyEntry> {
        style_paths(family.as_str())
            .iter()
            .map(|p| crate::channel::PropertyEntry {
                path: *p,
                value: self.style_property(family, style_id, wire_name(*p)).ok(),
            })
            .collect()
    }

    pub(super) fn style_property(
        &self,
        family: StyleFamily,
        style_id: &str,
        path: &str,
    ) -> Result<Value, ReadError> {
        let what = format!("style.{path}");
        let missing =
            || ReadError::NotFound(format!("{what}: no {} style {style_id:?}", family.as_str()));
        let unknown =
            || ReadError::NoSuchPath(format!("{what}: not a {} style path", family.as_str()));
        let st = &self.scene.styles;
        let text = |s: &Option<String>| Value::Text(s.clone().unwrap_or_default());
        let color = |s: &Option<String>| Value::ColorRef(s.clone());
        let len = |n: Option<f32>| Value::Length(n);
        if path == "name" {
            let name = match family {
                StyleFamily::Paragraph => st.paragraph_styles.get(style_id).map(|s| s.name.clone()),
                StyleFamily::Character => st.character_styles.get(style_id).map(|s| s.name.clone()),
                StyleFamily::Object => st.object_styles.get(style_id).map(|s| s.name.clone()),
                StyleFamily::Cell => st.cell_styles.get(style_id).map(|s| s.name.clone()),
                StyleFamily::Table => st.table_styles.get(style_id).map(|s| s.name.clone()),
            };
            return Ok(text(&name.ok_or_else(missing)?));
        }
        let p = lookup_path(path)
            .or_else(|| addressed_path(&format!("style:{}", family.as_str()), path))
            .filter(|p| style_paths(family.as_str()).contains(p))
            .ok_or_else(unknown)?;
        use PropertyPath as P;
        match family {
            StyleFamily::Object => {
                let d = st.object_styles.get(style_id).ok_or_else(missing)?;
                Ok(match p {
                    P::FrameFillColor => color(&d.fill_color),
                    P::FrameFillTint => len(d.fill_tint),
                    P::FrameStrokeColor => color(&d.stroke_color),
                    P::FrameStrokeWeight => len(d.stroke_weight),
                    P::ObjectStyleStrokeTint => len(d.stroke_tint),
                    P::ObjectStyleCornerRadius => len(d.corner_radius),
                    _ => text(&d.corner_option),
                })
            }
            StyleFamily::Cell => {
                let d = st.cell_styles.get(style_id).ok_or_else(missing)?;
                Ok(match p {
                    P::CellFillColor => color(&d.fill_color),
                    P::CellVerticalJustification => text(&d.vertical_justification),
                    P::CellStyleRotationAngle => len(d.rotation_angle),
                    P::CellFillTint => len(d.fill_tint),
                    P::CellTopEdgeStrokeColor => color(&d.top_edge_stroke_color),
                    P::CellTopEdgeStrokeWeight => len(d.top_edge_stroke_weight),
                    P::CellBottomEdgeStrokeColor => color(&d.bottom_edge_stroke_color),
                    P::CellBottomEdgeStrokeWeight => len(d.bottom_edge_stroke_weight),
                    P::CellLeftEdgeStrokeColor => color(&d.left_edge_stroke_color),
                    P::CellLeftEdgeStrokeWeight => len(d.left_edge_stroke_weight),
                    P::CellRightEdgeStrokeColor => color(&d.right_edge_stroke_color),
                    P::CellInsetTop => len(d.text_top_inset),
                    P::CellInsetLeft => len(d.text_left_inset),
                    P::CellInsetBottom => len(d.text_bottom_inset),
                    P::CellInsetRight => len(d.text_right_inset),
                    _ => len(d.right_edge_stroke_weight),
                })
            }
            StyleFamily::Table => {
                let d = st.table_styles.get(style_id).ok_or_else(missing)?;
                let cnt = |n: Option<u32>| Value::Length(n.map(|n| n as f32));
                Ok(match p {
                    P::TableStyleHeaderRegionCellStyle => text(&d.header_region_cell_style),
                    P::TableStyleBodyRegionCellStyle => text(&d.body_region_cell_style),
                    P::TableStyleFooterRegionCellStyle => text(&d.footer_region_cell_style),
                    P::TableStyleLeftColumnRegionCellStyle => {
                        text(&d.left_column_region_cell_style)
                    }
                    P::TableStyleRightColumnRegionCellStyle => {
                        text(&d.right_column_region_cell_style)
                    }
                    P::TableStyleTopBorderStrokeColor => color(&d.top_border_stroke_color),
                    P::TableStyleTopBorderStrokeWeight => len(d.top_border_stroke_weight),
                    P::TableStyleBottomBorderStrokeColor => color(&d.bottom_border_stroke_color),
                    P::TableStyleBottomBorderStrokeWeight => len(d.bottom_border_stroke_weight),
                    P::TableStyleLeftBorderStrokeColor => color(&d.left_border_stroke_color),
                    P::TableStyleLeftBorderStrokeWeight => len(d.left_border_stroke_weight),
                    P::TableStyleRightBorderStrokeColor => color(&d.right_border_stroke_color),
                    P::TableStyleRightBorderStrokeWeight => len(d.right_border_stroke_weight),
                    P::TableStyleAlternatingFills => text(&d.alternating_fills),
                    P::TableStyleStartRowFillColor => color(&d.start_row_fill_color),
                    P::TableStyleStartRowFillCount => cnt(d.start_row_fill_count),
                    P::TableStyleStartRowFillTint => len(d.start_row_fill_tint),
                    P::TableStyleEndRowFillColor => color(&d.end_row_fill_color),
                    P::TableStyleEndRowFillCount => cnt(d.end_row_fill_count),
                    _ => len(d.end_row_fill_tint),
                })
            }
            // Paragraph and character definitions: the style-properties
            // read the editor's style panels already use.
            StyleFamily::Paragraph | StyleFamily::Character => {
                let collection = family_collection(family);
                let props = self
                    .style_properties(collection, style_id)
                    .ok_or_else(missing)?;
                props
                    .entries
                    .into_iter()
                    .find(|e| e.path == p)
                    .and_then(|e| e.value)
                    .ok_or_else(|| {
                        ReadError::NoSuchPath(format!("{what}: {} is not read back", wire_name(p)))
                    })
            }
        }
    }
}
