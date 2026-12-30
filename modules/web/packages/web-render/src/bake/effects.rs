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

//! A layer's CSS effect groups (ADR 415) on the plan, the innermost first.
//!
//! What one item can carry goes onto that item (its opacity multiplied in,
//! its blend mode, drop shadow and mask); any other group becomes a native
//! one, a clip group where it has a `clip-path`. A colour filter or a blur
//! has a native twin on one picture only. What has none is counted: a drop
//! shadow or a mask that a group or a text would have to carry, a second
//! drop shadow, `filter: url()`.

use super::filters::filter_ops;
use super::shapes::{bounds_of, subpaths};
use super::{
    dec, grey, js, percent, png, Anchor, Group, ItemRef, Kind, Mask, MaskPaint, Planner, Shadow,
};
use crate::effects::{CssFilter, LayerEffects, SceneEffectGroup};
use crate::wire::SceneItem;

impl Planner {
    fn defer_times(&mut self, key: &str, times: usize) {
        if times > 0 {
            *self.plan.deferred.entry(key.to_string()).or_default() += times;
        }
    }

    /// A new group of `members`.
    fn wrap(&mut self, members: Vec<ItemRef>, clip: Option<Vec<Vec<Anchor>>>) -> ItemRef {
        self.plan.groups.push(Group {
            members,
            clip,
            ..Group::default()
        });
        ItemRef {
            kind: Kind::Group,
            index: self.plan.groups.len() - 1,
        }
    }

    /// Put the effect groups of a layer on the plan; `items` holds what each
    /// item of the layer became.
    pub(super) fn effects(&mut self, items: &[Option<ItemRef>], effects: &LayerEffects) {
        for (key, n) in &effects.losses {
            self.defer_times(key, *n);
        }
        let groups = &effects.groups;
        let mut children: Vec<Vec<usize>> = vec![Vec::new(); groups.len()];
        for (i, g) in groups.iter().enumerate() {
            if let Some(p) = g.parent.filter(|p| *p < i) {
                children[p].push(i);
            }
        }
        // What each group became; none where it painted nothing.
        let mut nodes: Vec<Option<ItemRef>> = vec![None; groups.len()];
        for (i, g) in groups.iter().enumerate().rev() {
            for loss in &g.losses {
                self.defer_times(&loss.code, loss.count);
            }
            // Its own items and its child groups, in paint order.
            let in_child = |at: usize| {
                children[i]
                    .iter()
                    .any(|c| (groups[*c].start..groups[*c].end).contains(&at))
            };
            let mut members: Vec<(usize, ItemRef)> = (g.start..g.end)
                .filter(|at| !in_child(*at))
                .filter_map(|at| Some((at, (*items.get(at)?)?)))
                .collect();
            members.extend(
                children[i]
                    .iter()
                    .filter_map(|c| Some((groups[*c].start, nodes[*c]?))),
            );
            members.sort_by_key(|(at, _)| *at);
            let members: Vec<ItemRef> = members.into_iter().map(|(_, r)| r).collect();
            if !members.is_empty() {
                nodes[i] = Some(self.group(g, members));
            }
        }
    }

    fn group(&mut self, g: &SceneEffectGroup, members: Vec<ItemRef>) -> ItemRef {
        let mut opacity = dec(g.opacity);
        let mut shadows = Vec::new();
        let mut picture = Vec::new();
        for f in &g.filters {
            match f {
                CssFilter::Opacity { amount } => opacity *= dec(*amount),
                CssFilter::DropShadow { .. } => shadows.push(f),
                CssFilter::Url => self.defer("filter.url"),
                CssFilter::Blur { .. } | CssFilter::Color { .. } => picture.push(f.clone()),
            }
        }
        let mut clip = None;
        if let Some(path) = &g.clip {
            clip = subpaths(path).map(|(s, _)| s);
            if clip.is_none() {
                self.defer("clipPath.degenerate");
            }
        }
        // One member and no clip: the member carries the effects itself.
        let mut node = match members[..] {
            [one] if clip.is_none() => one,
            _ => self.wrap(members.clone(), None),
        };
        // The mask goes on the one item it masks, inside a clip group.
        if !g.mask.is_empty() {
            let target = match members[..] {
                [one] => one,
                _ => node,
            };
            let mask = self.mask(&g.mask, target);
            match (target.kind, mask) {
                (Kind::Group, _) => self.defer("mask.group"),
                (Kind::Text, _) => self.defer("mask.text"),
                (_, None) => self.defer("mask.unsupported"),
                (_, Some(mask)) => self.plan.masks.push(mask),
            }
        }
        if let Some(clip) = clip {
            // The clip group is the group just made of the members.
            match self.plan.groups.get_mut(node.index) {
                Some(group) if node.kind == Kind::Group && group.clip.is_none() => {
                    group.clip = Some(clip);
                }
                _ => node = self.wrap(vec![node], Some(clip)),
            }
        }
        if let Some(blend) = &g.blend {
            // One that a child group blended already is wrapped, so both
            // modes apply in the CSS order.
            if self.plan.look(node).is_some_and(|l| l.blend.is_some()) {
                node = self.wrap(vec![node], None);
            }
            if let Some(look) = self.plan.look(node) {
                look.blend = Some(blend.clone());
            }
        }
        if opacity < 1.0 {
            if let Some(look) = self.plan.look(node) {
                let v = js::round(look.opacity.unwrap_or(100.0) * opacity.max(0.0) * 10.0) / 10.0;
                look.opacity = Some(v).filter(|v| *v < 100.0);
            }
        }
        if g.isolate && node.kind == Kind::Group {
            self.plan.groups[node.index].isolate = true;
        }
        if !picture.is_empty() {
            self.picture_filters(node, &picture);
        }
        for (i, f) in shadows.into_iter().enumerate() {
            self.drop_shadow(node, f, i == 0);
        }
        node
    }

    /// Colour functions and blurs: one picture's filter stack, an inner
    /// element's first, as CSS applies them.
    fn picture_filters(&mut self, node: ItemRef, filters: &[CssFilter]) {
        if node.kind != Kind::Image {
            for f in filters {
                match f {
                    CssFilter::Color { function, .. } => self.defer(format!("filter.{function}")),
                    _ => self.defer("filter.blur"),
                }
            }
            return;
        }
        let image = &mut self.plan.images[node.index];
        let wide = image.bounds[3] - image.bounds[1];
        let px_per_pt = if wide > 0.0 {
            f64::from(image.width) / wide
        } else {
            1.0
        };
        let (ops, lost) = filter_ops(filters, px_per_pt);
        image.adjustments.extend(ops);
        for key in lost {
            self.defer(key);
        }
    }

    fn drop_shadow(&mut self, node: ItemRef, filter: &CssFilter, first: bool) {
        let CssFilter::DropShadow {
            dx,
            dy,
            blur,
            r,
            g,
            b,
            a,
        } = filter
        else {
            return;
        };
        if !first {
            return self.defer("filter.dropShadow.multiple");
        }
        if node.kind == Kind::Group {
            return self.defer("filter.dropShadow.group");
        }
        if self.plan.look(node).is_none_or(|l| l.shadow.is_some()) {
            return self.defer("filter.dropShadow.stacked");
        }
        let Some(color_id) = self.swatch([dec(*r), dec(*g), dec(*b), 1.0]) else {
            return;
        };
        if let Some(look) = self.plan.look(node) {
            look.shadow = Some(Shadow {
                x_offset: dec(*dx),
                y_offset: dec(*dy),
                size: dec(*blur),
                opacity_pct: percent(dec(*a)),
                color_id,
            });
        }
    }

    /// The opacity mask a CSS mask's paint makes: one gradient, its alpha as
    /// levels of grey, or one picture. Anything else has no twin.
    fn mask(&mut self, paint: &[SceneItem], target: ItemRef) -> Option<Mask> {
        match paint {
            [SceneItem::Image {
                rgba,
                width,
                height,
                x,
                y,
                w,
                h,
            }] => {
                let (x, y) = (dec(*x), dec(*y));
                Some(Mask {
                    target,
                    bounds: [y, x, y + dec(*h), x + dec(*w)],
                    paint: MaskPaint::Image {
                        png: png(rgba, *width, *height)?,
                    },
                })
            }
            [SceneItem::FillPathGradient { path, gradient }] => {
                let bounds = bounds_of(path)?;
                let (gradient_id, gradient) = self.gradient(&grey(gradient))?;
                Some(Mask {
                    target,
                    bounds,
                    paint: MaskPaint::Gradient {
                        gradient_id,
                        gradient,
                    },
                })
            }
            _ => None,
        }
    }
}
