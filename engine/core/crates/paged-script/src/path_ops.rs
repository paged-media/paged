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

//! The path operations of `paged.*`: outline stroke, offset, simplify, the
//! Pathfinder booleans and regions, close and join. Each is one `Mutation`.

use super::*;

/// `paged.outlineStroke(elemId, width, cap, join, miter)` — replace the
/// path with its stroke-expansion outline (`Mutation::OutlineStroke`).
pub(crate) fn paged_outline_stroke(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let id = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let Some(element_id) = parse_element_id(&id) else {
        return Ok(JsValue::from(false));
    };
    let width = args.get_or_undefined(1).to_number(ctx)? as f32;
    let cap = args
        .get_or_undefined(2)
        .to_string(ctx)?
        .to_std_string_escaped();
    let join = args
        .get_or_undefined(3)
        .to_string(ctx)?
        .to_std_string_escaped();
    let miter_limit = args.get_or_undefined(4).to_number(ctx)? as f32;
    Ok(apply_bool(&Mutation::OutlineStroke {
        element_id,
        width,
        cap,
        join,
        miter_limit,
    }))
}

/// `paged.offsetPath(elemId, delta, join, miter, side?)` — inset/outset
/// a path; `side` (`"both"` default, `"left"`, `"right"`) picks the side
/// an OPEN contour is offset to (`Mutation::OffsetPath`, engine ADR 1019).
pub(crate) fn paged_offset_path(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let id = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let Some(element_id) = parse_element_id(&id) else {
        return Ok(JsValue::from(false));
    };
    let delta = args.get_or_undefined(1).to_number(ctx)? as f32;
    let join = args
        .get_or_undefined(2)
        .to_string(ctx)?
        .to_std_string_escaped();
    let miter_limit = args.get_or_undefined(3).to_number(ctx)? as f32;
    let side = args.get_or_undefined(4);
    let side = if side.is_undefined() || side.is_null() {
        None
    } else {
        Some(side.to_string(ctx)?.to_std_string_escaped())
    };
    Ok(apply_bool(&Mutation::OffsetPath {
        element_id,
        delta,
        join,
        miter_limit,
        side,
    }))
}

/// `paged.simplifyPath(elemId, tolerance, cornerAngle?)` — re-express the
/// path with fewer anchors within `tolerance` pt (`Mutation::SimplifyPath`).
/// `cornerAngle` (degrees, 0–180): anchors whose interior angle is at most
/// this stay sharp corners, as the Simplify panel's corner setting keeps
/// them; absent, null or 0 is the plain simplify, and a value outside the
/// range is refused.
pub(crate) fn paged_simplify_path(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let id = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let Some(element_id) = parse_element_id(&id) else {
        return Ok(JsValue::from(false));
    };
    let tolerance = args.get_or_undefined(1).to_number(ctx)? as f32;
    let corner = args.get_or_undefined(2);
    let corner_angle = if corner.is_undefined() || corner.is_null() {
        None
    } else {
        let degrees = corner.to_number(ctx)?;
        if !(0.0..=180.0).contains(&degrees) {
            return Ok(JsValue::from(false));
        }
        Some(degrees as f32)
    };
    Ok(apply_bool(&Mutation::SimplifyPath {
        element_id,
        tolerance,
        corner_angle,
    }))
}

/// `paged.pathfinderBoolean(keptId, [otherIds], kind)` — Pathfinder
/// boolean op (`kind` = `"union"|"intersect"|"subtract"|"exclude"`;
/// `Mutation::PathfinderBoolean`).
pub(crate) fn paged_pathfinder_boolean(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let id = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let Some(kept) = parse_element_id(&id) else {
        return Ok(JsValue::from(false));
    };
    let Some(others) = strict_element_id_array(args.get_or_undefined(1), ctx) else {
        return Ok(JsValue::from(false));
    };
    let Some(kind) = from_js::<paged_mutate::PathfinderKind>(args.get_or_undefined(2), ctx) else {
        return Ok(JsValue::from(false));
    };
    Ok(apply_bool(&Mutation::PathfinderBoolean {
        kept,
        others,
        kind,
    }))
}

/// `paged.closePath(elementId, subpath?)` — close an open contour
/// (`Mutation::ClosePath`). `subpath` defaults to the whole path.
pub(crate) fn paged_close_path(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let id = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let Some(element_id) = parse_element_id(&id) else {
        return Ok(JsValue::from(false));
    };
    let v = args.get_or_undefined(1);
    let subpath = (!v.is_undefined() && !v.is_null()).then(|| v.to_number(ctx).map(|n| n as u32));
    let subpath = match subpath {
        Some(Ok(n)) => Some(n),
        Some(Err(e)) => return Err(e),
        None => None,
    };
    Ok(apply_bool(&Mutation::ClosePath {
        element_id,
        subpath,
    }))
}

/// `paged.joinPaths(elementId, otherId)` — weld two open paths into one
/// (`Mutation::JoinPaths`).
pub(crate) fn paged_join_paths(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let a = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let b = args
        .get_or_undefined(1)
        .to_string(ctx)?
        .to_std_string_escaped();
    let (Some(element_id), Some(other_id)) = (parse_element_id(&a), parse_element_id(&b)) else {
        return Ok(JsValue::from(false));
    };
    Ok(apply_bool(&Mutation::JoinPaths {
        element_id,
        other_id,
    }))
}

/// The six REGION verbs take one shape — a selection in, the artwork
/// rewritten in place — so they share one body and differ only in the
/// variant they mint. Empty selection is `false`, never a throw.
fn pathfinder_region(
    args: &[JsValue],
    ctx: &mut Context,
    make: fn(Vec<paged_canvas::element_selection::ElementId>) -> Mutation,
) -> JsValue {
    match strict_element_id_array(args.get_or_undefined(0), ctx) {
        Some(element_ids) if !element_ids.is_empty() => apply_bool(&make(element_ids)),
        _ => JsValue::from(false),
    }
}

/// `paged.pathfinderDivide(elementIds)` (`Mutation::PathfinderDivide`).
pub(crate) fn paged_pathfinder_divide(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    Ok(pathfinder_region(args, ctx, |element_ids| {
        Mutation::PathfinderDivide { element_ids }
    }))
}

/// `paged.pathfinderTrim(elementIds)` (`Mutation::PathfinderTrim`).
pub(crate) fn paged_pathfinder_trim(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    Ok(pathfinder_region(args, ctx, |element_ids| {
        Mutation::PathfinderTrim { element_ids }
    }))
}

/// `paged.pathfinderMerge(elementIds)` (`Mutation::PathfinderMerge`).
pub(crate) fn paged_pathfinder_merge(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    Ok(pathfinder_region(args, ctx, |element_ids| {
        Mutation::PathfinderMerge { element_ids }
    }))
}

/// `paged.pathfinderCrop(elementIds)` (`Mutation::PathfinderCrop`).
pub(crate) fn paged_pathfinder_crop(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    Ok(pathfinder_region(args, ctx, |element_ids| {
        Mutation::PathfinderCrop { element_ids }
    }))
}

/// `paged.pathfinderOutline(elementIds)` (`Mutation::PathfinderOutline`).
pub(crate) fn paged_pathfinder_outline(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    Ok(pathfinder_region(args, ctx, |element_ids| {
        Mutation::PathfinderOutline { element_ids }
    }))
}

/// `paged.pathfinderMinusBack(elementIds)` (`Mutation::PathfinderMinusBack`).
pub(crate) fn paged_pathfinder_minus_back(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    Ok(pathfinder_region(args, ctx, |element_ids| {
        Mutation::PathfinderMinusBack { element_ids }
    }))
}

/// `paged.splitPath(elemId, pieces)` — cut a path into `pieces`, each
/// `{ anchors, subpathStarts?, subpathOpen? }` in the path's own space
/// (`Mutation::SplitPath`, engine ADR 1506).
pub(crate) fn paged_split_path(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let id = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let (Some(element_id), Some(pieces)) = (
        parse_element_id(&id),
        from_js::<Vec<paged_mutate::operation::PathPieceSpec>>(args.get_or_undefined(1), ctx),
    ) else {
        return Ok(JsValue::from(false));
    };
    Ok(apply_bool(&Mutation::SplitPath { element_id, pieces }))
}

/// `paged.pathfinderFaces(elementIds, faceIds, mode)` — keep or drop the
/// named faces of the planar arrangement (`Mutation::PathfinderFaces`).
/// `mode` is the wire `FaceSelectMode`.
pub(crate) fn paged_pathfinder_faces(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let Some(element_ids) =
        strict_element_id_array(args.get_or_undefined(0), ctx).filter(|ids| !ids.is_empty())
    else {
        return Ok(JsValue::from(false));
    };
    let faces = read_string_array(args.get_or_undefined(1), ctx);
    let Some(mode) = from_js::<paged_mutate::FaceSelectMode>(args.get_or_undefined(2), ctx) else {
        return Ok(JsValue::from(false));
    };
    Ok(apply_bool(&Mutation::PathfinderFaces {
        element_ids,
        faces,
        mode,
    }))
}
