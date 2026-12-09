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

//! The description's checks: against itself, against the runtime's
//! resolvers and host operations, and against paged's catalog (every
//! `object:` and `path:` binding names a row that exists, every IDML
//! spelling of an enumeration is a value its catalog row takes).

use std::collections::{BTreeMap, BTreeSet, VecDeque};

use paged_introspect::catalog::api_catalog;
use paged_introspect::object_schema::{object_kind_of, ObjectSchemaRow};
use paged_introspect::schema::{PropertySchema, ValueType};
use paged_introspect::virtual_paths::{schema_for, SchemaRow};

use super::Description;
use crate::description::{Access, Bind, ClassDef, MemberDef, MemberKind};

const PRIMITIVES: &[&str] = &[
    "string",
    "number",
    "bool",
    "bounds",
    "array",
    "any",
    "undefined",
    "file",
    "object",
    "null",
];

/// `labels[Label]` → `labels[key]`, `rows[3].height` → `rows[i].height`:
/// the catalog's spelling of a concrete path.
fn property_pattern(path: &str) -> String {
    let Some(open) = path.find('[') else {
        return path.to_string();
    };
    let Some(close) = path[open..].find(']').map(|i| i + open) else {
        return path.to_string();
    };
    let segment = &path[open + 1..close];
    let placeholder = if !segment.is_empty() && segment.chars().all(|c| c.is_ascii_digit()) {
        "i"
    } else {
        "key"
    };
    format!("{}[{placeholder}]{}", &path[..open], &path[close + 1..])
}

/// `labels[Label]` → `labels[]`: the object schema's spelling.
fn object_pattern(path: &str) -> String {
    match (path.find('['), path.find(']')) {
        (Some(open), Some(close)) if close > open => {
            format!("{}[]{}", &path[..open], &path[close + 1..])
        }
        _ => path.to_string(),
    }
}

struct Catalog {
    properties: Vec<SchemaRow>,
    objects: BTreeMap<String, Vec<ObjectSchemaRow>>,
}

impl Catalog {
    fn load() -> Catalog {
        let catalog = api_catalog();
        Catalog {
            properties: catalog.property_schemas,
            objects: catalog.object_schemas,
        }
    }

    fn address_kinds(&self) -> BTreeSet<&str> {
        self.properties
            .iter()
            .map(|r| r.address_kind)
            .chain(self.objects.keys().map(String::as_str))
            .collect()
    }

    fn property(&self, kind: &str, path: &str) -> Option<&SchemaRow> {
        let pattern = property_pattern(path);
        self.properties
            .iter()
            .find(|r| r.address_kind == kind && r.path == pattern)
    }

    fn object(&self, kind: &str, member: &str) -> Option<&ObjectSchemaRow> {
        let pattern = object_pattern(member);
        self.objects.get(kind)?.iter().find(|r| r.path == pattern)
    }
}

/// Every problem of the description; empty when it is sound.
pub fn validate(d: &Description) -> Vec<String> {
    let catalog = Catalog::load();
    let mut problems = Vec::new();
    names(d, &mut problems);
    for class in &d.classes {
        class_shape(d, class, &catalog, &mut problems);
        for m in class.members {
            member(d, class, m, &catalog, &mut problems);
        }
    }
    enums(d, &mut problems);
    errors(d, &mut problems);
    reachability(d, &mut problems);
    problems
}

fn names(d: &Description, problems: &mut Vec<String>) {
    let mut seen = BTreeSet::new();
    let names = d
        .classes
        .iter()
        .map(|c| c.name)
        .chain(d.collections.iter().map(|c| c.name))
        .chain(d.enums.iter().map(|e| e.name));
    for name in names {
        if !seen.insert(name) {
            problems.push(format!(
                "{name} names more than one class, collection or enumeration"
            ));
        }
    }
}

fn class_shape(d: &Description, class: &ClassDef, catalog: &Catalog, problems: &mut Vec<String>) {
    let name = class.name;
    if let Some(base) = class.extends {
        if d.class(base).is_none() {
            problems.push(format!("{name} extends {base}, which is not a class"));
        }
        // A cycle never ends the walk up.
        let mut at = Some(base);
        let mut steps = 0;
        while let Some(b) = at {
            if b == name || steps > d.classes.len() {
                problems.push(format!("{name} extends itself"));
                break;
            }
            at = d.class(b).and_then(|c| c.extends);
            steps += 1;
        }
    }
    match class.address {
        Some(kind) => {
            if !catalog.address_kinds().contains(kind) {
                problems.push(format!(
                    "{name}: address {kind:?} is not an address kind of the catalog"
                ));
            }
            // A property object of an item (`@transparency-settings`) is
            // named with InDesign's `@`.
            let element = class.specifier.strip_prefix('@').unwrap_or(class.specifier);
            if !element_name(element) {
                problems.push(format!(
                    "{name}: an addressed class names the element of its specifiers \
                     (kebab-case, `text-frame`), not {:?}",
                    class.specifier
                ));
            }
        }
        // An object of the adapter's own: the application's, its
        // preferences, or the items of an application collection (a
        // preset), which name their element.
        None if class.collection.is_some() => {
            if !element_name(class.specifier) {
                problems.push(format!(
                    "{name}: a collection's class names the element of its specifiers"
                ));
            }
        }
        None => {
            if !class.specifier.starts_with('/') {
                problems.push(format!(
                    "{name}: the adapter's own object has its specifier (`/`, `/script-arg`)"
                ));
            }
        }
    }
    let mut seen = BTreeSet::new();
    for m in class.members {
        if !seen.insert(m.name) {
            problems.push(format!("{name}.{} is described twice", m.name));
        }
    }
}

/// The element a specifier names: `text-frame`, `page` (kebab-case), or
/// one InDesign spells with a capital prefix (`XML-element`, engine ADR
/// 1358).
fn element_name(s: &str) -> bool {
    let rest = s.strip_prefix("XML-").unwrap_or(s);
    !rest.is_empty()
        && !rest.starts_with('-')
        && rest
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// The names a member's type refers to, `|`-separated.
fn type_ok(d: &Description, ty: &str) -> Result<(), String> {
    for alt in ty.split('|') {
        if PRIMITIVES.contains(&alt) {
            continue;
        }
        if let Some(e) = alt.strip_prefix("enum:") {
            if d.enumeration(e).is_none() {
                return Err(format!("type {ty:?}: {e} is not an enumeration"));
            }
            continue;
        }
        if d.class(alt).is_none() && !d.collections.iter().any(|c| c.name == alt) {
            return Err(format!(
                "type {ty:?}: {alt} is not a primitive, a class, a collection or enum:<Name>"
            ));
        }
    }
    Ok(())
}

/// A default's value: JSON, or `Enum.NAME` naming a value.
fn default_ok(d: &Description, text: &str) -> Result<(), String> {
    if serde_json::from_str::<serde_json::Value>(text).is_ok() {
        return Ok(());
    }
    let (e, v) = text
        .split_once('.')
        .ok_or_else(|| format!("default {text:?} is JSON or Enum.NAME"))?;
    let known = d
        .enumeration(e)
        .is_some_and(|e| e.values.iter().any(|x| x.name == v));
    if known {
        Ok(())
    } else {
        Err(format!("default {text:?} names no enumeration value"))
    }
}

/// The enumeration a member's type is, when it is exactly one.
fn single_enum<'d>(d: &'d Description, ty: &str) -> Option<&'d crate::description::EnumDef> {
    d.enumeration(ty.strip_prefix("enum:")?)
}

/// IDML spellings of `e` that `schema` does not take.
fn foreign_spellings(e: &crate::description::EnumDef, schema: &PropertySchema) -> Vec<String> {
    if schema.value_type != ValueType::Enum || schema.open {
        return Vec::new();
    }
    e.values
        .iter()
        .filter_map(|v| v.idml)
        .filter(|s| !schema.members.contains(s))
        .map(str::to_string)
        .collect()
}

fn member(
    d: &Description,
    class: &ClassDef,
    m: &MemberDef,
    catalog: &Catalog,
    problems: &mut Vec<String>,
) {
    let at = format!("{}.{}", class.name, m.name);
    if let Err(e) = type_ok(d, m.ty) {
        problems.push(format!("{at}: {e}"));
    }
    if m.kind == MemberKind::Method && m.access == Access::Rw {
        problems.push(format!("{at}: a method is not writable"));
    }
    if let Some(text) = m.default {
        if m.kind == MemberKind::Method {
            problems.push(format!("{at}: a method has no default"));
        }
        if let Err(e) = default_ok(d, text) {
            problems.push(format!("{at}: {e}"));
        }
    }
    if m.needs.is_some() && !matches!(m.bind, Bind::Unsupported { .. }) {
        problems.push(format!("{at}: only an unsupported member needs something"));
    }
    let writable_row = |access: &str| access == "readWrite";
    match m.bind {
        Bind::Object { kind, member } => {
            // `text` (engine ADR 1349): a story range's rows, on a text or a
            // story (its whole text), checked as the catalog's story rows.
            let lookup = if kind == "text" { "story" } else { kind };
            match class.address.map(object_kind_of) {
                None => problems.push(format!(
                    "{at}: object:{kind}.{member} on a class with no address"
                )),
                Some(own) if own != lookup => problems.push(format!(
                    "{at}: object:{kind}.{member} on a class whose objects are {own}"
                )),
                Some(_) => {}
            }
            if crate::model::model_collection(kind, member).is_some() {
                if !m
                    .ty
                    .split('|')
                    .any(|t| t == "array" || d.collections.iter().any(|c| c.name == t))
                {
                    problems.push(format!(
                        "{at}: object:{kind}.{member} is a collection of paged's object model; \
                         the member answers a collection"
                    ));
                }
                if m.access == Access::Rw {
                    problems.push(format!(
                        "{at}: writable, but {kind}.{member} is a collection"
                    ));
                }
                return;
            }
            match catalog.object(lookup, member) {
                None => problems.push(format!("{at}: paged's object model has no {kind}.{member}")),
                Some(row) => {
                    if m.access == Access::Rw && !writable_row(row.access) {
                        problems.push(format!(
                            "{at}: writable, but {kind}.{member} is {}",
                            row.access
                        ));
                    }
                    if let (Some(e), Some(schema)) = (
                        single_enum(d, m.ty),
                        schema_for(row.address_kind, None, &row.path),
                    ) {
                        for s in foreign_spellings(e, &schema) {
                            problems.push(format!(
                                "{at}: {}'s IDML spelling {s:?} is not a value of {kind}.{member}",
                                e.name
                            ));
                        }
                    }
                }
            }
        }
        Bind::Path { path } | Bind::PathOnDoc { path } => {
            let kind = match m.bind {
                Bind::PathOnDoc { .. } => Some("doc"),
                _ => class.address,
            };
            let Some(kind) = kind else {
                problems.push(format!("{at}: path:{path} on a class with no address"));
                return;
            };
            match catalog.property(kind, path) {
                None => problems.push(format!("{at}: the catalog has no path {path:?} on {kind}")),
                Some(row) => {
                    if m.access == Access::Rw && !writable_row(row.access) {
                        problems.push(format!("{at}: writable, but {path} is {}", row.access));
                    }
                    if let (Some(e), Some(schema)) =
                        (single_enum(d, m.ty), schema_for(kind, None, path))
                    {
                        for s in foreign_spellings(e, &schema) {
                            problems.push(format!(
                                "{at}: {}'s IDML spelling {s:?} is not a value of {path}",
                                e.name
                            ));
                        }
                    }
                }
            }
        }
        Bind::Collection { selector } => {
            let sample = match class.address {
                Some("doc") => "doc".to_string(),
                Some(kind) => format!("{kind}:x"),
                None if selector.contains("{self}") => {
                    problems.push(format!("{at}: {{self}} on a class with no address"));
                    return;
                }
                None => String::new(),
            };
            let text = selector.replace("{self}", &sample);
            if let Err(e) = paged_wire::selector::Selector::parse(&text) {
                problems.push(format!("{at}: selector {selector:?}: {e:?}"));
            }
            if !m
                .ty
                .split('|')
                .any(|t| d.collections.iter().any(|c| c.name == t) || t == "array")
            {
                problems.push(format!("{at}: a collection binding answers a collection"));
            }
        }
        Bind::Session { op } => {
            if !crate::SESSION_OPS.iter().any(|(o, _)| *o == op) {
                problems.push(format!("{at}: session:{op} is not a host operation"));
            }
        }
        Bind::Native { resolver } => {
            if !crate::NATIVE_RESOLVERS.iter().any(|(r, _)| *r == resolver) {
                problems.push(format!("{at}: native:{resolver} is not a resolver"));
            }
        }
        Bind::Noop { .. } => {
            if m.access == Access::Rw && m.default.is_none() {
                problems.push(format!(
                    "{at}: a writable no-op names the default it reads back"
                ));
            }
        }
        Bind::Const { value } => {
            if serde_json::from_str::<serde_json::Value>(value).is_err() {
                problems.push(format!("{at}: const:{value} is not JSON"));
            }
            if m.access == Access::Rw {
                problems.push(format!("{at}: a constant is not writable"));
            }
        }
        Bind::Unsupported { code } => {
            let kebab = !code.is_empty()
                && code
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
            if !kebab {
                problems.push(format!("{at}: unsupported:{code} is a kebab-case code"));
            }
        }
    }
}

fn enums(d: &Description, problems: &mut Vec<String>) {
    for e in &d.enums {
        let mut names = BTreeSet::new();
        let mut values = BTreeSet::new();
        for v in e.values {
            if !names.insert(v.name) {
                problems.push(format!("{}.{} is described twice", e.name, v.name));
            }
            if !values.insert(v.value) {
                problems.push(format!(
                    "{}.{}: the value {} is taken",
                    e.name, v.name, v.value
                ));
            }
        }
        // Engine ADR 1370 — a value's script alias names no other value.
        for v in e.values {
            if v.alias != v.name && !names.insert(v.alias) {
                problems.push(format!(
                    "{}.{}: the alias {} names another value",
                    e.name, v.name, v.alias
                ));
            }
        }
        let Some(row) = e.catalog else {
            continue;
        };
        let Some((kind, path)) = row.split_once('.') else {
            problems.push(format!("{}: catalog {row:?} is <kind>.<path>", e.name));
            continue;
        };
        match schema_for(kind, None, path) {
            Some(schema) if schema.value_type == ValueType::Enum => {
                for s in foreign_spellings(e, &schema) {
                    problems.push(format!(
                        "{}: the IDML spelling {s:?} is not a value of {row}",
                        e.name
                    ));
                }
            }
            Some(_) => problems.push(format!("{}: {row} is not an enum row", e.name)),
            None => problems.push(format!("{}: the catalog has no row {row}", e.name)),
        }
    }
}

fn errors(d: &Description, problems: &mut Vec<String>) {
    let mut seen = BTreeSet::new();
    for e in &d.errors {
        if !seen.insert(e.code) {
            problems.push(format!("error {} is described twice", e.code));
        }
        if e.message.is_empty() {
            problems.push(format!("error {} has no message", e.code));
        }
    }
    for code in crate::error::CODES {
        if !seen.contains(code) {
            problems.push(format!(
                "error {code}, which the runtime throws, is not described"
            ));
        }
    }
}

/// Every class is reached from `Application` through member types (a
/// collection reaches its items) and base classes.
fn reachability(d: &Description, problems: &mut Vec<String>) {
    let Some(_) = d.class("Application") else {
        problems.push("there is no Application class".to_string());
        return;
    };
    let mut reached: BTreeSet<&str> = BTreeSet::new();
    let mut queue = VecDeque::from(["Application"]);
    while let Some(name) = queue.pop_front() {
        if !reached.insert(name) {
            continue;
        }
        let Some(class) = d.class(name) else {
            continue;
        };
        if let Some(base) = class.extends {
            queue.push_back(base);
        }
        for m in class.members {
            for alt in m.ty.split('|') {
                if d.class(alt).is_some() {
                    queue.push_back(alt);
                } else if let Some(c) = d.collections.iter().find(|c| c.name == alt) {
                    queue.push_back(c.item);
                }
            }
        }
    }
    for class in &d.classes {
        if !reached.contains(class.name) {
            problems.push(format!("{} is not reached from Application", class.name));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn concrete_paths_take_the_catalogs_spelling() {
        assert_eq!(property_pattern("labels[Label]"), "labels[key]");
        assert_eq!(property_pattern("rows[3].height"), "rows[i].height");
        assert_eq!(property_pattern("frameBounds"), "frameBounds");
        assert_eq!(object_pattern("labels[Label]"), "labels[]");
        assert_eq!(object_pattern("rows[3].height"), "rows[].height");
    }
}
