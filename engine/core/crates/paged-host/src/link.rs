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

//! Links found on disk, and files into frames.
//!
//! **Raster images** placed from a file go in as inline bytes
//! (`ReplaceImageBytes`): the document carries them. A `placeImage(uri)`
//! link draws from disk where the document is drawn ([`crate::assets`],
//! engine ADR 1330), found by [`LinkResolution`].
//!
//! **SVG** goes in as native page items: the engine's own SVG import
//! (`RequestSvgImport`, engine ADR 1031) plans the batch, fitted
//! proportionally and centred in the frame's box, and the frame it
//! stood in for is removed — an SVG has no place *inside* a graphic
//! frame, it becomes the paths, groups and swatches it draws.
//!
//! **A link** is looked up on disk by [`LinkResolution`] (its own path,
//! the path maps, its bases and their `Links/` folders) and, when asked,
//! embedded the same way ([`embed_links`]), so `paged script` can say
//! `placeImage(frame, "photo.jpg")` and the saved document carries the
//! picture.

use std::path::{Path, PathBuf};

use paged_canvas::channel::{MainToWorkerKind, Mutation, WorkerToMainKind};
pub use paged_host_api::options::PlaceOptions;
use paged_mutate::{PropertyPath, Value};
use paged_sniff::office::{document_file, DocumentFile};
use paged_sniff::picture::{picture_of, PictureFormat, PICTURE_FORMATS};
use paged_wire::{ElementId, PageId};

use crate::error::{Error, ErrorKind, IoContext, Result};
use crate::session::DocSession;

/// The lower-case extension of `path`, or "".
pub fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default()
}

/// What [`place`] makes of a file, by its content.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Content {
    /// Text the Word reader takes.
    Word,
    /// A spreadsheet (sheet ADR 538).
    Workbook,
    /// HTML.
    Html,
    /// A picture, as the one table lists it (engine ADR 1537).
    Picture(&'static PictureFormat),
}

/// Whether [`place`] takes the file `path`, whose contents are `bytes`, as
/// `opts` ask for: what can be said before a document is loaded.
pub fn check_placeable(path: &Path, bytes: &[u8], opts: &PlaceOptions) -> Result<()> {
    content_of(path, bytes, opts).map(|_| ())
}

/// Whether a frame can draw the file `path`, whose contents are `bytes`, as
/// its link: a picture, or an SVG as it is.
pub fn check_drawn(path: &Path, bytes: &[u8]) -> Result<()> {
    match content_of(path, bytes, &PlaceOptions::default())? {
        Content::Picture(format) if format.placed.in_a_frame() => Ok(()),
        _ => Err(Error::invalid(format!(
            "{} is no picture a frame can show",
            path.display()
        ))),
    }
}

fn content_of(path: &Path, bytes: &[u8], opts: &PlaceOptions) -> Result<Content> {
    let refused = |why: &str| Err(Error::invalid(format!("{} {why}", path.display())));
    let file = if crate::files::is_word(bytes) {
        Some((Content::Word, "a text document"))
    } else if crate::workbook::is_workbook(bytes, &path.to_string_lossy()) {
        Some((Content::Workbook, "a workbook"))
    } else {
        (document_file(bytes) == Some(DocumentFile::Html)).then_some((Content::Html, "HTML"))
    };
    let picture = picture_of(bytes).filter(|_| file.is_none());
    if picture.is_none() && file.is_none() {
        let known: Vec<&str> = PICTURE_FORMATS.iter().map(|f| f.label).collect();
        return refused(&format!(
            "is no picture Paged reads ({}), no HTML, no Word, RTF or OpenDocument text and no \
             workbook",
            known.join(", ")
        ));
    }
    let label = picture.map_or(file.map_or("", |(_, label)| label), |f| f.label);
    if opts.names_cells() && !matches!(file, Some((Content::Workbook, _))) {
        return refused(&format!("has no sheets to choose from: it is {label}"));
    }
    if opts.layers && picture.is_none_or(|f| f.name != "psd") {
        return refused(&format!("has no layers to place as frames: it is {label}"));
    }
    if opts.page.is_some() && picture.is_none_or(|f| f.name != "pdf") {
        return refused(&format!("has no pages to choose from: it is {label}"));
    }
    if opts.artwork && !picture.is_some_and(|f| f.placed.as_items()) {
        return refused(&format!("is no drawing to place as items: it is {label}"));
    }
    let Some(format) = picture else {
        return Ok(file.map_or(Content::Word, |(content, _)| content));
    };
    // A DXF is read when it is placed.
    let page = opts.page.map(std::num::NonZeroU32::get);
    if format.name != "dxf" && paged_canvas::picture::picture_info(bytes, page).is_none() {
        return refused(&match page {
            Some(page) if paged_canvas::picture::picture_info(bytes, None).is_some() => {
                format!("has no page {page}")
            }
            _ => format!("cannot be read as {label}"),
        });
    }
    Ok(Content::Picture(format))
}

/// `a,b,c,d,tx,ty`, the spelling of [`PlaceOptions::transform`] on a
/// command line.
pub fn parse_transform(spec: &str) -> Result<[f32; 6]> {
    let parts: Vec<&str> = spec.split(',').map(str::trim).collect();
    if parts.len() != 6 {
        return Err(Error::invalid(format!(
            "--transform wants six comma-separated numbers a,b,c,d,tx,ty, got {spec:?}"
        )));
    }
    let mut out = [0.0f32; 6];
    for (slot, text) in out.iter_mut().zip(parts) {
        *slot = text.parse::<f32>().map_err(|e| {
            Error::caused(
                ErrorKind::Invalid,
                e,
                format!("--transform component {text:?}"),
            )
        })?;
    }
    Ok(out)
}

/// The frame address `frame` names, or the error that says how to spell
/// one.
pub fn frame_address(frame: &str) -> Result<ElementId> {
    ElementId::parse(frame).ok_or_else(|| {
        Error::invalid(format!(
            "{frame:?} is not an element address — try `rectangle:<id>`"
        ))
    })
}

/// What [`place`] put into the frame.
pub enum Placed {
    /// The picture's bytes, in the frame.
    Raster { bytes: usize },
    /// A drawing's page items (SVG, DXF; a PDF's or an EPS's artwork), in
    /// the frame's place.
    Artwork(&'static PictureFormat, PlacedItems),
    /// A PSD's layers as frames, in the frame's place.
    PsdLayers(PlacedItems),
    /// A Word file's text and floats, in the frame's place.
    Word(PlacedItems),
    /// Cells or a chart of a workbook, in the frame's place.
    Workbook(PlacedItems),
    /// HTML, in the frame; and what the file lost.
    Html(Vec<String>),
}

impl Placed {
    /// What was placed, as a report: `{ kind: "raster", bytes }` or
    /// `{ kind: "svg" | "dxf" | "pdf" | "eps" | "psd" | "word" | "workbook",
    /// items, notes }` or `{ kind: "html", notes }`.
    pub fn report(&self) -> serde_json::Value {
        match self {
            Placed::Raster { bytes } => serde_json::json!({ "kind": "raster", "bytes": bytes }),
            Placed::Artwork(format, done) => {
                serde_json::json!({ "kind": format.name, "items": done.items, "notes": done.notes })
            }
            Placed::PsdLayers(done) => {
                serde_json::json!({ "kind": "psd", "items": done.items, "notes": done.notes })
            }
            Placed::Word(done) => {
                serde_json::json!({ "kind": "word", "items": done.items, "notes": done.notes })
            }
            Placed::Workbook(done) => {
                serde_json::json!({ "kind": "workbook", "items": done.items, "notes": done.notes })
            }
            Placed::Html(notes) => serde_json::json!({ "kind": "html", "notes": notes }),
        }
    }
}

/// [`place`] from a file: the file read, then the place.
pub fn place_file(
    session: &mut DocSession,
    frame: &str,
    image: &Path,
    opts: &PlaceOptions,
) -> Result<Placed> {
    let bytes = std::fs::read(image).io_context(|| format!("read {}", image.display()))?;
    place(session, frame, image, bytes, opts)
}

/// Put the file `image`, whose contents are `bytes`, into the graphic
/// frame `frame`: a picture into it, a drawing (SVG, DXF; with `artwork` a
/// PDF's page or an EPS) and a PSD's layers (`layers`) as items in its
/// place, a Word file as text frames, a workbook's cells as a table or a
/// chart of it as artwork, HTML as the frame's own content. What it is, its
/// content says. The
/// checks that need no document ([`check_placeable`], [`frame_address`])
/// a caller may make first, so a mistake costs no load.
pub fn place(
    session: &mut DocSession,
    frame: &str,
    image: &Path,
    bytes: Vec<u8>,
    opts: &PlaceOptions,
) -> Result<Placed> {
    let content = content_of(image, &bytes, opts)?;
    let address = frame_address(frame)?;
    Ok(match content {
        Content::Html => {
            let roots = session.assets().and_then(|a| a.links().roots.clone());
            let beside = Beside::new(image, roots.as_deref());
            Placed::Html(session.place_html(&address, &bytes, &|path| beside.read(path))?)
        }
        Content::Word => Placed::Word(place_word(session, frame, image, &bytes)?),
        Content::Workbook => Placed::Workbook(place_workbook(session, frame, image, &bytes, opts)?),
        Content::Picture(_) if opts.layers => {
            Placed::PsdLayers(place_psd_layers(session, frame, bytes)?)
        }
        Content::Picture(format) if opts.artwork || format.placed.is_drawing() => {
            let placed = place_artwork(session, frame, image, format, bytes, opts.page)?;
            Placed::Artwork(format, placed)
        }
        Content::Picture(_) => {
            let n = bytes.len();
            // The picture keeps the file as its link source, its bytes in the
            // document: what `paged links embed` leaves, so the link is named
            // by its file as InDesign's place names it (engine ADR 1373).
            let source = image
                .canonicalize()
                .ok()
                .map(|p| crate::links::file_uri(&p));
            place_picture(session, frame, bytes, source, opts)?;
            Placed::Raster { bytes: n }
        }
    })
}

/// The files at or below a file's own folder, which is as far as an HTML
/// file's names reach.
pub(crate) struct Beside {
    folder: PathBuf,
    within: LinkResolution,
}

impl Beside {
    /// The files beside `file`, below `roots` where there are any.
    pub(crate) fn new(file: &Path, roots: Option<&[PathBuf]>) -> Beside {
        let folder = file.parent().filter(|p| !p.as_os_str().is_empty());
        let folder = folder.unwrap_or(Path::new(".")).to_path_buf();
        let mut within = LinkResolution::default().confined_to(std::slice::from_ref(&folder));
        if let Some(roots) = roots {
            let real: Vec<PathBuf> = roots.iter().filter_map(|r| r.canonicalize().ok()).collect();
            let below = |own: &PathBuf| real.iter().any(|r| own.starts_with(r));
            within.roots.iter_mut().for_each(|own| own.retain(below));
        }
        Beside { folder, within }
    }

    /// The file at `path`, relative to the folder.
    pub(crate) fn read(&self, path: &str) -> Option<Vec<u8>> {
        let file = self.folder.join(path);
        std::fs::read(self.within.admits(&file).then_some(file)?).ok()
    }
}

/// Where a document's links are looked for on disk (engine ADRs 1317,
/// 1330): the link's own path when it is absolute; the path maps; the
/// folders a relative link is tried against, in order; then the link's
/// file name in each folder's `Links/` and in the folder itself.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LinkResolution {
    pub bases: Vec<PathBuf>,
    /// `(FROM, TO)`: a link whose path starts with `FROM` is looked for
    /// with `TO` in its place (another machine's folder, a drive letter, a
    /// sandbox path).
    pub map: Vec<(String, PathBuf)>,
    /// When set, the folders (their real paths) a found file must be below,
    /// every link followed (engine ADR 1366): a server's documents read no
    /// file of the machine outside its sandbox, however a link spells it
    /// (an absolute path, `..`, a map, a symbolic link).
    pub roots: Option<Vec<PathBuf>>,
}

impl LinkResolution {
    pub fn new(bases: Vec<PathBuf>) -> Self {
        Self {
            bases,
            map: Vec::new(),
            roots: None,
        }
    }

    /// Links found below `roots` only.
    pub fn confined_to(mut self, roots: &[PathBuf]) -> Self {
        self.roots = Some(roots.iter().filter_map(|r| r.canonicalize().ok()).collect());
        self
    }

    /// Whether `path` is a file a link may be read from.
    fn admits(&self, path: &Path) -> bool {
        if !path.is_file() {
            return false;
        }
        match &self.roots {
            None => true,
            Some(roots) => path
                .canonicalize()
                .is_ok_and(|real| roots.iter().any(|r| real.starts_with(r))),
        }
    }

    /// Where the links of the document at `doc` (none for a document with
    /// no file) are looked for when it opens with `opts`: its folder, then
    /// the options' link folders, through the options' path maps.
    pub fn for_document(doc: Option<&Path>, opts: &crate::OpenOptions) -> Result<Self> {
        let mut bases: Vec<PathBuf> = Vec::new();
        if let Some(dir) = doc.and_then(Path::parent) {
            bases.push(if dir.as_os_str().is_empty() {
                PathBuf::from(".")
            } else {
                dir.to_path_buf()
            });
        }
        bases.extend(opts.link_folders.iter().cloned());
        let map = opts
            .link_map
            .iter()
            .map(|spec| {
                paged_host_api::options::parse_link_map(spec).ok_or_else(|| {
                    Error::invalid(format!("--link-map wants FROM=TO, got {spec:?}"))
                })
            })
            .collect::<Result<_>>()?;
        let resolution = Self {
            bases,
            map,
            roots: None,
        };
        Ok(match &opts.link_roots {
            Some(roots) => resolution.confined_to(roots),
            None => resolution,
        })
    }

    /// The folders `files` stand in (an empty parent is the working
    /// directory, `.`), then the working directory itself: where a run
    /// of a script against a document looks for what the script names.
    pub fn beside(files: &[&Path]) -> Result<Self> {
        let mut bases: Vec<PathBuf> = Vec::new();
        for base in files.iter().filter_map(|f| f.parent()) {
            bases.push(if base.as_os_str().is_empty() {
                PathBuf::from(".")
            } else {
                base.to_path_buf()
            });
        }
        bases.push(std::env::current_dir()?);
        Ok(Self::new(bases))
    }

    /// A link's file on disk, the first of: the path [`link_path`] reads,
    /// when absolute and there; that path with a map's `TO` for its
    /// `FROM`; a relative path below each base; the file's name in each
    /// base's `Links/` folder, then in the base. `None` when no such file
    /// exists.
    pub fn resolve(&self, uri: &str) -> Option<PathBuf> {
        let path = link_path(uri)?;
        if path.is_absolute() && self.admits(&path) {
            return Some(path);
        }
        // A path of another machine keeps its own separators: `C:\Links\a.jpg`.
        let spelled = path.to_string_lossy().replace('\\', "/");
        for (from, to) in &self.map {
            let from = from.replace('\\', "/");
            let from = from.trim_end_matches('/');
            let Some(rest) = spelled.strip_prefix(from) else {
                continue;
            };
            if !(rest.is_empty() || rest.starts_with('/')) {
                continue;
            }
            let candidate = to.join(rest.trim_start_matches('/'));
            if self.admits(&candidate) {
                return Some(candidate);
            }
        }
        let foreign = path.is_absolute() || spelled.get(1..2) == Some(":");
        if !foreign {
            if let Some(p) = self
                .bases
                .iter()
                .map(|b| b.join(&path))
                .find(|p| self.admits(p))
            {
                return Some(p);
            }
        }
        let name = spelled.rsplit('/').next().filter(|n| !n.is_empty())?;
        self.bases
            .iter()
            .flat_map(|b| [b.join(crate::package::LINKS_DIR).join(name), b.join(name)])
            .find(|p| self.admits(p))
    }
}

/// The path a link spells: a `file:` URI (`file:/a`, `file:///a`) as the
/// path after its scheme, anything without a scheme as itself, percent
/// escapes decoded. `None` for an empty link and for one with another
/// scheme (`https://…`), which names no file on this machine.
pub fn link_path(uri: &str) -> Option<PathBuf> {
    if uri.is_empty() {
        return None;
    }
    let raw = match uri.strip_prefix("file:") {
        Some(rest) => rest.strip_prefix("//").unwrap_or(rest),
        None if uri.contains("://") => return None,
        None => uri,
    };
    Some(PathBuf::from(percent_decode(raw)))
}

pub(crate) fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
            if let Ok(b) = u8::from_str_radix(hex, 16) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// A mutation's reply as success, or the engine's refusal in its words.
pub fn applied(reply: WorkerToMainKind, what: &str) -> Result<()> {
    match reply {
        WorkerToMainKind::MutationApplied { .. } => Ok(()),
        WorkerToMainKind::MutationFailed { error } => {
            Err(Error::engine(format!("{what}: {error}")))
        }
        other => Err(Error::engine(format!(
            "{what}: the engine answered {other:?}"
        ))),
    }
}

/// The inner image transform `fit` resolves to for the Rectangle
/// `self_id` holding `bytes`, per [`paged_model::fitting`]. `None` when
/// `fit` names no content fit (`None`, `FrameToContent`) or the frame is
/// not a Rectangle (only Rectangles carry a fitting).
fn fitted_transform(
    session: &DocSession,
    self_id: &str,
    fit: &str,
    bytes: &[u8],
) -> Result<Option<[f32; 6]>> {
    use paged_model::fitting::{fit_transform, FitMode};
    let Some(mode) = FitMode::from_idml(fit) else {
        return Ok(None);
    };
    let info = paged_raster::probe(bytes)
        .map_err(|e| Error::caused(ErrorKind::Invalid, e, "read the image's pixel size"))?;
    let (w, h) = (info.width, info.height);
    let model = session.model()?;
    let rect = model
        .scene()
        .spreads
        .iter()
        .flat_map(|parsed| &parsed.spread.rectangles)
        .find(|r| r.self_id.as_deref() == Some(self_id));
    Ok(rect.and_then(|r| {
        let reference = r
            .frame_fitting
            .as_ref()
            .and_then(|f| f.reference_point.as_deref());
        fit_transform(mode, reference, r.bounds, w as f32, h as f32)
    }))
}

/// Put the picture `bytes` into the graphic frame `frame` (`rectangle:<id>`,
/// also `oval:` / `polygon:`): the page of a PDF, the fitting and the
/// explicit image transform (which wins over the fitting's) as `opts` say.
/// Its link source is `source` when given (a relink with the bytes, engine
/// ADR 1308), else kept as the frame has it.
fn place_picture(
    session: &mut DocSession,
    frame: &str,
    bytes: Vec<u8>,
    source: Option<String>,
    opts: &PlaceOptions,
) -> Result<()> {
    let (fit, transform) = (opts.fit.as_deref(), opts.transform);
    let element_id = frame_address(frame)?;
    let picture = match source {
        Some(uri) => Mutation::RelinkImage {
            element_id: frame.to_string(),
            uri,
            bytes: Some(bytes.clone().into()),
        },
        None => Mutation::ReplaceImageBytes {
            element_id: frame.to_string(),
            bytes: Some(bytes.clone().into()),
        },
    };
    let reply = session.send(MainToWorkerKind::Mutate(picture))?;
    applied(reply, "place the image")?;
    if let Some(page) = opts.page {
        let reply = session.send(MainToWorkerKind::Mutate(Mutation::SetElementProperty {
            element_id: element_id.clone(),
            path: PropertyPath::FramePdfPage,
            value: Value::Length(Some(page.get() as f32)),
        }))?;
        applied(reply, "choose the page")?;
    }
    // Fit and transform are ordinary properties; they ride the same
    // `SetElementProperty` a script would use.
    if let Some(fit) = fit {
        let reply = session.send(MainToWorkerKind::Mutate(Mutation::SetElementProperty {
            element_id: element_id.clone(),
            path: PropertyPath::FrameFittingType,
            value: Value::Text(fit.to_string()),
        }))?;
        applied(reply, "set the fitting")?;
    }
    // A fit is not a flag the picture remembers: IDML RESOLVES it on
    // place, into the inner `<Image>`'s `ItemTransform`, and carries that
    // transform. Do the same, so the model, the render and the exported
    // IDML all carry the fitted placement.
    let transform = match (transform, fit) {
        (Some(t), _) => Some(t),
        (None, Some(fit)) => fitted_transform(session, element_id.raw_id(), fit, &bytes)?,
        (None, None) => None,
    };
    if let Some(t) = transform {
        let reply = session.send(MainToWorkerKind::Mutate(Mutation::SetElementProperty {
            element_id,
            path: PropertyPath::ImageContentTransform,
            value: Value::Transform(Some(t)),
        }))?;
        applied(reply, "set the image transform")?;
    }
    Ok(())
}

/// The page a frame stands on and its box there (page-local pt, `[top,
/// left, bottom, right]`): the frame's bounds carried through its
/// transform into its spread, then onto the spread page that holds the
/// box's centre. With `text`, a text frame is one too.
pub fn frame_box(session: &DocSession, self_id: &str, text: bool) -> Result<(PageId, [f32; 4])> {
    let model = session.model()?;
    let apply = |t: Option<[f32; 6]>, x: f32, y: f32| match t {
        Some([a, b, c, d, e, f]) => (a * x + c * y + e, b * x + d * y + f),
        None => (x, y),
    };
    let spread_box = |bounds: &paged_model::Bounds, t: Option<[f32; 6]>| {
        let corners = [
            apply(t, bounds.left, bounds.top),
            apply(t, bounds.right, bounds.top),
            apply(t, bounds.left, bounds.bottom),
            apply(t, bounds.right, bounds.bottom),
        ];
        let xs = corners.map(|c| c.0);
        let ys = corners.map(|c| c.1);
        let min = |v: [f32; 4]| v.into_iter().fold(f32::INFINITY, f32::min);
        let max = |v: [f32; 4]| v.into_iter().fold(f32::NEG_INFINITY, f32::max);
        [min(ys), min(xs), max(ys), max(xs)]
    };
    for parsed in &model.scene().spreads {
        let s = &parsed.spread;
        let found = s
            .rectangles
            .iter()
            .find(|r| r.self_id.as_deref() == Some(self_id))
            .map(|r| spread_box(&r.bounds, r.item_transform))
            .or_else(|| {
                s.ovals
                    .iter()
                    .find(|o| o.self_id.as_deref() == Some(self_id))
                    .map(|o| spread_box(&o.bounds, o.item_transform))
            })
            .or_else(|| {
                s.polygons
                    .iter()
                    .find(|p| p.self_id.as_deref() == Some(self_id))
                    .map(|p| spread_box(&p.bounds, p.item_transform))
            })
            .or_else(|| {
                s.text_frames
                    .iter()
                    .find(|f| text && f.self_id.as_deref() == Some(self_id))
                    .map(|f| spread_box(&f.bounds, f.item_transform))
            });
        let Some([t, l, b, r]) = found else { continue };
        let (cx, cy) = ((l + r) / 2.0, (t + b) / 2.0);
        let pages: Vec<(String, [f32; 4])> = s
            .pages
            .iter()
            .filter_map(|p| Some((p.self_id.clone()?, spread_box(&p.bounds, p.item_transform))))
            .collect();
        let (id, [pt, pl, _, _]) = pages
            .iter()
            .find(|(_, [pt, pl, pb, pr])| cx >= *pl && cx <= *pr && cy >= *pt && cy <= *pb)
            .or(pages.first())
            .ok_or_else(|| Error::invalid(format!("{self_id} stands on a spread with no page")))?;
        return Ok((PageId(id.clone()), [t - pt, l - pl, b - pt, r - pl]));
    }
    Err(Error::invalid(format!(
        "no {} {self_id} in the document",
        if text { "frame" } else { "graphic frame" }
    )))
}

/// What an import into a frame made, for the report line. The groups are
/// items too.
pub struct PlacedItems {
    pub items: u32,
    pub notes: Vec<String>,
}

/// Import the drawing `bytes` of `format` (for a PDF its 1-based `page`) as
/// native page items fitted proportionally and centred in the box of the
/// frame `frame`, then remove that frame.
fn place_artwork(
    session: &mut DocSession,
    frame: &str,
    file: &Path,
    format: &PictureFormat,
    bytes: Vec<u8>,
    page: Option<std::num::NonZeroU32>,
) -> Result<PlacedItems> {
    match format.name {
        "pdf" => place_pdf_items(session, frame, file, &bytes, page),
        "dxf" => {
            let drawing = draw_dxf::dxf_to_svg(&bytes)
                .map_err(|e| Error::invalid(format!("{}: {e}", file.display())))?;
            // The drawing's layers are its top-level items.
            let mut placed = place_svg(session, frame, drawing.svg.into_bytes(), false)?;
            let lost = drawing.report.losses.iter().map(ToString::to_string);
            placed.notes.splice(0..0, lost);
            Ok(placed)
        }
        _ => place_svg(session, frame, bytes, true),
    }
}

/// Place a page of the PDF (or of the Illustrator file) `bytes` as items in
/// the box of the frame `frame`, which they replace (publish ADR 658).
fn place_pdf_items(
    session: &mut DocSession,
    frame: &str,
    file: &Path,
    bytes: &[u8],
    page: Option<std::num::NonZeroU32>,
) -> Result<PlacedItems> {
    let self_id = frame_address(frame)?.raw_id().to_string();
    let (page_id, [t, l, b, r]) = frame_box(session, &self_id, false)?;
    let page = page.map_or(1, std::num::NonZeroU32::get);
    let size = paged_canvas::picture::picture_info(bytes, Some(page))
        .ok_or_else(|| Error::invalid(format!("{} has no page {page}", file.display())))?;
    let (bw, bh) = (r - l, b - t);
    let scale = (bw / size.width).min(bh / size.height);
    let at = [
        l + (bw - size.width * scale) / 2.0,
        t + (bh - size.height * scale) / 2.0,
    ];
    let request = pdf_import::snippet::PlaceRequest {
        page: page as usize - 1,
        page_box: None,
        placement: [scale, 0.0, 0.0, scale, at[0], at[1]].map(f64::from),
        missing_fonts: Vec::new(),
        text: None,
        group: None,
        name: file.file_stem().map(|n| n.to_string_lossy().into_owned()),
        clip: None,
        sample_ppi: None,
    };
    let pasted = paste_pdf(session, bytes, request, page_id, Some(self_id))
        .map_err(|e| Error::invalid(format!("{}: {}", file.display(), e.reason)))?;
    let art = pasted.art;
    let mut notes = Vec::new();
    if !pasted.outlined.is_empty() {
        notes.push(format!(
            "text in {} became outlines: the document has no such font",
            pasted.outlined.join(", ")
        ));
    }
    notes.extend(art.losses.iter().map(ToString::to_string));
    let made = &art.counts;
    let groups = made.groups + made.clip_groups;
    Ok(PlacedItems {
        items: (made.paths + made.images + made.text_frames + groups) as u32,
        notes,
    })
}

/// A page of a PDF, or of an Illustrator file, on a page of the document.
pub(crate) struct PastedPdf {
    pub art: pdf_import::snippet::PlaceResult,
    /// The item that holds it all.
    pub root: Option<ElementId>,
    /// The font families the document lacks, whose text became outlines.
    pub outlined: Vec<String>,
}

/// Put what `request` makes of the file `bytes` on the page `page`, in the
/// place of the frame `instead_of` where one is named.
pub(crate) fn paste_pdf(
    session: &mut DocSession,
    bytes: &[u8],
    mut request: pdf_import::snippet::PlaceRequest,
    page: PageId,
    instead_of: Option<String>,
) -> std::result::Result<PastedPdf, pdf_import::command::Refused> {
    use pdf_import::command::Refused;

    let refused =
        |why: String| Refused::failed(format!("the document refused the placement: {why}"));
    let paste = |session: &mut DocSession, snippet: &str| {
        let paste = Mutation::PasteElements {
            snippet: snippet.to_string(),
            page_id: page.clone(),
            center: None,
        };
        let delete = instead_of.clone().map(|frame_id| Mutation::DeleteFrame {
            frame_id,
            with_story: false,
        });
        let batch = Mutation::Batch {
            ops: std::iter::once(paste).chain(delete).collect(),
            label: None,
        };
        match session.send(MainToWorkerKind::Mutate(batch)) {
            Ok(WorkerToMainKind::MutationApplied {
                minted, created_id, ..
            }) => Ok(minted.into_iter().next().map(|m| m.element).or(created_id)),
            Ok(WorkerToMainKind::MutationFailed { error }) => {
                Err(refused(serde_json::to_string(&error).unwrap_or_default()))
            }
            Ok(other) => Err(refused(format!("the engine answered {other:?}"))),
            Err(e) => Err(refused(e.to_string())),
        }
    };
    let art = pdf_import::snippet::place(bytes, &request)?;
    let model = session.model().map_err(|e| refused(e.to_string()))?;
    let mark = model.last_applied_seq();
    let root = paste(session, &art.snippet)?;
    // Text in a font the document does not have is outlined: whether it has
    // one, the document says once the text is in it.
    let model = session.model().map_err(|e| refused(e.to_string()))?;
    let fonts = model.fonts().into_iter();
    request.missing_fonts = fonts
        .filter(|f| f.is_missing && art.fonts.contains(&f.family))
        .map(|f| f.family)
        .collect();
    let again = (!request.missing_fonts.is_empty())
        .then(|| pdf_import::snippet::place(bytes, &request).ok())
        .flatten();
    let Some(outlines) = again else {
        return Ok(PastedPdf {
            art,
            root,
            outlined: Vec::new(),
        });
    };
    session.take_back(mark);
    let root = paste(session, &outlines.snippet)?;
    Ok(PastedPdf {
        art: outlines,
        root,
        outlined: request.missing_fonts,
    })
}

/// Import the SVG `bytes`, or the EPS, as native page items (one `group`
/// round them) fitted proportionally and centred in the box of the frame
/// `frame`, then remove that frame.
fn place_svg(
    session: &mut DocSession,
    frame: &str,
    bytes: Vec<u8>,
    group: bool,
) -> Result<PlacedItems> {
    let element_id = frame_address(frame)?;
    let self_id = element_id.raw_id().to_string();
    let (page_id, [t, l, b, r]) = frame_box(session, &self_id, false)?;
    let mut plan = |options: paged_svg::SvgImportOptions| -> Result<paged_svg::SvgImportPlan> {
        match session.send(MainToWorkerKind::RequestSvgImport {
            page_id: page_id.clone(),
            bytes: bytes.clone().into(),
            options,
        })? {
            WorkerToMainKind::SvgImportPlanned(plan) => Ok(plan),
            other => Err(Error::engine(format!(
                "import the SVG: the engine answered {other:?}"
            ))),
        }
    };
    // First at its own size, to learn it; then at the scale that fits.
    let natural = plan(paged_svg::SvgImportOptions::default())?;
    if let Some(error) = natural.error {
        return Err(Error::engine(format!("import the SVG: {error}")));
    }
    if !(natural.width > 0.0 && natural.height > 0.0) {
        return Err(Error::engine("import the SVG: it draws nothing"));
    }
    let (bw, bh) = (r - l, b - t);
    let scale = (bw / natural.width).min(bh / natural.height);
    let (w, h) = (natural.width * scale, natural.height * scale);
    let fitted = plan(paged_svg::SvgImportOptions {
        origin: Some([l + (bw - w) / 2.0, t + (bh - h) / 2.0]),
        scale: Some(scale),
        group: Some(group),
        ..Default::default()
    })?;
    let mutation = fitted.mutation.ok_or_else(|| {
        Error::engine(format!(
            "import the SVG: {}",
            fitted.error.unwrap_or_else(|| "it draws nothing".into())
        ))
    })?;
    applied(
        session.send(MainToWorkerKind::Mutate(mutation))?,
        "import the SVG",
    )?;
    applied(
        session.send(MainToWorkerKind::Mutate(Mutation::DeleteFrame {
            frame_id: self_id,
            with_story: false,
        }))?,
        "remove the frame the SVG replaced",
    )?;
    Ok(PlacedItems {
        items: fitted.report.items,
        notes: fitted
            .report
            .losses
            .iter()
            .map(ToString::to_string)
            .collect(),
    })
}

/// Place the Word file `bytes` (or an RTF or OpenDocument text) as a text
/// frame with its text in the box of the frame `frame`, which it replaces
/// (doc ADR 631). One undo step.
pub fn place_word(
    session: &mut DocSession,
    frame: &str,
    file: &Path,
    bytes: &[u8],
) -> Result<PlacedItems> {
    let self_id = frame_address(frame)?.raw_id().to_string();
    let (page_id, area) = frame_box(session, &self_id, true)?;
    let name = file.file_name().unwrap_or_default().to_string_lossy();
    let word = doc_file::place(bytes, &name, Some(area)).map_err(Error::invalid)?;
    let ops = vec![
        Mutation::PasteElements {
            snippet: word.snippet,
            page_id,
            center: None,
        },
        Mutation::DeleteFrame {
            frame_id: self_id,
            with_story: false,
        },
    ];
    let reply = session.send(MainToWorkerKind::Mutate(Mutation::Batch {
        ops,
        label: None,
    }))?;
    applied(reply, "place the Word document")?;
    Ok(PlacedItems {
        items: word.items,
        notes: word.report.losses.iter().map(ToString::to_string).collect(),
    })
}

/// Place cells of the spreadsheet `bytes` as a table, or a chart of it, where
/// the frame `frame` stands, which it replaces (sheet ADR 538). One undo step.
fn place_workbook(
    session: &mut DocSession,
    frame: &str,
    file: &Path,
    bytes: &[u8],
    opts: &PlaceOptions,
) -> Result<PlacedItems> {
    let self_id = frame_address(frame)?.raw_id().to_string();
    let (page_id, area) = frame_box(session, &self_id, true)?;
    let choice = crate::workbook::Choice {
        sheet: opts.sheet.as_deref(),
        range: opts.range.as_deref(),
        chart: opts.chart.map(std::num::NonZeroU32::get),
        headings: opts.headings,
        gridlines: opts.gridlines,
    };
    let name = file.to_string_lossy();
    let done = crate::workbook::place(
        session,
        (bytes, &name, opts.csv_locale.as_deref()),
        choice,
        (&self_id, page_id, area),
    )?;
    Ok(PlacedItems {
        items: done.items,
        notes: done.notes,
    })
}

/// Engine ADR 1099 — place the PSD `bytes`' layers as frames, the
/// canvas's top-left at the frame `frame`'s, then remove that frame.
pub fn place_psd_layers(
    session: &mut DocSession,
    frame: &str,
    bytes: Vec<u8>,
) -> Result<PlacedItems> {
    let element_id = frame_address(frame)?;
    let self_id = element_id.raw_id().to_string();
    let (page_id, [t, l, _, _]) = frame_box(session, &self_id, false)?;
    let plan = match session.send(MainToWorkerKind::RequestPsdLayersPlace {
        page_id,
        bytes: bytes.into(),
        options: paged_canvas::psd_io::PsdPlaceOptions {
            origin: Some([l, t]),
            group: None,
        },
    })? {
        WorkerToMainKind::PsdLayersPlanned(plan) => plan,
        other => {
            return Err(Error::engine(format!(
                "place the PSD's layers: the engine answered {other:?}"
            )))
        }
    };
    let mutation = plan.mutation.ok_or_else(|| {
        Error::engine(format!(
            "place the PSD's layers: {}",
            plan.error.unwrap_or_else(|| "nothing to place".into())
        ))
    })?;
    applied(
        session.send(MainToWorkerKind::Mutate(mutation))?,
        "place the PSD's layers",
    )?;
    applied(
        session.send(MainToWorkerKind::Mutate(Mutation::DeleteFrame {
            frame_id: self_id,
            with_story: false,
        }))?,
        "remove the frame the layers replaced",
    )?;
    Ok(PlacedItems {
        items: plan.layers,
        notes: plan.losses.iter().map(ToString::to_string).collect(),
    })
}

/// What [`embed_links`] did: one report line per placed file, and one
/// per link still missing.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct EmbeddedLinks {
    pub placed: Vec<String>,
    pub unresolved: Vec<String>,
}

/// Embed every image link the document does not embed yet whose file the
/// disk has, looked up through `links`: what `paged script` does with the
/// links a run leaves, as its help says. The document draws a link from
/// disk without this (engine ADR 1330); embedding is this call, asked for.
pub fn embed_links(session: &mut DocSession, links: &LinkResolution) -> Result<EmbeddedLinks> {
    let missing: Vec<_> = session
        .model()?
        .links()
        .into_iter()
        .filter(|l| !l.embedded && !l.uri.starts_with("inline:"))
        .collect();
    let mut done = EmbeddedLinks::default();
    for link in missing {
        let frame = format!(
            "{}:{}",
            link.host_kind.to_ascii_lowercase(),
            link.host_self_id
        );
        let Some(path) = links.resolve(&link.uri) else {
            done.unresolved
                .push(format!("{frame} → {} (no such file)", link.uri));
            continue;
        };
        let bytes = std::fs::read(&path).io_context(|| format!("read {}", path.display()))?;
        let mut opts = PlaceOptions::default();
        let format = match content_of(&path, &bytes, &opts) {
            Ok(Content::Picture(format)) => format,
            Ok(Content::Word | Content::Workbook | Content::Html) => {
                done.unresolved.push(format!(
                    "{frame} → {} is a document, not a picture",
                    path.display()
                ));
                continue;
            }
            Err(e) => {
                done.unresolved.push(format!("{frame} → {e}"));
                continue;
            }
        };
        if !format.placed.is_drawing() {
            opts.fit = fitting_of(session, &frame);
            let n = bytes.len();
            place_picture(session, &frame, bytes, None, &opts)?;
            done.placed
                .push(format!("{frame} ← {} ({n} bytes)", path.display()));
        } else {
            let art = place_artwork(session, &frame, &path, format, bytes, None)?;
            done.placed.push(format!(
                "{frame} ← {} ({}, {} items)",
                path.display(),
                format.label,
                art.items
            ));
        }
    }
    Ok(done)
}

/// The fitting a frame asks for (`placeImage`'s `fit`), if any.
fn fitting_of(session: &mut DocSession, frame: &str) -> Option<String> {
    match session.send(MainToWorkerKind::RequestGet {
        address: frame.to_string(),
        path: "frameFittingType".to_string(),
    }) {
        Ok(WorkerToMainKind::PropertyValue { value: Some(v), .. }) => match v {
            Value::Text(s) if !s.is_empty() && s != "None" => Some(s),
            _ => None,
        },
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_is_checked_by_its_content() {
        const SVG: &[u8] = b"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"9\" height=\"9\"/>";
        const JP2: &[u8] = b"\0\0\0\x0cjP  \r\n\x87\n";
        const EPS: &[u8] = b"%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 9 9\n";
        let plain = PlaceOptions::default();
        let artwork = PlaceOptions {
            artwork: true,
            ..Default::default()
        };
        let layers = PlaceOptions {
            layers: true,
            ..Default::default()
        };
        let second = PlaceOptions {
            page: std::num::NonZeroU32::new(2),
            ..Default::default()
        };
        let says = |name: &str, bytes: &[u8], opts: &PlaceOptions| {
            let checked = check_placeable(Path::new(name), bytes, opts);
            checked.err().map(|e| e.to_string()).unwrap_or_default()
        };
        // The name says nothing.
        assert_eq!(says("photo.jpg", SVG, &plain), "");
        assert_eq!(says("logo.svg", SVG, &artwork), "");
        assert_eq!(says("logo.eps", EPS, &artwork), "");
        assert_eq!(says("drawing.dxf", b"0\nSECTION\n", &plain), "");
        assert!(says("photo.jpg", JP2, &plain).contains("no picture Paged reads (JPEG, PNG"));
        assert!(says("logo.svg", SVG, &layers).contains("no layers"));
        assert!(says("logo.eps", EPS, &second).contains("no pages"));
        assert!(says("logo.svg", b"<svg", &plain).contains("cannot be read as SVG"));
    }

    #[test]
    fn a_transform_is_six_numbers() {
        assert_eq!(
            parse_transform("0.48, 0, 0, 0.48, -1.01, 91.13").expect("parses"),
            [0.48, 0.0, 0.0, 0.48, -1.01, 91.13]
        );
        assert!(parse_transform("1,0,0,1,0").is_err());
        let err = parse_transform("1,0,0,1,0,x").unwrap_err();
        assert_eq!(err.kind(), ErrorKind::Invalid);
        assert_eq!(err.to_string(), "--transform component \"x\"");
    }

    #[test]
    fn a_link_spells_a_path() {
        assert_eq!(
            link_path("file:/Users/me/Links/a%20b.jpg"),
            Some(PathBuf::from("/Users/me/Links/a b.jpg"))
        );
        assert_eq!(
            link_path("file:///Users/me/c.tif"),
            Some(PathBuf::from("/Users/me/c.tif"))
        );
        assert_eq!(
            link_path("assets/CODE%201.jpg"),
            Some(PathBuf::from("assets/CODE 1.jpg"))
        );
        assert_eq!(link_path("https://example.com/x.png"), None);
        assert_eq!(link_path(""), None);
        // A `%` before a multi-byte character is not an escape, and
        // reading it as one must not split the character.
        assert_eq!(link_path("%aé.png"), Some(PathBuf::from("%aé.png")));
    }

    /// Engine ADR 1366: a confined resolution (a server's) reads no file
    /// outside its roots, however the link spells the way out: an absolute
    /// path, `..`, a map, a symbolic link inside the roots.
    #[test]
    fn a_confined_link_is_found_inside_its_roots_only() {
        let parent = tempfile::tempdir().unwrap();
        let root = parent.path().join("root");
        let outside = parent.path().join("outside");
        std::fs::create_dir_all(root.join("docs")).unwrap();
        std::fs::create_dir_all(root.join("Links")).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(root.join("Links/in.png"), b"x").unwrap();
        let secret = outside.join("secret.png");
        std::fs::write(&secret, b"s").unwrap();
        let open = LinkResolution {
            bases: vec![root.join("docs"), root.clone()],
            map: vec![("/mnt/share".into(), outside.clone())],
            roots: None,
        };
        let confined = open.clone().confined_to(std::slice::from_ref(&root));
        let ways_out = [
            secret.to_string_lossy().into_owned(),
            format!("file://{}", secret.display()),
            "../../outside/secret.png".to_string(),
            "/mnt/share/secret.png".to_string(),
        ];
        for uri in &ways_out {
            assert!(open.resolve(uri).is_some(), "{uri} is found when open");
            assert_eq!(confined.resolve(uri), None, "{uri} stays outside");
        }
        assert_eq!(
            confined.resolve("Links/in.png"),
            Some(root.join("Links/in.png"))
        );
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&secret, root.join("Links/out.png")).unwrap();
            assert!(open.resolve("Links/out.png").is_some());
            assert_eq!(confined.resolve("Links/out.png"), None);
            assert_eq!(confined.resolve("file:Links/out.png"), None);
        }
    }

    #[test]
    fn a_link_resolves_absolute_file_uri_and_relative() {
        let dir = std::env::temp_dir().join(format!("paged-host-link-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("my photo.png");
        std::fs::write(&file, b"x").unwrap();
        let abs = file.to_string_lossy().to_string();
        let none = LinkResolution::default();
        assert_eq!(none.resolve(&abs), Some(file.clone()));
        assert_eq!(none.resolve(&format!("file://{abs}")), Some(file.clone()));
        let bases = LinkResolution::new(vec![PathBuf::from("/nowhere"), dir.clone()]);
        assert_eq!(bases.resolve("my%20photo.png"), Some(file.clone()));
        assert_eq!(bases.resolve("absent.png"), None);
        assert_eq!(
            none.resolve(&dir.join("absent.png").to_string_lossy()),
            None
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn beside_puts_the_folders_first_and_the_working_directory_last() {
        let links =
            LinkResolution::beside(&[Path::new("a/script.js"), Path::new("doc.idml")]).unwrap();
        assert_eq!(links.bases[0], PathBuf::from("a"));
        assert_eq!(links.bases[1], PathBuf::from("."));
        assert_eq!(links.bases[2], std::env::current_dir().unwrap());
    }
}
