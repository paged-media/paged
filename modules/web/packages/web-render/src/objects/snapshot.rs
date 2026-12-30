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
//! The rules for a host that is not Rust: the editor's bundle reads what a
//! question needs of its document, hands it over as JSON, and carries out
//! what comes back.

use super::{command, get, list, plan, Document, Item, Made, Op, Refusal, Step};
use crate::json::{object, string, Json};
use crate::source::{normalize_vars, Source, Vars};

/// What a host read of its document for one question:
///
/// ```json
/// {
///   "frames": [{ "kind", "id", "source", "part", "page", "bound" }],
///   "items": [{ "kind", "id" }],
///   "pages": { "page:#1": "<id>", "": "<id>" },
///   "values": { "doc.title": "…" },
///   "own": { "edition": "…" }
/// }
/// ```
///
/// What the question does not need is left out. A `source` that is null is
/// one whose part is missing.
#[derive(Debug, Clone)]
pub struct Snapshot(pub Json);

impl Snapshot {
    fn rows(&self, key: &str) -> &[Json] {
        match self.0.get(key) {
            Some(Json::Arr(rows)) => rows,
            _ => &[],
        }
    }

    fn frame(&self, id: &str) -> Option<&Json> {
        let named = |f: &&Json| f.get("id").and_then(Json::as_str) == Some(id);
        self.rows("frames").iter().find(named)
    }

    fn vars(&self, key: &str) -> Vars {
        normalize_vars(self.0.get(key)).unwrap_or_default()
    }
}

fn item(row: &Json) -> Option<Item> {
    let text = |key: &str| Some(row.get(key)?.as_str()?.to_string());
    Some(Item {
        kind: text("kind")?,
        id: text("id")?,
    })
}

impl Document for Snapshot {
    fn frames(&self) -> Vec<Item> {
        self.rows("frames").iter().filter_map(item).collect()
    }

    fn source(&self, id: &str) -> Option<Source> {
        Source::from_data(self.frame(id)?.get("source")?)
    }

    fn in_part(&self, id: &str) -> bool {
        self.frame(id).and_then(|f| f.get("part")) == Some(&Json::Bool(true))
    }

    fn page(&self, id: &str) -> Option<u32> {
        Some(self.frame(id)?.get("page")?.as_f64()? as u32)
    }

    fn bound(&self, id: &str, _: &Source) -> Vars {
        let bound = self.frame(id).and_then(|f| f.get("bound"));
        normalize_vars(bound).unwrap_or_default()
    }

    fn values(&self) -> Vars {
        self.vars("values")
    }

    fn own_values(&self) -> Vars {
        self.vars("own")
    }

    fn item(&self, id: &str) -> Option<Item> {
        let mut rows = self.rows("items").iter().chain(self.rows("frames"));
        rows.find_map(|row| item(row).filter(|i| i.id == id))
    }

    fn page_id(&self, reference: Option<&str>) -> Option<String> {
        let pages = self.0.get("pages")?;
        Some(pages.get(reference.unwrap_or(""))?.as_str()?.to_string())
    }
}

fn refusal(r: Refusal) -> Json {
    object([
        ("kind", string("refused")),
        ("code", string(r.code)),
        ("reason", string(r.reason)),
    ])
}

fn held(item: &Item, source: &Source) -> Json {
    object([("item", item.to_json()), ("source", source.to_json())])
}

/// The answer to one question of the bundle, `None` for a question of
/// another name.
///
/// - `objectGet` `[doc, kind, id, path]`: an `ObjectValue`
/// - `objectList` `[doc, kind, within]`: ids
/// - `objectPlan` `[doc, ops]`: `{ frames, values, sources }`, or
///   `{ rejected }`
/// - `objectCommand` `[doc, name, args]`: `{ step, answer }`, or a refusal
pub fn answer(call: &str, args: &[Json]) -> Option<Json> {
    let arg = |i: usize| args.get(i).unwrap_or(&Json::Null);
    let text = |i: usize| arg(i).as_str().unwrap_or("");
    let doc = Snapshot(arg(0).clone());
    Some(match call {
        "objectGet" => match get(&doc, text(1), text(2), text(3)) {
            Ok(Some(value)) => object([("kind", string("value")), ("value", value)]),
            Ok(None) => object([("kind", string("absent"))]),
            Err(why) => refusal(why),
        },
        "objectList" => super::texts(list(&doc, text(1), arg(2).as_str())),
        "objectPlan" => {
            let Json::Arr(ops) = arg(1) else {
                return Some(object([("rejected", string("no writes"))]));
            };
            let ops: Result<Vec<Op>, String> = ops.iter().map(Op::from_json).collect();
            match ops.and_then(|ops| plan(&doc, &ops)) {
                Ok(plan) => {
                    let made = |made: &Made| match made {
                        Made::Gone(item) => object([("gone", item.to_json())]),
                        Made::Frame {
                            page,
                            bounds,
                            source,
                        } => object([
                            ("page", string(page)),
                            ("bounds", Json::Arr(bounds.map(Json::Num).into())),
                            ("source", source.to_json()),
                        ]),
                    };
                    let values = plan.values.map_or(Json::Null, |values| {
                        Json::Obj(values.into_iter().map(|(k, v)| (k, string(v))).collect())
                    });
                    object([
                        ("frames", Json::Arr(plan.frames.iter().map(made).collect())),
                        ("values", values),
                        (
                            "sources",
                            Json::Arr(plan.sources.iter().map(|(i, s)| held(i, s)).collect()),
                        ),
                    ])
                }
                Err(why) => object([("rejected", string(why))]),
            }
        }
        "objectCommand" => match command(&doc, text(1), arg(2)) {
            Ok(run) => {
                let on = |name: &str, item: &Item| {
                    object([("do", string(name)), ("item", item.to_json())])
                };
                let step = match &run.step {
                    Step::Insert {
                        page,
                        bounds,
                        source,
                    } => object([
                        ("do", string("insert")),
                        ("page", string(page)),
                        ("bounds", Json::Arr(bounds.clone())),
                        ("source", source.to_json()),
                    ]),
                    Step::Hold { item, source } => object([
                        ("do", string("hold")),
                        ("item", item.to_json()),
                        ("source", source.to_json()),
                    ]),
                    Step::Render(item) => on("render", item),
                    Step::RenderFlow(item) => on("renderFlow", item),
                    Step::Bake { item, chain } => object([
                        ("do", string("bake")),
                        ("item", item.to_json()),
                        (
                            "chain",
                            Json::Arr(chain.iter().map(Item::to_json).collect()),
                        ),
                    ]),
                    Step::Nothing => object([("do", string("nothing"))]),
                };
                object([("step", step), ("answer", run.answer)])
            }
            Err(why) => refusal(why),
        },
        _ => return None,
    })
}
