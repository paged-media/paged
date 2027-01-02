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

//! An empty picture placeholder on a slide (slide ADR 712, amendment of
//! 2026-12-18): slide-resolve keeps it as a shape that draws nothing, and
//! it is written as an empty graphic frame at its place, labelled as the
//! layout's picture placeholder: the slot a picture goes into.

use dml_native::NONE_SWATCH;
use paged_model::Rectangle;
use slide_geom::SubPath;
use slide_resolve::model::*;

use crate::{matrix, Builder, FrameRef, Outline, SpreadBuilder, NO_OBJECT_STYLE};

/// Has nobody typed in this text yet? An empty placeholder's run of no text
/// stays: it is the look of what is typed there (slide-resolve,
/// `text::untyped`).
pub(crate) fn untyped(paras: &[Para]) -> bool {
    paras
        .iter()
        .flat_map(|p| &p.runs)
        .all(|r| r.text.is_empty() && !r.line_break && r.math.is_none() && r.field.is_none())
}

impl Builder<'_> {
    /// Write `it` as an empty graphic frame when it is an empty picture
    /// placeholder of a slide (`key` is its shape key there); false, and
    /// nothing written, otherwise.
    pub(crate) fn picture_slot(
        &mut self,
        sb: &mut SpreadBuilder,
        it: &Item,
        key: Option<&str>,
        label: Option<&str>,
    ) -> bool {
        let ItemKind::Shape {
            outline,
            fill,
            stroke,
            text,
            ..
        } = &it.kind
        else {
            return false;
        };
        let pic = it
            .meta
            .placeholder
            .as_ref()
            .is_some_and(|(t, _)| t == "pic");
        let empty = matches!(fill, Paint::None) && stroke.is_none() && text.is_none();
        if key.is_none() || !pic || !empty {
            return false;
        }
        self.empty_frame(sb, it, outline, label);
        true
    }

    /// An empty graphic frame over `outline`: no fill, no stroke, no
    /// picture (an empty picture placeholder).
    fn empty_frame(
        &mut self,
        sb: &mut SpreadBuilder,
        it: &Item,
        outline: &[SubPath],
        label: Option<&str>,
    ) {
        let path = Outline::of(outline);
        if path.anchors.is_empty() {
            return;
        }
        self.element(&it.id, "rectangle", &it.id);
        sb.name(&it.id, &it.name);
        sb.label(&it.id, label);
        let sf = self.stroke(None);
        let mut rect = Rectangle {
            item_transform: Some(matrix(&it.transform)),
            fill_color: Some(NONE_SWATCH.into()),
            stroke_color: sf.color,
            stroke_weight: sf.weight,
            applied_object_style: Some(NO_OBJECT_STYLE.into()),
            ..Rectangle::new(it.id.clone(), path.bounds())
        };
        if !path.is_plain_box() {
            rect.anchors = path.anchors;
            rect.subpath_starts = path.starts;
            rect.subpath_open = path.open;
        }
        let idx = sb.spread.rectangles.len();
        sb.spread.rectangles.push(rect);
        sb.register(FrameRef::Rectangle(idx));
    }
}
