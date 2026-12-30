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

//! The Liquify brush and the puppet warp on whole paths (engine ADR 1556).
//! The kernels are `paged_warp`'s.

use paged_vector_ops::along::translate;
use paged_vector_ops::distort::{
    liquified, puppet_warped, Kernel, Kind, Nib, Params, PuppetPin, Rubber, Sample,
};
use paged_vector_ops::path::{box_of, grown};
use paged_vector_ops::Table;
use paged_wire::paint_ops::{LiquifyKind, LiquifyPaths, PuppetDensity, PuppetMode, PuppetWarp};

use super::shapes::node;
use super::{is_shape, rewritten, wide, Drawn, Ops};
use crate::model::CanvasModel;

impl CanvasModel {
    pub(super) fn liquify_paths(&self, l: &LiquifyPaths) -> Ops {
        let op = "liquifyPaths";
        let (spread, line) = self.line_on(op, &l.page, &l.line, 1)?;
        let s = l.settings.clone().unwrap_or_default();
        let within = |v: Option<f32>, otherwise: f32, low: f32, high: f32| {
            f64::from(v.unwrap_or(otherwise).clamp(low, high))
        };
        let nib = Nib {
            width: within(s.width, 100.0, 1.0, f32::MAX),
            height: within(s.height, 100.0, 1.0, f32::MAX),
            angle: f64::from(s.angle.unwrap_or(0.0)),
            detail: within(s.detail, 2.0, 1.0, 10.0),
        };
        let params = Params {
            twirl_rate: within(s.twirl_rate, 40.0, -180.0, 180.0),
            complexity: within(s.complexity, 1.0, 0.0, 15.0),
            horizontal: within(s.horizontal, 0.0, 0.0, 100.0),
            vertical: within(s.vertical, 100.0, 0.0, 100.0),
            affect_anchors: s.affect_anchors.unwrap_or(true),
            affect_in: s.affect_in.unwrap_or(true),
            affect_out: s.affect_out.unwrap_or(true),
            seed: s.seed.unwrap_or(0),
            ..Params::new(kernel(l.kind))
        };
        let intensity = within(s.intensity, 50.0, 0.0, 100.0) / 100.0;
        let samples: Vec<Sample> = line
            .iter()
            .enumerate()
            .map(|(i, at)| Sample {
                at: *at,
                strength: l.strengths.get(i).map_or(intensity, |v| f64::from(*v)),
            })
            .collect();
        let tolerance = 0.02 * within(s.simplify, 50.0, 0.2, 100.0);

        let reach = grown(
            box_of(line).unwrap_or_default(),
            nib.width.hypot(nib.height) / 2.0,
        );
        let mut under = self.along(spread, &l.items, reach);
        if l.items.is_empty() {
            under.retain(|d| is_shape(&d.id));
        }
        let bent = under.iter().filter_map(|path| {
            let bent = liquified(&path.on_spread(), &nib, &params, &samples, tolerance)?;
            Some(rewritten(&path.id, &path.own(&bent)?))
        });
        let ops: Vec<_> = bent.flatten().collect();
        match ops.is_empty() {
            true => Err(format!("{op}: the brush changes none of the paths")),
            false => Ok(ops),
        }
    }

    pub(super) fn puppet_warp(&self, p: &PuppetWarp) -> Ops {
        let op = "puppetWarp";
        let paths = self.drawn_together(op, &p.items)?;
        let Some(first) = paths.first() else {
            return Err(format!("{op}: takes the paths to bend"));
        };
        let moved =
            |pin: &paged_wire::paint_ops::PuppetPin| pin.to.is_some() || pin.angle.is_some();
        // Without its last moved pin the artwork goes back to its rest.
        if p.rest.is_empty() && !p.pins.iter().any(moved) {
            return Err(format!("{op}: none of the pins is moved or turned"));
        }
        let at = self.element_geometry(std::slice::from_ref(&first.id)).pop();
        let origin = wide(at.and_then(|g| g.page_origin).unwrap_or_default());
        let there = |[x, y]: [f32; 2]| {
            let [x, y] = wide([x, y]);
            [x + origin[0], y + origin[1]]
        };
        let pins: Vec<PuppetPin> = p
            .pins
            .iter()
            .map(|pin| PuppetPin {
                at: there(pin.at),
                to: there(pin.to.unwrap_or(pin.at)),
                angle: pin.angle.map(|a| f64::from(a).to_radians()),
            })
            .collect();
        let mode = match p.mode.unwrap_or_default() {
            PuppetMode::Rigid => Kernel::Rigid,
            PuppetMode::Normal => Kernel::Normal,
            PuppetMode::Distort => Kernel::Distort,
        };
        let (divisions, vertices) = match p.density.unwrap_or_default() {
            PuppetDensity::Fewer => (16.0, 200),
            PuppetDensity::Normal => (24.0, 320),
            PuppetDensity::More => (36.0, 450),
        };
        let rubber = Rubber {
            mode,
            divisions,
            vertices,
        };
        let rest = |path: &Drawn| {
            let Some(kept) = p.rest.iter().find(|r| r.item == path.id) else {
                return path.on_spread();
            };
            let kept = Table {
                nodes: kept.anchors.iter().map(node).collect(),
                starts: kept.subpath_starts.iter().map(|s| *s as usize).collect(),
                open: kept.subpath_open.clone(),
            };
            kept.map(&translate(origin))
        };
        let rests: Vec<Table> = paths.iter().map(rest).collect();
        let pinned = p.auto_pins.unwrap_or(0) as usize;
        let bent = puppet_warped(&rests, &pins, pinned, &rubber)
            .ok_or_else(|| format!("{op}: the paths enclose nothing"))?;
        let ops = paths.iter().zip(&bent).map(|(path, bent)| {
            let own = path.own(bent);
            let own = own
                .ok_or_else(|| format!("{op}: {}: it is squeezed to nothing", path.id.raw_id()))?;
            Ok(rewritten(&path.id, &own))
        });
        let ops: Result<Vec<_>, String> = ops.collect();
        Ok(ops?.into_iter().flatten().collect())
    }
}

fn kernel(kind: LiquifyKind) -> Kind {
    match kind {
        LiquifyKind::Warp => Kind::Warp,
        LiquifyKind::Twirl => Kind::Twirl,
        LiquifyKind::Pucker => Kind::Pucker,
        LiquifyKind::Bloat => Kind::Bloat,
        LiquifyKind::Scallop => Kind::Scallop,
        LiquifyKind::Crystallize => Kind::Crystallize,
        LiquifyKind::Wrinkle => Kind::Wrinkle,
    }
}
