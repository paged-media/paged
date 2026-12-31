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

//! The command line and scripting are one surface (PM-0022 §2, engine ADR
//! 1323): every command of `cli.json` paired with its scripting
//! counterpart, every document-lifecycle function of the scripting catalog
//! paired with its command, and every flag that fills one of the host's
//! option types mapped onto the type's fields. A command with no
//! counterpart, and a lifecycle function with no command, carry the reason
//! here; the tests (`tests/it/cli_script_parity.rs`) fail on anything
//! missing, and the generated `docs/reference/cli-script-parity.json` is
//! held current.

use serde::Serialize;
use serde_json::{json, Value};

/// What a command is to scripting.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Counterpart {
    /// The script does the same through these (`paged.*` functions of the
    /// catalog, `kind.member`s of the object model). `conformance` names the
    /// byte-for-byte test that runs both doors on the same fixture.
    Script {
        members: &'static [&'static str],
        conformance: Option<&'static str>,
        note: &'static str,
    },
    /// A process mode or a tool, not a document operation.
    Process { reason: &'static str },
    /// A gap with its reason and what closes it.
    Pending { reason: &'static str },
}

const fn script(
    members: &'static [&'static str],
    conformance: Option<&'static str>,
) -> Counterpart {
    Counterpart::Script {
        members,
        conformance,
        note: "",
    }
}

const fn noted(
    members: &'static [&'static str],
    conformance: Option<&'static str>,
    note: &'static str,
) -> Counterpart {
    Counterpart::Script {
        members,
        conformance,
        note,
    }
}

const READ: &[&str] = &["paged.read", "document.read"];

/// Every command (a leaf of the command tree), as `cli.json` names it.
pub const COMMANDS: &[(&str, Counterpart)] = &[
    (
        "render",
        script(
            &["document.render", "paged.renderDocument"],
            Some("render_png"),
        ),
    ),
    (
        "inspect",
        noted(
            &[
                "paged.documentInfo",
                "paged.pages",
                "paged.stories",
                "paged.digest",
            ],
            Some("inspect"),
            "a report of the document's info, pages, stories and page digests, each a script read",
        ),
    ),
    (
        "export",
        script(
            &["document.export", "paged.exportDocument"],
            Some("export_pdf_idml_paged"),
        ),
    ),
    (
        "script",
        Counterpart::Process {
            reason: "the door scripts run through: it starts the application host a script \
                     opens, saves and exports documents on",
        },
    ),
    (
        "package",
        script(
            &["document.package", "paged.packageDocument"],
            Some("package_folder"),
        ),
    ),
    (
        "new",
        script(&["paged.create", "document.save"], Some("new_document")),
    ),
    (
        "gen emit",
        Counterpart::Process {
            reason: "a development tool: writes the engine's generated test fixtures, no document \
                     is open",
        },
    ),
    (
        "gen emit-all",
        Counterpart::Process {
            reason: "a development tool: writes every generated test fixture",
        },
    ),
    (
        "diff",
        Counterpart::Process {
            reason: "the fidelity harness: compares two PNG files, no document is open",
        },
    ),
    ("read layers", script(READ, Some("reads"))),
    ("read collection", script(READ, Some("reads"))),
    ("read frame-chain", script(READ, Some("reads"))),
    ("read story-content", script(READ, Some("reads"))),
    (
        "read style-properties",
        script(READ, Some("reads_of_the_model")),
    ),
    (
        "read placeholders",
        script(READ, Some("reads_of_the_model")),
    ),
    (
        "read color-preview",
        script(READ, Some("reads_of_the_model")),
    ),
    (
        "read color-compute",
        script(READ, Some("reads_of_the_model")),
    ),
    (
        "read gradient-detail",
        script(READ, Some("reads_of_the_model")),
    ),
    ("read element-properties", script(READ, Some("reads"))),
    ("read snippet", script(READ, Some("reads_of_the_model"))),
    ("read element-geometry", script(READ, Some("reads"))),
    (
        "read group-leaves",
        script(READ, Some("reads_of_the_model")),
    ),
    (
        "read path-anchors",
        script(READ, Some("reads_of_the_model")),
    ),
    (
        "read text-outlines",
        script(READ, Some("reads_of_the_model")),
    ),
    (
        "read snap-point",
        noted(
            READ,
            Some("reads_of_the_model"),
            "--grid first turns the session's grid snapping on (SetSnapSettings), a setting \
             rather than a read",
        ),
    ),
    (
        "read planar-regions",
        script(READ, Some("reads_of_the_model")),
    ),
    ("read measure-text", script(READ, Some("reads_with_a_font"))),
    ("read placed-asset", script(READ, Some("reads_of_bytes"))),
    ("read font-face", script(READ, Some("reads_of_bytes"))),
    ("read swatch-library", script(READ, Some("reads_of_bytes"))),
    (
        "read provenance",
        script(
            &["paged.provenance", "paged.read", "document.read"],
            Some("reads_with_a_function"),
        ),
    ),
    (
        "read style-impact",
        script(
            &["paged.styleImpact", "paged.read", "document.read"],
            Some("reads_with_a_function"),
        ),
    ),
    (
        "read explain",
        script(
            &["paged.explain", "paged.read", "document.read"],
            Some("reads_with_a_function"),
        ),
    ),
    (
        "read ink-at",
        script(
            &["paged.inkAt", "paged.read", "document.read"],
            Some("reads_with_a_function"),
        ),
    ),
    (
        "read lookup",
        script(
            &["paged.lookup", "paged.read", "document.read"],
            Some("reads_with_a_function"),
        ),
    ),
    (
        "read page-delete-consequences",
        script(
            &[
                "paged.pageDeleteConsequences",
                "paged.read",
                "document.read",
            ],
            Some("reads_with_a_function"),
        ),
    ),
    (
        "place",
        script(&["frame.place", "paged.placeFile"], Some("place_file")),
    ),
    (
        "bake",
        noted(
            &["frame.bake", "paged.bakeWebFrame"],
            Some("web_frames"),
            "the command line bakes the frames named, or every one, and writes the document \
             after; a script saves it (doc.save)",
        ),
    ),
    ("set", script(&["paged.set"], Some("set_property"))),
    ("get", script(&["paged.get"], Some("get_property"))),
    (
        "invoke",
        noted(
            &["paged.batch", "paged.invoke"],
            Some("invoke_operation"),
            "an operation by name and arguments: what paged.batch applies (scripts also call \
             each by its named paged.* function), or a typed command by its id, as \
             paged.invoke runs it",
        ),
    ),
    (
        "ops",
        noted(
            &["paged.commands"],
            Some("commands_are_the_same"),
            "the operations and the modules' commands; a script's list has each one's argument \
             types",
        ),
    ),
    (
        "data batch",
        script(&["paged.dataBatch"], Some("data_batch")),
    ),
    (
        "preflight",
        script(
            &["document.preflight", "paged.preflight"],
            Some("preflight"),
        ),
    ),
    (
        "sign-off",
        noted(
            &["document.signOff", "paged.signOff"],
            Some("sign_off__feat__data_sign_off"),
            "the command line writes the document after; a script saves it (doc.save)",
        ),
    ),
    (
        "snippet export",
        script(
            &["document.exportSnippet", "paged.exportSnippet"],
            Some("snippets"),
        ),
    ),
    (
        "snippet place",
        script(
            &["document.placeSnippet", "paged.placeSnippet"],
            Some("snippets"),
        ),
    ),
    (
        "data bindings",
        script(
            &["document.dataBindings", "paged.dataBindings"],
            Some("data_bindings"),
        ),
    ),
    (
        "data apply",
        script(
            &["document.dataApply", "paged.dataApply"],
            Some("data_apply"),
        ),
    ),
    (
        "data candidate",
        script(
            &["document.dataCandidate", "paged.dataCandidate"],
            Some("data_candidate"),
        ),
    ),
    (
        "data override",
        noted(
            &["document.dataOverride", "paged.dataOverride"],
            Some("data_override"),
            "the command line writes the document after; a script saves it (doc.save)",
        ),
    ),
    (
        "data compose",
        noted(
            &["document.dataCompose", "paged.dataCompose"],
            Some("data_compose"),
            "the command line writes the document after; a script saves it (doc.save)",
        ),
    ),
    (
        "data publish",
        noted(
            &["document.dataPublish", "paged.dataPublish"],
            Some("data_publish"),
            "the command line writes the released document and its manifest; a script saves \
             the released document itself (doc.save)",
        ),
    ),
    (
        "data merge",
        script(
            &["document.dataMerge", "paged.dataMerge"],
            Some("data_merge"),
        ),
    ),
    ("parts list", script(READ, Some("parts"))),
    ("parts read", script(READ, Some("parts"))),
    (
        "parts write",
        Counterpart::Pending {
            reason: "writing a .paged container's part is the modules' door (the plug-in host's \
                     parts); paged.* has no part write yet",
        },
    ),
    (
        "parts delete",
        Counterpart::Pending {
            reason: "deleting a container part is the modules' door, as writing one is",
        },
    ),
    ("query", script(&["paged.query"], Some("reads"))),
    (
        "comments",
        Counterpart::Process {
            reason: "reads the comment annotations of a PDF file; no document is open",
        },
    ),
    (
        "describe",
        Counterpart::Process {
            reason: "describes the API itself (the scripting catalog and the protocol); a script \
                     reads its rows as paged.schema",
        },
    ),
    ("digest", script(&["paged.digest"], Some("reads"))),
    (
        "session",
        Counterpart::Process {
            reason: "a process mode: the NDJSON session a host drives",
        },
    ),
    (
        "mcp",
        Counterpart::Process {
            reason: "a process mode: the MCP server a model drives (its run_script tool is a \
                     paged.* script)",
        },
    ),
    (
        "serve",
        Counterpart::Process {
            reason:
                "a process mode: the HTTP service (engine ADR 1324; `engine-serve` its alias), \
                     whose /run opens, fills, runs a paged.* script, renders and exports on an \
                     application host through these same functions",
        },
    ),
    (
        "ids serve",
        Counterpart::Process {
            reason: "a process mode: InDesign Server's SOAP interface (engine ADR 1325), whose \
                     RunScript runs an InDesign script on an application host",
        },
    ),
    (
        "jobs serve",
        Counterpart::Process {
            reason: "a process mode: the job API (engine ADR 1360), whose operations run \
                     export, data merge, relink, the reports, package and scripts on an \
                     application host through the functions these commands call",
        },
    ),
    (
        "jobs submit",
        Counterpart::Process {
            reason: "a client of the job API: it sends a job to a server; the job's operation \
                     is the command's own (export, data merge, …)",
        },
    ),
    (
        "jobs status",
        Counterpart::Process {
            reason: "a client of the job API: it reads a job's status from a server; no \
                     document is open",
        },
    ),
    (
        "jobs result",
        Counterpart::Process {
            reason: "a client of the job API: it downloads a finished job's outputs; no \
                     document is open",
        },
    ),
    (
        "jobs cancel",
        Counterpart::Process {
            reason: "a client of the job API: it cancels a job on a server; no document is open",
        },
    ),
    (
        "jobs list",
        Counterpart::Process {
            reason: "a client of the job API: it lists a server's jobs; no document is open",
        },
    ),
    (
        "ids run",
        Counterpart::Process {
            reason:
                "runs an InDesign script (the compatibility adapter's language, not paged.*) as \
                     RunScript runs it",
        },
    ),
    (
        "ids wsdl",
        Counterpart::Process {
            reason: "prints the SOAP interface's description; no document is open",
        },
    ),
    (
        "ids converter",
        Counterpart::Process {
            reason: "prints a script for InDesign itself (it converts InDesign documents to IDML \
                     there); no document is open in paged",
        },
    ),
    (
        "links list",
        script(
            &["document.links", "paged.documentLinks"],
            Some("links_list"),
        ),
    ),
    (
        "links relink",
        script(&["link.relink", "paged.relinkLink"], Some("links_relink")),
    ),
    (
        "links embed",
        script(&["link.embed", "paged.embedLink"], Some("links_embed")),
    ),
    (
        "fonts",
        script(&["document.fonts", "paged.documentFonts"], Some("fonts")),
    ),
    (
        "xml import",
        script(
            &[
                "document.importXml",
                "xmlElement.importXml",
                "paged.importXml",
            ],
            Some("xml_import"),
        ),
    ),
    (
        "xml place",
        script(&["xmlElement.place", "paged.placeXml"], Some("xml_place")),
    ),
    (
        "xml export",
        script(
            &[
                "document.exportXml",
                "xmlElement.exportXml",
                "paged.exportXml",
            ],
            Some("xml_export"),
        ),
    ),
    (
        "xml xpath",
        script(
            &[
                "document.evaluateXPath",
                "xmlElement.evaluateXPath",
                "paged.evaluateXPath",
            ],
            Some("xml_xpath"),
        ),
    ),
    (
        "template fields",
        script(&["paged.templateFields"], Some("template")),
    ),
    (
        "template fill",
        script(
            &["document.fillTemplate", "paged.fillTemplate"],
            Some("template"),
        ),
    ),
    (
        "template check",
        noted(
            &["paged.open", "document.fillTemplate", "paged.digest"],
            Some("template_check"),
            "a verdict the command composes: the template refilled with the submission's values, \
             compared page by page; a script composes it from the same three",
        ),
    ),
    (
        "template kinds",
        script(&["paged.templateFieldKinds"], Some("template_kinds")),
    ),
    (
        "template ingest",
        script(&["paged.openAsTemplate"], Some("template_ingest")),
    ),
    (
        "library import",
        Counterpart::Process {
            reason: "the local library `paged mcp` serves: a process's store, not a document \
                     operation",
        },
    ),
    (
        "library list",
        Counterpart::Process {
            reason: "the local library `paged mcp` serves",
        },
    ),
    (
        "library push",
        Counterpart::Process {
            reason: "the library's versions, sent to a paged.server with the person's token",
        },
    ),
    (
        "library pull",
        Counterpart::Process {
            reason: "a paged.server's versions, brought into the library",
        },
    ),
    (
        "library clone",
        Counterpart::Process {
            reason: "a paged.server's repository, opened in the library",
        },
    ),
];

/// Every document-lifecycle function of the catalog (`kind: document`) and
/// its command, or why a command line has none.
pub const CAPABILITIES: &[(&str, Result<&str, &str>)] = &[
    ("paged.open", Ok("export")),
    ("paged.create", Ok("new")),
    (
        "paged.documents",
        Err("a command works on one document: the one its DOC names"),
    ),
    (
        "paged.activeDocument",
        Err("a command works on one document: the one its DOC names"),
    ),
    (
        "paged.activateDocument",
        Err("a command works on one document: the one its DOC names"),
    ),
    (
        "paged.selectDocument",
        Err("a command works on one document: the one its DOC names"),
    ),
    ("paged.documentInfo", Ok("inspect")),
    ("paged.saveDocument", Ok("export")),
    (
        "paged.closeDocument",
        Err("a command's document closes when the command ends; -o saves it first"),
    ),
    ("paged.exportDocument", Ok("export")),
    ("paged.renderDocument", Ok("render")),
    ("paged.packageDocument", Ok("package")),
    ("paged.placeFile", Ok("place")),
    ("paged.bakeWebFrame", Ok("bake")),
    ("paged.fillTemplate", Ok("template fill")),
    ("paged.templateFieldKinds", Ok("template kinds")),
    ("paged.openAsTemplate", Ok("template ingest")),
    ("paged.dataMerge", Ok("data merge")),
    ("paged.preflight", Ok("preflight")),
    ("paged.signOff", Ok("sign-off")),
    ("paged.exportSnippet", Ok("snippet export")),
    ("paged.placeSnippet", Ok("snippet place")),
    ("paged.dataBindings", Ok("data bindings")),
    ("paged.dataApply", Ok("data apply")),
    ("paged.dataCandidate", Ok("data candidate")),
    ("paged.dataPublish", Ok("data publish")),
    ("paged.dataOverride", Ok("data override")),
    ("paged.dataCompose", Ok("data compose")),
    ("paged.dataBatch", Ok("data batch")),
    ("paged.exportProfiles", Ok("export")),
    ("paged.documentLinks", Ok("links list")),
    ("paged.relinkLink", Ok("links relink")),
    (
        "paged.updateLink",
        Err(
            "a command reads every link afresh when it opens its document; reading one again \
             is for a document a script or a server keeps open",
        ),
    ),
    ("paged.embedLink", Ok("links embed")),
    ("paged.documentFonts", Ok("fonts")),
    ("paged.importXml", Ok("xml import")),
    ("paged.exportXml", Ok("xml export")),
    ("paged.evaluateXPath", Ok("xml xpath")),
];

/// The flags that fill one of the host's option types, mapped onto its
/// fields.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionMap {
    /// Where the flags are: a flattened group (`DocumentOptions`,
    /// `PdfOptions`) or a command's own (`render`).
    pub flags: &'static str,
    /// The host's option type they fill.
    pub host_type: &'static str,
    /// Each flag (by its long name, or a positional by its id) and the
    /// fields it fills.
    pub fields: &'static [(&'static str, &'static [&'static str])],
    /// The type's fields no flag fills, and why.
    pub unflagged: &'static [(&'static str, &'static str)],
    /// The command's flags that are not options of the type (its document,
    /// its output, how it prints), and why.
    pub not_options: &'static [(&'static str, &'static str)],
}

pub const OPTION_MAPS: &[OptionMap] = &[
    OptionMap {
        flags: "DocumentOptions",
        host_type: "OpenOptions",
        fields: &[
            ("fonts", &["fonts"]),
            ("font-family", &["fontFamily"]),
            ("font", &["font"]),
            ("no-default-font", &["noDefaultFont"]),
            ("cmyk-profile", &["cmykProfile"]),
            ("font-folder", &["fontFolders"]),
            ("no-system-fonts", &["noSystemFonts"]),
            ("link-folder", &["linkFolders"]),
            ("link-map", &["linkMap"]),
            ("pdf-mode", &["pdf"]),
            ("pdf-max-pages", &["pdf"]),
            ("no-pdf-comments", &["pdf"]),
            ("csv-locale", &["csvLocale"]),
        ],
        unflagged: &[
            (
                "copy",
                "a command opens its document to read it or to write -o; it never saves over it, \
                 so it has no use for an untitled copy",
            ),
            (
                "saveTo",
                "a command writes where -o says; it never saves in place, so it has no use for \
                 another file to save to",
            ),
        ],
        not_options: &[],
    },
    OptionMap {
        flags: "PdfOptions",
        host_type: "PdfExportOptions",
        fields: &[
            ("profile", &["profile"]),
            ("standard", &["standard"]),
            ("output-intent", &["outputIntent"]),
            ("output-condition", &["outputCondition"]),
            ("marks", &["marks"]),
            ("pages", &["pageFrom", "pageTo"]),
            ("title", &["title"]),
            ("bookmarks", &["bookmarks"]),
            ("heading-outline", &["headingOutline"]),
            ("tagged", &["tagged"]),
            ("articles-reading-order", &["articlesReadingOrder"]),
            ("comments", &["comments"]),
            ("bleed", &["bleed"]),
            ("downsample-ppi", &["downsamplePpi"]),
            ("crop-marks", &["cropMarks"]),
            ("registration-marks", &["registrationMarks"]),
            ("color-bars", &["colorBars"]),
            ("page-info", &["pageInfo"]),
            ("marks-offset", &["marksOffset"]),
            ("downsample-above-ppi", &["downsampleAbovePpi"]),
            ("gray-downsample-ppi", &["grayDownsamplePpi"]),
            ("gray-downsample-above-ppi", &["grayDownsampleAbovePpi"]),
            ("mono-downsample-ppi", &["monoDownsamplePpi"]),
            ("mono-downsample-above-ppi", &["monoDownsampleAbovePpi"]),
            ("image-compression", &["imageCompression"]),
            ("jpeg-quality", &["jpegQuality"]),
            ("font-subset-below", &["fontSubsetBelow"]),
            ("restricted-font-policy", &["restrictedFontPolicy"]),
            ("pdf-version", &["pdfVersion"]),
            ("no-hyperlinks", &["hyperlinks"]),
            ("include-slug", &["includeSlug"]),
            ("color-policy", &["colorPolicy"]),
            ("flattener", &["flattener"]),
            ("flattener-preset", &["flattenerPreset"]),
            ("flatten-text", &["flattenText"]),
            ("color-destination", &["colorDestination"]),
            ("icc-profiles", &["iccProfiles"]),
            ("effect-dpi", &["effectDpi"]),
            ("effect-compression", &["effectCompression"]),
            ("rich-black", &["richBlack"]),
        ],
        unflagged: &[],
        not_options: &[],
    },
    OptionMap {
        flags: "render",
        host_type: "RenderOptions",
        fields: &[
            ("page", &["page"]),
            ("all", &["all"]),
            ("dpi", &["dpi"]),
            ("pages", &["pages"]),
            ("spreads", &["spreads"]),
            ("item", &["item"]),
            ("format", &["format"]),
            ("quality", &["quality"]),
            ("color-space", &["colorSpace"]),
            ("no-anti-alias", &["antiAlias"]),
            ("bleed", &["bleed"]),
            ("transparent", &["transparent"]),
            ("plates", &["plates"]),
            ("plate-mode", &["plateMode"]),
            ("svg-text", &["svgText"]),
            ("minify", &["minify"]),
            ("precision", &["precision"]),
        ],
        unflagged: &[],
        not_options: &[
            ("doc", "the document: paged.open's path"),
            ("out", "the file written: the render's path"),
        ],
    },
    OptionMap {
        flags: "package",
        host_type: "PackageOptions",
        fields: &[
            ("instructions", &["instructions"]),
            ("no-paged", &["noPaged"]),
            ("no-idml", &["noIdml"]),
            ("no-links", &["noLinks"]),
            ("no-fonts", &["noFonts"]),
            ("no-report", &["noReport"]),
            ("pdf", &["pdf"]),
        ],
        unflagged: &[],
        not_options: &[
            ("doc", "the document: paged.open's path"),
            ("out", "the folder written: the package's path"),
            (
                "json",
                "how the command prints its report; a script receives it as a value",
            ),
        ],
    },
    OptionMap {
        flags: "place",
        host_type: "PlaceOptions",
        fields: &[
            ("fit", &["fit"]),
            ("transform", &["transform"]),
            ("page", &["page"]),
            ("artwork", &["artwork"]),
            ("layers", &["layers"]),
            ("sheet", &["sheet"]),
            ("range", &["range"]),
            ("chart", &["chart"]),
            ("headings", &["headings"]),
            ("gridlines", &["gridlines"]),
        ],
        unflagged: &[(
            "csvLocale",
            "a command reads every file in one language: the document's --csv-locale",
        )],
        not_options: &[
            ("doc", "the document: paged.open's path"),
            ("frame", "the frame placed into: the call's frame"),
            ("image", "the file placed: the call's path"),
            ("out", "the file written: doc.save's path"),
        ],
    },
    OptionMap {
        flags: "xml import",
        host_type: "XmlImportOptions",
        fields: &[
            ("mode", &["mode"]),
            ("under", &["under"]),
            ("ignore-whitespace", &["ignoreWhitespace"]),
            ("text-only", &["textOnly"]),
            ("no-clone-repeats", &["cloneRepeats"]),
        ],
        unflagged: &[],
        not_options: &[
            ("doc", "the document: the one the call acts on"),
            (
                "file",
                "the file imported: the call's path (a script may pass the XML itself)",
            ),
            ("out", "the file written: doc.save's path"),
        ],
    },
    OptionMap {
        flags: "xml export",
        host_type: "XmlExportOptions",
        fields: &[
            ("from", &["from"]),
            ("character-references", &["characterReferences"]),
        ],
        unflagged: &[],
        not_options: &[
            ("doc", "the document: the one the call acts on"),
            ("out", "the file written: the call's path"),
        ],
    },
    OptionMap {
        flags: "snippet place",
        host_type: "PlaceSnippetOptions",
        fields: &[("page", &["page"]), ("at", &["at"])],
        unflagged: &[],
        not_options: &[
            ("doc", "the document: paged.open's path"),
            ("snippet", "the .idms placed: the call's source"),
            ("out", "the file written: doc.save's path"),
        ],
    },
    OptionMap {
        flags: "preflight",
        host_type: "PreflightOptions",
        fields: &[("profile", &["profile"]), ("spec", &["print", "design"])],
        unflagged: &[],
        not_options: &[
            ("doc", "the document: paged.open's path"),
            (
                "strict",
                "how the command exits; a script reads the report's `ok`",
            ),
            (
                "json",
                "how the command prints its report; a script receives it as a value",
            ),
        ],
    },
    OptionMap {
        flags: "data apply",
        host_type: "DataApplyOptions",
        fields: &[
            ("source", &["sources"]),
            ("record", &["record"]),
            ("key", &["key"]),
            ("date", &["evaluationDate"]),
            ("locale", &["locale"]),
            ("allow-origin", &["allowOrigins"]),
        ],
        unflagged: &[
            (
                "records",
                "a range of records is checked by a candidate (paged data candidate --records)",
            ),
            (
                "proof",
                "a proof is reproduced by a production run (paged data publish --proof)",
            ),
            (
                "approved",
                "the signed pages are reproduced by a production run (paged data publish --approved)",
            ),
            (
                "lowered",
                "the command line lowers the recipe's bindings; a plug-in hands the content its \
                 data engine lowered to a script's dataApply",
            ),
            (
                "preview",
                "a preview of lowered content; the command line previews the recipe's own with \
                 paged data candidate",
            ),
        ],
        not_options: &[
            ("doc", "the document: paged.open's path"),
            ("out", "the file written: doc.save's path"),
            (
                "strict",
                "whether --out is written: a script reads its report's failed bindings, queries and sources (the rule --strict applies, engine ADR 1383) and saves or not",
            ),
            (
                "json",
                "how the command prints its report; a script receives it as a value",
            ),
        ],
    },
    OptionMap {
        flags: "data candidate",
        host_type: "DataApplyOptions",
        fields: &[
            ("source", &["sources"]),
            ("record", &["record"]),
            ("key", &["key"]),
            ("date", &["evaluationDate"]),
            ("locale", &["locale"]),
            ("allow-origin", &["allowOrigins"]),
            ("records", &["records"]),
        ],
        unflagged: &[
            (
                "proof",
                "a proof is reproduced by a production run (paged data publish --proof)",
            ),
            (
                "approved",
                "the signed pages are reproduced by a production run (paged data publish --approved)",
            ),
            (
                "lowered",
                "the command line lowers the recipe's bindings; a plug-in hands the content its \
                 data engine lowered to a script's dataApply",
            ),
            (
                "preview",
                "a preview of lowered content; the command line previews the recipe's own with \
                 paged data candidate",
            ),
        ],
        not_options: &[
            ("doc", "the document: paged.open's path"),
            (
                "png",
                "images of the candidate's pages: a script renders a document it holds (doc.render)",
            ),
            (
                "json",
                "how the command prints its report; a script receives it as a value",
            ),
        ],
    },
    OptionMap {
        flags: "template ingest",
        host_type: "OpenAsTemplateOptions",
        fields: &[("names", &["names"]), ("placeholders", &["placeholders"])],
        unflagged: &[],
        not_options: &[
            ("doc", "the document: paged.open's path"),
            ("out", "the file written: doc.save's path"),
            (
                "json",
                "how the command prints its report; a script receives it as a value",
            ),
        ],
    },
    OptionMap {
        flags: "sign-off",
        host_type: "SignOffOptions",
        fields: &[
            ("by", &["by"]),
            ("note", &["note"]),
            ("at", &["at"]),
            ("data-errors", &["dataErrors"]),
        ],
        unflagged: &[],
        not_options: &[
            ("doc", "the document: paged.open's path"),
            ("out", "the file written: doc.save's path"),
            (
                "json",
                "how the command prints its report; a script receives it as a value",
            ),
        ],
    },
    OptionMap {
        flags: "data override",
        host_type: "DataOverrideOptions",
        fields: &[
            ("binding", &["binding"]),
            ("field", &["field"]),
            ("value", &["value"]),
            ("clear", &["clear"]),
            ("on-source-change", &["onSourceChange"]),
            ("source", &["sources"]),
            ("record", &["record"]),
            ("key", &["key"]),
            ("date", &["evaluationDate"]),
            ("locale", &["locale"]),
            ("allow-origin", &["allowOrigins"]),
        ],
        unflagged: &[],
        not_options: &[
            ("doc", "the document: paged.open's path"),
            ("out", "the file written: doc.save's path"),
            (
                "json",
                "how the command prints its report; a script receives it as a value",
            ),
        ],
    },
    OptionMap {
        flags: "data compose",
        host_type: "DataComposeOptions",
        fields: &[
            ("group", &["group"]),
            ("page", &["page"]),
            ("query", &["query"]),
            ("field", &["fields"]),
            ("by", &["by"]),
            ("columns", &["columns"]),
            ("column-gap", &["columnGapPt"]),
            ("row-gap", &["rowGapPt"]),
            ("preview", &["preview"]),
            ("image-field", &["imageFields"]),
            ("fit", &["fit"]),
            ("image-base", &["imageBase"]),
            ("source", &["sources"]),
            ("date", &["evaluationDate"]),
            ("locale", &["locale"]),
            ("allow-origin", &["allowOrigins"]),
        ],
        unflagged: &[
            (
                "records",
                "the command line composes the records of the document's own query, read from \
                 --source; a script hands records it queried",
            ),
            (
                "key",
                "with --source the recipe's query names its key fields; key goes with records",
            ),
            (
                "plan",
                "the command line plans a catalogue from the document's bound fields over \
                 --source; a plug-in hands the plan its data engine made",
            ),
            (
                "flow",
                "the command line writes the recipe's record flows with paged data apply; a \
                 plug-in hands the flow its data engine paginated",
            ),
            ("binding", "the binding of a paginated flow, with flow"),
            (
                "kept",
                "the command line reads the texts kept per record from the document's recipe; a \
                 plug-in hands those its data engine keeps, with records",
            ),
            (
                "docLabel",
                "a plug-in's session names its document label, set in the write's undo step; the \
                 command line writes the recipe with the document",
            ),
        ],
        not_options: &[
            ("doc", "the document: paged.open's path"),
            ("out", "the file written: doc.save's path"),
            (
                "json",
                "how the command prints its report; a script receives it as a value",
            ),
        ],
    },
    OptionMap {
        flags: "data publish",
        host_type: "DataApplyOptions",
        fields: &[
            ("source", &["sources"]),
            ("record", &["record"]),
            ("key", &["key"]),
            ("date", &["evaluationDate"]),
            ("locale", &["locale"]),
            ("allow-origin", &["allowOrigins"]),
            ("proof", &["proof"]),
            ("approved", &["approved"]),
        ],
        unflagged: &[
            (
                "records",
                "a production run publishes one document; a range is checked by a candidate",
            ),
            (
                "lowered",
                "the command line lowers the recipe's bindings; a plug-in hands the content its \
                 data engine lowered to a script's dataApply",
            ),
            (
                "preview",
                "a preview of lowered content; the command line previews the recipe's own with \
                 paged data candidate",
            ),
        ],
        not_options: &[
            ("doc", "the document: paged.open's path"),
            ("out", "the published document: doc.save's path"),
            ("manifest", "the manifest the command line writes after the output"),
            (
                "json",
                "how the command prints its report; a script receives it as a value",
            ),
        ],
    },
    OptionMap {
        flags: "data merge",
        host_type: "DataMergeOptions",
        fields: &[
            ("per-page", &["recordsPerPage"]),
            ("arrange", &["arrange"]),
            ("row-spacing", &["rowSpacing"]),
            ("column-spacing", &["columnSpacing"]),
            ("remove-blank-lines", &["removeBlankLines"]),
            ("records", &["records"]),
            ("keep-template", &["template"]),
            ("page", &["page"]),
            ("fit", &["fit"]),
            ("image-field", &["imageFields"]),
            ("delimiter", &["delimiter"]),
            ("encoding", &["encoding"]),
        ],
        unflagged: &[
            (
                "frames",
                "a caller that re-merges into a live document (paged.data in the editor) names \
                 the template frames it read; a command merges every merge frame of the page",
            ),
            (
                "label",
                "the label paged.data finds its earlier merge by; a command writes a new \
                 document and replaces nothing",
            ),
            (
                "storedTemplate",
                "the template an earlier merge in the same live document consumed; a command \
                 opens its template afresh",
            ),
            (
                "imageBase",
                "where a records merge's image references resolve; a command's data source is \
                 a file, and its images are read beside it",
            ),
        ],
        not_options: &[
            ("doc", "the document: paged.open's path"),
            ("source", "the data source: the call's input path"),
            ("out", "the file written: doc.save's path"),
            (
                "json",
                "how the command prints its report; a script receives it as a value",
            ),
        ],
    },
    OptionMap {
        flags: "new",
        host_type: "NewDocument",
        fields: &[
            ("profile", &["profile"]),
            ("size", &["size"]),
            ("pages", &["pages"]),
            ("facing", &["facing"]),
            ("orientation", &["orientation"]),
            ("margins", &["margins"]),
            ("columns", &["columns"]),
            ("gutter", &["gutter"]),
            ("bleed", &["bleed"]),
            ("slug", &["slug"]),
        ],
        unflagged: &[
            (
                "widthPt",
                "the command line spells a page size with --size: a name or WxH in points",
            ),
            (
                "heightPt",
                "the command line spells a page size with --size: a name or WxH in points",
            ),
        ],
        not_options: &[
            (
                "format",
                "what is written: doc.save's path names it by its extension",
            ),
            ("out", "the file written: doc.save's path"),
        ],
    },
];

/// The table as `docs/reference/cli-script-parity.json` holds it.
pub fn table() -> Value {
    let pairs = COMMANDS
        .iter()
        .filter(|(_, c)| matches!(c, Counterpart::Script { .. }))
        .count();
    let process = COMMANDS
        .iter()
        .filter(|(_, c)| matches!(c, Counterpart::Process { .. }))
        .count();
    let pending = COMMANDS.len() - pairs - process;
    json!({
        "about": "The command line and scripting are one surface (PM-0022 §2, engine ADR 1323): \
                  every command of paged-cli/cli.json with its scripting counterpart, every \
                  document-lifecycle function of the scripting catalog with its command, every \
                  flag that fills a host option type with the fields it fills. Generated from \
                  paged-cli's parity table (`cargo run -p paged-cli --example \
                  emit-cli-script-parity`); tests fail on a command or a function with no \
                  counterpart and no recorded reason, on a flag and a field that do not map, and \
                  while this file is stale. `conformance` names the test that runs both doors on \
                  one fixture and compares the outputs byte for byte.",
        "summary": {
            "commands": COMMANDS.len(),
            "pairs": pairs,
            "process": process,
            "pending": pending,
            "capabilities": CAPABILITIES.len(),
            "capabilitiesWithACommand": CAPABILITIES.iter().filter(|(_, c)| c.is_ok()).count(),
        },
        "commands": COMMANDS.iter().map(|(command, c)| json!({ "command": command, "counterpart": c })).collect::<Vec<_>>(),
        "capabilities": CAPABILITIES.iter().map(|(f, c)| match c {
            Ok(command) => json!({ "function": f, "command": command }),
            Err(reason) => json!({ "function": f, "reason": reason }),
        }).collect::<Vec<_>>(),
        "options": OPTION_MAPS.iter().map(|m| json!({
            "flags": m.flags,
            "hostType": m.host_type,
            "fields": m.fields.iter().map(|(flag, fields)| json!({ "flag": flag, "fields": fields })).collect::<Vec<_>>(),
            "unflagged": m.unflagged.iter().map(|(field, reason)| json!({ "field": field, "reason": reason })).collect::<Vec<_>>(),
            "notOptions": m.not_options.iter().map(|(flag, reason)| json!({ "flag": flag, "reason": reason })).collect::<Vec<_>>(),
        })).collect::<Vec<_>>(),
    })
}
