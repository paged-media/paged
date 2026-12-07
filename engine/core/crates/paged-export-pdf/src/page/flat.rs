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

//! Engine ADR 1336 — what the walker draws in place of transparency,
//! and the feathered run the walker and the flattener's classification
//! both read as one object.

use paged_compose::DisplayCommand;
use pdf_writer::{Content, Name};

use super::{emit_transformed_clip, StateStack, Walker};

impl Walker<'_, '_> {
    /// Engine ADR 1336 — draw what a flattening plan puts in place of
    /// transparency: a region's image clipped to its footprints, opaque
    /// commands drawn again over it, the opaque pieces of a
    /// vector-flattened object.
    pub(super) fn emit_flat_ops(&mut self, content: &mut Content, ops: &[crate::flatten::FlatOp]) {
        use crate::flatten::FlatOp;
        let list = self.list;
        for op in ops {
            match op {
                FlatOp::Raster { raster, clip } => {
                    let img_ref = crate::image::write_region_raster(self.state, raster);
                    let name = format!("Xf{}", self.xobject_counter);
                    self.xobject_counter += 1;
                    self.resources.x_objects.insert(name.clone(), img_ref);
                    content.save_state();
                    for r in clip {
                        content.rect(r.x, r.y, r.w, r.h);
                    }
                    content.clip_nonzero();
                    content.end_path();
                    let b = raster.bounds;
                    // The unit square is y-up; content space is y-down.
                    content.transform([b.w, 0.0, 0.0, -b.h, b.x, b.y + b.h]);
                    content.x_object(Name(name.as_bytes()));
                    content.restore_state();
                }
                FlatOp::Replay { clips, range } => {
                    content.save_state();
                    for &k in clips {
                        if let DisplayCommand::PushClip { path_id, transform } = &list.commands[k] {
                            if let Some(path) = list.paths.get(*path_id) {
                                emit_transformed_clip(content, path, transform);
                            }
                        }
                    }
                    let mut stack = StateStack::new();
                    let was = std::mem::replace(&mut self.replaying, true);
                    self.walk(content, &mut stack, range.clone());
                    self.replaying = was;
                    stack.flush(content);
                    content.restore_state();
                }
                FlatOp::Fill { path, paint, clips } => {
                    content.save_state();
                    for c in clips {
                        crate::path::emit_path(content, c);
                        crate::path::clip(content, c);
                        content.end_path();
                    }
                    crate::color::set_fill_paint(
                        content,
                        self.state,
                        &mut self.resources,
                        self.input,
                        &list.spot_inks,
                        paint,
                    );
                    crate::path::emit_path(content, path);
                    crate::path::fill(content, path);
                    content.restore_state();
                }
                FlatOp::Stroke {
                    path,
                    paint,
                    stroke,
                    clips,
                } => {
                    content.save_state();
                    for c in clips {
                        crate::path::emit_path(content, c);
                        crate::path::clip(content, c);
                        content.end_path();
                    }
                    crate::color::set_stroke_paint(
                        content,
                        self.state,
                        &mut self.resources,
                        self.input,
                        &list.spot_inks,
                        paint,
                    );
                    crate::path::emit_stroke_params(content, stroke);
                    crate::path::emit_path(content, path);
                    content.stroke();
                    content.restore_state();
                }
            }
        }
    }
}

/// The feathered run that opens at `at` (see `Walker::feathered_run`):
/// `(feather index, last index of the run)`, or `None` when the command
/// there opens none. Shared with the PDF/X flattener's classification,
/// which treats a run as one object.
pub(crate) fn feathered_run(
    commands: &[DisplayCommand],
    at: usize,
    range_end: usize,
) -> Option<(usize, usize)> {
    let (fill_path, mut j) = match commands.get(at)? {
        DisplayCommand::FillPath { path_id, .. }
        | DisplayCommand::FillPathBlend { path_id, .. }
        | DisplayCommand::FillPathOverprint { path_id, .. } => (*path_id, at + 1),
        DisplayCommand::BeginFeatheredObject { path_id, .. } => {
            // The object's first feather: after its fill, picture,
            // interior effects, stroke and (on a text frame) text, all
            // of which the run masks. The feathers carry the marker's
            // path, the outline grown to the stroke's outer edge;
            // the interior effects keep the frame's own.
            let first = (at + 1..range_end).find(|&k| match &commands[k] {
                DisplayCommand::Feather { path_id: p, .. }
                | DisplayCommand::DirectionalFeather { path_id: p, .. }
                | DisplayCommand::GradientFeather { path_id: p, .. } => p == path_id,
                _ => false,
            })?;
            if (at + 1..first)
                .any(|k| matches!(commands[k], DisplayCommand::BeginFeatheredObject { .. }))
            {
                return None;
            }
            (*path_id, first)
        }
        _ => return None,
    };
    let mut feather = None;
    let mut end = at;
    while j < range_end {
        let same = |p: &paged_compose::PathId| *p == fill_path;
        match &commands[j] {
            DisplayCommand::Feather { path_id, .. }
            | DisplayCommand::DirectionalFeather { path_id, .. }
                if same(path_id) =>
            {
                feather.get_or_insert(j);
                end = j;
            }
            DisplayCommand::InnerShadow { path_id, .. }
            | DisplayCommand::InnerGlow { path_id, .. }
            | DisplayCommand::BevelEmboss { path_id, .. }
            | DisplayCommand::Satin { path_id, .. }
            | DisplayCommand::GradientFeather { path_id, .. }
                if same(path_id) =>
            {
                end = j;
            }
            _ => break,
        }
        j += 1;
    }
    feather.map(|f| (f, end))
}
