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

//! Feathers: a feathered run (`flat::feathered_run`) is drawn as one
//! object, a transparency group, under one luminosity soft mask that holds
//! all of its feathers, as InDesign exports it. A basic and a directional
//! feather are images of their coverage; a gradient feather is a shading.

use std::ops::Range;

use paged_compose::{BlendMode, DisplayCommand, GradientFeather, GradientFeatherKind, Transform};
use pdf_writer::{Content, Finish, Name, Ref};

use super::{StateStack, Walker};
use crate::writer::{DocState, PendingForm, PendingFormGroup};

impl Walker<'_, '_> {
    /// Paint `at..=end` under the soft mask of its feathers. `false` when
    /// none of them masks anything.
    pub(super) fn emit_feathered_run(
        &mut self,
        content: &mut Content,
        stack: &mut StateStack,
        at: usize,
        end: usize,
    ) -> bool {
        let Some(mask) = self.feather_mask_form(at..end + 1) else {
            return false;
        };
        // The whole run: a marker-opened one holds the fill, which must
        // not open a run of its own inside the masked walk.
        self.feather_consumed.extend(at..=end);
        let gs_ref = self.state.refs.alloc();
        {
            let mut gs = self.state.pdf.ext_graphics(gs_ref);
            let mut sm = gs.soft_mask();
            sm.subtype(pdf_writer::types::MaskType::Luminosity);
            sm.group(mask);
            sm.backdrop([0.0]);
            sm.finish();
            gs.finish();
        }
        let gs_name = format!("GsSm{}", self.resources.ext_g_states.len());
        self.resources.ext_g_states.insert(gs_name.clone(), gs_ref);
        content.save_state();
        content.set_parameters(Name(gs_name.as_bytes()));
        let grouped = self.group_end(at, end);
        if grouped > at {
            self.emit_group(content, at..grouped);
        }
        self.walk(content, stack, grouped..end + 1);
        content.restore_state();
        true
    }

    /// Where the part of the run `at..=end` that is drawn as one group
    /// ends: the mask fades the object, so a stroke covers its fill as
    /// much where it fades. One command alone is its own group. Text in a
    /// tagged file stays outside, where it can be marked.
    fn group_end(&self, at: usize, end: usize) -> usize {
        let paints = |k: &usize| {
            !matches!(
                self.list.commands[*k],
                DisplayCommand::BeginFeatheredObject { .. }
                    | DisplayCommand::Feather { .. }
                    | DisplayCommand::DirectionalFeather { .. }
                    | DisplayCommand::GradientFeather { .. }
            )
        };
        let to = (at..end + 1)
            .find(|k| self.tagged && self.glyph_by_cmd.contains_key(&(*k as u32)))
            .unwrap_or(end + 1);
        match (at..to).filter(paints).nth(1) {
            Some(_) => to,
            None => at,
        }
    }

    fn emit_group(&mut self, content: &mut Content, range: Range<usize>) {
        let mut inner = Content::new();
        let mut inner_stack = StateStack::new();
        self.form_depth += 1;
        self.walk(&mut inner, &mut inner_stack, range);
        self.form_depth -= 1;
        inner_stack.flush(&mut inner);
        let form_ref = self.state.refs.alloc();
        self.pending_forms.push(PendingForm {
            form_ref,
            data: inner.finish().to_vec(),
            bbox: self.content_bbox,
            group: PendingFormGroup::TransparencyInherit,
        });
        let name = format!("Fm{}", self.form_counter);
        self.form_counter += 1;
        self.resources.x_objects.insert(name.clone(), form_ref);
        content.x_object(Name(name.as_bytes()));
    }

    /// The mask of the feathers in `run`: their coverages multiplied.
    /// What none of them paints reads as the backdrop, black: hidden,
    /// which is what a feather wants outside the object's own box.
    fn feather_mask_form(&mut self, run: Range<usize>) -> Option<Ref> {
        let list = self.list;
        let dpi = self.input.options.effect_dpi.max(72.0);
        let mut form = Content::new();
        let mut masks = 0;
        for command in &list.commands[run.clone()] {
            let mask = match command {
                DisplayCommand::Feather {
                    path_id,
                    transform,
                    params,
                } => list
                    .paths
                    .get(*path_id)
                    .and_then(|p| crate::transparency::feather_mask(p, transform, params, dpi)),
                DisplayCommand::DirectionalFeather {
                    path_id,
                    transform,
                    params,
                } => list.paths.get(*path_id).and_then(|p| {
                    crate::transparency::directional_feather_mask(p, transform, params, dpi)
                }),
                _ => None,
            };
            let Some(mask) = mask else { continue };
            let image = crate::transparency::write_gray_mask_image(self.state, &mask);
            let name = format!("Xm{}", self.xobject_counter);
            self.xobject_counter += 1;
            self.resources.x_objects.insert(name.clone(), image);
            self.onto_mask(&mut form, masks);
            crate::transparency::place_stamp(&mut form, &mask.grid, &name, (0.0, 0.0));
            form.restore_state();
            masks += 1;
        }
        for command in &list.commands[run] {
            let DisplayCommand::GradientFeather {
                transform, params, ..
            } = command
            else {
                continue;
            };
            if params.stops.is_empty() {
                continue;
            }
            self.onto_mask(&mut form, masks);
            self.shade_mask(&mut form, transform, params);
            form.restore_state();
            masks += 1;
        }
        if masks == 0 {
            return None;
        }
        let form_ref = self.state.refs.alloc();
        self.pending_forms.push(PendingForm {
            form_ref,
            data: form.finish().to_vec(),
            bbox: self.content_bbox,
            group: PendingFormGroup::LuminosityGray,
        });
        Some(form_ref)
    }

    /// Open the state the mask number `n` is painted in: over the ones
    /// before it, multiplied.
    fn onto_mask(&mut self, form: &mut Content, n: usize) {
        form.save_state();
        if n > 0 {
            crate::transparency::apply_gs(
                form,
                self.state,
                &mut self.resources,
                Some(BlendMode::Multiply),
                None,
                false,
            );
        }
    }

    /// A gradient feather's opacity as a gray shading, its axis in page
    /// space. It runs on past the object: a mask that ended at the path
    /// would leave a hairline of the object along its softened edge.
    fn shade_mask(&mut self, mask: &mut Content, transform: &Transform, params: &GradientFeather) {
        let t = transform.0;
        let map = |x: f32, y: f32| (t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]);
        let (sx, sy) = map(params.start_x, params.start_y);
        let (ex, ey) = map(params.end_x, params.end_y);
        let length = (ex - sx).hypot(ey - sy);
        let radius = length.max(1e-3);
        // An elliptical radial (`radial_aspect` other than 1): the matrix
        // taking the unit circle onto it, the radius along the path's own x
        // axis and the radius times the aspect along its y axis, centred on
        // the start. InDesign writes its own default radial feathers so.
        let elliptical = (params.kind == GradientFeatherKind::Radial
            && params.radial_aspect > 0.0
            && (params.radial_aspect - 1.0).abs() > 1e-4)
            .then(|| {
                let unit = |x: f32, y: f32| {
                    let l = x.hypot(y).max(1e-9);
                    (x / l, y / l)
                };
                let (ax, ay) = unit(t[0], t[1]);
                let (bx, by) = unit(t[2], t[3]);
                let ry = radius * params.radial_aspect;
                [radius * ax, radius * ay, ry * bx, ry * by, sx, sy]
            });
        let mut stops: Vec<(f32, f32)> = params
            .stops
            .iter()
            .map(|s| (s.location.clamp(0.0, 1.0), s.alpha.clamp(0.0, 1.0)))
            .collect();
        stops.sort_by(|a, b| a.0.total_cmp(&b.0));
        if length < 1e-3 {
            // No axis: the first stop's opacity everywhere.
            stops.truncate(1);
        }
        let function = stops_function(self.state, &stops);
        let shading = self.state.refs.alloc();
        {
            use pdf_writer::types::FunctionShadingType::{Axial, Radial};
            let mut sh = self.state.pdf.function_shading(shading);
            match (params.kind, elliptical) {
                (GradientFeatherKind::Linear, _) => {
                    sh.shading_type(Axial);
                    sh.coords([sx, sy, ex, ey]);
                }
                (GradientFeatherKind::Radial, Some(_)) => {
                    sh.shading_type(Radial);
                    sh.coords([0.0, 0.0, 0.0, 0.0, 0.0, 1.0]);
                }
                (GradientFeatherKind::Radial, None) => {
                    sh.shading_type(Radial);
                    sh.coords([sx, sy, 0.0, sx, sy, radius]);
                }
            }
            sh.color_space().device_gray();
            sh.function(function);
            sh.extend([true, true]);
            sh.finish();
        }
        let name = format!("Sh{}", self.resources.shadings.len());
        self.resources.shadings.insert(name.clone(), shading);
        if let Some(m) = elliptical {
            mask.transform(m);
        }
        mask.shading(Name(name.as_bytes()));
    }
}

/// The function from a place on the axis to the opacity there: `stops`,
/// sorted, joined by straight ramps; before the first and after the last
/// their own value.
fn stops_function(state: &mut DocState, stops: &[(f32, f32)]) -> Ref {
    let mut points = Vec::with_capacity(stops.len() + 2);
    points.extend(stops.first().map(|s| (0.0, s.1)));
    points.extend_from_slice(stops);
    points.extend(stops.last().map(|s| (1.0, s.1)));
    let ramps: Vec<_> = points
        .windows(2)
        .filter(|p| p[1].0 - p[0].0 > 1e-5)
        .map(|p| (p[0], p[1]))
        .collect();
    let refs: Vec<Ref> = ramps
        .iter()
        .map(|(from, to)| {
            let r = state.refs.alloc();
            let mut f = state.pdf.exponential_function(r);
            f.domain([0.0, 1.0]);
            f.range([0.0, 1.0]);
            f.c0([from.1]);
            f.c1([to.1]);
            f.n(1.0);
            f.finish();
            r
        })
        .collect();
    if let [only] = refs[..] {
        return only;
    }
    let r = state.refs.alloc();
    let mut f = state.pdf.stitching_function(r);
    f.domain([0.0, 1.0]);
    f.range([0.0, 1.0]);
    f.bounds(ramps[1..].iter().map(|(from, _)| from.0));
    f.encode(refs.iter().flat_map(|_| [0.0, 1.0]));
    f.functions(refs);
    f.finish();
    r
}
