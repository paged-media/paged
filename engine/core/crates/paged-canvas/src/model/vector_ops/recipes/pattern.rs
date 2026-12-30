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

//! A pattern: tiles of artwork over a field, as items.

use paged_mutate::operation::{PatternColorSpec, PatternItemSpec, PatternSpec};
use paged_mutate::{PropertyPath, SwatchSpec, Value};
use paged_vector_ops::path::Box4;
use paged_vector_ops::placing::{on_page, Field, Layout};
use paged_vector_ops::Table;
use paged_wire::recipe_ops::{
    HorizontalOverlap, PatternLayout, PatternSettings, RecipeKind, ReleaseRecipe,
    SavePatternSwatch, TileOverlap, VerticalOverlap,
};
use paged_wire::Mutation;
use serde_json::json;

use super::super::{contour_lists, specs, swatch_spec};
use super::{around, given, item_refs, named, set, source_links, Draft, Ops, Params, Plan};
use crate::element_selection::ElementId;
use crate::model::CanvasModel;

/// The most copies one field makes.
const MOST: usize = 400;

/// The settings as they are used; `tile` stays unset while it follows the
/// artwork.
pub(super) fn settings(p: &Params) -> PatternSettings {
    let overlap: Option<TileOverlap> = p.read("overlap");
    let overlap = overlap.unwrap_or_default();
    let tile: Option<[f64; 2]> = p.0.contains_key("tile").then(|| p.pair("tile", [0.0; 2]));
    PatternSettings {
        layout: Some(p.read("layout").unwrap_or_default()),
        tile: tile.filter(|[w, h]| *w > 0.0 && *h > 0.0),
        spacing: Some(p.pair("spacing", [6.0, 6.0])),
        columns: Some(p.count("columns", 3)),
        rows: Some(p.count("rows", 3)),
        offset: Some(p.num("offset", 0.5).clamp(0.0, 1.0)),
        dim: Some(p.num("dim", 100.0).clamp(0.0, 100.0)),
        overlap: Some(TileOverlap {
            horizontal: Some(overlap.horizontal.unwrap_or_default()),
            vertical: Some(overlap.vertical.unwrap_or_default()),
        }),
        fit_to_artboard: Some(p.flag("fitToArtboard", true)),
    }
}

/// The field of tiles `artwork` of this size makes.
pub(super) fn field(s: &PatternSettings, [w, h]: [f64; 2]) -> Field {
    let [tile_w, tile_h] = s.tile.unwrap_or([w, h]);
    let [x, y] = s.spacing.unwrap_or_default();
    Field {
        layout: match s.layout.unwrap_or_default() {
            PatternLayout::Grid => Layout::Grid,
            PatternLayout::Brick => Layout::Brick,
            PatternLayout::Hex => Layout::Hex,
        },
        columns: s.columns.unwrap_or_default() as usize,
        rows: s.rows.unwrap_or_default() as usize,
        step: [tile_w + x, tile_h + y],
        shift: s.offset.unwrap_or_default(),
    }
}

impl CanvasModel {
    pub(super) fn pattern(&self, plan: &Plan, items: &[ElementId]) -> Ops {
        let op = plan.op;
        let s = settings(&plan.params);
        let sources = self.to_copy(op, items)?;
        let artwork = around(op, &sources)?;
        let size = [artwork[3] - artwork[1], artwork[2] - artwork[0]];
        if size.iter().any(|side| *side <= 0.0) {
            return Err(format!("{op}: the artwork has no size to tile"));
        }
        let mut tiles = field(&s, size).placements();
        let asked = (tiles.len() - 1) * sources.len();
        if asked > MOST {
            return Err(format!(
                "{op}: that is {asked} copies; a pattern has at most {MOST}"
            ));
        }
        let paper = self.page_box(sources[0].page.as_ref());
        if let (Some(paper), Some(true)) = (paper, s.fit_to_artboard) {
            tiles = on_page(tiles, artwork, paper);
        }
        tiles.remove(0);
        if tiles.is_empty() {
            return Err(format!("{op}: no tile has room on the page"));
        }
        // Later is in front.
        let overlap = s.overlap.clone().unwrap_or_default();
        let down = overlap.vertical != Some(VerticalOverlap::TopInFront);
        let along = overlap.horizontal != Some(HorizontalOverlap::LeftInFront);
        let turned = |forward: bool, i: usize| if forward { i as i64 } else { -(i as i64) };
        tiles.sort_by_key(|t| (turned(down, t.row), turned(along, t.column)));

        let mut draft = Draft::new("pattern");
        if let Some(before) = plan.before {
            draft.ops = self.taken_away(before);
        }
        let dim = s.dim.unwrap_or(100.0);
        let mut made = Vec::new();
        for tile in &tiles {
            for source in &sources {
                let link = json!({
                    "pattern": plan.id,
                    "of": super::item_ref(&source.id),
                    "col": tile.column,
                    "row": tile.row,
                });
                let id = draft.copy(source, &tile.matrix, "patternTile", link);
                if dim < 100.0 {
                    let own = f64::from(self.look_of(&source.id).opacity.unwrap_or(100.0));
                    let opacity = Value::Length(Some((dim * own / 100.0) as f32));
                    draft
                        .ops
                        .push(set(&id, PropertyPath::FrameOpacity, opacity));
                }
                made.push(id);
            }
        }
        draft.ops.extend(source_links(plan, &sources));
        let ids = sources.iter().map(|p| p.id.clone());
        if self.together(plan, items) {
            draft.group(ids.chain(made.iter().cloned()).collect());
        }
        draft.in_front(&made);
        let lists = vec![("sources", item_refs(sources.iter().map(|p| &p.id)))];
        self.kept(plan, draft.ops, &s, lists)
    }

    pub(super) fn save_pattern_swatch(&self, of: &SavePatternSwatch) -> Ops {
        let op = "savePatternSwatch";
        let recipe = self.recipe(op, &of.recipe)?;
        if recipe.spec.kind != RecipeKind::Pattern {
            return Err(format!("{op}: \"{}\" is not a pattern", recipe.id));
        }
        let sources = self.to_copy(op, &recipe.source_ids())?;
        let artwork = around(op, &sources)?;
        let params = Params::of(recipe.params(), &given(of.settings.as_ref()), &[]);
        let s = settings(&params);
        let beyond: Vec<String> = sources
            .iter()
            .filter_map(|p| {
                Some(format!(
                    "{} ({})",
                    p.id.raw_id(),
                    self.beyond_a_tile(&p.id)?
                ))
            })
            .collect();
        if !beyond.is_empty() {
            return Err(format!(
                "{op}: a swatch has plain fills and strokes only: {}",
                beyond.join(", ")
            ));
        }
        let items: Vec<PatternItemSpec> = sources
            .iter()
            .filter_map(|p| self.tile_item(&p.id, artwork))
            .collect();
        if items.is_empty() {
            return Err(format!("{op}: the artwork has no colour"));
        }

        let named_already = recipe
            .record
            .as_ref()
            .and_then(|r| r.get("swatch")?.as_str());
        let patterns = &self.scene.palette.patterns;
        let there = named_already.filter(|id| patterns.contains_key(*id));
        let name = named(&of.name).unwrap_or_else(|| recipe.name());
        let id = there.map_or_else(|| self.free_pattern_id(&name), str::to_string);
        let spec = SwatchSpec {
            pattern: Some(tile(&s, artwork, items)),
            ..swatch_spec(&id, name, "", Vec::new())
        };
        let mut ops = vec![match there {
            Some(id) => Mutation::EditSwatch {
                swatch_id: id.to_string(),
                spec,
            },
            None => Mutation::CreateSwatch { spec },
        }];
        if of.release {
            ops.push(Mutation::ReleaseRecipe(ReleaseRecipe {
                recipe: recipe.id.clone(),
                keep_artwork: false,
            }));
            return Ok(ops);
        }
        let plan = Plan {
            op,
            spec: recipe.spec,
            id: recipe.id.clone(),
            name: recipe.name(),
            params,
            before: Some(&recipe),
        };
        self.kept(&plan, ops, &s, vec![("swatch", id.into())])
    }

    /// The tile a swatch would have with the space round it, on the artwork.
    pub(in crate::model::vector_ops) fn swatch_tile(
        &self,
        of: &SavePatternSwatch,
    ) -> Option<Table> {
        let op = "outlines";
        let recipe = self.recipe(op, &of.recipe).ok()?;
        let sources = self.to_copy(op, &recipe.source_ids()).ok()?;
        let [top, left, bottom, right] = around(op, &sources).ok()?;
        let params = Params::of(recipe.params(), &given(of.settings.as_ref()), &[]);
        let [w, h] = field(&settings(&params), [right - left, bottom - top]).step();
        Some(Table::of_box([top, left, top + h, left + w]))
    }

    /// What of an item's look a pattern swatch has no place for.
    fn beyond_a_tile(&self, id: &ElementId) -> Option<&'static str> {
        let look = self.look_of(id);
        let stroke = look.stroke.filter(|_| look.weight.is_some_and(|w| w > 0.0));
        let painted = [look.fill, stroke];
        let with = |prefix: &str| painted.iter().flatten().any(|c| c.starts_with(prefix));
        if with("Gradient/") {
            return Some("a gradient");
        }
        let entries = self.element_properties(id).map(|p| p.entries);
        let entries = entries.unwrap_or_default();
        let layered = entries.iter().any(|e| match &e.value {
            Some(Value::Appearance { layers, .. }) => layers.iter().any(|l| {
                use paged_mutate::appearance_wire::PaintLayerKind::{Fill, Stroke};
                matches!(l.kind, Fill | Stroke)
            }),
            _ => false,
        });
        if layered {
            return Some("several fills or strokes");
        }
        let more = entries.iter().any(|e| match (&e.path, &e.value) {
            (PropertyPath::FrameBlendMode, Some(Value::Text(mode))) => {
                !mode.is_empty() && mode != "Normal"
            }
            (_, Some(Value::EffectStack { entries, .. })) => !entries.is_empty(),
            (path, Some(Value::Bool(true))) => format!("{path:?}").ends_with("Enabled"),
            _ => false,
        });
        let at = self.element_geometry(std::slice::from_ref(id)).pop();
        let picture = at.is_some_and(|g| g.has_image);
        let clear = look.opacity.is_some_and(|o| o < 100.0);
        (more || picture || clear || with("Pattern/"))
            .then_some("a picture, an effect or transparency")
    }

    /// An item as a tile paints it, from the corner of `artwork`; none when it
    /// has no colour.
    fn tile_item(&self, id: &ElementId, artwork: Box4) -> Option<PatternItemSpec> {
        let look = self.look_of(id);
        let colour = |of: Option<String>| {
            of.filter(|c| !c.ends_with("/None"))
                .map(|c| PatternColorSpec {
                    swatch: Some(c),
                    space: None,
                    value: Vec::new(),
                })
        };
        let weight = look.weight.filter(|w| *w > 0.0);
        let fill = colour(look.fill);
        let stroke = colour(look.stroke).filter(|_| weight.is_some());
        if fill.is_none() && stroke.is_none() {
            return None;
        }
        let table = self.drawn(id)?.on_spread();
        let table = table.map(&[1.0, 0.0, 0.0, 1.0, -artwork[1], -artwork[0]]);
        let (subpath_starts, subpath_open) = contour_lists(&table);
        Some(PatternItemSpec {
            anchors: specs(&table.nodes),
            subpath_starts,
            subpath_open,
            fill_rule: None,
            fill,
            stroke_weight: weight.filter(|_| stroke.is_some()),
            stroke,
        })
    }

    fn free_pattern_id(&self, name: &str) -> String {
        let words = name.to_lowercase();
        let words = words.split(|c: char| !c.is_ascii_alphanumeric());
        let words: Vec<&str> = words.filter(|w| !w.is_empty()).collect();
        let slug = match words.is_empty() {
            true => "pattern".to_string(),
            false => words.join("-"),
        };
        let first = format!("{}{slug}", paged_model::PATTERN_ID_PREFIX);
        let more = (2..).map(|n| format!("{first}-{n}"));
        let mut ids = std::iter::once(first.clone()).chain(more);
        let taken = &self.scene.palette.patterns;
        ids.find(|id| !taken.contains_key(id)).unwrap_or(first)
    }
}

/// The tile of the swatch, which lies as the copies of the field do.
fn tile(s: &PatternSettings, artwork: Box4, items: Vec<PatternItemSpec>) -> PatternSpec {
    let size = [artwork[3] - artwork[1], artwork[2] - artwork[0]];
    let [width, height] = s.tile.unwrap_or(size);
    let field = field(s, size);
    let [across, down] = field.step();
    let grid = field.layout == Layout::Grid;
    let overlap = s.overlap.clone().unwrap_or_default();
    let left = overlap.horizontal == Some(HorizontalOverlap::LeftInFront);
    let top = overlap.vertical == Some(VerticalOverlap::TopInFront);
    let side = |first: bool, a: &str, b: &str| Some(if first { a } else { b }.to_string());
    PatternSpec {
        width: width as f32,
        height: height as f32,
        items,
        tile_type: side(grid, "Grid", "BrickByRow"),
        brick_offset: (!grid).then_some(field.shift as f32),
        h_spacing: Some((across - width) as f32),
        v_spacing: Some((down - height) as f32),
        h_overlap: side(left, "LeftInFront", "RightInFront"),
        v_overlap: side(top, "TopInFront", "BottomInFront"),
        offset: None,
        scale: None,
        rotation_deg: None,
    }
}
