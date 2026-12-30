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

//! Brushes and width profiles (engine ADR 1561): the program's, the
//! document's own, and how a stroke takes them. Both are entries of an item's
//! effect stack, the width profile before the brush that is drawn with it.

use paged_mutate::operation::{EffectEntrySpec, EffectKind};
use paged_vector_ops::path::{box_of, Table, P};
use paged_wire::brush_ops::{
    ApplyBrush, ApplyWidthProfile, BrushInfo, BrushLibrary, BrushOutline, BrushSettings, BrushType,
    SaveBrush, WidthProfileInfo,
};
use serde::Deserialize;
use serde_json::{json, Value as Json};

use super::super::envelope::stacked_on;
use super::super::Ops;
use super::store::{part, Library};
use crate::element_selection::ElementId;
use crate::model::CanvasModel;

const BRUSHES: Library = Library {
    name: "brushes",
    version: 1,
    list: "brushes",
};

/// Where an older version kept the brushes of a document.
const OLDER: &str = "brushes/library.json";

/// The settings of a brush that says nothing.
const USUAL: BrushSettings = BrushSettings {
    scale_pct: Some(100.0),
    spacing_pct: Some(100.0),
    scatter_pct: Some(0.0),
    rotate_deg: Some(0.0),
    rotate_variation_deg: Some(0.0),
    size_min_pct: Some(100.0),
    flip_along: Some(false),
    flip_across: Some(false),
    tile_aspect: Some(1.0),
    bristles: Some(24),
    bristle_thickness_pct: Some(12.0),
    seed: Some(0),
};

/// `over`, and `under` where it says nothing.
fn over(over: &BrushSettings, under: &BrushSettings) -> BrushSettings {
    BrushSettings {
        scale_pct: over.scale_pct.or(under.scale_pct),
        spacing_pct: over.spacing_pct.or(under.spacing_pct),
        scatter_pct: over.scatter_pct.or(under.scatter_pct),
        rotate_deg: over.rotate_deg.or(under.rotate_deg),
        rotate_variation_deg: over.rotate_variation_deg.or(under.rotate_variation_deg),
        size_min_pct: over.size_min_pct.or(under.size_min_pct),
        flip_along: over.flip_along.or(under.flip_along),
        flip_across: over.flip_across.or(under.flip_across),
        tile_aspect: over.tile_aspect.or(under.tile_aspect),
        bristles: over.bristles.or(under.bristles),
        bristle_thickness_pct: over.bristle_thickness_pct.or(under.bristle_thickness_pct),
        seed: over.seed.or(under.seed),
    }
}

/// The settings are in range.
fn checked(s: &BrushSettings) -> Result<(), String> {
    let ranges = [
        ("scalePct", s.scale_pct, 1.0, 10_000.0),
        ("spacingPct", s.spacing_pct, 1.0, 10_000.0),
        ("scatterPct", s.scatter_pct, 0.0, 10_000.0),
        ("rotateDeg", s.rotate_deg, -360.0, 360.0),
        ("rotateVariationDeg", s.rotate_variation_deg, 0.0, 180.0),
        ("sizeMinPct", s.size_min_pct, 0.0, 100.0),
        ("tileAspect", s.tile_aspect, 0.01, 100.0),
        ("bristles", s.bristles.map(|b| b as f32), 1.0, 200.0),
        ("bristleThicknessPct", s.bristle_thickness_pct, 0.1, 100.0),
    ];
    for (name, value, least, most) in ranges {
        if value.is_some_and(|v| !(least..=most).contains(&v)) {
            return Err(format!("{name} is between {least} and {most}"));
        }
    }
    Ok(())
}

fn word(of: BrushType) -> &'static str {
    match of {
        BrushType::Art => "art",
        BrushType::Scatter => "scatter",
        BrushType::Pattern => "pattern",
        BrushType::Bristle => "bristle",
    }
}

fn give(entry: &mut EffectEntrySpec, s: &BrushSettings) {
    let b = entry;
    b.scale_pct = s.scale_pct.or(b.scale_pct);
    b.spacing_pct = s.spacing_pct.or(b.spacing_pct);
    b.scatter_pct = s.scatter_pct.or(b.scatter_pct);
    b.rotate_deg = s.rotate_deg.or(b.rotate_deg);
    b.rotate_variation_deg = s.rotate_variation_deg.or(b.rotate_variation_deg);
    b.size_min_pct = s.size_min_pct.or(b.size_min_pct);
    b.flip_along = s.flip_along.or(b.flip_along);
    b.flip_across = s.flip_across.or(b.flip_across);
    b.tile_aspect = s.tile_aspect.or(b.tile_aspect);
    b.bristles = s.bristles.or(b.bristles);
    b.bristle_thickness_pct = s.bristle_thickness_pct.or(b.bristle_thickness_pct);
    b.seed = s.seed.or(b.seed);
}

fn entry_of(brush: &BrushInfo) -> EffectEntrySpec {
    let mut entry = EffectEntrySpec {
        brush_type: Some(word(brush.brush_type).to_string()),
        ..EffectEntrySpec::new(EffectKind::Brush)
    };
    give(&mut entry, &over(&brush.settings, &USUAL));
    if let Some(art) = brush.art.as_ref().filter(|a| !a.nodes.is_empty()) {
        entry.art_nodes = Some(art.nodes.clone());
        entry.art_starts = Some(art.starts.clone());
        entry.art_closed = Some(art.closed.clone());
    }
    entry
}

/// `stack` with `entry` in the place of the first of its kind and no other of
/// that kind; a width profile goes before the brush that is drawn with it.
fn with(stack: &[EffectEntrySpec], entry: EffectEntrySpec) -> Vec<EffectEntrySpec> {
    let at = stack.iter().position(|e| e.kind == entry.kind);
    let mut rest = without(stack, entry.kind);
    let brush = || rest.iter().position(|e| e.kind == EffectKind::Brush);
    let at = at.or_else(|| brush().filter(|_| entry.kind == EffectKind::WidthProfile));
    let at = at.unwrap_or(rest.len()).min(rest.len());
    rest.insert(at, entry);
    rest
}

fn without(stack: &[EffectEntrySpec], kind: EffectKind) -> Vec<EffectEntrySpec> {
    let others = stack.iter().filter(|e| e.kind != kind);
    others.cloned().collect()
}

fn takes_a_stroke_style(id: &ElementId) -> bool {
    matches!(
        id,
        ElementId::Polygon(_)
            | ElementId::Rectangle(_)
            | ElementId::Oval(_)
            | ElementId::TextFrame(_)
    )
}

/// An outline in the box of a brush; none when it has no width or height.
fn art_of(table: &Table) -> Option<BrushOutline> {
    let hull = table.nodes.iter().flat_map(|n| [n.anchor, n.left, n.right]);
    let [left, top, right, bottom] = box_of(hull)?;
    let (w, h) = (right - left, bottom - top);
    if w <= 1e-6 || h <= 1e-6 {
        return None;
    }
    // Left of a path that runs to the right is up.
    let at = |p: P| [((p[0] - left) / w) as f32, (0.5 - (p[1] - top) / h) as f32];
    let nodes = table.nodes.iter().map(|n| {
        let [[x, y], [ix, iy], [ox, oy]] = [n.anchor, n.left, n.right].map(at);
        [x, y, ix, iy, ox, oy]
    });
    let contours = table.contours();
    Some(BrushOutline {
        nodes: nodes.collect(),
        starts: contours.iter().map(|c| c.from as u32).collect(),
        closed: contours.iter().map(|c| !c.open).collect(),
    })
}

fn brush(
    id: &str,
    name: &str,
    library: &str,
    brush_type: BrushType,
    settings: BrushSettings,
    art: Option<BrushOutline>,
) -> BrushInfo {
    BrushInfo {
        id: id.into(),
        name: name.into(),
        library: library.into(),
        brush_type,
        settings,
        art,
    }
}

fn corners(at: [[f32; 2]; 4]) -> Option<BrushOutline> {
    outline(at.map(|[x, y]| [x, y, x, y, x, y]))
}

fn outline(nodes: [[f32; 6]; 4]) -> Option<BrushOutline> {
    Some(BrushOutline {
        nodes: nodes.to_vec(),
        starts: vec![0],
        closed: vec![true],
    })
}

/// The brushes of the program, in the order they are shown.
fn built_in() -> Vec<BrushInfo> {
    use BrushType::{Art, Bristle, Pattern, Scatter};
    // A blade that swells near its start and thins to a point.
    let blade = outline([
        [0.0, 0.0, 0.0, 0.0, 0.05, -0.3],
        [0.25, -0.5, 0.12, -0.5, 0.5, -0.5],
        [1.0, 0.0, 0.8, -0.15, 0.8, 0.1],
        [0.25, 0.3, 0.5, 0.3, 0.1, 0.3],
    ]);
    let square = corners([[0.0, -0.5], [1.0, -0.5], [1.0, 0.5], [0.0, 0.5]]);
    let dash = corners([[0.1, -0.3], [0.9, -0.3], [0.9, 0.3], [0.1, 0.3]]);
    vec![
        brush(
            "tapered",
            "Tapered",
            "basic",
            Art,
            BrushSettings::default(),
            None,
        ),
        brush(
            "taperedThin",
            "Tapered, thin",
            "basic",
            Art,
            BrushSettings {
                scale_pct: Some(50.0),
                ..BrushSettings::default()
            },
            None,
        ),
        brush(
            "dots",
            "Dots",
            "basic",
            Scatter,
            BrushSettings {
                spacing_pct: Some(150.0),
                ..BrushSettings::default()
            },
            None,
        ),
        brush(
            "diamonds",
            "Diamonds",
            "basic",
            Pattern,
            BrushSettings::default(),
            None,
        ),
        brush(
            "roundBristle",
            "Round bristle",
            "artistic",
            Bristle,
            BrushSettings {
                bristles: Some(32),
                bristle_thickness_pct: Some(10.0),
                ..BrushSettings::default()
            },
            None,
        ),
        brush(
            "flatFan",
            "Flat fan",
            "artistic",
            Bristle,
            BrushSettings {
                bristles: Some(12),
                bristle_thickness_pct: Some(20.0),
                scale_pct: Some(140.0),
                ..BrushSettings::default()
            },
            None,
        ),
        brush(
            "swash",
            "Swash",
            "artistic",
            Art,
            BrushSettings::default(),
            blade,
        ),
        brush(
            "confetti",
            "Confetti",
            "decorative",
            Scatter,
            BrushSettings {
                spacing_pct: Some(120.0),
                scatter_pct: Some(120.0),
                rotate_variation_deg: Some(180.0),
                size_min_pct: Some(40.0),
                seed: Some(7),
                ..BrushSettings::default()
            },
            square,
        ),
        brush(
            "dashes",
            "Dashes",
            "decorative",
            Pattern,
            BrushSettings {
                tile_aspect: Some(3.0),
                ..BrushSettings::default()
            },
            dash,
        ),
        brush(
            "beads",
            "Beads",
            "decorative",
            Pattern,
            BrushSettings::default(),
            None,
        ),
    ]
}

/// The width profiles of the program.
fn profiles() -> Vec<WidthProfileInfo> {
    let of = |id: &str, name: &str, points: &[[f32; 2]]| WidthProfileInfo {
        id: id.into(),
        name: name.into(),
        points: points.to_vec(),
    };
    vec![
        of("uniform", "Uniform", &[]),
        of("lens", "Lens", &[[0.0, 0.0], [0.5, 1.0], [1.0, 0.0]]),
        of("taperEnd", "Taper to the end", &[[0.0, 1.0], [1.0, 0.0]]),
        of(
            "taperStart",
            "Taper from the start",
            &[[0.0, 0.0], [1.0, 1.0]],
        ),
        of("bulge", "Bulge", &[[0.0, 0.5], [0.5, 1.5], [1.0, 0.5]]),
        of("pinch", "Pinch", &[[0.0, 1.0], [0.5, 0.2], [1.0, 1.0]]),
        of(
            "teardrop",
            "Teardrop",
            &[[0.0, 0.0], [0.25, 1.0], [1.0, 0.0]],
        ),
    ]
}

/// A brush as a document keeps it.
fn kept(record: &Json) -> Option<BrushInfo> {
    let read = |key: &str| record.get(key).cloned().unwrap_or_default();
    Some(brush(
        record.get("id")?.as_str()?,
        record
            .get("name")
            .and_then(Json::as_str)
            .unwrap_or_default(),
        "document",
        BrushType::deserialize(&read("type")).ok()?,
        BrushSettings::deserialize(&read("options")).unwrap_or_default(),
        BrushOutline::deserialize(&read("art")).ok(),
    ))
}

impl CanvasModel {
    /// The stacks of `items` that `edit` changes.
    fn strokes(
        &self,
        op: &str,
        items: &[ElementId],
        edit: impl Fn(&[EffectEntrySpec]) -> Option<Vec<EffectEntrySpec>>,
    ) -> Ops {
        let mut items = self.leaf_items(op, items)?;
        items.retain(takes_a_stroke_style);
        let ops = items
            .iter()
            .filter_map(|id| Some(stacked_on(id, edit(&self.effect_stack(id))?)));
        Ok(ops.collect())
    }

    /// The brushes of the document.
    fn own_brushes(&self) -> Result<Json, String> {
        let library = self.library(BRUSHES)?;
        let empty = library["brushes"].as_array().is_none_or(Vec::is_empty);
        let older = self.recipe_part(&part(OLDER)).filter(|_| empty);
        let older = older.and_then(|text| serde_json::from_str::<Json>(&text).ok());
        let older = older.and_then(|v| v.get("brushes").filter(|b| b.is_array()).cloned());
        Ok(match older {
            Some(brushes) => json!({ "v": BRUSHES.version, "brushes": brushes }),
            None => library,
        })
    }

    /// The brushes and width profiles a stroke can take.
    pub(crate) fn brush_library(&self) -> BrushLibrary {
        let own = self.own_brushes().unwrap_or_default();
        let own = own["brushes"].as_array().into_iter().flatten();
        let mut brushes = built_in();
        brushes.extend(own.filter_map(kept));
        for b in &mut brushes {
            b.settings = over(&b.settings, &USUAL);
        }
        BrushLibrary {
            brushes,
            width_profiles: profiles(),
        }
    }

    pub(super) fn apply_brush(&self, a: &ApplyBrush) -> Ops {
        let op = "applyBrush";
        let settings = a.settings.clone().unwrap_or_default();
        checked(&settings).map_err(|why| format!("{op}: {why}"))?;
        let Some(id) = &a.brush else {
            let changed = |stack: &[EffectEntrySpec]| {
                let mut stack = stack.to_vec();
                let brush = stack.iter_mut().find(|e| e.kind == EffectKind::Brush)?;
                give(brush, &settings);
                Some(stack)
            };
            return self.styled_strokes(op, &a.items, "none of the items has a brush", changed);
        };
        let brushes = self.brush_library().brushes;
        let brush = brushes.iter().find(|b| b.id == *id);
        let brush = brush.ok_or_else(|| format!("{op}: there is no brush {id}"))?;
        let mut entry = entry_of(brush);
        give(&mut entry, &settings);
        let nothing = "no path, frame, oval or text frame is among the items";
        self.styled_strokes(op, &a.items, nothing, |stack| {
            Some(with(stack, entry.clone()))
        })
    }

    pub(super) fn remove_brush(&self, items: &[ElementId]) -> Ops {
        let has = |stack: &[EffectEntrySpec]| stack.iter().any(|e| e.kind == EffectKind::Brush);
        let nothing = "none of the items has a brush";
        self.styled_strokes("removeBrush", items, nothing, |stack| {
            has(stack).then(|| without(stack, EffectKind::Brush))
        })
    }

    pub(super) fn apply_width_profile(&self, a: &ApplyWidthProfile) -> Ops {
        let op = "applyWidthProfile";
        let points = match (&a.profile, &a.points) {
            (Some(id), None) => {
                let mut all = profiles().into_iter();
                let found = all.find(|p| p.id == *id).map(|p| p.points);
                found.ok_or_else(|| format!("{op}: there is no width profile {id}"))?
            }
            (None, Some(points)) => points.clone(),
            _ => return Err(format!("{op}: give a profile or points")),
        };
        if points.iter().flatten().any(|v| !v.is_finite()) || points.iter().any(|p| p[1] < 0.0) {
            return Err(format!("{op}: a width is a number, 0 or more"));
        }
        if points.is_empty() {
            let uniform = |stack: &[EffectEntrySpec]| {
                let any = stack.iter().any(|e| e.kind == EffectKind::WidthProfile);
                any.then(|| without(stack, EffectKind::WidthProfile))
            };
            // The uniform one already: nothing to do.
            return self.strokes(op, &a.items, uniform);
        }
        let entry = EffectEntrySpec {
            width_points: Some(points),
            ..EffectEntrySpec::new(EffectKind::WidthProfile)
        };
        let nothing = "no path, frame, oval or text frame is among the items";
        self.styled_strokes(op, &a.items, nothing, |stack| {
            Some(with(stack, entry.clone()))
        })
    }

    pub(super) fn save_brush(&self, s: &SaveBrush) -> Ops {
        let op = "saveBrush";
        if s.brush_type == BrushType::Bristle {
            return Err(format!("{op}: a bristle brush has no artwork"));
        }
        let drawn = self
            .drawn(&s.from)
            .filter(|_| takes_a_stroke_style(&s.from));
        let drawn = drawn.ok_or_else(|| format!("{op}: the item has no outline"))?;
        let art = art_of(&drawn.table);
        let art = art.ok_or_else(|| format!("{op}: the artwork has no width or no height"))?;
        let mut library = self.own_brushes().map_err(|why| format!("{op}: {why}"))?;
        let list = library["brushes"].as_array_mut();
        let list = list.ok_or_else(|| format!("{op}: the library is damaged"))?;
        let taken = |n: usize| {
            let id = format!("doc-{n}");
            list.iter().any(|b| b["id"] == id.as_str())
        };
        let n = (list.len() + 1..).find(|n| !taken(*n)).unwrap_or(1);
        let word = word(s.brush_type);
        let given = s.name.as_deref().map(str::trim).filter(|t| !t.is_empty());
        let name = given.map_or_else(
            || format!("{}{} {n}", word[..1].to_uppercase(), &word[1..]),
            str::to_string,
        );
        list.push(json!({
            "id": format!("doc-{n}"),
            "name": name,
            "library": "document",
            "type": word,
            "options": {},
            "art": art,
        }));
        Ok(vec![self.store_library(BRUSHES, &library)?])
    }

    fn styled_strokes(
        &self,
        op: &str,
        items: &[ElementId],
        nothing: &str,
        edit: impl Fn(&[EffectEntrySpec]) -> Option<Vec<EffectEntrySpec>>,
    ) -> Ops {
        let ops = self.strokes(op, items, edit)?;
        match ops.is_empty() {
            true => Err(format!("{op}: {nothing}")),
            false => Ok(ops),
        }
    }
}
