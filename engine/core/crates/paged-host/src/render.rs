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

//! Pages, spreads and items to image files, the way the editor draws them
//! (engine ADRs 1356, 1534): the CPU rasteriser draws each page
//! (`RequestSnapshot` as raw pixels), the pages of a spread are laid side
//! by side, and `paged_raster` writes the file; an SVG is the engine's own
//! (`ExportSvg`).

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::thread::ScopedJoinHandle;

use paged_canvas::channel::{MainToWorkerKind, WorkerToMainKind};
use paged_canvas::snapshot::{SnapshotBackground, SnapshotClip, SnapshotFormat, SnapshotPng};
use paged_canvas::{DocumentHandle, ElementId, PageId, MAX_SNAPSHOT_SIDE_PX};
pub use paged_host_api::options::{RenderOptions, DEFAULT_DPI, DEFAULT_PAGE};
pub use paged_host_api::ImageFormat;
use paged_svg::{SvgExportOptions, SvgTextMode};

use crate::error::{Error, Result};
use crate::expect_reply;
use crate::output;
use crate::session::{DocSession, Notice};
use crate::whole::write_whole;

/// A page named as a 1-based number or a literal page id, resolved
/// against `ids`.
pub fn resolve_page(ids: &[PageId], spec: &str) -> Result<PageId> {
    if let Ok(n) = spec.parse::<usize>() {
        let index = n
            .checked_sub(1)
            .ok_or_else(|| Error::invalid("--page is 1-based"))?;
        return ids
            .get(index)
            .cloned()
            .ok_or_else(|| Error::invalid(format!("page {n} of {}", ids.len())));
    }
    ids.iter()
        .find(|id| id.0 == spec)
        .cloned()
        .ok_or_else(|| Error::invalid(format!("no page with id {spec:?}")))
}

/// Pages by number, `1-3,5` or `all` (1-based, inclusive), as 0-based
/// indices in the order given, each once: the one spelling of a page list on
/// every surface.
pub fn parse_page_list(spec: &str, count: usize) -> Result<Vec<usize>> {
    if spec.trim().eq_ignore_ascii_case("all") {
        return Ok((0..count).collect());
    }
    let mut out: Vec<usize> = Vec::new();
    for part in spec.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        let (from, to) = page_span(part)?;
        if to > count {
            return Err(Error::invalid(format!("pages: page {to} of {count}")));
        }
        for i in from - 1..to {
            if !out.contains(&i) {
                out.push(i);
            }
        }
    }
    if out.is_empty() {
        return Err(Error::invalid("pages: no page named"));
    }
    Ok(out)
}

/// One part of a page list, `3` or `1-3`, as the numbers it says: 1-based,
/// inclusive, forwards.
pub(crate) fn page_span(part: &str) -> Result<(usize, usize)> {
    let number = |s: &str| -> Result<usize> {
        match s.trim().parse() {
            Ok(0) => Err(Error::invalid(format!(
                "pages: {part:?}: pages count from 1"
            ))),
            Ok(n) => Ok(n),
            Err(_) => Err(Error::invalid(format!(
                "pages: {part:?} is not a page number"
            ))),
        }
    };
    let (from, to) = match part.split_once('-') {
        Some((a, b)) => (number(a)?, number(b)?),
        None => {
            let n = number(part)?;
            (n, n)
        }
    };
    if from > to {
        return Err(Error::invalid(format!("pages: {part:?} runs backwards")));
    }
    Ok((from, to))
}

/// Rasterise the page `page_id`, `width_pt` wide, at `dpi`, sized the
/// way `pdftoppm -r DPI` sizes it — which is what every reference
/// rasterisation in this workspace is produced with. `what` names the
/// page in an error.
pub fn snapshot(
    session: &mut DocSession,
    page_id: &PageId,
    width_pt: f32,
    dpi: f32,
    what: &str,
) -> Result<SnapshotPng> {
    let target_width_px = (width_pt * dpi / 72.0).round().max(1.0) as u32;
    let reply = session.send(MainToWorkerKind::RequestSnapshot {
        page_id: page_id.clone(),
        target_width_px,
        dpi: Some(dpi),
        hide_items: Vec::new(),
        // ADR 205 — a file the user keeps: drawn as the exports draw it.
        markers: false,
        only: Vec::new(),
        clip: None,
        format: Default::default(),
        background: Default::default(),
        trim: false,
        quality: None,
        story: None,
        plates: None,
    })?;
    expect_reply!(reply, WorkerToMainKind::SnapshotReady(p) => p, what)
}

/// One image [`render_pages`] wrote.
pub struct RenderedPage {
    pub path: PathBuf,
    /// 0-based: the image's (first) page.
    pub index: usize,
    /// An SVG's size in points: at 72 dpi one pixel is one point.
    pub width_px: u32,
    pub height_px: u32,
}

/// The format an image is written in: the options' `format`, else the one the
/// extension of the file `out` names, else PNG for a name without one. A name
/// another format's files have is refused (engine ADR 1526).
pub fn image_format(options: &RenderOptions, out: &Path) -> Result<ImageFormat> {
    let asked = match options.format.as_deref() {
        Some(name) => ImageFormat::parse(name)
            .ok_or_else(|| output::unknown_format(name, &ImageFormat::names()))?,
        // A folder takes a file per image, named by the format.
        None if out.is_dir() || out.extension().is_none() => ImageFormat::Png,
        None => ImageFormat::parse(&crate::link::extension(out))
            .ok_or_else(|| output::not_written(out, &ImageFormat::file_names()))?,
    };
    if !out.is_dir() {
        output::check_file(out, asked.name(), asked.extensions())?;
    }
    Ok(asked)
}

/// What one image shows: pages side by side (one, or a spread's), or an
/// item alone.
enum Subject {
    Pages(Vec<usize>),
    Item(ElementId, usize),
}

impl Subject {
    fn first_page(&self) -> usize {
        match self {
            Subject::Pages(p) => p[0],
            Subject::Item(_, p) => *p,
        }
    }
}

/// Rasterise from an already-open session, so a script's run can render
/// what it just authored without reloading (and without the reload
/// silently discarding the script's work): one image to the file `out`,
/// or with `all` (or a folder `out` for several `pages`) one file per
/// image into the folder `out` as `page-NNN.png` (`spread-NNN.png`).
/// `written` hears of each image as its file is written.
pub fn render_pages(
    session: &mut DocSession,
    handle: &DocumentHandle,
    opts: &RenderOptions,
    out: &Path,
    mut written: impl FnMut(&RenderedPage),
) -> Result<()> {
    let format = image_format(opts, out)?;
    let dpi = opts.dpi;
    if !(dpi.is_finite() && dpi > 0.0) {
        return Err(Error::invalid("the resolution is a positive number"));
    }
    check_options(opts, format)?;
    session.show_web_frames()?;
    let count = handle.page_ids.len();
    let subjects = subjects(session, handle, opts, count)?;
    // CLI-1: `all` always writes `<dir>/page-NNN.png`, however many
    // pages the document has.
    let into_folder = opts.all || (subjects.len() > 1 && out.is_dir());
    if opts.all && !out.is_dir() {
        return Err(Error::invalid(format!(
            "--all writes one file per page, so -o must be a directory ({} is not)",
            out.display()
        )));
    }
    let bleed = if opts.bleed {
        let pref = session.model()?.document_preference();
        Some(Bleed {
            top: pref.bleed_top,
            bottom: pref.bleed_bottom,
            inside: pref.bleed_inside_or_left,
            outside: pref.bleed_outside_or_right,
            facing: pref.facing_pages.unwrap_or(false),
        })
    } else {
        None
    };

    let label = if opts.spreads { "spread" } else { "page" };
    let path_of = |n: usize, index: usize| -> PathBuf {
        if into_folder {
            let number = if opts.spreads { n + 1 } else { index + 1 };
            return out.join(format!("{label}-{number:03}.{}", format.extension()));
        }
        if n == 0 {
            return out.to_path_buf();
        }
        let stem = out.file_stem().and_then(|s| s.to_str()).unwrap_or(label);
        let ext = out
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or(format.extension());
        out.with_file_name(format!("{stem}-{}.{ext}", index + 1))
    };
    let finish = |image: Drawn, path: PathBuf, index: usize| -> Result<RenderedPage> {
        let file = match image {
            Drawn::Pixels(image) => encode(image, format, opts)?,
            Drawn::File(file) => file,
        };
        write_whole(&path, &file.data)?;
        Ok(RenderedPage {
            path,
            index,
            width_px: file.width,
            height_px: file.height,
        })
    };
    let mut draw = |subject: &Subject| match subject {
        _ if format.is_vector() => draw_svg(session, handle, subject, opts, bleed).map(Drawn::File),
        Subject::Pages(pages) => {
            draw_pages(session, handle, pages, dpi, opts, bleed).map(Drawn::Pixels)
        }
        Subject::Item(id, page) => draw_item(session, handle, id, *page, dpi).map(Drawn::Pixels),
    };
    if let [subject] = &subjects[..] {
        let index = subject.first_page();
        written(&finish(draw(subject)?, path_of(0, index), index)?);
        return Ok(());
    }
    // The session draws one image at a time; the ones drawn are encoded and
    // written beside it, a bounded number of them, and told in page order.
    let beside = std::thread::available_parallelism().map_or(1, |n| n.get().min(MAX_BESIDE));
    std::thread::scope(|scope| {
        let mut open = VecDeque::new();
        let mut failed = None;
        for (n, subject) in subjects.iter().enumerate() {
            if open.len() == beside {
                if let Err(e) = joined(open.pop_front()).map(|p| p.iter().for_each(&mut written)) {
                    failed = Some(e);
                    break;
                }
            }
            let index = subject.first_page();
            match draw(subject) {
                Ok(image) => {
                    let (path, finish) = (path_of(n, index), &finish);
                    open.push_back(scope.spawn(move || finish(image, path, index)));
                }
                Err(e) => {
                    failed = Some(e);
                    break;
                }
            }
        }
        while !open.is_empty() {
            match joined(open.pop_front()) {
                Ok(page) => page.iter().for_each(&mut written),
                // The first failure is the one told.
                Err(e) => failed = failed.or(Some(e)),
            }
        }
        failed.map_or(Ok(()), Err)
    })
}

/// The most images encoded and written beside the one being drawn.
const MAX_BESIDE: usize = 4;

/// What an image's thread did; its panic is this thread's.
fn joined(
    thread: Option<ScopedJoinHandle<'_, Result<RenderedPage>>>,
) -> Result<Option<RenderedPage>> {
    thread
        .map(|t| {
            t.join()
                .unwrap_or_else(|panic| std::panic::resume_unwind(panic))
        })
        .transpose()
}

/// Options that cannot be met, refused before anything is drawn.
fn check_options(opts: &RenderOptions, format: ImageFormat) -> Result<()> {
    if opts.anti_alias == Some(false) {
        return Err(Error::invalid(
            "antiAlias false is not offered: the rasteriser always smooths edges",
        ));
    }
    if opts.transparent && !format.keeps_alpha() {
        return Err(Error::invalid(format!(
            "a {} has no transparency: name a PNG",
            format.label()
        )));
    }
    check_svg_options(opts, format)?;
    match opts.color_space.as_deref() {
        None | Some("rgb" | "gray") => {}
        Some("cmyk") => {
            return Err(Error::invalid(
                "a CMYK image is not offered: rgb or gray (export a PDF for CMYK)",
            ))
        }
        Some(other) => return Err(Error::invalid(format!("colorSpace {other:?}: rgb or gray"))),
    }
    if opts.quality.is_some_and(|q| !(1..=100).contains(&q)) {
        return Err(Error::invalid("quality is 1 to 100"));
    }
    let chosen = [opts.page.is_some(), opts.pages.is_some(), opts.all]
        .iter()
        .filter(|b| **b)
        .count();
    if chosen > 1 {
        return Err(Error::invalid("name the pages once: page, pages or all"));
    }
    if opts.item.is_some() && (chosen > 0 || opts.spreads || opts.bleed) {
        return Err(Error::invalid(
            "an item's image is the item alone: no page, pages, all, spreads or bleed",
        ));
    }
    // Engine ADR 1391 — a plate is printed on paper, page by page.
    if opts.plates.is_some() || opts.plate_mode.is_some() {
        if opts.item.is_some() || opts.transparent {
            return Err(Error::invalid(
                "plates are drawn on the paper of a page: no item, no transparency",
            ));
        }
        plate_settings(opts)?;
    }
    Ok(())
}

/// What only an SVG takes, and what an SVG has not (engine ADR 1534).
fn check_svg_options(opts: &RenderOptions, format: ImageFormat) -> Result<()> {
    let wrong = |what: &str| Err(Error::invalid(what.to_string()));
    if !format.is_vector() {
        return match (&opts.svg_text, opts.minify, opts.precision) {
            (None, false, None) => Ok(()),
            _ => wrong("svgText, minify and precision are an SVG's"),
        };
    }
    svg_text(opts)?;
    if opts.precision.is_some_and(|p| p > 6) {
        return wrong("precision is 0 to 6");
    }
    if opts.color_space.as_deref() == Some("gray") {
        return wrong("an SVG is written in colour: gray is a pixel format's");
    }
    if opts.quality.is_some() {
        return wrong("an SVG has no quality: it is not compressed");
    }
    if opts.spreads {
        return wrong("an SVG is one page: no spreads");
    }
    if opts.plates.is_some() || opts.plate_mode.is_some() {
        return wrong("plates are drawn as pixels: name a PNG");
    }
    Ok(())
}

/// The options' `svgText`.
fn svg_text(opts: &RenderOptions) -> Result<Option<SvgTextMode>> {
    match opts.svg_text.as_deref() {
        None => Ok(None),
        Some("outlines") => Ok(Some(SvgTextMode::Outlines)),
        Some("text") => Ok(Some(SvgTextMode::Text)),
        Some(other) => Err(Error::invalid(format!(
            "svgText {other:?}: outlines or text"
        ))),
    }
}

/// Engine ADR 1391 — the plate view `plates` and `plateMode` ask for.
fn plate_settings(opts: &RenderOptions) -> Result<Option<paged_canvas::view::PlateViewSettings>> {
    use paged_canvas::view::{PlateViewMode, PlateViewSettings};
    let mode = match opts.plate_mode.as_deref() {
        None | Some("color") => PlateViewMode::Color,
        Some("gray") => PlateViewMode::Gray,
        Some(other) => {
            return Err(Error::invalid(format!(
                "plateMode {other:?}: color or gray"
            )))
        }
    };
    Ok(match &opts.plates {
        Some(plates) => Some(PlateViewSettings {
            plates: plates.clone(),
            mode,
        }),
        None if opts.plate_mode.is_some() => {
            return Err(Error::invalid("plateMode needs plates"));
        }
        None => None,
    })
}

/// The images the options ask for, in order.
fn subjects(
    session: &mut DocSession,
    handle: &DocumentHandle,
    opts: &RenderOptions,
    count: usize,
) -> Result<Vec<Subject>> {
    if let Some(item) = &opts.item {
        let (id, page) = item_on_page(session, handle, item)?;
        return Ok(vec![Subject::Item(id, page)]);
    }
    let pages: Vec<usize> = if opts.all {
        (0..count).collect()
    } else if let Some(spec) = &opts.pages {
        parse_page_list(spec, count)?
    } else {
        let spec = opts.page.as_deref().unwrap_or(DEFAULT_PAGE);
        let id = resolve_page(&handle.page_ids, spec)?;
        vec![handle
            .page_ids
            .iter()
            .position(|p| *p == id)
            .unwrap_or_default()]
    };
    if !opts.spreads {
        return Ok(pages.into_iter().map(|p| Subject::Pages(vec![p])).collect());
    }
    let spreads: Vec<Vec<usize>> = session
        .model()?
        .spreads()
        .into_iter()
        .map(|s| {
            s.page_ids
                .iter()
                .filter_map(|id| handle.page_ids.iter().position(|p| p.0 == *id))
                .collect()
        })
        .collect();
    let mut out: Vec<Vec<usize>> = Vec::new();
    for page in pages {
        let spread = spreads
            .iter()
            .find(|s| s.contains(&page))
            .cloned()
            .unwrap_or_else(|| vec![page]);
        if !out.contains(&spread) {
            out.push(spread);
        }
    }
    Ok(out.into_iter().map(Subject::Pages).collect())
}

/// The item with the id `item`, and the index of the page it is on.
fn item_on_page(
    session: &DocSession,
    handle: &DocumentHandle,
    item: &str,
) -> Result<(ElementId, usize)> {
    let model = session.model()?;
    let id = find_item(&model.scene_tree(), item)
        .ok_or_else(|| Error::invalid(format!("no item with id {item:?}")))?;
    let geometry = model.element_geometry(std::slice::from_ref(&id));
    let page = geometry
        .first()
        .and_then(|g| g.page_id.as_ref())
        .and_then(|p| handle.page_ids.iter().position(|q| q == p))
        .ok_or_else(|| Error::invalid(format!("item {item:?} is on no page")))?;
    Ok((id, page))
}

/// The item `item` alone, on nothing, as a PNG of exactly its frame's box: a
/// picture for a file that cannot hold the item as it is and stretches this
/// one over the frame. `None` for one that is on no page.
pub(crate) fn item_png(session: &mut DocSession, item: &str, dpi: f32) -> Result<Option<Vec<u8>>> {
    session.show_web_frames()?;
    let handle = session.model()?.handle();
    let Ok((id, page)) = item_on_page(session, &handle, item) else {
        return Ok(None);
    };
    let geometry = session.model()?.element_geometry(std::slice::from_ref(&id));
    let Some(clip) = geometry.first().and_then(box_on_page) else {
        return Ok(None);
    };
    let shot = request(
        session,
        &handle.page_ids[page],
        dpi,
        Some(clip),
        vec![id.clone()],
        SnapshotFormat::Png,
        true,
        false,
        None,
        &format!("render item {}", id.raw_id()),
    )?;
    Ok(Some(shot.png_bytes))
}

/// The box around an item on its page, as the editor asks for it
/// (`regionAround`): in the same arithmetic, so both draw the same pixels.
fn box_on_page(g: &paged_canvas::channel::ElementGeometryItem) -> Option<SnapshotClip> {
    let [top, left, bottom, right] = g.bounds.map(f64::from);
    let m = g.item_transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    let [a, b, c, d, tx, ty] = m.map(f64::from);
    let corners = [(left, top), (right, top), (right, bottom), (left, bottom)]
        .map(|(x, y)| (a * x + c * y + tx, b * x + d * y + ty));
    let (x, y) = corners.iter().fold((f64::INFINITY, f64::INFINITY), |m, p| {
        (m.0.min(p.0), m.1.min(p.1))
    });
    let (x1, y1) = corners
        .iter()
        .fold((f64::NEG_INFINITY, f64::NEG_INFINITY), |m, p| {
            (m.0.max(p.0), m.1.max(p.1))
        });
    let clip = SnapshotClip {
        x: x as f32,
        y: y as f32,
        width: (x1 - x) as f32,
        height: (y1 - y) as f32,
    };
    clip.is_valid().then_some(clip)
}

/// A page's pixels at `dpi` as a finished document shows them: width, height
/// and straight-alpha RGBA.
pub(crate) fn page_pixels(
    session: &mut DocSession,
    page: &PageId,
    dpi: f32,
) -> Result<(u32, u32, Vec<u8>)> {
    let handle = session.model()?.handle();
    let at = handle.page_ids.iter().position(|id| id == page);
    let at = at.ok_or_else(|| Error::invalid(format!("no page {}", page.0)))?;
    let opts = RenderOptions {
        dpi,
        ..RenderOptions::default()
    };
    let drawn = draw_pages(session, &handle, &[at], dpi, &opts, None)?;
    Ok((drawn.width, drawn.height, drawn.rgba))
}

/// The scene-tree item whose id is `self_id`.
fn find_item(nodes: &[paged_canvas::channel::SceneTreeNode], self_id: &str) -> Option<ElementId> {
    for node in nodes {
        if let Some(id) = &node.id {
            if id.raw_id() == self_id {
                return Some(id.clone());
            }
        }
        if let Some(found) = find_item(&node.children, self_id) {
            return Some(found);
        }
    }
    None
}

/// The document's bleed, in points.
#[derive(Debug, Clone, Copy)]
struct Bleed {
    top: f32,
    bottom: f32,
    inside: f32,
    outside: f32,
    facing: bool,
}

impl Bleed {
    /// The left, right, top and bottom bleed of an image: around the outer
    /// edges of a spread's pages, or around a page alone.
    fn around(this: Option<Self>, spread: bool) -> (f32, f32, f32, f32) {
        match this {
            None => (0.0, 0.0, 0.0, 0.0),
            // In a spread of facing pages the first page's left edge and the
            // last page's right edge are the outside ones.
            Some(b) if b.facing && spread => (b.outside, b.outside, b.top, b.bottom),
            Some(b) => (b.inside, b.outside, b.top, b.bottom),
        }
    }
}

/// An image before it is a file, or, for an SVG, the file.
enum Drawn {
    Pixels(Pixels),
    File(Encoded),
}

/// Straight-alpha RGBA8 pixels.
struct Pixels {
    width: u32,
    height: u32,
    rgba: Vec<u8>,
}

/// The page or the item `subject` as an SVG: the engine's own export, the one
/// the editor writes. What it approximated or left out is said as notices.
fn draw_svg(
    session: &mut DocSession,
    handle: &DocumentHandle,
    subject: &Subject,
    opts: &RenderOptions,
    bleed: Option<Bleed>,
) -> Result<Encoded> {
    let page = subject.first_page();
    let (element_ids, region) = match subject {
        Subject::Item(id, _) => (vec![id.clone()], None),
        Subject::Pages(_) => {
            let (w, h) = page_size(handle, page)?;
            let (left, right, top, bottom) = Bleed::around(bleed, false);
            let region = [-left, -top, w + left + right, h + top + bottom];
            (Vec::new(), bleed.is_some().then_some(region))
        }
    };
    let reply = session.send(MainToWorkerKind::ExportSvg {
        page_id: handle.page_ids[page].clone(),
        element_ids,
        options: SvgExportOptions {
            text: svg_text(opts)?,
            minify: opts.minify.then_some(true),
            precision: opts.precision,
            region,
        },
    })?;
    let (svg, report) = expect_reply!(reply,
        WorkerToMainKind::SvgExported { svg, report } => (svg, report),
        &format!("export page {} as svg", page + 1))?;
    for loss in report.losses {
        session.notice(Notice::SvgLoss {
            message: loss.message,
        });
    }
    let (width, height) = paged_svg::root_size(&svg).unwrap_or_default();
    let px = |pt: f32| pt.round().max(1.0) as u32;
    Ok(Encoded {
        data: svg.into_bytes(),
        width: px(width),
        height: px(height),
    })
}

/// The size of the page `index`, in points.
fn page_size(handle: &DocumentHandle, index: usize) -> Result<(f32, f32)> {
    let size = handle.page_sizes_pt.get(index).copied();
    size.ok_or_else(|| Error::invalid("page size"))
}

/// The pages `pages`, side by side (a spread's, left to right) with the
/// bleed around the outer edges.
fn draw_pages(
    session: &mut DocSession,
    handle: &DocumentHandle,
    pages: &[usize],
    dpi: f32,
    opts: &RenderOptions,
    bleed: Option<Bleed>,
) -> Result<Pixels> {
    let size = |i: usize| page_size(handle, i);
    let scale = dpi / 72.0;
    let last = pages.len() - 1;
    let (left, right, top, bottom) = Bleed::around(bleed, pages.len() > 1);
    let mut widths = Vec::with_capacity(pages.len());
    let mut height_pt: f32 = 0.0;
    for &p in pages {
        let (w, h) = size(p)?;
        widths.push(w);
        height_pt = height_pt.max(h);
    }
    let total_w: f32 = widths.iter().sum::<f32>() + left + right;
    let total_h = height_pt + top + bottom;
    // The nearest whole pixel, as InDesign sizes its image exports (an A4
    // page at 72 ppi is 595 × 842 px; 400 pt at 150 ppi is 833 px).
    let px = |pt: f32| (pt * scale).round().max(1.0) as u32;
    let (width, height) = (px(total_w), px(total_h));
    for (&p, &w) in pages.iter().zip(&widths) {
        drawable(w, size(p)?.1, dpi, &format!("page {}", p + 1))?;
    }
    let background = if opts.transparent { 0u8 } else { 255u8 };
    let mut canvas = Pixels {
        width,
        height,
        rgba: filled(width, height, background)?,
    };
    let mut x_pt = left;
    for (n, &p) in pages.iter().enumerate() {
        let (w, h) = size(p)?;
        let clip = (bleed.is_some() || pages.len() > 1).then(|| {
            let x0 = if n == 0 { -left } else { 0.0 };
            let x1 = w + if n == last { right } else { 0.0 };
            SnapshotClip {
                x: x0,
                y: -top,
                width: x1 - x0,
                height: h + top + bottom,
            }
        });
        let shot = request(
            session,
            &handle.page_ids[p],
            dpi,
            clip,
            Vec::new(),
            SnapshotFormat::Rgba,
            opts.transparent,
            false,
            plate_settings(opts)?,
            &format!("render page {}", p + 1),
        )?;
        // Where the drawn region lands: the page's place in the image,
        // plus the region's own offset from the page's corner.
        let (rx, ry) = shot.region.map_or((0.0, 0.0), |r| (r.x, r.y));
        let dx = ((x_pt + rx) * scale).round() as i64;
        let dy = ((top + ry) * scale).round() as i64;
        blit(
            &mut canvas,
            &shot.rgba,
            shot.width_px,
            shot.height_px,
            dx,
            dy,
        );
        x_pt += w;
    }
    Ok(canvas)
}

/// Refuse a page past the largest picture the engine draws
/// ([`MAX_SNAPSHOT_SIDE_PX`]) before anything of its size is made.
fn drawable(width_pt: f32, height_pt: f32, dpi: f32, what: &str) -> Result<()> {
    let px = |pt: f32| f64::from(pt) * f64::from(dpi) / 72.0;
    let (w, h) = (px(width_pt).ceil(), px(height_pt).ceil());
    let most = f64::from(MAX_SNAPSHOT_SIDE_PX);
    if w <= most && h <= most {
        return Ok(());
    }
    Err(Error::invalid(format!(
        "{what} at {dpi} dpi is {w} × {h} px, past the {MAX_SNAPSHOT_SIDE_PX} px a side the engine \
         draws: at most {} dpi",
        (most * 72.0 / f64::from(width_pt.max(height_pt))).floor()
    )))
}

/// `width` × `height` RGBA8 pixels of `value`, or an error when there is no
/// memory for them.
fn filled(width: u32, height: u32, value: u8) -> Result<Vec<u8>> {
    let too_large = || {
        Error::invalid(format!(
            "an image of {width} × {height} px does not fit in memory: lower the resolution"
        ))
    };
    let bytes = (width as usize)
        .checked_mul(height as usize)
        .and_then(|n| n.checked_mul(4))
        .ok_or_else(too_large)?;
    let mut out = Vec::new();
    out.try_reserve_exact(bytes).map_err(|_| too_large())?;
    out.resize(bytes, value);
    Ok(out)
}

/// The item `id` alone on its page, cropped to the pixels it draws.
fn draw_item(
    session: &mut DocSession,
    handle: &DocumentHandle,
    id: &ElementId,
    page: usize,
    dpi: f32,
) -> Result<Pixels> {
    let shot = request(
        session,
        &handle.page_ids[page],
        dpi,
        None,
        vec![id.clone()],
        SnapshotFormat::Rgba,
        true,
        true,
        None,
        &format!("render item {}", id.raw_id()),
    )?;
    Ok(Pixels {
        width: shot.width_px,
        height: shot.height_px,
        rgba: shot.rgba,
    })
}

/// One snapshot as raw pixels.
#[allow(clippy::too_many_arguments)]
fn request(
    session: &mut DocSession,
    page_id: &PageId,
    dpi: f32,
    clip: Option<SnapshotClip>,
    only: Vec<ElementId>,
    format: SnapshotFormat,
    transparent: bool,
    trim: bool,
    plates: Option<paged_canvas::view::PlateViewSettings>,
    what: &str,
) -> Result<SnapshotPng> {
    let reply = session.send(MainToWorkerKind::RequestSnapshot {
        page_id: page_id.clone(),
        target_width_px: 1,
        dpi: Some(dpi),
        hide_items: Vec::new(),
        // ADR 205 — a file the user keeps: drawn as the exports draw it.
        markers: false,
        only,
        clip,
        format,
        background: if transparent {
            SnapshotBackground::Transparent
        } else {
            SnapshotBackground::Paper
        },
        trim,
        quality: None,
        story: None,
        plates,
    })?;
    expect_reply!(reply, WorkerToMainKind::SnapshotReady(p) => p, what)
}

/// Copy `rgba` (`w` × `h`) into `canvas` at `(dx, dy)`, cut to its edges.
fn blit(canvas: &mut Pixels, rgba: &[u8], w: u32, h: u32, dx: i64, dy: i64) {
    let (cw, ch) = (i64::from(canvas.width), i64::from(canvas.height));
    for y in 0..i64::from(h) {
        let ty = y + dy;
        if !(0..ch).contains(&ty) {
            continue;
        }
        let x0 = dx.max(0);
        let x1 = (dx + i64::from(w)).min(cw);
        if x0 >= x1 {
            continue;
        }
        let src = ((y * i64::from(w) + (x0 - dx)) * 4) as usize;
        let dst = ((ty * cw + x0) * 4) as usize;
        let len = ((x1 - x0) * 4) as usize;
        canvas.rgba[dst..dst + len].copy_from_slice(&rgba[src..src + len]);
    }
}

/// An encoded image.
struct Encoded {
    data: Vec<u8>,
    width: u32,
    height: u32,
}

/// `image` as the file `format` names (`paged_raster::encode_picture`): on
/// paper unless `transparent` keeps what nothing covers.
fn encode(image: Pixels, format: ImageFormat, opts: &RenderOptions) -> Result<Encoded> {
    let Pixels {
        width,
        height,
        rgba,
    } = image;
    let encoder = paged_raster::EncodeFormat::from_name(format.name())
        .ok_or_else(|| Error::engine(format!("no encoder writes {format}")))?;
    let options = paged_raster::PictureOptions {
        quality: opts.quality.unwrap_or(90),
        ppi: Some(f64::from(opts.dpi)),
        gray: opts.color_space.as_deref() == Some("gray"),
        alpha: opts.transparent,
    };
    let data = paged_raster::encode_picture(rgba, width, height, encoder, &options)
        .map_err(|e| Error::engine(format!("encode the image: {e}")))?;
    Ok(Encoded {
        data,
        width,
        height,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::ErrorKind;

    #[test]
    fn a_page_is_a_number_from_one_or_an_id() {
        let ids = vec![PageId("ua".into()), PageId("ub".into())];
        assert_eq!(resolve_page(&ids, "2").unwrap(), PageId("ub".into()));
        assert_eq!(resolve_page(&ids, "ua").unwrap(), PageId("ua".into()));
        assert!(resolve_page(&ids, "0").is_err());
        assert!(resolve_page(&ids, "3").is_err());
        assert!(resolve_page(&ids, "uc").is_err());
    }

    #[test]
    fn a_page_list_names_pages_once_in_order() {
        // The editor's fields read the same cases (platform/shared/helpers
        // `parsePageList`).
        let cases = include_str!("../../../../../platform/shared/helpers/test/page-lists.json");
        let cases: Vec<(&str, usize, Option<Vec<usize>>)> = serde_json::from_str(cases).unwrap();
        for (spec, count, pages) in cases {
            assert_eq!(
                parse_page_list(spec, count).ok(),
                pages,
                "{spec} of {count}"
            );
        }
    }

    #[test]
    fn the_format_follows_the_options_then_the_path() {
        let opts = RenderOptions::default();
        assert_eq!(
            image_format(&opts, Path::new("a.JPG")).unwrap(),
            ImageFormat::Jpeg
        );
        assert_eq!(
            image_format(&opts, Path::new("a.png")).unwrap(),
            ImageFormat::Png
        );
        let jpeg = RenderOptions {
            format: Some("jpeg".into()),
            ..RenderOptions::default()
        };
        assert_eq!(
            image_format(&jpeg, Path::new("a")).unwrap(),
            ImageFormat::Jpeg
        );
        assert_eq!(
            image_format(&opts, Path::new("a")).unwrap(),
            ImageFormat::Png
        );
        for f in ImageFormat::ALL {
            for ext in f.extensions() {
                let out = format!("a.{ext}");
                assert_eq!(image_format(&opts, Path::new(&out)).unwrap(), f);
            }
        }
        let unknown = RenderOptions {
            format: Some("avif".into()),
            ..RenderOptions::default()
        };
        assert_eq!(
            image_format(&unknown, Path::new("a"))
                .unwrap_err()
                .to_string(),
            "unsupported format \"avif\" (png, jpeg, webp, tiff, gif, bmp, tga, jxl, svg)"
        );
        for (options, out) in [(&jpeg, "a.png"), (&jpeg, "a.pdf"), (&opts, "a.pdf")] {
            let e = image_format(options, Path::new(out)).unwrap_err();
            assert_eq!(e.kind(), ErrorKind::Output, "{e}");
        }
        assert!(check_options(
            &RenderOptions {
                transparent: true,
                ..RenderOptions::default()
            },
            ImageFormat::Jpeg
        )
        .is_err());
        assert!(check_options(
            &RenderOptions {
                color_space: Some("cmyk".into()),
                ..RenderOptions::default()
            },
            ImageFormat::Jpeg
        )
        .is_err());
    }

    /// Before the page's pixels were allocated the engine's own limit was not
    /// asked: a resolution mistyped ended the process.
    #[test]
    fn a_page_past_the_engines_size_is_refused() {
        let mut session = DocSession::with_sink(crate::NoticeSink::Keep);
        let reply = session
            .send(MainToWorkerKind::NewBlankDocument {
                width_pt: 595.0,
                height_pt: 842.0,
                font: None,
                pages: None,
                facing_pages: false,
                setup: None,
                open: None,
            })
            .unwrap();
        let handle = expect_reply!(reply, WorkerToMainKind::DocumentLoaded(h) => h, "new").unwrap();
        let dir = tempfile::tempdir().unwrap();
        for dpi in [1_500.0, 1.0e6, 1.0e30, f32::MAX] {
            let opts = RenderOptions {
                dpi,
                ..RenderOptions::default()
            };
            let out = dir.path().join("p.png");
            let e = render_pages(&mut session, &handle, &opts, &out, |_| {}).unwrap_err();
            assert!(e.to_string().starts_with("page 1 at "), "{dpi}: {e}");
            assert!(e.to_string().contains("at most 1401 dpi"), "{dpi}: {e}");
            assert!(!out.exists());
        }
        assert!(filled(u32::MAX, u32::MAX, 0).is_err());
    }

    #[test]
    fn a_grey_jpeg_and_a_transparent_png_encode() {
        let image = || Pixels {
            width: 2,
            height: 1,
            rgba: vec![255, 0, 0, 255, 0, 0, 0, 0],
        };
        let gray = RenderOptions {
            color_space: Some("gray".into()),
            dpi: 72.0,
            ..RenderOptions::default()
        };
        let jpeg = encode(image(), ImageFormat::Jpeg, &gray).unwrap();
        let info = paged_raster::probe(&jpeg.data).unwrap();
        assert_eq!(info.color_model, paged_raster::ColorModel::Gray);
        let png = encode(
            image(),
            ImageFormat::Png,
            &RenderOptions {
                transparent: true,
                ..RenderOptions::default()
            },
        )
        .unwrap();
        let info = paged_raster::probe(&png.data).unwrap();
        assert_ne!(info.alpha, paged_raster::Alpha::None);
        assert_eq!((info.width, info.height), (2, 1));
    }
}
