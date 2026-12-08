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

//! The XML structure in scripts: tags and the elements tagging items,
//! stories and ranges (engine ADR 1002), and the structure read as one
//! tree, edited through it, imported, exported, placed and queried (engine
//! ADR 1358).
//!
//! The reads and the edits run wherever the script does (the editor
//! included); import, export and XPath read and write files and run on a
//! document host (`noDocumentHost` inside one document). Placing an
//! element runs everywhere; a host also places the picture its `href`
//! names.

use boa_engine::{js_string, Context, JsArgs, JsResult, JsValue};
use paged_canvas::channel::Mutation;
use paged_canvas::xml_edit;
use paged_canvas::xml_view::{xml_tree, Placed, XmlNode};
use paged_host_api::{ExportRequest, XmlExportOptions, XmlImportOptions, XmlSource};
use serde_json::{json, Value};

use crate::documents::{doc_arg, json_value, on_host, options, path_arg, throw};
use crate::host;
use crate::{apply_bool, arg_string, opt_string, with_model};

type Native = fn(&JsValue, &[JsValue], &mut Context) -> JsResult<JsValue>;

/// Every `paged.*` function of the XML structure.
pub(crate) fn install(paged: &boa_engine::JsObject, ctx: &mut Context) -> JsResult<()> {
    let functions: [(&str, Native, usize); 19] = [
        ("createXmlTag", create_xml_tag, 2),
        ("deleteXmlTag", delete_xml_tag, 1),
        ("tagItem", tag_item, 3),
        ("untagItem", untag_item, 1),
        ("tagRange", tag_range, 5),
        ("untagRange", untag_range, 1),
        ("setXmlAttribute", set_xml_attribute, 3),
        ("xmlTags", xml_tags, 0),
        ("xmlElement", xml_element, 1),
        ("insertXmlElement", insert_xml_element, 4),
        ("setXmlText", set_xml_text, 2),
        ("retagXmlElement", retag_xml_element, 2),
        ("removeXmlElement", remove_xml_element, 1),
        ("untagXmlElement", untag_xml_element, 1),
        ("markupItem", markup_item, 2),
        ("placeXml", place_xml, 2),
        ("importXml", import_xml, 2),
        ("exportXml", export_xml, 2),
        ("evaluateXPath", evaluate_xpath, 2),
    ];
    for (name, f, length) in functions {
        let function =
            boa_engine::object::FunctionObjectBuilder::new(ctx.realm(), crate::budget::guarded(f))
                .name(js_string!(name))
                .length(length)
                .build();
        paged.set(js_string!(name), function, false, ctx)?;
    }
    Ok(())
}

// ---- engine ADR 1002: tags, tagged items and ranges ------------------------

/// `paged.createXmlTag(name, color?)` — define an XML tag
/// (`Mutation::CreateXmlTag`, v76, engine ADR 1002).
fn create_xml_tag(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let name = arg_string(args, 0, ctx)?;
    let color = opt_string(args.get_or_undefined(1), ctx);
    Ok(apply_bool(&Mutation::CreateXmlTag { name, color }))
}

/// `paged.deleteXmlTag(name)` — remove an XML tag no element uses
/// (`Mutation::DeleteXmlTag`, v76).
fn delete_xml_tag(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let name = arg_string(args, 0, ctx)?;
    Ok(apply_bool(&Mutation::DeleteXmlTag { name }))
}

/// `paged.tagItem(itemId, tag, elementId?)` — tag a page item or a story
/// (`Mutation::TagItem`, v76).
fn tag_item(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let item = arg_string(args, 0, ctx)?;
    let tag = arg_string(args, 1, ctx)?;
    let self_id = opt_string(args.get_or_undefined(2), ctx);
    Ok(apply_bool(&Mutation::TagItem { item, tag, self_id }))
}

/// `paged.untagItem(itemId)` — remove the element tagging a page item or a
/// story (`Mutation::UntagItem`, v76).
fn untag_item(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let item = arg_string(args, 0, ctx)?;
    Ok(apply_bool(&Mutation::UntagItem { item }))
}

/// `paged.tagRange(storyId, start, end, tag, elementId?)` — tag a range of
/// a story's characters (`Mutation::TagRange`, v76).
fn tag_range(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let story_id = arg_string(args, 0, ctx)?;
    let start = args.get_or_undefined(1).to_u32(ctx)?;
    let end = args.get_or_undefined(2).to_u32(ctx)?;
    let tag = arg_string(args, 3, ctx)?;
    let self_id = opt_string(args.get_or_undefined(4), ctx);
    Ok(apply_bool(&Mutation::TagRange {
        story_id,
        start,
        end,
        tag,
        self_id,
    }))
}

/// `paged.untagRange(elementId)` — remove the element tagging a text range
/// (`Mutation::UntagRange`, v76).
fn untag_range(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let element = arg_string(args, 0, ctx)?;
    Ok(apply_bool(&Mutation::UntagRange { element }))
}

/// `paged.setXmlAttribute(elementId, name, value?)` — set or (value absent)
/// remove an XML element's attribute (`Mutation::SetXmlAttribute`, v76).
fn set_xml_attribute(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let element = element_arg(args.get_or_undefined(0), ctx)?;
    let name = arg_string(args, 1, ctx)?;
    let value = opt_string(args.get_or_undefined(2), ctx);
    Ok(apply_bool(&Mutation::SetXmlAttribute {
        element,
        name,
        value,
    }))
}

// ---- engine ADR 1358: the structure as one tree ---------------------------

/// An element a script names: its id, or an element object (its `id`).
fn element_arg(v: &JsValue, ctx: &mut Context) -> JsResult<String> {
    let v = match v.as_object() {
        Some(o) => o.get(js_string!("id"), ctx)?,
        None => v.clone(),
    };
    match v.as_string() {
        Some(s) => Ok(s.to_std_string_escaped()),
        None => Err(throw(
            "invalidElement",
            "an XML element is its id, a string",
            ctx,
        )),
    }
}

fn refused(e: String, ctx: &mut Context) -> boa_engine::JsError {
    throw("xmlRefused", e, ctx)
}

/// What an element tags, as a script reads it.
fn placed(p: &Placed) -> Value {
    match p {
        Placed::None => json!({ "kind": "none" }),
        Placed::Story { story, frame } => {
            json!({ "kind": "story", "story": story, "frame": frame })
        }
        Placed::Item { item, kind, href } => {
            json!({ "kind": "item", "item": item, "itemKind": kind, "href": href })
        }
        Placed::Range { story, start, end } => {
            json!({ "kind": "range", "story": story, "start": start, "end": end })
        }
    }
}

/// An element's row: its tag, attributes, what it tags, its text, its
/// children's ids, its parent's id and its place among its siblings.
fn row(node: &XmlNode, parent: Option<&XmlNode>) -> Value {
    let index = parent.and_then(|p| p.children().position(|c| c.id == node.id));
    json!({
        "id": node.id,
        "tag": node.tag,
        "attributes": node.attributes.iter()
            .map(|(k, v)| json!({ "name": k, "value": v }))
            .collect::<Vec<_>>(),
        "placed": placed(&node.placed),
        "text": node.text(),
        "children": node.children().map(|c| c.id.clone()).collect::<Vec<_>>(),
        "parent": parent.map(|p| p.id.clone()),
        "index": index,
    })
}

/// `paged.xmlTags()` → `[{ name, color }]`: the document's tags.
fn xml_tags(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let tags = with_model(|m| {
        m.scene()
            .designmap
            .xml_tags
            .iter()
            .map(|t| json!({ "name": t.name, "color": t.color }))
            .collect::<Vec<_>>()
    });
    json_value(&Value::Array(tags), ctx)
}

/// `paged.xmlElement(elementId?)` → the element's row (the root's without
/// an id), `null` when there is none.
fn xml_element(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let id = match args.get_or_undefined(0) {
        v if v.is_undefined() || v.is_null() => None,
        v => Some(element_arg(v, ctx)?),
    };
    let found = with_model(|m| {
        let root = xml_tree(m.scene())?;
        let node = match id.as_deref() {
            Some(id) => root.find(id)?,
            None => &root,
        };
        Some(row(node, root.parent_of(&node.id)))
    });
    json_value(&found.unwrap_or(Value::Null), ctx)
}

/// `paged.insertXmlElement(parentId, tag, text?, index?)` → the new
/// element's id: under the parent (the root when `null`), before its child
/// number `index` (at the end without one). In placed text it tags the
/// range its text is inserted as.
fn insert_xml_element(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let parent = match args.get_or_undefined(0) {
        v if v.is_undefined() || v.is_null() => String::new(),
        v => element_arg(v, ctx)?,
    };
    let tag = arg_string(args, 1, ctx)?;
    let text = match args.get_or_undefined(2) {
        v if v.is_undefined() || v.is_null() => None,
        v => Some(v.to_string(ctx)?.to_std_string_escaped()),
    };
    let index = match args.get_or_undefined(3) {
        v if v.is_undefined() || v.is_null() => None,
        v => Some(v.to_u32(ctx)? as usize),
    };
    let id = with_model(|m| xml_edit::insert(m, &parent, &tag, text.as_deref(), index))
        .map_err(|e| refused(e, ctx))?;
    Ok(JsValue::from(js_string!(id)))
}

/// `paged.setXmlText(elementId, text)` → `true`: the element's content is
/// the text (its child elements go; placed text is replaced).
fn set_xml_text(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let element = element_arg(args.get_or_undefined(0), ctx)?;
    let text = arg_string(args, 1, ctx)?;
    with_model(|m| xml_edit::set_text(m, &element, &text)).map_err(|e| refused(e, ctx))?;
    Ok(JsValue::from(true))
}

/// `paged.retagXmlElement(elementId, tag)` → `true`.
fn retag_xml_element(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let element = element_arg(args.get_or_undefined(0), ctx)?;
    let tag = arg_string(args, 1, ctx)?;
    with_model(|m| xml_edit::retag(m, &element, &tag)).map_err(|e| refused(e, ctx))?;
    Ok(JsValue::from(true))
}

/// `paged.removeXmlElement(elementId)` → `true`: the element and its
/// content go.
fn remove_xml_element(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let element = element_arg(args.get_or_undefined(0), ctx)?;
    with_model(|m| xml_edit::remove(m, &element)).map_err(|e| refused(e, ctx))?;
    Ok(JsValue::from(true))
}

/// `paged.untagXmlElement(elementId)` → `true`: the element goes, its
/// content stays in its place.
fn untag_xml_element(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let element = element_arg(args.get_or_undefined(0), ctx)?;
    with_model(|m| xml_edit::untag(m, &element)).map_err(|e| refused(e, ctx))?;
    Ok(JsValue::from(true))
}

/// `paged.markupItem(itemId, elementId)` → `true`: the existing element
/// tags the frame (a text frame's story keeps its text).
fn markup_item(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let item = arg_string(args, 0, ctx)?;
    let element = element_arg(args.get_or_undefined(1), ctx)?;
    with_model(|m| xml_edit::markup(m, &item, &element)).map_err(|e| refused(e, ctx))?;
    Ok(JsValue::from(true))
}

/// `paged.placeXml(elementId, frameId)` → `{ element, frame, picture }`:
/// the element's text becomes a text frame's story; in a graphic frame a
/// document host places the picture its `href` names.
fn place_xml(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let element = element_arg(args.get_or_undefined(0), ctx)?;
    let frame = arg_string(args, 1, ctx)?;
    if host::armed() {
        let doc = doc_arg(&JsValue::undefined(), ctx)?;
        host::touch_doc(doc);
        let report = on_host("placing XML", ctx, |h| h.place_xml(doc, &element, &frame))?;
        return json_value(&report, ctx);
    }
    with_model(|m| xml_edit::place(m, &element, &frame)).map_err(|e| refused(e, ctx))?;
    json_value(
        &json!({ "element": element, "frame": frame, "picture": false }),
        ctx,
    )
}

/// `paged.importXml(pathOrText, options?)` → `{ into, elements, pictures }`:
/// a sandbox file, or the XML itself when it starts with `<`, merged into
/// or appended to the structure (`XmlImportOptions`).
fn import_xml(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let given = args.get_or_undefined(0);
    let text = given.as_string().map(|s| s.to_std_string_escaped());
    let source = match text {
        Some(t) if t.trim_start().starts_with('<') => XmlSource::Text(t),
        _ => XmlSource::Path(path_arg(given, ctx)?),
    };
    let opts: XmlImportOptions = options(args.get_or_undefined(1), "importXml", ctx)?;
    let doc = doc_arg(&JsValue::undefined(), ctx)?;
    host::touch_doc(doc);
    let report = on_host("importing XML", ctx, |h| h.import_xml(doc, &source, &opts))?;
    json_value(&report, ctx)
}

/// `paged.exportXml(path, options?)` → the export's report
/// (`XmlExportOptions`).
fn export_xml(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let to = path_arg(args.get_or_undefined(0), ctx)?;
    let opts: XmlExportOptions = options(args.get_or_undefined(1), "exportXml", ctx)?;
    let doc = doc_arg(&JsValue::undefined(), ctx)?;
    let request = ExportRequest::Xml { options: opts, to };
    let report = on_host("exporting XML", ctx, |h| h.export(doc, &request))?;
    json_value(&serde_json::to_value(report).unwrap_or_default(), ctx)
}

/// `paged.evaluateXPath(expression, elementId?)` → `[{ element, attribute?,
/// value?, text? }]`, in document order.
fn evaluate_xpath(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let expression = arg_string(args, 0, ctx)?;
    let context = match args.get_or_undefined(1) {
        v if v.is_undefined() || v.is_null() => None,
        v => Some(element_arg(v, ctx)?),
    };
    let doc = doc_arg(&JsValue::undefined(), ctx)?;
    let hits = on_host("evaluating XPath", ctx, |h| {
        h.evaluate_xpath(doc, &expression, context.as_deref())
    })?;
    json_value(&serde_json::to_value(hits).unwrap_or_default(), ctx)
}
