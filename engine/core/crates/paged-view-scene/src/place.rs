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
    pub fn place(&mut self, drawing: &ViewScene, (x, y): (f32, f32)) {
        let faces: Vec<u16> = drawing
            .faces
            .iter()
            .map(|f| self.face(&f.family, f.weight, f.italic))
            .collect();
        self.items.reserve(drawing.items.len());
        for item in &drawing.items {
            let mut item = item.clone();
            item.shift(x, y);
            if let ViewItem::Text(text) = &mut item {
                for run in &mut text.runs {
                    run.face = faces.get(run.face as usize).copied().unwrap_or(0);
                }
            }
            self.items.push(item);
        }
    }
}

impl ViewItem {
    fn shift(&mut self, x: f32, y: f32) {
        let rect = |r: &mut ViewRect| (r.x, r.y) = (r.x + x, r.y + y);
        let point = |p: &mut (f32, f32)| *p = (p.0 + x, p.1 + y);
        let path = |path: &mut [PathSeg]| {
            for seg in path {
                match seg {
                    PathSeg::Move(px, py) | PathSeg::Line(px, py) => {
                        (*px, *py) = (*px + x, *py + y);
                    }
                    PathSeg::Cubic(c) => {
                        for [px, py] in c.as_chunks_mut::<2>().0 {
                            (*px, *py) = (*px + x, *py + y);
                        }
                    }
                    PathSeg::Close => {}
                }
            }
        };
        let gradient = |gradient: &mut Gradient| match &mut gradient.shape {
            GradientShape::Linear { from, to } => {
                point(from);
                point(to);
            }
            GradientShape::Radial { center, .. } => point(center),
        };
        match self {
            ViewItem::PushClip(r) | ViewItem::FillRect(r, _) => rect(r),
            ViewItem::PopClip => {}
            ViewItem::FillPath(p, _) | ViewItem::Stroke(p, _) => path(p),
            ViewItem::FillGradient(p, g) => {
                path(p);
                gradient(g);
            }
            ViewItem::FillShape(p, fill) => {
                path(p);
                if let ShapeFill::Gradient(g) = fill {
                    gradient(g);
                }
            }
            ViewItem::FillPattern(p, pattern) => {
                path(p);
                point(&mut pattern.origin);
            }
            ViewItem::Text(text) => {
                rect(&mut text.rect);
                rect(&mut text.ink);
            }
            ViewItem::Image(picture) => rect(&mut picture.dest),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Gradient, Rgba, TextBox, TextRun, Underline, ViewPicture};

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
}
