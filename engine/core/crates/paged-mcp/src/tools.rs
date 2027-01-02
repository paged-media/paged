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

//! The tool catalog: every tool either host may offer, with its schema.
//!
//! Store tools read and write repositories (core ADR 180). Engine tools need a
//! document open in an engine: the user's editor tab (paged.server relays to
//! it) or the native engine (`paged mcp`). Writes by a model are an agent's:
//! they land on `agent/<run>/…` branches and reach `main` only through a change
//! request a human approves, unless the workspace's policy says otherwise.
//!
//! The tools `paged mcp` has beyond paged.server's are the application host's
//! operations ([`LOCAL`], PM-0026), and their arguments its option types: a
//! schema lists the options a model needs most and allows the others by name
//! ([`host_options`]); the host refuses one it does not know. `paged-cli`'s
//! tests hold every listed option to the type.

use serde_json::{json, Value};

use crate::VIEW_URI;

#[derive(Debug, Clone, PartialEq)]
pub struct Tool {
    pub name: &'static str,
    pub title: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    pub read_only: bool,
    /// The result has a view ([`VIEW_URI`]).
    pub view: bool,
}

impl Tool {
    pub fn to_json(&self) -> Value {
        let mut t = json!({
            "name": self.name,
            "title": self.title,
            "description": self.description,
            "inputSchema": self.input_schema,
            "annotations": { "readOnlyHint": self.read_only, "destructiveHint": false, "openWorldHint": false },
        });
        if self.view {
            t["_meta"] = json!({ "ui": { "resourceUri": VIEW_URI } });
        }
        t
    }
}

pub const INSTRUCTIONS: &str = "paged is a page-layout system (InDesign-class documents: IDML and .paged). \
A document is a repository: versions (commits), branches and releases; a file is a projection of one version. \
Read with describe_document, history, read_part and diff. To change a document, either edit it in an engine \
(open_document, then run_script with paged.* JavaScript — call lookup_api first, the API is not guessable — \
check with render_page, and keep the result with save_document), or write parts directly with commit_parts. \
Your writes land on agent/ branches; a person merges them after review (propose_change). Never claim a change \
reached main unless the tool said so.";

fn schema(props: Value, required: &[&str]) -> Value {
    json!({ "type": "object", "properties": props, "required": required, "additionalProperties": false })
}

/// The schema of a tool whose arguments are an option type of the host: the
/// options listed, and any other of the type's by its name.
fn host_options(props: Value, required: &[&str]) -> Value {
    json!({ "type": "object", "properties": props, "required": required, "additionalProperties": true })
}

fn file(what: &str) -> Value {
    json!({ "type": "string", "description": format!("{what}: lowercase letters, digits, '-'.") })
}

fn doc() -> Value {
    json!({ "type": "string", "description": "The document: its repository name, or <workspace>/<repository>." })
}

fn reference() -> Value {
    json!({ "type": "string", "description": "A branch, release or version address. Default: main." })
}

/// Tools that read and write repositories.
pub const STORE: &[&str] = &[
    "list_documents",
    "describe_document",
    "read_part",
    "history",
    "diff",
    "create_branch",
    "commit_parts",
    "propose_change",
    "list_changes",
    "download_link",
];
/// Tools that need a document open in an engine.
pub const ENGINE: &[&str] = &[
    "open_document",
    "run_script",
    "render_page",
    "save_document",
];
/// Tools of `paged mcp`: a new document in the library, and what the
/// application host does with the open one.
pub const LOCAL: &[&str] = &[
    "create_document",
    "export_document",
    "package_document",
    "preflight_document",
    "sign_off_document",
    "list_links",
    "change_link",
    "list_fonts",
    "fill_template",
    "data_bindings",
    "apply_data",
];
/// Tools that need no document.
pub const REFERENCE: &[&str] = &["lookup_api"];
/// Tools that reach the user's open editor tabs (paged.server only).
pub const LIVE: &[&str] = &["list_live_sessions"];

/// Every tool, in a stable order.
pub fn catalog() -> Vec<Tool> {
    vec![
        Tool {
            name: "list_documents",
            title: "List documents",
            description: "The documents you can read, with when each last changed.",
            input_schema: schema(json!({ "workspace": { "type": "string", "description": "Only this workspace's documents." } }), &[]),
            read_only: true,
            view: false,
        },
        Tool {
            name: "describe_document",
            title: "Describe a document",
            description: "A document's branches and releases, and the parts (files) of one version with their sizes.",
            input_schema: schema(json!({ "document": doc(), "ref": reference() }), &["document"]),
            read_only: true,
            view: true,
        },
        Tool {
            name: "read_part",
            title: "Read a part",
            description: "One part of a version: text parts as text (stories, styles, JSON), others as their size.",
            input_schema: schema(
                json!({ "document": doc(), "path": { "type": "string", "description": "The part's path, e.g. Stories/Story_u1.xml." }, "ref": reference() }),
                &["document", "path"],
            ),
            read_only: true,
            view: false,
        },
        Tool {
            name: "history",
            title: "History",
            description: "The versions of a branch, newest first: who made each (people and agents), when, and why.",
            input_schema: schema(json!({ "document": doc(), "ref": reference() }), &["document"]),
            read_only: true,
            view: true,
        },
        Tool {
            name: "diff",
            title: "Compare versions",
            description: "Which parts differ between two versions or branches.",
            input_schema: schema(
                json!({ "document": doc(), "from": reference(), "to": reference() }),
                &["document", "from", "to"],
            ),
            read_only: true,
            view: false,
        },
        Tool {
            name: "create_branch",
            title: "Start a branch",
            description: "Starts your branch (agent/<run>/<name>) at a version, to write on without touching main.",
            input_schema: schema(
                json!({ "document": doc(), "name": { "type": "string", "description": "A short name: letters, digits, '-'." }, "from": reference() }),
                &["document", "name"],
            ),
            read_only: false,
            view: false,
        },
        Tool {
            name: "commit_parts",
            title: "Write parts",
            description: "Writes parts on your branch as one new version: each part given as text or base64, or deleted.",
            input_schema: schema(
                json!({
                    "document": doc(),
                    "branch": { "type": "string", "description": "Your branch, from create_branch." },
                    "message": { "type": "string", "description": "Why: one line a person will read." },
                    "parts": { "type": "array", "items": schema(json!({
                        "path": { "type": "string" },
                        "text": { "type": "string" },
                        "base64": { "type": "string" },
                        "delete": { "type": "boolean" }
                    }), &["path"]) }
                }),
                &["document", "branch", "message", "parts"],
            ),
            read_only: false,
            view: false,
        },
        Tool {
            name: "propose_change",
            title: "Propose a change",
            description: "Asks for your branch to be merged into main (or another branch). A person reviews and merges it.",
            input_schema: schema(
                json!({ "document": doc(), "branch": { "type": "string" }, "title": { "type": "string" }, "target": reference() }),
                &["document", "branch", "title"],
            ),
            read_only: false,
            view: false,
        },
        Tool {
            name: "list_changes",
            title: "Change requests",
            description: "Open and past change requests, with their approvals.",
            input_schema: schema(json!({ "document": doc() }), &["document"]),
            read_only: true,
            view: true,
        },
        Tool {
            name: "download_link",
            title: "Download link",
            description: "A short-lived link to the .paged file of a version, for a person to open.",
            input_schema: schema(json!({ "document": doc(), "ref": reference() }), &["document"]),
            read_only: true,
            view: false,
        },
        Tool {
            name: "open_document",
            title: "Open in the engine",
            description: "Opens a version in the engine, for run_script and render_page.",
            input_schema: schema(json!({ "document": doc(), "ref": reference() }), &["document"]),
            read_only: true,
            view: false,
        },
        Tool {
            name: "run_script",
            title: "Run a script",
            description: "Runs paged.* JavaScript (Boa: no fetch or timers; about 2 s) against the open document. On `paged mcp` it can also open and place files of the library's folder (`/`) and save, export and package to its exports folder (`/exports`); in an editor tab it has no files. Returns console output, any error, and overset stories. Call lookup_api first.",
            input_schema: schema(json!({ "source": { "type": "string" } }), &["source"]),
            read_only: false,
            view: false,
        },
        Tool {
            name: "render_page",
            title: "Render a page",
            description: "A PNG of one page of the open document, to check the result.",
            input_schema: schema(json!({ "page": { "type": "integer", "minimum": 1, "description": "1-based. Default: 1." } }), &[]),
            read_only: true,
            view: true,
        },
        Tool {
            name: "save_document",
            title: "Save as a version",
            description: "Keeps the open document as a new version on your branch.",
            input_schema: schema(json!({ "message": { "type": "string" } }), &["message"]),
            read_only: false,
            view: false,
        },
        Tool {
            name: "create_document",
            title: "Create a document",
            description: "Creates a document in the library as its first version on main, and opens it in the engine: blank pages of the given size in points (1 cm = 28.3465 pt) or of a named size. Build it with run_script, keep it with save_document.",
            input_schema: host_options(
                json!({
                    "name": file("The new document's name"),
                    "width": { "type": "number", "exclusiveMinimum": 0, "description": "Page width in points." },
                    "height": { "type": "number", "exclusiveMinimum": 0, "description": "Page height in points." },
                    "size": { "type": "string", "description": "A page size instead of width and height: a4, a5, letter, … or WIDTHxHEIGHT in points." },
                    "pages": { "type": "integer", "minimum": 1, "description": "Default: 1." },
                    "facing": { "type": "boolean", "description": "Facing pages, page 1 on the right." },
                    "orientation": { "type": "string", "enum": ["portrait", "landscape"] },
                    "margins": { "type": "array", "items": { "type": "number" }, "minItems": 4, "maxItems": 4, "description": "Top, inside (or left), bottom, outside (or right), in points." },
                    "columns": { "type": "integer", "minimum": 1 },
                    "gutter": { "type": "number", "description": "Between columns, in points." },
                    "bleed": { "type": "array", "items": { "type": "number" }, "minItems": 4, "maxItems": 4, "description": "In the order of the margins." }
                }),
                &["name"],
            ),
            read_only: false,
            view: false,
        },
        Tool {
            name: "export_document",
            title: "Export a file",
            description: "Writes the open document, as it is now, to a file in the library's exports folder: PDF, IDML, .paged, the Office file it was opened from, the workbook it was opened from or has placed in it (csv, tsv: its first sheet), a Word document of its text, or a page as an image or an SVG. For a PDF, name a profile (print, press, proof, screen, …) or set the options; any other PDF option of doc.export, and for an image any option of paged.renderDocument, is taken by its name (lookup_api lists them). Returns the file's path and what the engine had to say.",
            input_schema: host_options(
                json!({
                    "format": { "type": "string", "enum": ["pdf", "idml", "paged", "pptx", "potx", "ppsx", "docx", "docm", "xlsx", "xlsm", "csv", "tsv", "png", "jpeg", "webp", "tiff", "gif", "bmp", "tga", "jxl", "svg"] },
                    "file": file("The file's name without extension. Default: the document's name"),
                    "pages": { "type": "string", "description": "PDF or image: a page or a range, counted from 1, like 3, 1-9 or all. Default: all in a PDF, the first as an image." },
                    "dpi": { "type": "number", "description": "Image only: the resolution. Default: 144." },
                    "profile": { "type": "string", "description": "PDF only: an export profile the other options start from." },
                    "standard": { "type": "string", "enum": ["pdf17", "pdfx4", "pdfx1a", "pdfx3"], "description": "PDF only. Default: pdf17. Every PDF/X level needs an output intent." },
                    "flattener": { "type": "string", "enum": ["vector", "raster"], "description": "PDF/X-1a and X-3 only: how transparency is flattened. Without one a document that holds transparency is refused, naming its pages and objects." },
                    "outputIntent": { "type": "string", "description": "PDF only: the output-intent profile's name. Default: the document's output intent, else its working CMYK space." },
                    "marks": { "type": "boolean", "description": "PDF only: crop and registration marks, colour bars and page info, outside the bleed." },
                    "tagged": { "type": "boolean", "description": "PDF only: a structure tree, for screen readers." }
                }),
                &["format"],
            ),
            read_only: false,
            view: false,
        },
        Tool {
            name: "package_document",
            title: "Package for print",
            description: "Collects the open document for a printer in a new folder of the library's exports: the IDML, the .paged, the linked files, the fonts, instructions and a report. Returns the folder's path and the report.",
            input_schema: host_options(
                json!({
                    "file": file("The folder's name; it must not exist yet. Default: the document's name and -package"),
                    "instructions": { "type": "string", "description": "Text for the printer, instead of the default note." },
                    "noLinks": { "type": "boolean", "description": "Leave the linked files out." },
                    "noFonts": { "type": "boolean", "description": "Leave the fonts out." },
                    "pdf": { "type": "object", "description": "Also write a PDF, with these export options (profile, standard, …)." }
                }),
                &[],
            ),
            read_only: false,
            view: false,
        },
        Tool {
            name: "preflight_document",
            title: "Preflight",
            description: "Checks the open document as `paged preflight` does: overset text, missing links and fonts, resolution, bleed, colour, and its publication contract. Returns the findings, each with its rule, severity and where it is.",
            input_schema: host_options(
                json!({
                    "profile": { "type": "string", "description": "basic (the default) or print." },
                    "print": { "type": "object", "description": "What the printer asks for: outputIntent, bleedPt, safetyPt, minPpi, errorPpi, inkLimitPct, minLinePt, spotColors." }
                }),
                &[],
            ),
            read_only: true,
            view: false,
        },
        Tool {
            name: "sign_off_document",
            title: "Sign off",
            description: "Records your approval of the open document's publication contract, as an agent's: a person signs in the editor or with `paged sign-off`. Refused while the contract is not met.",
            input_schema: schema(json!({ "note": { "type": "string", "description": "What you checked." } }), &[]),
            read_only: false,
            view: false,
        },
        Tool {
            name: "list_links",
            title: "Links",
            description: "The open document's linked files: where each points, and whether it is found, changed, missing or embedded.",
            input_schema: schema(json!({}), &[]),
            read_only: true,
            view: false,
        },
        Tool {
            name: "change_link",
            title: "Change a link",
            description: "Points a link at another file of the library's folder, reads its file again, or embeds it in the document.",
            input_schema: schema(
                json!({
                    "link": { "type": "string", "description": "The link's id, from list_links." },
                    "action": { "type": "string", "enum": ["relink", "update", "embed"] },
                    "file": { "type": "string", "description": "relink only: the new file, as a path in the library's folder, like /photo.jpg." }
                }),
                &["link", "action"],
            ),
            read_only: false,
            view: false,
        },
        Tool {
            name: "list_fonts",
            title: "Fonts",
            description: "The fonts the open document asks for, and what each is set in.",
            input_schema: schema(json!({}), &[]),
            read_only: true,
            view: false,
        },
        Tool {
            name: "fill_template",
            title: "Fill a template",
            description: "Sets the open template's fields in one step, as someone who fills it in: a value its field does not take is refused, and nothing is set.",
            input_schema: schema(
                json!({ "values": { "description": "The values by field name, as an object, or a list of { name, value }. A picture is { name, bytes }, bytes base64." } }),
                &["values"],
            ),
            read_only: false,
            view: false,
        },
        Tool {
            name: "data_bindings",
            title: "Data bindings",
            description: "The open document's data sources and what is bound to them.",
            input_schema: schema(json!({}), &[]),
            read_only: true,
            view: false,
        },
        Tool {
            name: "apply_data",
            title: "Apply data",
            description: "Fills the open document's data bindings from its sources, as `paged data apply` does. Returns what was set and what was not, with the reason.",
            input_schema: host_options(
                json!({
                    "sources": { "type": "object", "additionalProperties": { "type": "string" }, "description": "Each source's file by its id, as a path in the library's folder: { \"products\": \"/products.csv\" }." },
                    "record": { "type": "integer", "minimum": 0, "description": "The record to apply, counted from 0. Default: the one each binding was placed at." },
                    "key": { "type": "object", "description": "The record by its key instead: { \"sku\": \"P-101\" }." },
                    "allowOrigins": { "type": "array", "items": { "type": "string" }, "description": "Origins to fetch remote pictures from; each must be one the server was started with." }
                }),
                &[],
            ),
            read_only: false,
            view: false,
        },
        Tool {
            name: "lookup_api",
            title: "Look up the API",
            description: "Searches the engine's capability catalog: paged.* functions, address grammar, settable properties and their types, constraints.",
            input_schema: schema(json!({ "query": { "type": "string" } }), &["query"]),
            read_only: true,
            view: false,
        },
        Tool {
            name: "list_live_sessions",
            title: "Open editor tabs",
            description: "Your editor tabs connected to this server. Engine tools act in the tab you name; you see and can undo every step there.",
            input_schema: schema(json!({}), &[]),
            read_only: true,
            view: false,
        },
    ]
}

/// The catalog entries named in `names`.
pub fn select(names: &[&[&str]]) -> Vec<Tool> {
    let wanted: Vec<&str> = names.iter().flat_map(|n| n.iter().copied()).collect();
    catalog()
        .into_iter()
        .filter(|t| wanted.contains(&t.name))
        .collect()
}
