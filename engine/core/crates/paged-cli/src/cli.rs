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

//! The command tree — the CLI's surface as a TYPE, and as data.
//!
//! These lived in `main.rs`, which meant the only way to ask what the
//! CLI could do was to run `--help` and read prose. docs.paged.media had
//! no `paged` page at all for exactly that reason: the alternative to
//! generating one was writing a second copy of this tree by hand, which
//! drifts the first time a flag is added.
//!
//! So the tree lives in the library, and [`surface`] walks it. The
//! committed artifact `crates/paged-cli/cli.json` is what the docs
//! generate from, and `cli_json_artifact_is_current` fails when the two
//! disagree.

use std::path::PathBuf;

use clap::{CommandFactory, Parser, Subcommand};
use paged_host_api::DOCUMENT_EXTENSIONS;
use serde_json::{json, Value};

use crate::export::PdfOptions;
use crate::options::{DocumentOptions, RoleOption};
use crate::script::ScriptOptions;

/// The files a command that takes a document opens.
fn opened_files() -> String {
    // InDesign's own are in the list to be refused with what to do.
    let opened = DOCUMENT_EXTENSIONS.iter().filter(|e| !e.starts_with("ind"));
    let all: Vec<String> = opened.map(|e| format!(".{e}")).collect();
    format!(
        "Documents it opens (by content, whatever the name says): {}",
        all.join(", ")
    )
}

#[derive(Parser)]
#[command(
    name = "paged",
    version = crate::VERSION,
    about = "Open, author, render, export and verify paged documents.",
    long_about = None,
    after_help = opened_files()
)]
pub struct Cli {
    #[command(subcommand)]
    pub command: Command,
}

#[derive(Subcommand)]
pub enum Command {
    /// Draw pages, spreads or an item as pictures: PNG, JPEG, SVG and more.
    Render {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// Page to render: a 1-based number or a page id. Default: 1.
        #[arg(long)]
        page: Option<String>,
        /// Render every page; `-o` must then be a directory.
        #[arg(long)]
        all: bool,
        /// Resolution. 72 makes one pixel one point; an SVG has none.
        #[arg(long, default_value_t = paged_host::render::DEFAULT_DPI)]
        dpi: f32,
        #[command(flatten)]
        image: ImageArgs,
        /// Output file, its extension naming the format (or directory, with
        /// `--all`).
        #[arg(short, long)]
        out: PathBuf,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Report what the engine made of a document.
    Inspect {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// Emit JSON instead of a table.
        #[arg(long)]
        json: bool,
        /// With `--json`: every story's composed lines per paragraph
        /// (`storyLines`), to hold a document's line breaks to a reference.
        #[arg(long)]
        story_lines: bool,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Write the document out as PDF, IDML, `.paged` or an Office file.
    ///
    /// A document opened from an Office file (or saved from one as `.paged`)
    /// is written back as that file, with what changed since: a presentation,
    /// a template or a show; a Word document. Any document with text can be
    /// written as a new Word document.
    Export {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// pdf | idml | paged | pptx | potx | ppsx | docx | docm. Default: what the
        /// output's extension names, else pdf. One that contradicts the
        /// extension is refused.
        #[arg(long)]
        format: Option<String>,
        /// Output file. The PDF flags below are refused for any other
        /// format.
        #[arg(short, long)]
        out: PathBuf,
        #[command(flatten)]
        pdf: PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Author a document by running a `.js` file against it.
    ///
    /// Every image link the script makes with `paged.placeImage(frame,
    /// uri)` is then embedded from disk — the uri absolute, `file://`, or
    /// relative to the script's folder, the document's folder, then the
    /// working directory — an `.svg` as native page items in the frame's
    /// box. A link no file serves stays a link, with a warning.
    ///
    /// The script runs on the application host: it can open, create, save,
    /// export and close documents itself (`paged.open`, `paged.create`,
    /// `doc.save`, `doc.export`, `doc.close`), in the sandbox `--mount`
    /// names (the working directory at `/` when none is named). DOC, when
    /// given, is open and active when the script starts.
    #[command(allow_missing_positional = true)]
    Script {
        /// The document to author into, any file Paged opens: the script's
        /// active document. Optional: a script can open and create documents
        /// itself.
        doc: Option<PathBuf>,
        /// The script.
        script: PathBuf,
        #[command(flatten)]
        opts: ScriptOptions,
        #[command(flatten)]
        pdf: PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Collect the document, its linked files and its fonts into one
    /// folder (InDesign's File ▸ Package).
    ///
    /// Writes `<name>.idml` with its links pointed into `Links/`, copies
    /// every linked file there, copies the faces of each used family
    /// from those given with `--fonts` / `--font-family` / `--font` into
    /// `Document fonts/` (a face whose licence restricts copying is
    /// listed, not copied), and writes `Instructions.txt`,
    /// `<name> Report.txt` and `<name>.paged`, the whole document with the
    /// module content IDML cannot carry. OUT must not exist or be empty.
    Package {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// The package folder.
        #[arg(short, long)]
        out: PathBuf,
        /// Text for `Instructions.txt`, instead of the default note.
        #[arg(long)]
        instructions: Option<String>,
        /// Leave out `<name>.paged` (the whole document, with the module
        /// content IDML cannot carry).
        #[arg(long)]
        no_paged: bool,
        /// Leave out `<name>.idml`.
        #[arg(long)]
        no_idml: bool,
        /// Do not copy the linked files into `Links/`.
        #[arg(long)]
        no_links: bool,
        /// Do not copy the fonts into `Document fonts/`.
        #[arg(long)]
        no_fonts: bool,
        /// Do not write `<name> Report.txt`.
        #[arg(long)]
        no_report: bool,
        /// Also write `<name>.pdf`, exported with the PDF flags (`--profile`,
        /// `--standard`, `--flattener`, …) as `paged export` takes them.
        #[arg(long)]
        pdf: bool,
        /// Print the report as JSON instead of text.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        export: crate::export::PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Preflight the document (engine ADR 1352): check it against a
    /// profile — `basic`, InDesign's [Basic] checks (missing and modified
    /// links, missing fonts, overset text, unresolved variables) and the
    /// engine's own render findings and a template's findings; `print`,
    /// those and what a printer asks for (output intent, bleed, safety
    /// margin, resolution, ink limit, thin lines); `design`, those and
    /// the document's own design constraints, small and faint text, sizes
    /// that depart from their style and pictures without an alternative
    /// text — and print the findings. A rule this document cannot be checked by is listed as
    /// unavailable, with why. A finished PDF is read back instead: its
    /// boxes, fonts, picture resolution and output intent, and where it
    /// breaks the PDF/X level it declares.
    Preflight {
        /// The document, any file Paged opens, or a finished PDF.
        doc: PathBuf,
        /// The profile: basic, contract, print or design (default `basic`;
        /// `print` with `--spec`).
        #[arg(long)]
        profile: Option<String>,
        /// The printer's specification, a JSON file: outputIntent, bleedPt,
        /// safetyPt, minPpi, errorPpi, inkLimitPct, minLinePt, spotColors.
        /// What it leaves out is as for sheet-fed offset on coated paper.
        /// With `--profile design`, what text is held to: minTextPt,
        /// styleContains, minContrast, largeTextPt, largeContrast.
        #[arg(long, value_name = "FILE")]
        spec: Option<PathBuf>,
        /// Fail (exit 1) when there is an error.
        #[arg(long)]
        strict: bool,
        /// Print the report as JSON instead of text.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Sign the document's publication contract off (engine ADR 1388):
    /// approve it as `--by`, unless the document does not meet it (a
    /// `contract.*` error of `paged preflight --profile contract`); then the
    /// reasons are printed, nothing is written and the command exits
    /// non-zero. Other errors are printed and do not block. Where the contract
    /// asks for a second person, two different names sign the same pages:
    /// the first sign-off leaves it in review. A name is recorded as typed.
    SignOff {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// Who signs.
        #[arg(long, value_name = "NAME")]
        by: String,
        /// What they say about it.
        #[arg(long)]
        note: Option<String>,
        /// When, in ms since 1970 (default: now).
        #[arg(long, value_name = "MS")]
        at: Option<i64>,
        /// The issues the last data run found: a contract that asks for
        /// complete data is blocked by any. Without it the answer says the
        /// data was not checked.
        #[arg(long, value_name = "N")]
        data_errors: Option<usize>,
        /// Write the result here. The format follows the extension.
        #[arg(short, long)]
        out: PathBuf,
        /// Answer JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        pdf: crate::export::PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Mint a blank document.
    New {
        /// A document profile the settings start from: a page size's name,
        /// print-a4, print-letter, or the operator's. A flag given wins over
        /// the profile's value.
        #[arg(long, value_name = "PROFILE")]
        profile: Option<String>,
        /// letter | legal | tabloid | a3 | a4 | a5, or WxH in points
        /// (default: the profile's, else letter).
        #[arg(long)]
        size: Option<String>,
        /// How many pages.
        #[arg(long, default_value_t = 1)]
        pages: u32,
        /// Facing spreads, page 1 a right-hand page.
        #[arg(long)]
        facing: bool,
        /// `portrait` or `landscape`.
        #[arg(long, value_name = "ORIENTATION")]
        orientation: Option<String>,
        /// Every page's margins, `TOP,INSIDE,BOTTOM,OUTSIDE` in points.
        #[arg(long, value_name = "T,I,B,O")]
        margins: Option<String>,
        /// Every page's columns.
        #[arg(long, value_name = "N")]
        columns: Option<u32>,
        /// The gap between columns, in points.
        #[arg(long, value_name = "PT")]
        gutter: Option<f32>,
        /// The document's bleed, `TOP,INSIDE,BOTTOM,OUTSIDE` in points.
        #[arg(long, value_name = "T,I,B,O")]
        bleed: Option<String>,
        /// The document's slug, `TOP,INSIDE,BOTTOM,OUTSIDE` in points.
        #[arg(long, value_name = "T,I,B,O")]
        slug: Option<String>,
        /// idml | paged. Default: what the output's extension names, else
        /// paged. One that contradicts the extension is refused.
        #[arg(long)]
        format: Option<String>,
        /// Output file.
        #[arg(short, long)]
        out: PathBuf,
    },
    /// Emit the built-in corpus fixtures.
    Gen {
        #[command(subcommand)]
        what: GenCommand,
    },
    /// Compare two PNGs — ΔE2000 and SSIM. Exits 1 when they differ
    /// beyond the budget.
    Diff {
        /// The reference, first — the order is load-bearing.
        reference: PathBuf,
        /// The candidate.
        candidate: PathBuf,
        /// Emit the verdict as JSON instead of a line of prose.
        #[arg(long)]
        json: bool,
        /// Also write a ΔE heatmap PNG here.
        #[arg(long)]
        heatmap: Option<PathBuf>,
        /// ΔE mapped to peak heatmap intensity.
        #[arg(long, default_value_t = 5.0)]
        heatmap_scale: f64,
    },
    /// Ask the engine one of its diagnostic questions.
    ///
    /// Seventeen wire reads had no verb here; every one of them now
    /// prints the engine's own reply envelope, the same shape the
    /// NDJSON session emits and the editor receives.
    Read {
        #[command(subcommand)]
        what: crate::read::ReadCommand,
    },
    /// Put a file into a frame: a picture, an SVG or a Word document.
    ///
    /// A picture becomes the frame's content, its bytes in the document. An
    /// `.svg` goes through the engine's SVG import instead: native, editable
    /// page items fitted proportionally and centred in the frame's box, which
    /// they replace. A Word document (also RTF and OpenDocument text) takes
    /// the frame's place with its text, tables and pictures; the frame may be
    /// a text frame then, and the Word file is kept to be written back.
    Place {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// The graphic frame, as `rectangle:<id>` (also oval:/polygon:, and
        /// textFrame: for a Word document).
        frame: String,
        /// The file: PNG, JPEG, WebP, TIFF, GIF, BMP or another picture the
        /// engine decodes, an SVG, or a .docx, .rtf or .odt.
        image: PathBuf,
        /// `<FrameFittingOption>` fitting mode, e.g. FillProportionally.
        #[arg(long)]
        fit: Option<String>,
        /// The placed image's own transform, `a,b,c,d,tx,ty` — how a
        /// crop is expressed exactly rather than approximated by a fit.
        #[arg(long, value_name = "A,B,C,D,TX,TY")]
        transform: Option<String>,
        /// A PSD's LAYERS as frames (engine ADR 1099): each pixel layer a
        /// frame with its pixels, blend mode, opacities and layer style,
        /// the canvas's top-left at the frame's; the frame goes.
        #[arg(long)]
        layers: bool,
        /// Write the result here. The format follows the extension.
        #[arg(short, long)]
        out: Option<PathBuf>,
        #[command(flatten)]
        pdf: PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Set one property of any object (ADR 132, `Mutation::Set`).
    ///
    /// TARGET is one address (ADR 131): `doc`, `rectangle:<id>`,
    /// `frame:<id>`, `storyRange:…`, `page:#2`, `layer:<id>`,
    /// `swatch:Color/Red`, `style:object/<id>`, `cell:<table>/0,1`,
    /// `textVariable:<id>`, … — a selector is not a target (`paged query`
    /// lists what one matches). The protocol-70 target object
    /// (`{"kind":"layer","layerId":"ua"}`) is accepted, deprecated.
    /// PATH is any `propertySchemas` row for the target's kind. VALUE is
    /// JSON when it parses (`12`, `true`, `[0,0,100,100]`), a string
    /// otherwise (`3mm`, `CenterAlign`), coerced by the path's schema.
    /// Prints the value read back.
    Set {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// An address: `doc`, `rectangle:<id>`, `swatch:<id>`, `layer:<id>`, …
        target: String,
        /// A `propertySchemas` path for the target's kind.
        path: String,
        /// JSON (`12`, `true`, `[0,0,100,100]`) or a plain string (`3mm`).
        value: String,
        /// Write the result here. The format follows the extension.
        #[arg(short, long)]
        out: Option<PathBuf>,
        #[command(flatten)]
        pdf: PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Read one property of any object, as its wire value JSON
    /// (`RequestGet`, the read twin of `set`).
    Get {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// An address: `doc`, `rectangle:<id>`, `swatch:<id>`, `layer:<id>`, …
        target: String,
        /// A `propertySchemas` path for the target's kind.
        path: String,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Apply one wire operation to a document (`Mutation`, by its tag).
    ///
    /// OP is any operation the catalog lists (`paged ops`), so every op is
    /// a verb here, not only through `paged script`. ARGS are the op's
    /// arguments as the wire takes them: inline JSON
    /// (`'{"pageId":"u1","bounds":[0,0,100,100]}'`), `-` for stdin, or a
    /// JSON file; none means `{}`. Prints `{op, appliedSeq, createdId,
    /// minted}`. `bindCreated` is invoked only inside a `batch`.
    Invoke {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// The operation's wire tag (`insertTextFrame`, `linkFrames`, …).
        #[arg(value_parser = crate::invoke::op_parser())]
        op: String,
        /// The arguments: inline JSON, `-` for stdin, or a JSON file.
        args: Option<String>,
        /// Write the result here. The format follows the extension.
        #[arg(short, long)]
        out: Option<PathBuf>,
        #[command(flatten)]
        role: RoleOption,
        #[command(flatten)]
        pdf: PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// List every wire operation and whether `paged invoke` sends it.
    Ops {
        /// Emit JSON (`[{op, invokable, reason?}]`) instead of one per line.
        #[arg(long)]
        json: bool,
    },
    /// IDML snippets (engine ADR 1351): page items written as an `.idms`,
    /// the single-file form InDesign writes and places, and an `.idms`
    /// placed into a document.
    Snippet {
        #[command(subcommand)]
        what: SnippetCommand,
    },
    /// The bindings a document carries (paged.data), read and applied by
    /// the engine (core ADR 1014).
    Data {
        #[command(subcommand)]
        what: DataCommand,
    },
    /// List, read and write a `.paged` container's content parts.
    Parts {
        #[command(subcommand)]
        what: crate::parts::PartsCommand,
    },
    /// List the objects a selector names, one canonical address per line.
    ///
    /// Selectors (ADR 131): a kind (`frame`, `page`, `style`, …), an
    /// address, `*`; filters `[name=…]`, `[label=key]`,
    /// `[label.key=value]`, `[layer=…]`, `[style=…]`, `:nth(n)`; `>` for
    /// child, a space for descendant, `,` for union. Example:
    /// `paged query doc.idml 'page:#2 > frame[name^=price]'`.
    Query {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// The selector.
        selector: String,
        /// Print the engine's reply envelope as JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// List the review comments a PDF carries: its threads, then what was not imported.
    ///
    /// Reads the annotations Acrobat's Comment tool writes (sticky notes,
    /// free text, highlights and the other text markups, replies, review
    /// states) as comment threads (engine ADR 1055); every other annotation
    /// type is counted in a "not imported" line. The inverse of `paged export
    /// --comments`.
    Comments {
        /// The PDF.
        pdf: PathBuf,
        /// Print the threads and losses as JSON.
        #[arg(long)]
        json: bool,
    },
    /// Print the capability catalog — what this engine can be asked to do.
    Describe {
        /// One JSON line instead of an indented block.
        #[arg(long)]
        compact: bool,
    },
    /// Print the document's verification digests.
    Digest {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// One JSON line instead of an indented block.
        #[arg(long)]
        compact: bool,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Speak the headless NDJSON engine protocol on stdin/stdout.
    ///
    /// Byte-for-byte the `paged-run` protocol, from the same code: a
    /// greeting line, then one JSON response per JSON request, in
    /// order. Hosts that already spawn `paged-run` need not change.
    ///
    /// Its scripts run on the application host, as `paged script`'s do, but
    /// reach only what these flags name: a session's scripts are often
    /// another program's.
    Session {
        /// A folder the scripts reach, read-write, at a sandbox path,
        /// repeatable: `--mount /jobs=./jobs`. Without any mount they have
        /// no files.
        #[arg(long = "mount", value_name = "VPATH=DIR")]
        mounts: Vec<String>,
        /// A folder the scripts reach read-only, repeatable.
        #[arg(long = "mount-read-only", value_name = "VPATH=DIR")]
        read_only_mounts: Vec<String>,
        /// An origin a script's data apply may fetch pictures from,
        /// repeatable. Without any there is no network.
        #[arg(long = "allow-origin", value_name = "ORIGIN")]
        allow_origins: Vec<String>,
        #[command(flatten)]
        role: RoleOption,
    },
    /// Serve the paged MCP tools over stdio, for Claude Desktop or Claude
    /// Code: the library's documents, and the engine run here.
    ///
    /// The tools and the scripts they run read the library's folder (`/`)
    /// and write its `exports` folder (`/exports`), nothing else: a picture
    /// a document links to elsewhere is found through `--link-folder`.
    Mcp {
        /// The library directory. Default: `$PAGED_LIBRARY`, else `~/.paged/library`.
        #[arg(long)]
        library: Option<PathBuf>,
        /// An origin a data apply may fetch pictures from, repeatable.
        /// Without any there is no network.
        #[arg(long = "allow-origin", value_name = "ORIGIN")]
        allow_origins: Vec<String>,
        #[command(flatten)]
        role: RoleOption,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Serve paged's HTTP API: stateless `POST /run` calls that bring a
    /// document and take back the result (paged.server's headless lane).
    ///
    /// `engine-serve` is the same command under its earlier name, which the
    /// deployments of the headless lane start (engine ADR 1324).
    #[command(visible_alias = "engine-serve")]
    Serve {
        /// Port to listen on.
        #[arg(long, default_value_t = 8080)]
        port: u16,
        /// Address to bind. A container binds every address; local use, loopback.
        #[arg(long, default_value = "127.0.0.1")]
        bind: String,
        /// Instances: calls answered at once, each with its own engine
        /// session. Default: the machine's parallelism. `--workers` is its
        /// earlier name.
        #[arg(long = "instances", visible_alias = "workers", value_name = "N")]
        workers: Option<usize>,
        /// Calls that wait for an instance; one more is answered 503 at once.
        #[arg(long, default_value_t = 64)]
        queue: usize,
        /// The bytes of the calls that wait, together; a call that would
        /// have to wait past them is answered 503 at once.
        #[arg(long, value_name = "BYTES", default_value_t = paged_serve::DEFAULT_QUEUE_BYTES)]
        queue_bytes: usize,
        /// Where an instance runs: `process` (each a child process its
        /// supervisor restarts after a crash or a call past the time limit)
        /// or `thread` (in the server's process; development and tests).
        #[arg(long, value_enum, default_value_t = IsolationArg::Process)]
        isolation: IsolationArg,
        /// A call's time limit in seconds: the script's wall-clock budget,
        /// and an instance that does not answer is restarted. Default: the
        /// script's own budget, no limit on the call.
        #[arg(long, value_name = "SECONDS")]
        script_timeout: Option<f64>,
        /// Instance k listens alone on PORT+k instead of all sharing PORT.
        #[arg(long)]
        port_per_instance: bool,
        /// Serve the admin endpoint (status, instances, restart, shutdown;
        /// the line commands `ping` and `kill`) on this port, on loopback
        /// unless `--admin-bind` says otherwise.
        #[arg(long, value_name = "PORT")]
        admin_port: Option<u16>,
        #[command(flatten)]
        runtime: RuntimeArgs,
        /// A configuration home: `fonts/` every document opens with,
        /// `profiles/` (export profiles), `logs/` (made when missing).
        #[arg(long, value_name = "DIR")]
        home: Option<PathBuf>,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// A template's fields: list them, fill them as a filler, check a
    /// submission changed only its fields.
    Template {
        #[command(subcommand)]
        what: TemplateCommand,
    },
    /// A document's links: where each file resolves and its status; relink
    /// one, embed them (engine ADR 1330).
    ///
    /// A link is read from disk when the document is drawn: its own path,
    /// then `--link-map`'s, the document's folder and its `Links/`, then
    /// `--link-folder`'s. Nothing is embedded unless asked.
    Links {
        #[command(subcommand)]
        what: LinksCommand,
    },
    /// The fonts a document's text is set in and what serves each: the
    /// missing-font report (engine ADR 1331).
    ///
    /// A face comes from the flags (`--fonts`, `--font-family`), the
    /// document's `Document fonts/`, `--font-folder`'s folders or the
    /// system's (`--no-system-fonts` leaves them out); text no face serves
    /// is set in the fallback face (`substituted`) or not at all
    /// (`missing`).
    Fonts {
        /// The document: any file Paged opens (`paged --help` lists them)
        doc: PathBuf,
        /// Answer JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// A document's XML structure: import a file into it, place an element
    /// in a frame, export it, evaluate XPath over it (engine ADR 1358).
    Xml {
        #[command(subcommand)]
        what: XmlCommand,
    },
    /// The local library of documents `paged mcp` serves.
    Library {
        #[command(subcommand)]
        what: LibraryCommand,
        /// The library directory. Default: `$PAGED_LIBRARY`, else `~/.paged/library`.
        #[arg(long, global = true)]
        library: Option<PathBuf>,
    },
    /// InDesign Server compatibility: serve its SOAP interface, print the
    /// service description, run its scripts (PM-0022).
    Ids {
        #[command(subcommand)]
        what: IdsCommand,
    },
    /// paged's job API: serve it, and submit, watch, fetch, cancel and list
    /// jobs (engine ADRs 1360-1362).
    ///
    /// A job is one operation (`export`, `dataMerge`, `relink`, `info`,
    /// `package`, `script`) on files fetched from URLs, read from the
    /// server's mounts or sent with it; it runs on one of the server's
    /// instances through the functions the commands call, and its outputs
    /// are served at signed, expiring URLs or uploaded where it says.
    Jobs {
        #[command(subcommand)]
        what: JobsCommand,
    },
    /// An instance of a server, started by its supervisor (engine ADR 1328):
    /// not for use by hand, and not part of the command reference.
    #[command(name = "internal-instance", hide = true)]
    InternalInstance {
        /// The server the instance belongs to: `serve`, `ids` or `jobs`.
        kind: String,
        /// The instance's settings, as JSON.
        config: String,
    },
}

/// What a server's runtime takes beside the server's own flags: the admin
/// endpoint's address and keys (engine ADR 1366), the warm spares (engine
/// ADR 1365).
#[derive(Debug, Clone, PartialEq, Eq, clap::Args)]
pub struct RuntimeArgs {
    /// The admin endpoint's address. Default: `127.0.0.1`, whatever
    /// `--bind` says; any other address needs a key.
    #[arg(long, value_name = "ADDR")]
    pub admin_bind: Option<String>,
    /// The admin endpoint's keys, one a line (else `$PAGED_ADMIN_KEY`):
    /// every request then sends one as `Authorization: Bearer <key>`, and
    /// the line commands are refused.
    #[arg(long, value_name = "FILE")]
    pub admin_key_file: Option<PathBuf>,
    /// Warm spares per instance (process isolation): children started
    /// ahead and ready, so a restart costs the next call no start-up. Each
    /// is a process of its own.
    #[arg(long, value_name = "N", default_value_t = 1)]
    pub spares: usize,
}

impl Default for RuntimeArgs {
    fn default() -> Self {
        RuntimeArgs {
            admin_bind: None,
            admin_key_file: None,
            spares: 1,
        }
    }
}

impl RuntimeArgs {
    /// The admin endpoint's access; an address off loopback without a key
    /// is refused.
    pub fn admin_access(&self) -> Result<paged_serve::AdminAccess, String> {
        paged_serve::AdminAccess::new(self.admin_bind.clone(), self.admin_key_file.as_deref())
    }
}

/// Where a server's instances run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, clap::ValueEnum)]
pub enum IsolationArg {
    /// Each instance a supervised child process.
    Process,
    /// Each instance a thread of the server.
    Thread,
}

/// The job server a client command calls.
#[derive(Debug, Clone, clap::Args)]
pub struct JobServer {
    /// The job server. Default: `$PAGED_JOBS_URL`, else
    /// `http://127.0.0.1:8090`. The API key is `$PAGED_API_KEY`.
    #[arg(long, value_name = "URL")]
    pub server: Option<String>,
}

// A command line parses one of these once: boxing the server's flags would
// only move them.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, clap::Subcommand)]
pub enum JobsCommand {
    /// Serve the job API (`/jobs`), and with `--ids-cloud` the cloud REST
    /// routes of InDesign's server-side APIs beside it (`/v3`, `/v4`).
    ///
    /// Without API keys the server listens on a loopback address only;
    /// with them (`--api-key-file`, or `$PAGED_API_KEYS` comma-separated)
    /// every call but a signed output URL sends one as the bearer token or
    /// `x-api-key`. Nothing is fetched until `--allow-origin` lists an
    /// origin, and never from a loopback, private or link-local address
    /// unless `--allow-private-addresses` says so.
    Serve {
        /// Port to listen on.
        #[arg(long, default_value_t = 8090)]
        port: u16,
        /// Address to bind. Any but a loopback address needs API keys.
        #[arg(long, default_value = "127.0.0.1")]
        bind: String,
        /// Instances: jobs run at once. Default: the machine's parallelism.
        #[arg(long, value_name = "N")]
        instances: Option<usize>,
        /// Where an instance runs: `process` (a supervised child process,
        /// restarted after a crash, a time limit or a cancel) or `thread`.
        #[arg(long, value_enum, default_value_t = IsolationArg::Process)]
        isolation: IsolationArg,
        /// A job's operation's time limit in seconds; past it the instance
        /// is restarted and the job fails. Default: none.
        #[arg(long, value_name = "SECONDS")]
        job_timeout: Option<f64>,
        /// Where the jobs' folders are kept. Default: `paged-jobs` in the
        /// system's temporary folder.
        #[arg(long, value_name = "DIR")]
        store: Option<PathBuf>,
        /// How long a finished job and its outputs are kept, in hours.
        #[arg(long, value_name = "HOURS", default_value_t = 24.0)]
        retention: f64,
        /// The most jobs kept; the oldest finished go first.
        #[arg(long, value_name = "N", default_value_t = 1000)]
        max_jobs: usize,
        /// The most jobs waiting; one more is answered 429.
        #[arg(long, value_name = "N", default_value_t = 256)]
        max_queued: usize,
        /// The most bytes of the jobs waiting, inline inputs included; a job
        /// past them is answered 429.
        #[arg(long, value_name = "BYTES", default_value_t = 1 << 30)]
        max_queued_bytes: u64,
        /// The most bytes of a job's inputs, and of one fetched file.
        #[arg(long, value_name = "BYTES", default_value_t = 1 << 30)]
        max_input_bytes: u64,
        /// How long a signed output URL lives, in seconds.
        #[arg(long, value_name = "SECONDS", default_value_t = 3600.0)]
        url_ttl: f64,
        /// An origin inputs are fetched from and outputs uploaded to,
        /// repeatable: `https://bucket.example.com`, `https://*.example.com`
        /// (any subdomain) or `*` (any public origin). Redirects are
        /// followed only to listed origins.
        #[arg(long = "allow-origin", value_name = "ORIGIN")]
        allow_origins: Vec<String>,
        /// Let a listed origin resolve to a loopback, private or
        /// link-local address (a test server; never on a shared network).
        #[arg(long)]
        allow_private_addresses: bool,
        /// One fetch's or upload's time limit, in seconds.
        #[arg(long, value_name = "SECONDS", default_value_t = 120.0)]
        fetch_timeout: f64,
        /// A folder of the server's a job's `local` inputs read from,
        /// repeatable: `--mount /in=./inputs`.
        #[arg(long = "mount", value_name = "VPATH=DIR")]
        mounts: Vec<String>,
        /// A folder a job's `local` outputs are written to, repeatable.
        #[arg(long = "mount-writable", value_name = "VPATH=DIR")]
        mounts_writable: Vec<String>,
        /// The API keys, one a line (`#` starts a comment).
        #[arg(long, value_name = "FILE")]
        api_key_file: Option<PathBuf>,
        /// The key output URLs are signed with (32 bytes or more), so
        /// they outlive a restart. Default: a new random key each start.
        #[arg(long, value_name = "FILE")]
        signing_key_file: Option<PathBuf>,
        /// The address clients reach the server at, for the URLs it
        /// answers (`https://jobs.example.com`). Default: the bound one.
        #[arg(long, value_name = "URL")]
        public_url: Option<String>,
        /// Serve the cloud REST routes of InDesign's server-side APIs too
        /// (`/v3/create-rendition`, `/v3/merge-data`, … and `/v3/status`),
        /// mapped onto the job API (PM-0022).
        #[arg(long)]
        ids_cloud: bool,
        /// Serve the admin endpoint (status, instances, restart, shutdown)
        /// on this port, on loopback unless `--admin-bind` says otherwise.
        #[arg(long, value_name = "PORT")]
        admin_port: Option<u16>,
        #[command(flatten)]
        runtime: RuntimeArgs,
        /// A configuration home: `fonts/` every document opens with,
        /// `profiles/` (export profiles), `logs/` (made when missing).
        #[arg(long, value_name = "DIR")]
        home: Option<PathBuf>,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Submit a job (a JSON file, or `-` for stdin) and print its status.
    ///
    /// An input `{"path": "doc.idml", "file": "local/doc.idml"}` is sent
    /// with the job (the file is read relative to the job file).
    Submit {
        /// The job file, or `-`.
        spec: PathBuf,
        /// Wait until the job has finished.
        #[arg(long)]
        wait: bool,
        /// Wait, then download the outputs into this folder.
        #[arg(long, value_name = "DIR")]
        out: Option<PathBuf>,
        /// Print the status as JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        server: JobServer,
    },
    /// Print a job's status.
    Status {
        /// The job's id.
        id: String,
        /// Print the status as JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        server: JobServer,
    },
    /// Download a finished job's outputs.
    Result {
        /// The job's id.
        id: String,
        /// The folder to write them into.
        #[arg(long, value_name = "DIR")]
        out: PathBuf,
        #[command(flatten)]
        server: JobServer,
    },
    /// Cancel a waiting or running job.
    Cancel {
        /// The job's id.
        id: String,
        #[command(flatten)]
        server: JobServer,
    },
    /// List the jobs the server keeps, the newest first.
    List {
        /// Print the list as JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        server: JobServer,
    },
}

#[derive(Debug, clap::Subcommand)]
pub enum IdsCommand {
    /// Serve InDesign Server's SOAP interface (RunScript, BeginSession,
    /// EndSession), started with its single-dash flags: `-port N`.
    ///
    /// One instance (`--instances N` for more) answers the calls in order,
    /// and the documents it opens persist between them; each instance is a
    /// supervised child process. Scripts see the working directory as their
    /// file system. `-help` lists the flags.
    #[command(disable_help_flag = true)]
    Serve {
        /// InDesign Server's flags, as its command line takes them (`-port N`
        /// required, `-configuration NAME`, `-console`, `-errorlist`,
        /// `-adminport N`, …), and paged's (`--instances N`,
        /// `--script-timeout SECONDS`, `--home DIR`, …): `-help` lists them.
        #[arg(
            trailing_var_arg = true,
            allow_hyphen_values = true,
            num_args = 0..,
            value_name = "FLAG"
        )]
        flags: Vec<String>,
    },
    /// Print the SOAP service description (WSDL) `paged ids serve` serves.
    Wsdl {
        /// The endpoint the description names. A running server names the
        /// address a client reached it at.
        #[arg(long, default_value = "http://localhost:18383/service")]
        location: String,
    },
    /// Run an InDesign Server script (ExtendScript `.jsx`, UXP `.idjs`) as
    /// `RunScript` runs it, without a server.
    ///
    /// Prints what the script wrote, then its result; a script that fails
    /// exits 1 with InDesign's error number and message. Documents open with
    /// the font and profile flags every command takes.
    Run {
        /// The script. Inside the working directory, the scripts' file
        /// system, it is read through it (as `scriptFile`); elsewhere its
        /// text is sent (as `scriptText`).
        script: PathBuf,
        /// A script to run after it on the same host, as a later `RunScript`
        /// of the session runs (the documents the first left open are open),
        /// repeatable; it takes no script arguments. Its outcome follows the
        /// first's (`then` in the JSON).
        #[arg(long = "then", value_name = "SCRIPT")]
        then: Vec<PathBuf>,
        /// A script argument, repeatable: `--arg name=value`, read with
        /// `app.scriptArgs.getValue("name")`.
        #[arg(long = "arg", value_name = "NAME=VALUE", value_parser = crate::ids::name_value)]
        args: Vec<(String, String)>,
        /// The script language, as `scriptLanguage` names it: `javascript`
        /// (the default) or `uxpscript`.
        #[arg(long)]
        lang: Option<String>,
        /// Print the outcome as JSON: the typed result, what the script
        /// wrote, its arguments as it left them, the error with its line and
        /// file.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Print the script that converts InDesign documents (`.indd`,
    /// `.indt`) to IDML, to run in your own InDesign (PM-0022 §3).
    ///
    /// The script converts every document of a folder (the `source`
    /// script argument, else the one given here, else it asks) into
    /// `<name>.idml` beside it, or in the `target` folder: the IDML paged
    /// opens in the document's place. It writes `conversion-report.json`
    /// there: per document the status, the missing links and the fonts
    /// that are not installed.
    Converter {
        /// Write the script here instead of to standard output.
        #[arg(short, long)]
        out: Option<PathBuf>,
        /// The folder to convert when the script is run without arguments.
        #[arg(long)]
        source: Option<String>,
        /// The folder to write into. Default: the source folder.
        #[arg(long)]
        target: Option<String>,
        /// Convert the documents of the source's subfolders too.
        #[arg(long)]
        recursive: bool,
        /// Export a reference PDF beside each IDML with this PDF preset (as
        /// InDesign names it), to compare paged's output with.
        #[arg(long, value_name = "PRESET")]
        pdf: Option<String>,
        /// Convert a document whose IDML is already there again.
        #[arg(long)]
        overwrite: bool,
    },
}

// A command line parses one of these once: boxing the PDF flags would
// only move them.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, clap::Subcommand)]
pub enum DataCommand {
    /// Run a batch job headless: a JSON job (the binding recipe, the
    /// pre-materialized query results, the run mode and the frame chain)
    /// goes through the engine the editor uses, and the per-document
    /// lowered IR comes out as JSON.
    Batch {
        /// The job file, or `-` for stdin.
        job: PathBuf,
    },
    /// The bindings the document's labels carry, with the object each
    /// writes and the source files the recipe asks for.
    Bindings {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// Answer JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Resolve the bindings at one record and write their values.
    ///
    /// Each `--source ID=FILE` is imported into the store under the
    /// recipe's source id; every query passes the query guard first (a
    /// document's queries are code it carries). Property bindings are
    /// written on the objects their selectors name, variable bindings on
    /// their text variables, as `paged set` writes; tables, local images,
    /// barcodes and rules in their frames. A binding placed at a record by
    /// its key resolves at that record wherever the data has moved it; a key
    /// that is gone or names several records fails its binding. A record
    /// flow is paginated into
    /// one frame per page from the page of its bound frame, adding pages,
    /// and replaces the flow an earlier apply placed; like a rule, it
    /// places every record, so `--record` does not restrict it. A remote
    /// image is fetched only from an origin `--allow-origin` lists; a
    /// document asset id (`asset:<id>`) is placed from the bytes a `.paged`
    /// container carries. Bindings the headless lane cannot write (a
    /// remote image of an unlisted origin, an asset id the document does
    /// not carry) are listed, not skipped. A binding that fails makes the
    /// command exit non-zero, after the report is printed and `--out`
    /// written, naming each failed binding. `--out` is written whole or not
    /// at all (a temporary file renamed over it); `--strict` withholds it
    /// when anything the report lists went wrong.
    Apply {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// A source's file, repeatable: `--source products=products.csv`.
        #[arg(long = "source", value_name = "ID=FILE")]
        sources: Vec<String>,
        /// The record (0-based) every per-record binding resolves at. Without
        /// it, each resolves at the record it was placed at, by its key, else
        /// at record 0.
        #[arg(long)]
        record: Option<usize>,
        /// The record the bindings resolve at, by its key, repeatable for a
        /// key of several fields: `--key sku=P-101`. It wins over
        /// `--record`, and each binding resolved at it keeps it.
        #[arg(long = "key", value_name = "FIELD=VALUE")]
        keys: Vec<String>,
        /// The date `TODAY()` evaluates to. Without it, the day the command
        /// runs; the report names the date either way.
        #[arg(long, value_name = "YYYY-MM-DD")]
        date: Option<String>,
        /// The locale values are formatted in (`de-AT`, `en-GB`, …), for every
        /// binding without a locale of its own. Without it, `en`.
        #[arg(long)]
        locale: Option<String>,
        /// An origin remote images may be fetched from, repeatable:
        /// `--allow-origin https://images.example.com`. Exact
        /// `scheme://host[:port]`; redirects (at most 3) only to listed
        /// origins; plain http only for localhost; 50 MiB and 30 s per
        /// image; no cookies, credentials or proxies.
        #[arg(long = "allow-origin", value_name = "ORIGIN")]
        allow_origins: Vec<String>,
        /// Write the result here. The format follows the extension.
        #[arg(short, long)]
        out: Option<PathBuf>,
        /// Withhold `--out` when a binding failed or cannot be written
        /// headless, a query did not run or a source was not given: nothing
        /// is written, the report's `disposition` is `withheld` with the
        /// reasons, and the command exits non-zero; else it is `released`.
        /// Without it the output is written whatever happened.
        #[arg(long)]
        strict: bool,
        /// Answer JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        pdf: crate::export::PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// What `paged data apply` with the same options would make, made on a
    /// copy of the document (engine ADR 1382): the apply's report, the copy's
    /// page count, the stories it leaves overset, the publication check on it
    /// (preflight's `basic` profile) and its digest, which a later run can be
    /// compared with. Nothing is written but the `--png` images: the document
    /// is read, not changed.
    Candidate {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// A source's file, repeatable: `--source products=products.csv`.
        #[arg(long = "source", value_name = "ID=FILE")]
        sources: Vec<String>,
        /// The record (0-based) every per-record binding resolves at, as
        /// `paged data apply --record`.
        #[arg(long)]
        record: Option<usize>,
        /// The record by its key, as `paged data apply --key`.
        #[arg(long = "key", value_name = "FIELD=VALUE")]
        keys: Vec<String>,
        /// The date `TODAY()` evaluates to, as `paged data apply --date`.
        #[arg(long, value_name = "YYYY-MM-DD")]
        date: Option<String>,
        /// The locale values are formatted in, as `paged data apply --locale`.
        #[arg(long)]
        locale: Option<String>,
        /// An origin remote images may be fetched from, repeatable, as
        /// `paged data apply --allow-origin`.
        #[arg(long = "allow-origin", value_name = "ORIGIN")]
        allow_origins: Vec<String>,
        /// Check these records, one candidate each (engine ADR 1384): a
        /// range as Data Merge writes it (`1-3, 7`, from 1) or `all`. The
        /// answer is each record's outcome, the findings of all of them (each
        /// naming its record) and how many records were checked.
        #[arg(long, value_name = "RANGE", conflicts_with_all = ["record", "keys", "png"])]
        records: Option<String>,
        /// Render the candidate's pages into this folder, one
        /// `page-NNN.png` each.
        #[arg(long, value_name = "DIR")]
        png: Option<PathBuf>,
        /// Answer JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Keep a binding's text instead of what the data says, or stop keeping
    /// it (engine ADR 1387), for the record `--key` or `--record` names (else
    /// where the binding is placed; by its key when its query names one, else
    /// for every record). The override is saved in the document's recipe, so
    /// every apply, candidate and production run writes the kept text; when
    /// the data has changed since, `--on-source-change` decides: `review`
    /// (the run reports it and a strict or production run is withheld),
    /// `keep` or `follow`. What shows many records (a table, a record flow, a
    /// repeated group, a catalogue) keeps the text of one `--field` of one
    /// record.
    Override {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// The binding whose text is kept; with `--field`, a repeated group
        /// or a catalogue's template page too.
        #[arg(long)]
        binding: String,
        /// The field of the record `--key` or `--record` names: a table's
        /// column header, a record flow's expression, a repeated group's
        /// `<<field>>`, a catalogue's template field.
        #[arg(long)]
        field: Option<String>,
        /// The text to keep.
        #[arg(long, conflicts_with = "clear", required_unless_present = "clear")]
        value: Option<String>,
        /// Stop keeping text there: the data again.
        #[arg(long)]
        clear: bool,
        /// When the data changes since: review, keep or follow.
        #[arg(long, value_name = "POLICY")]
        on_source_change: Option<String>,
        /// A source's file, repeatable: `--source products=products.csv`.
        #[arg(long = "source", value_name = "ID=FILE")]
        sources: Vec<String>,
        /// The record (0-based), as `paged data apply --record`.
        #[arg(long)]
        record: Option<usize>,
        /// The record by its key, as `paged data apply --key`.
        #[arg(long = "key", value_name = "FIELD=VALUE")]
        keys: Vec<String>,
        /// The date `TODAY()` evaluates to, as `paged data apply --date`.
        #[arg(long, value_name = "YYYY-MM-DD")]
        date: Option<String>,
        /// The locale values are formatted in, as `paged data apply --locale`.
        #[arg(long)]
        locale: Option<String>,
        /// An origin remote images may be fetched from, repeatable.
        #[arg(long = "allow-origin", value_name = "ORIGIN")]
        allow_origins: Vec<String>,
        /// Write the result here. The format follows the extension.
        #[arg(short, long)]
        out: PathBuf,
        /// Answer JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        pdf: crate::export::PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Repeat a group once per record of a query (engine ADR 1385): each
    /// copy's `<<field>>` placeholders filled from its record, each copy laid
    /// out by the composer (an auto-sizing frame grows to its text, what is
    /// below it moves, a background stretches), the copies set in `--columns`
    /// across and rows down from the template's place, onto as many pages
    /// as they take. The template stays, hidden; a second run replaces what
    /// the first one made. A copy taller than a page is refused, nothing
    /// written. One undo step. The layout is kept in the document's recipe:
    /// with `--group` alone the group's kept layout runs again, with neither
    /// `--group` nor `--query` (nor `--page`) every kept layout and
    /// catalogue does (and every `paged data apply` composes them as its
    /// last step). With `--page` in place of `--group`, a catalogue (data ADR
    /// 560): the template page copied once per record, or per group of
    /// `--by`, each copy's template fields filled from its record; a second
    /// run replaces the copies of the first, and the catalogue is kept too.
    Compose {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// The template group's id.
        #[arg(long)]
        group: Option<String>,
        /// A catalogue's template page, in place of `--group`.
        #[arg(long, conflicts_with = "group")]
        page: Option<String>,
        /// The query whose records the copies show, in its order.
        #[arg(long)]
        query: Option<String>,
        /// A template field of the page bound to an expression over the
        /// query's record, repeatable: `--field title=name`. Kept with the
        /// document's bound fields.
        #[arg(long = "field", value_name = "FIELD=EXPR", requires = "page")]
        fields: Vec<String>,
        /// One copy per group of this column's values (repeatable), not one
        /// per record.
        #[arg(long, value_name = "COLUMN", requires = "page")]
        by: Vec<String>,
        /// Copies in a row (default 1).
        #[arg(long, requires = "query", conflicts_with = "page", value_parser = clap::value_parser!(u32).range(1..))]
        columns: Option<u32>,
        /// Between the copies of a row, in points (default 0).
        #[arg(long, value_name = "PT", requires = "query", conflicts_with = "page")]
        column_gap: Option<f64>,
        /// Between rows, in points (default 0).
        #[arg(long, value_name = "PT", requires = "query", conflicts_with = "page")]
        row_gap: Option<f64>,
        /// A frame of the group that is a picture placeholder beyond the
        /// document's own (`IMG_<field>` hyperlinks), repeatable: `--image-field
        /// u12=photo`. Kept with the layout.
        #[arg(
            long = "image-field",
            value_name = "FRAME=FIELD",
            requires = "query",
            conflicts_with = "page"
        )]
        image_fields: Vec<String>,
        /// How pictures fit their frames (an IDML fitting; default
        /// `Proportionally`). Kept with the layout.
        #[arg(
            long,
            value_name = "FITTING",
            requires = "query",
            conflicts_with = "page"
        )]
        fit: Option<String>,
        /// The directory relative picture references resolve against
        /// (default: beside the first `--source` file).
        #[arg(long, value_name = "DIR")]
        image_base: Option<PathBuf>,
        /// A source's file, repeatable: `--source products=products.csv`.
        #[arg(long = "source", value_name = "ID=FILE")]
        sources: Vec<String>,
        /// The date `TODAY()` evaluates to, as `paged data apply --date`.
        #[arg(long, value_name = "YYYY-MM-DD")]
        date: Option<String>,
        /// The locale values are formatted in, as `paged data apply --locale`.
        #[arg(long)]
        locale: Option<String>,
        /// An origin remote images may be fetched from, repeatable.
        #[arg(long = "allow-origin", value_name = "ORIGIN")]
        allow_origins: Vec<String>,
        /// Write the result here. The format follows the extension.
        #[arg(short, long, required_unless_present = "preview")]
        out: Option<PathBuf>,
        /// Compose in a copy and print the report only (each copy's measured
        /// height and page); nothing is written or kept.
        #[arg(long, conflicts_with = "out")]
        preview: bool,
        /// Answer JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        pdf: crate::export::PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// The production run (engine ADR 1386): a candidate of the apply,
    /// checked as it would be published (its preflight, the run's data
    /// findings and the document's contract) and, with `--proof`, compared
    /// with an approved proof (a `paged data candidate --json` answer: its
    /// pages must draw the same) or, with `--approved`, with the pages the
    /// document was signed off for (`paged sign-off`). Released, the apply is written whole to
    /// `--out` and a manifest after it (the output's SHA-256, the sources',
    /// the engine version, the evaluation date and locale, the digest);
    /// withheld, nothing is written, the reasons are printed and the command
    /// exits non-zero.
    Publish {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// A source's file, repeatable: `--source products=products.csv`.
        #[arg(long = "source", value_name = "ID=FILE")]
        sources: Vec<String>,
        /// The record (0-based), as `paged data apply --record`.
        #[arg(long)]
        record: Option<usize>,
        /// The record by its key, as `paged data apply --key`.
        #[arg(long = "key", value_name = "FIELD=VALUE")]
        keys: Vec<String>,
        /// The date `TODAY()` evaluates to, as `paged data apply --date`.
        #[arg(long, value_name = "YYYY-MM-DD")]
        date: Option<String>,
        /// The locale values are formatted in, as `paged data apply --locale`.
        #[arg(long)]
        locale: Option<String>,
        /// An origin remote images may be fetched from, repeatable.
        #[arg(long = "allow-origin", value_name = "ORIGIN")]
        allow_origins: Vec<String>,
        /// The approved proof the run must reproduce: a `paged data candidate
        /// --json` answer. Without it, or `--approved`, the run is recurring:
        /// its checks alone decide.
        #[arg(long, value_name = "FILE")]
        proof: Option<PathBuf>,
        /// Reproduce the pages the document's publication contract was signed
        /// off for (`paged sign-off`). Withheld when it is not approved, or
        /// when they draw differently. What is not named here the signed
        /// document brings: the data it carries (a `.paged`), its locale and
        /// the day of the signature.
        #[arg(long, conflicts_with = "proof")]
        approved: bool,
        /// The published document. The format follows the extension.
        #[arg(short, long)]
        out: PathBuf,
        /// The manifest, written last. Default: `<out>.manifest.json`.
        #[arg(long, value_name = "FILE")]
        manifest: Option<PathBuf>,
        /// Answer JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        pdf: crate::export::PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Data merge (engine ADR 1350): fill the document's record template —
    /// a page whose text frames hold `<<field>>` placeholders and whose
    /// image placeholders an `@field` — once per record of a data source,
    /// and write the merged document.
    ///
    /// The data source is read by InDesign's Data Merge rules: a CSV
    /// (comma) or a TXT (tab), the first record naming the fields, `@name`
    /// fields holding image references (read beside the data source),
    /// every value merged verbatim. One record per page by default, or with
    /// `--per-page multiple` as many as the template page's margin box
    /// holds. The template page holds the first output page unless
    /// `--keep-template`. The report names the output pages, every
    /// record's frames and the overset ones.
    Merge {
        /// The template: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// The data source (`.csv` comma-, `.txt` tab-delimited).
        #[arg(long)]
        source: PathBuf,
        /// Write the merged document here; the extension names the format
        /// (.paged, .idml, .pdf).
        #[arg(short, long)]
        out: PathBuf,
        #[command(flatten)]
        merge: crate::data_merge::MergeFlags,
        /// Answer the merge's report as JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        pdf: crate::export::PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
}

// A command line parses one of these once: boxing the PDF flags would
// only move them.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, clap::Subcommand)]
pub enum SnippetCommand {
    /// Write page items as an IDML snippet: the items, their stories and
    /// the styles and swatches they name.
    Export {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// The page items, by address (`textFrame:u12,rectangle:u20`), all
        /// of one spread.
        #[arg(long, value_delimiter = ',', required = true)]
        items: Vec<String>,
        /// The `.idms` written.
        #[arg(short, long)]
        out: PathBuf,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Place an IDML snippet into a document (InDesign's or paged's) and
    /// write the result.
    Place {
        /// The document: any file Paged opens (`paged --help` lists them).
        doc: PathBuf,
        /// The `.idms`.
        snippet: PathBuf,
        /// The page: its id or 1-based number (default the first).
        #[arg(long)]
        page: Option<String>,
        /// The snippet's top-left on the page, `X,Y` in points (default:
        /// the items keep their place relative to the page).
        #[arg(long, value_name = "X,Y")]
        at: Option<String>,
        /// Write the result here; the extension names the format.
        #[arg(short, long)]
        out: PathBuf,
        #[command(flatten)]
        pdf: crate::export::PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
}

// A command line parses one of these once: boxing the PDF flags would
// only move them.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, clap::Subcommand)]
pub enum TemplateCommand {
    /// The template's fields, their kinds and values.
    Fields {
        /// The `.paged` or `.idml` template.
        doc: PathBuf,
        /// Answer JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Fill the fields as a filler and write the result (.paged, .idml, .pdf).
    Fill {
        /// The template.
        template: PathBuf,
        /// A JSON list of {name, value}, an object of name → text, styled runs
        /// ([{text, style?} | {break}]), an alternate's name or a value, or a
        /// file holding either.
        #[arg(long)]
        values: String,
        /// Where to write; the extension names the format.
        #[arg(short, long)]
        out: PathBuf,
        #[command(flatten)]
        pdf: crate::export::PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Is <filled> the template with only its fields changed? Exits 1 when not.
    Check {
        /// The template.
        template: PathBuf,
        /// The filled document to check.
        filled: PathBuf,
        /// Answer JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        assets: DocumentOptions,
    },
}

// A command line parses one of these once: boxing the PDF flags would
// only move them.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, clap::Subcommand)]
pub enum LinksCommand {
    /// Every placed file: its link, where it resolves now, and its status
    /// (normal, missing, outOfDate, embedded).
    List {
        /// The document: any file Paged opens (`paged --help` lists them)
        doc: PathBuf,
        /// Answer JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Point one link at another file, keeping its frame and the picture's
    /// size in it, and write the result (.paged, .idml, .pdf).
    Relink {
        /// The document: any file Paged opens (`paged --help` lists them)
        doc: PathBuf,
        /// The link, by its frame's address (`rectangle:u1f`, as `list`
        /// prints it).
        link: String,
        /// The file the link names from now on.
        file: PathBuf,
        /// Where to write; the extension names the format.
        #[arg(short, long)]
        out: PathBuf,
        #[command(flatten)]
        pdf: crate::export::PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Embed the files of the named links (every link, when none is named)
    /// in the document, and write the result (.paged, .idml, .pdf).
    Embed {
        /// The document: any file Paged opens (`paged --help` lists them)
        doc: PathBuf,
        /// The links, by their frames' addresses.
        links: Vec<String>,
        /// Where to write; the extension names the format.
        #[arg(short, long)]
        out: PathBuf,
        #[command(flatten)]
        pdf: crate::export::PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
}

/// How an imported file meets the structure (`XmlImportOptions.mode`).
#[derive(Debug, Clone, Copy, clap::ValueEnum)]
pub enum XmlMode {
    /// The file's root matched with the element, its children by tag in
    /// order; the rest added.
    Merge,
    /// The file's root added as the element's last child.
    Append,
}

// A command line parses one of these once: boxing the PDF flags would
// only move them.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, clap::Subcommand)]
pub enum XmlCommand {
    /// Import an XML file into the structure and write the result (.paged,
    /// .idml, .pdf). A placed story element takes the file's content as its
    /// text; an `href` on an element tagging a graphic frame places its
    /// picture (a relative one against the file's folder). A file that is
    /// not well-formed is refused with its line and column.
    Import {
        /// The document: any file Paged opens (`paged --help` lists them)
        doc: PathBuf,
        /// The XML file.
        file: PathBuf,
        /// merge (default) or append.
        #[arg(long, value_enum, default_value = "merge")]
        mode: XmlMode,
        /// The element imported into, by its id. Default: the root.
        #[arg(long, value_name = "ELEMENT")]
        under: Option<String>,
        /// Drop text that is only white space between elements.
        #[arg(long)]
        ignore_whitespace: bool,
        /// Text and structure only: an `href` places no picture.
        #[arg(long)]
        text_only: bool,
        /// Merge an element the file repeats into the last one of its tag
        /// instead of adding it.
        #[arg(long)]
        no_clone_repeats: bool,
        /// Where to write; the extension names the format.
        #[arg(short, long)]
        out: PathBuf,
        #[command(flatten)]
        pdf: crate::export::PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Place an element in a frame and write the result (.paged, .idml,
    /// .pdf): in a text frame its text becomes the story; a graphic frame
    /// takes the picture its `href` names (an absolute path or a file: URL).
    Place {
        /// The document: any file Paged opens (`paged --help` lists them)
        doc: PathBuf,
        /// The element, by its id.
        element: String,
        /// The frame, by its address (`textFrame:<id>`, `rectangle:<id>`).
        frame: String,
        /// Where to write; the extension names the format.
        #[arg(short, long)]
        out: PathBuf,
        #[command(flatten)]
        pdf: crate::export::PdfOptions,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Write the structure as an XML file.
    Export {
        /// The document: any file Paged opens (`paged --help` lists them)
        doc: PathBuf,
        /// The element exported, by its id. Default: the root.
        #[arg(long, value_name = "ELEMENT")]
        from: Option<String>,
        /// Write characters outside ASCII as character references.
        #[arg(long)]
        character_references: bool,
        /// The XML file to write.
        #[arg(short, long)]
        out: PathBuf,
        #[command(flatten)]
        assets: DocumentOptions,
    },
    /// Evaluate an XPath expression over the structure (the subset of
    /// engine ADR 1358; anything else is refused).
    Xpath {
        /// The document: any file Paged opens (`paged --help` lists them)
        doc: PathBuf,
        /// The expression.
        expression: String,
        /// The element the expression starts from, by its id. Default: the
        /// document.
        #[arg(long, value_name = "ELEMENT")]
        context: Option<String>,
        /// Answer JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        assets: DocumentOptions,
    },
}

impl XmlCommand {
    /// `import`'s flags as the host's option type.
    pub fn import_options(
        mode: XmlMode,
        under: Option<String>,
        ignore_whitespace: bool,
        text_only: bool,
        no_clone_repeats: bool,
    ) -> paged_host_api::XmlImportOptions {
        paged_host_api::XmlImportOptions {
            mode: match mode {
                XmlMode::Merge => paged_host_api::XmlImportMode::Merge,
                XmlMode::Append => paged_host_api::XmlImportMode::Append,
            },
            under,
            ignore_whitespace,
            text_only,
            clone_repeats: !no_clone_repeats,
        }
    }
}

#[derive(Debug, clap::Subcommand)]
pub enum LibraryCommand {
    /// Open a file into the library as a new document.
    Import {
        /// The document to open: any file Paged opens (`paged --help` lists them).
        file: PathBuf,
        /// The document's name. Default: the file's name.
        #[arg(long)]
        name: Option<String>,
    },
    /// The library's documents and their heads.
    List,
    /// Send a document's versions to a paged.server: only what the server
    /// lacks travels. A server whose version is not one of this document's
    /// is not overwritten.
    Push {
        /// The document's name in the library.
        document: String,
        #[command(flatten)]
        remote: RemoteArgs,
    },
    /// Bring a paged.server's versions of a document here. A server that has
    /// moved away from this document's history is refused, not merged.
    Pull {
        /// The document's name in the library.
        document: String,
        #[command(flatten)]
        remote: RemoteArgs,
    },
    /// Open a paged.server's repository as a new document of the library.
    Clone {
        /// The repository: `NAME`, or `WORKSPACE/NAME`.
        repo: String,
        /// The paged.server. Its token is `$PAGED_SERVER_TOKEN`.
        #[arg(long, value_name = "URL")]
        server: String,
        /// The document's name. Default: the repository's.
        #[arg(long)]
        name: Option<String>,
    },
}

/// The paged.server repository a document of the library syncs with.
#[derive(Debug, Clone, clap::Args)]
pub struct RemoteArgs {
    /// The paged.server. Default: the one the document last synced with. Its
    /// token is `$PAGED_SERVER_TOKEN`.
    #[arg(long, value_name = "URL")]
    pub server: Option<String>,
    /// The repository there: `NAME`, or `WORKSPACE/NAME`. Default: the one
    /// the document last synced with, else the document's name.
    #[arg(long, value_name = "REPOSITORY")]
    pub repo: Option<String>,
    /// The branch or draft to send or bring.
    #[arg(long = "ref", value_name = "REF", default_value = "main")]
    pub ref_name: String,
}

#[derive(Debug, clap::Subcommand)]
pub enum GenCommand {
    /// Emit one built-in fixture.
    Emit {
        /// Fixture name; an unknown one lists them all.
        #[arg(long)]
        sample: String,
        /// Output directory; the file lands at `<out>/<sample>.idml`.
        #[arg(long, default_value = "corpus/generated")]
        out: PathBuf,
    },
    /// Emit every built-in fixture. Prefer this over a copied name list.
    EmitAll {
        /// Output directory for the whole set.
        #[arg(long, default_value = "corpus/generated")]
        out: PathBuf,
    },
}

// ── the surface, as data ────────────────────────────────────────────

/// `help` and `version` are clap's own and sit on every command;
/// emitting them would repeat two rows fifteen times and tell a reader
/// nothing about `paged`.
fn is_clap_builtin(arg: &clap::Arg) -> bool {
    matches!(arg.get_id().as_str(), "help" | "version")
}

fn arg_json(arg: &clap::Arg) -> Value {
    // `get_num_args` is only Some when a range was set explicitly, so
    // defaulting it to false marks every ordinary `--flag <VALUE>` as
    // taking none — which renders `--size` where `--size <SIZE>` was
    // meant. The ACTION is the reliable answer: Set and Append take a
    // value, SetTrue and Count do not.
    let takes_values = arg
        .get_num_args()
        .map(|range| range.takes_values())
        .unwrap_or_else(|| arg.get_action().takes_values());
    let possible: Vec<String> = if takes_values {
        arg.get_possible_values()
            .iter()
            .map(|v| v.get_name().to_string())
            .collect()
    } else {
        Vec::new()
    };
    let mut row = json!({
        "name": arg.get_id().as_str(),
        "positional": arg.is_positional(),
        "required": arg.is_required_set(),
        "repeatable": matches!(arg.get_action(), clap::ArgAction::Append),
        "long": arg.get_long(),
        "short": arg.get_short().map(|c| c.to_string()),
        "takesValues": takes_values,
        "valueNames": arg
            .get_value_names()
            .map(|names| names.iter().map(|n| n.to_string()).collect::<Vec<_>>()),
        "defaults": arg
            .get_default_values()
            .iter()
            .map(|v| v.to_string_lossy().into_owned())
            .collect::<Vec<_>>(),
        "help": arg.get_help().map(|h| h.to_string()),
    });
    // The values a closed argument takes (`paged invoke`'s OP: the
    // catalog's operations), so the generated reference lists them.
    if !possible.is_empty() {
        row["possibleValues"] = json!(possible);
    }
    row
}

fn command_json(cmd: &clap::Command) -> Value {
    let mut row = json!({
        "name": cmd.get_name(),
        "about": cmd.get_about().map(|a| a.to_string()),
        "longAbout": cmd.get_long_about().map(|a| a.to_string()),
        "args": cmd
            .get_arguments()
            .filter(|a| !is_clap_builtin(a))
            .map(arg_json)
            .collect::<Vec<_>>(),
        "subcommands": cmd
            .get_subcommands()
            .filter(|s| s.get_name() != "help" && !s.is_hide_set())
            .map(command_json)
            .collect::<Vec<_>>(),
    });
    // The other spellings of a command (`serve`'s `engine-serve`), so the
    // generated reference names them.
    let aliases: Vec<&str> = cmd.get_visible_aliases().collect();
    if !aliases.is_empty() {
        row["aliases"] = json!(aliases);
    }
    row
}

/// The parser's command tree. Building it takes more stack than a test's
/// thread has in an unoptimised build, so it is built on a thread of its own.
pub fn command_tree() -> clap::Command {
    const STACK: usize = 16 << 20;
    std::thread::Builder::new()
        .stack_size(STACK)
        .spawn(Cli::command)
        .expect("a thread for the command tree")
        .join()
        .expect("the command tree")
}

/// The whole command tree as JSON, walked out of the parser.
///
/// Not only documentation: the surface as DATA is what lets anything
/// else — a capability matrix, a completeness gate — ask what the CLI
/// can do without shelling out and parsing `--help`.
pub fn surface() -> Value {
    let cmd = command_tree();
    json!({
        "binary": cmd.get_name(),
        "about": cmd.get_about().map(|a| a.to_string()),
        "protocol": paged_canvas::channel::PROTOCOL_VERSION.0,
        // A hidden command (a server's instance) is no part of the surface.
        "commands": cmd
            .get_subcommands()
            .filter(|s| s.get_name() != "help" && !s.is_hide_set())
            .map(command_json)
            .collect::<Vec<_>>(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The committed artifact is what docs.paged.media generates its
    /// command reference from. A flag added here and not regenerated
    /// there is a page that lies, which is the whole failure mode a
    /// generated reference exists to remove.
    #[test]
    fn cli_json_artifact_is_current() {
        let generated = serde_json::to_string_pretty(&surface()).unwrap();
        let committed = include_str!("../cli.json");
        assert_eq!(
            committed.trim_end(),
            generated.trim_end(),
            "cli.json is stale — regenerate: \
             cargo run -p paged-cli --example emit-cli-surface > crates/paged-cli/cli.json"
        );
    }

    /// Anti-fail-open: a walker that stops matching would emit an empty
    /// tree, the docs page would render empty, and every check above
    /// would still pass.
    #[test]
    fn the_walk_finds_a_real_tree() {
        let s = surface();
        let commands = s["commands"].as_array().expect("commands");
        assert!(
            commands.len() >= 12,
            "only {} top-level commands walked — the extractor is broken, not the CLI",
            commands.len()
        );
        let read = commands
            .iter()
            .find(|c| c["name"] == "read")
            .expect("`read` is a command");
        assert!(
            read["subcommands"].as_array().map(Vec::len).unwrap_or(0) >= 17,
            "`paged read` should carry every diagnostic question"
        );
        // Help strings are the page's prose. A tree with none is a page
        // with none.
        assert!(
            commands.iter().all(|c| c["about"].is_string()),
            "every command needs a doc comment — it is the page's text"
        );

        // And so is every ARGUMENT's. An arg with no help renders as a
        // bare `--flag` on docs.paged.media, which tells a reader less
        // than `--help` does — the one thing a generated page must not
        // manage.
        fn undocumented(cmd: &Value, prefix: &str) -> Vec<String> {
            let path = format!("{prefix} {}", cmd["name"].as_str().unwrap_or("?"));
            let mut out: Vec<String> = cmd["args"]
                .as_array()
                .map(|args| {
                    args.iter()
                        .filter(|a| !a["help"].is_string())
                        .map(|a| format!("{path} :: {}", a["name"].as_str().unwrap_or("?")))
                        .collect()
                })
                .unwrap_or_default();
            if let Some(subs) = cmd["subcommands"].as_array() {
                for sub in subs {
                    out.extend(undocumented(sub, &path));
                }
            }
            out
        }
        let bare: Vec<String> = commands
            .iter()
            .flat_map(|c| undocumented(c, "paged"))
            .collect();
        assert!(
            bare.is_empty(),
            "these arguments carry no doc comment, so the generated page shows a \
             bare flag with nothing beside it: {bare:?}"
        );
    }
}

/// Engine ADR 1356 — what `paged render` draws beside a page and how it
/// encodes it.
#[derive(Debug, Clone, Default, clap::Args)]
pub struct ImageArgs {
    /// Pages by number, `1-3,5`: one file each, the first at `-o`, the
    /// others after it (`name-5.png`), or into a directory `-o` names.
    #[arg(long, value_name = "LIST")]
    pub pages: Option<String>,
    /// Each image is the spread of the pages chosen, its pages side by side.
    #[arg(long)]
    pub spreads: bool,
    /// An item by id: the image is that item alone, cropped to what it draws.
    #[arg(long, value_name = "ID")]
    pub item: Option<String>,
    /// `png`, `jpeg`, `webp`, `tiff`, `gif`, `bmp`, `tga`, `jxl` or `svg`
    /// (default: `-o`'s extension, else PNG).
    #[arg(long, value_name = "FORMAT")]
    pub format: Option<String>,
    /// JPEG quality, 1 to 100 (default 90).
    #[arg(long, value_name = "N")]
    pub quality: Option<u8>,
    /// `rgb` (the default) or `gray`.
    #[arg(long, value_name = "SPACE")]
    pub color_space: Option<String>,
    /// No anti-aliasing (refused: the rasteriser always smooths edges).
    #[arg(long)]
    pub no_anti_alias: bool,
    /// The document's bleed around the page.
    #[arg(long)]
    pub bleed: bool,
    /// What nothing covers transparent instead of paper white (not a JPEG;
    /// an SVG has no paper either way).
    #[arg(long)]
    pub transparent: bool,
    /// Separations plates instead of the composite, as the press prints
    /// them: `cyan,magenta,yellow,black` or spot swatch ids (`Color/<id>`).
    #[arg(long, value_name = "LIST", value_delimiter = ',')]
    pub plates: Option<Vec<String>>,
    /// How the plates show: `color` (each in its ink, the default) or `gray`.
    #[arg(long, value_name = "MODE")]
    pub plate_mode: Option<String>,
    /// An SVG's text: `outlines` (the default: the same everywhere) or
    /// `text`, naming its font.
    #[arg(long, value_name = "MODE")]
    pub svg_text: Option<String>,
    /// An SVG without line breaks, with two decimal places.
    #[arg(long)]
    pub minify: bool,
    /// An SVG's decimal places, 0 to 6 (default 3, or 2 with `--minify`).
    #[arg(long, value_name = "N")]
    pub precision: Option<u8>,
}

impl ImageArgs {
    /// The render options these flags and the page flags spell.
    pub fn options(&self, page: Option<String>, all: bool, dpi: f32) -> paged_host::RenderOptions {
        paged_host::RenderOptions {
            page,
            all,
            dpi,
            pages: self.pages.clone(),
            spreads: self.spreads,
            item: self.item.clone(),
            format: self.format.clone(),
            quality: self.quality,
            color_space: self.color_space.clone(),
            anti_alias: self.no_anti_alias.then_some(false),
            bleed: self.bleed,
            transparent: self.transparent,
            plates: self.plates.clone(),
            plate_mode: self.plate_mode.clone(),
            svg_text: self.svg_text.clone(),
            minify: self.minify,
            precision: self.precision,
        }
    }
}
