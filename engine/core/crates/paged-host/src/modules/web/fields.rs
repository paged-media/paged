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

//! The parts of a web frame a template opens (extensions ADR 335): a value
//! its HTML names, its HTML or CSS, and a custom property from the author's
//! list. A field is on the web frame. Content that no longer fits the frame
//! refuses the value.

use paged_fmt::xml::escape_text;
use serde_json::{json, Map, Value};
use web_file::objects::web_frame;
use web_file::{web_frames, Inputs, WebFrame};
use web_render::css_vars::{css_var_problem, css_vars, is_css_var_name};
use web_render::sanitize::sanitize_html;
use web_render::template::{bound_names, is_name};

use crate::modules::failed;
use crate::modules::fields::{apply, denied, say, set, value, Field, FieldKind, Filled, Problem};
use crate::DocSession;

pub(super) const FIELDS: &[FieldKind] = &[
    FieldKind {
        name: "value",
        control: "text",
        grants: &[],
        read: read_value,
        kept: None,
        write: write_value,
    },
    FieldKind {
        name: "source",
        control: "text",
        grants: &[],
        read: |doc, field| {
            let lane = lane(field).ok_or(NEEDS_LANE)?;
            let source = frame(doc, field)?.source;
            Ok(json!(if lane == "html" {
                source.html
            } else {
                source.css
            }))
        },
        kept: None,
        write: write_source,
    },
    FieldKind {
        name: "cssVar",
        control: "text",
        grants: &[],
        read: |doc, field| {
            let name = css_name(field).ok_or(NEEDS_CSS_NAME)?;
            let vars = css_vars(&frame(doc, field)?.source.css);
            let found = vars.into_iter().find(|v| v.name == name);
            Ok(json!(found.map(|v| v.value)))
        },
        kept: None,
        write: write_css_var,
    },
];

const NEEDS_NAME: &str = "The field's definition needs a name of the form \"doc.<key>\".";
const NEEDS_LANE: &str = "The field's definition needs a lane, \"html\" or \"css\".";
const NEEDS_CSS_NAME: &str = "The field's definition needs a custom property name (\"--name\").";
const VALUE_IS_TEXT: &str = "The value must be text.";

/// The web frame the field is on.
fn frame(doc: &DocSession, field: &Field<'_>) -> Filled<WebFrame> {
    if let Some(named) = field.def.get("frame") {
        let named = named.as_str().unwrap_or_default();
        let id = named.rsplit_once(':').map_or(named, |(_, id)| id);
        if id != field.target {
            let words = "The field names the web frame {frame}, but it is on item {item}.";
            let frame = if named.is_empty() { "(none)" } else { named };
            return Err(say(words, &[("frame", frame), ("item", field.target)]).into());
        }
    }
    let model = doc.model().map_err(failed)?;
    web_frame(model, field.target).ok_or_else(|| {
        let (_, unreadable) = web_frames(model);
        let words = match unreadable.iter().any(|id| id == field.target) {
            true => "The source of web frame {item} is missing.",
            false => "Item {item} is not a web frame.",
        };
        Problem(say(words, &[("item", field.target)]))
    })
}

/// Set one property of the frame, and see that its content still fits.
fn write(
    doc: &mut DocSession,
    field: &Field<'_>,
    address: &str,
    path: &str,
    value: impl Into<Value>,
) -> Filled<()> {
    apply(doc, &[set(address, path, value)]).map_err(|e| {
        let why = match denied(&e) {
            Some((permission, target)) => format!("{permission} is not permitted on {target}"),
            None => e.reason,
        };
        let words = "The template does not let this field change the web frame {why}.";
        Problem(say(words, &[("why", &format!("({why})"))]))
    })?;
    let frame = frame(doc, field)?;
    let model = doc.model().map_err(failed)?;
    let inputs = match &frame.source.flow {
        Some(_) => Inputs::of(model, std::slice::from_ref(&frame)),
        None => Inputs::alone(model, &frame),
    };
    match inputs.draw().overset {
        true => Err("With this value the content no longer fits the web frame.".into()),
        false => Ok(()),
    }
}

fn frame_address(field: &Field<'_>) -> String {
    format!("plugin:media.paged.web/webFrame/{}", field.target)
}

/// The `doc.<key>` a value field fills; the document's title and page count
/// are its own.
fn value_name<'a>(field: &'a Field<'_>) -> Option<&'a str> {
    let name = field.text("name")?;
    name.strip_prefix("doc.").filter(|key| is_name(key))?;
    Some(name)
}

fn read_value(doc: &mut DocSession, field: &Field<'_>) -> Filled<Value> {
    let name = value_name(field).ok_or(NEEDS_NAME)?;
    let vars = frame(doc, field)?.source.vars.unwrap_or_default();
    if let Some((_, own)) = vars.into_iter().find(|(key, _)| key == name) {
        let own = own.replace("&lt;", "<").replace("&gt;", ">");
        return Ok(json!(own.replace("&amp;", "&")));
    }
    let of_the_document = format!("plugin:media.paged.web/templateVar/{name}");
    Ok(value(doc, &of_the_document, "value")?)
}

/// The frame takes the value as a variable of its own, which goes before the
/// document's, and as text: a variable's markup would be the page's.
fn write_value(doc: &mut DocSession, field: &Field<'_>, given: &Value) -> Filled<()> {
    let name = value_name(field).ok_or(NEEDS_NAME)?;
    let text = given.as_str().ok_or(VALUE_IS_TEXT)?;
    let source = frame(doc, field)?.source;
    if !bound_names(&source.html, &source.css)
        .iter()
        .any(|n| n == name)
    {
        let words = "This web frame does not use {name}.";
        return Err(say(words, &[("name", &format!("{{{{{name}}}}}"))]).into());
    }
    let vars = source.vars.unwrap_or_default().into_iter();
    let mut vars: Map<String, Value> = vars.map(|(k, v)| (k, json!(v))).collect();
    vars.insert(name.to_string(), json!(escape_text(text)));
    write(doc, field, &frame_address(field), "vars", vars)
}

fn lane(field: &Field<'_>) -> Option<&'static str> {
    match field.text("lane")? {
        "html" => Some("html"),
        "css" => Some("css"),
        _ => None,
    }
}

fn write_source(doc: &mut DocSession, field: &Field<'_>, given: &Value) -> Filled<()> {
    let lane = lane(field).ok_or(NEEDS_LANE)?;
    let text = given.as_str().ok_or("The source must be text.")?;
    frame(doc, field)?;
    if lane == "css" && text.to_ascii_lowercase().contains("</style") {
        return Err("The CSS may not contain a closing style tag.".into());
    }
    // HTML from outside is cleaned on its way in, as a paste is: no script
    // of a page runs.
    let text = match lane {
        "html" => sanitize_html(text).0,
        _ => text.to_string(),
    };
    write(doc, field, &frame_address(field), lane, text)
}

fn css_name<'a>(field: &'a Field<'_>) -> Option<&'a str> {
    field.text("name").filter(|name| is_css_var_name(name))
}

fn write_css_var(doc: &mut DocSession, field: &Field<'_>, given: &Value) -> Filled<()> {
    let name = css_name(field).ok_or(NEEDS_CSS_NAME)?;
    let text = given.as_str().ok_or(VALUE_IS_TEXT)?;
    let allowed = field.def["allowed"].as_array().into_iter().flatten();
    let allowed = allowed.filter_map(|a| if a.is_object() { &a["value"] } else { a }.as_str());
    let allowed: Vec<&str> = allowed.collect();
    if !allowed.is_empty() && !allowed.contains(&text) {
        let words = "\"{value}\" is not one of the values this field allows.";
        return Err(say(words, &[("value", text)]).into());
    }
    if let Some(problem) = css_var_problem(text) {
        let words = "The value is not a CSS value: {problem}.";
        return Err(say(words, &[("problem", &problem)]).into());
    }
    frame(doc, field)?;
    let at = format!("plugin:media.paged.web/cssVar/{}/{name}", field.target);
    write(doc, field, &at, "value", text)
}
