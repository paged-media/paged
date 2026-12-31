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

//! Recipes (engine ADR 1551): artwork made from other artwork that keeps how
//! it was made, so it is made again when its sources change. The settings are
//! in a library of the draw module ([`store`]); links on the items say what
//! belongs to a recipe ([`links`]); each kind has a file with what it makes.

use paged_geom::affine64::{multiply, Affine64};
use paged_model::FrameRef;
use paged_mutate::{PropertyPath, Value, ZOrderTarget};
use paged_vector_ops::path::{box_through, Box4};
use paged_vector_ops::P;
use paged_wire::live_paint_ops::LivePaintSettings;
use paged_wire::recipe_ops::{
    BlendSettings, OnPathSettings, PatternSettings, RecipeKind, ReleaseRecipe, RepeatSettings,
    UpdateRecipe, UpdateRecipes,
};
use paged_wire::Mutation;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Map, Value as Json};

use super::{deleted, is_shape, set, wide, wide_affine, Draft, Ops};
use crate::element_selection::ElementId;
use crate::model::item_ops::holder;
use crate::model::CanvasModel;
use crate::PageId;

mod appearances;
mod blend;
mod brushes;
mod graphic_styles;
mod info;
mod links;
mod live_paint;
mod older_symbols;
mod on_path;
mod pattern;
mod repeat;
mod store;
mod trace;

pub(super) use links::stamped;
use links::{linked_copy, spec, Linked, Recipe, Role, Spec};
pub(super) use store::{at, part};

/// Settings by the names a library keeps them under. One that is missing, or
/// that no build wrote, has its default.
struct Params(Map<String, Json>);

impl Params {
    /// `kept` with what is given, and without what goes back to its default.
    fn of(kept: Map<String, Json>, given: &Map<String, Json>, unset: &[String]) -> Params {
        let mut all = kept;
        for name in unset {
            all.remove(name);
        }
        for (name, value) in given {
            match (all.get_mut(name), value) {
                (Some(Json::Object(kept)), Json::Object(given)) => {
                    kept.extend(given.iter().map(|(k, v)| (k.clone(), v.clone())));
                }
                _ => drop(all.insert(name.clone(), value.clone())),
            }
        }
        Params(all)
    }

    fn maybe(&self, key: &str) -> Option<f64> {
        self.0.get(key).and_then(Json::as_f64)
    }

    fn num(&self, key: &str, default: f64) -> f64 {
        self.maybe(key).unwrap_or(default)
    }

    /// A count: at least one.
    fn count(&self, key: &str, default: u32) -> u32 {
        let of = self.maybe(key).map(|v| v.round().max(1.0) as u32);
        of.unwrap_or(default)
    }

    fn flag(&self, key: &str, default: bool) -> bool {
        self.0.get(key).and_then(Json::as_bool).unwrap_or(default)
    }

    fn read<T: DeserializeOwned>(&self, key: &str) -> Option<T> {
        serde_json::from_value(self.0.get(key)?.clone()).ok()
    }

    /// One value for each axis; a single number is both.
    fn pair(&self, key: &str, default: [f64; 2]) -> [f64; 2] {
        let both = self.maybe(key).map(|v| [v, v]);
        both.or_else(|| self.read(key)).unwrap_or(default)
    }
}

/// What a payload sets, by name.
fn given(settings: Option<&impl Serialize>) -> Map<String, Json> {
    match settings.map(serde_json::to_value) {
        Some(Ok(Json::Object(given))) => given,
        _ => Map::new(),
    }
}

/// A recipe about to be drawn.
struct Plan<'a> {
    op: &'static str,
    spec: &'static Spec,
    id: String,
    name: String,
    params: Params,
    /// The recipe as it is; none for a new one.
    before: Option<&'a Recipe>,
}

/// An item a recipe copies, or puts somewhere.
struct Piece {
    id: ElementId,
    spread: usize,
    page: Option<PageId>,
    /// Its box in its own space.
    own: Box4,
    to_spread: Affine64,
    label: Json,
}

impl Piece {
    fn around(&self) -> Box4 {
        box_through(self.own, &self.to_spread)
    }
}

/// The box around all of `pieces`; an error when they enclose nothing.
fn around(op: &str, pieces: &[Piece]) -> Result<Box4, String> {
    let union = |a: Box4, b: Box4| {
        [
            a[0].min(b[0]),
            a[1].min(b[1]),
            a[2].max(b[2]),
            a[3].max(b[3]),
        ]
    };
    let all = pieces.iter().map(Piece::around).reduce(union);
    all.ok_or_else(|| format!("{op}: it needs at least one item"))
}

/// `id`'s kind under another name.
fn same_kind(id: &ElementId, name: String) -> ElementId {
    match id {
        ElementId::Rectangle(_) => ElementId::Rectangle(name),
        ElementId::Oval(_) => ElementId::Oval(name),
        ElementId::GraphicLine(_) => ElementId::GraphicLine(name),
        _ => ElementId::Polygon(name),
    }
}

fn placed(id: &ElementId, to_spread: &Affine64) -> Mutation {
    let transform = Value::Transform(Some(to_spread.map(|v| v as f32)));
    set(id, PropertyPath::FrameTransform, transform)
}

fn item_ref(id: &ElementId) -> Json {
    let mut out = serde_json::to_value(id).unwrap_or_default();
    // The format has a kind and an id.
    if let Some(of) = out.as_object_mut() {
        of.retain(|key, _| key == "kind" || key == "id");
    }
    out
}

impl Draft {
    /// A complete copy of `piece` (draw ADR 376), moved by `by`, with the link
    /// that says what it is.
    fn copy(&mut self, piece: &Piece, by: &Affine64, key: &str, link: Json) -> ElementId {
        self.ops.push(Mutation::DuplicateElements {
            element_ids: vec![piece.id.clone()],
            offset: (0.0, 0.0),
        });
        let handle = self.handle();
        let id = same_kind(&piece.id, format!("{}{handle}", super::HANDLE_PREFIX));
        self.ops.push(Mutation::BindCreated { handle });
        self.ops.push(placed(&id, &multiply(by, &piece.to_spread)));
        self.ops.push(linked_copy(&id, &piece.label, key, link));
        id
    }

    /// `ids` on top of what holds them, the last one topmost.
    fn in_front(&mut self, ids: &[ElementId]) {
        self.ops
            .extend(ids.iter().map(|id| Mutation::ReorderElement {
                element_id: id.clone(),
                to: ZOrderTarget::Front,
            }));
    }
}

impl CanvasModel {
    /// The operations a recipe operation is made of; None for any other.
    pub(super) fn lower_recipe(&self, mutation: &Mutation) -> Option<Ops> {
        Some(match mutation {
            Mutation::MakeRepeat(m) => {
                let given = given(m.settings.as_ref());
                self.made("makeRepeat", RecipeKind::Repeat, given, &m.name, |plan| {
                    self.repeat(plan, &m.items)
                })
            }
            Mutation::MakePattern(m) => {
                let given = given(m.settings.as_ref());
                self.made("makePattern", RecipeKind::Pattern, given, &m.name, |plan| {
                    self.pattern(plan, &m.items)
                })
            }
            Mutation::MakeBlend(m) => {
                let given = given(m.settings.as_ref());
                self.made("makeBlend", RecipeKind::Blend, given, &m.name, |plan| {
                    self.new_blend(plan, &m.items, m.spine.as_ref())
                })
            }
            Mutation::PutObjectsOnPath(m) => {
                let (kind, given) = (RecipeKind::ObjectsOnPath, given(m.settings.as_ref()));
                self.made("putObjectsOnPath", kind, given, &m.name, |plan| {
                    self.new_on_path(plan, &m.items, &m.path)
                })
            }
            Mutation::MakeLivePaint(m) => self.make_live_paint(m),
            Mutation::PaintLivePaint(p) => self.paint_live_paint(p),
            Mutation::CloseLivePaintGap(c) => self.close_live_paint_gap(c),
            Mutation::UpdateRecipe(u) => self.update_recipe(u),
            Mutation::UpdateRecipes(u) => self.update_recipes(u),
            Mutation::SavePatternSwatch(s) => self.save_pattern_swatch(s),
            Mutation::ReleaseRecipe(r) => self.release_recipe(r),
            Mutation::SetAppearance(s) => self.set_appearance(s),
            Mutation::ConvertAppearances(c) => self.convert_appearances(c),
            Mutation::ApplyBrush(a) => self.apply_brush(a),
            Mutation::RemoveBrush { items } => self.remove_brush(items),
            Mutation::ApplyWidthProfile(a) => self.apply_width_profile(a),
            Mutation::SaveBrush(s) => self.save_brush(s),
            Mutation::ConvertSymbols(c) => self.convert_symbols(c),
            Mutation::TraceImage(t) => self.trace_image(t),
            Mutation::SetTraceLive(s) => self.set_trace_live(s),
            Mutation::SaveGraphicStyle(s) => self.save_graphic_style(s),
            Mutation::ApplyGraphicStyle(a) => self.apply_graphic_style(a),
            Mutation::RedefineGraphicStyle(r) => self.redefine_graphic_style(r),
            Mutation::BreakGraphicStyleLink { items } => self.break_graphic_style_link(items),
            Mutation::RenameGraphicStyle(r) => self.rename_graphic_style(r),
            Mutation::DeleteGraphicStyle(d) => self.delete_graphic_style(&d.style),
            Mutation::MergeGraphicStyles(m) => self.merge_graphic_styles(m),
            Mutation::ImportGraphicStyles(i) => self.import_graphic_styles(&i.json),
            _ => return None,
        })
    }

    fn made(
        &self,
        op: &'static str,
        kind: RecipeKind,
        given: Map<String, Json>,
        name: &Option<String>,
        draw: impl FnOnce(&Plan) -> Ops,
    ) -> Ops {
        let spec = spec(kind);
        let (id, number) = self
            .new_recipe(spec)
            .map_err(|why| format!("{op}: {why}"))?;
        let params = Params::of(Map::new(), &given, &[]);
        let name = named(name).unwrap_or_else(|| match kind {
            RecipeKind::Pattern => format!("Pattern {number}"),
            RecipeKind::Repeat => repeat::default_name(&params, number),
            RecipeKind::Blend => format!("Blend {number}"),
            RecipeKind::ObjectsOnPath => format!("On path {number}"),
            RecipeKind::LivePaint => format!("Live Paint {number}"),
        });
        draw(&Plan {
            op,
            spec,
            id,
            name,
            params,
            before: None,
        })
    }

    fn update_recipe(&self, u: &UpdateRecipe) -> Ops {
        let op = "updateRecipe";
        let recipe = self.recipe(op, &u.recipe)?;
        let kind = recipe.spec.kind;
        let of = |kind_of: RecipeKind, settings: Map<String, Json>| (kind_of, settings);
        let every = [
            of(RecipeKind::Repeat, given(u.repeat.as_ref())),
            of(RecipeKind::Pattern, given(u.pattern.as_ref())),
            of(RecipeKind::Blend, given(u.blend.as_ref())),
            of(RecipeKind::ObjectsOnPath, given(u.on_path.as_ref())),
            of(RecipeKind::LivePaint, given(u.live_paint.as_ref())),
        ];
        if every
            .iter()
            .any(|(k, given)| *k != kind && !given.is_empty())
        {
            return Err(format!(
                "{op}: \"{}\" has other settings: it is {}",
                recipe.id,
                kind_word(kind)
            ));
        }
        if recipe.record.is_none() && recipe.id.is_empty() {
            return Err(format!(
                "{op}: this pattern was made by a version that kept no settings; release it and \
                 make it again"
            ));
        }
        if recipe.sources.is_empty() {
            return Err(format!(
                "{op}: \"{}\" has none of its original artwork left",
                recipe.id
            ));
        }
        if let Some(name) = u.unset.iter().find(|name| !has_setting(kind, name)) {
            return Err(format!(
                "{op}: {} has no setting \"{name}\"",
                kind_word(kind)
            ));
        }
        let given = every.into_iter().find(|(k, _)| *k == kind);
        let given = given.map(|(_, given)| given).unwrap_or_default();
        let plan = Plan {
            op,
            spec: recipe.spec,
            id: recipe.id.clone(),
            name: named(&u.name).unwrap_or_else(|| recipe.name()),
            params: Params::of(recipe.params(), &given, &u.unset),
            before: Some(&recipe),
        };
        if u.settings_only && kind != RecipeKind::LivePaint {
            return self.settled(&plan);
        }
        let straight = u.unset.iter().any(|name| name == "path");
        match kind {
            RecipeKind::Repeat => self.repeat(&plan, &recipe.source_ids()),
            RecipeKind::Pattern => self.pattern(&plan, &recipe.source_ids()),
            RecipeKind::Blend => self.blend_again(&plan, &recipe, u.path.as_ref(), straight),
            RecipeKind::ObjectsOnPath => self.on_path_again(&plan, &recipe, u.path.as_ref()),
            RecipeKind::LivePaint => self.update_live_paint(u),
        }
    }

    /// The recipe with the settings of `plan`, its artwork as it is.
    fn settled(&self, plan: &Plan) -> Ops {
        let (p, none, no_lists) = (&plan.params, Vec::new(), Vec::new());
        match plan.spec.kind {
            RecipeKind::Repeat => self.kept(plan, none, &repeat::settings(p), no_lists),
            RecipeKind::Pattern => self.kept(plan, none, &pattern::settings(p), no_lists),
            RecipeKind::Blend => self.kept(plan, none, &blend::settings(p), no_lists),
            RecipeKind::ObjectsOnPath => self.kept(plan, none, &on_path::settings(p), no_lists),
            // Its update keeps them itself.
            RecipeKind::LivePaint => Ok(none),
        }
    }

    /// The recipes named and those the items named feed, in the order that
    /// lets one see what an earlier one made.
    fn update_recipes(&self, u: &UpdateRecipes) -> Ops {
        let op = "updateRecipes";
        for id in &u.recipes {
            self.recipe(op, id)?;
        }
        let feeds = |r: &Recipe| {
            let fed_by = r.sources.iter().chain(&r.aside);
            fed_by.into_iter().any(|l| u.of.contains(&l.id))
        };
        let all = u.recipes.is_empty() && u.of.is_empty();
        let mut ops = Vec::new();
        let mut refused = None;
        for r in self.recipes_here() {
            let named = u.recipes.contains(&r.id);
            if !(named || feeds(&r) || all && r.record.is_some()) {
                continue;
            }
            let update = UpdateRecipe {
                recipe: r.id,
                ..UpdateRecipe::default()
            };
            // One of a recipe not named is left as it is when it cannot be
            // made again, for want of a source, say.
            match self.update_recipe(&update) {
                Err(why) if !named => refused = refused.or(Some(why)),
                _ => ops.push(Mutation::UpdateRecipe(Box::new(update))),
            }
        }
        match (ops.is_empty(), refused) {
            (false, _) => Ok(ops),
            (true, Some(why)) => Err(why),
            (true, None) if all => Err(format!("{op}: the document has no recipe")),
            (true, None) => Err(format!("{op}: nothing named is the source of a recipe")),
        }
    }

    fn release_recipe(&self, r: &ReleaseRecipe) -> Ops {
        let op = "releaseRecipe";
        let recipe = self.recipe(op, &r.recipe)?;
        let mut ops = Vec::new();
        if r.keep_artwork {
            ops.extend(recipe.linked().map(Linked::unlinked));
        } else {
            if recipe.spec.kind == RecipeKind::ObjectsOnPath {
                ops.extend(on_path::put_back(&recipe));
            }
            ops.extend(self.taken_away(&recipe));
            let clip = repeat::clip_role(recipe.spec);
            let goes = |role: Role| recipe.spec.made.contains(&role) || clip == Some(role);
            let left = recipe.linked().filter(|l| !goes(l.role));
            ops.extend(left.map(Linked::unlinked));
        }
        if recipe.record.is_some() {
            let without = self.with_record(recipe.spec, &recipe.id, None);
            ops.push(without.map_err(|why| format!("{op}: {why}"))?);
        }
        Ok(ops)
    }

    /// Takes away what `recipe` made, and its group.
    fn taken_away(&self, recipe: &Recipe) -> Vec<Mutation> {
        let mut ops = Vec::new();
        if let Some(ElementId::Group(group_id)) = self.recipe_group(recipe) {
            ops.push(Mutation::DissolveGroup { group_id });
        }
        let clip = match recipe.spec.kind {
            RecipeKind::Repeat => &recipe.aside[..],
            _ => &[],
        };
        for item in recipe.made.iter().chain(clip) {
            // Older documents have the copies of a clipped repeat inside the
            // frame that clips them.
            if self.is_pasted_in(&item.id) {
                ops.push(Mutation::ReleaseFrom {
                    child_id: item.id.clone(),
                });
            }
            ops.push(deleted(&item.id));
        }
        ops
    }

    fn is_pasted_in(&self, id: &ElementId) -> bool {
        let Ok(found) = self.named_slots(std::slice::from_ref(id), None) else {
            return false;
        };
        let held = found.first().and_then(|(s, at)| holder(s, *at.first()?));
        held.is_some_and(|h| !matches!(h, FrameRef::Group(_)))
    }

    /// `ops`, and the recipe in its library: its settings as they are used,
    /// and `lists` of the items it was made from.
    fn kept(
        &self,
        plan: &Plan,
        mut ops: Vec<Mutation>,
        settings: &impl Serialize,
        lists: Vec<(&str, Json)>,
    ) -> Ops {
        let before = plan.before.and_then(|r| r.record.clone());
        let mut record = before.unwrap_or_default();
        // The links say what a recipe made: new items have no id to list yet.
        for made in plan.spec.made {
            record.remove(made.list);
        }
        let params = serde_json::to_value(settings).map_err(|e| format!("{}: {e}", plan.op))?;
        record.insert("id".into(), plan.id.clone().into());
        record.insert("name".into(), plan.name.clone().into());
        record.insert("params".into(), params);
        record.extend(lists.into_iter().map(|(k, v)| (k.to_string(), v)));
        let written = self.with_record(plan.spec, &plan.id, Some(record));
        ops.push(written.map_err(|why| format!("{}: {why}", plan.op))?);
        Ok(ops)
    }

    /// `id` where it stands.
    fn piece(&self, op: &str, id: &ElementId) -> Result<Piece, String> {
        let at = self.element_geometry(std::slice::from_ref(id)).pop();
        let at = at.ok_or_else(|| format!("{op}: {}: no such page item", id.raw_id()))?;
        let spreads = &self.scene.spreads;
        let spread = spreads
            .iter()
            .position(|s| s.spread.self_id == at.spread_id);
        let origin = wide(at.page_origin.unwrap_or_default());
        Ok(Piece {
            id: id.clone(),
            spread: spread.ok_or_else(|| format!("{op}: {}: not on a spread", id.raw_id()))?,
            page: at.page_id,
            own: at.bounds.map(f64::from),
            to_spread: multiply(
                &paged_vector_ops::along::translate(origin),
                &wide_affine(at.item_transform),
            ),
            label: self.recipe_links(id),
        })
    }

    /// `items`, which are to be copied: shapes and pictures of one spread.
    fn to_copy(&self, op: &str, items: &[ElementId]) -> Result<Vec<Piece>, String> {
        let cannot: Vec<String> = items
            .iter()
            .filter_map(|id| {
                let why = match id {
                    ElementId::TextFrame(_) => "text; convert it to outlines first",
                    ElementId::Group(_) => "a group; ungroup it first",
                    _ if !is_shape(id) => "not a shape or a picture",
                    _ if self.is_clipping_path(id) => "a clipping path",
                    _ => return None,
                };
                Some(format!("{} ({why})", id.raw_id()))
            })
            .collect();
        if !cannot.is_empty() {
            return Err(format!(
                "{op}: these cannot be copied: {}",
                cannot.join(", ")
            ));
        }
        let mut out: Vec<Piece> = Vec::new();
        for id in items {
            if out.iter().any(|p| p.id == *id) {
                continue;
            }
            out.push(self.piece(op, id)?);
        }
        if out.iter().any(|p| p.spread != out[0].spread) {
            return Err(format!("{op}: the items are not all on one spread"));
        }
        Ok(out)
    }

    /// Whether `id` is the top of a clip group, whose outline clips and which
    /// paints nothing.
    fn is_clipping_path(&self, id: &ElementId) -> bool {
        self.scene.spreads.iter().any(|s| {
            let of = &s.spread;
            let clip = of.groups.iter().filter(|g| g.clip);
            let mut tops = clip.filter_map(|g| g.members.last());
            tops.any(|top| crate::scope::element_of(of, *top).as_ref() == Some(id))
        })
    }

    /// A page on its spread.
    fn page_box(&self, page: Option<&PageId>) -> Option<Box4> {
        let page = self.page(page?)?;
        let [x, y] = wide([page.spread_origin.0, page.spread_origin.1]);
        let [w, h] = wide([page.width_pt, page.height_pt]);
        Some([y, x, y + h, x + w])
    }

    /// The page new items for `spread` are put on, and where it stands: the one
    /// given, or the first for artwork beside the pages.
    fn page_for(
        &self,
        op: &str,
        spread: usize,
        page: Option<&PageId>,
    ) -> Result<(PageId, P), String> {
        let first = || {
            let pages = &self.scene.spreads.get(spread)?.spread.pages;
            Some(PageId(pages.first()?.self_id.clone()?))
        };
        let page = page.cloned().or_else(first);
        let page = page.ok_or_else(|| format!("{op}: the spread has no page"))?;
        let (_, origin) = self.place_of_page(op, &page)?;
        Ok((page, origin))
    }

    /// Whether one group can hold `ids` once the recipe's own is gone: they are
    /// members of one other group, or of none.
    fn together(&self, plan: &Plan, ids: &[ElementId]) -> bool {
        let own = plan.before.and_then(|r| self.recipe_group(r));
        let mut homes = ids.iter().map(|id| {
            let home = self.group_of(id);
            match (&home, &own) {
                (Some(home), Some(own)) if home == own => self.group_of(own),
                _ => home,
            }
        });
        let first = homes.next();
        first.is_none_or(|first| homes.all(|home| home == first))
    }

    /// Whether a group holds one of `ids`, beside the recipe's own.
    fn held(&self, plan: &Plan, ids: &[ElementId]) -> bool {
        let own = plan.before.and_then(|r| self.recipe_group(r));
        let mut homes = ids.iter().filter_map(|id| self.group_of(id));
        homes.any(|home| match &own {
            Some(own) if home == *own => self.group_of(own).is_some(),
            _ => true,
        })
    }

    /// The group that holds `id`, if a group does.
    fn group_of(&self, id: &ElementId) -> Option<ElementId> {
        let found = self.named_slots(std::slice::from_ref(id), None).ok()?;
        let (spread, at) = found.first()?;
        let holder = holder(spread, *at.first()?)?;
        let is_group = matches!(holder, FrameRef::Group(_));
        is_group.then(|| crate::scope::element_of(spread, holder))?
    }

    /// The leaf items of a group, back to front.
    fn leaves_of(&self, group: &ElementId) -> Vec<ElementId> {
        let found = self.named_slots(std::slice::from_ref(group), None);
        let Some((spread, at)) = found.ok().and_then(|f| f.into_iter().next()) else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for slot in at {
            super::leaves(spread, slot, &mut out);
        }
        let ids = out.into_iter();
        ids.filter_map(|r| crate::scope::element_of(spread, r))
            .collect()
    }

    /// The parts of the container the step just made leaves behind.
    pub(crate) fn write_pending_parts(&mut self, parts: super::super::PendingParts) {
        for (path, bytes) in parts {
            if let Err(why) = self.set_paged_part(path, bytes) {
                tracing::warn!("a recipe library was not kept: {why}");
            }
        }
    }
}

/// The links a new or an updated recipe puts on what it is made from.
fn source_links(plan: &Plan, pieces: &[Piece]) -> Vec<Mutation> {
    let link = |index: usize| json!({ plan.spec.id: plan.id, "index": index });
    let pieces = pieces.iter().enumerate();
    pieces
        .map(|(i, p)| stamped(&p.id, &p.label, plan.spec.source.link, Some(link(i))))
        .collect()
}

fn item_refs<'a>(ids: impl IntoIterator<Item = &'a ElementId>) -> Json {
    ids.into_iter().map(item_ref).collect()
}

fn has_setting(kind: RecipeKind, name: &str) -> bool {
    fn known<T: DeserializeOwned>(name: &str) -> bool {
        serde_json::from_value::<T>(json!({ name: null })).is_ok()
    }
    match kind {
        RecipeKind::Pattern => known::<PatternSettings>(name),
        RecipeKind::Repeat => known::<RepeatSettings>(name),
        RecipeKind::Blend => name == "path" || known::<BlendSettings>(name),
        RecipeKind::ObjectsOnPath => known::<OnPathSettings>(name),
        RecipeKind::LivePaint => known::<LivePaintSettings>(name),
    }
}

/// A name with something in it.
fn named(name: &Option<String>) -> Option<String> {
    let name = name.as_ref()?.trim();
    (!name.is_empty()).then(|| name.to_string())
}

fn kind_word(kind: RecipeKind) -> &'static str {
    match kind {
        RecipeKind::Pattern => "a pattern",
        RecipeKind::Repeat => "a repeat",
        RecipeKind::Blend => "a blend",
        RecipeKind::ObjectsOnPath => "objects on a path",
        RecipeKind::LivePaint => "a live paint group",
    }
}
