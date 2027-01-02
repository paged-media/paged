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

//! Draws a view scene: a module's frame of a surface that is no page
//! ([`paged_view_scene`]).
//!
//! [`ViewPainter::paint`] turns one scene into a display list in view units.
//! It resolves the scene's faces, shapes its text, breaks and places the
//! lines, and leaves rasterising to whoever presents the list: the GPU
//! surface, or the CPU rasteriser. A surface paints many frames that share
//! most of their text, so shaped text is kept between frames for as long as
//! frames use it.

use std::cell::OnceCell;
use std::collections::HashMap;
use std::rc::Rc;

use bytes::Bytes;
use paged_compose::sweep::Sweep;
use paged_compose::{
    emit_glyph_slice, Color, DashPattern, DecodedImage, DisplayCommand, DisplayList, FontRef,
    GlyphOutliner, LineCap, Paint, PathData, PathSegment, Rect, Stroke, Transform, TtfOutliner,
};
use paged_text::{shape::ADVANCE_PRECISION, PositionedGlyph, Variation};
use paged_view_scene::{
    HAlign, LineCap as ViewCap, PathSeg, Rgba, StrokeStyle, TextBox, TextRun, TooWide, Underline,
    VAlign, ViewFace, ViewItem, ViewRect, ViewScene,
};

use crate::pipeline::font_id;
use crate::AssetResolver;

/// How many frames a shaped text stays after the last one that used it.
const KEEP_FRAMES: u32 = 10;

/// What a painted frame could not show as the scene asked.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ViewMisses {
    /// Faces that are not here; their text is set in the fallback face.
    pub faces: Vec<ViewFace>,
    /// Pictures the surface was not given.
    pub images: Vec<String>,
}

/// A text shaped in one face at one size.
pub struct Shaped {
    /// Names it for as long as its painter lives.
    pub id: u64,
    glyphs: Vec<PositionedGlyph>,
    width: f32,
    outline: OnceCell<PathData>,
}

impl Shaped {
    /// Its letters as one shape: from the start of the baseline, y down.
    /// Empty until a frame placed it beside its list.
    pub fn outline(&self) -> Option<&PathData> {
        self.outline.get()
    }
}

/// A text a frame shows, beside the frame's display list: a presenter that
/// keeps what it drew of a text places it again for the cost of a move.
pub struct PlacedText {
    /// The command of the list it is drawn before.
    pub before: usize,
    pub text: Rc<Shaped>,
    pub color: Color,
    /// Where its baseline starts, in view units.
    pub at: (f32, f32),
}

/// A painted frame with its text beside it.
pub struct ViewPaint {
    pub list: DisplayList,
    pub texts: Vec<PlacedText>,
    pub misses: ViewMisses,
}

/// Where a frame is painted: letters go into the list, or the texts beside it.
struct Out {
    list: DisplayList,
    texts: Option<Vec<PlacedText>>,
}

struct Kept {
    shaped: Rc<Shaped>,
    frame: u32,
}

/// A face and the size it is set at.
type FaceSize = (u32, u32);

/// Paints view scenes, keeping what consecutive frames share.
#[derive(Default)]
pub struct ViewPainter {
    shaped: HashMap<FaceSize, HashMap<Rc<str>, Kept>>,
    sweep: Sweep<(FaceSize, Rc<str>)>,
    /// How many texts were asked for since the last sweep.
    used: usize,
    frame: u32,
    /// How many texts it has shaped: the next one's id.
    count: u64,
}

/// A face's bytes and the weight it is drawn at.
struct FaceBytes {
    bytes: Bytes,
    wght: f32,
    id: u32,
}

struct Face<'a> {
    shape: paged_text::Face<'a>,
    outline: ttf_parser::Face<'a>,
    id: u32,
    /// Above and below the baseline and between lines, per unit of size.
    ascent: f32,
    descent: f32,
    gap: f32,
}

/// A piece of a line: one run's text from `x`, the line's left edge being 0.
struct Piece<'s> {
    run: &'s TextRun,
    shaped: Rc<Shaped>,
    x: f32,
}

#[derive(Default)]
struct Line<'s> {
    pieces: Vec<Piece<'s>>,
    width: f32,
    ascent: f32,
    descent: f32,
}

impl Line<'_> {
    fn height(&self) -> f32 {
        self.ascent + self.descent
    }
}

impl ViewPainter {
    pub fn new() -> Self {
        Self::default()
    }

    /// `scene` as a display list in view units. `fonts` answers for the
    /// scene's faces and `fallback` sets what it does not have; `image`
    /// answers for its pictures.
    pub fn paint(
        &mut self,
        scene: &ViewScene,
        fonts: &dyn AssetResolver,
        fallback: &Bytes,
        image: &dyn Fn(&str) -> Option<DecodedImage>,
    ) -> (DisplayList, ViewMisses) {
        let (out, misses) = self.paint_into(None, scene, fonts, fallback, image);
        (out.list, misses)
    }

    /// [`Self::paint`] with the text beside the list instead of in it.
    pub fn paint_apart(
        &mut self,
        scene: &ViewScene,
        fonts: &dyn AssetResolver,
        fallback: &Bytes,
        image: &dyn Fn(&str) -> Option<DecodedImage>,
    ) -> ViewPaint {
        let (out, misses) = self.paint_into(Some(Vec::new()), scene, fonts, fallback, image);
        ViewPaint {
            list: out.list,
            texts: out.texts.unwrap_or_default(),
            misses,
        }
    }

    fn paint_into(
        &mut self,
        texts: Option<Vec<PlacedText>>,
        scene: &ViewScene,
        fonts: &dyn AssetResolver,
        fallback: &Bytes,
        image: &dyn Fn(&str) -> Option<DecodedImage>,
    ) -> (Out, ViewMisses) {
        self.frame = self.frame.wrapping_add(1);
        let mut misses = ViewMisses::default();
        let bytes: Vec<FaceBytes> = scene
            .faces
            .iter()
            .map(|f| face_bytes(f, fonts, fallback, &mut misses))
            .collect();
        let faces: Vec<Option<Face<'_>>> = bytes.iter().map(open_face).collect();
        let mut out = Out {
            list: DisplayList::new(),
            texts,
        };
        let list = &mut out.list;
        for item in &scene.items {
            match item {
                ViewItem::PushClip(r) => push_clip(list, *r),
                ViewItem::PopClip => list.push(DisplayCommand::PopClip(Transform::IDENTITY)),
                ViewItem::FillRect(r, color) => fill(list, rect_path(*r), *color),
                ViewItem::FillPath(path, color) => fill(list, path_data(path), *color),
                ViewItem::Stroke(path, style) => stroke(list, path, style),
                ViewItem::Text(text) => self.text(list, &mut out.texts, text, &faces),
                ViewItem::Image { key, dest, src } => match image(key) {
                    Some(picture) => draw_image(list, picture, *dest, *src),
                    None => {
                        if !misses.images.contains(key) {
                            misses.images.push(key.clone());
                        }
                    }
                },
            }
        }
        self.drop_unused();
        (out, misses)
    }

    /// How wide and how high `text` is when nothing limits it: what fits a
    /// column to its contents.
    pub fn measure(
        &mut self,
        scene: &ViewScene,
        text: &TextBox,
        fonts: &dyn AssetResolver,
        fallback: &Bytes,
    ) -> (f32, f32) {
        let mut misses = ViewMisses::default();
        let bytes: Vec<FaceBytes> = scene
            .faces
            .iter()
            .map(|f| face_bytes(f, fonts, fallback, &mut misses))
            .collect();
        let faces: Vec<Option<Face<'_>>> = bytes.iter().map(open_face).collect();
        let lines = self.lines(text, &faces);
        (
            lines.iter().map(|l| l.width).fold(0.0, f32::max),
            lines.iter().map(Line::height).sum(),
        )
    }

    fn drop_unused(&mut self) {
        let now = self.frame;
        let used = std::mem::take(&mut self.used);
        self.sweep.turn(used, |(face, text)| {
            let Some(texts) = self.shaped.get_mut(face) else {
                return false;
            };
            let keep = texts
                .get(text)
                .is_some_and(|kept| now.wrapping_sub(kept.frame) < KEEP_FRAMES);
            if !keep {
                texts.remove(text);
                if texts.is_empty() {
                    self.shaped.remove(face);
                }
            }
            keep
        });
    }

    fn shape(&mut self, face: &Face<'_>, size: f32, text: &str) -> Rc<Shaped> {
        let frame = self.frame;
        self.used += 1;
        let face_size = (face.id, size.to_bits());
        let texts = self.shaped.entry(face_size).or_default();
        if let Some(kept) = texts.get_mut(text) {
            kept.frame = frame;
            return kept.shaped.clone();
        }
        let run = paged_text::shape_run(&face.shape, text, size);
        let mut pen = 0i32;
        let glyphs = run
            .glyphs
            .iter()
            .map(|g| {
                let x = pen + g.x_offset;
                pen = pen.saturating_add(g.x_advance);
                PositionedGlyph {
                    glyph_id: g.glyph_id,
                    cluster: g.cluster,
                    x,
                    y: g.y_offset,
                    x_advance: g.x_advance,
                    font_id: face.id,
                    point_size: size,
                    underline: false,
                    strikethru: false,
                    substituted: false,
                    x_scale: 1.0,
                    y_scale: 1.0,
                    skew_deg: 0.0,
                    ch: None,
                    upright: None,
                }
            })
            .collect();
        let shaped = Rc::new(Shaped {
            id: self.count,
            glyphs,
            width: run.total_advance as f32 / ADVANCE_PRECISION,
            outline: OnceCell::new(),
        });
        self.count += 1;
        let text: Rc<str> = text.into();
        self.sweep.added((face_size, text.clone()));
        texts.insert(
            text,
            Kept {
                shaped: shaped.clone(),
                frame,
            },
        );
        shaped
    }

    fn text(
        &mut self,
        list: &mut DisplayList,
        texts: &mut Option<Vec<PlacedText>>,
        text: &TextBox,
        faces: &[Option<Face<'_>>],
    ) {
        let mut lines = self.lines(text, faces);
        let hashes;
        if text.too_wide == TooWide::Hashes && lines.iter().any(|l| l.width > text.rect.w) {
            let Some(filled) = self.hashes(text, faces) else {
                return;
            };
            hashes = filled;
            lines = self.lines(&hashes, faces);
        }
        let height: f32 = lines.iter().map(Line::height).sum();
        let width = lines.iter().map(|l| l.width).fold(0.0, f32::max);
        let rect = text.rect;
        let mut top = match text.v_align {
            VAlign::Top => rect.y,
            VAlign::Middle => rect.y + (rect.h - height) / 2.0,
            VAlign::Bottom => rect.bottom() - height,
        };
        let left = |line: f32| match text.h_align {
            HAlign::Left => rect.x,
            HAlign::Center => rect.x + (rect.w - line) / 2.0,
            HAlign::Right => rect.right() - line,
        };
        // A clip costs the presenter a layer, so only text that leaves its
        // box gets one.
        let ink = text.ink;
        let clipped = top < ink.y
            || top + height > ink.bottom()
            || left(width) < ink.x
            || left(width) + width > ink.right();
        if clipped {
            push_clip(list, ink);
        }
        for line in &lines {
            let (x, baseline) = (left(line.width), top + line.ascent);
            for piece in &line.pieces {
                let Some(face) = faces.get(piece.run.face as usize).and_then(Option::as_ref) else {
                    continue;
                };
                draw_piece(list, texts, piece, face, x + piece.x, baseline);
            }
            top += line.height();
        }
        if clipped {
            list.push(DisplayCommand::PopClip(Transform::IDENTITY));
        }
    }

    /// `text` with as many `#` as its box holds, in its first run's face.
    fn hashes(&mut self, text: &TextBox, faces: &[Option<Face<'_>>]) -> Option<TextBox> {
        let first = text.runs.first()?;
        let face = faces.get(first.face as usize)?.as_ref()?;
        let one = self.shape(face, first.size, "#").width;
        let n = match one > 0.0 {
            true => (text.rect.w / one) as usize,
            false => 0,
        };
        Some(TextBox {
            runs: vec![TextRun {
                text: "#".repeat(n.min(1024)),
                ..first.clone()
            }],
            wrap: false,
            too_wide: TooWide::Clip,
            ..text.clone()
        })
    }

    /// The box's text as lines.
    fn lines<'s>(&mut self, text: &'s TextBox, faces: &[Option<Face<'_>>]) -> Vec<Line<'s>> {
        let mut lines = vec![Line::default()];
        for atom in atoms(&text.runs) {
            let Atom::Text(parts) = atom else {
                // An empty line is as high as the run that ends it.
                if let Atom::Break(run) = atom {
                    self.place(&mut lines, run, "", faces);
                }
                lines.push(Line::default());
                continue;
            };
            if text.wrap {
                let width: f32 = parts
                    .iter()
                    .filter_map(|(run, s)| {
                        let face = faces.get(run.face as usize)?.as_ref()?;
                        // The spaces a line ends with may hang over its box.
                        Some(self.shape(face, run.size, s.trim_end()).width)
                    })
                    .sum();
                let line = lines.last().map_or(0.0, |l| l.width);
                if line > 0.0 && line + width > text.rect.w {
                    lines.push(Line::default());
                }
                if width > text.rect.w {
                    self.break_anywhere(&mut lines, &parts, text.rect.w, faces);
                    continue;
                }
            }
            for (run, s) in parts {
                self.place(&mut lines, run, s, faces);
            }
        }
        lines
    }

    /// Put a word wider than the box on lines, breaking between characters.
    fn break_anywhere<'s>(
        &mut self,
        lines: &mut Vec<Line<'s>>,
        parts: &[(&'s TextRun, &'s str)],
        width: f32,
        faces: &[Option<Face<'_>>],
    ) {
        for (run, s) in parts {
            let Some(face) = faces.get(run.face as usize).and_then(Option::as_ref) else {
                continue;
            };
            let mut start = 0;
            let mut at = lines.last().map_or(0.0, |l| l.width);
            for (i, ch) in s.char_indices() {
                let w = self.shape(face, run.size, &s[i..i + ch.len_utf8()]).width;
                if at > 0.0 && at + w > width {
                    self.place(lines, run, &s[start..i], faces);
                    lines.push(Line::default());
                    (start, at) = (i, 0.0);
                }
                at += w;
            }
            self.place(lines, run, &s[start..], faces);
        }
    }

    /// Add a run's text to the last line.
    fn place<'s>(
        &mut self,
        lines: &mut [Line<'s>],
        run: &'s TextRun,
        text: &str,
        faces: &[Option<Face<'_>>],
    ) {
        let (Some(line), Some(face)) = (
            lines.last_mut(),
            faces.get(run.face as usize).and_then(Option::as_ref),
        ) else {
            return;
        };
        let gap = face.gap / 2.0;
        line.ascent = line.ascent.max((face.ascent + gap) * run.size + run.rise);
        line.descent = line.descent.max((face.descent + gap) * run.size - run.rise);
        if text.is_empty() {
            return;
        }
        let shaped = self.shape(face, run.size, text);
        let x = line.width;
        line.width += shaped.width;
        line.pieces.push(Piece { run, shaped, x });
    }
}

/// What a line breaks between: a word with the spaces after it, or a line
/// break the text itself has.
enum Atom<'s> {
    Text(Vec<(&'s TextRun, &'s str)>),
    Break(&'s TextRun),
}

/// The runs' text as atoms. A word that changes face halfway is one atom.
fn atoms(runs: &[TextRun]) -> Vec<Atom<'_>> {
    let mut out = Vec::new();
    let mut word: Vec<(&TextRun, &str)> = Vec::new();
    let mut ended = false;
    for run in runs {
        let text = run.text.as_str();
        let mut start = 0;
        let cut = |word: &mut Vec<_>, from: usize, to: usize| {
            if from < to {
                word.push((run, &text[from..to]));
            }
        };
        for (i, ch) in text.char_indices() {
            if ch == '\n' {
                cut(&mut word, start, i);
                if !word.is_empty() {
                    out.push(Atom::Text(std::mem::take(&mut word)));
                }
                out.push(Atom::Break(run));
                (start, ended) = (i + 1, false);
            } else if ch == ' ' {
                ended = true;
            } else if ended {
                cut(&mut word, start, i);
                out.push(Atom::Text(std::mem::take(&mut word)));
                (start, ended) = (i, false);
            }
        }
        cut(&mut word, start, text.len());
    }
    if !word.is_empty() {
        out.push(Atom::Text(word));
    }
    out
}

pub fn style_name(weight: u16, italic: bool) -> &'static str {
    match (weight, italic) {
        (..=350, false) => "Light",
        (..=350, true) => "Light Italic",
        (351..=549, false) => "Regular",
        (351..=549, true) => "Italic",
        (550..=649, false) => "Semibold",
        (550..=649, true) => "Semibold Italic",
        (_, false) => "Bold",
        (_, true) => "Bold Italic",
    }
}

fn face_bytes(
    face: &ViewFace,
    fonts: &dyn AssetResolver,
    fallback: &Bytes,
    misses: &mut ViewMisses,
) -> FaceBytes {
    let style = style_name(face.weight, face.italic);
    let face_of = |family: &str| {
        let found = fonts.resolve_font_traced(family, Some(style))?;
        (!found.substituted)
            .then(|| crate::font_collection::face_of_collection(found.bytes, family, Some(style)))
    };
    let found = face_of(&face.family).or_else(|| face_of(crate::stand_in::stand_in(&face.family)?));
    if found.is_none() && !misses.faces.contains(face) {
        misses.faces.push(face.clone());
    }
    let bytes = found.unwrap_or_else(|| fallback.clone());
    let wght = f32::from(face.weight.clamp(1, 1000));
    FaceBytes {
        id: font_id(&bytes) ^ wght.to_bits(),
        bytes,
        wght,
    }
}

fn open_face(f: &FaceBytes) -> Option<Face<'_>> {
    let tag = ttf_parser::Tag::from_bytes(b"wght");
    let mut shape = paged_text::Face::from_bytes(&f.bytes, 0)?;
    let mut outline = ttf_parser::Face::parse(&f.bytes, 0).ok()?;
    if outline.variation_axes().into_iter().any(|a| a.tag == tag) {
        let _ = outline.set_variation(tag, f.wght);
        shape.set_variations(&[Variation { tag, value: f.wght }]);
    }
    let em = f32::from(outline.units_per_em());
    Some(Face {
        ascent: f32::from(outline.ascender()) / em,
        descent: -f32::from(outline.descender()) / em,
        gap: f32::from(outline.line_gap()) / em,
        shape,
        outline,
        id: f.id,
    })
}

fn draw_piece(
    list: &mut DisplayList,
    texts: &mut Option<Vec<PlacedText>>,
    piece: &Piece<'_>,
    face: &Face<'_>,
    x: f32,
    baseline: f32,
) {
    let run = piece.run;
    let y = baseline - run.rise;
    let outliner = TtfOutliner::new(&face.outline);
    match texts {
        Some(_) if piece.shaped.glyphs.is_empty() => {}
        Some(texts) => {
            piece
                .shaped
                .outline
                .get_or_init(|| text_outline(&piece.shaped.glyphs, run.size, &outliner));
            texts.push(PlacedText {
                before: list.commands.len(),
                text: piece.shaped.clone(),
                color: color(run.color),
                at: (x, y),
            });
        }
        None => {
            let paint = Paint::Solid(color(run.color));
            emit_glyph_slice(
                &piece.shaped.glyphs,
                // No document holds these bytes, so nothing may embed them.
                FontRef::outlines_only(face.id),
                run.size,
                |_| paint,
                (x, y),
                &outliner,
                list,
            );
        }
    }
    let em = f32::from(face.outline.units_per_em());
    let mut rule = |position: i16, thickness: i16, shift: f32| {
        let h = (f32::from(thickness) / em * run.size).max(0.5);
        let top = y - f32::from(position) / em * run.size + shift * h;
        let rect = ViewRect::new(x, top, piece.shaped.width, h);
        fill(list, rect_path(rect), run.color);
    };
    if run.underline != Underline::None {
        if let Some(m) = face.outline.underline_metrics() {
            rule(m.position, m.thickness, 0.0);
            if run.underline == Underline::Double {
                rule(m.position, m.thickness, 2.0);
            }
        }
    }
    if run.strikethrough {
        if let Some(m) = face.outline.strikeout_metrics() {
            rule(m.position, m.thickness, 0.0);
        }
    }
}

/// The letters of a text as one shape from the start of its baseline.
fn text_outline(glyphs: &[PositionedGlyph], size: f32, outliner: &TtfOutliner<'_>) -> PathData {
    let scale = size / outliner.units_per_em();
    let mut segments = Vec::new();
    for g in glyphs {
        let Some(letter) = outliner.outline(g.glyph_id) else {
            continue;
        };
        let (gx, gy) = (
            g.x as f32 / ADVANCE_PRECISION,
            g.y as f32 / ADVANCE_PRECISION,
        );
        // A font's y goes up.
        let at = |x: f32, y: f32| (gx + x * scale, gy - y * scale);
        segments.extend(letter.segments.iter().map(|s| match *s {
            PathSegment::MoveTo { x, y } => {
                let (x, y) = at(x, y);
                PathSegment::MoveTo { x, y }
            }
            PathSegment::LineTo { x, y } => {
                let (x, y) = at(x, y);
                PathSegment::LineTo { x, y }
            }
            PathSegment::QuadTo { cx, cy, x, y } => {
                let ((cx, cy), (x, y)) = (at(cx, cy), at(x, y));
                PathSegment::QuadTo { cx, cy, x, y }
            }
            PathSegment::CubicTo {
                cx1,
                cy1,
                cx2,
                cy2,
                x,
                y,
            } => {
                let ((cx1, cy1), (cx2, cy2), (x, y)) = (at(cx1, cy1), at(cx2, cy2), at(x, y));
                PathSegment::CubicTo {
                    cx1,
                    cy1,
                    cx2,
                    cy2,
                    x,
                    y,
                }
            }
            PathSegment::Close => PathSegment::Close,
        }));
    }
    PathData::new(segments)
}

fn color(c: Rgba) -> Color {
    let [r, g, b, a] = c.0;
    let opaque = Color::from_srgb8(r, g, b);
    Color::rgba(opaque.r, opaque.g, opaque.b, f32::from(a) / 255.0)
}

fn rect_path(r: ViewRect) -> PathData {
    PathData::new(vec![
        PathSegment::MoveTo { x: r.x, y: r.y },
        PathSegment::LineTo {
            x: r.right(),
            y: r.y,
        },
        PathSegment::LineTo {
            x: r.right(),
            y: r.bottom(),
        },
        PathSegment::LineTo {
            x: r.x,
            y: r.bottom(),
        },
        PathSegment::Close,
    ])
}

fn path_data(path: &[PathSeg]) -> PathData {
    PathData::new(
        path.iter()
            .map(|seg| match *seg {
                PathSeg::Move(x, y) => PathSegment::MoveTo { x, y },
                PathSeg::Line(x, y) => PathSegment::LineTo { x, y },
                PathSeg::Cubic([cx1, cy1, cx2, cy2, x, y]) => PathSegment::CubicTo {
                    cx1,
                    cy1,
                    cx2,
                    cy2,
                    x,
                    y,
                },
                PathSeg::Close => PathSegment::Close,
            })
            .collect(),
    )
}

fn push_clip(list: &mut DisplayList, r: ViewRect) {
    let path_id = list.paths.push_anon(rect_path(r));
    list.push(DisplayCommand::PushClip {
        path_id,
        transform: Transform::IDENTITY,
    });
}

fn fill(list: &mut DisplayList, path: PathData, c: Rgba) {
    let path_id = list.paths.push_anon(path);
    list.push(DisplayCommand::FillPath {
        path_id,
        paint: Paint::Solid(color(c)),
        transform: Transform::IDENTITY,
    });
}

fn stroke(list: &mut DisplayList, path: &[PathSeg], style: &StrokeStyle) {
    let path_id = list.paths.push_anon(path_data(path));
    list.push(DisplayCommand::StrokePath {
        path_id,
        paint: Paint::Solid(color(style.color)),
        stroke: Stroke {
            cap: match style.cap {
                ViewCap::Butt => LineCap::Butt,
                ViewCap::Round => LineCap::Round,
                ViewCap::Square => LineCap::Square,
            },
            dash: DashPattern::from_slice(&style.dash),
            ..Stroke::new(style.width)
        },
        transform: Transform::IDENTITY,
    });
}

fn draw_image(list: &mut DisplayList, image: DecodedImage, dest: ViewRect, src: Option<ViewRect>) {
    let (w, h) = (image.width as f32, image.height as f32);
    let image_id = list.push_image(image);
    // The whole picture, placed so that `src` covers `dest`.
    let whole = match src {
        Some(s) if s.w > 0.0 && s.h > 0.0 => {
            let (kx, ky) = (dest.w / s.w, dest.h / s.h);
            ViewRect::new(dest.x - s.x * kx, dest.y - s.y * ky, w * kx, h * ky)
        }
        _ => dest,
    };
    if src.is_some() {
        push_clip(list, dest);
    }
    list.push(DisplayCommand::Image {
        image_id,
        transform: Transform::for_rect_in(
            Rect {
                x: whole.x,
                y: whole.y,
                w: whole.w,
                h: whole.h,
            },
            Transform::IDENTITY,
        ),
    });
    if src.is_some() {
        list.push(DisplayCommand::PopClip(Transform::IDENTITY));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{BytesResolver, BUNDLED_FONT};

    fn scene(rect: ViewRect, text: &str) -> (ViewScene, TextBox) {
        let mut s = ViewScene::new(400.0, 300.0, Rgba::WHITE);
        let face = s.face("Inter", 400, false);
        let text = TextBox {
            rect,
            ink: rect,
            h_align: HAlign::Left,
            v_align: VAlign::Bottom,
            wrap: false,
            too_wide: TooWide::Clip,
            runs: vec![TextRun {
                face,
                size: 11.0,
                color: Rgba::BLACK,
                underline: Underline::None,
                strikethrough: false,
                rise: 0.0,
                text: text.to_string(),
            }],
        };
        (s, text)
    }

    fn fonts() -> (BytesResolver, Bytes) {
        let inter = Bytes::from_static(BUNDLED_FONT);
        let mut r = BytesResolver::new();
        r.add_font("Inter", None, inter.clone());
        (r, inter)
    }

    fn painted(s: &mut ViewScene, text: TextBox) -> DisplayList {
        let (r, inter) = fonts();
        s.items = vec![ViewItem::Text(text)];
        let (list, misses) = ViewPainter::new().paint(s, &r, &inter, &|_| None);
        assert_eq!(misses, ViewMisses::default());
        list
    }

    /// Where the glyphs sit: each one's origin.
    fn origins(list: &DisplayList) -> Vec<(f32, f32)> {
        list.commands
            .iter()
            .filter_map(|c| match c {
                DisplayCommand::FillPath { transform, .. } => {
                    Some((transform.0[4], transform.0[5]))
                }
                _ => None,
            })
            .collect()
    }

    fn rows(list: &DisplayList) -> Vec<i32> {
        let mut ys: Vec<i32> = origins(list).iter().map(|o| (o.1 * 10.0) as i32).collect();
        ys.dedup();
        ys
    }

    #[test]
    fn text_sits_where_its_box_aligns_it() {
        let rect = ViewRect::new(100.0, 50.0, 200.0, 20.0);
        let (mut s, left) = scene(rect, "42");
        let right = TextBox {
            h_align: HAlign::Right,
            ..left.clone()
        };
        let (r, inter) = fonts();
        let (width, height) = ViewPainter::new().measure(&s, &left, &r, &inter);
        assert!(width > 5.0 && height > 11.0, "{width} x {height}");
        let at_left = origins(&painted(&mut s, left));
        let at_right = origins(&painted(&mut s, right));
        assert_eq!(at_left.len(), 2);
        assert!((at_left[0].0 - 100.0).abs() < 0.01);
        assert!((at_right[0].0 - (300.0 - width)).abs() < 0.05);
        // The baseline of bottom-aligned text is inside the box.
        assert!(at_left[0].1 > 60.0 && at_left[0].1 < 70.0);
    }

    #[test]
    fn only_text_that_leaves_its_box_is_clipped() {
        let clips = |list: &DisplayList| {
            list.commands
                .iter()
                .filter(|c| matches!(c, DisplayCommand::PushClip { .. }))
                .count()
        };
        let rect = ViewRect::new(0.0, 0.0, 60.0, 20.0);
        let (mut s, short) = scene(rect, "short");
        let (_, long) = scene(rect, "a text that is longer than its cell");
        // It may spill over the empty neighbour, so nothing cuts it there.
        let spills = TextBox {
            ink: ViewRect::new(0.0, 0.0, 300.0, 20.0),
            ..long.clone()
        };
        assert_eq!(clips(&painted(&mut s, short)), 0);
        assert_eq!(clips(&painted(&mut s, long)), 1);
        assert_eq!(clips(&painted(&mut s, spills)), 0);
    }

    #[test]
    fn a_number_that_does_not_fit_is_hashes() {
        let rect = ViewRect::new(0.0, 0.0, 40.0, 20.0);
        let (mut s, text) = scene(rect, "1234567890");
        let text = TextBox {
            too_wide: TooWide::Hashes,
            ..text
        };
        let list = painted(&mut s, text);
        let paths: Vec<_> = list
            .commands
            .iter()
            .filter_map(|c| match c {
                DisplayCommand::FillPath { path_id, .. } => Some(*path_id),
                _ => None,
            })
            .collect();
        assert!(paths.len() >= 3 && paths.len() < 10);
        assert!(paths.iter().all(|p| *p == paths[0]), "one glyph repeated");
    }

    #[test]
    fn wrapped_text_breaks_at_spaces_and_then_anywhere() {
        let rect = ViewRect::new(0.0, 0.0, 60.0, 200.0);
        let (mut s, text) = scene(rect, "one two three four");
        let wrapped = TextBox {
            wrap: true,
            v_align: VAlign::Top,
            ..text
        };
        let list = painted(&mut s, wrapped.clone());
        assert!(rows(&list).len() >= 2);
        // No glyph passes the box's right side.
        assert!(origins(&list).iter().all(|o| o.0 < 60.0));
        let mut word = wrapped.clone();
        word.runs[0].text = "Donaudampfschifffahrtsgesellschaft".to_string();
        let list = painted(&mut s, word);
        assert!(rows(&list).len() >= 3);
        assert!(origins(&list).iter().all(|o| o.0 < 60.0));
        let mut broken = wrapped;
        broken.runs[0].text = "a\n\nb".to_string();
        let ys = rows(&painted(&mut s, broken));
        assert_eq!(ys.len(), 2, "the empty line has no glyph");
    }

    #[test]
    fn a_word_that_changes_face_halfway_stays_together() {
        let rect = ViewRect::new(0.0, 0.0, 62.0, 200.0);
        let (mut s, text) = scene(rect, "space spread");
        let bold = s.face("Inter", 700, false);
        let first = text.runs[0].clone();
        let split = TextBox {
            wrap: true,
            v_align: VAlign::Top,
            runs: vec![
                TextRun {
                    text: "space spr".to_string(),
                    ..first.clone()
                },
                TextRun {
                    face: bold,
                    text: "ead".to_string(),
                    ..first
                },
            ],
            ..text
        };
        let list = painted(&mut s, split);
        let first_row = origins(&list)[0].1;
        let on_first = origins(&list).iter().filter(|o| o.1 == first_row).count();
        // "space " and then the whole of "spread" on the next line; a space
        // has no outline.
        assert_eq!(on_first, 5);
    }

    #[test]
    fn a_face_that_is_not_here_is_reported_and_its_text_still_shows() {
        let (mut s, mut text) = scene(ViewRect::new(0.0, 0.0, 90.0, 20.0), "Hello");
        let calibri = s.face("Calibri", 400, false);
        text.runs[0].face = calibri;
        s.items = vec![
            ViewItem::Text(text),
            ViewItem::Image {
                key: "image1".to_string(),
                dest: ViewRect::new(0.0, 0.0, 5.0, 5.0),
                src: None,
            },
        ];
        let (r, inter) = fonts();
        let (list, misses) = ViewPainter::new().paint(&s, &r, &inter, &|_| None);
        assert_eq!(origins(&list).len(), 5);
        assert_eq!(misses.faces, vec![s.faces[calibri as usize].clone()]);
        assert_eq!(misses.images, vec!["image1".to_string()]);
    }

    /// The corners of everything `list` fills, in view units.
    fn bounds(paths: impl Iterator<Item = (PathData, [f32; 6])>) -> [f32; 4] {
        let mut b = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
        for (path, [a, _, _, d, tx, ty]) in paths {
            for s in &path.segments {
                let (x, y) = match *s {
                    PathSegment::MoveTo { x, y }
                    | PathSegment::LineTo { x, y }
                    | PathSegment::QuadTo { x, y, .. }
                    | PathSegment::CubicTo { x, y, .. } => (a * x + tx, d * y + ty),
                    PathSegment::Close => continue,
                };
                b = [b[0].min(x), b[1].min(y), b[2].max(x), b[3].max(y)];
            }
        }
        b
    }

    #[test]
    fn text_beside_the_list_is_where_the_letters_in_it_are() {
        let (mut s, mut text) = scene(ViewRect::new(30.0, 40.0, 90.0, 20.0), "Hej Æg");
        text.h_align = HAlign::Right;
        let under = TextBox {
            rect: ViewRect::new(30.0, 70.0, 90.0, 20.0),
            ink: ViewRect::new(30.0, 70.0, 90.0, 20.0),
            ..text.clone()
        };
        let line = ViewRect::new(0.0, 65.0, 200.0, 1.0);
        s.items = vec![
            ViewItem::Text(text),
            ViewItem::FillRect(line, Rgba::BLACK),
            ViewItem::Text(under),
        ];
        let (r, inter) = fonts();
        let mut painter = ViewPainter::new();
        let (within, _) = painter.paint(&s, &r, &inter, &|_| None);
        let apart = painter.paint_apart(&s, &r, &inter, &|_| None);
        // The line alone is in the list; a text's two words before it, the
        // other's after.
        assert_eq!(apart.list.commands.len(), 1);
        let before: Vec<usize> = apart.texts.iter().map(|t| t.before).collect();
        assert_eq!(before, [0, 0, 1, 1]);
        // The same word at the same size is one thing to keep.
        let ids: Vec<u64> = apart.texts.iter().map(|t| t.text.id).collect();
        assert_eq!(ids[..2], ids[2..]);
        let letters = within.commands.iter().filter_map(|c| match c {
            DisplayCommand::FillPath {
                path_id, transform, ..
            } if transform.0 != Transform::IDENTITY.0 => {
                Some((within.paths.get(*path_id)?.clone(), transform.0))
            }
            _ => None,
        });
        let placed = apart.texts.iter().filter_map(|t| {
            let at = [1.0, 0.0, 0.0, 1.0, t.at.0, t.at.1];
            Some((t.text.outline()?.clone(), at))
        });
        for (a, b) in bounds(letters).into_iter().zip(bounds(placed)) {
            assert!((a - b).abs() < 0.01, "{a} and {b}");
        }
    }

    #[test]
    fn a_second_frame_shapes_nothing_again() {
        let (mut s, text) = scene(ViewRect::new(0.0, 0.0, 90.0, 20.0), "Hello");
        s.items = vec![ViewItem::Text(text)];
        let (r, inter) = fonts();
        let mut painter = ViewPainter::new();
        painter.paint(&s, &r, &inter, &|_| None);
        let kept = |p: &ViewPainter| -> Vec<*const Shaped> {
            p.shaped
                .values()
                .flat_map(|t| t.values())
                .map(|k| Rc::as_ptr(&k.shaped))
                .collect()
        };
        let first = kept(&painter);
        painter.paint(&s, &r, &inter, &|_| None);
        assert_eq!(kept(&painter), first);
        // Text no frame uses any more goes.
        s.items.clear();
        for _ in 0..2 * KEEP_FRAMES {
            painter.paint(&s, &r, &inter, &|_| None);
        }
        assert!(painter.shaped.is_empty());
    }
}
