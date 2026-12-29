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

//! A host for tests: a directory as the sandbox, documents opened with the
//! engine's loader and exported through its own PDF, IDML and `.paged`
//! writers, with paged's own export profiles. Not a product host: no link
//! resolution, no font discovery, no image export.

use paged_canvas::export::CanvasExportSession;
use paged_canvas::{CanvasModel, CanvasOptions, PROTOCOL_VERSION};

use crate::{
    ConsoleChannel, DirFs, DocHandle, DocumentHost, DocumentInfo, ExportFormat, ExportProfile,
    ExportReport, ExportRequest, FontInfo, FontSource, HostError, HostErrorKind, HostInfo,
    HostState, NewDocument, OpenOptions, PageRange, PdfSettings, ProfileKind, SandboxFs,
    SaveChoice, VPath,
};

struct OpenDocument {
    handle: DocHandle,
    name: String,
    path: Option<VPath>,
    model: CanvasModel,
    /// `last_applied_seq` when it was opened or last saved.
    saved_seq: u64,
}

/// See the module documentation.
pub struct TestHost {
    fs: DirFs,
    options: CanvasOptions,
    documents: Vec<OpenDocument>,
    next: u32,
    untitled: u32,
    state: HostState,
    /// Every console line, in order.
    pub console: Vec<(ConsoleChannel, String)>,
    started: std::time::Instant,
}

impl TestHost {
    /// A host whose sandbox is the directory `root`; documents load with
    /// default options (the engine's fallback font).
    pub fn new(root: impl Into<std::path::PathBuf>) -> TestHost {
        TestHost::with_options(root, CanvasOptions::default())
    }

    /// [`TestHost::new`] with the options documents load with (fonts,
    /// colour profiles).
    pub fn with_options(root: impl Into<std::path::PathBuf>, options: CanvasOptions) -> TestHost {
        TestHost {
            fs: DirFs::new(root),
            options,
            documents: Vec::new(),
            next: 1,
            untitled: 0,
            state: HostState::default(),
            console: Vec::new(),
            started: std::time::Instant::now(),
        }
    }

    fn doc(&self, handle: DocHandle) -> Result<&OpenDocument, HostError> {
        self.documents
            .iter()
            .find(|d| d.handle == handle)
            .ok_or_else(|| HostError::new(HostErrorKind::NotFound, format!("{handle} is not open")))
    }

    fn doc_mut(&mut self, handle: DocHandle) -> Result<&mut OpenDocument, HostError> {
        self.documents
            .iter_mut()
            .find(|d| d.handle == handle)
            .ok_or_else(|| HostError::new(HostErrorKind::NotFound, format!("{handle} is not open")))
    }

    fn adopt(&mut self, model: CanvasModel, name: String, path: Option<VPath>) -> DocHandle {
        let handle = DocHandle(self.next);
        self.next += 1;
        let saved_seq = model.last_applied_seq();
        self.documents.push(OpenDocument {
            handle,
            name,
            path,
            model,
            saved_seq,
        });
        handle
    }

    fn untitled_name(&mut self) -> String {
        self.untitled += 1;
        format!("Untitled-{}", self.untitled)
    }

    fn engine(e: impl std::fmt::Display) -> HostError {
        HostError::new(HostErrorKind::Engine, e.to_string())
    }

    fn pdf_bytes(
        model: &CanvasModel,
        settings: &PdfSettings,
        pages: PageRange,
    ) -> Result<(Vec<u8>, Vec<String>, u32), HostError> {
        let mut options = settings.options();
        if let Some(name) = options.profile.take() {
            // paged's own profiles, as every paged host offers them.
            let profile = crate::profiles::pdf_profile(&name).ok_or_else(|| {
                HostError::new(
                    HostErrorKind::NotFound,
                    format!(
                        "no PDF profile {name:?}: {}",
                        crate::profiles::pdf_profile_names().join(", ")
                    ),
                )
            })?;
            options = options.over(&profile);
        }
        let mut options = options.wire_options();
        if let PageRange::Span { first, last } = pages {
            options.page_from = Some(first);
            options.page_to = Some(last);
        }
        let (mut session, total) =
            CanvasExportSession::begin(model, &options).map_err(TestHost::engine)?;
        for _ in 0..total {
            session.export_next_page().map_err(TestHost::engine)?;
        }
        let finished = session.finish().map_err(TestHost::engine)?;
        Ok((finished.pdf_bytes, finished.diagnostics, total as u32))
    }
}

impl DocumentHost for TestHost {
    fn documents(&self) -> Vec<DocHandle> {
        self.documents.iter().map(|d| d.handle).collect()
    }

    fn open(&mut self, path: &VPath, options: &OpenOptions) -> Result<DocHandle, HostError> {
        let assets = OpenOptions {
            copy: options.copy,
            ..OpenOptions::default()
        };
        if *options != assets {
            return Err(HostError::new(
                HostErrorKind::Unsupported,
                "the test host opens documents with its own fonts and profiles",
            ));
        }
        let bytes = self.fs.read(path)?;
        let id = format!("doc-{}", self.next);
        let model =
            CanvasModel::load(id, &bytes, self.options.clone()).map_err(TestHost::engine)?;
        let (name, path) = if options.copy {
            (self.untitled_name(), None)
        } else {
            (
                path.file_name().unwrap_or_default().to_string(),
                Some(path.clone()),
            )
        };
        Ok(self.adopt(model, name, path))
    }

    fn create(&mut self, spec: &NewDocument) -> Result<DocHandle, HostError> {
        let id = format!("doc-{}", self.next);
        let (width_pt, height_pt) = spec.page_size()?;
        let model = CanvasModel::new_blank_layout(
            id,
            width_pt,
            height_pt,
            spec.pages.max(1),
            spec.facing,
            self.options.clone(),
        )
        .map_err(TestHost::engine)?;
        let name = self.untitled_name();
        Ok(self.adopt(model, name, None))
    }

    fn model(&mut self, doc: DocHandle) -> Result<&mut CanvasModel, HostError> {
        Ok(&mut self.doc_mut(doc)?.model)
    }

    fn info(&self, doc: DocHandle) -> Result<DocumentInfo, HostError> {
        let d = self.doc(doc)?;
        Ok(DocumentInfo {
            handle: d.handle,
            name: d.name.clone(),
            path: d.path.clone(),
            modified: d.model.last_applied_seq() != d.saved_seq,
            pages: d.model.page_count() as u32,
        })
    }

    fn save(&mut self, doc: DocHandle, to: Option<&VPath>, copy: bool) -> Result<VPath, HostError> {
        let d = self.doc(doc)?;
        let target = to.or(d.path.as_ref()).cloned().ok_or_else(|| {
            HostError::new(
                HostErrorKind::Invalid,
                format!("{} is untitled: name a path to save it to", d.name),
            )
        })?;
        let idml = target
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("idml"));
        let bytes = if idml {
            d.model.export_idml()
        } else {
            d.model.export_paged(PROTOCOL_VERSION.0)
        }
        .map_err(TestHost::engine)?;
        self.fs.write(&target, &bytes)?;
        if !copy {
            let d = self.doc_mut(doc)?;
            d.name = target.file_name().unwrap_or_default().to_string();
            d.path = Some(target.clone());
            d.saved_seq = d.model.last_applied_seq();
        }
        Ok(target)
    }

    fn close(&mut self, doc: DocHandle, choice: SaveChoice) -> Result<(), HostError> {
        if choice == SaveChoice::Save {
            self.save(doc, None, false)?;
        }
        self.doc(doc)?;
        self.documents.retain(|d| d.handle != doc);
        Ok(())
    }

    fn export(
        &mut self,
        doc: DocHandle,
        request: &ExportRequest,
    ) -> Result<ExportReport, HostError> {
        let model = &self.doc(doc)?.model;
        let (to, bytes, diagnostics, pages) = match request {
            ExportRequest::Pdf {
                settings,
                pages,
                to,
            } => {
                let (bytes, diagnostics, count) = TestHost::pdf_bytes(model, settings, *pages)?;
                (to, bytes, diagnostics, count)
            }
            ExportRequest::File {
                format: ExportFormat::Idml,
                to,
            } => (
                to,
                model.export_idml().map_err(TestHost::engine)?,
                model
                    .idml_export_losses()
                    .into_iter()
                    .map(|l| l.message)
                    .collect(),
                model.page_count() as u32,
            ),
            ExportRequest::File {
                format: ExportFormat::Paged,
                to,
            } => (
                to,
                model
                    .export_paged(PROTOCOL_VERSION.0)
                    .map_err(TestHost::engine)?,
                Vec::new(),
                model.page_count() as u32,
            ),
            ExportRequest::File { format, .. } => {
                return Err(HostError::new(
                    HostErrorKind::Unsupported,
                    format!("the test host exports no .{format}"),
                ))
            }
            ExportRequest::Image { .. } => {
                return Err(HostError::new(
                    HostErrorKind::Unsupported,
                    "the test host exports no images",
                ))
            }
            ExportRequest::Xml { .. } => {
                return Err(HostError::new(
                    HostErrorKind::Unsupported,
                    "the test host exports no XML",
                ))
            }
        };
        let to = to.clone();
        self.fs.write(&to, &bytes)?;
        Ok(ExportReport {
            files: vec![to],
            pages,
            bytes: bytes.len() as u64,
            diagnostics,
        })
    }

    /// A picture into a frame (a raster file; the test host lays out no SVG
    /// or PSD layers), fitted or placed by its transform as `PlaceOptions`
    /// say: the picture's bytes, then the engine's own fit (engine ADR 1341).
    fn place(
        &mut self,
        doc: DocHandle,
        frame: &str,
        file: &VPath,
        options: &crate::PlaceOptions,
    ) -> Result<serde_json::Value, HostError> {
        use paged_canvas::channel::Mutation;
        let bytes = self.fs.read(file)?;
        let size = bytes.len();
        let model = &mut self.doc_mut(doc)?.model;
        let id = paged_canvas::element_selection::ElementId::parse(frame).ok_or_else(|| {
            HostError::new(
                crate::HostErrorKind::Invalid,
                format!("{frame}: not a frame"),
            )
        })?;
        if options.transform.is_some() || options.layers {
            return Err(HostError::new(
                crate::HostErrorKind::Unsupported,
                "the test host places a picture by its fit only",
            ));
        }
        model
            .apply_mutation(&Mutation::ReplaceImageBytes {
                element_id: id.raw_id().to_string(),
                bytes: Some(bytes.into()),
            })
            .map_err(Self::engine)?;
        if let Some(fit) = options.fit.as_deref() {
            let m = model
                .fit_frame_mutation(&id, fit)
                .map_err(|e| HostError::new(crate::HostErrorKind::Invalid, e))?;
            model.apply_mutation(&m).map_err(Self::engine)?;
        }
        Ok(serde_json::json!({ "kind": "picture", "bytes": size, "notes": [] }))
    }

    fn asset(&mut self, path: &VPath) -> Result<Vec<u8>, HostError> {
        self.fs.read(path)
    }

    fn export_profiles(&self, kind: ProfileKind) -> Vec<ExportProfile> {
        crate::profiles::export_profiles(kind)
    }

    fn fonts(&self) -> Vec<FontInfo> {
        self.options
            .font_registry
            .iter()
            .map(|f| FontInfo {
                family: f.family.clone(),
                style: f.style.clone().unwrap_or_default(),
                postscript_name: None,
                source: FontSource::Host,
            })
            .collect()
    }

    fn fs(&mut self) -> &mut dyn SandboxFs {
        &mut self.fs
    }

    fn console(&mut self, channel: ConsoleChannel, line: &str) {
        self.console.push((channel, line.to_string()));
    }

    fn state(&mut self) -> &mut HostState {
        &mut self.state
    }

    fn host_info(&self) -> HostInfo {
        HostInfo {
            name: "paged".to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
            platform: std::env::consts::OS.to_string(),
        }
    }

    fn now_ms(&self) -> f64 {
        self.started.elapsed().as_secs_f64() * 1000.0
    }

    fn unix_ms(&self) -> f64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0.0, |d| d.as_secs_f64() * 1000.0)
    }
}
