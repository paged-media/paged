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

//! The script functions on page items (engine ADRs 1341, 1528). Each reads
//! its arguments into the payload of one wire mutation and applies it: the
//! engine works out where the items go. `paged.transformItem` is
//! `paged.transformItems` for one item; `paged.fitFrame` fits a frame's
//! picture to the frame, or the frame to its picture.

use super::*;
use paged_canvas::element_selection::ElementId;
use paged_wire::item_ops::{AlignItems, ItemChange, ReferencePoint, ResizeItems, TransformItems};

pub(super) type Native = fn(&JsValue, &[JsValue], &mut Context) -> JsResult<JsValue>;

/// The functions here, by their name in the `paged` namespace.
pub(crate) fn functions(
    on_document: fn(Native) -> boa_engine::NativeFunction,
) -> [(&'static str, boa_engine::NativeFunction, usize); 9] {
    [
        ("moveFrame", on_document(paged_move_frame), 2),
        ("resizeFrame", on_document(paged_resize_frame), 2),
        ("transformItem", on_document(paged_transform_item), 3),
        ("transformItems", on_document(paged_transform_items), 3),
        ("alignItems", on_document(paged_align_items), 3),
        ("resizeItems", on_document(paged_resize_items), 2),
        ("arrangeItems", on_document(paged_arrange_items), 2),
        ("deleteItems", on_document(paged_delete_items), 1),
        ("fitFrame", on_document(paged_fit_frame), 2),
    ]
}

fn js_json(v: &JsValue, ctx: &mut Context) -> JsResult<serde_json::Value> {
    if v.is_undefined() {
        return Ok(serde_json::Value::Null);
    }
    Ok(v.to_json(ctx)?.unwrap_or(serde_json::Value::Null))
}

pub(super) fn refuse(message: String) -> boa_engine::JsError {
    JsNativeError::typ().with_message(message).into()
}

/// Argument `i` as `T`; `what` names it when it does not read as one.
pub(super) fn read<T: serde::de::DeserializeOwned>(
    args: &[JsValue],
    i: usize,
    what: &str,
    ctx: &mut Context,
) -> JsResult<T> {
    let json = js_json(args.get_or_undefined(i), ctx)?;
    serde_json::from_value(json).map_err(|e| refuse(format!("{what}: {e}")))
}

/// Argument 0 as page items: an array of addresses, every one of them good.
pub(super) fn read_items(args: &[JsValue], ctx: &mut Context) -> JsResult<Vec<ElementId>> {
    read::<Vec<String>>(args, 0, "items", ctx)?
        .iter()
        .map(|a| parse_element_id(a).ok_or_else(|| refuse(format!("{a}: not a page item"))))
        .collect()
}

fn read_about(args: &[JsValue], i: usize, ctx: &mut Context) -> JsResult<Option<ReferencePoint>> {
    let json = js_json(args.get_or_undefined(i), ctx)?;
    about_of(&json).map_err(refuse)
}

fn about_of(json: &serde_json::Value) -> Result<Option<ReferencePoint>, String> {
    serde_json::from_value(json.clone()).map_err(|_| {
        format!("about: an AnchorPoint name, [x, y] or {{ anchor, own: true }}, not {json}")
    })
}

/// Apply `mutation`. A refusal of what was asked is thrown, in the engine's
/// words; a lock or a permission answers `false`, as every write does.
pub(super) fn apply_items(mutation: &Mutation) -> JsResult<JsValue> {
    use paged_canvas::channel::WorkerError;
    match with_model(|m| m.apply_mutation(mutation)) {
        Ok(_) => Ok(JsValue::from(true)),
        Err(WorkerError::NotImplemented { what }) => Err(refuse(what)),
        Err(_) => Ok(JsValue::from(false)),
    }
}

/// `paged.transformItem(item, change, about?)` — [`paged_transform_items`]
/// for one item.
fn paged_transform_item(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let address = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let Some(id) = parse_element_id(&address) else {
        return Err(refuse(format!("{address}: not a page item")));
    };
    apply_items(&Mutation::TransformItems(TransformItems {
        items: vec![id],
        change: read(args, 1, "change", ctx)?,
        about: read_about(args, 2, ctx)?,
        each: true,
        random: None,
    }))
}

/// `paged.transformItems(items, change, options?)` — move, scale, turn, slant
/// or mirror page items in their spread's coordinates, as one or (`each`)
/// each on its own. `change` is `{ matrix?, scale?: [sx, sy], size?: [w, h],
/// shear?: deg, rotate?: deg, reflect?: "horizontal" | "vertical" | "both",
/// translate?: [dx, dy], moveTo?: [x, y] }`; `options` is `{ about?, each?,
/// random? }`, `about` an `AnchorPoint` name of the box, `{ anchor, own:
/// true, stroke? }` for one of an item's own (turned) box, or `[x, y]`; the
/// top-left when absent. One mutation (`Mutation::TransformItems`).
fn paged_transform_items(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default, deny_unknown_fields)]
    struct Options {
        about: serde_json::Value,
        each: bool,
        random: Option<u32>,
    }
    let items = read_items(args, ctx)?;
    let change: ItemChange = read(args, 1, "change", ctx)?;
    let options = read::<Option<Options>>(args, 2, "options", ctx)?.unwrap_or_default();
    apply_items(&Mutation::TransformItems(TransformItems {
        items,
        change,
        about: about_of(&options.about).map_err(refuse)?,
        each: options.each,
        random: options.random,
    }))
}

/// `paged.alignItems(items, align, options?)` — align or distribute page
/// items (`Mutation::AlignItems`): `align` is `left` … `bottom`,
/// `distributeLeft` … `distributeBottom`, `spaceH` or `spaceV`; `options` is
/// `{ to?: "selection" | "keyObject" | "margins" | "page" | "spread", key?,
/// spacing? }`.
fn paged_align_items(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default, deny_unknown_fields)]
    struct Options {
        to: paged_wire::item_ops::AlignTo,
        key: Option<String>,
        spacing: Option<f32>,
    }
    let items = read_items(args, ctx)?;
    let align = read(args, 1, "align", ctx)?;
    let options = read::<Option<Options>>(args, 2, "options", ctx)?.unwrap_or_default();
    let key = match options.key {
        Some(a) => {
            Some(parse_element_id(&a).ok_or_else(|| refuse(format!("{a}: not a page item")))?)
        }
        None => None,
    };
    apply_items(&Mutation::AlignItems(AlignItems {
        items,
        align,
        to: options.to,
        key,
        spacing: options.spacing,
    }))
}

/// `paged.resizeItems(items, { width?, height?, anchor? })` — make each
/// item's own box a size, a point of it kept (`Mutation::ResizeItems`).
fn paged_resize_items(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Size {
        width: Option<f32>,
        height: Option<f32>,
        anchor: Option<paged_wire::item_ops::BoxAnchor>,
    }
    let items = read_items(args, ctx)?;
    let size: Size = read(args, 1, "size", ctx)?;
    apply_items(&Mutation::ResizeItems(ResizeItems {
        items,
        width: size.width,
        height: size.height,
        anchor: size.anchor,
    }))
}

/// `paged.arrangeItems(items, to)` — restack page items among their siblings
/// (`front`, `back`, `forward`, `backward` or `{ index }`), their own order
/// kept (`Mutation::ArrangeItems`).
fn paged_arrange_items(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let items = read_items(args, ctx)?;
    let to = read(args, 1, "to", ctx)?;
    apply_items(&Mutation::ArrangeItems { items, to })
}

/// `paged.deleteItems(items)` — remove page items, a group with everything in
/// it (`Mutation::DeleteItems`).
fn paged_delete_items(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let items = read_items(args, ctx)?;
    apply_items(&Mutation::DeleteItems { items })
}

/// `paged.fitFrame(frame, mode)` — fit a graphic frame's picture to the
/// frame (`Proportionally`, `FillProportionally`, `ContentToFrame`,
/// `CenterContent`, `ContentAwareFit`), aligned to the frame's fitting
/// reference point, or the frame to its picture (`FrameToContent`), with
/// the engine's fitting (engine ADR 1341). One mutation; throws when the
/// frame shows no picture or the mode is none of these.
fn paged_fit_frame(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let address = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let mode = args
        .get_or_undefined(1)
        .to_string(ctx)?
        .to_std_string_escaped();
    let Some(id) = parse_element_id(&address) else {
        return Err(refuse(format!("{address}: not a page item")));
    };
    // Refused in words before it is sent; the fit itself is the wire's
    // `fitFrame` (engine ADR 1397), as every door sends it.
    with_model(|m| m.fit_frame_mutation(&id, &mode)).map_err(refuse)?;
    Ok(apply_bool(&Mutation::FitFrame {
        element_id: address,
        fit: mode,
    }))
}

/// `paged.moveFrame(frameId, [a,b,c,d,tx,ty])` — set a frame's affine
/// placement transform (`Mutation::MoveFrame`), in the space of the page
/// it sits on (the space element geometry reads).
fn paged_move_frame(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let id = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let Some(transform) = read_floats::<6>(args.get_or_undefined(1), ctx) else {
        return Ok(JsValue::from(false));
    };
    Ok(apply_bool(&Mutation::MoveFrame {
        frame_id: bare_id(&id),
        transform,
    }))
}

/// `paged.resizeFrame(frameId, [t,l,b,r])` — set a frame's content-box
/// bounds (`Mutation::ResizeFrame`; this is the re-paginating resize).
fn paged_resize_frame(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let id = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let Some(bounds) = read_quad(args.get_or_undefined(1), ctx) else {
        return Ok(JsValue::from(false));
    };
    Ok(apply_bool(&Mutation::ResizeFrame {
        frame_id: bare_id(&id),
        bounds,
    }))
}
