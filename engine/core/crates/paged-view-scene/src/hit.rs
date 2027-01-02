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

//! Whether a scene draws something at a point: what a click on a drawing
//! that leaves parts of its box empty hits.

use crate::{PathSeg, ViewItem, ViewRect, ViewScene};

/// The straight pieces a curve is looked at as.
const PIECES: u32 = 12;

impl ViewScene {
    /// Whether an item is drawn within `near` of `(x, y)`. Clips are not
    /// looked at.
    pub fn draws_at(&self, x: f32, y: f32, near: f32) -> bool {
        self.items.iter().any(|item| match item {
            ViewItem::PushClip(_) | ViewItem::PopClip => false,
            ViewItem::FillRect(r, _) => holds(*r, 0.0, (x, y), near),
            ViewItem::FillPath(path, _)
            | ViewItem::FillGradient(path, _)
            | ViewItem::FillPattern(path, _)
            | ViewItem::FillShape(path, _) => fills(path, (x, y)),
            ViewItem::Stroke(path, style) | ViewItem::Rules(path, style) => {
                strokes(path, (x, y), near + style.width / 2.0)
            }
            ViewItem::Text(text) => holds(text.rect, text.spin, (x, y), 0.0),
            ViewItem::Image(picture) => holds(picture.dest, picture.spin, (x, y), near),
        })
    }
}

/// Whether `r`, turned clockwise by `spin` degrees about its middle, reaches
/// to within `near` of a point.
fn holds(r: ViewRect, spin: f32, (x, y): (f32, f32), near: f32) -> bool {
    let (cx, cy) = (r.x + r.w / 2.0, r.y + r.h / 2.0);
    let (sin, cos) = spin.to_radians().sin_cos();
    let (dx, dy) = (x - cx, y - cy);
    let (dx, dy) = (dx * cos + dy * sin, dy * cos - dx * sin);
    dx.abs() <= r.w / 2.0 + near && dy.abs() <= r.h / 2.0 + near
}

/// The path's contours as straight pieces; `closed` closes each of them.
fn pieces(path: &[PathSeg], closed: bool, mut piece: impl FnMut((f32, f32), (f32, f32))) {
    let (mut start, mut at) = ((0.0, 0.0), (0.0, 0.0));
    for seg in path {
        match *seg {
            PathSeg::Move(x, y) => {
                if closed {
                    piece(at, start);
                }
                (start, at) = ((x, y), (x, y));
            }
            PathSeg::Line(x, y) => {
                piece(at, (x, y));
                at = (x, y);
            }
            PathSeg::Cubic([ax, ay, bx, by, x, y]) => {
                let from = at;
                for i in 1..=PIECES {
                    let t = i as f32 / PIECES as f32;
                    let u = 1.0 - t;
                    let on = |p: f32, a: f32, b: f32, q: f32| {
                        u * u * u * p + 3.0 * u * u * t * a + 3.0 * u * t * t * b + t * t * t * q
                    };
                    let next = (on(from.0, ax, bx, x), on(from.1, ay, by, y));
                    piece(at, next);
                    at = next;
                }
            }
            PathSeg::Close => {
                piece(at, start);
                at = start;
            }
        }
    }
    if closed {
        piece(at, start);
    }
}

/// Whether a point is inside the path, by the even-odd rule.
fn fills(path: &[PathSeg], (x, y): (f32, f32)) -> bool {
    let mut inside = false;
    pieces(path, true, |a, b| {
        if (a.1 > y) != (b.1 > y) && x < a.0 + (y - a.1) / (b.1 - a.1) * (b.0 - a.0) {
            inside = !inside;
        }
    });
    inside
}

/// Whether the path's line passes a point within `near`.
fn strokes(path: &[PathSeg], (x, y): (f32, f32), near: f32) -> bool {
    let mut met = false;
    pieces(path, false, |a, b| {
        let (dx, dy) = (b.0 - a.0, b.1 - a.1);
        let long = dx * dx + dy * dy;
        let t = match long > 0.0 {
            true => (((x - a.0) * dx + (y - a.1) * dy) / long).clamp(0.0, 1.0),
            false => 0.0,
        };
        met |= (a.0 + t * dx - x).hypot(a.1 + t * dy - y) <= near;
    });
    met
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Rgba, ShapeFill, StrokeStyle, ViewPicture};

    fn of(item: ViewItem) -> ViewScene {
        let mut s = ViewScene::new(100.0, 100.0, Rgba::WHITE);
        s.items = vec![item];
        s
    }

    fn square(a: f32, b: f32) -> Vec<PathSeg> {
        vec![
            PathSeg::Move(a, a),
            PathSeg::Line(b, a),
            PathSeg::Line(b, b),
            PathSeg::Line(a, b),
            PathSeg::Close,
        ]
    }

    #[test]
    fn a_fill_is_hit_inside_it_and_not_in_its_hole() {
        let ring = [square(0.0, 90.0), square(30.0, 60.0)].concat();
        let s = of(ViewItem::FillShape(ring, ShapeFill::Solid(Rgba::BLACK)));
        assert!(s.draws_at(10.0, 10.0, 0.0));
        assert!(!s.draws_at(45.0, 45.0, 2.0));
        assert!(!s.draws_at(95.0, 10.0, 2.0));
    }

    #[test]
    fn a_line_is_hit_beside_it_and_a_curve_where_it_goes() {
        let style = StrokeStyle::solid(2.0, Rgba::BLACK);
        let frame = of(ViewItem::Stroke(square(10.0, 90.0), style.clone()));
        assert!(frame.draws_at(50.0, 13.0, 2.0));
        assert!(!frame.draws_at(50.0, 50.0, 2.0));
        let arc = vec![
            PathSeg::Move(0.0, 0.0),
            PathSeg::Cubic([0.0, 40.0, 80.0, 40.0, 80.0, 0.0]),
        ];
        let arc = of(ViewItem::Stroke(arc, style));
        assert!(arc.draws_at(40.0, 30.0, 1.0));
        assert!(!arc.draws_at(40.0, 0.0, 1.0));
    }

    #[test]
    fn a_turned_picture_is_hit_where_it_stands() {
        let dest = ViewRect::new(0.0, 40.0, 100.0, 20.0);
        let upright = ViewPicture {
            spin: 90.0,
            ..ViewPicture::new("a", dest)
        };
        let s = of(ViewItem::Image(upright));
        assert!(s.draws_at(50.0, 5.0, 0.0));
        assert!(!s.draws_at(5.0, 50.0, 0.0));
    }
}
