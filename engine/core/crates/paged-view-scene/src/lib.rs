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

//! View scenes: what a module draws on a surface of its own.
//!
//! A page is drawn from the document. A worksheet's grid is not a page: it
//! scrolls, its panes are clipped, and its cells say where their text sits and
//! what happens when it does not fit. A module describes one frame of such a
//! surface as a [`ViewScene`] and sends its bytes ([`ViewScene::encode`]) to
//! the engine, which shapes the text and presents the frame on the GPU, or
//! draws it on the CPU.
//!
//! The scene says WHAT, the engine measures: a text box carries its box, its
//! alignment and its runs, never glyph positions. Coordinates are view units
//! from the surface's top-left corner, x right, y down; the presenter scales
//! them (zoom and device pixels). Colours are 8-bit sRGB with straight alpha.

mod hit;
mod place;
mod wire;

pub use wire::{ViewSceneError, VERSION};

/// An 8-bit sRGB colour with straight alpha.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Rgba(pub [u8; 4]);

impl Rgba {
    pub const BLACK: Rgba = Rgba([0, 0, 0, 255]);
    pub const WHITE: Rgba = Rgba([255, 255, 255, 255]);

    /// An opaque colour from `0xRRGGBB`.
    pub const fn rgb(hex: u32) -> Self {
        Rgba([(hex >> 16) as u8, (hex >> 8) as u8, hex as u8, 255])
    }

    pub const fn with_alpha(self, a: u8) -> Self {
        Rgba([self.0[0], self.0[1], self.0[2], a])
    }
}

/// A rectangle in view units.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct ViewRect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl ViewRect {
    pub const fn new(x: f32, y: f32, w: f32, h: f32) -> Self {
        Self { x, y, w, h }
    }

    pub fn right(&self) -> f32 {
        self.x + self.w
    }

    pub fn bottom(&self) -> f32 {
        self.y + self.h
    }
}

/// One segment of a path in view units.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum PathSeg {
    Move(f32, f32),
    Line(f32, f32),
    Cubic([f32; 6]),
    Close,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum LineCap {
    #[default]
    Butt,
    Round,
    Square,
}

/// The line of a [`ViewItem::Stroke`].
#[derive(Debug, Clone, PartialEq)]
pub struct StrokeStyle {
    pub width: f32,
    pub color: Rgba,
    /// On and off lengths; empty is a solid line. At most eight.
    pub dash: Vec<f32>,
    pub cap: LineCap,
}

impl StrokeStyle {
    pub fn solid(width: f32, color: Rgba) -> Self {
        Self {
            width,
            color,
            dash: Vec::new(),
            cap: LineCap::Butt,
        }
    }
}

/// A face the scene's runs name by its place in [`ViewScene::faces`].
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ViewFace {
    pub family: String,
    /// CSS scale, 1 to 1000.
    pub weight: u16,
    pub italic: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum HAlign {
    #[default]
    Left,
    Center,
    Right,
    /// Every line is as wide as the box, the room shared out between its
    /// words, but a paragraph's last one and the last one that shows, which
    /// are on the left.
    Justified,
    /// Every line is as wide as the box; one word is in the middle.
    Distributed,
    /// One line from the left, said again as often as it fits whole.
    Repeated,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum VAlign {
    Top,
    Middle,
    #[default]
    Bottom,
    /// The first line stands on the box's top edge: its letters are above it.
    Baseline,
    /// The lines are shared out from the top edge to the bottom one; a single
    /// one is at the top.
    Justified,
    /// The same, a single one in the middle.
    Distributed,
}

/// What a line wider than its box does.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum TooWide {
    /// It shows as far as the box's `ink` reaches.
    #[default]
    Clip,
    /// It may take the whole of `ink`. When that is not enough, `#` fill it.
    Hashes,
    /// As [`Self::Hashes`], but the number at these bytes of the first run
    /// first gives up decimals and then takes an exponent.
    Number { start: u32, end: u32 },
    /// It is set smaller, until it fits.
    Shrink,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Underline {
    #[default]
    None,
    Single,
    Double,
}

/// A piece of text in one face, size and colour. One without text makes its
/// line as high as its face.
#[derive(Debug, Clone, PartialEq)]
pub struct TextRun {
    /// Index into [`ViewScene::faces`].
    pub face: u16,
    pub size: f32,
    pub color: Rgba,
    pub underline: Underline,
    pub strikethrough: bool,
    /// How far the run sits above the line's baseline (a superscript), in
    /// view units.
    pub rise: f32,
    pub text: String,
}

/// Text set in a box. Lines break at `\n`, and at the box's width when
/// `wrap` is set; then those that would begin below the box are left out.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct TextBox {
    /// Where the text is aligned.
    pub rect: ViewRect,
    /// Where its ink may show: wider than `rect` when it may spill over
    /// empty neighbours.
    pub ink: ViewRect,
    pub h_align: HAlign,
    pub v_align: VAlign,
    pub wrap: bool,
    pub too_wide: TooWide,
    /// Degrees the text is turned counter-clockwise, -90 to 90. At 90 either
    /// way the box it takes up is aligned in `rect`. At any other angle the
    /// sides of `rect` lean with the text, from its bottom corners, and the
    /// text is aligned between them, as a spreadsheet slants a heading.
    pub turn: f32,
    /// Degrees the box is turned clockwise about the middle of `rect`, its
    /// text set in it first. Nothing cuts such a text off.
    pub spin: f32,
    /// What a TAB in a text of one run stands for: this character, as often
    /// as it takes to fill the box. What follows ends at the right edge.
    pub fill: Option<char>,
    pub runs: Vec<TextRun>,
}

/// Where a gradient's colours lie.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum GradientShape {
    Linear {
        from: (f32, f32),
        to: (f32, f32),
    },
    /// From the centre outwards.
    Radial {
        center: (f32, f32),
        radius: f32,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub struct Gradient {
    pub shape: GradientShape,
    /// Each colour and where it stands, 0 to 1; at least two.
    pub stops: Vec<(f32, Rgba)>,
}

/// What a [`ViewItem::FillShape`] is filled with.
#[derive(Debug, Clone, PartialEq)]
pub enum ShapeFill {
    Solid(Rgba),
    Gradient(Gradient),
}

/// Marks that repeat in both directions. Nothing is drawn between them.
#[derive(Debug, Clone, PartialEq)]
pub struct Pattern {
    /// The tile that repeats, in view units; above 0.
    pub size: (f32, f32),
    /// Where a tile starts.
    pub origin: (f32, f32),
    /// What a tile shows, from its corner, filled by the non-zero rule.
    pub marks: Vec<PathSeg>,
    pub color: Rgba,
}

/// A picture in a box.
#[derive(Debug, Clone, PartialEq)]
pub struct ViewPicture {
    /// What the surface was given it under.
    pub key: String,
    pub dest: ViewRect,
    /// The part of it that fills `dest`, as fractions of its width and
    /// height; all of it without.
    pub src: Option<ViewRect>,
    /// It keeps its proportions, in the middle of `dest`.
    pub contain: bool,
    /// Degrees it is turned clockwise about the middle of `dest`, after it
    /// was mirrored from left to right and from top to bottom.
    pub spin: f32,
    pub flip: (bool, bool),
    /// 0 to 1.
    pub opacity: f32,
    /// The engine's filter stack for it, as JSON; none when empty.
    pub filters: String,
}

impl ViewPicture {
    /// The picture as it is, all of it stretched over `dest`.
    pub fn new(key: impl Into<String>, dest: ViewRect) -> Self {
        Self {
            key: key.into(),
            dest,
            src: None,
            contain: false,
            spin: 0.0,
            flip: (false, false),
            opacity: 1.0,
            filters: String::new(),
        }
    }
}

/// One drawable, in paint order.
#[derive(Debug, Clone, PartialEq)]
pub enum ViewItem {
    /// What follows shows only inside the rectangle (and every clip around
    /// it) until the matching [`ViewItem::PopClip`].
    PushClip(ViewRect),
    PopClip,
    FillRect(ViewRect, Rgba),
    /// Filled by the non-zero rule.
    FillPath(Vec<PathSeg>, Rgba),
    FillGradient(Vec<PathSeg>, Gradient),
    FillPattern(Vec<PathSeg>, Pattern),
    /// Filled by the even-odd rule: a contour inside another is a hole.
    FillShape(Vec<PathSeg>, ShapeFill),
    Stroke(Vec<PathSeg>, StrokeStyle),
    /// Straight lines text goes over: an upright one is left out where it
    /// would cross the text of the next text boxes, up to the first item
    /// after them, as high as the `ink` of each.
    Rules(Vec<PathSeg>, StrokeStyle),
    Text(TextBox),
    Image(ViewPicture),
}

/// One frame of a surface.
#[derive(Debug, Clone, PartialEq)]
pub struct ViewScene {
    pub width: f32,
    pub height: f32,
    pub background: Rgba,
    pub faces: Vec<ViewFace>,
    pub items: Vec<ViewItem>,
}

impl ViewScene {
    pub fn new(width: f32, height: f32, background: Rgba) -> Self {
        Self {
            width,
            height,
            background,
            faces: Vec::new(),
            items: Vec::new(),
        }
    }

    /// The index of a face, added when the scene does not have it.
    pub fn face(&mut self, family: &str, weight: u16, italic: bool) -> u16 {
        let at = self
            .faces
            .iter()
            .position(|f| f.family == family && f.weight == weight && f.italic == italic);
        at.unwrap_or_else(|| {
            self.faces.push(ViewFace {
                family: family.to_string(),
                weight,
                italic,
            });
            self.faces.len() - 1
        }) as u16
    }
}
