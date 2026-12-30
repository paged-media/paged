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

//! The objects of a document's data (extensions ADR 323): what a property of
//! one reads, and what writing, making or deleting one does.

use data_core::{Query, QueryId, RefreshPolicy, ResultShape, SourceKind};
use serde_json::{json, Map, Value};

use super::define::{Aim, Hosts};
use super::{Answer, Held, Refusal};

const QUERY_ADDRESS: &str = "plugin:media.paged.data/query/";
/// How often `interval` refreshes a source, in seconds.
const INTERVAL_SECS: u64 = 300;

/// What reading a property found.
#[derive(Debug, Clone, PartialEq)]
pub enum Read {
    Value(Value),
    /// The object has no such value: a table has no selector.
    Absent,
}

/// One write of an object.
#[derive(Debug, Clone, PartialEq)]
pub enum Op {
    Set {
        kind: String,
        id: String,
        path: String,
        value: Value,
    },
    /// Make one. Its id is the call's `handle`, or its definition's.
    Create {
        kind: String,
        handle: Option<String>,
        props: Map<String, Value>,
    },
    Delete {
        kind: String,
        id: String,
    },
}

fn found(v: impl Into<Value>) -> Answer<Read> {
    Ok(Read::Value(v.into()))
}

fn text(props: &Map<String, Value>, key: &str) -> Option<String> {
    props.get(key).and_then(Value::as_str).map(str::to_string)
}

fn no(kind: &str, id: &str) -> Refusal {
    let kind = if kind == "dataSet" { "data set" } else { kind };
    Refusal::unknown(format!("no {kind} {id}"))
}

fn read_only(path: &str) -> Refusal {
    Refusal::invalid(format!("{path} is read-only"))
}

/// The name of a query an address or a bare id names.
fn query_of(value: &Value) -> String {
    let named = value.as_str().unwrap_or_default();
    named.strip_prefix(QUERY_ADDRESS).unwrap_or(named).into()
}

fn shape_of(value: Option<&Value>) -> Answer<ResultShape> {
    let Some(shape) = value else {
        return Ok(ResultShape::RecordStream);
    };
    serde_json::from_value(json!({ "shape": shape }))
        .map_err(|_| Refusal::invalid(format!("{shape} is no shape of a query")))
}

impl Held {
    /// The ids of the objects of `kind`, in the recipe's order.
    pub fn list(&mut self, kind: &str) -> Vec<String> {
        let payload = self.data.payload();
        match kind {
            "source" => payload.sources.iter().map(|s| s.id.to_string()).collect(),
            "query" => payload.queries.iter().map(|q| q.id.to_string()).collect(),
            "binding" => payload.bindings.iter().map(|b| b.id.to_string()).collect(),
            "dataSet" => self.data.list_data_sets(),
            "variable" => {
                let set = self.data.variables();
                set.variables.iter().map(|v| v.name.clone()).collect()
            }
            _ => Vec::new(),
        }
    }

    /// The property `path` of the object `id`.
    pub fn get(&mut self, kind: &str, id: &str, path: &str) -> Answer<Read> {
        match kind {
            "source" => self.get_source(id, path),
            "query" => self.get_query(id, path),
            "binding" => self.get_binding(id, path),
            "dataSet" => self.get_data_set(id, path),
            "variable" => {
                let bound = self.definition(id).is_some();
                let set = self.data.variables();
                let v = set.variables.iter().find(|v| v.name == id);
                let v = v.ok_or_else(|| no(kind, id))?;
                match path {
                    "name" => found(v.name.as_str()),
                    "trait" => found(json!(v.var_trait)),
                    "bound" => found(bound),
                    _ => Ok(Read::Absent),
                }
            }
            _ => Err(no(kind, id)),
        }
    }

    fn get_source(&self, id: &str, path: &str) -> Answer<Read> {
        let payload = self.data.payload();
        let def = payload.sources.iter().find(|s| s.id.as_str() == id);
        let def = def.ok_or_else(|| no("source", id))?;
        let file = self.saved.data.iter().find(|f| f.source == id);
        let remote = self.saved.remote.iter().find(|r| r.name == id);
        let field = |name: &str| json!(def.kind).get(name).cloned();
        match path {
            "name" => found(id),
            "type" => {
                let stored = file.map(|f| match &f.delimiter {
                    Some(d) => d.clone(),
                    None => f.format.clone(),
                });
                let kind = match &def.kind {
                    SourceKind::Remote { .. } => "remote".into(),
                    _ if remote.is_some() => "remote".into(),
                    _ => stored
                        .or_else(|| field("format")?.as_str().map(str::to_string))
                        .unwrap_or_else(|| "csv".into()),
                };
                found(match kind.as_str() {
                    "excel" => "xlsx",
                    k @ ("csv" | "tsv" | "json" | "parquet" | "xlsx" | "remote") => k,
                    _ => "other",
                })
            }
            "fileName" => {
                let name = file.and_then(|f| f.file_name.clone());
                found(
                    name.map(Value::from)
                        .or_else(|| field("name"))
                        .unwrap_or_default(),
                )
            }
            "url" => {
                let url = remote.map(|r| Value::from(r.url.as_str()));
                found(url.or_else(|| field("url")).unwrap_or_default())
            }
            "refresh" => found(json!(self.policy(id))["policy"].clone()),
            "relink" => found(self.missing_sources().iter().any(|s| s == id) && remote.is_none()),
            _ => Ok(Read::Absent),
        }
    }

    fn get_query(&self, id: &str, path: &str) -> Answer<Read> {
        let payload = self.data.payload();
        let def = payload.queries.iter().find(|q| q.id.as_str() == id);
        let def = def.ok_or_else(|| no("query", id))?;
        match path {
            "sql" => found(def.sql.as_str()),
            "shape" => found(json!(def.shape)["shape"].clone()),
            "recordCount" => found(self.data.query_record_count(&def.id)),
            _ => Ok(Read::Absent),
        }
    }

    fn get_binding(&self, id: &str, path: &str) -> Answer<Read> {
        let def = self.definition(id).ok_or_else(|| no("binding", id))?;
        let kind = def["kind"].as_str().unwrap_or_default();
        let property = kind == "property";
        let field = |key: &str| def.get(key).filter(|v| v.is_string()).cloned();
        let value = match path {
            "kind" => Some(kind.into()),
            "query" => field("query")
                .map(|q| format!("{QUERY_ADDRESS}{}", q.as_str().unwrap_or_default()).into()),
            "expr" => field("expr").or_else(|| field("when")),
            "target" if property => def.pointer("/target/selector").cloned(),
            "path" if kind == "visibility" => Some("elementVisible".into()),
            "path" | "coerce" | "missing" if property => field(path),
            "status" => {
                let state = self.data.sync_state(&id.into());
                Some(state.map_or(json!("linked"), |s| json!(s.status)))
            }
            "definition" => Some(def.to_string().into()),
            _ => None,
        };
        Ok(value.map_or(Read::Absent, Read::Value))
    }

    fn get_data_set(&mut self, id: &str, path: &str) -> Answer<Read> {
        let set = self.data.variables();
        let set = set.data_sets.iter().find(|d| d.name == id);
        let set = set.ok_or_else(|| no("dataSet", id))?;
        match path {
            "name" => found(set.name.as_str()),
            "values" => {
                let shown = |v: Value| {
                    let keys = ["text", "href", "visible", "value", "raw"];
                    match keys.iter().find_map(|k| v.get(k)) {
                        Some(Value::String(s)) => s.clone(),
                        Some(v) => v.to_string(),
                        None => String::new(),
                    }
                };
                let values = set.values.iter();
                let values = values.map(|(k, v)| (k.clone(), json!(shown(json!(v)))));
                found(Value::Object(values.collect()))
            }
            _ => Ok(Read::Absent),
        }
    }

    /// Carry out `ops`, in their order; answers the ids of what was made. A
    /// refused one leaves what those before it did: the caller takes the
    /// document back.
    pub fn write(&mut self, ops: &[Op], hosts: &mut dyn Hosts) -> Answer<Vec<String>> {
        let mut made = Vec::new();
        for op in ops {
            match op {
                Op::Set {
                    kind,
                    id,
                    path,
                    value,
                } => self.set(kind, id, path, value, hosts)?,
                Op::Create {
                    kind,
                    handle,
                    props,
                } => made.push(self.create(kind, handle.as_deref(), props, hosts)?),
                Op::Delete { kind, id } => {
                    let deleted = match kind.as_str() {
                        "binding" => self.remove_binding(id),
                        "dataSet" => self.data.delete_data_set(id),
                        _ => {
                            return Err(Refusal::invalid(format!(
                                "a {kind} is not deleted this way"
                            )))
                        }
                    };
                    if !deleted {
                        return Err(no(kind, id));
                    }
                }
            }
        }
        Ok(made)
    }

    fn set(
        &mut self,
        kind: &str,
        id: &str,
        path: &str,
        value: &Value,
        hosts: &mut dyn Hosts,
    ) -> Answer<()> {
        match kind {
            "source" => {
                self.get_source(id, "name")?;
                if path != "refresh" {
                    return Err(read_only(path));
                }
                self.set_policy(id, value.as_str().unwrap_or_default())
            }
            "query" => {
                let payload = self.data.payload();
                let def = payload.queries.iter().find(|q| q.id.as_str() == id);
                let def = def.ok_or_else(|| no(kind, id))?;
                match path {
                    "sql" => {
                        let sql = value.as_str().unwrap_or_default();
                        self.add_query(id, sql, def.shape.clone())
                    }
                    "shape" => self.add_query(id, &def.sql, shape_of(Some(value))?),
                    _ => return Err(read_only(path)),
                }
                Ok(())
            }
            "binding" => self.set_binding(id, path, value, hosts),
            _ => Err(Refusal::invalid(
                "a data set and a variable are not set this way: capture a data set, or apply \
                 one with media.paged.data.applyDataSet",
            )),
        }
    }

    fn create(
        &mut self,
        kind: &str,
        handle: Option<&str>,
        props: &Map<String, Value>,
        hosts: &mut dyn Hosts,
    ) -> Answer<String> {
        let id = handle.filter(|h| !h.is_empty()).map(str::to_string);
        match kind {
            "query" => {
                let (Some(id), Some(sql)) = (id, text(props, "sql")) else {
                    return Err(Refusal::invalid(
                        "create query: props { sql } and a handle (the query id)",
                    ));
                };
                self.add_query(&id, &sql, shape_of(props.get("shape"))?);
                Ok(id)
            }
            "binding" => {
                let def = match text(props, "definition") {
                    Some(json) => Some(definition(&json)?),
                    None => None,
                };
                let id = id.or_else(|| def.as_ref().and_then(|d| text(d, "id")));
                let id = id.ok_or_else(|| {
                    Refusal::invalid(
                        "create binding: a handle (the binding id) or a definition with an id",
                    )
                })?;
                match def {
                    Some(mut def) => {
                        def.insert("id".into(), json!(id));
                        self.redefine(&def, hosts)?;
                    }
                    None => {
                        let given = |key: &str| text(props, key).unwrap_or_default();
                        let query = query_of(props.get("query").unwrap_or(&Value::Null));
                        let aim = Aim {
                            selector: &given("target"),
                            path: &given("path"),
                            schema: None,
                        };
                        let expr = given("expr");
                        self.define_property(
                            &id,
                            &aim,
                            &super::PropertySpec {
                                query: &query,
                                expr: &expr,
                                coerce: props.get("coerce"),
                                missing: props.get("missing"),
                            },
                            hosts,
                        )?;
                    }
                }
                Ok(id)
            }
            "dataSet" => {
                let name = id.or_else(|| text(props, "name")).ok_or_else(|| {
                    Refusal::invalid("create dataSet: a handle (the data set name)")
                })?;
                self.data.capture_data_set(&name, 0);
                Ok(name)
            }
            _ => Err(Refusal::invalid(format!("a {kind} is not made this way"))),
        }
    }

    /// How often the source is read again.
    fn set_policy(&mut self, id: &str, policy: &str) -> Answer<()> {
        let policy = match policy {
            "manual" => RefreshPolicy::Manual,
            "onOpen" => RefreshPolicy::OnOpen,
            "never" => RefreshPolicy::Never,
            "interval" => RefreshPolicy::Interval {
                secs: INTERVAL_SECS,
            },
            other => return Err(Refusal::invalid(format!("{other:?} is no refresh policy"))),
        };
        let mut payload = self.data.payload();
        let def = payload.sources.iter_mut().find(|s| s.id.as_str() == id);
        let def = def.ok_or_else(|| no("source", id))?;
        let remote = matches!(def.kind, SourceKind::Remote { .. });
        if matches!(policy, RefreshPolicy::Interval { .. }) && !remote {
            return Err(Refusal::invalid(
                "an imported file cannot be watched for changes: import it again to refresh it",
            ));
        }
        if policy == RefreshPolicy::Manual {
            self.saved.refresh.remove(id);
        } else {
            self.saved.refresh.insert(id.into(), policy);
        }
        def.refresh = policy;
        let def = def.clone();
        self.data.define_source(def);
        Ok(())
    }

    /// Define or replace a query. One that is replaced keeps the key its
    /// records are named by.
    pub fn add_query(&mut self, id: &str, sql: &str, shape: ResultShape) {
        let id = QueryId::from(id);
        let key = self.data.query_key(&id);
        self.data.define_query(Query {
            id,
            sql: data_store::guard::trim_sql(sql).to_string(),
            params: Vec::new(),
            shape,
            key,
        });
    }

    fn set_binding(
        &mut self,
        id: &str,
        path: &str,
        value: &Value,
        hosts: &mut dyn Hosts,
    ) -> Answer<()> {
        let def = self.definition(id).ok_or_else(|| no("binding", id))?;
        let Value::Object(mut next) = def else {
            unreachable!("a definition is a JSON object");
        };
        let property = next.get("kind") == Some(&json!("property"));
        let only = |what: &str| Refusal::invalid(format!("only a property binding has {what}"));
        match path {
            "status" => {
                match value.as_str() {
                    Some("pinned") => self.data.pin(&id.into()),
                    Some("linked") => self.data.relink(&id.into()),
                    _ => {
                        return Err(Refusal::invalid(format!(
                            "status can be set to pinned or linked, not {value}"
                        )))
                    }
                }
                return Ok(());
            }
            "definition" => {
                next = definition(value.as_str().unwrap_or_default())?;
                next.insert("id".into(), json!(id));
            }
            "query" => {
                next.insert("query".into(), json!(query_of(value)));
            }
            "expr" => {
                let rule = next.get("kind") == Some(&json!("rule"));
                let key = if rule { "when" } else { "expr" };
                next.insert(key.into(), value.clone());
            }
            "target" if property => {
                next.insert("target".into(), json!({ "selector": value }));
            }
            "target" => return Err(only("a selector target")),
            "path" | "coerce" | "missing" if property => {
                next.insert(path.into(), value.clone());
                if path == "path" {
                    // The new path's is read again.
                    next.remove("schema");
                }
            }
            "path" | "coerce" | "missing" => return Err(only(path)),
            _ => return Err(read_only(path)),
        }
        self.redefine(&next, hosts)
    }
}

/// A binding's definition, as its text.
fn definition(json: &str) -> Answer<Map<String, Value>> {
    match serde_json::from_str(json) {
        Ok(Value::Object(def)) => Ok(def),
        _ => Err(Refusal::invalid("the definition is not JSON")),
    }
}
