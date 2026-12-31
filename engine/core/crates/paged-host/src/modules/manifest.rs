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

//! What a module's manifest declares of its objects and commands.

use std::collections::BTreeMap;

use serde::Deserialize;
use serde_json::Value;

use super::values::{Limits, ValueType};

/// A command a script runs by its id.
pub(crate) struct Command {
    pub id: String,
    pub args: ValueType,
    /// The row of `paged.commands()`.
    pub info: Value,
}

/// One property of a kind.
pub(crate) struct Row {
    pub value: ValueType,
    pub limits: Limits,
    /// `readOnly`, `derived` or `readWrite`.
    pub access: String,
}

/// A kind of object.
pub(crate) struct Kind {
    pub kind: String,
    rows: BTreeMap<String, Row>,
    /// The rows of `paged.schema()`, as the kind lists them.
    pub schema: Vec<Value>,
}

impl Kind {
    /// The row of a path: its own, else the one its indexed form names
    /// (`points[3].x` → `points[].x`).
    pub fn row(&self, path: &str) -> Option<&Row> {
        let indexed = || {
            let mut out = String::new();
            let mut inside = false;
            for c in path.chars() {
                match c {
                    '[' => {
                        inside = true;
                        out.push('[');
                    }
                    ']' => {
                        inside = false;
                        out.push(']');
                    }
                    c if !inside => out.push(c),
                    _ => {}
                }
            }
            out
        };
        self.rows.get(path).or_else(|| {
            path.contains('[')
                .then(|| self.rows.get(&indexed()))
                .flatten()
        })
    }
}

/// The objects and commands of one module.
pub(crate) struct Manifest {
    pub id: String,
    pub commands: Vec<Command>,
    pub kinds: Vec<Kind>,
    /// The kinds of template field, each by its id with its title.
    pub fields: Vec<(String, String)>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ManifestJson {
    id: String,
    contributes: Contributes,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Contributes {
    object_model: ObjectModel,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ObjectModel {
    #[serde(default)]
    kinds: Vec<KindJson>,
    #[serde(default)]
    commands: Vec<Value>,
    #[serde(default)]
    template_fields: Vec<FieldJson>,
}

#[derive(Deserialize)]
struct FieldJson {
    kind: String,
    title: String,
}

#[derive(Deserialize)]
struct KindJson {
    kind: String,
    /// Its rows, or the file with them.
    schema: Value,
}

#[derive(Deserialize)]
struct CommandJson {
    id: String,
    args: ValueType,
}

#[derive(Deserialize)]
struct RowJson {
    path: String,
    #[serde(rename = "type")]
    value: ValueType,
    #[serde(flatten)]
    limits: Limits,
    #[serde(default = "read_write")]
    access: String,
}

fn read_write() -> String {
    "readWrite".to_string()
}

/// `value` as the manifest writes it out, or as the file it names does.
fn written_out<'a>(value: Value, text: impl Fn(&str) -> &'a str) -> Value {
    match value {
        Value::String(file) => {
            serde_json::from_str(text(&file)).expect("a manifest's file is JSON")
        }
        value => value,
    }
}

impl Manifest {
    /// Read the bundle's `manifest.json` and the `files` it names, each with
    /// its text. They are built into this program: one that does not read is
    /// a bug of the build, which the tests find.
    pub fn read(manifest: &str, files: &[(&str, &str)]) -> Manifest {
        let json: ManifestJson =
            serde_json::from_str(manifest).expect("a module's manifest is a manifest");
        let id = json.id;
        let model = json.contributes.object_model;
        let text = |file: &str| {
            let found = files.iter().find(|(name, _)| *name == file);
            found
                .unwrap_or_else(|| panic!("{id}: {file} is not built in"))
                .1
        };
        let kinds = model
            .kinds
            .into_iter()
            .map(|k| Kind::read(&id, k.kind, written_out(k.schema, text)));
        let kinds = kinds.collect();
        let commands = model.commands.into_iter().map(|mut row| {
            for part in ["args", "result"] {
                if let Some(value) = row.get_mut(part) {
                    *value = written_out(value.take(), text);
                }
            }
            let c: CommandJson =
                serde_json::from_value(row.clone()).expect("a manifest's command has arguments");
            if let Some(row) = row.as_object_mut() {
                row.insert("owner".into(), Value::String(id.clone()));
            }
            Command {
                id: c.id,
                args: c.args,
                info: row,
            }
        });
        let commands = commands.collect();
        let fields = model.template_fields.into_iter();
        let fields = fields.map(|f| (f.kind, f.title)).collect();
        Manifest {
            id,
            commands,
            kinds,
            fields,
        }
    }

    pub fn kind(&self, kind: &str) -> Option<&Kind> {
        self.kinds.iter().find(|k| k.kind == kind)
    }

    /// A command by its id, with its short name.
    pub fn command(&self, id: &str) -> Option<(&Command, &str)> {
        let c = self.commands.iter().find(|c| c.id == id)?;
        Some((c, self.short(&c.id)))
    }

    /// A command's name without the module's prefix.
    pub fn short<'a>(&self, id: &'a str) -> &'a str {
        let name = id
            .strip_prefix(self.id.as_str())
            .and_then(|r| r.strip_prefix('.'));
        name.map_or(id, |n| n.strip_prefix("command.").unwrap_or(n))
    }
}

impl Kind {
    fn read(module: &str, kind: String, schema: Value) -> Kind {
        let mut schema: Vec<Value> =
            serde_json::from_value(schema).expect("a kind's schema is a list of rows");
        let rows = schema.iter().map(|row| {
            let row: RowJson =
                serde_json::from_value(row.clone()).expect("a schema's row has a path and a type");
            (
                row.path,
                Row {
                    value: row.value,
                    limits: row.limits,
                    access: row.access,
                },
            )
        });
        let rows = rows.collect();
        for row in &mut schema {
            if let Some(row) = row.as_object_mut() {
                let qualified = format!("plugin:{module}/{kind}");
                row.insert("addressKind".into(), Value::String(qualified));
            }
        }
        Kind { kind, rows, schema }
    }
}
