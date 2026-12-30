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
//! What a batch of writes on the module's objects changes. It is planned
//! from one state of each frame, so that `webFrame.css` and a `cssVar` of
//! the same frame, written together, are both in the source that comes out.

use super::{address, css_var, is_derived, is_template_var, item, own, Document, Item};
use crate::css_vars::set_css_var;
use crate::json::Json;
use crate::source::{normalize_vars, Media, Overflow, Recipient, Source, Vars};
use crate::starters::starter;
use crate::template::is_name;

/// Where a frame a `create` makes goes on its page, in points.
const BOUNDS: [f64; 4] = [60.0, 60.0, 240.0, 300.0];

/// One write, its value of the type the kind's schema names.
#[derive(Debug, Clone, PartialEq)]
pub enum Op {
    Set {
        kind: String,
        id: String,
        path: String,
        value: Json,
    },
    Create {
        kind: String,
        /// The page it goes on.
        within: Option<String>,
        props: Vec<(String, Json)>,
    },
    Delete {
        kind: String,
        id: String,
    },
}

/// A frame made or removed.
#[derive(Debug, Clone, PartialEq)]
pub enum Made {
    /// A new rectangle on the page `page` that holds `source`.
    Frame {
        page: String,
        bounds: [f64; 4],
        source: Source,
    },
    Gone(Item),
}

/// What the writes come to.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Plan {
    pub frames: Vec<Made>,
    /// The document's own values, where one was written.
    pub values: Option<Vars>,
    pub sources: Vec<(Item, Source)>,
}

/// Plan `ops`; `Err` says why none of them is done.
pub fn plan(doc: &dyn Document, ops: &[Op]) -> Result<Plan, String> {
    let mut out = Plan::default();
    for op in ops {
        match op {
            Op::Create {
                kind,
                within,
                props,
            } => {
                if kind != "webFrame" {
                    return Err(format!("create {kind}: only web frames are created"));
                }
                let page = doc.page_id(within.as_deref()).ok_or_else(|| {
                    let at = within.as_deref().unwrap_or("the document");
                    format!("create webFrame: {at} names no page")
                })?;
                let mut source = starter();
                for (path, value) in props {
                    set(doc, &mut source, None, path, value)?;
                }
                out.frames.push(Made::Frame {
                    page,
                    bounds: BOUNDS,
                    source,
                });
            }
            Op::Delete { kind, id } => {
                let gone = (kind == "webFrame").then(|| doc.frame(id)).flatten();
                let gone = gone.ok_or_else(|| {
                    let at = address(kind, id);
                    format!("{at}: only a web frame can be deleted")
                })?;
                out.frames.push(Made::Gone(gone));
            }
            Op::Set {
                kind,
                id,
                path,
                value,
            } => {
                let at = address(kind, id);
                match kind.as_str() {
                    "webFrame" => {
                        let source = held(doc, &mut out.sources, id, &at)?;
                        set(doc, source, Some(id), path, value)?;
                    }
                    "cssVar" => {
                        let (of, name) = css_var(id)
                            .ok_or_else(|| format!("{at} is not a CSS variable address"))?;
                        if path != "value" {
                            return Err(format!("cssVar.{path} is not writable"));
                        }
                        let source = held(doc, &mut out.sources, of, &at)?;
                        let value = value.as_str().unwrap_or("");
                        source.css = set_css_var(&source.css, name, value)
                            .map_err(|why| format!("{name}: {why}"))?;
                    }
                    "templateVar" => {
                        let key = template_key(id, path, &at)?;
                        let values = out.values.get_or_insert_with(|| doc.own_values());
                        let at = values.iter().position(|(k, _)| k == key);
                        match (value.as_str(), at) {
                            (None, Some(at)) => drop(values.remove(at)),
                            (None, None) => {}
                            (Some(text), Some(at)) => values[at].1 = text.to_string(),
                            (Some(text), None) => values.push((key.into(), text.into())),
                        }
                    }
                    _ => return Err(format!("{at} is not a paged.web object")),
                }
            }
        }
    }
    Ok(out)
}

/// The source the batch has the web frame `id` hold so far.
fn held<'a>(
    doc: &dyn Document,
    sources: &'a mut Vec<(Item, Source)>,
    id: &str,
    at: &str,
) -> Result<&'a mut Source, String> {
    let known = sources.iter().position(|(item, _)| item.id == id);
    let i = match known {
        Some(i) => i,
        None => {
            let item = doc
                .frame(id)
                .ok_or_else(|| format!("{at}: no such web frame"))?;
            let source = doc
                .source(id)
                .ok_or_else(|| format!("{at}: the frame's source part is missing"))?;
            sources.push((item, source));
            sources.len() - 1
        }
    };
    Ok(&mut sources[i].1)
}

/// The key of the document's value a write goes to.
fn template_key<'a>(name: &'a str, path: &str, at: &str) -> Result<&'a str, String> {
    if !is_template_var(name) {
        return Err(format!("{at} is not a template value"));
    }
    if path != "value" {
        return Err(format!("templateVar.{path} is not writable"));
    }
    let Some(key) = name.strip_prefix("doc.") else {
        return Err(format!(
            "{name} comes from a dataset provider's first record; set it at the source"
        ));
    };
    if is_derived(name) {
        return Err(format!("{name} is read from the document"));
    }
    match is_name(key) {
        true => Ok(key),
        false => Err(format!("\"{key}\" is not a document value key")),
    }
}

/// Write one property of a source. `id` is the web frame's, none for one
/// that is being made.
fn set(
    doc: &dyn Document,
    source: &mut Source,
    id: Option<&str>,
    path: &str,
    value: &Json,
) -> Result<(), String> {
    let text = value.as_str().unwrap_or("");
    match path {
        "html" | "content" => source.html = text.to_string(),
        "css" => source.css = text.to_string(),
        "media" => {
            source.media = match text {
                "screen" => Media::Screen,
                _ => Media::Print,
            }
        }
        "overflow" => source.overflow = Overflow::from_name(text),
        "vars" => {
            source.vars = match value {
                Json::Null => None,
                vars => Some(normalize_vars(Some(vars)).unwrap_or_default()),
            }
        }
        "flow" => {
            source.flow = None;
            let Json::Arr(list) = value else {
                return Ok(());
            };
            for row in list {
                let text = |key: &str| row.get(key).and_then(Json::as_str).unwrap_or("");
                let reference = text("frame");
                let to = item(doc, reference).ok_or_else(|| {
                    format!("flow: {reference} is not a page item of this document")
                })?;
                if Some(&*to.id) == id {
                    return Err("flow: a web frame cannot thread into itself".into());
                }
                with_recipient(source, id.unwrap_or(""), &to, text("flow"));
            }
        }
        _ => return Err(format!("webFrame.{path} is not writable")),
    }
    Ok(())
}

/// Have the source of the web frame `id` continue in `to`, in the flow
/// `flow` (`""`: the primary one). `false`, and nothing done, for the frame
/// itself and one it continues in already.
pub fn with_recipient(source: &mut Source, id: &str, to: &Item, flow: &str) -> bool {
    let chain = source.flow.iter().flatten();
    if to.id == id || chain.into_iter().any(|r| r.id == to.id) {
        return false;
    }
    source.flow.get_or_insert_default().push(Recipient {
        kind: to.kind.clone(),
        id: to.id.clone(),
        flow: (!flow.is_empty()).then(|| flow.to_string()),
    });
    true
}

/// Have the source no longer continue in the page item `id`. `false` when it
/// did not.
pub fn without_recipient(source: &mut Source, id: &str) -> bool {
    let Some(chain) = &mut source.flow else {
        return false;
    };
    let before = chain.len();
    chain.retain(|r| r.id != id);
    let changed = chain.len() < before;
    if chain.is_empty() {
        source.flow = None;
    }
    changed
}

impl Op {
    /// The op a registry's batch states, by its addresses.
    pub(super) fn from_json(op: &Json) -> Result<Op, String> {
        let text = |key: &str| op.get(key).and_then(Json::as_str).unwrap_or("");
        let object = || {
            let at = text("address");
            let (kind, id) = own(at).ok_or_else(|| format!("{at} is not a paged.web object"))?;
            Ok::<_, String>((kind.to_string(), id.to_string()))
        };
        Ok(match text("op") {
            "set" => {
                let (kind, id) = object()?;
                Op::Set {
                    kind,
                    id,
                    path: text("path").to_string(),
                    value: op.get("value").cloned().unwrap_or(Json::Null),
                }
            }
            "create" => Op::Create {
                kind: {
                    let kind = text("kind");
                    let mine = kind.strip_prefix("plugin:").and_then(|k| {
                        let (module, kind) = k.split_once('/')?;
                        (module == super::MODULE).then_some(kind)
                    });
                    mine.unwrap_or(kind).to_string()
                },
                within: op.get("within").and_then(Json::as_str).map(str::to_string),
                props: match op.get("props") {
                    Some(Json::Obj(props)) => props.clone(),
                    _ => Vec::new(),
                },
            },
            "delete" => {
                let (kind, id) = object()?;
                Op::Delete { kind, id }
            }
            other => return Err(format!("{other} cannot share a batch with writes")),
        })
    }
}
