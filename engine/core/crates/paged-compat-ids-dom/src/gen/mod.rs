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

//! `dom-gen` (feature `gen`, engine ADR 1320): reads the object model's
//! description (`dom/classes/*.toml`, `dom/enums/*.toml`, `dom/errors.toml`),
//! checks it against itself and against paged's catalog, and renders the
//! runtime's static tables and `docs/reference/ids-dom.json` with the
//! coverage computed from the bindings.
//!
//! The description is loaded into the runtime's own types
//! ([`crate::description`]); its strings are leaked to `'static`, which a
//! one-shot tool and a test can afford.

mod render;
mod validate;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::Deserialize;

use crate::description::{
    fourcc_value, Access, Bind, ClassDef, CollectionDef, EnumDef, EnumValue, ErrorDef, MemberDef,
    MemberKind, Source, Units,
};

pub use render::{
    census_coverage, census_coverage_now, census_queue, coverage, desktop_only, render_classes,
    render_enums, render_errors, render_json, served_names, CensusCoverage, Coverage, DesktopOnly,
    QueueStep, ScriptCounts, SERVER_RULE,
};
pub use validate::validate;

/// A loaded description.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Description {
    pub classes: Vec<ClassDef>,
    pub collections: Vec<CollectionDef>,
    pub enums: Vec<EnumDef>,
    pub errors: Vec<ErrorDef>,
}

impl Description {
    pub fn class(&self, name: &str) -> Option<&ClassDef> {
        self.classes.iter().find(|c| c.name == name)
    }

    pub fn enumeration(&self, name: &str) -> Option<&EnumDef> {
        self.enums.iter().find(|e| e.name == name)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ClassFile {
    name: String,
    extends: Option<String>,
    collection: Option<String>,
    address: Option<String>,
    specifier: Option<String>,
    #[serde(default)]
    member: Vec<MemberFile>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MemberFile {
    name: String,
    kind: Option<String>,
    #[serde(rename = "type")]
    ty: String,
    units: Option<String>,
    access: Option<String>,
    bind: Option<String>,
    needs: Option<String>,
    default: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EnumFile {
    name: String,
    catalog: Option<String>,
    #[serde(default)]
    value: Vec<ValueFile>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ValueFile {
    name: String,
    alias: Option<String>,
    value: i64,
    fourcc: Option<String>,
    idml: Option<String>,
    source: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ErrorsFile {
    #[serde(default)]
    error: Vec<ErrorFile>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ErrorFile {
    code: String,
    number: i32,
    message: String,
    source: String,
}

fn leak(s: String) -> &'static str {
    Box::leak(s.into_boxed_str())
}

fn leak_opt(s: Option<String>) -> Option<&'static str> {
    s.map(leak)
}

/// The crate's directory (where `dom/` and `src/generated/` live).
pub fn crate_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

/// The `.toml` files of a directory, by name.
fn toml_files(dir: &Path) -> Result<Vec<PathBuf>, String> {
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir)
        .map_err(|e| format!("{}: {e}", dir.display()))?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|e| e == "toml"))
        .collect();
    files.sort();
    Ok(files)
}

fn parse<T: for<'de> Deserialize<'de>>(path: &Path) -> Result<T, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    toml::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))
}

/// Load the description under `dom` (the crate's `dom/`). A file that does
/// not parse, or a member whose spelled values do not parse, is a problem;
/// the rest is [`validate`]'s.
pub fn load(dom: &Path) -> Result<Description, Vec<String>> {
    let mut problems = Vec::new();
    let mut classes = Vec::new();
    let mut collections = Vec::new();
    for path in toml_files(&dom.join("classes")).map_err(|e| vec![e])? {
        let file: ClassFile = match parse(&path) {
            Ok(f) => f,
            Err(e) => {
                problems.push(e);
                continue;
            }
        };
        let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
        if stem != file.name {
            problems.push(format!(
                "{}: the file of class {} is named {}.toml",
                path.display(),
                file.name,
                file.name
            ));
        }
        let class_name = leak(file.name);
        let mut members = Vec::new();
        for m in file.member {
            match member(class_name, m) {
                Ok(m) => members.push(m),
                Err(e) => problems.push(format!("{}: {e}", path.display())),
            }
        }
        if let Some(collection) = &file.collection {
            collections.push(CollectionDef {
                name: leak(collection.clone()),
                item: class_name,
            });
        }
        classes.push(ClassDef {
            name: class_name,
            extends: leak_opt(file.extends),
            collection: leak_opt(file.collection),
            address: leak_opt(file.address),
            specifier: leak(file.specifier.unwrap_or_default()),
            members: Box::leak(members.into_boxed_slice()),
        });
    }
    let mut enums = Vec::new();
    for path in toml_files(&dom.join("enums")).map_err(|e| vec![e])? {
        let file: EnumFile = match parse(&path) {
            Ok(f) => f,
            Err(e) => {
                problems.push(e);
                continue;
            }
        };
        let mut values = Vec::new();
        for v in file.value {
            let Some(source) = Source::parse(&v.source) else {
                problems.push(format!(
                    "{}: {}.{}: unknown source {:?}",
                    path.display(),
                    file.name,
                    v.name,
                    v.source
                ));
                continue;
            };
            if let Some(code) = &v.fourcc {
                if fourcc_value(code) != Some(v.value) {
                    problems.push(format!(
                        "{}: {}.{}: {} is not the four characters {code:?} ({:?})",
                        path.display(),
                        file.name,
                        v.name,
                        v.value,
                        fourcc_value(code)
                    ));
                }
            }
            let alias = v
                .alias
                .unwrap_or_else(|| crate::description::script_alias(&v.name));
            values.push(EnumValue {
                name: leak(v.name),
                alias: leak(alias),
                value: v.value,
                fourcc: leak_opt(v.fourcc),
                idml: leak_opt(v.idml),
                source,
            });
        }
        enums.push(EnumDef {
            name: leak(file.name),
            catalog: leak_opt(file.catalog),
            values: Box::leak(values.into_boxed_slice()),
        });
    }
    let mut errors = Vec::new();
    match parse::<ErrorsFile>(&dom.join("errors.toml")) {
        Ok(file) => {
            for e in file.error {
                let Some(source) = Source::parse(&e.source) else {
                    problems.push(format!(
                        "errors.toml: {}: unknown source {:?}",
                        e.code, e.source
                    ));
                    continue;
                };
                errors.push(ErrorDef {
                    code: leak(e.code),
                    number: e.number,
                    message: leak(e.message),
                    source,
                });
            }
        }
        Err(e) => problems.push(e),
    }
    if problems.is_empty() {
        Ok(Description {
            classes,
            collections,
            enums,
            errors,
        })
    } else {
        Err(problems)
    }
}

fn member(class: &str, m: MemberFile) -> Result<MemberDef, String> {
    let at = format!("{class}.{}", m.name);
    let kind = match m.kind.as_deref().unwrap_or("property") {
        "property" => MemberKind::Property,
        "method" => MemberKind::Method,
        other => return Err(format!("{at}: kind {other:?} is property or method")),
    };
    let units = match m.units.as_deref().unwrap_or("none") {
        "h" => Units::H,
        "v" => Units::V,
        "bounds" => Units::Bounds,
        "point" => Units::Point,
        "typo" => Units::Typo,
        "stroke" => Units::Stroke,
        "angle" => Units::Angle,
        "none" => Units::None,
        other => {
            return Err(format!(
                "{at}: units {other:?} is h, v, bounds, point, typo, stroke, angle or none"
            ))
        }
    };
    let access = match m.access.as_deref().unwrap_or("r") {
        "r" => Access::R,
        "rw" => Access::Rw,
        other => return Err(format!("{at}: access {other:?} is r or rw")),
    };
    let bind = m.bind.ok_or_else(|| format!("{at}: no binding"))?;
    let bind = Bind::parse(leak(bind)).map_err(|e| format!("{at}: {e}"))?;
    Ok(MemberDef {
        name: leak(m.name),
        kind,
        ty: leak(m.ty),
        units,
        access,
        bind,
        needs: leak_opt(m.needs),
        default: leak_opt(m.default),
    })
}

/// Every file `dom-gen` writes, relative to the crate's directory, with
/// its content.
pub fn outputs(d: &Description) -> BTreeMap<PathBuf, String> {
    let mut out = BTreeMap::new();
    out.insert(PathBuf::from("src/generated/classes.rs"), render_classes(d));
    out.insert(PathBuf::from("src/generated/enums.rs"), render_enums(d));
    out.insert(PathBuf::from("src/generated/errors.rs"), render_errors(d));
    out.insert(
        PathBuf::from("../../docs/reference/ids-dom.json"),
        render_json(d),
    );
    out
}
