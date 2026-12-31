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
    /// How `add(properties)` creates an item of it (engine ADR 1340);
    /// `None` for a collection that takes none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub add: Option<Add>,
}

/// How a collection creates an item: the kind of item it makes and the
/// `paged.*` function that makes it. The properties `add` is given are
/// written to the new item in the same step.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Add {
    pub creates: &'static str,
    pub calls: &'static str,
}

const fn adds(creates: &'static str, calls: &'static str) -> Option<Add> {
    Some(Add { creates, calls })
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
    /// The owner's text in a unit (`paged.textUnits(address, unit)`,
    /// engine ADR 1345): its characters, words, lines, paragraphs, style
    /// ranges, insertion points, or the whole of it (`texts`).
    Units { unit: &'static str },
    /// The objects standing in the owner's text, or a table's cells
    /// (`paged.textObjects(address, name)`, engine ADR 1348).
    Objects { name: &'static str },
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
    /// A list of objects or addresses: passed as their addresses.
    Objects,
    /// A transform's change (`paged.transformItem`): its `translate` in the
    /// script's units, its `moveTo` in the script's units and origin.
    Change,
    /// A reference point: an `AnchorPoint` name as given, or `[x, y]` in
    /// the script's units and origin.
    About,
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
    /// `paged.find`'s hits, as objects of a kind: each hit's characters.
    Hits { kind: &'static str },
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
    /// The object as a find's scope (engine ADR 1346): its story and range
    /// merged into the options, the last argument (a document searches
    /// every story, a frame the text it shows).
    Scope,
    /// A text's story and its start (where something is put in the text).
    At,
    /// A table's story and id.
    Table,
    /// A cell's story, table, row and column.
    Cell,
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
        add: None,
    }
}

const fn query_add(
    name: &'static str,
    of: &'static str,
    selector: &'static str,
    add: Option<Add>,
    summary: &'static str,
) -> Collection {
    Collection {
        name,
        of,
        source: Source::Query { selector },
        summary,
        add,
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
        add: None,
    }
}

const fn catalog_add(
    name: &'static str,
    of: &'static str,
    collection: &'static str,
    prefix: &'static str,
    add: Option<Add>,
    summary: &'static str,
) -> Collection {
    Collection {
        name,
        of,
        source: Source::Catalog { collection, prefix },
        summary,
        add,
    }
}

const TEXT_FRAME: Option<Add> = adds("textFrame", "paged.insertTextFrame");
const RECTANGLE: Option<Add> = adds("rectangle", "paged.insertFrame");
const OVAL: Option<Add> = adds("oval", "paged.insertOval");
const POLYGON: Option<Add> = adds("polygon", "paged.insertPath");
const GRAPHIC_LINE: Option<Add> = adds("graphicLine", "paged.insertLine");
const GROUP: Option<Add> = adds("group", "paged.createGroup");

/// The collections of every page-item kind on an owner (engine ADR 1340):
/// `textFrames`, `rectangles`, `ovals`, `polygons`, `graphicLines` and
/// `groups`, the owner's own items (a group as one item), and `add` where
/// the owner takes new items.
macro_rules! item_collections {
    ($sel:ident, $add:expr) => {
        [
            query_add(
                "textFrames",
                "frame",
                $sel!("textFrame"),
                $add(TEXT_FRAME),
                "The text frames.",
            ),
            query_add(
                "rectangles",
                "frame",
                $sel!("rectangle"),
                $add(RECTANGLE),
                "The rectangles (graphic frames).",
            ),
            query_add("ovals", "frame", $sel!("oval"), $add(OVAL), "The ovals."),
            query_add(
                "polygons",
                "frame",
                $sel!("polygon"),
                $add(POLYGON),
                "The polygons.",
            ),
            query_add(
                "graphicLines",
                "frame",
                $sel!("graphicLine"),
                $add(GRAPHIC_LINE),
                "The graphic lines.",
            ),
            query_add(
                "groups",
                "frame",
                $sel!("group"),
                $add(GROUP),
                "The groups.",
            ),
        ]
    };
}
macro_rules! on_page {
    ($k:literal) => {
        concat!("{self} > ", $k)
    };
}
macro_rules! on_spread {
    ($k:literal) => {
        concat!("{self} > page > ", $k, ", {self} > ", $k)
    };
}
macro_rules! on_document {
    ($k:literal) => {
        concat!("{self} > spread > page > ", $k, ", {self} > spread > ", $k)
    };
}
const fn yes(a: Option<Add>) -> Option<Add> {
    a
}
const fn no(_: Option<Add>) -> Option<Add> {
    None
}
const PAGE_ITEMS_ON_PAGE: [Collection; 6] = item_collections!(on_page, yes);
const PAGE_ITEMS_ON_SPREAD: [Collection; 6] = item_collections!(on_spread, yes);
const PAGE_ITEMS_ON_DOCUMENT: [Collection; 6] = item_collections!(on_document, yes);
const PAGE_ITEMS_ON_LAYER: [Collection; 6] = item_collections!(on_page, yes);
const PAGE_ITEMS_ON_MASTER: [Collection; 6] = item_collections!(on_page, no);
const PAGE_ITEMS_IN_GROUP: [Collection; 6] = item_collections!(on_page, no);

/// `a` followed by `b`, as one table.
const fn join<const A: usize, const B: usize, const N: usize>(
    a: [Collection; A],
    b: [Collection; B],
) -> [Collection; N] {
    let mut out = [a[0]; N];
    let mut i = 0;
    while i < A {
        out[i] = a[i];
        i += 1;
    }
    while i < N {
        out[i] = b[i - A];
        i += 1;
    }
    out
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

const fn units(name: &'static str, of: &'static str, summary: &'static str) -> Collection {
    Collection {
        name,
        of,
        source: Source::Units { unit: name },
        summary,
        add: None,
    }
}

/// The units of a text (engine ADR 1345): a story's, a range's, the text a
/// frame shows. Characters and insertion points inside it; words, lines
/// and paragraphs it touches, whole; style ranges cut to it.
const TEXT_UNITS: [Collection; 6] = [
    units("characters", "text", "The characters."),
    units(
        "words",
        "text",
        "The words: runs between white space and dashes, punctuation included.",
    ),
    units(
        "lines",
        "text",
        "The composed lines (overset text the layout did not set has none).",
    ),
    units(
        "textStyleRanges",
        "text",
        "Runs of one formatting (the characters' and their paragraph's).",
    ),
    units(
        "insertionPoints",
        "text",
        "Every place a caret stands; between two paragraphs, one at the end of the first and one \
         at the start of the second.",
    ),
    units("texts", "text", "The text as one range."),
];

const fn objects(name: &'static str, of: &'static str, summary: &'static str) -> Collection {
    Collection {
        name,
        of,
        source: Source::Objects { name },
        summary,
        add: None,
    }
}

/// What stands in a text (engine ADR 1348): its tables, anchored frames and
/// footnotes (each footnote's reference character, a text).
const TEXT_OBJECTS: [Collection; 3] = [
    objects("tables", "table", "The tables standing in the text."),
    objects(
        "anchoredFrames",
        "frame",
        "The frames anchored in the text (inline, above the line or custom).",
    ),
    objects(
        "footnotes",
        "text",
        "The footnotes' reference characters in the text (paged.collection(\"footnotes\") reads \
         their notes).",
    ),
];

const TEXT_COLLECTIONS: [Collection; 10] = join(
    join::<1, 6, 7>(
        [units(
            "paragraphs",
            "paragraph",
            "The paragraphs it touches, whole.",
        )],
        TEXT_UNITS,
    ),
    TEXT_OBJECTS,
);

const FIND: Method = method(
    "find",
    "paged.find",
    This::Scope,
    &[Arg::Value, Arg::Value],
    Returns::Hits { kind: "text" },
    "The text that matches, as ranges (`paged.find`'s options: mode literal, wildcards, regex or \
     pattern; matchCase, wholeWord, paragraphStyle, characterStyle, limit).",
);
const CHANGE: Method = method(
    "change",
    "paged.findChange",
    This::Scope,
    &[Arg::Value, Arg::Value, Arg::Value],
    Returns::Objects { kind: "text" },
    "Replace every match as one undo step (`paged.findChange`'s options, and \
     replaceParagraphStyle, replaceCharacterStyle); answers the replaced text, as ranges.",
);
const APPLY_STYLE: Method = method(
    "applyStyle",
    "paged.applyStyle",
    This::Range,
    &[Arg::Value],
    Returns::Value,
    "Apply a paragraph or character style to the range.",
);
const TEXT_METHODS: [Method; 5] = [
    APPLY_STYLE,
    FIND,
    CHANGE,
    method(
        "insertFootnote",
        "paged.insertFootnote",
        This::At,
        &[Arg::Value],
        Returns::Value,
        "A footnote whose reference stands at the text's start, holding text; answers its id.",
    ),
    method(
        "insertAnchoredFrame",
        "paged.insertAnchoredFrame",
        This::At,
        &[Arg::Length, Arg::Length, Arg::Value],
        Returns::Object { kind: "frame" },
        "A frame (width, height, an image's path?) anchored at the text's start, inline; answers \
         it. Its anchored rows place it.",
    ),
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

const DOCUMENT_OWN: [Collection; 11] = [
    catalog_add(
        "pages",
        "page",
        "pages",
        "page:",
        adds("page", "paged.insertPage"),
        "The body pages, in document order.",
    ),
    catalog(
        "spreads",
        "spread",
        "spreads",
        "spread:",
        "The spreads, in document order.",
    ),
    catalog_add(
        "masters",
        "master",
        "masterPages",
        "master:",
        adds("master", "paged.createMaster"),
        "The master spreads.",
    ),
    catalog("stories", "story", "stories", "story:", "The stories."),
    query(
        "frames",
        "frame",
        "spread frame",
        "Every page item on the spreads, the members of groups included, in document order.",
    ),
    catalog_add(
        "layers",
        "layer",
        "layers",
        "layer:",
        adds("layer", "paged.layerInsert"),
        "The layers, front to back.",
    ),
    catalog_add(
        "swatches",
        "swatch",
        "swatches",
        "swatch:",
        adds("swatch", "paged.createSwatch"),
        "The swatches.",
    ),
    catalog_add(
        "paragraphStyles",
        "style",
        "paragraphStyles",
        "style:paragraph/",
        adds("paragraphStyle", "paged.createParagraphStyle"),
        "The paragraph styles.",
    ),
    catalog_add(
        "characterStyles",
        "style",
        "characterStyles",
        "style:character/",
        adds("characterStyle", "paged.createCharacterStyle"),
        "The character styles.",
    ),
    catalog_add(
        "objectStyles",
        "style",
        "objectStyles",
        "style:object/",
        adds("objectStyle", "paged.createObjectStyle"),
        "The object styles.",
    ),
    catalog(
        "sections",
        "section",
        "sections",
        "section:",
        "The numbering sections.",
    ),
];
const DOCUMENT_COLLECTIONS: [Collection; 17] = join(DOCUMENT_OWN, PAGE_ITEMS_ON_DOCUMENT);

const PAGE_COLLECTIONS: [Collection; 8] = join(
    [
        query(
            "frames",
            "frame",
            "{self} > frame",
            "The page items on the page (a group as one item).",
        ),
        query(
            "allFrames",
            "frame",
            "{self} frame",
            "Every page item on the page, the members of groups included.",
        ),
    ],
    PAGE_ITEMS_ON_PAGE,
);

const SPREAD_COLLECTIONS: [Collection; 8] = join(
    [
        query(
            "pages",
            "page",
            "{self} > page",
            "The spread's pages, left to right.",
        ),
        query(
            "frames",
            "frame",
            "{self} frame",
            "Every page item on the spread, the members of groups included.",
        ),
    ],
    PAGE_ITEMS_ON_SPREAD,
);

const MASTER_COLLECTIONS: [Collection; 8] = join(
    [
        query(
            "frames",
            "frame",
            "{self} > frame",
            "The page items on the master.",
        ),
        query(
            "allFrames",
            "frame",
            "{self} frame",
            "Every page item on the master, the members of groups included.",
        ),
    ],
    PAGE_ITEMS_ON_MASTER,
);

const FRAME_OWN: [Collection; 8] = join(
    [
        query("frames", "frame", "{self} > frame", "A group's members."),
        query(
            "allFrames",
            "frame",
            "{self} frame",
            "Every page item in a group, the members of nested groups included.",
        ),
    ],
    PAGE_ITEMS_IN_GROUP,
);
/// A frame's items (a group's) and the text a text frame shows.
const FRAME_COLLECTIONS: [Collection; 18] = join(FRAME_OWN, TEXT_COLLECTIONS);

const LAYER_COLLECTIONS: [Collection; 7] = join(
    [query(
        "frames",
        "frame",
        "{self} > frame",
        "The page items on the layer.",
    )],
    PAGE_ITEMS_ON_LAYER,
);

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
        collections: &DOCUMENT_COLLECTIONS,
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
                "writePart",
                "paged.writePart",
                This::None,
                &[Arg::Value, Arg::Value],
                Returns::Value,
                "Write a part of the .paged container (`paged/…`): its text or its bytes.",
            ),
            method(
                "deletePart",
                "paged.deletePart",
                This::None,
                &[Arg::Value],
                Returns::Value,
                "Delete a part of the .paged container; answers whether it is gone.",
            ),
            method(
                "query",
                "paged.query",
                This::None,
                &[Arg::Value],
                Returns::Objects { kind: "auto" },
                "The objects a selector matches, in document order.",
            ),
            FIND,
            CHANGE,
        ],
    },
    Kind {
        name: "page",
        summary: "A body page: its frames, its spread, its name as displayed.",
        schema: "page",
        rows: &["page"],
        paths: &[],
        addresses: &["page"],
        collections: &PAGE_COLLECTIONS,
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
            method(
                "overrideMasterItems",
                "paged.overrideMasterItems",
                This::Id,
                &[Arg::Objects, Arg::Value],
                Returns::Value,
                "Copy master items onto the page (the master's stop drawing there).",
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
        collections: &SPREAD_COLLECTIONS,
        methods: &[],
    },
    Kind {
        name: "master",
        summary: "A master spread.",
        schema: "master",
        rows: &["master"],
        paths: &[],
        addresses: &["master"],
        collections: &MASTER_COLLECTIONS,
        methods: &[method(
            "delete",
            "paged.deleteMaster",
            This::Id,
            &[],
            Returns::Value,
            "Delete the master (no page may apply it).",
        )],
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
                add: None,
            },
            Collection {
                name: "frames",
                of: "frame",
                source: Source::Row {
                    path: "frames",
                    prefix: "textFrame:",
                },
                summary: "The text frames the story flows through, head first.",
                add: None,
            },
            TEXT_UNITS[0],
            TEXT_UNITS[1],
            TEXT_UNITS[2],
            TEXT_UNITS[3],
            TEXT_UNITS[4],
            TEXT_UNITS[5],
            TEXT_OBJECTS[0],
            TEXT_OBJECTS[1],
            TEXT_OBJECTS[2],
        ],
        methods: &[
            method(
                "range",
                "paged.textRange",
                This::Id,
                &[Arg::Value, Arg::Value],
                Returns::Object { kind: "text" },
                "The text from one character offset to another (an insertion point when they are \
                 equal).",
            ),
            FIND,
            CHANGE,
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
        name: "text",
        summary: "A range of a story's text (engine ADR 1345): characters, a word, a line, a \
                  style range, an insertion point, any range by offset. Its properties are the \
                  story's character and paragraph rows and its content, read and written for \
                  the range; it is resolved on every access.",
        schema: "story",
        rows: &["storyRange"],
        paths: &[],
        addresses: &["storyRange"],
        collections: &TEXT_COLLECTIONS,
        methods: &TEXT_METHODS,
    },
    Kind {
        name: "paragraph",
        summary: "A range of a story's text: one paragraph. Its properties are the story's \
                  character and paragraph rows, read and written for the range.",
        schema: "story",
        rows: &["storyRange"],
        paths: &[],
        addresses: &["storyRange"],
        collections: &TEXT_COLLECTIONS,
        methods: &TEXT_METHODS,
    },
    Kind {
        name: "frame",
        summary: "A page item: a text frame, a graphic frame, a shape, a line, a group. A text \
                  frame knows its story and the text it holds.",
        schema: "frame",
        rows: &["frame", "group"],
        paths: &[],
        addresses: PAGE_ITEMS,
        collections: &FRAME_COLLECTIONS,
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
                "bake",
                "paged.bakeWebFrame",
                This::Address,
                &[],
                Returns::Value,
                "Put the content of a web frame on the page as page items; the frame keeps its \
                 HTML. Answers { items, leftOut }.",
            ),
            method(
                "markup",
                "paged.markupItem",
                This::Address,
                &[Arg::Value],
                Returns::Value,
                "Tag the frame with an XML element (its id): a text frame's story keeps its \
                 text, which becomes the element's (engine ADR 1358).",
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
            method(
                "transform",
                "paged.transformItem",
                This::Address,
                &[Arg::Change, Arg::About],
                Returns::Value,
                "Move, rotate, scale, shear or reflect the item about a reference point: { translate, \
                 moveTo, rotate, scale, shear, reflect, matrix }, an AnchorPoint name or [x, y].",
            ),
            method(
                "fit",
                "paged.fitFrame",
                This::Address,
                &[Arg::Value],
                Returns::Value,
                "Fit the frame's picture to the frame (Proportionally, FillProportionally, \
                 ContentToFrame, CenterContent) or the frame to its picture (FrameToContent).",
            ),
            FIND,
            CHANGE,
        ],
    },
    Kind {
        name: "layer",
        summary: "A layer.",
        schema: "layer",
        rows: &["layer"],
        paths: &[],
        addresses: &["layer"],
        collections: &LAYER_COLLECTIONS,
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
    Kind {
        name: "table",
        summary: "A table standing in a story's text (engine ADR 1348): its cells, rows and \
                  columns, its style.",
        schema: "table",
        rows: &["table"],
        paths: &[],
        addresses: &["table"],
        collections: &[objects("cells", "cell", "Every cell, row by row.")],
        methods: &[
            method("insertRow", "paged.insertTableRow", This::Table, &[Arg::Value], Returns::Value, "Insert an empty body row at an index."),
            method("deleteRow", "paged.deleteTableRow", This::Table, &[Arg::Value], Returns::Value, "Delete the body row at an index."),
            method("insertColumn", "paged.insertTableColumn", This::Table, &[Arg::Value], Returns::Value, "Insert an empty column at an index."),
            method("deleteColumn", "paged.deleteTableColumn", This::Table, &[Arg::Value], Returns::Value, "Delete the column at an index."),
            method("delete", "paged.deleteTable", This::Table, &[], Returns::Value, "Delete the table and its paragraph."),
        ],
    },
    Kind {
        name: "cell",
        summary: "A table cell (engine ADR 1348): its text (`cellText`), its style and its look.",
        schema: "cell",
        rows: &["cell"],
        paths: &[],
        addresses: &["cell"],
        collections: &[],
        methods: &[method(
            "setSpan",
            "paged.setCellSpan",
            This::Cell,
            &[Arg::Value, Arg::Value],
            Returns::Value,
            "Merge: the cell spans rows and columns (1, 1 unmerges).",
        )],
    },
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
pub use paged_fmt::units::UNITS;

/// The document's ruler units (`doc.documentHorizontalUnits`, IDML's
/// spelling) as the units above: what `units: "ruler"` reads in.
pub const RULER_UNITS: &[(&str, &str)] = &[
    ("Points", "pt"),
    ("Picas", "pc"),
    ("Inches", "in"),
    ("InchesDecimal", "in"),
    ("Millimeters", "mm"),
    ("Centimeters", "cm"),
    ("Ciceros", "ci"),
    ("Agates", "ag"),
    ("Pixels", "px"),
];

/// paged's special characters (engine ADR 1347): each by paged's name, as
/// the text paged stores for it (a story's `content` reads it, a write puts
/// it in). The markers are paged's own private-use characters; a forced line
/// break is U+2028; a paragraph break is the `\n` that splits paragraphs.
pub const SPECIAL_CHARACTERS: &[(&str, &str)] = &[
    ("paragraphBreak", "\n"),
    ("forcedLineBreak", "\u{2028}"),
    ("tab", "\t"),
    ("autoPageNumber", "\u{E018}"),
    ("nextPageNumber", "\u{E019}"),
    ("previousPageNumber", "\u{E01A}"),
    ("sectionMarker", "\u{E01B}"),
    ("footnoteReference", "\u{E01C}"),
    ("emSpace", "\u{2003}"),
    ("enSpace", "\u{2002}"),
    ("flushSpace", "\u{2001}"),
    ("hairSpace", "\u{200A}"),
    ("nonbreakingSpace", "\u{00A0}"),
    ("fixedWidthNonbreakingSpace", "\u{202F}"),
    ("thinSpace", "\u{2009}"),
    ("figureSpace", "\u{2007}"),
    ("punctuationSpace", "\u{2008}"),
    ("thirdSpace", "\u{2004}"),
    ("quarterSpace", "\u{2005}"),
    ("sixthSpace", "\u{2006}"),
    ("emDash", "\u{2014}"),
    ("enDash", "\u{2013}"),
    ("discretionaryHyphen", "\u{00AD}"),
    ("nonbreakingHyphen", "\u{2011}"),
    ("discretionaryLineBreak", "\u{200B}"),
    ("zeroWidthNonJoiner", "\u{200C}"),
    ("zeroWidthJoiner", "\u{200D}"),
    ("bullet", "\u{2022}"),
    ("ellipsis", "\u{2026}"),
    ("copyright", "\u{00A9}"),
    ("registeredTrademark", "\u{00AE}"),
    ("trademark", "\u{2122}"),
    ("sectionSymbol", "\u{00A7}"),
    ("paragraphSymbol", "\u{00B6}"),
    ("degree", "\u{00B0}"),
    ("doubleLeftQuote", "\u{201C}"),
    ("doubleRightQuote", "\u{201D}"),
    ("singleLeftQuote", "\u{2018}"),
    ("singleRightQuote", "\u{2019}"),
    ("doubleStraightQuote", "\""),
    ("singleStraightQuote", "'"),
];

/// paged's breaks (engine ADR 1347): not characters but where a paragraph
/// starts — a paragraph break whose new paragraph takes this
/// `paragraphStartParagraph`.
pub const BREAKS: &[(&str, &str)] = &[
    ("columnBreak", "NextColumn"),
    ("frameBreak", "NextFrame"),
    ("pageBreak", "NextPage"),
    ("oddPageBreak", "NextOddPage"),
    ("evenPageBreak", "NextEvenPage"),
];

/// The rows other than IDML's `GeometricBounds` that hold a position the
/// script's origin moves (engine ADR 1342).
pub const POSITIONS: &[&str] = &["visibleBounds"];

/// What positions are measured from (engine ADR 1342): the item's page,
/// its spread's top-left, the spread's spine, or the document's rulers
/// (its ruler origin, moved by its zero point).
pub const ORIGINS: &[&str] = &["page", "spread", "spine", "ruler"];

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
        "rulerUnits": RULER_UNITS.iter().map(|(r, u)| json!([r, u])).collect::<Vec<_>>(),
        "positions": POSITIONS,
        "specialCharacters": SPECIAL_CHARACTERS.iter().map(|(n, t)| json!([n, t])).collect::<Vec<_>>(),
        "breaks": BREAKS.iter().map(|(n, s)| json!([n, s])).collect::<Vec<_>>(),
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
    let origin = row.idml.iter().any(|a| a.attribute == "GeometricBounds")
        || POSITIONS.contains(&row.path.as_str());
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
                "properties": ["handle", "name", "path", "modified", "pageCount", "isValid", "links", "fonts", "xmlTags", "xmlRoot", "xmlElements"],
                "methods": [
                    { "name": "save", "calls": "paged.saveDocument", "args": "(path?)" },
                    { "name": "saveCopy", "calls": "paged.saveDocument", "args": "(path)" },
                    { "name": "close", "calls": "paged.closeDocument", "args": "({ save }?)" },
                    { "name": "export", "calls": "paged.exportDocument", "args": "(path, options?)" },
                    { "name": "render", "calls": "paged.renderDocument", "args": "(path, options?)" },
                    { "name": "package", "calls": "paged.packageDocument", "args": "(folder, options?)" },
                    { "name": "fillTemplate", "calls": "paged.fillTemplate", "args": "(values)" },
                    { "name": "dataMerge", "calls": "paged.dataMerge", "args": "(source | { records }, options?)" },
                    { "name": "dataBindings", "calls": "paged.dataBindings", "args": "()" },
                    { "name": "dataApply", "calls": "paged.dataApply", "args": "(options?)" },
                    { "name": "dataCandidate", "calls": "paged.dataCandidate", "args": "(options?)" },
                    { "name": "dataPublish", "calls": "paged.dataPublish", "args": "(options?)" },
                    { "name": "dataOverride", "calls": "paged.dataOverride", "args": "(options)" },
                    { "name": "dataCompose", "calls": "paged.dataCompose", "args": "(options)" },
                    { "name": "preflight", "calls": "paged.preflight", "args": "(options?)" },
                    { "name": "signOff", "calls": "paged.signOff", "args": "(options)" },
                    { "name": "exportSnippet", "calls": "paged.exportSnippet", "args": "(items, path?)" },
                    { "name": "placeSnippet", "calls": "paged.placeSnippet", "args": "(path | { snippet }, { page, at }?)" },
                    { "name": "importXml", "calls": "paged.importXml", "args": "(pathOrText, options?)" },
                    { "name": "exportXml", "calls": "paged.exportXml", "args": "(path, options?)" },
                    { "name": "evaluateXPath", "calls": "paged.evaluateXPath", "args": "(expression)" },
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
            },
            "xmlTag": {
                "about": "an XML tag (engine ADR 1358), an item of document.xmlTags, as read",
                "calls": "paged.xmlTags",
                "properties": ["name", "color", "document"],
                "methods": []
            },
            "xmlElement": {
                "about": "an XML element (engine ADR 1358) by its id: document.xmlRoot, an item of \
                          xmlElements (arrays that also answer item(i) and itemByName(tag)); every \
                          read asks the document again",
                "calls": "paged.xmlElement",
                "properties": ["id", "document", "isValid", "tag", "attributes", "text", "placed", "index", "parent", "xmlElements"],
                "methods": [
                    { "name": "attribute", "args": "(name)" },
                    { "name": "setAttribute", "calls": "paged.setXmlAttribute", "args": "(name, value)" },
                    { "name": "removeAttribute", "calls": "paged.setXmlAttribute", "args": "(name)" },
                    { "name": "add", "calls": "paged.insertXmlElement", "args": "(tag, text?, index?)" },
                    { "name": "place", "calls": "paged.placeXml", "args": "(frame)" },
                    { "name": "remove", "calls": "paged.removeXmlElement", "args": "()" },
                    { "name": "untag", "calls": "paged.untagXmlElement", "args": "()" },
                    { "name": "evaluateXPath", "calls": "paged.evaluateXPath", "args": "(expression)" },
                    { "name": "importXml", "calls": "paged.importXml", "args": "(pathOrText, options?)" },
                    { "name": "exportXml", "calls": "paged.exportXml", "args": "(path, options?)" }
                ],
                "setters": { "tag": "paged.retagXmlElement", "text": "paged.setXmlText" }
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
            "methods": ["item", "itemByName", "itemById", "itemByRange", "where", "everyItem", "toArray", "add"],
            "everyItem": "reads answer an array; writes apply to every item as one paged.batch",
            "add": "add(properties) creates an item where the collection says how (its `add`) and \
                    writes the properties to it in the same step; an item kind's `frameBounds` \
                    places it"
        },
        "settings": {
            "units": UNITS.iter().map(|(u, _)| *u).chain(["ruler"]).collect::<Vec<_>>(),
            "defaultUnits": "pt",
            "origins": ORIGINS,
            "defaultOrigin": "page",
            "defaultDpi": 72
        },
        "references": REFERENCES.iter().map(|(to, kind, prefix)| json!({ "to": to, "kind": kind, "prefix": prefix })).collect::<Vec<_>>(),
        "text": {
            "specialCharacters": SPECIAL_CHARACTERS.iter().map(|(n, t)| (n.to_string(), json!(t))).collect::<serde_json::Map<_, _>>(),
            "breaks": BREAKS.iter().map(|(n, s)| (n.to_string(), json!(s))).collect::<serde_json::Map<_, _>>(),
            "about": "paged.specialCharacters: paged's special characters by name, as the text \
                      paged stores (content reads and writes it); paged.breaks: a break is a \
                      paragraph break whose new paragraph takes that paragraphStartParagraph. \
                      Offsets count characters, not paragraph marks; an insertion point at a \
                      paragraph boundary names its paragraph (@4..4#2) (engine ADRs 1345, 1347)."
        },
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
