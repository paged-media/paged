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

//! Defining bindings: a value of a page item by its selector, or one of the
//! kinds a page shows (a text, a picture, a barcode, a table, a rule, a
//! condition that hides).

use data_core::BindingDef;
use serde_json::{json, Map, Value};

use super::{Answer, Held, Refusal};
use crate::labels::{oid_selector, BarcodeHost, ElementRef, ImageHost, VisibilityHost};
use crate::saved::RuleHost;

/// A property a binding is to write.
pub struct Aim<'a> {
    /// An address (`rectangle:u12`) or a selector (`textFrame[name="Price"]`).
    pub selector: &'a str,
    pub path: &'a str,
    /// The schema row, when the caller has it.
    pub schema: Option<&'a Value>,
}

/// Where a property binding writes, as the document has it.
#[derive(Debug, Clone, PartialEq)]
pub struct Found {
    /// The row the value is coerced to: `{ type, nullable?, range?, default? }`.
    pub schema: Value,
    /// The one page item it names, whose label carries the binding.
    pub element: Option<ElementRef>,
    /// That item's object id, for a binding that names the item by it: an
    /// item's `Self` does not outlive InDesign.
    pub oid: Option<String>,
}

/// The document, as defining a binding asks it.
pub trait Hosts {
    /// Find what `aim` names, for the binding `id`; or say why nothing can
    /// be bound there.
    fn find(&mut self, aim: &Aim<'_>, id: &str) -> Result<Found, String>;
}

/// What a property binding reads.
pub struct PropertySpec<'a> {
    pub query: &'a str,
    pub expr: &'a str,
    /// `strict` unless given.
    pub coerce: Option<&'a Value>,
    /// `keepLast` unless given.
    pub missing: Option<&'a Value>,
}

/// The bare id of an item a call names by address or by id.
fn item(target: &str) -> &str {
    match target.split_once(':') {
        Some((
            "textFrame" | "rectangle" | "oval" | "polygon" | "graphicLine" | "group" | "frame",
            id,
        )) => id,
        _ => target,
    }
}

impl Held {
    /// Define `def`, or replace the binding of its id.
    fn define(&mut self, def: Value) -> Answer<()> {
        let def: BindingDef = serde_json::from_value(def)
            .map_err(|e| Refusal::invalid(format!("the definition is refused: {e}")))?;
        self.data.define_binding(def);
        Ok(())
    }

    /// Bind the property `aim` names to `spec`; answers the selector it is
    /// found by from now on.
    pub fn define_property(
        &mut self,
        id: &str,
        aim: &Aim<'_>,
        spec: &PropertySpec<'_>,
        hosts: &mut dyn Hosts,
    ) -> Answer<String> {
        let found = hosts.find(aim, id).map_err(Refusal::invalid)?;
        let selector = match &found.oid {
            Some(oid) => oid_selector(oid),
            None => aim.selector.to_string(),
        };
        self.define(json!({
            "id": id,
            "kind": "property",
            "target": { "selector": selector },
            "path": aim.path,
            "query": spec.query,
            "expr": spec.expr,
            "schema": found.schema,
            "coerce": spec.coerce.cloned().unwrap_or_else(|| json!("strict")),
            "missing": spec.missing.cloned().unwrap_or_else(|| json!("keepLast")),
        }))?;
        let facts = &mut self.facts;
        match found.oid {
            Some(oid) => facts.host_oids.insert(id.into(), oid),
            None => facts.host_oids.remove(id),
        };
        match found.element {
            Some(element) => facts.host_elements.insert(id.into(), element),
            None => facts.host_elements.remove(id),
        };
        Ok(selector)
    }

    /// Replace a binding by its whole definition. What a property binding
    /// names is looked up again; one of another kind has to be there, and
    /// stays where it is.
    pub fn redefine(&mut self, def: &Map<String, Value>, hosts: &mut dyn Hosts) -> Answer<()> {
        let text = |key: &str| def.get(key).and_then(Value::as_str);
        let (Some(id), Some(kind)) = (text("id").filter(|id| !id.is_empty()), text("kind")) else {
            return Err(Refusal::invalid("a definition needs an id and a kind"));
        };
        if kind == "property" {
            let selector = def.get("target").and_then(|t| t.get("selector"));
            let selector = selector.and_then(Value::as_str).ok_or_else(|| {
                Refusal::invalid("a property binding needs { target: { selector } }")
            })?;
            let aim = Aim {
                selector,
                path: text("path").unwrap_or_default(),
                schema: def.get("schema"),
            };
            let spec = PropertySpec {
                query: text("query").unwrap_or_default(),
                expr: text("expr").unwrap_or_default(),
                coerce: def.get("coerce"),
                missing: def.get("missing"),
            };
            return self.define_property(id, &aim, &spec, hosts).map(|_| ());
        }
        if self.definition(id).is_none() {
            let how = match kind {
                "recordFlow" => "in the Bindings panel",
                _ => "with media.paged.data.defineBinding",
            };
            return Err(Refusal::unknown(format!(
                "no {kind} binding \"{id}\" to redefine: define it {how}"
            )));
        }
        self.define(Value::Object(def.clone()))
    }

    /// `media.paged.data.defineBinding`: one of the kinds a page shows.
    pub fn define_binding(&mut self, args: &Map<String, Value>) -> Answer<()> {
        let text = |key: &str| {
            let v = args.get(key).and_then(Value::as_str);
            v.filter(|v| !v.is_empty())
        };
        let (id, kind) = (
            text("id").unwrap_or_default(),
            text("kind").unwrap_or_default(),
        );
        let need = |key: &str| {
            text(key).ok_or_else(|| Refusal::invalid(format!("a {kind} binding needs \"{key}\"")))
        };
        let option = |key: &str| args.get("options").and_then(|o| o.get(key)).cloned();
        let or = |key: &str, default: Value| option(key).unwrap_or(default);
        let query = text("query").unwrap_or_default();
        let targets = &mut self.saved.targets;
        let def = match kind {
            "variable" => json!({
                "id": id, "kind": kind, "query": query,
                "target": need("target")?,
                "expr": need("expr")?,
                "missing": { "missing": "blank" },
            }),
            "image" => {
                let target = item(need("target")?);
                let fit = option("fit").and_then(|f| f.as_str().map(str::to_string));
                let policy = json!({ "fit": engine_fit(fit.as_deref()), "missing": or("missing", json!("skip")) });
                let expr = need("expr")?;
                let host = ImageHost {
                    element_id: target.into(),
                    fit,
                };
                targets.image.insert(id.into(), host.clone());
                self.facts.image.insert(id.into(), host);
                json!({
                    "id": id, "kind": kind, "query": query,
                    "target": target, "expr": expr, "policy": policy,
                })
            }
            "visibility" => {
                let target = item(need("target")?);
                let expr = need("expr")?;
                let host = VisibilityHost {
                    element_id: target.into(),
                    kind: option("kind").and_then(|k| k.as_str().map(str::to_string)),
                };
                targets.visibility.insert(id.into(), host.clone());
                self.facts.visibility.insert(id.into(), host);
                json!({
                    "id": id, "kind": kind, "query": query,
                    "target": target, "expr": expr,
                    "options": { "invert": or("invert", json!(false)), "missing": or("missing", json!("hide")) },
                })
            }
            "barcode" => {
                let target = item(need("target")?);
                let expr = need("expr")?;
                let host = BarcodeHost {
                    element_id: target.into(),
                };
                targets.barcode.insert(id.into(), host.clone());
                self.facts.barcode.insert(id.into(), host);
                json!({
                    "id": id, "kind": kind, "query": query,
                    "target": target, "expr": expr,
                    "symbology": text("symbology").unwrap_or("code128"),
                    "options": { "quietZone": or("quietZone", json!(0)), "missing": or("missing", json!("skip")) },
                })
            }
            "table" => {
                let columns = args.get("columns").and_then(Value::as_array);
                let columns: Vec<Value> = columns
                    .into_iter()
                    .flatten()
                    .map(|c| {
                        let text = |key: &str| c.get(key).and_then(Value::as_str);
                        json!({
                            "header": text("header").unwrap_or_default(),
                            "expr": text("expr").unwrap_or_default(),
                            "style": null,
                        })
                    })
                    .collect();
                json!({
                    "id": id, "kind": kind, "query": query,
                    "region": item(need("region")?),
                    "columns": columns,
                    "options": { "header_row": true, "group_by": [] },
                })
            }
            "rule" => {
                let (scope, when) = (need("scope")?, need("when")?);
                let target = option("target").unwrap_or_default();
                let host = RuleHost {
                    query: query.into(),
                    target,
                };
                targets.rule.insert(id.into(), host);
                self.facts.story_hosted.remove(id);
                json!({
                    "id": id, "kind": kind, "scope": scope, "when": when,
                    "apply": args.get("apply").cloned().unwrap_or_else(|| json!({})),
                })
            }
            other => {
                return Err(Refusal::invalid(format!(
                    "{other:?} is no kind of binding made this way"
                )))
            }
        };
        self.define(def)
    }
}

/// The engine's fitting for an IDML one (`FillProportionally`).
fn engine_fit(fit: Option<&str>) -> &'static str {
    match fit {
        Some("FillProportionally") => "fill",
        Some("FitContentToFrame" | "ContentAwareFit") => "crop",
        _ => "fit",
    }
}
