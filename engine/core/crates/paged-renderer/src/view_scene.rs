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
use std::sync::Arc;

use bytes::Bytes;
use paged_compose::sweep::Sweep;
use paged_compose::{
    emit_glyph_slice, Color, DashPattern, DecodedImage, DisplayCommand, DisplayList, FillRule,
    FontFace, FontRef, GlyphOutliner, GradientStop, LineCap, LinearGradient, Paint, PathData,
    PathSegment, PatternPaint, PatternShape, PatternTile, RadialGradient, Rect, Stroke, Transform,
    TtfOutliner,
};
use paged_text::{shape::ADVANCE_PRECISION, PositionedGlyph, Variation};
use paged_view_scene::{
    Gradient, GradientShape, HAlign, LineCap as ViewCap, PathSeg, Pattern, Rgba, ShapeFill,
    StrokeStyle, TextBox, TextRun, TooWide, Underline, VAlign, ViewFace, ViewItem, ViewPicture,
    ViewRect, ViewScene,
};

use crate::pipeline::font_id;
use crate::view_number::fit_number;
use crate::AssetResolver;

/// How many patterns are kept between frames.
const KEEP_PATTERNS: usize = 32;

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
    text: Rc<str>,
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
    /// How far it is turned about that point: degrees, clockwise.
    pub turn: f32,
}

/// A painted frame with its text beside it.
pub struct ViewPaint {
    pub list: DisplayList,
    pub texts: Vec<PlacedText>,
    pub misses: ViewMisses,
}

/// A scene painted for a file: its list names the glyphs of its text
/// ([`DisplayList::glyph_runs`]).
pub struct ViewPrinted {
    pub list: DisplayList,
    /// The faces those glyphs are of, by the id the list has for their bytes.
    pub faces: Vec<(u32, ViewFace, Bytes)>,
    pub misses: ViewMisses,
}

/// Where a frame is painted: letters go into the list, or the texts beside it.
#[derive(Default)]
struct Out {
    list: DisplayList,
    texts: Option<Vec<PlacedText>>,
}

impl Out {
    /// How many commands and texts there are.
    fn len(&self) -> (usize, usize) {
        let texts = self.texts.as_ref().map_or(0, Vec::len);
        (self.list.commands.len(), texts)
    }

    /// Turn what was drawn since `from` by `turn`, which is `degrees`
    /// clockwise.
    fn turn(&mut self, from: (usize, usize), turn: &Transform, degrees: f32) {
        for command in &mut self.list.commands[from.0..] {
            if let DisplayCommand::FillPath { transform, .. } = command {
                *transform = turn.compose(transform);
            }
        }
        let glyphs = self.list.glyph_runs.iter_mut().flat_map(|g| &mut g.entries);
        for glyph in glyphs.filter(|g| g.command_index as usize >= from.0) {
            glyph.transform = turn.compose(&glyph.transform);
        }
        for placed in self.texts.iter_mut().flat_map(|t| &mut t[from.1..]) {
            placed.at = turn.apply(placed.at.0, placed.at.1);
            placed.turn += degrees;
        }
    }
}

/// A box no text leaves.
const EVERYWHERE: ViewRect = ViewRect::new(-1e6, -1e6, 2e6, 2e6);

/// A turn by `degrees` clockwise about the middle of `r`.
fn about_middle(r: ViewRect, degrees: f32) -> Transform {
    let (x, y) = (r.x + r.w / 2.0, r.y + r.h / 2.0);
    Transform::translate(x, y)
        .compose(&Transform::rotate_deg(degrees))
        .compose(&Transform::translate(-x, -y))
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
    /// The last patterns, each with its tile at the list's origin.
    patterns: Vec<(Pattern, Arc<PatternTile>)>,
}

/// A face's bytes and the weight it is drawn at.
struct FaceBytes {
    bytes: Bytes,
    /// Names the bytes.
    of: u32,
    wght: f32,
}

struct Face<'a> {
    shape: paged_text::Face<'a>,
    outline: ttf_parser::Face<'a>,
    /// Names its letters, which another weight of the same bytes has others
    /// of, and the bytes with the weight a file embeds.
    font: FontRef,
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
        image: &dyn Fn(&ViewPicture) -> Option<DecodedImage>,
    ) -> (DisplayList, ViewMisses) {
        let (out, misses, _) = self.paint_into(Out::default(), scene, fonts, fallback, image);
        (out.list, misses)
    }

    /// [`Self::paint`] for a file that has the text as text.
    pub fn paint_for_file(
        &mut self,
        scene: &ViewScene,
        fonts: &dyn AssetResolver,
        fallback: &Bytes,
        image: &dyn Fn(&ViewPicture) -> Option<DecodedImage>,
    ) -> ViewPrinted {
        let mut out = Out::default();
        out.list.glyph_runs = Some(Default::default());
        let (out, misses, bytes) = self.paint_into(out, scene, fonts, fallback, image);
        let faces = scene.faces.iter().zip(bytes);
        ViewPrinted {
            list: out.list,
            faces: faces.map(|(f, b)| (b.of, f.clone(), b.bytes)).collect(),
            misses,
        }
    }

    /// [`Self::paint`] with the text beside the list instead of in it.
    pub fn paint_apart(
        &mut self,
        scene: &ViewScene,
        fonts: &dyn AssetResolver,
        fallback: &Bytes,
        image: &dyn Fn(&ViewPicture) -> Option<DecodedImage>,
    ) -> ViewPaint {
        let out = Out {
            texts: Some(Vec::new()),
            ..Default::default()
        };
        let (out, misses, _) = self.paint_into(out, scene, fonts, fallback, image);
        ViewPaint {
            list: out.list,
            texts: out.texts.unwrap_or_default(),
            misses,
        }
    }

    fn paint_into(
        &mut self,
        mut out: Out,
        scene: &ViewScene,
        fonts: &dyn AssetResolver,
        fallback: &Bytes,
        image: &dyn Fn(&ViewPicture) -> Option<DecodedImage>,
    ) -> (Out, ViewMisses, Vec<FaceBytes>) {
        self.frame = self.frame.wrapping_add(1);
        let mut misses = ViewMisses::default();
        let bytes: Vec<FaceBytes> = scene
            .faces
            .iter()
            .map(|f| face_bytes(f, fonts, fallback, &mut misses))
            .collect();
        let faces: Vec<Option<Face<'_>>> = bytes.iter().map(open_face).collect();
        for item in &scene.items {
            let list = &mut out.list;
            match item {
                ViewItem::PushClip(r) => push_clip(list, *r),
                ViewItem::PopClip => list.push(DisplayCommand::PopClip(Transform::IDENTITY)),
                ViewItem::FillRect(r, color) => fill(list, rect_path(*r), *color),
                ViewItem::FillPath(path, color) => fill(list, path_data(path), *color),
                ViewItem::FillGradient(path, gradient) => {
                    let paint = gradient_paint(list, gradient);
                    fill_with(list, path_data(path), paint);
                }
                ViewItem::FillPattern(path, pattern) => {
                    let (x, y) = pattern.origin;
                    let id = list.push_pattern(PatternPaint {
                        tile: self.tile(pattern),
                        to_local: Transform::translate(x, y),
                    });
                    fill_with(list, path_data(path), Paint::Pattern(id));
                }
                ViewItem::FillShape(path, with) => {
                    let paint = match with {
                        ShapeFill::Solid(c) => Paint::Solid(color(*c)),
                        ShapeFill::Gradient(gradient) => gradient_paint(list, gradient),
                    };
                    let path = path_data(path).with_fill_rule(FillRule::EvenOdd);
                    fill_with(list, path, paint);
                }
                ViewItem::Stroke(path, style) => stroke(list, path, style),
                ViewItem::Text(text) => self.text(&mut out, text, &faces),
                ViewItem::Image(picture) => match image(picture) {
                    Some(image) => draw_image(list, image, picture),
                    None => {
                        if !misses.images.contains(&picture.key) {
                            misses.images.push(picture.key.clone());
                        }
                    }
                },
            }
        }
        drop(faces);
        self.drop_unused();
        (out, misses, bytes)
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
        let lines = self.lines(text, room(text), &faces);
        (
            lines.iter().map(|l| l.width).fold(0.0, f32::max),
            lines.iter().map(Line::height).sum(),
        )
    }

    fn tile(&mut self, pattern: &Pattern) -> Arc<PatternTile> {
        let same = |p: &Pattern| {
            (p.size, p.color, &p.marks) == (pattern.size, pattern.color, &pattern.marks)
        };
        if let Some((_, tile)) = self.patterns.iter().find(|(p, _)| same(p)) {
            return tile.clone();
        }
        let marks = PatternShape {
            path: path_data(&pattern.marks),
            fill: Some(Paint::Solid(color(pattern.color))),
            stroke: None,
        };
        let tile = PatternTile::new(pattern.size, vec![marks], vec![(0.0, 0.0)]);
        let tile = Arc::new(tile);
        if self.patterns.len() == KEEP_PATTERNS {
            self.patterns.remove(0);
        }
        self.patterns.push((pattern.clone(), tile.clone()));
        tile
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
        let face_size = (face.font.outline, size.to_bits());
        let texts = self.shaped.entry(face_size).or_default();
        if let Some(kept) = texts.get_mut(text) {
            kept.frame = frame;
            return kept.shaped.clone();
        }
        let run = paged_text::shape_run(&face.shape, text, size);
        let (mut pen, mut cluster) = (0i32, None);
        let glyphs = run
            .glyphs
            .iter()
            .map(|g| {
                let x = pen + g.x_offset;
                pen = pen.saturating_add(g.x_advance);
                // Glyphs that share a character: the first stands for it.
                let first = cluster.replace(g.cluster) != Some(g.cluster);
                let ch = text.get(g.cluster as usize..).filter(|_| first);
                PositionedGlyph {
                    glyph_id: g.glyph_id,
                    cluster: g.cluster,
                    x,
                    y: g.y_offset,
                    x_advance: g.x_advance,
                    font_id: face.font.outline,
                    point_size: size,
                    underline: false,
                    strikethru: false,
                    substituted: false,
                    x_scale: 1.0,
                    y_scale: 1.0,
                    skew_deg: 0.0,
                    ch: ch.and_then(|t| t.chars().next()),
                    upright: None,
                }
            })
            .collect();
        let text: Rc<str> = text.into();
        let shaped = Rc::new(Shaped {
            id: self.count,
            text: text.clone(),
            glyphs,
            width: run.total_advance as f32 / ADVANCE_PRECISION,
            outline: OnceCell::new(),
        });
        self.count += 1;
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

    fn text(&mut self, out: &mut Out, text: &TextBox, faces: &[Option<Face<'_>>]) {
        if text.spin != 0.0 {
            let flat = TextBox {
                spin: 0.0,
                ink: EVERYWHERE,
                ..text.clone()
            };
            let from = out.len();
            self.text(out, &flat, faces);
            return out.turn(from, &about_middle(text.rect, text.spin), text.spin);
        }
        let length = room(text);
        let (mut lines, mut width) = measured(self.lines(text, length, faces));
        let given;
        if width > length {
            if let Some(way) = self.give_way(text, length, width, faces) {
                given = way;
                (lines, width) = measured(self.lines(&given, length, faces));
            }
        }
        let height: f32 = lines.iter().map(Line::height).sum();
        let (rect, ink) = (text.rect, text.ink);
        if text.turn != 0.0 {
            return self.turned(out, text, &lines, (width, height), faces);
        }
        let ascent = lines.first().map_or(0.0, |l| l.ascent);
        let top = top_of(text, height, ascent);
        // A number that takes its box's margins is in the middle of them.
        let over = width > rect.w && text.too_wide != TooWide::Clip;
        let left = |line: f32| match text.h_align {
            _ if over => ink.x + (ink.w - line) / 2.0,
            HAlign::Left => rect.x,
            HAlign::Center => rect.x + (rect.w - line) / 2.0,
            HAlign::Right => rect.right() - line,
        };
        // A clip costs the presenter a layer, so only text that leaves its
        // box gets one.
        let clipped = top < ink.y
            || top + height > ink.bottom()
            || left(width) < ink.x
            || left(width) + width > ink.right();
        if clipped {
            push_clip(&mut out.list, ink);
        }
        draw_lines(out, &lines, faces, top, left);
        if clipped {
            out.list.push(DisplayCommand::PopClip(Transform::IDENTITY));
        }
    }

    /// Lines turned as one block, which then stands where the box aligns it.
    fn turned(
        &mut self,
        out: &mut Out,
        text: &TextBox,
        lines: &[Line<'_>],
        (width, height): (f32, f32),
        faces: &[Option<Face<'_>>],
    ) {
        let (rect, ink) = (text.rect, text.ink);
        let (sin, cos) = text.turn.to_radians().sin_cos();
        let w = width * cos.abs() + height * sin.abs();
        let h = width * sin.abs() + height * cos.abs();
        let y = top_of(text, h, 0.0);
        let aligned = |w: f32| match text.h_align {
            HAlign::Left => rect.x,
            HAlign::Center => rect.x + (rect.w - w) / 2.0,
            HAlign::Right => rect.right() - w,
        };
        let x = if cos < 1e-3 {
            aligned(w)
        } else {
            // Along the box's leaning sides the block is this wide, and the
            // further up it stands the further the sides have gone.
            let between = height / sin.abs();
            let lean = (rect.bottom() - (y + h)) / sin.abs() * cos;
            match sin > 0.0 {
                true => aligned(between) + between + lean - height * sin,
                false => aligned(between) - lean - width * cos,
            }
        };
        let clipped = x < ink.x || y < ink.y || x + w > ink.right() || y + h > ink.bottom();
        if clipped {
            push_clip(&mut out.list, ink);
        }
        let from = out.len();
        draw_lines(out, lines, faces, -height / 2.0, |line| {
            match text.h_align {
                HAlign::Left => -width / 2.0,
                HAlign::Center => -line / 2.0,
                HAlign::Right => width / 2.0 - line,
            }
        });
        let turn = Transform::translate(x + w / 2.0, y + h / 2.0)
            .compose(&Transform::rotate_deg(-text.turn));
        out.turn(from, &turn, -text.turn);
        if clipped {
            out.list.push(DisplayCommand::PopClip(Transform::IDENTITY));
        }
    }

    /// `text`, `width` wide, as it shows where a line is at most `length`.
    fn give_way(
        &mut self,
        text: &TextBox,
        length: f32,
        width: f32,
        faces: &[Option<Face<'_>>],
    ) -> Option<TextBox> {
        let first = text.runs.first()?;
        let face = faces.get(first.face as usize)?.as_ref()?;
        let one = |run: TextRun| TextBox {
            runs: vec![run],
            wrap: false,
            fill: None,
            ..text.clone()
        };
        let number = match text.too_wide {
            TooWide::Clip => return None,
            TooWide::Shrink => {
                let mut smaller = text.clone();
                // Rounding must not leave it too wide again.
                let by = length / width * 0.999;
                for run in &mut smaller.runs {
                    run.size = (run.size * by).max(1.0);
                    run.rise *= by;
                }
                return Some(smaller);
            }
            TooWide::Hashes => None,
            TooWide::Number { start, end } => {
                let all = first.text.as_str();
                let (start, end) = (start as usize, end as usize);
                match (all.get(..start), all.get(start..end), all.get(end..)) {
                    (Some(before), Some(number), Some(after)) => {
                        let mut wide = |n: &str| {
                            let shown = [before, n, after].concat();
                            self.shape(face, first.size, &shown).width
                        };
                        fit_number(number, length, &mut wide)
                            .map(|n| [before, n.as_str(), after].concat())
                    }
                    _ => None,
                }
            }
        };
        let shown = number.unwrap_or_else(|| {
            let hash = self.shape(face, first.size, "#").width;
            let n = match hash > 0.0 {
                true => (length / hash) as usize,
                false => 0,
            };
            "#".repeat(n.min(1024))
        });
        Some(one(TextRun {
            text: shown,
            ..first.clone()
        }))
    }

    /// The box's text as lines, broken at `length` when it wraps.
    fn lines<'s>(
        &mut self,
        text: &'s TextBox,
        length: f32,
        faces: &[Option<Face<'_>>],
    ) -> Vec<Line<'s>> {
        let mut lines = vec![Line::default()];
        if let (Some(fill), [run]) = (text.fill, text.runs.as_slice()) {
            if let Some((head, tail)) = run.text.split_once('\t') {
                self.filled(&mut lines, run, [head, tail], fill, text.rect.w, faces);
                return lines;
            }
        }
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
                if line > 0.0 && line + width > length {
                    lines.push(Line::default());
                }
                if width > length {
                    self.break_anywhere(&mut lines, &parts, length, faces);
                    continue;
                }
            }
            for (run, s) in parts {
                self.place(&mut lines, run, s, faces);
            }
        }
        lines
    }

    /// One line with `head` at its start, `tail` at its end and `fill` as
    /// often as there is room for between them.
    fn filled<'s>(
        &mut self,
        lines: &mut [Line<'s>],
        run: &'s TextRun,
        [head, tail]: [&str; 2],
        fill: char,
        length: f32,
        faces: &[Option<Face<'_>>],
    ) {
        let Some(face) = faces.get(run.face as usize).and_then(Option::as_ref) else {
            return;
        };
        self.place(lines, run, head, faces);
        let end = length - self.shape(face, run.size, tail).width;
        let between = end - lines.last().map_or(0.0, |l| l.width);
        // Blanks are as good as no text.
        if fill != ' ' && between > 0.0 {
            let one = self.shape(face, run.size, fill.encode_utf8(&mut [0; 4]));
            if one.width > 0.0 {
                let n = (between / one.width) as usize;
                let many = fill.to_string().repeat(n.min(1024));
                self.place(lines, run, &many, faces);
            }
        }
        if let Some(line) = lines.last_mut() {
            line.width = line.width.max(end);
        }
        self.place(lines, run, tail, faces);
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

/// How long a line of `text` may be.
fn room(text: &TextBox) -> f32 {
    let rect = match text.too_wide {
        TooWide::Hashes | TooWide::Number { .. } => text.ink,
        TooWide::Clip | TooWide::Shrink => text.rect,
    };
    if text.turn == 0.0 {
        return rect.w;
    }
    rect.h / text.turn.to_radians().sin().abs().max(1e-3)
}

/// Lines with the width of the widest.
fn measured(lines: Vec<Line<'_>>) -> (Vec<Line<'_>>, f32) {
    let width = lines.iter().map(|l| l.width).fold(0.0, f32::max);
    (lines, width)
}

/// Where a block `height` high starts in the box.
fn top_of(text: &TextBox, height: f32, ascent: f32) -> f32 {
    let rect = text.rect;
    match text.v_align {
        VAlign::Baseline => rect.y - ascent,
        VAlign::Top => rect.y,
        VAlign::Middle => rect.y + (rect.h - height) / 2.0,
        VAlign::Bottom => rect.bottom() - height,
    }
}

/// Draw lines from `top` down, each from where `left` puts its width.
fn draw_lines(
    out: &mut Out,
    lines: &[Line<'_>],
    faces: &[Option<Face<'_>>],
    mut top: f32,
    left: impl Fn(f32) -> f32,
) {
    for line in lines {
        let (x, baseline) = (left(line.width), top + line.ascent);
        for piece in &line.pieces {
            if let Some(face) = faces.get(piece.run.face as usize).and_then(Option::as_ref) {
                draw_piece(out, piece, face, x + piece.x, baseline);
            }
        }
        top += line.height();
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
        if text.is_empty() {
            word.push((run, text));
        }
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
        of: font_id(&bytes),
        bytes,
        wght,
    }
}

fn open_face(f: &FaceBytes) -> Option<Face<'_>> {
    let tag = ttf_parser::Tag::from_bytes(b"wght");
    let mut shape = paged_text::Face::from_bytes(&f.bytes, 0)?;
    let mut outline = ttf_parser::Face::parse(&f.bytes, 0).ok()?;
    let axis = outline.variation_axes().into_iter().find(|a| a.tag == tag);
    if axis.is_some() {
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
        font: FontRef {
            outline: f.of ^ f.wght.to_bits(),
            face: Some(FontFace {
                bytes: f.of,
                // The bytes alone are set at the weight the face starts at.
                weight: axis
                    .filter(|a| (a.def_value - f.wght).abs() >= 0.01)
                    .map(|_| f.wght),
            }),
        },
    })
}

fn draw_piece(out: &mut Out, piece: &Piece<'_>, face: &Face<'_>, x: f32, baseline: f32) {
    let Out { list, texts } = out;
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
                turn: 0.0,
            });
        }
        None => {
            let paint = Paint::Solid(color(run.color));
            let glyphs = &piece.shaped.glyphs;
            if let Some(runs) = list.glyph_runs.as_mut() {
                let text = &piece.shaped.text;
                runs.set_line_text(text, 0..text.len(), glyphs.iter().map(|g| g.cluster));
            }
            emit_glyph_slice(
                glyphs,
                face.font,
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
    fill_with(list, path, Paint::Solid(color(c)));
}

fn fill_with(list: &mut DisplayList, path: PathData, paint: Paint) {
    let path_id = list.paths.push_anon(path);
    list.push(DisplayCommand::FillPath {
        path_id,
        paint,
        transform: Transform::IDENTITY,
    });
}

fn gradient_paint(list: &mut DisplayList, gradient: &Gradient) -> Paint {
    let stops = gradient
        .stops
        .iter()
        .map(|(at, c)| GradientStop {
            offset: at.clamp(0.0, 1.0),
            color: color(*c),
            ink: None,
        })
        .collect();
    match gradient.shape {
        GradientShape::Linear { from, to } => {
            Paint::LinearGradient(list.push_linear_gradient(LinearGradient {
                start: from,
                end: to,
                stops,
            }))
        }
        GradientShape::Radial { center, radius } => {
            Paint::RadialGradient(list.push_radial_gradient(RadialGradient {
                center,
                radius,
                stops,
            }))
        }
    }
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

fn draw_image(list: &mut DisplayList, image: DecodedImage, picture: &ViewPicture) {
    let (w, h) = (image.width as f32, image.height as f32);
    let src = picture.src.filter(|s| s.w > 0.0 && s.h > 0.0);
    let part = src.unwrap_or(ViewRect::new(0.0, 0.0, 1.0, 1.0));
    let mut dest = picture.dest;
    let (part_w, part_h) = (w * part.w, h * part.h);
    if picture.contain && part_w > 0.0 && part_h > 0.0 {
        let k = (dest.w / part_w).min(dest.h / part_h);
        let (fit_w, fit_h) = (part_w * k, part_h * k);
        dest = ViewRect::new(
            dest.x + (dest.w - fit_w) / 2.0,
            dest.y + (dest.h - fit_h) / 2.0,
            fit_w,
            fit_h,
        );
    }
    let image_id = list.push_image(image);
    // The whole picture, placed so that the part covers `dest`.
    let (kx, ky) = (dest.w / part.w, dest.h / part.h);
    let whole = Rect {
        x: dest.x - part.x * kx,
        y: dest.y - part.y * ky,
        w: kx,
        h: ky,
    };
    let turn = placement(dest, picture);
    if src.is_some() {
        let path_id = list.paths.push_anon(rect_path(dest));
        list.push(DisplayCommand::PushClip {
            path_id,
            transform: turn,
        });
    }
    list.push(DisplayCommand::Image {
        image_id,
        transform: Transform::for_rect_in(whole, turn),
    });
    if src.is_some() {
        list.push(DisplayCommand::PopClip(turn));
    }
}

/// How a picture is mirrored and turned about the middle of its box.
fn placement(dest: ViewRect, picture: &ViewPicture) -> Transform {
    if picture.spin == 0.0 && picture.flip == (false, false) {
        return Transform::IDENTITY;
    }
    let (x, y) = (dest.x + dest.w / 2.0, dest.y + dest.h / 2.0);
    let sign = |mirrored: bool| if mirrored { -1.0 } else { 1.0 };
    Transform::translate(x, y)
        .compose(&Transform::rotate_deg(picture.spin))
        .compose(&Transform::scale(
            sign(picture.flip.0),
            sign(picture.flip.1),
        ))
        .compose(&Transform::translate(-x, -y))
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
            runs: vec![TextRun {
                face,
                size: 11.0,
                color: Rgba::BLACK,
                underline: Underline::None,
                strikethrough: false,
                rise: 0.0,
                text: text.to_string(),
            }],
            ..Default::default()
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

    /// The text a box shows, its placement and how wide it is.
    fn shown(s: &mut ViewScene, text: TextBox) -> Vec<(String, PlacedText)> {
        let (r, inter) = fonts();
        s.items = vec![ViewItem::Text(text)];
        let mut painter = ViewPainter::new();
        let paint = painter.paint_apart(s, &r, &inter, &|_| None);
        let name = |id: u64| {
            let mut kept = painter.shaped.values().flatten();
            kept.find(|(_, k)| k.shaped.id == id).unwrap().0.to_string()
        };
        let texts = paint.texts.into_iter();
        texts.map(|t| (name(t.text.id), t)).collect()
    }

    #[test]
    fn a_number_gives_up_decimals_before_it_is_hashes() {
        let number = |w: f32, s: &str| {
            let cell = ViewRect::new(10.0, 0.0, w, 20.0);
            let (mut scene, text) = scene(cell, s);
            let at = s.find(|c: char| c.is_ascii_digit()).unwrap() as u32;
            let end = s.rfind(|c: char| c.is_ascii_digit()).unwrap() as u32 + 1;
            let text = TextBox {
                rect: ViewRect::new(12.0, 0.0, w - 4.0, 20.0),
                h_align: HAlign::Right,
                too_wide: TooWide::Number { start: at, end },
                ..text
            };
            let words = shown(&mut scene, text);
            let (first, last) = (&words[0].1, &words[words.len() - 1].1);
            let right = last.at.0 + last.text.width;
            assert!(first.at.0 >= 9.99 && right <= 10.01 + w, "{s} in {w}");
            words
                .iter()
                .map(|(word, _)| word.as_str())
                .collect::<String>()
        };
        assert_eq!(number(80.0, "1234.5678"), "1234.5678");
        assert_eq!(number(44.0, "1234.5678"), "1234.57");
        assert_eq!(number(30.0, "1234.5678"), "1235");
        assert_eq!(number(44.0, "123456789"), "1.2E+08");
        assert_eq!(number(54.0, "1234.5678 kg"), "1234.6 kg");
        assert!(number(20.0, "1234.5678").chars().all(|c| c == '#'));
    }

    #[test]
    fn text_shrinks_until_it_fits() {
        let rect = ViewRect::new(0.0, 0.0, 60.0, 20.0);
        let (mut s, text) = scene(rect, "longer than its cell");
        let text = TextBox {
            too_wide: TooWide::Shrink,
            ..text
        };
        let list = painted(&mut s, text.clone());
        assert!(!list
            .commands
            .iter()
            .any(|c| matches!(c, DisplayCommand::PushClip { .. })));
        let (r, inter) = fonts();
        let (wide, _) = ViewPainter::new().measure(&s, &text, &r, &inter);
        let placed = shown(&mut s, text);
        let end = placed.last().unwrap();
        let used = end.1.at.0 + end.1.text.width;
        assert!(
            wide > 90.0 && used < 60.0 && used > 59.0,
            "{wide} to {used}"
        );
    }

    #[test]
    fn a_tab_is_filled_up_to_the_boxs_end() {
        let rect = ViewRect::new(10.0, 0.0, 100.0, 20.0);
        let (mut s, text) = scene(rect, "$\t1,234.00");
        let filled = |fill: char| TextBox {
            fill: Some(fill),
            ..text.clone()
        };
        let blank = shown(&mut s, filled(' '));
        assert_eq!(blank.len(), 2);
        assert_eq!(blank[0].1.at.0, 10.0);
        let (amount, placed) = &blank[1];
        assert_eq!(amount, "1,234.00");
        assert!((placed.at.0 + placed.text.width - 110.0).abs() < 0.01);
        let dotted = shown(&mut s, filled('.'));
        assert_eq!(dotted.len(), 3);
        assert!(dotted[1].0.len() > 10 && dotted[1].0.chars().all(|c| c == '.'));
        let end = dotted[1].1.at.0 + dotted[1].1.text.width;
        assert!(end <= dotted[2].1.at.0 && dotted[2].1.at.0 - end < 4.0);
    }

    /// Turned text and what it takes up, its letters beside the list and in
    /// it in the same place.
    fn turned(turn: f32, h_align: HAlign, v_align: VAlign) -> [f32; 4] {
        let (mut s, text) = scene(ViewRect::new(100.0, 50.0, 80.0, 90.0), "Turned");
        let text = TextBox {
            turn,
            h_align,
            v_align,
            ..text
        };
        let placed = shown(&mut s, text.clone());
        let (_, t) = &placed[0];
        assert_eq!(t.turn, -turn);
        let to = Transform::translate(t.at.0, t.at.1).compose(&Transform::rotate_deg(t.turn));
        let outline = t.text.outline().unwrap().clone();
        let apart = corners(std::iter::once((outline, to)));
        let list = painted(&mut s, text);
        let letters = list.commands.iter().filter_map(|c| match c {
            DisplayCommand::FillPath {
                path_id, transform, ..
            } => Some((list.paths.get(*path_id)?.clone(), *transform)),
            _ => None,
        });
        for (a, b) in corners(letters).into_iter().zip(apart) {
            assert!((a - b).abs() < 0.01, "{turn}: {a} and {b}");
        }
        apart
    }

    #[test]
    fn upright_text_is_aligned_by_the_box_it_takes_up() {
        // A line is 13.3 high, its letters from 2.7 below its top to 2.7
        // above its bottom.
        let [x0, _, x1, y1] = turned(90.0, HAlign::Left, VAlign::Bottom);
        assert!(x0 > 100.0 && x1 < 113.4, "{x0} {x1}");
        assert!(y1 <= 140.0 && y1 > 138.0, "{y1}");
        let [x0, y0, x1, _] = turned(-90.0, HAlign::Right, VAlign::Top);
        assert!(x0 > 166.6 && x1 < 180.0, "{x0} {x1}");
        assert!((50.0..52.0).contains(&y0), "{y0}");
    }

    #[test]
    fn slanted_text_is_aligned_between_the_boxs_leaning_sides() {
        let (s, text) = scene(ViewRect::default(), "Turned");
        let (r, inter) = fonts();
        let (_, height) = ViewPainter::new().measure(&s, &text, &r, &inter);
        for turn in [30.0, 45.0, 80.0] {
            let line = height / f32::to_radians(turn).sin();
            let [x0, y0, _, y1] = turned(turn, HAlign::Left, VAlign::Bottom);
            assert!(y1 <= 140.0 && y1 > 130.0);
            // The start of the text: its foot is as far from the left side as
            // the line is high between leaning sides, its head at the side.
            let (sin, cos) = f32::to_radians(turn).sin_cos();
            let foot = 100.0 + line;
            let head = (foot - height * sin, 140.0 - height * cos);
            let side = 100.0 + (140.0 - head.1) * cos / sin;
            assert!((head.0 - side).abs() < 1e-3);
            assert!(x0 > head.0 && x0 < head.0 + 6.0, "{turn}: {x0} {head:?}");
            // Right is as much further as the box is wider than the line.
            let [right, ..] = turned(turn, HAlign::Right, VAlign::Bottom);
            assert!((right - x0 - (80.0 - line)).abs() < 0.1, "{turn}");
            // At the top it has gone with the sides.
            let [top, up, ..] = turned(turn, HAlign::Left, VAlign::Top);
            let gone = (y0 - up) / f32::to_radians(turn).tan();
            assert!((top - x0 - gone).abs() < 0.1, "{turn}");
            // Falling text is the same the other way round.
            let [.., end, _] = turned(-turn, HAlign::Right, VAlign::Bottom);
            let [.., left, _] = turned(-turn, HAlign::Left, VAlign::Bottom);
            assert!((end - left - (80.0 - line)).abs() < 0.1, "{turn}");
        }
    }

    #[test]
    fn a_run_without_text_holds_its_lines_height() {
        let (mut s, text) = scene(ViewRect::new(0.0, 0.0, 90.0, 20.0), "high");
        let full = text.runs[0].clone();
        let small = TextRun {
            size: 7.0,
            rise: 3.6,
            ..full.clone()
        };
        let empty = TextRun {
            text: String::new(),
            ..full
        };
        let baseline = |s: &mut ViewScene, runs: &[TextRun]| {
            let text = TextBox {
                runs: runs.to_vec(),
                ..text.clone()
            };
            shown(s, text)[0].1.at.1
        };
        let line = baseline(&mut s, &text.runs);
        let raised = baseline(&mut s, &[small.clone(), empty]);
        assert!((line - 3.6 - raised).abs() < 0.01, "{line} {raised}");
        // Without it the line is only as high as the small letters.
        assert!(baseline(&mut s, &[small]) > raised + 2.0);
    }

    #[test]
    fn a_pattern_repeats_from_where_the_scene_says_and_is_made_once() {
        let square = |x: f32, size: f32| {
            vec![
                PathSeg::Move(x, 0.0),
                PathSeg::Line(x + size, 0.0),
                PathSeg::Line(x + size, size),
                PathSeg::Line(x, size),
                PathSeg::Close,
            ]
        };
        let pattern = |x: f32| {
            let pattern = Pattern {
                size: (6.0, 3.0),
                origin: (x, 1.0),
                marks: square(0.0, 0.75),
                color: Rgba::BLACK,
            };
            ViewItem::FillPattern(square(x, 20.0), pattern)
        };
        let (mut s, _) = scene(ViewRect::default(), "");
        s.items = vec![pattern(2.0), pattern(40.0)];
        let (r, inter) = fonts();
        let (list, _) = ViewPainter::new().paint(&s, &r, &inter, &|_| None);
        let used: Vec<_> = list
            .commands
            .iter()
            .filter_map(|c| match c {
                DisplayCommand::FillPath {
                    paint: Paint::Pattern(id),
                    ..
                } => list.pattern(*id),
                _ => None,
            })
            .collect();
        assert_eq!(used.len(), 2);
        assert_eq!(used[1].to_local.apply(0.0, 0.0), (40.0, 1.0));
        assert!(Arc::ptr_eq(&used[0].tile, &used[1].tile));
        assert!(used[0].tile.is_drawable());
    }

    #[test]
    fn a_gradient_is_filled_where_the_scene_says() {
        let (mut s, _) = scene(ViewRect::default(), "");
        s.items = vec![ViewItem::FillGradient(
            vec![
                PathSeg::Move(0.0, 0.0),
                PathSeg::Line(9.0, 0.0),
                PathSeg::Line(9.0, 9.0),
                PathSeg::Close,
            ],
            Gradient {
                shape: GradientShape::Linear {
                    from: (0.0, 0.0),
                    to: (9.0, 0.0),
                },
                stops: vec![(0.0, Rgba::WHITE), (1.0, Rgba::BLACK)],
            },
        )];
        let (r, inter) = fonts();
        let (list, _) = ViewPainter::new().paint(&s, &r, &inter, &|_| None);
        let [DisplayCommand::FillPath {
            paint: Paint::LinearGradient(id),
            ..
        }] = list.commands.as_slice()
        else {
            panic!("{:?}", list.commands);
        };
        let gradient = list.linear_gradient(*id).unwrap();
        assert_eq!((gradient.start, gradient.end), ((0.0, 0.0), (9.0, 0.0)));
        assert_eq!(gradient.stops.len(), 2);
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
            ViewItem::Image(ViewPicture::new(
                "image1",
                ViewRect::new(0.0, 0.0, 5.0, 5.0),
            )),
        ];
        let (r, inter) = fonts();
        let (list, misses) = ViewPainter::new().paint(&s, &r, &inter, &|_| None);
        assert_eq!(origins(&list).len(), 5);
        assert_eq!(misses.faces, vec![s.faces[calibri as usize].clone()]);
        assert_eq!(misses.images, vec!["image1".to_string()]);
    }

    #[test]
    fn a_picture_fills_its_box_cut_and_in_proportion() {
        let wide = DecodedImage {
            width: 40,
            height: 20,
            encoded: Bytes::new(),
            rgba: Bytes::from(vec![0; 40 * 20 * 4]),
            icc: None,
            rendering: None,
        };
        let drawn = |picture: ViewPicture| {
            let mut s = ViewScene::new(100.0, 100.0, Rgba::WHITE);
            s.items = vec![ViewItem::Image(picture)];
            let (r, inter) = fonts();
            let image = |_: &ViewPicture| Some(wide.clone());
            let (list, _) = ViewPainter::new().paint(&s, &r, &inter, &image);
            let placed = list.commands.iter().find_map(|c| match c {
                DisplayCommand::Image { transform, .. } => Some(transform.0),
                _ => None,
            });
            let [w, _, _, h, x, y] = placed.unwrap();
            ([x, y, w, h], list.commands.len())
        };
        let dest = ViewRect::new(10.0, 10.0, 40.0, 40.0);
        let whole = ViewPicture::new("a", dest);
        assert_eq!(drawn(whole.clone()), ([10.0, 10.0, 40.0, 40.0], 1));
        let fitted = ViewPicture {
            contain: true,
            ..whole.clone()
        };
        assert_eq!(drawn(fitted.clone()), ([10.0, 20.0, 40.0, 20.0], 1));
        // The middle half: the rest is there and cut away.
        let src = Some(ViewRect::new(0.25, 0.0, 0.5, 1.0));
        assert_eq!(
            drawn(ViewPicture { src, ..whole }),
            ([-10.0, 10.0, 80.0, 40.0], 3)
        );
        assert_eq!(
            drawn(ViewPicture { src, ..fitted }),
            ([-10.0, 10.0, 80.0, 40.0], 3)
        );
    }

    #[test]
    fn text_stands_on_its_boxs_edge_when_asked() {
        let (mut s, text) = scene(ViewRect::new(50.0, 60.0, 0.0, 0.0), "Q1");
        let text = TextBox {
            v_align: VAlign::Baseline,
            h_align: HAlign::Center,
            ink: ViewRect::new(0.0, 0.0, 200.0, 200.0),
            ..text
        };
        let placed = shown(&mut s, text);
        let (_, t) = &placed[0];
        assert!((t.at.1 - 60.0).abs() < 1e-3, "{}", t.at.1);
        assert!(t.at.0 < 50.0 && t.at.0 > 40.0, "{}", t.at.0);
    }

    #[test]
    fn a_turned_boxs_text_is_set_flat_and_turned_about_its_middle() {
        let (mut s, text) = scene(ViewRect::new(50.0, 40.0, 100.0, 20.0), "Q1");
        let flat = shown(&mut s, text.clone())[0].1.at;
        // Its ink may not cut it: the box it was set in is not where it is.
        let placed = shown(&mut s, TextBox { spin: 90.0, ..text });
        let (_, t) = &placed[0];
        assert_eq!(t.turn, 90.0);
        // About (100, 50): what is left of the middle is above it.
        let (x, y) = (100.0 - (flat.1 - 50.0), 50.0 + (flat.0 - 100.0));
        assert!((t.at.0 - x).abs() < 1e-3 && (t.at.1 - y).abs() < 1e-3);
    }

    #[test]
    fn a_contour_inside_another_is_a_hole_of_a_shape() {
        let mut s = ViewScene::new(40.0, 40.0, Rgba::WHITE);
        let square = |a: f32, b: f32| {
            [
                PathSeg::Move(a, a),
                PathSeg::Line(b, a),
                PathSeg::Line(b, b),
                PathSeg::Line(a, b),
                PathSeg::Close,
            ]
        };
        let path = [square(0.0, 40.0), square(10.0, 30.0)].concat();
        s.items = vec![ViewItem::FillShape(path, ShapeFill::Solid(Rgba::BLACK))];
        let (r, inter) = fonts();
        let (list, _) = ViewPainter::new().paint(&s, &r, &inter, &|_| None);
        let [DisplayCommand::FillPath { path_id, .. }] = list.commands.as_slice() else {
            panic!("one fill");
        };
        let rule = list.paths.get(*path_id).map(|p| p.fill_rule);
        assert_eq!(rule, Some(FillRule::EvenOdd));
    }

    #[test]
    fn a_picture_is_mirrored_and_then_turned() {
        let dest = ViewRect::new(10.0, 10.0, 40.0, 20.0);
        let at = |spin: f32, flip: (bool, bool), x: f32, y: f32| {
            let picture = ViewPicture {
                spin,
                flip,
                ..ViewPicture::new("a", dest)
            };
            let (x, y) = placement(dest, &picture).apply(x, y);
            (x.round(), y.round())
        };
        assert_eq!(at(0.0, (false, false), 10.0, 10.0), (10.0, 10.0));
        assert_eq!(at(0.0, (true, false), 10.0, 10.0), (50.0, 10.0));
        // The top left corner goes to the right of the middle, above it.
        assert_eq!(at(90.0, (false, false), 10.0, 10.0), (40.0, 0.0));
        assert_eq!(at(90.0, (true, false), 10.0, 10.0), (40.0, 40.0));
    }

    /// The corners of everything that is filled, in view units.
    fn corners(paths: impl Iterator<Item = (PathData, Transform)>) -> [f32; 4] {
        let mut b = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
        for (path, to) in paths {
            for s in &path.segments {
                let (x, y) = match *s {
                    PathSegment::MoveTo { x, y }
                    | PathSegment::LineTo { x, y }
                    | PathSegment::QuadTo { x, y, .. }
                    | PathSegment::CubicTo { x, y, .. } => to.apply(x, y),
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
                Some((within.paths.get(*path_id)?.clone(), *transform))
            }
            _ => None,
        });
        let placed = apart.texts.iter().filter_map(|t| {
            let at = Transform::translate(t.at.0, t.at.1);
            Some((t.text.outline()?.clone(), at))
        });
        for (a, b) in corners(letters).into_iter().zip(corners(placed)) {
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

    #[test]
    fn a_file_is_told_the_glyphs_and_the_faces_of_the_text() {
        let (mut s, mut text) = scene(ViewRect::new(10.0, 10.0, 90.0, 20.0), "Sum 12");
        text.spin = 90.0;
        s.faces.push(ViewFace {
            weight: 700,
            ..s.faces[0].clone()
        });
        text.runs.push(TextRun {
            face: 1,
            text: "fi".into(),
            ..text.runs[0].clone()
        });
        s.items = vec![ViewItem::Text(text)];
        let (r, inter) = fonts();
        let mut painter = ViewPainter::new();
        let printed = painter.paint_for_file(&s, &r, &inter, &|_| None);
        let (plain, _) = painter.paint(&s, &r, &inter, &|_| None);
        assert!(plain.glyph_runs.is_none());
        assert_eq!(printed.list.commands.len(), plain.commands.len());
        let glyphs = &printed
            .list
            .glyph_runs
            .as_ref()
            .expect("the glyphs")
            .entries;
        let said: String = glyphs
            .iter()
            .flat_map(|g| match &g.text {
                Some(text) => text.chars().collect::<Vec<_>>(),
                None => g.unicode.into_iter().collect(),
            })
            .collect();
        // A space draws nothing.
        assert_eq!(said, "Sum12fi");
        for g in glyphs {
            let DisplayCommand::FillPath { transform, .. } =
                printed.list.commands[g.command_index as usize]
            else {
                panic!("a glyph is a filled path");
            };
            assert_eq!(g.transform.0, transform.0, "turned with its letter");
        }
        // One file, set at its own weight and at another.
        let weights: Vec<Option<f32>> = glyphs
            .iter()
            .map(|g| g.face.expect("a face").weight)
            .collect();
        assert_eq!(
            (weights[0], weights[weights.len() - 1]),
            (None, Some(700.0))
        );
        let id = glyphs[0].face.expect("a face").bytes;
        assert!(printed
            .faces
            .iter()
            .all(|(of, _, b)| *of == id && *b == inter));
    }
}
