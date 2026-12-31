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

//! The instances of a symbol: another symbol for them, new ones along a
//! line, and the brush of the symbolism tools (engine ADR 1557).

use paged_model::{SymbolDefinition, SymbolInstance};
use paged_mutate::{PropertyPath, Value};
use paged_vector_ops::path::{dist, Table, P};
use paged_vector_ops::symbolism::{brushed, sprayed, weight, Change, Instance, Spray};
use paged_wire::style_ops::{BrushSymbols, ReplaceSymbol, SpraySymbol, SymbolBrush};
use paged_wire::Mutation;

use super::{deleted, set, wide, wide_affine, Ops};
use crate::element_selection::ElementId;
use crate::model::CanvasModel;

/// How many instances one drag of the Symbol Sprayer places.
const SPRAYED: usize = 2000;

/// An instance the brush is over.
pub(super) struct Placed<'a> {
    pub id: ElementId,
    pub instance: &'a SymbolInstance,
}

impl CanvasModel {
    pub(super) fn symbol(&self, id: &str) -> Option<&SymbolDefinition> {
        self.scene.symbols.iter().find(|s| s.id == id)
    }

    /// The box of the instance `id` in the space of its symbol, and where it
    /// is.
    pub(super) fn placed(&self, id: &ElementId) -> Option<(Table, [f32; 6])> {
        let ElementId::Instance(raw) = id else {
            return None;
        };
        let spreads = self.scene.spreads.iter();
        let mut all = spreads.flat_map(|s| &s.spread.instances);
        let instance = all.find(|i| i.self_id.as_deref() == Some(raw))?;
        Some((own_box(instance), instance.item_transform))
    }

    /// The box of a symbol, placed.
    pub(super) fn placed_symbol(&self, id: &str) -> Option<Table> {
        let b = self.symbol(id)?.bounds;
        Some(Table::of_box(
            [b.top, b.left, b.bottom, b.right].map(f64::from),
        ))
    }

    pub(super) fn replace_symbol(&self, r: &ReplaceSymbol) -> Ops {
        let op = "replaceSymbol";
        if r.symbol.is_none() && !r.reset_transform {
            return Err(format!("{op}: takes another symbol, or resetTransform"));
        }
        if let Some(symbol) = r.symbol.as_deref().filter(|s| self.symbol(s).is_none()) {
            return Err(format!("{op}: the document has no symbol {symbol:?}"));
        }
        let mut ops = Vec::new();
        for id in &r.items {
            let (_, [.., x, y]) = self
                .placed(id)
                .ok_or_else(|| format!("{op}: {}: it is no instance of a symbol", id.raw_id()))?;
            let symbol = r.symbol.clone().map(Value::Text);
            ops.extend(symbol.map(|s| set(id, PropertyPath::SymbolInstanceSymbol, s)));
            if r.reset_transform {
                let own = Value::Transform(Some([1.0, 0.0, 0.0, 1.0, x, y]));
                ops.push(set(id, PropertyPath::FrameTransform, own));
            }
        }
        match ops.is_empty() {
            true => Err(format!("{op}: takes the instances of a symbol")),
            false => Ok(ops),
        }
    }

    pub(super) fn spray_symbol(&self, s: &SpraySymbol) -> Ops {
        let op = "spraySymbol";
        if self.symbol(&s.symbol).is_none() {
            return Err(format!("{op}: the document has no symbol {:?}", s.symbol));
        }
        if s.line.is_empty() {
            return Err(format!("{op}: a line has at least 1 point"));
        }
        self.place_of_page(op, &s.page)?;
        let how = s.settings.clone().unwrap_or_default();
        let or = |v: Option<f32>, otherwise: f32| f64::from(v.unwrap_or(otherwise));
        let spray = Spray {
            diameter: or(how.diameter, 100.0).max(1.0),
            intensity: or(how.intensity, 8.0),
            density: or(how.density, 5.0),
            size_scatter: or(how.size_scatter, 0.0),
            rotation_scatter: or(how.rotation_scatter, 0.0),
            follow: how.follow,
            seed: how.seed.unwrap_or(0x5eed),
        };
        let line: Vec<P> = s.line.iter().map(|p| wide(*p)).collect();
        let there = sprayed(&spray, &line);
        if there.len() > SPRAYED {
            return Err(format!(
                "{op}: that is {} instances, more than {SPRAYED}",
                there.len()
            ));
        }
        let place = |m: &[f64; 6]| {
            let [a, b, c, d, x, y] = m.map(|v| v as f32);
            Mutation::PlaceSymbolInstance {
                symbol_id: s.symbol.clone(),
                page_id: s.page.clone(),
                at: Some((x, y)),
                linear: Some([a, b, c, d]),
                nine_slice: None,
            }
        };
        Ok(there.iter().map(place).collect())
    }

    /// The instances the brush of `b` is about.
    fn brushable(&self, b: &BrushSymbols, spread: usize) -> Vec<Placed<'_>> {
        let there = &self.scene.spreads[spread].spread.instances;
        let named = there.iter().filter_map(|instance| {
            let id = ElementId::Instance(instance.self_id.clone()?);
            let wanted = match b.items.is_empty() {
                true => !instance.locked && instance.visible,
                false => b.items.contains(&id),
            };
            wanted.then_some(Placed { id, instance })
        });
        let named: Vec<Placed> = named.collect();
        let ids: Vec<ElementId> = named.iter().map(|p| p.id.clone()).collect();
        let on = self.element_geometry(&ids);
        let here = |p: &Placed| {
            on.iter()
                .any(|g| g.id == p.id && g.page_id.as_ref() == Some(&b.page))
        };
        named.into_iter().filter(here).collect()
    }

    pub(super) fn brush_symbols(&self, b: &BrushSymbols) -> Ops {
        let op = "brushSymbols";
        let (spread, line) = self.line_on(op, &b.page, &b.line, 1)?;
        let under = self.brushable(b, spread);
        if under.is_empty() {
            return Err(format!("{op}: the page has no instance of a symbol"));
        }
        let diameter = f64::from(b.diameter.unwrap_or(100.0)).max(1.0);
        let intensity = f64::from(b.intensity.unwrap_or(8.0));
        let before: Vec<Instance> = under.iter().map(|p| there(p.instance)).collect();
        let change = match b.brush {
            SymbolBrush::Shift => Change::Shift,
            SymbolBrush::Scrunch => Change::Scrunch,
            SymbolBrush::Size => Change::Size,
            SymbolBrush::Spin => Change::Spin,
            SymbolBrush::Stain => Change::Stain(b.color.unwrap_or([1.0, 0.0, 0.0]).map(f64::from)),
            SymbolBrush::Screen => Change::Screen,
            SymbolBrush::Remove => {
                let gone = under.iter().zip(&before).filter(|(_, i)| {
                    let near = |at: &P| weight(dist(i.centre(), *at), diameter);
                    line.iter().any(|at| near(at) > 0.0)
                });
                let ops = gone.map(|(p, _)| deleted(&p.id));
                return found(op, ops.collect());
            }
        };
        let after = brushed(&before, &line, change, diameter, intensity, b.reverse);
        let mut ops = Vec::new();
        for (placed, (was, is)) in under.iter().zip(before.iter().zip(&after)) {
            let mut change = |path, value| ops.push(set(&placed.id, path, value));
            if was.matrix != is.matrix {
                let there = Value::Transform(Some(is.matrix.map(|v| v as f32)));
                change(PropertyPath::FrameTransform, there);
            }
            if was.tint != is.tint {
                let tint = is.tint.map(|t| t.map(|v| v as f32).to_vec());
                let tint = Value::Lengths(tint.unwrap_or_default());
                change(PropertyPath::SymbolInstanceTint, tint);
            }
            if was.opacity != is.opacity {
                let opacity = Value::Length(Some(is.opacity as f32));
                change(PropertyPath::FrameOpacity, opacity);
            }
        }
        found(op, ops)
    }
}

fn found(op: &str, ops: Vec<Mutation>) -> Ops {
    match ops.is_empty() {
        true => Err(format!("{op}: the brush changes none of the instances")),
        false => Ok(ops),
    }
}

fn own_box(instance: &SymbolInstance) -> Table {
    let b = instance.bounds;
    Table::of_box([b.top, b.left, b.bottom, b.right].map(f64::from))
}

fn there(instance: &SymbolInstance) -> Instance {
    let b = instance.bounds;
    let tint = instance.overrides.tint.as_ref();
    Instance {
        matrix: wide_affine(Some(instance.item_transform)),
        own: [b.top, b.left, b.bottom, b.right].map(f64::from),
        tint: tint.map(|t| {
            let [r, g, b] = t.color.map(f64::from);
            [r, g, b, f64::from(t.amount)]
        }),
        opacity: f64::from(instance.overrides.opacity.unwrap_or(100.0)),
    }
}
