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

//! A placed PDF (or Illustrator `.ai`, which is a PDF) drawn from its own
//! drawing operations (ADR 154).
//!
//! `hayro-interpret` walks the placed page and hands each operation to
//! [`ListDevice`], which writes it into the page's display list at the
//! placement's transform: paths as fills and strokes, clips, transparency
//! groups, images as decoded RGBA, text as its glyph outlines. The page
//! stays vector on the canvas, on both rasterizers and in the PDF export.

use hayro_interpret::font::GlyphRun;
use hayro_interpret::hayro_syntax::page::Page;
use hayro_interpret::hayro_syntax::Pdf;
use hayro_interpret::{
    interpret_page, BlendMode as PdfBlend, ClipPath, Context, Device, DrawMode, DrawProps,
    FillRule as PdfFillRule, Image, ImageDrawProps, InterpreterCache, InterpreterSettings,
    MaskType, SoftMask, StencilImage,
};
use kurbo13::{Affine, BezPath, PathEl};
use paged_compose::{
    BlendMode, DisplayCommand, DisplayList, FillRule, LineCap, LineJoin, Paint, PathData,
    PathSegment, Rect as ListRect, Stroke, Transform,
};
use paged_model::PdfCropBox;

mod paint;
use paint::paint;

/// True for bytes that open as a PDF: `%PDF-` within the first KB (an
/// Illustrator file may carry a header before it).
pub fn is_pdf(bytes: &[u8]) -> bool {
    bytes[..bytes.len().min(1024)]
        .windows(5)
        .any(|w| w == b"%PDF-")
}

/// Which page of a placed PDF a frame shows, and the box of that page it
/// is cropped to (engine ADR 1003): the model's `<PDFAttribute>`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct PdfView {
    /// 0-based. A page past the document's last shows its first, as the
    /// renderer always did for a page it could not find.
    pub page: usize,
    pub crop: PdfCropBox,
}

impl Default for PdfView {
    fn default() -> Self {
        PdfView {
            page: 0,
            crop: PdfCropBox::Crop,
        }
    }
}

impl PdfView {
    pub(crate) fn of(placed: Option<&paged_model::PlacedPdf>) -> PdfView {
        placed.map_or_else(PdfView::default, |p| PdfView {
            page: p.page_index(),
            crop: p.crop_box(),
        })
    }
}

/// The number of pages `bytes` holds, or `None` for bytes that do not
/// open as a PDF.
pub fn page_count(bytes: &[u8]) -> Option<usize> {
    if !is_pdf(bytes) {
        return None;
    }
    let pdf = Pdf::new(bytes.to_vec()).ok()?;
    Some(pdf.pages().len())
}

/// Page `page` (0-based) of a PDF drawn by itself, one unit a point, with
/// its crop box's size: the display list a frame that shows it would hold.
/// `None` for bytes that are no PDF and for a page the file does not have.
pub fn page_list(bytes: &[u8], page: usize) -> Option<(DisplayList, f32, f32)> {
    if page_count(bytes)? <= page {
        return None;
    }
    let view = PdfView {
        page,
        ..PdfView::default()
    };
    let (w, h) = page_size(bytes, view)?;
    let mut list = DisplayList::default();
    draw_placed_pdf(bytes, view, Transform::IDENTITY, None, &mut list)?;
    Some((list, w, h))
}

/// The size (pt) of the crop box of page `page` (0-based).
pub fn size_of_page(bytes: &[u8], page: usize) -> Option<(f32, f32)> {
    let view = PdfView {
        page,
        ..PdfView::default()
    };
    page_size(bytes, view)
}

/// The size (pt) of the viewed page's box, or `None`.
pub(crate) fn page_size(bytes: &[u8], view: PdfView) -> Option<(f32, f32)> {
    let pdf = Pdf::new(bytes.to_vec()).ok()?;
    let pages = pdf.pages();
    let page = pages.get(view.page).or_else(|| pages.first())?;
    let (_, w, h, _) = geometry(page, view.crop);
    Some((w, h))
}

/// The transform from the page's PDF space to the viewed box's top-left
/// origin (y down), and the box's size: `paged_pdf_page::geometry` (engine
/// ADR 1003 for the boxes, ADR 1060 for the shared reader), also what
/// paged.publish's place-as-vectors uses. The flag says the box is not the
/// crop box, so what lies outside it is cropped away.
fn geometry(page: &Page<'_>, crop: PdfCropBox) -> (Affine, f32, f32, bool) {
    let g = paged_pdf_page::geometry(
        page,
        match crop {
            PdfCropBox::Crop => paged_pdf_page::PageBox::Crop,
            PdfCropBox::Media => paged_pdf_page::PageBox::Media,
            PdfCropBox::Trim => paged_pdf_page::PageBox::Trim,
            PdfCropBox::Bleed => paged_pdf_page::PageBox::Bleed,
            PdfCropBox::Art => paged_pdf_page::PageBox::Art,
        },
    );
    (g.initial, g.width, g.height, g.boxed)
}

/// Interpret the viewed page of `bytes` into `list`, under `transform`
/// (the box's top-left-origin points into page space). `false` when the bytes are not a PDF this interpreter reads.
pub(crate) fn draw_placed_pdf(
    bytes: &[u8],
    view: PdfView,
    transform: Transform,
    icc: Option<&paged_color::IccTransform>,
    list: &mut DisplayList,
) -> Option<PdfDrawn> {
    draw(bytes, view, transform, icc, list)
}

/// What became of a placed page that was drawn.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct PdfDrawn {
    /// The page holds something the engine does not draw: a tiling pattern,
    /// a mesh shading, a Type 3 glyph.
    pub left_out: bool,
}

fn draw(
    bytes: &[u8],
    view: PdfView,
    transform: Transform,
    icc: Option<&paged_color::IccTransform>,
    list: &mut DisplayList,
) -> Option<PdfDrawn> {
    let pdf = Pdf::new(bytes.to_vec()).ok()?;
    let pages = pdf.pages();
    let page = pages.get(view.page).or_else(|| pages.first())?;
    let (initial, w, h, boxed) = geometry(page, view.crop);
    let cache = InterpreterCache::new();
    let mut ctx = Context::new(
        initial,
        kurbo13::Rect::new(0.0, 0.0, w as f64, h as f64),
        &cache,
        pdf.xref(),
        InterpreterSettings::default(),
    );
    // A box other than the crop box is a crop: what lies outside it is
    // not shown. (The crop box draws as it always did, unclipped.)
    if boxed {
        let (path_id, _) = list.paths.intern(UNIT_RECT_KEY, unit_rect());
        list.push(DisplayCommand::PushClip {
            path_id,
            transform: Transform::for_rect_in(
                ListRect {
                    x: 0.0,
                    y: 0.0,
                    w,
                    h,
                },
                transform,
            ),
        });
    }
    let mut device = ListDevice {
        list,
        icc,
        outer: transform,
        clips: 0,
        groups: Vec::new(),
        in_mask: false,
        left_out: false,
    };
    interpret_page(page, &mut ctx, &mut device);
    // Close what the page left open, so the list stays balanced.
    while !device.groups.is_empty() {
        device.close_group();
    }
    let left_out = device.left_out;
    for _ in 0..device.clips {
        device.list.push(DisplayCommand::PopClip(transform));
    }
    if boxed {
        device.list.push(DisplayCommand::PopClip(transform));
    }
    Some(PdfDrawn { left_out })
}

/// The unit square, interned under the key the frame clips share
/// (`images.rs`), so a box clip adds no path of its own.
const UNIT_RECT_KEY: u64 = 0x1d_4c_69_70_5f_72_65_63;

fn unit_rect() -> PathData {
    PathData::new(vec![
        PathSegment::MoveTo { x: 0.0, y: 0.0 },
        PathSegment::LineTo { x: 1.0, y: 0.0 },
        PathSegment::LineTo { x: 1.0, y: 1.0 },
        PathSegment::LineTo { x: 0.0, y: 1.0 },
        PathSegment::Close,
    ])
}

struct ListDevice<'l> {
    list: &'l mut DisplayList,
    /// The document's CMYK profile.
    icc: Option<&'l paged_color::IccTransform>,
    /// Placed-page points → page space.
    outer: Transform,
    /// Clips pushed and not yet popped.
    clips: usize,
    /// Groups pushed and not yet popped, and whether a soft mask holds each.
    groups: Vec<bool>,
    /// Inside a soft mask's artwork.
    in_mask: bool,
    /// Something the page draws and the list cannot was left out, or stands
    /// in mid grey.
    left_out: bool,
}

fn affine(a: Affine) -> Transform {
    let c = a.as_coeffs();
    Transform([
        c[0] as f32,
        c[1] as f32,
        c[2] as f32,
        c[3] as f32,
        c[4] as f32,
        c[5] as f32,
    ])
}

fn path_data(p: &BezPath) -> PathData {
    let mut segments = Vec::new();
    for el in p.elements() {
        segments.push(match *el {
            PathEl::MoveTo(a) => PathSegment::MoveTo {
                x: a.x as f32,
                y: a.y as f32,
            },
            PathEl::LineTo(a) => PathSegment::LineTo {
                x: a.x as f32,
                y: a.y as f32,
            },
            PathEl::QuadTo(c, a) => PathSegment::QuadTo {
                cx: c.x as f32,
                cy: c.y as f32,
                x: a.x as f32,
                y: a.y as f32,
            },
            PathEl::CurveTo(c1, c2, a) => PathSegment::CubicTo {
                cx1: c1.x as f32,
                cy1: c1.y as f32,
                cx2: c2.x as f32,
                cy2: c2.y as f32,
                x: a.x as f32,
                y: a.y as f32,
            },
            PathEl::ClosePath => PathSegment::Close,
        });
    }
    PathData::new(segments)
}

fn fill_rule(r: &PdfFillRule) -> FillRule {
    match r {
        PdfFillRule::NonZero => FillRule::NonZero,
        PdfFillRule::EvenOdd => FillRule::EvenOdd,
    }
}

fn blend(b: PdfBlend) -> BlendMode {
    paged_pdf_page::blend(b)
}

impl ListDevice<'_> {
    /// `p` for an object drawn under `transform`. What has no paint stands in
    /// mid grey, and the page says so.
    fn paint(&mut self, p: &hayro_interpret::Paint<'_>, transform: Affine) -> Paint {
        let inks = !self.in_mask;
        paint(p, transform, self.icc, inks, self.list).unwrap_or_else(|| {
            self.left_out = true;
            Paint::Solid(paged_compose::Color::rgba(0.5, 0.5, 0.5, 1.0))
        })
    }

    /// Open a group for `mode` and `opacity` under `mask`.
    fn open_group<'a>(&mut self, opacity: f32, mask: Option<SoftMask<'a>>, mode: PdfBlend) {
        let mask = mask.filter(|m| {
            // A mask over a light backdrop, or bent by a transfer function,
            // is not drawn: its object shows whole.
            let [r, g, b, _] = m.background_color().to_rgba().components();
            let plain = m.transfer_function().is_none() && r.max(g).max(b) < 1.0 / 255.0;
            self.left_out |= !plain;
            plain
        });
        if let Some(mask) = &mask {
            self.list.push(DisplayCommand::BeginSoftMask {
                mask_type: match mask.mask_type() {
                    MaskType::Luminosity => paged_compose::SoftMaskType::Luminosity,
                    MaskType::Alpha => paged_compose::SoftMaskType::Alpha,
                },
                invert: false,
                transform: Transform::IDENTITY,
            });
            let was = std::mem::replace(&mut self.in_mask, true);
            mask.interpret(self);
            self.in_mask = was;
            self.list
                .push(DisplayCommand::BeginMaskedContent(Transform::IDENTITY));
        }
        self.list.push(DisplayCommand::BeginBlendGroup {
            bounds: ListRect {
                x: -1.0e6,
                y: -1.0e6,
                w: 2.0e6,
                h: 2.0e6,
            },
            blend_mode: blend(mode),
            opacity,
            isolated: true,
            knockout: false,
            transform: self.outer,
        });
        self.groups.push(mask.is_some());
    }

    fn close_group(&mut self) {
        if let Some(masked) = self.groups.pop() {
            self.list.push(DisplayCommand::EndBlendGroup(self.outer));
            if masked {
                self.list
                    .push(DisplayCommand::EndSoftMask(Transform::IDENTITY));
            }
        }
    }

    /// Draw one object under its own soft mask and blend mode.
    fn object<'a>(
        &mut self,
        mask: Option<SoftMask<'a>>,
        mode: PdfBlend,
        draw: impl FnOnce(&mut Self),
    ) {
        if mask.is_none() && blend(mode) == BlendMode::Normal {
            return draw(self);
        }
        self.open_group(1.0, mask, mode);
        draw(self);
        self.close_group();
    }

    /// A stencil: its paint, where the one-channel picture is set. Drawn
    /// under the picture as a mask, so a black logo keeps its one ink.
    fn stencil(&mut self, transform: Transform, unit: Affine, stencil: &StencilImage<'_, '_>) {
        let mut read = None;
        stencil.with_stencil(
            |luma, paint| {
                let n = (luma.width as usize) * (luma.height as usize);
                if n > 0 && luma.data.len() >= n {
                    let rgba: Vec<u8> = luma.data[..n].iter().flat_map(|&v| [0, 0, 0, v]).collect();
                    read = Some((luma.width, luma.height, rgba, paint.clone()));
                }
            },
            None,
        );
        let Some((w, h, rgba, paint)) = read else {
            return;
        };
        let transform = transform.compose(&Transform::scale(w as f32, h as f32));
        let unit = unit * Affine::scale_non_uniform(f64::from(w), f64::from(h));
        let image_id = self.list.push_image(paged_compose::DecodedImage {
            width: w,
            height: h,
            encoded: bytes::Bytes::new(),
            rgba: bytes::Bytes::from(rgba),
            icc: None,
            rendering: None,
        });
        let paint = self.paint(&paint, unit);
        self.list.push(DisplayCommand::BeginSoftMask {
            mask_type: paged_compose::SoftMaskType::Alpha,
            invert: false,
            transform: Transform::IDENTITY,
        });
        self.list.push(DisplayCommand::Image {
            image_id,
            transform,
        });
        self.list
            .push(DisplayCommand::BeginMaskedContent(Transform::IDENTITY));
        let (path_id, _) = self.list.paths.intern(UNIT_RECT_KEY, unit_rect());
        self.list.push(DisplayCommand::FillPath {
            path_id,
            paint,
            transform,
        });
        self.list
            .push(DisplayCommand::EndSoftMask(Transform::IDENTITY));
    }

    fn emit(&mut self, path: &BezPath, props: &DrawProps<'_>, mode: &DrawMode) {
        // `f*` and `B*` fill by the even-odd rule (engine ADR 1006); a
        // stroke ignores the rule, so the shared path can carry it.
        let rule = match mode {
            DrawMode::Fill(r) | DrawMode::FillAndStroke(r, _) => fill_rule(r),
            _ => FillRule::NonZero,
        };
        let id = self
            .list
            .paths
            .push_anon(path_data(path).with_fill_rule(rule));
        let transform = self.outer.compose(&affine(props.transform));
        let p = self.paint(&props.paint, props.transform);
        let fill = |list: &mut DisplayList| {
            list.push(DisplayCommand::FillPath {
                path_id: id,
                paint: p,
                transform,
            })
        };
        match mode {
            DrawMode::Fill(_) => fill(self.list),
            DrawMode::Stroke(s) => self.stroke(id, p, s, transform),
            DrawMode::FillAndStroke(_, s) => {
                fill(self.list);
                self.stroke(id, p, s, transform);
            }
            DrawMode::Invisible => {}
        }
    }

    fn stroke(
        &mut self,
        id: paged_compose::PathId,
        p: Paint,
        s: &hayro_interpret::StrokeProps,
        transform: Transform,
    ) {
        let mut stroke = Stroke::new(s.line_width);
        stroke.cap = match s.line_cap {
            kurbo13::Cap::Butt => LineCap::Butt,
            kurbo13::Cap::Round => LineCap::Round,
            kurbo13::Cap::Square => LineCap::Square,
        };
        stroke.join = match s.line_join {
            kurbo13::Join::Miter => LineJoin::Miter,
            kurbo13::Join::Round => LineJoin::Round,
            kurbo13::Join::Bevel => LineJoin::Bevel,
        };
        stroke.miter_limit = s.miter_limit;
        if !s.dash_array.is_empty() {
            stroke.dash = paged_compose::DashPattern::from_slice(&s.dash_array);
        }
        self.list.push(DisplayCommand::StrokePath {
            path_id: id,
            paint: p,
            stroke,
            transform,
        });
    }
}

impl<'a> Device<'a> for ListDevice<'_> {
    fn draw_path(&mut self, path: &BezPath, props: DrawProps<'a>, mode: &DrawMode) {
        let (mask, blend) = (props.soft_mask.clone(), props.blend_mode);
        self.object(mask, blend, |d| d.emit(path, &props, mode));
    }

    fn push_clip_path(&mut self, clip: &ClipPath) {
        // `W*` clips even-odd (engine ADR 1006).
        let id = self
            .list
            .paths
            .push_anon(path_data(&clip.path).with_fill_rule(fill_rule(&clip.fill)));
        self.list.push(DisplayCommand::PushClip {
            path_id: id,
            transform: self.outer,
        });
        self.clips += 1;
    }

    fn push_transparency_group(
        &mut self,
        opacity: f32,
        mask: Option<SoftMask<'a>>,
        mode: PdfBlend,
        _isolated: bool,
        _knockout: bool,
    ) {
        // Every placed group composites as an isolated, non-knockout one; the
        // PDF's own /I and /K are not modelled here.
        self.open_group(opacity, mask, mode);
    }

    fn draw_glyph_run(&mut self, run: &GlyphRun<'_, 'a>, props: DrawProps<'a>, mode: &DrawMode) {
        if matches!(mode, DrawMode::Invisible) {
            return;
        }
        let (mask, blend) = (props.soft_mask.clone(), props.blend_mode);
        self.object(mask, blend, |d| {
            for glyph in run.glyphs() {
                // A Type 3 glyph is itself drawing operations; not drawn yet.
                let hayro_interpret::font::Glyph::Outline(outline) = &**glyph else {
                    d.left_out = true;
                    continue;
                };
                let props = DrawProps {
                    transform: props.transform * glyph.transform(),
                    ..props.clone()
                };
                d.emit(&outline.outline(), &props, mode);
            }
        });
    }

    fn draw_image(&mut self, image: Image<'a, '_>, props: ImageDrawProps<'a>) {
        let (mask, blend) = (props.soft_mask.clone(), props.blend_mode);
        let raster = match image {
            Image::Raster(raster) => raster,
            // An image painted in the current colour.
            Image::Stencil(stencil) => {
                let transform = self.outer.compose(&affine(props.transform));
                return self.object(mask, blend, |d| {
                    d.stencil(transform, props.transform, &stencil);
                });
            }
        };
        let mut decoded = None;
        raster.with_rgba(|data, alpha| decoded = rgba8(data, alpha), None);
        let Some((w, h, rgba)) = decoded else {
            return;
        };
        let image_id = self.list.push_image(paged_compose::DecodedImage {
            width: w,
            height: h,
            encoded: bytes::Bytes::new(),
            rgba: bytes::Bytes::from(rgba),
            icc: None,
            rendering: None,
        });
        // hayro's transform maps the image's pixels (top row first); the
        // list's image command maps the unit square.
        let transform = self
            .outer
            .compose(&affine(props.transform))
            .compose(&Transform::scale(w as f32, h as f32));
        self.object(mask, blend, |d| {
            d.list.push(DisplayCommand::Image {
                image_id,
                transform,
            });
        });
    }

    fn pop_clip(&mut self) {
        if self.clips > 0 {
            self.clips -= 1;
            self.list.push(DisplayCommand::PopClip(self.outer));
        }
    }

    fn pop_transparency_group(&mut self) {
        self.close_group();
    }
}

/// A decoded PDF image as tightly packed RGBA8, its alpha from `alpha`
/// when that matches the image's size.
fn rgba8(
    data: hayro_interpret::ImageData,
    alpha: Option<hayro_interpret::LumaData>,
) -> Option<(u32, u32, Vec<u8>)> {
    let (w, h) = (data.width(), data.height());
    let n = (w as usize) * (h as usize);
    let mut out = Vec::with_capacity(n * 4);
    match &data {
        hayro_interpret::ImageData::Rgb(rgb) if rgb.data.len() >= n * 3 => {
            for px in rgb.data.as_chunks::<3>().0.iter().take(n) {
                out.extend_from_slice(&[px[0], px[1], px[2], 255]);
            }
        }
        hayro_interpret::ImageData::Luma(l) if l.data.len() >= n => {
            for &v in l.data.iter().take(n) {
                out.extend_from_slice(&[v, v, v, 255]);
            }
        }
        _ => return None,
    }
    if let Some(a) = alpha.filter(|a| a.width == w && a.height == h && a.data.len() >= n) {
        for (px, &v) in out.as_chunks_mut::<4>().0.iter_mut().zip(a.data.iter()) {
            px[3] = v;
        }
    }
    Some((w, h, out))
}

#[cfg(test)]
mod tests {
    use super::*;

    const ART: &[u8] =
        include_bytes!("../../../../corpus/generated/placed-pdf-Links/placed-art.pdf");

    #[test]
    fn a_pdf_is_recognised_behind_a_header() {
        assert!(is_pdf(ART));
        let mut ai = b"%!PS-Adobe-3.0 header\n".to_vec();
        ai.extend_from_slice(ART);
        assert!(is_pdf(&ai));
        assert!(!is_pdf(b"\x89PNG\r\n\x1a\n"));
        assert_eq!(page_size(ART, PdfView::default()), Some((200.0, 120.0)));
    }

    #[test]
    fn the_placed_art_draws_its_paths_stroke_and_clip() {
        let mut list = DisplayList::default();
        let drawn = draw_placed_pdf(
            ART,
            PdfView::default(),
            Transform::IDENTITY,
            None,
            &mut list,
        );
        assert_eq!(drawn, Some(PdfDrawn { left_out: false }));
        let count = |f: fn(&DisplayCommand) -> bool| list.commands.iter().filter(|c| f(c)).count();
        // Two rectangles, the curve, the clipped square, the 50 % panel.
        assert_eq!(count(|c| matches!(c, DisplayCommand::FillPath { .. })), 5);
        let dashed = list.commands.iter().find_map(|c| match c {
            DisplayCommand::StrokePath { stroke, .. } => Some(stroke),
            _ => None,
        });
        assert!(dashed.is_some_and(|s| s.width == 2.0 && s.dash.as_slice() == [6.0, 3.0]));
        assert_eq!(count(|c| matches!(c, DisplayCommand::PushClip { .. })), 1);
        assert_eq!(count(|c| matches!(c, DisplayCommand::PopClip(_))), 1);
        // The DeviceRGB red arrives in linear light, opaque.
        assert!(list.commands.iter().any(|c| matches!(
            c,
            DisplayCommand::FillPath { paint: Paint::Solid(col), .. }
                if (col.r - 1.0).abs() < 1e-6 && col.g == 0.0 && col.b == 0.0 && col.a == 1.0
        )));
    }

    /// The art's DeviceCMYK fills keep their inks and its DeviceRGB ones have
    /// none; the panel's 50 % rides on the colour.
    #[test]
    fn a_placed_cmyk_colour_keeps_its_inks() {
        let mut list = DisplayList::default();
        draw_placed_pdf(
            ART,
            PdfView::default(),
            Transform::IDENTITY,
            None,
            &mut list,
        );
        let inks: Vec<Option<[f32; 5]>> = list
            .commands
            .iter()
            .filter_map(|c| match c {
                DisplayCommand::FillPath { paint, .. } => Some(paint),
                _ => None,
            })
            .map(|p| match p {
                Paint::Cmyk {
                    c, m, y, k, rgb, ..
                } => Some([*c, *m, *y, *k, rgb.a]),
                _ => None,
            })
            .collect();
        assert_eq!(
            inks,
            [
                Some([0.85, 0.1, 0.4, 0.0, 1.0]),
                None,
                Some([0.0, 0.6, 1.0, 0.0, 1.0]),
                None,
                Some([0.0, 0.0, 0.0, 1.0, 128.0 / 255.0]),
            ]
        );
    }

    #[test]
    fn bytes_that_are_not_a_pdf_draw_nothing() {
        let mut list = DisplayList::default();
        let drawn = draw_placed_pdf(
            b"%PDF-1.4 truncated",
            PdfView::default(),
            Transform::IDENTITY,
            None,
            &mut list,
        );
        assert_eq!(drawn, None);
        assert!(list.commands.is_empty());
    }
}
