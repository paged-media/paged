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

//! paged's object model (engine ADR 1322): the kinds of object a `paged.*`
//! script holds, their collections and their methods. The properties are
//! not listed here: every kind's are the scripting catalog's rows of its
//! object kind (`api_catalog().object_schemas`), read by the catalog's
//! paths, so the model grows with the catalog. A method calls a `paged.*`
//! function and nothing else.
//!
//! [`description`] is the language-neutral description of the model, the
//! committed `docs/reference/object-model.json` that plugin-sdk and the
//! InDesign adapter's `object:` bindings read; [`bootstrap`] is the script
//! the bridge evaluates, the same table under the object model's code
//! (`object_model.js`).

use std::sync::OnceLock;

use boa_engine::{js_string, Context, JsArgs, JsResult, JsValue};
use serde::Serialize;
use serde_json::{json, Value};

/// A kind of object.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Kind {
    /// The kind, in paged's vocabulary.
    pub name: &'static str,
    pub summary: &'static str,
    /// The catalog's object kind whose rows are its properties
    /// (`objectSchemas`, `paged.schema(kind)`).
    pub schema: &'static str,
    /// The address kinds of the rows it carries (a frame carries the
    /// `frame` rows and a group's `group` rows; a paragraph the story's
    /// `storyRange` rows).
    pub rows: &'static [&'static str],
    /// Rows of another address kind it carries too, by path (a story's
    /// `content`, a `storyRange` row a story address reads and writes).
    pub paths: &'static [&'static str],
    /// The address kinds its references are (`textFrame:<id>`, …).
    pub addresses: &'static [&'static str],
    pub collections: &'static [Collection],
    pub methods: &'static [Method],
}

/// A collection an object has.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub name: &'static str,
    /// The kind of its items.
    pub of: &'static str,
    pub source: Source,
    pub summary: &'static str,
}

/// Where a collection's items come from: always a `paged.*` read.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Source {
    /// The objects a selector matches (`paged.query`); `{self}` is the
    /// owner's address.
    Query { selector: &'static str },
    /// A typed collection (`paged.collection(name)`), each item's address
    /// its `prefix` and `selfId`.
    Catalog {
        collection: &'static str,
        prefix: &'static str,
    },
    /// A derived row of the owner listing its members' `Self` ids,
    /// addressed by `prefix`.
    Row {
        path: &'static str,
        prefix: &'static str,
    },
    /// A `paged.*` function of the owner's id answering addresses.
    Function { name: &'static str },
}

/// What a method's argument is, for the script's units and origin.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Arg {
    /// Passed as given.
    Value,
    /// `[top, left, bottom, right]` relative to the page, in the script's
    /// units and origin.
    PageBounds,
    /// A length in the script's units.
    Length,
    /// An object or an address: passed as the address.
    Object,
}

/// What a method answers.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Returns {
    /// The function's answer as it is.
    Value,
    /// An address, as the object of a kind.
    Object { kind: &'static str },
    /// A JSON list of addresses, as objects of a kind.
    Objects { kind: &'static str },
    /// A `Self` id, as the object an address prefix makes of it.
    Id {
        kind: &'static str,
        prefix: &'static str,
    },
    /// JSON text, parsed.
    Json,
}

/// What a method passes for the object itself.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum This {
    /// Its address (`textFrame:u1`).
    Address,
    /// Its `Self` id (`u1`, `Story/u1`).
    Id,
    /// Its address in a list (`[address]`).
    AddressList,
    /// A story range's story, start and end.
    Range,
    /// Nothing: a document method acts on the document the call selects.
    None,
}

/// A method: a `paged.*` function called with the object first.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Method {
    pub name: &'static str,
    pub calls: &'static str,
    #[serde(rename = "this")]
    pub this: This,
    pub args: &'static [Arg],
    pub returns: Returns,
    pub summary: &'static str,
}

const fn method(
    name: &'static str,
    calls: &'static str,
    this: This,
    args: &'static [Arg],
    returns: Returns,
    summary: &'static str,
) -> Method {
    Method {
        name,
        calls,
        this,
        args,
        returns,
        summary,
    }
}

const fn query(
    name: &'static str,
    of: &'static str,
    selector: &'static str,
    summary: &'static str,
) -> Collection {
    Collection {
        name,
        of,
        source: Source::Query { selector },
        summary,
    }
}

const fn catalog(
    name: &'static str,
    of: &'static str,
    collection: &'static str,
    prefix: &'static str,
    summary: &'static str,
) -> Collection {
    Collection {
        name,
        of,
        source: Source::Catalog { collection, prefix },
        summary,
    }
}

const PAGE_ITEMS: &[&str] = &[
    "textFrame",
    "rectangle",
    "oval",
    "polygon",
    "graphicLine",
    "group",
    "instance",
];

const fn kind(name: &'static str, summary: &'static str) -> Kind {
    Kind {
        name,
        summary,
        schema: name,
        rows: &[],
        paths: &[],
        addresses: &[],
        collections: &[],
        methods: &[],
    }
}

/// The kinds. A catalog object kind with no entry here is still a kind of
/// the model (its properties, no collections or methods): [`kinds`] adds
/// it.
pub const KINDS: &[Kind] = &[
    Kind {
        name: "document",
        summary: "An open document: its pages, spreads, stories and frames, its resources, its \
                  lifecycle (save, saveCopy, close, export, render, package).",
        schema: "doc",
        rows: &["doc"],
        paths: &[],
        addresses: &["doc"],
        collections: &[
            catalog("pages", "page", "pages", "page:", "The body pages, in document order."),
            catalog("spreads", "spread", "spreads", "spread:", "The spreads, in document order."),
            catalog("masters", "master", "masterPages", "master:", "The master spreads."),
            catalog("stories", "story", "stories", "story:", "The stories."),
            query(
                "frames",
                "frame",
                "spread frame",
                "Every page item on the spreads, the members of groups included, in document order.",
            ),
            catalog("layers", "layer", "layers", "layer:", "The layers, front to back."),
            catalog("swatches", "swatch", "swatches", "swatch:", "The swatches."),
            catalog(
                "paragraphStyles",
                "style",
                "paragraphStyles",
                "style:paragraph/",
                "The paragraph styles.",
            ),
            catalog(
                "characterStyles",
                "style",
                "characterStyles",
                "style:character/",
                "The character styles.",
            ),
            catalog(
                "objectStyles",
                "style",
                "objectStyles",
                "style:object/",
                "The object styles.",
            ),
            catalog("sections", "section", "sections", "section:", "The numbering sections."),
        ],
        methods: &[
            method("undo", "paged.undo", This::None, &[], Returns::Value, "Undo the last step."),
            method("redo", "paged.redo", This::None, &[], Returns::Value, "Redo the last undone step."),
            method(
                "insertPage",
                "paged.insertPage",
                This::None,
                &[Arg::Object],
                Returns::Id {
                    kind: "page",
                    prefix: "page:",
                },
                "Insert a page after a page (or at the end); answers the new page.",
            ),
            method(
                "read",
                "paged.read",
                This::None,
                &[Arg::Value],
                Returns::Json,
                "Ask one of the engine's diagnostic reads (`paged read`'s requests).",
            ),
            method(
                "query",
                "paged.query",
                This::None,
                &[Arg::Value],
                Returns::Objects { kind: "auto" },
                "The objects a selector matches, in document order.",
            ),
        ],
    },
    Kind {
        name: "page",
        summary: "A body page: its frames, its spread, its name as displayed.",
        schema: "page",
        rows: &["page"],
        paths: &[],
        addresses: &["page"],
        collections: &[query(
            "frames",
            "frame",
            "{self} > frame",
            "The page items on the page (a group as one item).",
        )],
        methods: &[
            method("delete", "paged.deletePage", This::Id, &[], Returns::Value, "Delete the page."),
            method(
                "duplicate",
                "paged.duplicatePage",
                This::Id,
                &[],
                Returns::Id {
                    kind: "page",
                    prefix: "page:",
                },
                "Duplicate the page after it; answers the copy.",
            ),
            method(
                "move",
                "paged.movePage",
                This::Id,
                &[Arg::Object],
                Returns::Value,
                "Move the page after another (or to the front).",
            ),
            method(
                "insertTextFrame",
                "paged.insertTextFrame",
                This::Id,
                &[Arg::PageBounds],
                Returns::Object { kind: "frame" },
                "A new text frame at bounds on the page; answers it.",
            ),
            method(
                "insertFrame",
                "paged.insertFrame",
                This::Id,
                &[Arg::PageBounds],
                Returns::Object { kind: "frame" },
                "A new graphic frame at bounds on the page; answers it.",
            ),
            method(
                "insertOval",
                "paged.insertOval",
                This::Id,
                &[Arg::PageBounds],
                Returns::Object { kind: "frame" },
                "A new oval at bounds on the page; answers it.",
            ),
        ],
    },
    Kind {
        name: "spread",
        summary: "A spread: its pages and the items on it.",
        schema: "spread",
        rows: &["spread"],
        paths: &[],
        addresses: &["spread"],
        collections: &[
            query("pages", "page", "{self} > page", "The spread's pages, left to right."),
            query(
                "frames",
                "frame",
                "{self} frame",
                "Every page item on the spread, the members of groups included.",
            ),
        ],
        methods: &[],
    },
    Kind {
        name: "master",
        summary: "A master spread.",
        schema: "master",
        rows: &["master"],
        paths: &[],
        addresses: &["master"],
        collections: &[query(
            "frames",
            "frame",
            "{self} > frame",
            "The page items on the master.",
        )],
        methods: &[],
    },
    Kind {
        name: "story",
        summary: "A story: its text, its paragraphs, the frames it flows through.",
        schema: "story",
        rows: &["story"],
        paths: &["content"],
        addresses: &["story"],
        collections: &[
            Collection {
                name: "paragraphs",
                of: "paragraph",
                source: Source::Function {
                    name: "paged.paragraphs",
                },
                summary: "The story's paragraphs, as text ranges.",
            },
            Collection {
                name: "frames",
                of: "frame",
                source: Source::Row {
                    path: "frames",
                    prefix: "textFrame:",
                },
                summary: "The text frames the story flows through, head first.",
            },
        ],
        methods: &[
            method(
                "insertText",
                "paged.insertText",
                This::Id,
                &[Arg::Value, Arg::Value],
                Returns::Value,
                "Insert text at a character offset; \\n splits paragraphs.",
            ),
            method(
                "deleteRange",
                "paged.deleteRange",
                This::Id,
                &[Arg::Value, Arg::Value],
                Returns::Value,
                "Delete the characters [start, end).",
            ),
            method(
                "insertTable",
                "paged.insertTable",
                This::Id,
                &[Arg::Value],
                Returns::Value,
                "A new table at the end of the story.",
            ),
        ],
    },
    Kind {
        name: "paragraph",
        summary: "A range of a story's text: one paragraph. Its properties are the story's \
                  character and paragraph rows, read and written for the range.",
        schema: "story",
        rows: &["storyRange"],
        paths: &[],
        addresses: &["storyRange"],
        collections: &[],
        methods: &[method(
            "applyStyle",
            "paged.applyStyle",
            This::Range,
            &[Arg::Value],
            Returns::Value,
            "Apply a paragraph or character style to the range.",
        )],
    },
    Kind {
        name: "frame",
        summary: "A page item: a text frame, a graphic frame, a shape, a line, a group. A text \
                  frame knows its story and the text it holds.",
        schema: "frame",
        rows: &["frame", "group"],
        paths: &[],
        addresses: PAGE_ITEMS,
        collections: &[query(
            "frames",
            "frame",
            "{self} > frame",
            "A group's members.",
        )],
        methods: &[
            method(
                "delete",
                "paged.deleteElement",
                This::Address,
                &[],
                Returns::Value,
                "Delete the item.",
            ),
            method(
                "duplicate",
                "paged.duplicateElements",
                This::AddressList,
                &[Arg::Length, Arg::Length],
                Returns::Objects { kind: "frame" },
                "Copies of the item offset by (dx, dy); answers them.",
            ),
            method(
                "place",
                "paged.placeFile",
                This::Address,
                &[Arg::Value, Arg::Value],
                Returns::Value,
                "Place a file of the sandbox in the frame (PlaceOptions).",
            ),
            method(
                "reorder",
                "paged.reorderElement",
                This::Address,
                &[Arg::Value],
                Returns::Value,
                "Raise or lower the item: front, back, forward, backward or { index }.",
            ),
            method(
                "link",
                "paged.linkFrames",
                This::Address,
                &[Arg::Object],
                Returns::Value,
                "Thread this text frame's overflow into an empty text frame.",
            ),
            method(
                "unlink",
                "paged.unlinkFrames",
                This::Address,
                &[],
                Returns::Value,
                "Break the thread leaving this text frame.",
            ),
            method(
                "ungroup",
                "paged.dissolveGroup",
                This::Address,
                &[],
                Returns::Value,
                "Dissolve a group; its members stay.",
            ),
            method(
                "inspect",
                "paged.inspect",
                This::Address,
                &[],
                Returns::Json,
                "Every property of the item, as the Inspector reads it.",
            ),
        ],
    },
    Kind {
        name: "layer",
        summary: "A layer.",
        schema: "layer",
        rows: &["layer"],
        paths: &[],
        addresses: &["layer"],
        collections: &[query(
            "frames",
            "frame",
            "{self} > frame",
            "The page items on the layer.",
        )],
        methods: &[method(
            "delete",
            "paged.layerRemove",
            This::Id,
            &[],
            Returns::Value,
            "Remove the layer and every item on it.",
        )],
    },
    Kind {
        name: "swatch",
        summary: "A colour or swatch.",
        schema: "swatch",
        rows: &["swatch"],
        paths: &[],
        addresses: &["swatch"],
        collections: &[],
        methods: &[method(
            "delete",
            "paged.deleteSwatch",
            This::Id,
            &[],
            Returns::Value,
            "Delete the swatch.",
        )],
    },
    Kind {
        name: "style",
        summary: "A paragraph, character, object, cell or table style: the rows of its family.",
        schema: "style",
        rows: &["style"],
        paths: &[],
        addresses: &["style"],
        collections: &[],
        methods: &[],
    },
    kind("section", "A numbering section."),
];

/// What a catalog reference names, as an object: the catalog's `ref` target,
/// the model's kind and the address prefix of a `Self` id.
pub const REFERENCES: &[(&str, &str, &str)] = &[
    ("story", "story", "story:"),
    ("spread", "spread", "spread:"),
    ("page", "page", "page:"),
    ("textFrame", "frame", "frame:"),
    ("pageItem", "frame", "frame:"),
    ("layer", "layer", "layer:"),
    ("swatch", "swatch", "swatch:"),
    ("master", "master", "master:"),
    ("paragraphStyle", "style", "style:paragraph/"),
    ("characterStyle", "style", "style:character/"),
    ("objectStyle", "style", "style:object/"),
    ("cellStyle", "style", "style:cell/"),
    ("tableStyle", "style", "style:table/"),
    ("condition", "condition", "condition:"),
    ("numberingList", "numberingList", "numberingList:"),
];

/// The measurement units a script reads and writes lengths in, as points
/// per unit; `px` is a point per pixel at `dpi` 72 and scales with it.
pub const UNITS: &[(&str, f64)] = &[
    ("pt", 1.0),
    ("mm", 72.0 / 25.4),
    ("cm", 72.0 / 2.54),
    ("in", 72.0),
    ("pc", 12.0),
    ("px", 1.0),
];

/// Every kind: [`KINDS`] and every other object kind of the catalog (its
/// properties only).
pub fn kinds() -> Vec<Kind> {
    static ALL: OnceLock<Vec<Kind>> = OnceLock::new();
    ALL.get_or_init(every_kind).clone()
}

fn every_kind() -> Vec<Kind> {
    let mut out: Vec<Kind> = KINDS.to_vec();
    for schema in paged_introspect::object_schema::object_schemas().keys() {
        if !out.iter().any(|k| k.schema == schema.as_str()) {
            let name: &'static str = Box::leak(schema.clone().into_boxed_str());
            out.push(Kind {
                rows: Box::leak(vec![name].into_boxed_slice()),
                addresses: Box::leak(vec![name].into_boxed_slice()),
                ..kind(name, "")
            });
        }
    }
    out
}

/// The model's table as the script reads it: kinds, references, units.
fn table() -> Value {
    json!({
        "kinds": kinds(),
        "references": REFERENCES.iter().map(|(to, kind, prefix)| json!({ "to": to, "kind": kind, "prefix": prefix })).collect::<Vec<_>>(),
        "units": UNITS.iter().map(|(u, pt)| json!([u, pt])).collect::<Vec<_>>(),
    })
}

/// The object model's script, with its table: built once per process.
pub(crate) fn bootstrap() -> &'static str {
    static SCRIPT: OnceLock<String> = OnceLock::new();
    SCRIPT.get_or_init(|| {
        // The table crosses as a string `JSON.parse` reads: a literal of
        // its size would cost the compiler's recursion a deep native stack.
        let json = serde_json::to_string(&table()).expect("the table serialises");
        let literal = serde_json::to_string(&json).expect("a string serialises");
        include_str!("object_model.js")
            .replace("__PAGED_OBJECT_MODEL__", &format!("JSON.parse({literal})"))
    })
}

/// A catalog row as the model describes a property.
fn property(row: &paged_introspect::object_schema::ObjectSchemaRow) -> Value {
    use paged_introspect::object_schema::ContractType as T;
    let units = match &row.value_type {
        T::Length => Some("length"),
        T::Bounds => Some("bounds"),
        T::List { of } if matches!(**of, T::Length) => Some("lengths"),
        _ => None,
    };
    let reference = match &row.value_type {
        T::Ref { to } => Some(to.clone()),
        T::List { of } => match &**of {
            T::Ref { to } => Some(to.clone()),
            _ => None,
        },
        _ => None,
    }
    .and_then(|to| {
        REFERENCES
            .iter()
            .find(|(r, ..)| *r == to)
            .map(|(_, k, _)| *k)
    });
    let origin = row.idml.iter().any(|a| a.attribute == "GeometricBounds");
    let mut p = json!({
        "name": row.path,
        "type": row.value_type,
        "access": row.access,
        "nullable": row.nullable,
    });
    let o = p.as_object_mut().expect("an object");
    if let Some(u) = units {
        o.insert("units".into(), json!(u));
    }
    if origin {
        o.insert("origin".into(), json!(true));
    }
    if let Some(k) = reference {
        o.insert("object".into(), json!(k));
    }
    if row.heavy {
        o.insert("heavy".into(), json!(true));
    }
    p
}

/// The language-neutral description of paged's object model
/// (`docs/reference/object-model.json`): every kind with its properties
/// (the catalog's rows), collections and methods; the documents API; the
/// collection and object members; the units.
pub fn description() -> Value {
    let schemas = paged_introspect::object_schema::object_schemas();
    let kinds: Vec<Value> = kinds()
        .iter()
        .map(|k| {
            let rows = schemas.get(k.schema).cloned().unwrap_or_default();
            let properties: Vec<Value> = rows
                .iter()
                .filter(|r| k.rows.contains(&r.address_kind) || k.paths.contains(&r.path.as_str()))
                .map(property)
                .collect();
            json!({
                "kind": k.name,
                "summary": k.summary,
                "schema": k.schema,
                "addressKinds": k.addresses,
                "properties": properties,
                "collections": k.collections,
                "methods": k.methods,
            })
        })
        .collect();
    json!({
        "about": "paged's object model (engine ADR 1322): the objects a paged.* script holds. \
                  Generated from the scripting catalog (`cargo run -p paged-script --example \
                  emit-object-model`); a test fails while it is stale. Properties are the \
                  catalog's rows of each kind's object schema, read and written by their paths; \
                  `units` marks a length (converted to the script's unit), `origin` a position \
                  in spread coordinates (converted to the script's origin), `object` a \
                  reference read as an object of that kind.",
        "documents": {
            "functions": ["paged.open", "paged.create", "paged.documents", "paged.activeDocument"],
            "document": {
                "properties": ["handle", "name", "path", "modified", "pageCount", "isValid", "links", "fonts"],
                "methods": [
                    { "name": "save", "calls": "paged.saveDocument", "args": "(path?)" },
                    { "name": "saveCopy", "calls": "paged.saveDocument", "args": "(path)" },
                    { "name": "close", "calls": "paged.closeDocument", "args": "({ save }?)" },
                    { "name": "export", "calls": "paged.exportDocument", "args": "(path, options?)" },
                    { "name": "render", "calls": "paged.renderDocument", "args": "(path, options?)" },
                    { "name": "package", "calls": "paged.packageDocument", "args": "(folder, options?)" },
                    { "name": "fillTemplate", "calls": "paged.fillTemplate", "args": "(values)" },
                    { "name": "activate", "calls": "paged.activateDocument", "args": "()" },
                    { "name": "within", "calls": "paged.selectDocument", "args": "(f)" }
                ]
            },
            "link": {
                "about": "a document's link (engine ADR 1330), an item of document.links: the host's \
                          report row when it was read",
                "calls": "paged.documentLinks",
                "properties": ["id", "name", "uri", "path", "status", "size", "modified", "format", "drawn", "document"],
                "methods": [
                    { "name": "relink", "calls": "paged.relinkLink", "args": "(path)" },
                    { "name": "update", "calls": "paged.updateLink", "args": "()" },
                    { "name": "embed", "calls": "paged.embedLink", "args": "()" }
                ]
            },
            "font": {
                "about": "a font the document's text is set in (engine ADR 1331), an item of \
                          document.fonts",
                "calls": "paged.documentFonts",
                "properties": ["family", "style", "status", "origin", "path", "postscriptName", "runs"],
                "methods": []
            }
        },
        "object": {
            "properties": ["document", "kind", "address", "isValid", "properties"],
            "methods": [
                { "name": "get", "args": "(path, { units, origin }?)" },
                { "name": "set", "args": "(path, value, { units, origin }?)" }
            ],
            "json": "toJSON() answers { document, address } (a document: { document }); \
                     paged.object(json) is the reference again, resolved on every access"
        },
        "collection": {
            "properties": ["length"],
            "methods": ["item", "itemByName", "itemById", "where", "everyItem", "toArray"],
            "everyItem": "reads answer an array; writes apply to every item as one paged.batch"
        },
        "settings": {
            "units": UNITS.iter().map(|(u, _)| *u).collect::<Vec<_>>(),
            "defaultUnits": "pt",
            "origins": ["page", "spread"],
            "defaultOrigin": "page",
            "defaultDpi": 72
        },
        "references": REFERENCES.iter().map(|(to, kind, prefix)| json!({ "to": to, "kind": kind, "prefix": prefix })).collect::<Vec<_>>(),
        "kinds": kinds,
    })
}

/// `paged.paragraphs(storyId)` → the story's paragraphs as `storyRange`
/// addresses (JSON), offsets counting characters as the story's ranges do
/// (no paragraph marks), each range without its mark; every paragraph of a
/// style range is one (engine ADR 1327); `null` for a story the document
/// does not have.
pub(crate) fn paragraphs(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let given = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let story_id = given.strip_prefix("story:").unwrap_or(&given).to_string();
    let ranges = crate::with_model(|m| {
        let story = m.scene().stories.iter().find(|s| s.self_id == story_id)?;
        let range = |start: u32, end: u32| {
            paged_wire::Address::StoryRange {
                story_id: story_id.clone(),
                start,
                end,
                cell: None,
                paragraph: None,
            }
            .to_string()
        };
        let mut offset = 0u32;
        let mut out = Vec::with_capacity(story.story.paragraphs.len());
        for para in &story.story.paragraphs {
            // A model paragraph holds the run of paragraphs one style range
            // spans (IDML's `<Br />` kept as "\n" in its runs): each is a
            // paragraph of its own, the "\n" a character between them.
            let mut start = offset;
            for ch in para.runs.iter().flat_map(|r| r.text.chars()) {
                if ch == '\n' {
                    out.push(range(start, offset));
                    start = offset + 1;
                }
                offset += 1;
            }
            out.push(range(start, offset));
        }
        Some(out)
    });
    Ok(match ranges {
        Some(list) => js_string!(serde_json::to_string(&list).unwrap_or_default()).into(),
        None => JsValue::null(),
    })
}
