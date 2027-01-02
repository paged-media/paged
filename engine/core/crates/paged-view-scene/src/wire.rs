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

//! The binary form of a [`ViewScene`]: little-endian, no padding.
//!
//! `"PVSC"` and the version of this format, the surface's size and
//! background, the faces, then the items, each a tag byte and its fields. The
//! reader takes bytes from another wasm module, which may be of another build:
//! it refuses other versions, checks every length against what is left,
//! refuses numbers that are not finite, and refuses clips that do not pair up.

use crate::{
    Gradient, GradientShape, HAlign, LineCap, PathSeg, Pattern, Rgba, ShapeFill, StrokeStyle,
    TextBox, TextRun, TooWide, Underline, VAlign, ViewFace, ViewItem, ViewPicture, ViewRect,
    ViewScene,
};

const MAGIC: &[u8; 4] = b"PVSC";
/// The version of the bytes: one more with every change to what is written.
pub const VERSION: u16 = 3;
/// How the first version, which said no number, started.
const FIRST: &[u8; 4] = b"PVS1";
/// The most on and off lengths a dash has (the engine's own limit).
const MAX_DASH: usize = 8;
/// The deepest clips may nest.
const MAX_CLIPS: usize = 64;

/// Why bytes are not a view scene.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ViewSceneError {
    /// The bytes do not start as a view scene does.
    NotAViewScene,
    /// They are of another version than [`VERSION`].
    OtherVersion(u16),
    /// They end before the scene does.
    Truncated,
    /// Bytes are left after the scene.
    TrailingBytes,
    /// A tag, a face index or a text that cannot be; the byte offset.
    Invalid(usize),
    /// A number that is not finite; the byte offset.
    NotFinite(usize),
    /// A clip is popped that was not pushed, or stays open.
    UnbalancedClip,
}

impl std::fmt::Display for ViewSceneError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotAViewScene => f.write_str("not a view scene"),
            Self::OtherVersion(found) => write!(
                f,
                "the view scene has format {found} and this engine reads format {VERSION}: \
                 the module and the engine are of different builds"
            ),
            Self::Truncated => f.write_str("the view scene is cut short"),
            Self::TrailingBytes => f.write_str("bytes after the view scene"),
            Self::Invalid(at) => write!(f, "invalid view scene at byte {at}"),
            Self::NotFinite(at) => write!(f, "a number that is not finite at byte {at}"),
            Self::UnbalancedClip => f.write_str("a clip of the view scene has no pair"),
        }
    }
}

impl std::error::Error for ViewSceneError {}

mod tag {
    pub const PUSH_CLIP: u8 = 1;
    pub const POP_CLIP: u8 = 2;
    pub const FILL_RECT: u8 = 3;
    pub const FILL_PATH: u8 = 4;
    pub const STROKE: u8 = 5;
    pub const TEXT: u8 = 6;
    pub const IMAGE: u8 = 7;
    pub const FILL_GRADIENT: u8 = 8;
    pub const FILL_PATTERN: u8 = 9;
    pub const FILL_SHAPE: u8 = 10;
    pub const RULES: u8 = 11;

    pub const MOVE: u8 = 0;
    pub const LINE: u8 = 1;
    pub const CUBIC: u8 = 2;
    pub const CLOSE: u8 = 3;

    pub const CLIP: u8 = 0;
    pub const HASHES: u8 = 1;
    pub const NUMBER: u8 = 2;
    pub const SHRINK: u8 = 3;

    pub const LINEAR: u8 = 0;
    pub const RADIAL: u8 = 1;
}

struct Writer(Vec<u8>);

impl Writer {
    fn u8(&mut self, v: u8) {
        self.0.push(v);
    }
    fn u16(&mut self, v: u16) {
        self.0.extend_from_slice(&v.to_le_bytes());
    }
    fn u32(&mut self, v: u32) {
        self.0.extend_from_slice(&v.to_le_bytes());
    }
    fn f32(&mut self, v: f32) {
        self.0.extend_from_slice(&v.to_le_bytes());
    }
    fn rgba(&mut self, v: Rgba) {
        self.0.extend_from_slice(&v.0);
    }
    fn rect(&mut self, r: ViewRect) {
        for v in [r.x, r.y, r.w, r.h] {
            self.f32(v);
        }
    }
    fn text(&mut self, s: &str) {
        self.u32(s.len() as u32);
        self.0.extend_from_slice(s.as_bytes());
    }
    fn path(&mut self, path: &[PathSeg]) {
        self.u32(path.len() as u32);
        for seg in path {
            match seg {
                PathSeg::Move(x, y) => {
                    self.u8(tag::MOVE);
                    self.f32(*x);
                    self.f32(*y);
                }
                PathSeg::Line(x, y) => {
                    self.u8(tag::LINE);
                    self.f32(*x);
                    self.f32(*y);
                }
                PathSeg::Cubic(c) => {
                    self.u8(tag::CUBIC);
                    c.iter().for_each(|v| self.f32(*v));
                }
                PathSeg::Close => self.u8(tag::CLOSE),
            }
        }
    }
    fn gradient(&mut self, gradient: &Gradient) {
        let (tag, points) = match gradient.shape {
            GradientShape::Linear { from, to } => (tag::LINEAR, [from.0, from.1, to.0, to.1]),
            GradientShape::Radial { center, radius } => {
                (tag::RADIAL, [center.0, center.1, radius, 0.0])
            }
        };
        self.u8(tag);
        points.iter().for_each(|v| self.f32(*v));
        self.u32(gradient.stops.len() as u32);
        for (at, color) in &gradient.stops {
            self.f32(*at);
            self.rgba(*color);
        }
    }
    fn item(&mut self, item: &ViewItem) {
        match item {
            ViewItem::PushClip(r) => {
                self.u8(tag::PUSH_CLIP);
                self.rect(*r);
            }
            ViewItem::PopClip => self.u8(tag::POP_CLIP),
            ViewItem::FillRect(r, color) => {
                self.u8(tag::FILL_RECT);
                self.rect(*r);
                self.rgba(*color);
            }
            ViewItem::FillPath(path, color) => {
                self.u8(tag::FILL_PATH);
                self.path(path);
                self.rgba(*color);
            }
            ViewItem::FillGradient(path, gradient) => {
                self.u8(tag::FILL_GRADIENT);
                self.path(path);
                self.gradient(gradient);
            }
            ViewItem::FillShape(path, fill) => {
                self.u8(tag::FILL_SHAPE);
                self.path(path);
                self.u8(u8::from(matches!(fill, ShapeFill::Gradient(_))));
                match fill {
                    ShapeFill::Solid(color) => self.rgba(*color),
                    ShapeFill::Gradient(gradient) => self.gradient(gradient),
                }
            }
            ViewItem::FillPattern(path, pattern) => {
                self.u8(tag::FILL_PATTERN);
                self.path(path);
                let (size, origin) = (pattern.size, pattern.origin);
                for v in [size.0, size.1, origin.0, origin.1] {
                    self.f32(v);
                }
                self.path(&pattern.marks);
                self.rgba(pattern.color);
            }
            ViewItem::Stroke(path, style) | ViewItem::Rules(path, style) => {
                self.u8(match item {
                    ViewItem::Rules(..) => tag::RULES,
                    _ => tag::STROKE,
                });
                self.path(path);
                self.f32(style.width);
                self.rgba(style.color);
                self.u8(style.cap as u8);
                let dash = &style.dash[..style.dash.len().min(MAX_DASH)];
                self.u8(dash.len() as u8);
                dash.iter().for_each(|v| self.f32(*v));
            }
            ViewItem::Text(t) => {
                self.u8(tag::TEXT);
                self.rect(t.rect);
                self.rect(t.ink);
                self.u8(t.h_align as u8);
                self.u8(t.v_align as u8);
                self.u8(u8::from(t.wrap));
                match t.too_wide {
                    TooWide::Clip => self.u8(tag::CLIP),
                    TooWide::Hashes => self.u8(tag::HASHES),
                    TooWide::Number { start, end } => {
                        self.u8(tag::NUMBER);
                        self.u32(start);
                        self.u32(end);
                    }
                    TooWide::Shrink => self.u8(tag::SHRINK),
                }
                self.f32(t.turn);
                self.f32(t.spin);
                self.u32(t.fill.map_or(0, u32::from));
                self.u16(t.runs.len().min(u16::MAX as usize) as u16);
                for run in t.runs.iter().take(u16::MAX as usize) {
                    self.u16(run.face);
                    self.f32(run.size);
                    self.rgba(run.color);
                    self.u8(run.underline as u8);
                    self.u8(u8::from(run.strikethrough));
                    self.f32(run.rise);
                    self.text(&run.text);
                }
            }
            ViewItem::Image(p) => {
                self.u8(tag::IMAGE);
                self.text(&p.key);
                self.rect(p.dest);
                self.u8(u8::from(p.src.is_some()));
                if let Some(src) = p.src {
                    self.rect(src);
                }
                self.u8(u8::from(p.contain));
                self.f32(p.spin);
                self.u8(u8::from(p.flip.0));
                self.u8(u8::from(p.flip.1));
                self.f32(p.opacity);
                self.text(&p.filters);
            }
        }
    }
}

struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

type Read<T> = Result<T, ViewSceneError>;

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Read<&'a [u8]> {
        let end = self.at.checked_add(n).ok_or(ViewSceneError::Truncated)?;
        let out = self
            .bytes
            .get(self.at..end)
            .ok_or(ViewSceneError::Truncated)?;
        self.at = end;
        Ok(out)
    }
    fn array<const N: usize>(&mut self) -> Read<[u8; N]> {
        let mut out = [0; N];
        out.copy_from_slice(self.take(N)?);
        Ok(out)
    }
    fn u8(&mut self) -> Read<u8> {
        Ok(self.array::<1>()?[0])
    }
    fn u16(&mut self) -> Read<u16> {
        Ok(u16::from_le_bytes(self.array()?))
    }
    fn u32(&mut self) -> Read<u32> {
        Ok(u32::from_le_bytes(self.array()?))
    }
    fn f32(&mut self) -> Read<f32> {
        let at = self.at;
        let v = f32::from_le_bytes(self.array()?);
        match v.is_finite() {
            true => Ok(v),
            false => Err(ViewSceneError::NotFinite(at)),
        }
    }
    fn rgba(&mut self) -> Read<Rgba> {
        Ok(Rgba(self.array()?))
    }
    fn rect(&mut self) -> Read<ViewRect> {
        Ok(ViewRect::new(
            self.f32()?,
            self.f32()?,
            self.f32()?,
            self.f32()?,
        ))
    }
    fn flag(&mut self) -> Read<bool> {
        self.one_of(&[false, true])
    }
    /// A byte that is an index into `values`.
    fn one_of<T: Copy>(&mut self, values: &[T]) -> Read<T> {
        let at = self.at;
        values
            .get(self.u8()? as usize)
            .copied()
            .ok_or(ViewSceneError::Invalid(at))
    }
    fn text(&mut self) -> Read<String> {
        let len = self.u32()? as usize;
        let at = self.at;
        std::str::from_utf8(self.take(len)?)
            .map(str::to_string)
            .map_err(|_| ViewSceneError::Invalid(at))
    }
    /// A count of things that take at least `least` bytes each: one the
    /// bytes left cannot hold is refused before anything is allocated.
    fn count(&mut self, least: usize) -> Read<usize> {
        let n = self.u32()? as usize;
        match n <= (self.bytes.len() - self.at) / least {
            true => Ok(n),
            false => Err(ViewSceneError::Truncated),
        }
    }
    fn path(&mut self) -> Read<Vec<PathSeg>> {
        let n = self.count(1)?;
        let mut out = Vec::with_capacity(n);
        for _ in 0..n {
            let at = self.at;
            out.push(match self.u8()? {
                tag::MOVE => PathSeg::Move(self.f32()?, self.f32()?),
                tag::LINE => PathSeg::Line(self.f32()?, self.f32()?),
                tag::CUBIC => {
                    let mut c = [0.0; 6];
                    for v in &mut c {
                        *v = self.f32()?;
                    }
                    PathSeg::Cubic(c)
                }
                tag::CLOSE => PathSeg::Close,
                _ => return Err(ViewSceneError::Invalid(at)),
            });
        }
        Ok(out)
    }
    fn gradient(&mut self) -> Read<Gradient> {
        let at = self.at;
        let tag = self.u8()?;
        let [a, b, c, d] = [self.f32()?, self.f32()?, self.f32()?, self.f32()?];
        let shape = match tag {
            tag::LINEAR => GradientShape::Linear {
                from: (a, b),
                to: (c, d),
            },
            tag::RADIAL => GradientShape::Radial {
                center: (a, b),
                radius: c,
            },
            _ => return Err(ViewSceneError::Invalid(at)),
        };
        let n = self.count(8)?;
        let stops = (0..n).map(|_| Ok((self.f32()?, self.rgba()?)));
        Ok(Gradient {
            shape,
            stops: stops.collect::<Read<_>>()?,
        })
    }
    fn pattern(&mut self) -> Read<Pattern> {
        let at = self.at;
        let size = (self.f32()?, self.f32()?);
        if size.0 <= 0.0 || size.1 <= 0.0 {
            return Err(ViewSceneError::Invalid(at));
        }
        Ok(Pattern {
            size,
            origin: (self.f32()?, self.f32()?),
            marks: self.path()?,
            color: self.rgba()?,
        })
    }
    fn too_wide(&mut self) -> Read<TooWide> {
        let at = self.at;
        Ok(match self.u8()? {
            tag::CLIP => TooWide::Clip,
            tag::HASHES => TooWide::Hashes,
            tag::NUMBER => TooWide::Number {
                start: self.u32()?,
                end: self.u32()?,
            },
            tag::SHRINK => TooWide::Shrink,
            _ => return Err(ViewSceneError::Invalid(at)),
        })
    }
    fn stroke(&mut self) -> Read<StrokeStyle> {
        let width = self.f32()?;
        let color = self.rgba()?;
        let cap = self.one_of(&[LineCap::Butt, LineCap::Round, LineCap::Square])?;
        let at = self.at;
        let n = self.u8()? as usize;
        if n > MAX_DASH {
            return Err(ViewSceneError::Invalid(at));
        }
        let dash = (0..n).map(|_| self.f32()).collect::<Read<_>>()?;
        Ok(StrokeStyle {
            width,
            color,
            dash,
            cap,
        })
    }
    fn run(&mut self, faces: usize) -> Read<TextRun> {
        let at = self.at;
        let face = self.u16()?;
        if face as usize >= faces {
            return Err(ViewSceneError::Invalid(at));
        }
        Ok(TextRun {
            face,
            size: self.f32()?,
            color: self.rgba()?,
            underline: self.one_of(&[Underline::None, Underline::Single, Underline::Double])?,
            strikethrough: self.flag()?,
            rise: self.f32()?,
            text: self.text()?,
        })
    }
    fn item(&mut self, faces: usize) -> Read<ViewItem> {
        let at = self.at;
        Ok(match self.u8()? {
            tag::PUSH_CLIP => ViewItem::PushClip(self.rect()?),
            tag::POP_CLIP => ViewItem::PopClip,
            tag::FILL_RECT => ViewItem::FillRect(self.rect()?, self.rgba()?),
            tag::FILL_PATH => ViewItem::FillPath(self.path()?, self.rgba()?),
            tag::FILL_GRADIENT => ViewItem::FillGradient(self.path()?, self.gradient()?),
            tag::FILL_PATTERN => ViewItem::FillPattern(self.path()?, self.pattern()?),
            tag::FILL_SHAPE => {
                let path = self.path()?;
                let fill = match self.flag()? {
                    false => ShapeFill::Solid(self.rgba()?),
                    true => ShapeFill::Gradient(self.gradient()?),
                };
                ViewItem::FillShape(path, fill)
            }
            tag::STROKE => ViewItem::Stroke(self.path()?, self.stroke()?),
            tag::RULES => ViewItem::Rules(self.path()?, self.stroke()?),
            tag::TEXT => ViewItem::Text(TextBox {
                rect: self.rect()?,
                ink: self.rect()?,
                h_align: self.one_of(&[
                    HAlign::Left,
                    HAlign::Center,
                    HAlign::Right,
                    HAlign::Justified,
                    HAlign::Distributed,
                    HAlign::Repeated,
                ])?,
                v_align: self.one_of(&[
                    VAlign::Top,
                    VAlign::Middle,
                    VAlign::Bottom,
                    VAlign::Baseline,
                    VAlign::Justified,
                    VAlign::Distributed,
                ])?,
                wrap: self.flag()?,
                too_wide: self.too_wide()?,
                turn: self.f32()?,
                spin: self.f32()?,
                fill: {
                    let at = self.at;
                    match self.u32()? {
                        0 => None,
                        c => Some(char::from_u32(c).ok_or(ViewSceneError::Invalid(at))?),
                    }
                },
                runs: {
                    let n = self.u16()? as usize;
                    (0..n).map(|_| self.run(faces)).collect::<Read<_>>()?
                },
            }),
            tag::IMAGE => ViewItem::Image(ViewPicture {
                key: self.text()?,
                dest: self.rect()?,
                src: match self.flag()? {
                    true => Some(self.rect()?),
                    false => None,
                },
                contain: self.flag()?,
                spin: self.f32()?,
                flip: (self.flag()?, self.flag()?),
                opacity: self.f32()?,
                filters: self.text()?,
            }),
            _ => return Err(ViewSceneError::Invalid(at)),
        })
    }
}

impl ViewScene {
    pub fn encode(&self) -> Vec<u8> {
        let mut w = Writer(Vec::with_capacity(64 + self.items.len() * 64));
        w.0.extend_from_slice(MAGIC);
        w.u16(VERSION);
        w.f32(self.width);
        w.f32(self.height);
        w.rgba(self.background);
        w.u32(self.faces.len() as u32);
        for face in &self.faces {
            w.u16(face.weight);
            w.u8(u8::from(face.italic));
            w.text(&face.family);
        }
        w.u32(self.items.len() as u32);
        for item in &self.items {
            w.item(item);
        }
        w.0
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, ViewSceneError> {
        let mut r = Reader { bytes, at: 0 };
        let version = match &r.array()? {
            MAGIC => r.u16()?,
            FIRST => 1,
            _ => return Err(ViewSceneError::NotAViewScene),
        };
        if version != VERSION {
            return Err(ViewSceneError::OtherVersion(version));
        }
        let (width, height, background) = (r.f32()?, r.f32()?, r.rgba()?);
        let n = r.count(7)?;
        let mut faces = Vec::with_capacity(n);
        for _ in 0..n {
            faces.push(ViewFace {
                weight: r.u16()?,
                italic: r.flag()?,
                family: r.text()?,
            });
        }
        let n = r.count(1)?;
        let mut items = Vec::with_capacity(n);
        let mut clips = 0usize;
        for _ in 0..n {
            let item = r.item(faces.len())?;
            match item {
                ViewItem::PushClip(_) => clips += 1,
                ViewItem::PopClip => {
                    clips = clips.checked_sub(1).ok_or(ViewSceneError::UnbalancedClip)?;
                }
                _ => {}
            }
            if clips > MAX_CLIPS {
                return Err(ViewSceneError::UnbalancedClip);
            }
            items.push(item);
        }
        if clips != 0 {
            return Err(ViewSceneError::UnbalancedClip);
        }
        if r.at != bytes.len() {
            return Err(ViewSceneError::TrailingBytes);
        }
        Ok(Self {
            width,
            height,
            background,
            faces,
            items,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn every_item() -> ViewScene {
        let mut s = ViewScene::new(800.0, 600.0, Rgba::WHITE);
        let body = s.face("Calibri", 400, false);
        let bold = s.face("Calibri", 700, true);
        assert_eq!(s.face("Calibri", 400, false), body);
        let run = |face, text: &str| TextRun {
            face,
            size: 11.0,
            color: Rgba::BLACK,
            underline: Underline::Double,
            strikethrough: true,
            rise: 2.5,
            text: text.to_string(),
        };
        let path = vec![
            PathSeg::Move(0.0, 0.0),
            PathSeg::Line(4.0, 0.5),
            PathSeg::Cubic([1.0, 2.0, 3.0, 4.0, 5.0, 6.0]),
            PathSeg::Close,
        ];
        let rect = ViewRect::new(1.0, 2.0, 30.0, 15.0);
        s.items = vec![
            ViewItem::PushClip(rect),
            ViewItem::FillRect(rect, Rgba::rgb(0xD9E1F2).with_alpha(128)),
            ViewItem::FillPath(path.clone(), Rgba::rgb(0x217346)),
            ViewItem::Stroke(
                path.clone(),
                StrokeStyle {
                    width: 0.75,
                    color: Rgba::BLACK,
                    dash: vec![3.0, 1.0],
                    cap: LineCap::Square,
                },
            ),
            ViewItem::Text(TextBox {
                rect,
                ink: ViewRect::new(1.0, 2.0, 90.0, 15.0),
                h_align: HAlign::Right,
                v_align: VAlign::Middle,
                wrap: true,
                too_wide: TooWide::Number { start: 9, end: 13 },
                turn: -45.0,
                spin: 30.0,
                fill: Some('€'),
                runs: vec![run(body, "Umsätze 2027 €"), run(bold, "")],
            }),
            ViewItem::Rules(path.clone(), StrokeStyle::solid(0.5, Rgba::BLACK)),
            ViewItem::Text(TextBox {
                too_wide: TooWide::Shrink,
                v_align: VAlign::Baseline,
                ..Default::default()
            }),
            ViewItem::Text(TextBox {
                h_align: HAlign::Repeated,
                v_align: VAlign::Distributed,
                ..Default::default()
            }),
            ViewItem::FillGradient(
                path.clone(),
                Gradient {
                    shape: GradientShape::Linear {
                        from: (0.0, 1.0),
                        to: (4.0, 2.0),
                    },
                    stops: vec![(0.0, Rgba::BLACK), (0.5, Rgba::WHITE), (1.0, Rgba::BLACK)],
                },
            ),
            ViewItem::FillPattern(
                path.clone(),
                Pattern {
                    size: (6.0, 3.0),
                    origin: (1.5, -2.0),
                    marks: path.clone(),
                    color: Rgba::BLACK,
                },
            ),
            ViewItem::FillShape(path.clone(), ShapeFill::Solid(Rgba::BLACK)),
            ViewItem::FillShape(
                path.clone(),
                ShapeFill::Gradient(Gradient {
                    shape: GradientShape::Linear {
                        from: (0.0, 0.0),
                        to: (1.0, 1.0),
                    },
                    stops: vec![(0.0, Rgba::BLACK), (1.0, Rgba::WHITE)],
                }),
            ),
            ViewItem::FillGradient(
                path,
                Gradient {
                    shape: GradientShape::Radial {
                        center: (2.0, 1.0),
                        radius: 3.0,
                    },
                    stops: vec![(0.0, Rgba::WHITE), (1.0, Rgba::BLACK)],
                },
            ),
            ViewItem::Image(ViewPicture::new("xl/media/image1.png", rect)),
            ViewItem::Image(ViewPicture {
                src: Some(ViewRect::new(0.25, 0.0, 0.5, 1.0)),
                contain: true,
                spin: 90.0,
                flip: (true, false),
                opacity: 0.5,
                filters: r#"[{"op":"invert"}]"#.to_string(),
                ..ViewPicture::new("image2", rect)
            }),
            ViewItem::PopClip,
        ];
        s
    }

    #[test]
    fn a_scene_comes_back_as_it_was() {
        let scene = every_item();
        assert_eq!(ViewScene::decode(&scene.encode()), Ok(scene));
    }

    /// When this fails, the bytes are others: raise [`VERSION`] and take the
    /// new numbers.
    #[test]
    fn the_bytes_of_a_version_stay() {
        let bytes = every_item().encode();
        let sum = bytes.iter().fold(0xcbf2_9ce4_8422_2325u64, |h, b| {
            (h ^ u64::from(*b)).wrapping_mul(0x100_0000_01b3)
        });
        assert_eq!(
            (VERSION, bytes.len(), sum),
            (3, 1060, 3_464_619_734_037_888_725)
        );
    }

    #[test]
    fn a_scene_of_another_build_says_so() {
        let bytes = every_item().encode();
        let mut later = bytes.clone();
        later[4] = 9;
        let e = ViewScene::decode(&later).unwrap_err();
        assert_eq!(e, ViewSceneError::OtherVersion(9));
        assert!(e.to_string().contains("format 9") && e.to_string().contains("format 3"));
        let first = [FIRST.as_slice(), &bytes[6..]].concat();
        let e = ViewScene::decode(&first).unwrap_err();
        assert_eq!(e, ViewSceneError::OtherVersion(1));
        let other = ViewScene::decode(b"<svg></svg>");
        assert_eq!(other, Err(ViewSceneError::NotAViewScene));
    }

    #[test]
    fn a_scene_cut_short_anywhere_is_refused() {
        let bytes = every_item().encode();
        for end in 0..bytes.len() {
            assert!(ViewScene::decode(&bytes[..end]).is_err(), "cut at {end}");
        }
        let mut more = bytes;
        more.push(0);
        assert_eq!(ViewScene::decode(&more), Err(ViewSceneError::TrailingBytes));
    }

    #[test]
    fn no_flipped_byte_panics_or_allocates_more_than_the_bytes_hold() {
        let bytes = every_item().encode();
        for at in 0..bytes.len() {
            for flip in [0x01, 0x80, 0xFF] {
                let mut b = bytes.clone();
                b[at] ^= flip;
                let _ = ViewScene::decode(&b);
            }
        }
    }

    #[test]
    fn clips_pair_up() {
        let mut s = ViewScene::new(1.0, 1.0, Rgba::WHITE);
        s.items = vec![ViewItem::PopClip];
        assert_eq!(
            ViewScene::decode(&s.encode()),
            Err(ViewSceneError::UnbalancedClip)
        );
        s.items = vec![ViewItem::PushClip(ViewRect::default())];
        assert_eq!(
            ViewScene::decode(&s.encode()),
            Err(ViewSceneError::UnbalancedClip)
        );
    }

    #[test]
    fn a_number_that_is_not_finite_is_refused() {
        let s = ViewScene::new(f32::NAN, 1.0, Rgba::WHITE);
        assert_eq!(
            ViewScene::decode(&s.encode()),
            Err(ViewSceneError::NotFinite(6))
        );
    }
}
