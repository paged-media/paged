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

//! # paged-host-api — the generic document host (engine ADR 1319)
//!
//! A [`DocumentHost`] holds the documents a session has open and does the
//! work that touches the world outside a document: it opens and creates
//! documents, saves, exports and closes them, reads linked assets, lists
//! fonts and export profiles, and owns the sandboxed file system
//! ([`SandboxFs`]) a script sees. paged's own scripts, the command line, the
//! servers and the compatibility adapters (crates named `paged-compat-*`) all
//! reach documents through this one trait, in paged's vocabulary; an adapter
//! maps another product's names onto it and keeps its own state in the
//! host's [`HostState`] slot.
//!
//! The crate is wasm-clean: it reads no clock and touches no file system of
//! its own. A host supplies both ([`DocumentHost::now_ms`] and
//! [`DocumentHost::unix_ms`], [`DocumentHost::fs`]). [`MemFs`] is an in-memory file system any host may
//! use; `DirFs` (feature `dir-fs`) and `TestHost` (feature `test-host`) are
//! native.
//!
//! ## Lifetime and threading
//!
//! A host lives for a session, not for one script: the documents it holds
//! and its [`HostState`] survive from one script run to the next, so a
//! client may open a document in one run and export it in the next. A host
//! is used from one thread (the script engine's), and nothing here is
//! `Send`.

mod formats;
mod fs;
pub mod merge;
pub mod options;
mod path;
pub mod profiles;
pub mod reports;
mod state;
#[cfg(feature = "test-host")]
mod test_host;
mod types;
pub mod ucf;
mod xml;
#[cfg(feature = "xml")]
pub mod xml_read;
#[cfg(feature = "xml")]
pub mod xpath;

pub use formats::{names_a_document, ExportFormat, ImageFormat, DOCUMENT_EXTENSIONS};
#[cfg(feature = "dir-fs")]
pub use fs::DirFs;
pub use fs::{DirEntry, EntryKind, FileStat, MemFs, SandboxFs};
pub use options::{
    DataApplyOptions, DataComposeOptions, DataMergeOptions, DataOverrideOptions, DesignSpec,
    FieldFill, FontBinding, OpenAsTemplateOptions, OpenOptions, PackageOptions, PdfExportOptions,
    PlaceOptions, PreflightOptions, PrintSpec, RenderOptions, SignOffOptions,
};
pub use paged_canvas::channel::{HostObjectAnswer, HostObjectCall, HostObjectError};
pub use paged_canvas::CanvasModel;
pub use path::VPath;
pub use state::HostState;
#[cfg(feature = "test-host")]
pub use test_host::TestHost;
pub use types::{
    ConsoleChannel, DocHandle, DocumentFont, DocumentInfo, ExportProfile, ExportReport,
    ExportRequest, FontInfo, FontOrigin, FontSource, FontStatus, HostError, HostErrorKind,
    HostInfo, LinkInfo, LinkStatus, NewDocument, PageRange, PdfSettings, ProfileKind, SaveChoice,
    DEFAULT_PAGE_SIZE,
};
pub use xml::{XPathHit, XmlExportOptions, XmlImportMode, XmlImportOptions, XmlSource};

/// The document host of a session (engine ADR 1319). See the crate
/// documentation for what lives how long.
pub trait DocumentHost {
    /// The open documents, in the order they were opened.
    fn documents(&self) -> Vec<DocHandle>;

    /// Open the document at `path` (IDML or `.paged`).
    fn open(&mut self, path: &VPath, options: &OpenOptions) -> Result<DocHandle, HostError>;

    /// Create a new, untitled document.
    fn create(&mut self, spec: &NewDocument) -> Result<DocHandle, HostError>;

    /// The model of an open document: what reads and writes go through
    /// (the catalog's paths, the wire's mutations, the set planner).
    fn model(&mut self, doc: DocHandle) -> Result<&mut CanvasModel, HostError>;

    /// What the host knows about an open document.
    fn info(&self, doc: DocHandle) -> Result<DocumentInfo, HostError>;

    /// Save a document to `to`, or to the path it was opened from or last
    /// saved to. The extension picks the format (`.idml` writes IDML,
    /// anything else `.paged`). With `copy`, the document keeps its path and
    /// its unsaved state; otherwise it takes `to` as its path and counts as
    /// saved. Answers the path written.
    fn save(&mut self, doc: DocHandle, to: Option<&VPath>, copy: bool) -> Result<VPath, HostError>;

    /// Close a document, saving it first when `choice` says so.
    fn close(&mut self, doc: DocHandle, choice: SaveChoice) -> Result<(), HostError>;

    /// Export a document.
    fn export(
        &mut self,
        doc: DocHandle,
        request: &ExportRequest,
    ) -> Result<ExportReport, HostError>;

    /// The bytes of a linked asset, resolved by the host's link policy.
    fn asset(&mut self, path: &VPath) -> Result<Vec<u8>, HostError>;

    /// The export profiles of a kind the host offers, by name.
    fn export_profiles(&self, kind: ProfileKind) -> Vec<ExportProfile>;

    /// The fonts documents can use.
    fn fonts(&self) -> Vec<FontInfo>;

    /// The sandboxed file system scripts see.
    fn fs(&mut self) -> &mut dyn SandboxFs;

    /// A line a script printed. A host logs it, streams it to a client, or
    /// drops it; the runtime also returns it with the run's outcome.
    fn console(&mut self, channel: ConsoleChannel, line: &str);

    /// State kept for the session by whoever runs scripts on this host
    /// (an adapter's preferences and id maps), keyed by type.
    fn state(&mut self) -> &mut HostState;

    /// The host's name, version and platform.
    fn host_info(&self) -> HostInfo;

    /// Milliseconds on a monotonic clock: what a script's wall-clock
    /// budget is measured against.
    fn now_ms(&self) -> f64;

    /// Milliseconds since 1970 on the wall clock: what a date written into
    /// a document or a log is taken from. [`DocumentHost::now_ms`] starts
    /// anywhere, so it dates nothing.
    fn unix_ms(&self) -> f64;

    // paged's document operations beyond opening, saving and exporting
    // (engine ADR 1323): what the command line's `render`, `package`,
    // `place` and `template fill` do, by the same option types. A host
    // that does not offer one answers `Unsupported`.

    /// Render pages to PNG: one file `to`, or with `options.all` one file
    /// per page into the folder `to`.
    fn render(
        &mut self,
        doc: DocHandle,
        to: &VPath,
        options: &RenderOptions,
    ) -> Result<ExportReport, HostError> {
        let _ = (doc, to, options);
        Err(unsupported("render"))
    }

    /// Collect the document, its links and its fonts into the folder `to`
    /// (made, empty). Answers the package's report.
    fn package(
        &mut self,
        doc: DocHandle,
        to: &VPath,
        options: &PackageOptions,
    ) -> Result<serde_json::Value, HostError> {
        let _ = (doc, to, options);
        Err(unsupported("package"))
    }

    /// Place the file `file` into the frame `frame` (an address): a
    /// picture in the frame, an SVG's or a PSD's layers as page items in
    /// its place. Answers what was placed (`{ kind, bytes | items, notes }`).
    fn place(
        &mut self,
        doc: DocHandle,
        frame: &str,
        file: &VPath,
        options: &PlaceOptions,
    ) -> Result<serde_json::Value, HostError> {
        let _ = (doc, frame, file, options);
        Err(unsupported("place"))
    }

    /// Whether the host answers calls on the modules' objects and typed
    /// commands ([`DocumentHost::object_call`]).
    fn has_objects(&self) -> bool {
        false
    }

    /// Answer one call on a document's named objects: a module's
    /// (`plugin:<module>/<kind>/<id>`) or a typed command, the engine's or a
    /// module's (engine ADR 1539). A refusal is the answer's `error`.
    fn object_call(&mut self, doc: DocHandle, call: &HostObjectCall) -> HostObjectAnswer {
        let _ = (doc, call);
        HostObjectAnswer {
            value: serde_json::Value::Null,
            error: Some(HostObjectError {
                code: "noHost".into(),
                reason: unsupported("answer for the modules' objects").message,
                index: None,
            }),
        }
    }

    /// Have the document's module content (its web frames, engine ADR 1545)
    /// on its pages as it is now: what a check or a digest of the pages asks
    /// for first. No edit. A host that draws none has nothing to do.
    fn show_module_content(&mut self, doc: DocHandle) -> Result<(), HostError> {
        let _ = doc;
        Ok(())
    }

    /// Put the content of the web frame `frame` (an address) on its page as
    /// page items, one undo step; the frame keeps its HTML. Answers
    /// `{ items, leftOut }`.
    fn bake_web_frame(
        &mut self,
        doc: DocHandle,
        frame: &str,
    ) -> Result<serde_json::Value, HostError> {
        let _ = (doc, frame);
        Err(unsupported("bake web frames"))
    }

    /// Ask one of the engine's diagnostic reads of a document: a wire
    /// request that only answers (`paged read`'s), as the wire's JSON
    /// (`{ kind, payload }`), answered with the reply's JSON text, as
    /// `paged read --compact` prints it. A request that is not a read is
    /// `Invalid`; a read the engine refuses is `Engine`. JSON in and out:
    /// the wire's types are (de)serialized by the host, so a runtime that
    /// only calls this (the editor's wasm) carries no second copy of them.
    fn read(&mut self, doc: DocHandle, request: &serde_json::Value) -> Result<String, HostError> {
        let _ = (doc, request);
        Err(unsupported("answer the engine's reads"))
    }

    /// Fill a template's fields as a filler (engine ADR 1001): the
    /// session takes the filler role, so a value the template does not
    /// permit is refused.
    fn fill_template(&mut self, doc: DocHandle, values: &[FieldFill]) -> Result<(), HostError> {
        let _ = (doc, values);
        Err(unsupported("fill a template"))
    }

    /// The template's fields as rows of the `templateFields` collection, a
    /// module's field with the value its module reads (engine ADR 1548).
    /// `None` from a host that reads no more than the engine does.
    fn template_fields(&mut self, doc: DocHandle) -> Result<Option<serde_json::Value>, HostError> {
        let _ = doc;
        Ok(None)
    }

    /// The kinds of field its modules offer a template: `[{ kind, title,
    /// control, grants }]` (engine ADR 1548).
    fn template_field_kinds(&self) -> Vec<serde_json::Value> {
        Vec::new()
    }

    /// Merge the records of the data source `source` (a CSV or tab-delimited
    /// text file, read by InDesign's Data Merge rules) into the document
    /// through its record template (engine ADR 1350), each image field's
    /// picture placed from beside the data source (the host's `place`).
    /// Answers the merge's report. Every host merges through this one
    /// function: the source and the pictures come from its sandbox.
    fn data_merge(
        &mut self,
        doc: DocHandle,
        source: &VPath,
        options: &DataMergeOptions,
    ) -> Result<serde_json::Value, HostError> {
        merge::merge_source(self, doc, source, options)
    }

    // paged.data's bindings a document carries (core ADR 1014), on the host
    // since engine ADR 1350: what `paged data bindings | apply | batch` do.

    /// The data bindings the document's labels carry, the source files
    /// their recipe asks for and its queries.
    fn data_bindings(&mut self, doc: DocHandle) -> Result<serde_json::Value, HostError> {
        let _ = doc;
        Err(unsupported("read data bindings"))
    }

    /// Resolve the document's data bindings at one record and write their
    /// values. Answers the report (`{record, applied, queries,
    /// missingSources, failed}`).
    fn data_apply(
        &mut self,
        doc: DocHandle,
        options: &DataApplyOptions,
    ) -> Result<serde_json::Value, HostError> {
        let _ = (doc, options);
        Err(unsupported("apply data bindings"))
    }

    /// What `data_apply` with `options` would make, made on a copy of the
    /// document (engine ADR 1382): the apply's report, the copy's page
    /// count, the stories it leaves overset, the publication check on it and
    /// its digest. The document itself is untouched.
    fn data_candidate(
        &mut self,
        doc: DocHandle,
        options: &DataApplyOptions,
    ) -> Result<serde_json::Value, HostError> {
        let _ = (doc, options);
        Err(unsupported("make a data candidate"))
    }

    /// The production run (engine ADR 1386): what `data_candidate` would
    /// make, checked as it would be published and, with `options.proof`,
    /// compared with the approved proof; released, applied to the document
    /// (one undo step). Answers the run's report (`disposition`, `reasons`,
    /// `mode`, the candidate's summary, the apply's report); the caller
    /// writes the output and its manifest.
    fn data_publish(
        &mut self,
        doc: DocHandle,
        options: &DataApplyOptions,
    ) -> Result<serde_json::Value, HostError> {
        let _ = (doc, options);
        Err(unsupported("publish data"))
    }

    /// Keep a binding's text instead of the data's, or stop keeping it (engine
    /// ADR 1387), at the record the options name, saved in the document's
    /// recipe so every run resolves it: one undo step. Answers what it did.
    fn data_override(
        &mut self,
        doc: DocHandle,
        options: &DataOverrideOptions,
    ) -> Result<serde_json::Value, HostError> {
        let _ = (doc, options);
        Err(unsupported("keep a binding's text"))
    }

    /// Repeat a group once per record of a query (engine ADR 1385): each copy
    /// filled from its record, measured by the composer, set in columns and
    /// rows onto the pages it takes; a previous run's copies replaced. One
    /// undo step. Answers what it placed.
    fn data_compose(
        &mut self,
        doc: DocHandle,
        options: &DataComposeOptions,
    ) -> Result<serde_json::Value, HostError> {
        let _ = (doc, options);
        Err(unsupported("repeat a group with data"))
    }

    /// Run a headless data batch job (paged.data's batch runner): the
    /// per-document lowered IR.
    fn data_batch(&mut self, job: &serde_json::Value) -> Result<serde_json::Value, HostError> {
        let _ = job;
        Err(unsupported("run a data batch"))
    }

    // A document's links and fonts (engine ADRs 1330, 1331): what `paged
    // links` and `paged fonts` report and do.

    /// The document's links, each with where it resolves now and its
    /// status.
    fn links(&mut self, doc: DocHandle) -> Result<Vec<LinkInfo>, HostError> {
        let _ = doc;
        Err(unsupported("report links"))
    }

    /// Point the link `link` (a [`LinkInfo::id`]) at the file `file`: one
    /// undo step that keeps the frame and the picture's size in it.
    fn relink(&mut self, doc: DocHandle, link: &str, file: &VPath) -> Result<LinkInfo, HostError> {
        let _ = (doc, link, file);
        Err(unsupported("relink"))
    }

    /// Read the file of the link `link` again.
    fn update_link(&mut self, doc: DocHandle, link: &str) -> Result<LinkInfo, HostError> {
        let _ = (doc, link);
        Err(unsupported("update links"))
    }

    /// Embed the file of the link `link` in the document: one undo step;
    /// the link keeps its name.
    fn embed_link(&mut self, doc: DocHandle, link: &str) -> Result<LinkInfo, HostError> {
        let _ = (doc, link);
        Err(unsupported("embed links"))
    }

    /// Engine ADR 1358 — import XML into the document's structure: merged
    /// into or appended to an element, as `options` say, as one undo step.
    /// A file that is not well-formed is refused with its line and column.
    /// Answers what was imported (`{ into, elements, pictures }`).
    fn import_xml(
        &mut self,
        doc: DocHandle,
        source: &XmlSource,
        options: &XmlImportOptions,
    ) -> Result<serde_json::Value, HostError> {
        let _ = (doc, source, options);
        Err(unsupported("import XML"))
    }

    /// Engine ADR 1358 — place the XML element `element` in the frame
    /// `frame`: its text becomes a text frame's story; a graphic frame is
    /// tagged by it, and a host that reads files places the picture its
    /// `href` names. One undo step.
    fn place_xml(
        &mut self,
        doc: DocHandle,
        element: &str,
        frame: &str,
    ) -> Result<serde_json::Value, HostError> {
        paged_canvas::xml_edit::place(self.model(doc)?, element, frame)
            .map_err(|e| HostError::new(HostErrorKind::Invalid, e))?;
        Ok(serde_json::json!({ "element": element, "frame": frame }))
    }

    /// Engine ADR 1358 — evaluate an XPath expression over the document's
    /// structure, from the element `context` (the document when absent).
    /// The subset it reads is the ADR's; anything else is refused.
    fn evaluate_xpath(
        &mut self,
        doc: DocHandle,
        expression: &str,
        context: Option<&str>,
    ) -> Result<Vec<XPathHit>, HostError> {
        let _ = (doc, expression, context);
        Err(unsupported("evaluate XPath"))
    }

    /// The fonts the document's text is set in and what serves each: the
    /// missing-font report.
    fn document_fonts(&mut self, doc: DocHandle) -> Result<Vec<DocumentFont>, HostError> {
        let _ = doc;
        Err(unsupported("report fonts"))
    }
}

fn unsupported(what: &str) -> HostError {
    HostError::new(
        HostErrorKind::Unsupported,
        format!("this host does not {what}"),
    )
}
