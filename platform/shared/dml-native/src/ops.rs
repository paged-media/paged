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

//! The lowering kit in Rust (extensions ADR 347; engine ADR 1045): a look
//! ([`NativeFx`]) and a table as the engine's own operations.
//!
//! A module that lowers a foreign format onto native page items decides an
//! item's look and a table's grid in its own code. This file is the ONE
//! translation of that into [`Mutation`]s for every module's Rust; what a
//! plug-in's TypeScript uses is `@paged-media/plugin-sdk`'s
//! `lowering.ts` and `lowering-table.ts`, held to the same corpus
//! (`plugin-sdk/test/lowering-corpus.json`).
//!
//! PURE: data in, operations out.

use std::collections::HashSet;

use paged_mutate::operation::{
    EffectEntrySpec, EffectKind, GradientFeatherSpec, GradientFeatherStopSpec, GradientSpec,
    GradientStopSpec, SwatchSpec,
};
pub use paged_mutate::{PropertyPath, Value};
pub use paged_wire::{ElementId, Mutation, PageId, TextCellAddr};

use crate::native::{NativeEffect, NativeFx, NativeGradient};

/// Write one property of `target`.
pub fn set(target: &ElementId, path: PropertyPath, value: Value) -> Mutation {
    Mutation::SetElementProperty {
        element_id: target.clone(),
        path,
        value,
    }
}

/// A length, angle or percentage.
pub fn len(v: f64) -> Value {
    Value::Length(Some(v as f32))
}

/// A text value.
pub fn text(v: impl Into<String>) -> Value {
    Value::Text(v.into())
}

/// A swatch by its id.
pub fn color_ref(id: impl Into<String>) -> Value {
    Value::ColorRef(Some(id.into()))
}

/// What the module decides for [`fx_ops`].
pub struct FxOptions<'a> {
    /// The item the operations write: an id, a `$h:` handle bound earlier in
    /// the batch, or the batch's `$created` sentinel.
    pub target: ElementId,
    /// The swatch (`Color/…`) a `#RRGGBB` colour is painted with.
    pub color: &'a dyn Fn(&str) -> String,
    /// The gradient swatch a gradient fill is painted with. Without it the
    /// module paints the fill itself, and only the gradient's placement is
    /// written.
    pub gradient: Option<&'a dyn Fn(&NativeGradient) -> String>,
    /// Where the item's box starts, in the coordinates the engine reads the
    /// item's gradient start in: the spread for a page item, `(0, 0)` for an
    /// anchored frame. Without it no start is written, and the engine's
    /// default placement stands.
    pub origin: Option<(f64, f64)>,
    /// Whether the item has a fill: a line does not, and takes neither the
    /// gradient nor the gradient feather.
    pub filled: bool,
}

/// The operations that give an item its look: fill or gradient, outline,
/// opacity, drop and inner shadow, glow, soft edge, gradient feather and the
/// effect stack, in that order. Nothing for an empty look.
///
/// Every path is a free frame's own, which since engine ADR 1045 reaches an
/// anchored frame too: one translation serves both.
pub fn fx_ops(fx: &NativeFx, opts: &FxOptions) -> Vec<Mutation> {
    use PropertyPath as P;
    let mut ops = Vec::new();
    let mut put = |path, value| ops.push(set(&opts.target, path, value));
    let f = |v: f32| Value::Length(Some(v));
    let on = || Value::Bool(true);
    let color = |hex: &str| color_ref((opts.color)(hex));
    let filled = opts.filled;
    let g = fx.gradient.as_ref().filter(|_| filled);
    match (g, opts.gradient, &fx.fill) {
        (Some(g), Some(id), _) => put(P::FrameFillColor, color_ref(id(g))),
        (_, _, Some(hex)) if filled => put(P::FrameFillColor, color(hex)),
        _ => {}
    }
    if let Some(g) = g {
        if let Some(a) = g.angle {
            put(P::FrameGradientFillAngle, f(a));
        }
        if let Some(l) = g.length {
            put(P::FrameGradientFillLength, f(l));
        }
        if let (Some(s), Some(o)) = (g.start, opts.origin) {
            put(
                P::FrameGradientFillStart,
                Value::Lengths(vec![(o.0 + s.0) as f32, (o.1 + s.1) as f32]),
            );
        }
    }
    if let Some(s) = &fx.stroke {
        put(P::FrameStrokeColor, color(&s.color));
        put(P::FrameStrokeWeight, f(s.weight));
        if let Some(k) = &s.kind {
            put(P::FrameStrokeType, text(k));
        }
        if !s.dash.is_empty() {
            put(P::FrameStrokeDashArray, Value::Lengths(s.dash.clone()));
        }
        if let Some(c) = &s.cap {
            put(P::FrameStrokeEndCap, text(c));
        }
        if let Some(j) = &s.join {
            put(P::FrameStrokeJoin, text(j));
        }
        if let Some(m) = s.miter_limit {
            put(P::FrameStrokeMiterLimit, f(m));
        }
    }
    if let Some(o) = fx.opacity {
        put(P::FrameOpacity, f(o));
    }
    if let Some(d) = &fx.drop_shadow {
        put(P::FrameDropShadow, on());
        put(P::FrameDropShadowXOffset, f(d.x_offset));
        put(P::FrameDropShadowYOffset, f(d.y_offset));
        put(P::FrameDropShadowSize, f(d.size));
        put(P::FrameDropShadowOpacity, f(d.opacity));
        put(P::FrameDropShadowColor, color(&d.color));
    }
    if let Some(i) = &fx.inner_shadow {
        put(P::FrameInnerShadowEnabled, on());
        put(P::FrameInnerShadowBlendMode, text("Normal"));
        put(P::FrameInnerShadowAngle, f(i.angle));
        put(P::FrameInnerShadowDistance, f(i.distance));
        put(P::FrameInnerShadowSize, f(i.size));
        put(P::FrameInnerShadowOpacity, f(i.opacity));
        put(P::FrameInnerShadowColor, color(&i.color));
    }
    if let Some(o) = &fx.outer_glow {
        put(P::FrameOuterGlowEnabled, on());
        put(P::FrameOuterGlowBlendMode, text("Normal"));
        put(P::FrameOuterGlowSize, f(o.size));
        put(P::FrameOuterGlowOpacity, f(o.opacity));
        put(P::FrameOuterGlowColor, color(&o.color));
    }
    if let Some(w) = fx.feather {
        put(P::FrameFeatherEnabled, on());
        put(P::FrameFeatherWidth, f(w));
    }
    if let Some(gf) = fx.gradient_feather.as_ref().filter(|_| filled) {
        put(
            P::FrameGradientFeather,
            Value::GradientFeather(Some(GradientFeatherSpec {
                gradient_type: Some(gf.gradient_type.clone()),
                start_point: None,
                end_point: None,
                angle_deg: gf.angle,
                stops: gf
                    .stops
                    .iter()
                    .map(|&(location_pct, alpha_pct)| GradientFeatherStopSpec {
                        stop_color: None,
                        location_pct,
                        alpha_pct,
                        midpoint_pct: 0.0,
                    })
                    .collect(),
            })),
        );
    }
    // The stack last: its InDesign entries take the parameters written
    // above; an unfilled item draws no gradient feather, so it names none.
    let entries: Vec<EffectEntrySpec> = fx
        .effect_stack
        .iter()
        .filter(|e| filled || e.kind != "gradientFeather")
        .filter_map(|e| effect_entry(e, opts.color))
        .collect();
    if !entries.is_empty() {
        put(
            P::FrameEffectStack,
            Value::EffectStack {
                entries,
                prev: None,
            },
        );
    }
    ops
}

/// One stack entry, its colour as a swatch; none for a kind the engine has
/// no effect for.
fn effect_entry(e: &NativeEffect, color: &dyn Fn(&str) -> String) -> Option<EffectEntrySpec> {
    let mut spec = EffectEntrySpec::new(EffectKind::from_name(&e.kind)?);
    spec.blend_mode = e.blend_mode.clone();
    spec.opacity_pct = e.opacity_pct;
    spec.radius_pt = e.radius_pt;
    spec.color = e.color.as_deref().map(color);
    spec.distance_pt = e.distance_pt;
    spec.size_pct = e.size_pct;
    spec.start_opacity_pct = e.start_opacity_pct;
    spec.end_opacity_pct = e.end_opacity_pct;
    spec.blur_pt = e.blur_pt;
    Some(spec)
}

/// `#rgb` / `#RRGGBB` (any case, `#` optional, surrounding space ignored) as
/// the upper-case `RRGGBB`, or none when it is not a hex colour.
pub fn hex_body(hex: &str) -> Option<String> {
    let t = hex.trim();
    let b = t.strip_prefix('#').unwrap_or(t);
    if !b.bytes().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    match b.len() {
        6 => Some(b.to_ascii_uppercase()),
        3 => Some(
            b.chars()
                .flat_map(|c| [c, c])
                .collect::<String>()
                .to_ascii_uppercase(),
        ),
        _ => None,
    }
}

/// A canonical hex body as its 0..255 channels.
pub fn hex_rgb(body: &str) -> [u8; 3] {
    let n = u32::from_str_radix(body, 16).unwrap_or(0);
    [(n >> 16) as u8, (n >> 8) as u8, n as u8]
}

/// The content-addressed id of a gradient swatch under `prefix`
/// (`Gradient/u…`): its kind and its stops, so the same ramp is ONE swatch
/// however often it is used or lowered.
pub fn gradient_id(prefix: &str, g: &NativeGradient) -> String {
    let stops: Vec<String> = g
        .stops
        .iter()
        .map(|(at, hex)| {
            // To the thousandth, `.` as `p`.
            let at = (*at as f64 * 1000.0).round() / 1000.0;
            format!(
                "{}-{}",
                at.to_string().replace('.', "p"),
                hex_body(hex).unwrap_or_else(|| "000000".into())
            )
        })
        .collect();
    let kind = if g.kind == "radial" { "R" } else { "L" };
    format!("{prefix}{kind}-{}", stops.join("-"))
}

/// The ids the document already holds, read before the batch. The engine
/// refuses a duplicate create, and the refusal fails the whole batch, so a
/// caller that could not read them passes `None` and nothing is minted: that
/// costs the colours, never the batch.
pub type KnownIds<'a> = Option<&'a HashSet<String>>;

/// The `createSwatch` operations for every distinct swatch the document does
/// not hold yet, in first-use order.
pub fn swatch_mint_ops(
    swatches: impl IntoIterator<Item = SwatchSpec>,
    known: KnownIds,
) -> Vec<Mutation> {
    let Some(known) = known else {
        return Vec::new();
    };
    let mut seen = HashSet::new();
    swatches
        .into_iter()
        .filter(|s| {
            let id = s.self_id.clone().unwrap_or_default();
            !known.contains(&id) && seen.insert(id)
        })
        .map(|spec| Mutation::CreateSwatch { spec })
        .collect()
}

/// The `createGradient` operations for every distinct gradient the document
/// does not hold yet, in first-use order. `name` counts the gradients this
/// call mints.
pub fn gradient_mint_ops<'g>(
    gradients: impl IntoIterator<Item = &'g NativeGradient>,
    prefix: &str,
    color: &dyn Fn(&str) -> String,
    name: &dyn Fn(usize) -> String,
    known: KnownIds,
) -> Vec<Mutation> {
    let Some(known) = known else {
        return Vec::new();
    };
    let mut seen = HashSet::new();
    let mut ops = Vec::new();
    for g in gradients {
        let id = gradient_id(prefix, g);
        if known.contains(&id) || !seen.insert(id.clone()) {
            continue;
        }
        ops.push(Mutation::CreateGradient {
            spec: GradientSpec {
                self_id: Some(id),
                name: Some(name(seen.len())),
                kind: if g.kind == "radial" {
                    "Radial"
                } else {
                    "Linear"
                }
                .into(),
                stops: g
                    .stops
                    .iter()
                    .map(|(at, hex)| GradientStopSpec {
                        stop_color: color(hex),
                        location_pct: *at,
                        midpoint_pct: None,
                        opacity_pct: None,
                        color: None,
                    })
                    .collect(),
            },
        });
    }
    ops
}

/// A native table's cells, addressed by the story it stands in and its id
/// (or the handles bound to them earlier in the batch).
#[derive(Clone, Copy, Debug)]
pub struct TableRef<'a> {
    pub story: &'a str,
    pub table: &'a str,
    /// The table's row the module's row 0 is: the rows of a header band the
    /// host added above them.
    pub first_row: usize,
}

impl<'a> TableRef<'a> {
    /// The table `table` in `story`, the module's rows from its first row on.
    pub fn new(story: &'a str, table: &'a str) -> Self {
        TableRef {
            story,
            table,
            first_row: 0,
        }
    }

    /// The table's row of the module's `row`.
    pub fn row(&self, row: usize) -> u32 {
        (row + self.first_row) as u32
    }

    /// The cell as an element.
    pub fn cell(&self, row: usize, col: usize) -> ElementId {
        ElementId::TableCell {
            story_id: self.story.into(),
            table_id: self.table.into(),
            row: self.row(row),
            col: col as u32,
        }
    }

    /// The cell as the place text goes.
    pub fn addr(&self, row: usize, col: usize) -> TextCellAddr {
        TextCellAddr {
            table_id: self.table.into(),
            row: self.row(row),
            col: col as u32,
        }
    }

    /// `[start, end)` of the cell's text, in characters.
    pub fn text_range(&self, row: usize, col: usize, start: u32, end: u32) -> ElementId {
        ElementId::StoryRange {
            story_id: self.story.into(),
            start,
            end,
            cell: Some(self.addr(row, col)),
            paragraph: None,
        }
    }

    /// Text at the start of a cell.
    pub fn insert_text(&self, row: usize, col: usize, text: &str) -> Mutation {
        Mutation::InsertText {
            story_id: self.story.into(),
            offset: 0,
            text: text.into(),
            cell: Some(self.addr(row, col)),
        }
    }

    /// A property of a cell.
    pub fn set(&self, row: usize, col: usize, path: PropertyPath, value: Value) -> Mutation {
        set(&self.cell(row, col), path, value)
    }

    /// A merged area, by its top-left cell.
    pub fn span(&self, row: usize, col: usize, row_span: usize, column_span: usize) -> Mutation {
        Mutation::SetCellSpan {
            story_id: self.story.into(),
            table_id: self.table.into(),
            row: self.row(row),
            col: col as u32,
            row_span: row_span as u32,
            column_span: column_span as u32,
        }
    }

    /// A row's height; without `auto_grow` the row keeps it exactly.
    pub fn row_height(&self, row: usize, height: Option<f64>, auto_grow: bool) -> Mutation {
        Mutation::SetRowHeight {
            story_id: self.story.into(),
            table_id: self.table.into(),
            row: self.row(row),
            height: height.map(|h| h as f32),
            auto_grow: Some(auto_grow),
        }
    }
}
