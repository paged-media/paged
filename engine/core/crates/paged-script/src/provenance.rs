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

//! The direct editor's reads and writes (engine ADR 1389): `paged.provenance`,
//! `paged.styleImpact`, `paged.explain`, `paged.clearProperty` and
//! `paged.setTextDefaults` — the same engine calls the editor's protocol
//! messages make, so a script, the CLI and an agent answer as the editor
//! does.

use boa_engine::{js_string, Context, JsArgs, JsResult, JsValue};
use paged_canvas::explain::ExplainAspect;
use paged_canvas::provenance::{ProvenanceItem, ProvenanceQuery, StyleChange, StyleImpactQuery};
use paged_wire::{Address, ElementId, VirtualTarget};
use serde_json::Value;

use paged_canvas::channel::Mutation;

mod edits;
mod lookups;
mod panel_gaps;

fn json_string<T: serde::Serialize>(v: &T) -> JsValue {
    JsValue::from(js_string!(serde_json::to_string(v).unwrap_or_default()))
}

/// The objects a provenance read asks about: an address (every property),
/// an `{ address, paths? }`, an array of either, or `{ items }`.
fn provenance_items(value: Value) -> Option<Vec<ProvenanceItem>> {
    let one = |v: Value| -> Option<ProvenanceItem> {
        match v {
            Value::String(address) => Some(ProvenanceItem {
                address,
                paths: Vec::new(),
            }),
            obj @ Value::Object(_) => serde_json::from_value(obj).ok(),
            _ => None,
        }
    };
    match value {
        Value::Array(items) => items.into_iter().map(one).collect(),
        Value::Object(mut map) if map.contains_key("items") => {
            provenance_items(map.remove("items").unwrap_or(Value::Null))
        }
        other => one(other).map(|i| vec![i]),
    }
}

/// `paged.provenance(items)` → where the asked properties' values come
/// from (a `ProvenanceReport`, JSON): per object the winning level and the
/// levels it shadows, keyed by object-model path, and per run for a mixed
/// range. `null` for an argument that names no objects.
pub(crate) fn provenance(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let Some(items) =
        crate::to_json_value(args.get_or_undefined(0), ctx).and_then(provenance_items)
    else {
        return Ok(JsValue::null());
    };
    let report = crate::with_model(|m| m.provenance(&ProvenanceQuery { items }));
    Ok(json_string(&report))
}

/// `paged.styleImpact(style, change?)` → what the style reaches and what
/// `change` (`{ path, value }`) would move (a `StyleImpactReport`, JSON).
pub(crate) fn style_impact(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let style = args.get_or_undefined(0);
    if style.is_undefined() || style.is_null() {
        return Ok(JsValue::null());
    }
    let style = style.to_string(ctx)?.to_std_string_escaped();
    let change_arg = args.get_or_undefined(1);
    let change = if change_arg.is_undefined() || change_arg.is_null() {
        None
    } else {
        match crate::from_js::<StyleChange>(change_arg, ctx) {
            Some(c) => Some(c),
            None => return Ok(JsValue::null()),
        }
    };
    let report = crate::with_model(|m| {
        m.style_impact(&StyleImpactQuery {
            style,
            change,
            ticket: None,
        })
    });
    Ok(json_string(&report))
}

/// `paged.explain(address, aspect?)` → Document X-Ray's facts about a page
/// item, a story or a text range (an `Explanation`, JSON); `aspect`
/// `"overview"`, `"all"` (the default) or `"overset"` (with the lines
/// overset text would set). `null` for an address that names nothing.
pub(crate) fn explain(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let Some(address) = crate::required_text(args, 0, ctx)? else {
        return Ok(JsValue::null());
    };
    let aspect = crate::from_js::<ExplainAspect>(args.get_or_undefined(1), ctx).unwrap_or_default();
    let Ok(address) = Address::parse(&address) else {
        return Ok(JsValue::null());
    };
    let explanation = crate::with_model(|m| {
        let item = match m.target_of(&address).ok()? {
            VirtualTarget::Element { element_id } => element_id,
            VirtualTarget::Story { story_id } => ElementId::StoryRange {
                start: 0,
                end: m.story_chars(&story_id),
                story_id,
                cell: None,
                paragraph: None,
            },
            _ => return None,
        };
        Some(m.explain(&item, aspect))
    });
    Ok(explanation.map_or(JsValue::null(), |x| json_string(&x)))
}

/// `paged.clearProperty(address, path)` → `true` when the object's own
/// value of `path` was removed (one undo step), so it takes the value its
/// styles give it again; `false`, with a warning that says why, otherwise.
pub(crate) fn clear_property(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let (Some(address), Some(path)) = (
        crate::required_text(args, 0, ctx)?,
        crate::required_text(args, 1, ctx)?,
    ) else {
        return Ok(JsValue::from(false));
    };
    let Ok(address) = Address::parse(&address) else {
        crate::push_output(format!(
            "[warn] paged.clearProperty — {address} is not an address; returning false"
        ));
        return Ok(JsValue::from(false));
    };
    let result = crate::with_model(|m| {
        m.apply_mutation(&Mutation::ClearProperty {
            address,
            path: path.clone(),
        })
    });
    match result {
        Ok(_) => Ok(JsValue::from(true)),
        Err(e) => {
            crate::push_output(format!(
                "[warn] paged.clearProperty — {path}: {e}; returning false"
            ));
            Ok(JsValue::from(false))
        }
    }
}

/// `paged.setTextDefaults({ paragraphStyle?, characterStyle?, fontFamily?,
/// fontStyle?, pointSize?, leading?, textColumnCount? })` → `true` when the document's text defaults
/// are now these (one undo step; `{}` clears them). New text frames are set
/// in them; `paged.documentMeta().textDefaults` reads them back.
pub(crate) fn set_text_defaults(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let spec = args.get_or_undefined(0);
    let defaults = if spec.is_undefined() || spec.is_null() {
        paged_canvas::channel::TextDefaults::default()
    } else {
        match crate::from_js::<paged_canvas::channel::TextDefaults>(spec, ctx) {
            Some(d) => d,
            None => return Ok(JsValue::from(false)),
        }
    };
    Ok(crate::apply_bool(&Mutation::SetTextDefaults {
        paragraph_style: defaults.paragraph_style,
        character_style: defaults.character_style,
        font_family: defaults.font_family,
        font_style: defaults.font_style,
        point_size: defaults.point_size,
        leading: defaults.leading,
        text_column_count: defaults.text_column_count,
    }))
}

type Native = fn(&JsValue, &[JsValue], &mut Context) -> JsResult<JsValue>;

/// Engine ADR 1389 — install the direct editor's reads and writes on the
/// `paged` namespace, each `on_document` (they need an open document), as
/// the namespace's other functions are defined: writable, not enumerable,
/// configurable.
pub(crate) fn install(
    paged: &boa_engine::JsObject,
    on_document: fn(Native) -> boa_engine::NativeFunction,
    ctx: &mut Context,
) -> JsResult<()> {
    use boa_engine::object::FunctionObjectBuilder;
    use boa_engine::property::PropertyDescriptor;
    let functions: [(&str, boa_engine::NativeFunction, usize); 5] = [
        ("provenance", on_document(provenance), 1),
        ("styleImpact", on_document(style_impact), 2),
        ("explain", on_document(explain), 2),
        ("clearProperty", on_document(clear_property), 2),
        ("setTextDefaults", on_document(set_text_defaults), 1),
    ];
    // Engine ADR 1390 — the lookups; engine ADRs 1394 and 1398 — the
    // Direct Layout panels' edits; engine ADR 1528 — page items; engine ADRs 1550 to 1554 — drawing.
    for (name, native, length) in functions
        .into_iter()
        .chain(lookups::functions(on_document))
        .chain(edits::functions(on_document))
        .chain(panel_gaps::functions(on_document))
        .chain(crate::item_ops::functions(on_document))
        .chain(crate::composite_ops::functions(on_document))
        .chain(crate::composite_ops::structure::functions(on_document))
        .chain(crate::vector_ops::functions(on_document))
    {
        let f = FunctionObjectBuilder::new(ctx.realm(), native)
            .name(js_string!(name))
            .length(length)
            .constructor(false)
            .build();
        paged.define_property_or_throw(
            js_string!(name),
            PropertyDescriptor::builder()
                .value(f)
                .writable(true)
                .enumerable(false)
                .configurable(true),
            ctx,
        )?;
    }
    Ok(())
}
