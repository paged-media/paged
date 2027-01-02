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

//! A scene drawn inside another: a chart is drawn once, in a box of its own,
//! and every frame places it where the sheet has it.

use crate::{Gradient, GradientShape, PathSeg, ShapeFill, ViewItem, ViewRect, ViewScene};

impl ViewScene {
    /// Draw `drawing` with its corner at `(x, y)`. Its size and background
    /// are not looked at.
    pub fn place(&mut self, drawing: &ViewScene, at: (f32, f32)) {
        self.place_scaled(drawing, at, 1.0);
    }

    /// [`Self::place`] with all of `drawing` `scale` times as large, its text
    /// and its lines too.
    pub fn place_scaled(&mut self, drawing: &ViewScene, (x, y): (f32, f32), scale: f32) {
        let faces: Vec<u16> = drawing
            .faces
            .iter()
            .map(|f| self.face(&f.family, f.weight, f.italic))
            .collect();
        let to = Placed { x, y, scale };
        self.items.reserve(drawing.items.len());
        for item in &drawing.items {
            let mut item = item.clone();
            to.item(&mut item);
            if let ViewItem::Text(text) = &mut item {
                for run in &mut text.runs {
                    run.face = faces.get(run.face as usize).copied().unwrap_or(0);
                }
            }
            self.items.push(item);
        }
    }
}

/// Where a drawing goes: made `scale` times as large, then moved.
struct Placed {
    x: f32,
    y: f32,
    scale: f32,
}

impl Placed {
    fn point(&self, (x, y): &mut (f32, f32)) {
        (*x, *y) = (*x * self.scale + self.x, *y * self.scale + self.y);
    }

    fn rect(&self, r: &mut ViewRect) {
        let k = self.scale;
        *r = ViewRect::new(r.x * k + self.x, r.y * k + self.y, r.w * k, r.h * k);
    }

    fn path(&self, path: &mut [PathSeg]) {
        let at = |x: &mut f32, y: &mut f32| {
            (*x, *y) = (*x * self.scale + self.x, *y * self.scale + self.y);
        };
        for seg in path {
            match seg {
                PathSeg::Move(x, y) | PathSeg::Line(x, y) => at(x, y),
                PathSeg::Cubic(c) => {
                    for [x, y] in c.as_chunks_mut::<2>().0 {
                        at(x, y);
                    }
                }
                PathSeg::Close => {}
            }
        }
    }

    fn gradient(&self, gradient: &mut Gradient) {
        match &mut gradient.shape {
            GradientShape::Linear { from, to } => {
                self.point(from);
                self.point(to);
            }
            GradientShape::Radial { center, radius } => {
                self.point(center);
                *radius *= self.scale;
            }
        }
    }

    fn item(&self, item: &mut ViewItem) {
        let k = self.scale;
        match item {
            ViewItem::PushClip(r) | ViewItem::FillRect(r, _) => self.rect(r),
            ViewItem::PopClip => {}
            ViewItem::FillPath(p, _) => self.path(p),
            ViewItem::Stroke(p, style) | ViewItem::Rules(p, style) => {
                self.path(p);
                style.width *= k;
                style.dash.iter_mut().for_each(|d| *d *= k);
            }
            ViewItem::FillGradient(p, g) => {
                self.path(p);
                self.gradient(g);
            }
            ViewItem::FillShape(p, fill) => {
                self.path(p);
                if let ShapeFill::Gradient(g) = fill {
                    self.gradient(g);
                }
            }
            ViewItem::FillPattern(p, pattern) => {
                self.path(p);
                self.point(&mut pattern.origin);
                pattern.size = (pattern.size.0 * k, pattern.size.1 * k);
                // A tile's marks are from its own corner.
                let tile = Placed {
                    x: 0.0,
                    y: 0.0,
                    scale: k,
                };
                tile.path(&mut pattern.marks);
            }
            ViewItem::Text(text) => {
                self.rect(&mut text.rect);
                self.rect(&mut text.ink);
                for run in &mut text.runs {
                    run.size *= k;
                    run.rise *= k;
                }
            }
            ViewItem::Image(picture) => self.rect(&mut picture.dest),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Gradient, Pattern, Rgba, StrokeStyle, TextBox, TextRun, Underline, ViewPicture};

    #[test]
    fn a_placed_scene_has_every_item_moved_and_its_own_faces() {
        let mut chart = ViewScene::new(40.0, 20.0, Rgba::WHITE);
        let face = chart.face("Inter", 700, false);
        let rect = ViewRect::new(1.0, 2.0, 3.0, 4.0);
        let path = vec![PathSeg::Move(0.0, 0.0), PathSeg::Cubic([1.0; 6])];
        let stops = vec![(0.0, Rgba::BLACK), (1.0, Rgba::WHITE)];
        chart.items = vec![
            ViewItem::FillRect(rect, Rgba::BLACK),
            ViewItem::FillGradient(
                path,
                Gradient {
                    shape: GradientShape::Radial {
                        center: (5.0, 5.0),
                        radius: 2.0,
                    },
                    stops: stops.clone(),
                },
            ),
            ViewItem::Text(TextBox {
                rect,
                ink: rect,
                runs: vec![TextRun {
                    face,
                    size: 9.0,
                    color: Rgba::BLACK,
                    underline: Underline::None,
                    strikethrough: false,
                    rise: 0.0,
                    text: "Q1".into(),
                }],
                ..Default::default()
            }),
            ViewItem::Image(ViewPicture::new("a", rect)),
        ];
        let mut sheet = ViewScene::new(400.0, 200.0, Rgba::WHITE);
        sheet.face("Calibri", 400, false);
        sheet.place(&chart, (100.0, 50.0));
        sheet.place(&chart, (0.0, 0.0));
        assert_eq!(sheet.faces.len(), 2);
        assert_eq!(sheet.items.len(), 8);
        let moved = ViewRect::new(101.0, 52.0, 3.0, 4.0);
        assert_eq!(sheet.items[0], ViewItem::FillRect(moved, Rgba::BLACK));
        assert_eq!(
            sheet.items[1],
            ViewItem::FillGradient(
                vec![
                    PathSeg::Move(100.0, 50.0),
                    PathSeg::Cubic([101.0, 51.0, 101.0, 51.0, 101.0, 51.0]),
                ],
                Gradient {
                    shape: GradientShape::Radial {
                        center: (105.0, 55.0),
                        radius: 2.0,
                    },
                    stops,
                },
            )
        );
        let ViewItem::Text(text) = &sheet.items[2] else {
            panic!("a text");
        };
        assert_eq!((text.rect, text.ink, text.runs[0].face), (moved, moved, 1));
        assert_eq!(
            sheet.items[3],
            ViewItem::Image(ViewPicture::new("a", moved))
        );
        assert_eq!(sheet.items[4], chart.items[0]);
    }

    #[test]
    fn a_scene_placed_smaller_has_everything_smaller() {
        let mut page = ViewScene::new(40.0, 20.0, Rgba::WHITE);
        let face = page.face("Inter", 400, false);
        let rect = ViewRect::new(10.0, 20.0, 30.0, 40.0);
        let path = vec![PathSeg::Move(2.0, 4.0), PathSeg::Close];
        page.items = vec![
            ViewItem::Stroke(
                path.clone(),
                StrokeStyle {
                    dash: vec![4.0, 2.0],
                    ..StrokeStyle::solid(1.0, Rgba::BLACK)
                },
            ),
            ViewItem::FillPattern(
                path.clone(),
                Pattern {
                    size: (6.0, 4.0),
                    origin: (2.0, 2.0),
                    marks: path,
                    color: Rgba::BLACK,
                },
            ),
            ViewItem::Text(TextBox {
                rect,
                ink: rect,
                runs: vec![TextRun {
                    face,
                    size: 10.0,
                    color: Rgba::BLACK,
                    underline: Underline::None,
                    strikethrough: false,
                    rise: 3.0,
                    text: "x".into(),
                }],
                ..Default::default()
            }),
        ];
        let mut out = ViewScene::new(400.0, 200.0, Rgba::WHITE);
        out.place_scaled(&page, (100.0, 50.0), 0.5);
        let ViewItem::Stroke(line, style) = &out.items[0] else {
            panic!("a line");
        };
        assert_eq!(line[0], PathSeg::Move(101.0, 52.0));
        assert_eq!((style.width, &style.dash[..]), (0.5, &[2.0, 1.0][..]));
        let ViewItem::FillPattern(_, pattern) = &out.items[1] else {
            panic!("a pattern");
        };
        assert_eq!((pattern.size, pattern.origin), ((3.0, 2.0), (101.0, 51.0)));
        assert_eq!(pattern.marks[0], PathSeg::Move(1.0, 2.0));
        let ViewItem::Text(text) = &out.items[2] else {
            panic!("a text");
        };
        assert_eq!(text.rect, ViewRect::new(105.0, 60.0, 15.0, 20.0));
        assert_eq!((text.runs[0].size, text.runs[0].rise), (5.0, 1.5));
    }
}
