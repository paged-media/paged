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

//! The script functions of the drawing operations (engine ADRs 1550 to 1554). One row
//! each: the names its arguments have in the operation's payload, and those of
//! the options object after them. An operation that makes items answers their
//! addresses, any other `true`.

use super::item_ops::{apply_items, read, refuse, Native};
use super::*;
use serde_json::{Map, Value};

macro_rules! drawing {
    ($($function:ident = $kind:pat, $answer:ident, $op:literal, [$($name:literal),*], [$($option:literal),*];)*) => {
        $(
            fn $function(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
                let op = operation($op, &[$($name),*], &[$($option),*], args, ctx)?;
                debug_assert!(matches!(op, $kind));
                $answer(&op, ctx)
            }
        )*
    };
}

/// The functions here, by their name in the `paged` namespace.
pub(crate) fn functions(
    on_document: fn(Native) -> boa_engine::NativeFunction,
) -> Vec<(&'static str, boa_engine::NativeFunction, usize)> {
    vec![
        ("reversePath", on_document(reverse_path), 1),
        ("averageEndpoints", on_document(average_endpoints), 1),
        ("makeCompoundPath", on_document(make_compound_path), 1),
        ("releaseCompoundPath", on_document(release_compound_path), 1),
        ("convertToPath", on_document(convert_to_path), 1),
        ("createOutlines", on_document(create_outlines), 1),
        ("cutPathsAlong", on_document(cut_paths_along), 3),
        ("erasePathsAlong", on_document(erase_paths_along), 3),
        ("joinPathsAlong", on_document(join_paths_along), 3),
        ("buildShapes", on_document(build_shapes), 2),
        ("reshapePath", on_document(reshape_path), 4),
        ("makeRepeat", on_document(make_repeat), 1),
        ("makePattern", on_document(make_pattern), 1),
        ("makeBlend", on_document(make_blend), 1),
        ("putObjectsOnPath", on_document(put_objects_on_path), 2),
        ("updateRecipe", on_document(update_recipe), 1),
        ("updateRecipes", on_document(update_recipes), 1),
        ("releaseRecipe", on_document(release_recipe), 1),
        ("savePatternSwatch", on_document(save_pattern_swatch), 1),
        ("makeLivePaint", on_document(make_live_paint), 1),
        ("paintLivePaint", on_document(paint_live_paint), 1),
        ("closeLivePaintGap", on_document(close_live_paint_gap), 1),
        ("makeEnvelope", on_document(make_envelope), 1),
        ("expandEnvelope", on_document(expand_envelope), 1),
        ("setPerspectiveGrid", on_document(set_perspective_grid), 1),
        ("putOnPerspective", on_document(put_on_perspective), 1),
        ("moveOnPerspective", on_document(move_on_perspective), 3),
        ("drawOnPerspective", on_document(draw_on_perspective), 4),
        (
            "releaseFromPerspective",
            on_document(release_from_perspective),
            1,
        ),
    ]
}

drawing! {
    reverse_path = Mutation::ReversePath { .. }, changed, "reversePath", ["items"], [];
    average_endpoints = Mutation::AverageEndpoints { .. }, changed, "averageEndpoints", ["items"], [];
    make_compound_path = Mutation::MakeCompoundPath { .. }, changed, "makeCompoundPath", ["items"], [];
    release_compound_path = Mutation::ReleaseCompoundPath { .. }, changed, "releaseCompoundPath", ["items"], [];
    convert_to_path = Mutation::ConvertToPath { .. }, changed, "convertToPath", ["items"], [];
    create_outlines = Mutation::CreateOutlines { .. }, made, "createOutlines", ["items"], [];
    cut_paths_along = Mutation::CutPathsAlong(_), changed, "cutPathsAlong", ["page", "line"], ["items"];
    erase_paths_along = Mutation::ErasePathsAlong(_), changed, "erasePathsAlong", ["page", "line"], ["width", "items"];
    join_paths_along = Mutation::JoinPathsAlong(_), changed, "joinPathsAlong", ["page", "line"], ["tolerance", "items"];
    build_shapes = Mutation::BuildShapes(_), changed, "buildShapes", ["items"], ["line", "regions", "remove"];
    reshape_path = Mutation::ReshapePath(_), changed, "reshapePath", ["item", "point", "to"], ["radius", "tolerance"];
    make_repeat = Mutation::MakeRepeat(_), made, "makeRepeat", ["items"], ["settings", "name"];
    make_pattern = Mutation::MakePattern(_), made, "makePattern", ["items"], ["settings", "name"];
    make_blend = Mutation::MakeBlend(_), made, "makeBlend", ["items"], ["spine", "settings", "name"];
    put_objects_on_path = Mutation::PutObjectsOnPath(_), changed, "putObjectsOnPath", ["items", "path"], ["settings", "name"];
    update_recipe = Mutation::UpdateRecipe(_), changed, "updateRecipe", ["recipe"], ["repeat", "pattern", "blend", "onPath", "livePaint", "path", "unset", "answers", "name", "settingsOnly"];
    update_recipes = Mutation::UpdateRecipes(_), changed, "updateRecipes", [], ["recipes", "of"];
    release_recipe = Mutation::ReleaseRecipe(_), changed, "releaseRecipe", ["recipe"], ["keepArtwork"];
    save_pattern_swatch = Mutation::SavePatternSwatch(_), changed, "savePatternSwatch", ["recipe"], ["settings", "name", "release"];
    make_live_paint = Mutation::MakeLivePaint(_), changed, "makeLivePaint", ["items"], ["settings", "name"];
    paint_live_paint = Mutation::PaintLivePaint(_), changed, "paintLivePaint", ["recipe"], ["faces", "edges", "page", "point", "part", "fill", "stroke", "weight", "clear"];
    close_live_paint_gap = Mutation::CloseLivePaintGap(_), changed, "closeLivePaintGap", ["recipe"], ["gaps"];
    make_envelope = Mutation::MakeEnvelope(_), changed, "makeEnvelope", ["items"], ["warp", "mesh", "topObject"];
    expand_envelope = Mutation::ExpandEnvelope { .. }, changed, "expandEnvelope", ["items"], [];
    set_perspective_grid = Mutation::SetPerspectiveGrid(_), changed, "setPerspectiveGrid", ["page"], ["kind", "visible", "locked", "activePlane", "handle", "to"];
    put_on_perspective = Mutation::PutOnPerspective(_), changed, "putOnPerspective", ["items"], ["plane", "from", "to"];
    move_on_perspective = Mutation::MoveOnPerspective(_), changed, "moveOnPerspective", ["items", "from", "to"], [];
    draw_on_perspective = Mutation::DrawOnPerspective(_), made, "drawOnPerspective", ["page", "shape", "from", "to"], ["plane"];
    release_from_perspective = Mutation::ReleaseFromPerspective { .. }, changed, "releaseFromPerspective", ["items"], [];
}

/// The operation `op` of these arguments. Items are addresses here and
/// element ids on the wire.
fn operation(
    op: &str,
    names: &[&str],
    options: &[&str],
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<Mutation> {
    let mut payload = Map::new();
    for (i, name) in names.iter().enumerate() {
        payload.insert(name.to_string(), read(args, i, name, ctx)?);
    }
    let given: Option<Map<String, Value>> = read(args, names.len(), "options", ctx)?;
    for (name, value) in given.unwrap_or_default() {
        if !options.contains(&name.as_str()) {
            return Err(refuse(format!("{op}: no option {name}")));
        }
        payload.insert(name, value);
    }
    for (name, value) in &mut payload {
        match value {
            Value::String(address) if ["item", "spine", "path"].contains(&name.as_str()) => {
                *value = element(address)?;
            }
            Value::Array(addresses) if name == "items" || name == "of" => {
                for address in addresses {
                    if let Value::String(at) = &*address {
                        *address = element(at)?;
                    }
                }
            }
            _ => {}
        }
    }
    let whole = serde_json::json!({ "op": op, "args": payload });
    serde_json::from_value(whole).map_err(|e| refuse(format!("{op}: {e}")))
}

fn element(address: &str) -> JsResult<Value> {
    let id = parse_element_id(address);
    let id = id.ok_or_else(|| refuse(format!("{address}: not a page item")))?;
    serde_json::to_value(id).map_err(|e| refuse(e.to_string()))
}

fn changed(op: &Mutation, _: &mut Context) -> JsResult<JsValue> {
    apply_items(op)
}

/// The addresses of what `op` made, the outermost of them; `null` when the
/// document is not to be edited there.
fn made(op: &Mutation, ctx: &mut Context) -> JsResult<JsValue> {
    use paged_canvas::channel::WorkerError;
    let made = with_model(|m| {
        let outcome = m.apply_mutation(op)?;
        let made = m.outermost_made(&outcome);
        m.element_selection.ids.clone_from(&made);
        Ok(made)
    });
    match made {
        Ok(ids) => {
            let addresses = ids.iter().map(element_id_to_address);
            JsValue::from_json(&Value::from_iter(addresses), ctx)
        }
        Err(WorkerError::NotImplemented { what }) => Err(refuse(what)),
        Err(_) => Ok(JsValue::null()),
    }
}
