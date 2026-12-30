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

//! A blend: the steps between two shapes, or between the shapes of two
//! groups one by one, along a line or a path.

use paged_color::Cmm as _;
use paged_geom::affine64::multiply;
use paged_mutate::{GradientSpec, GradientStopSpec, PropertyPath, Value};
use paged_vector_ops::along::{rotate, translate, Easing, Metric};
use paged_vector_ops::blend::{
    matched, matched_ramps, mix, mix_ramps, smooth_steps, solid, Pair, Rgb, Stop,
};
use paged_vector_ops::path::{box_of, Box4, Table};
use paged_vector_ops::P;
use paged_wire::recipe_ops::{StepOrientation, BlendSettings, StepSpacing, RecipeEasing};
use paged_wire::Mutation;
use serde_json::json;

use super::links::Recipe;
use super::{is_shape, item_ref, item_refs, set, stamped, Draft, Ops, Params, Plan};
use crate::element_selection::ElementId;
use crate::model::color::{rgb_to_hex, working_color_of};
use crate::model::CanvasModel;

/// The most steps of one blend.
const MOST: usize = 200;

/// The steps a blend has when nothing says how many.
const STEPS: u32 = 3;

pub(super) fn settings(p: &Params) -> BlendSettings {
    let unit = |key: &str| Some(p.num(key, 1.0).clamp(0.0, 1.0));
    BlendSettings {
        spacing: Some(p.read("spacing").unwrap_or_default()),
        steps: Some(p.count("steps", STEPS)),
        distance_pt: Some(p.num("distancePt", 24.0).max(0.01)),
        orientation: Some(p.read("orientation").unwrap_or_default()),
        easing: Some(p.read("easing").unwrap_or_default()),
        easing_strength: unit("easingStrength"),
        color_easing: p.read("colorEasing"),
        color_easing_strength: unit("colorEasingStrength"),
        reverse_spine: Some(p.flag("reverseSpine", false)),
        reverse_front_to_back: Some(p.flag("reverseFrontToBack", false)),
        fit_to_artboard: Some(p.flag("fitToArtboard", true)),
    }
}

fn easing(of: Option<RecipeEasing>) -> Easing {
    match of.unwrap_or_default() {
        RecipeEasing::Linear => Easing::Linear,
        RecipeEasing::EaseIn => Easing::In,
        RecipeEasing::EaseOut => Easing::Out,
        RecipeEasing::EaseInOut => Easing::InOut,
    }
}

/// A swatch as a blend mixes it.
#[derive(Clone)]
struct Ink {
    reference: String,
    rgb: Rgb,
    /// Its process colours, when it is made of them.
    cmyk: Option<[f64; 4]>,
}

struct Ramp {
    kind: String,
    name: String,
    stops: Vec<Stop>,
}

/// A shape a blend runs from or to.
struct Key {
    id: ElementId,
    spread: usize,
    /// On its spread.
    table: Table,
    fill: Option<String>,
    stroke: Option<String>,
    weight: Option<f32>,
    fill_ink: Option<Ink>,
    stroke_ink: Option<Ink>,
    ramp: Option<Ramp>,
}

/// One shape of the first side, the one it becomes, and what is between.
struct Sides {
    from: Key,
    to: Key,
    pair: Pair,
    ramps: Option<(Vec<Stop>, Vec<Stop>, String, String)>,
}

fn middle(tables: &[&Table]) -> P {
    let points = tables.iter().flat_map(|t| t.nodes.iter());
    let points = points.flat_map(|n| [n.anchor, n.left, n.right]);
    let [top, left, bottom, right] = box_of(points).unwrap_or_default();
    [(left + right) / 2.0, (top + bottom) / 2.0]
}

/// The stops of the two ends, then the names of their gradients.
type Ramps = (Vec<Stop>, Vec<Stop>, String, String);

/// The two gradients with the same stops; none when neither shape has one.
fn ramps(a: &Key, b: &Key) -> Result<Option<Ramps>, String> {
    let Some(first) = a.ramp.as_ref().or(b.ramp.as_ref()) else {
        return Ok(None);
    };
    if let (Some(a), Some(b)) = (&a.ramp, &b.ramp) {
        if a.kind != b.kind {
            return Err(format!(
                "a {} gradient does not blend into a {} one",
                a.kind.to_lowercase(),
                b.kind.to_lowercase()
            ));
        }
    }
    let of = |key: &Key| match (&key.ramp, &key.fill_ink) {
        (Some(ramp), _) => Ok(ramp.stops.clone()),
        (None, Some(ink)) => Ok(solid(ink.rgb)),
        (None, None) => Err("one shape has a gradient and the other no colour".to_string()),
    };
    let (ra, rb) = matched_ramps(&of(a)?, &of(b)?)?;
    Ok(Some((ra, rb, first.kind.clone(), first.name.clone())))
}

impl CanvasModel {
    pub(super) fn new_blend(
        &self,
        plan: &Plan,
        items: &[ElementId],
        spine: Option<&ElementId>,
    ) -> Ops {
        let op = plan.op;
        let [a, b] = items else {
            return Err(format!("{op}: it takes two shapes, or two groups"));
        };
        let group = |id: &ElementId| matches!(id, ElementId::Group(_));
        let (keys, groups) = match (group(a), group(b)) {
            (false, false) => (vec![a.clone(), b.clone()], None),
            (true, true) => {
                let (from, to) = (self.leaves_of(a), self.leaves_of(b));
                if from.is_empty() || from.len() != to.len() {
                    return Err(format!(
                        "{op}: the groups hold {} and {} items; it takes the same number",
                        from.len(),
                        to.len()
                    ));
                }
                let pairs = from.into_iter().zip(to).flat_map(|(a, b)| [a, b]);
                (pairs.collect(), Some([a.clone(), b.clone()]))
            }
            _ => {
                return Err(format!(
                    "{op}: one of the two is a group and the other is not"
                ))
            }
        };
        self.blend(plan, &keys, groups, spine)
    }

    pub(super) fn blend_again(
        &self,
        plan: &Plan,
        recipe: &Recipe,
        path: Option<&ElementId>,
        straight: bool,
    ) -> Ops {
        let keys = recipe.source_ids();
        if keys.len() < 2 || !keys.len().is_multiple_of(2) {
            return Err(format!("{}: a shape of the blend is gone", plan.op));
        }
        let groups = match &keys[..] {
            [a, b, _, ..] => self.group_of(a).zip(self.group_of(b)),
            _ => None,
        };
        let groups = groups.filter(|(a, b)| a != b).map(|(a, b)| [a, b]);
        let present = recipe.aside.first().map(|l| &l.id);
        let spine = path.or(present.filter(|_| !straight));
        let mut ops = self.blend(plan, &keys, groups, spine)?;
        if let Some(role) = plan.spec.aside {
            let left = recipe.aside.iter().filter(|l| Some(&l.id) != spine);
            ops.extend(left.map(|l| l.unlinked(role)));
        }
        Ok(ops)
    }

    fn blend(
        &self,
        plan: &Plan,
        keys: &[ElementId],
        groups: Option<[ElementId; 2]>,
        spine: Option<&ElementId>,
    ) -> Ops {
        let op = plan.op;
        let s = settings(&plan.params);
        let mut sides = Vec::new();
        for pair in keys.as_chunks::<2>().0 {
            let (from, to) = (self.blend_key(op, &pair[0])?, self.blend_key(op, &pair[1])?);
            let cannot = |why: String| {
                let [a, b] = [&from, &to].map(|k| k.id.raw_id());
                format!("{op}: {a} and {b}: {why}")
            };
            sides.push(Sides {
                pair: matched(&from.table, &to.table).map_err(cannot)?,
                ramps: ramps(&from, &to).map_err(cannot)?,
                from,
                to,
            });
        }
        let spread = sides[0].from.spread;
        let elsewhere = |k: &Key| k.spread != spread;
        if sides.iter().any(|p| elsewhere(&p.from) || elsewhere(&p.to)) {
            return Err(format!("{op}: the shapes are not on one spread"));
        }

        let all = |side: fn(&Sides) -> &Table| middle(&sides.iter().map(side).collect::<Vec<_>>());
        let straight = Metric::of_line(all(|p| &p.from.table), all(|p| &p.to.table));
        let line = match spine {
            None => straight.clone(),
            Some(path) => {
                let (line, on) = self.spine(op, path)?;
                if on != spread {
                    return Err(format!("{op}: the path is on another spread"));
                }
                line
            }
        };
        let steps = step_count(op, &s, &line, &sides)?;
        let page = self.piece(op, &keys[0])?.page;
        let paper = self
            .page_box(page.as_ref())
            .filter(|_| s.fit_to_artboard == Some(true));
        let (page, origin) = self.page_for(op, spread, page.as_ref())?;

        let mut draft = Draft::new("blend");
        if let Some(before) = plan.before {
            draft.ops = self.taken_away(before);
        }
        let mut members: Vec<ElementId> = match &groups {
            Some(groups) => groups.to_vec(),
            None => keys.to_vec(),
        };
        // New items are in no group: the steps of shapes that are in one get a
        // group of their own.
        if self.held(plan, &members) {
            members.clear();
        }
        let own = members.len();
        let mut order: Vec<usize> = (1..=steps).collect();
        if s.reverse_front_to_back == Some(true) {
            order.reverse();
        }
        for index in order {
            let raw = index as f64 / (steps + 1) as f64;
            let shape = easing(s.easing).at(raw, s.easing_strength.unwrap_or(1.0));
            let colour = match s.color_easing {
                Some(of) => easing(Some(of)).at(raw, s.color_easing_strength.unwrap_or(1.0)),
                None => shape,
            };
            let along = match s.reverse_spine {
                Some(true) => 1.0 - shape,
                _ => shape,
            };
            let stand = line.place(along * line.length);
            let from = straight.place(shape * straight.length).point;
            let mut by = translate([stand.point[0] - from[0], stand.point[1] - from[1]]);
            if s.orientation == Some(StepOrientation::Path) {
                let turn = stand.tangent - straight.place(straight.length / 2.0).tangent;
                by = multiply(&rotate(turn, stand.point), &by);
            }
            for side in &sides {
                let table = side.pair.at(shape).map(&by);
                if !paper.is_none_or(|p| within(&table, p)) {
                    continue;
                }
                let id = draft.insert(&page, origin, &table);
                self.paint_step(&mut draft, &id, side, colour);
                let link = json!({ "blend": plan.id, "index": index, "t": shape });
                draft
                    .ops
                    .push(stamped(&id, &json!({}), "blendStep", Some(link)));
                members.push(id);
            }
        }
        if members.len() == own {
            return Err(format!("{op}: no step has room on the page"));
        }
        for (index, id) in keys.iter().enumerate() {
            let link = json!({ "blend": plan.id, "index": index });
            let label = self.recipe_links(id);
            draft.ops.push(stamped(id, &label, "blendKey", Some(link)));
        }
        if let Some(path) = spine {
            let link = json!({ "blend": plan.id });
            let label = self.recipe_links(path);
            draft
                .ops
                .push(stamped(path, &label, "blendSpine", Some(link)));
        }
        draft.group(members);
        let lists = vec![
            ("keys", item_refs(keys)),
            ("spine", spine.map(item_ref).unwrap_or_default()),
        ];
        self.kept(plan, draft.ops, &s, lists)
    }

    /// How long the line the steps follow is.
    pub(super) fn blend_length(&self, recipe: &Recipe) -> Option<f64> {
        if let Some(path) = recipe.aside.first() {
            return Some(self.spine("recipes", &path.id).ok()?.0.length);
        }
        let side = |first: usize| -> Vec<Table> {
            let keys = recipe.sources.iter().skip(first).step_by(2);
            let drawn = keys.filter_map(|l| self.drawn(&l.id));
            drawn.map(|d| d.on_spread()).collect()
        };
        let [a, b] = [side(0), side(1)].map(|t| middle(&t.iter().collect::<Vec<_>>()));
        Some(Metric::of_line(a, b).length)
    }

    fn blend_key(&self, op: &str, id: &ElementId) -> Result<Key, String> {
        let drawn = self.drawn(id).filter(|_| is_shape(id));
        let drawn = drawn.ok_or_else(|| format!("{op}: {}: not a shape", id.raw_id()))?;
        let look = self.look_of(id);
        Ok(Key {
            id: id.clone(),
            spread: drawn.spread,
            table: drawn.on_spread(),
            fill_ink: look.fill.as_deref().and_then(|r| self.ink(r)),
            stroke_ink: look.stroke.as_deref().and_then(|r| self.ink(r)),
            ramp: look.fill.as_deref().and_then(|r| self.ramp(r)),
            fill: look.fill,
            stroke: look.stroke,
            weight: look.weight,
        })
    }

    /// The colour a swatch shows.
    fn ink(&self, reference: &str) -> Option<Ink> {
        let entry = self.scene.palette.resolve(reference)?;
        let paged_color::LinearRgb(rgb) =
            self.active_cmm().resolve_display(working_color_of(entry)?);
        Some(Ink {
            reference: reference.to_string(),
            rgb: hex_rgb(&rgb_to_hex(rgb))?,
            cmyk: entry.effective_cmyk().map(|c| c.map(f64::from)),
        })
    }

    fn ramp(&self, reference: &str) -> Option<Ramp> {
        let detail = self.gradient_detail(reference)?;
        let stops = detail.stops.iter().map(|s| {
            Some(Stop {
                rgb: hex_rgb(&s.resolved_rgb_hex)?,
                location: f64::from(s.location_pct),
                midpoint: s.midpoint_pct.map_or(50.0, f64::from),
            })
        });
        let kind = match detail.kind.as_str() {
            "radial" => "Radial",
            "conic" => "Conic",
            _ => "Linear",
        };
        Some(Ramp {
            kind: kind.to_string(),
            name: detail.name,
            stops: stops
                .collect::<Option<Vec<_>>>()
                .filter(|s| !s.is_empty())?,
        })
    }

    fn paint_step(&self, draft: &mut Draft, id: &ElementId, side: &Sides, t: f64) {
        let (a, b) = (&side.from, &side.to);
        let fill = match &side.ramps {
            Some((from, to, kind, name)) => {
                let stops = mix_ramps(from, to, t);
                let name = format!("{name} {}%", (t * 100.0).round());
                Some(self.mixed_gradient(draft, kind, name, &stops))
            }
            None => self
                .mixed(draft, &a.fill_ink, &b.fill_ink, t)
                .or_else(|| a.fill.clone()),
        };
        let stroke = self.mixed(draft, &a.stroke_ink, &b.stroke_ink, t);
        draft.paint(id, fill, stroke.or_else(|| a.stroke.clone()));
        let weight = match (a.weight, b.weight) {
            (Some(a), Some(b)) => Some(a + (b - a) * t as f32),
            (a, _) => a,
        };
        if weight.is_some() {
            draft.ops.push(set(
                id,
                PropertyPath::FrameStrokeWeight,
                Value::Length(weight),
            ));
        }
    }

    /// The swatch between two; none when one of them is no colour. Process
    /// colours mix as such, everything else as it looks.
    fn mixed(
        &self,
        draft: &mut Draft,
        from: &Option<Ink>,
        to: &Option<Ink>,
        t: f64,
    ) -> Option<String> {
        let (a, b) = (from.as_ref()?, to.as_ref()?);
        if a.reference == b.reference || a.rgb == b.rgb && a.cmyk == b.cmyk {
            return Some(a.reference.clone());
        }
        if let (Some(a), Some(b)) = (a.cmyk, b.cmyk) {
            let part = |i: usize| (a[i] + (b[i] - a[i]) * t).round() as f32;
            return Some(draft.process(self, [0, 1, 2, 3].map(part)));
        }
        Some(draft.rgb(self, mix(a.rgb, b.rgb, t)))
    }

    /// The gradient swatch with these stops, which the document may have.
    fn mixed_gradient(
        &self,
        draft: &mut Draft,
        kind: &str,
        name: String,
        stops: &[Stop],
    ) -> String {
        let place = |v: f64| ((v * 1000.0).round() / 1000.0) as f32;
        let stops: Vec<GradientStopSpec> = stops
            .iter()
            .map(|s| GradientStopSpec {
                stop_color: draft.rgb(self, s.rgb),
                location_pct: place(s.location),
                midpoint_pct: Some(place(s.midpoint)),
                opacity_pct: None,
                color: None,
            })
            .collect();
        let content = json!([kind, stops]).to_string();
        let id = format!("Gradient/{:08x}", paged_pixel::fnv1a_32(content.as_bytes()));
        let there = self.scene.palette.gradients.contains_key(&id);
        if !there && !draft.inks.contains(&id) {
            draft.inks.push(id.clone());
            draft.ops.push(Mutation::CreateGradient {
                spec: GradientSpec {
                    self_id: Some(id.clone()),
                    name: Some(name),
                    kind: kind.to_string(),
                    stops,
                },
            });
        }
        id
    }
}

fn within(table: &Table, page: Box4) -> bool {
    let points = table.nodes.iter().map(|n| n.anchor);
    box_of(points)
        .is_none_or(|b| b[0] >= page[0] && b[1] >= page[1] && b[2] <= page[2] && b[3] <= page[3])
}

fn step_count(
    op: &str,
    s: &BlendSettings,
    line: &Metric,
    sides: &[Sides],
) -> Result<usize, String> {
    let asked = s.steps.unwrap_or(STEPS) as usize;
    let counted = match s.spacing.unwrap_or_default() {
        StepSpacing::Steps if asked > MOST => {
            return Err(format!("{op}: {asked} steps; a blend has at most {MOST}"));
        }
        StepSpacing::Steps => asked,
        StepSpacing::Distance if line.length > 0.0 => {
            let gaps = line.length / s.distance_pt.unwrap_or(1.0);
            (gaps.round() as usize).saturating_sub(1)
        }
        StepSpacing::Distance => STEPS as usize,
        StepSpacing::SmoothColor => {
            let between = sides.iter().filter_map(|p| {
                let (a, b) = (p.from.fill_ink.as_ref()?, p.to.fill_ink.as_ref()?);
                Some(smooth_steps(a.rgb, b.rgb))
            });
            between.max().unwrap_or(STEPS as usize)
        }
    };
    Ok(counted.clamp(1, MOST))
}

fn hex_rgb(hex: &str) -> Option<Rgb> {
    let digits = hex.strip_prefix('#')?;
    let part = |i: usize| u8::from_str_radix(digits.get(i..i + 2)?, 16).ok();
    Some([part(0)?, part(2)?, part(4)?].map(f64::from))
}
