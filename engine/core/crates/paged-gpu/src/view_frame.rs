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

//! A frame of a surface that shows no page (`ViewCanvas::present`): a display list
//! with its texts beside it.
//!
//! A worksheet shows thousands of texts and scrolls them sixty times a
//! second. Encoding every letter again each time costs more than the frame
//! has, so each text is encoded once, as one shape, and a frame places what
//! was kept: a copy of its encoding and one transform.

use std::collections::HashMap;

use paged_compose::sweep::Sweep;
use paged_compose::{Color, DisplayCommand, DisplayList, Paint, PathData, Transform};
use vello::{kurbo, peniko, Scene};

use crate::vello_map::{
    fill_of, kurbo_stroke, linear_to_peniko, path_fill, path_to_bez, resolve_paint,
    stroke_geometry, Fills, StrokeGeometry,
};
use crate::vello_rs::brush_of;

/// How many frames a text stays after the last one that showed it.
const KEEP_FRAMES: u32 = 10;

/// One text of a frame.
pub struct Stamp<'a> {
    /// The command of the list it is drawn before.
    pub before: usize,
    /// Names the text: the same id is always the same shape.
    pub id: u64,
    /// The text's letters as one shape, filled by the nonzero rule.
    pub shape: &'a PathData,
    pub color: Color,
    /// Where the shape's origin goes, in the list's units.
    pub at: (f32, f32),
    /// How far the shape is turned about its origin: degrees, clockwise.
    pub turn: f32,
}

struct Kept {
    scene: Scene,
    frame: u32,
}

/// A text in a colour.
type Key = (u64, [u32; 4]);

/// The texts a surface keeps encoded between frames.
#[derive(Default)]
pub struct Stamps {
    kept: HashMap<Key, Kept>,
    sweep: Sweep<Key>,
    /// The encodings of texts that went, for the next ones to fill.
    spare: Vec<Scene>,
    frame: u32,
}

impl Stamps {
    /// How many texts are kept.
    pub fn len(&self) -> usize {
        self.kept.len()
    }

    pub fn is_empty(&self) -> bool {
        self.kept.is_empty()
    }

    /// Ends a frame that placed `placed` texts.
    fn end(&mut self, placed: usize) {
        let now = self.frame;
        self.sweep.turn(placed, |key| {
            let keep = self
                .kept
                .get(key)
                .is_some_and(|k| now.wrapping_sub(k.frame) < KEEP_FRAMES);
            if !keep {
                self.spare.extend(self.kept.remove(key).map(|k| k.scene));
            }
            keep
        });
        self.spare.truncate(placed);
        self.frame = now.wrapping_add(1);
    }

    fn place(&mut self, scene: &mut Scene, stamp: &Stamp<'_>, to_px: kurbo::Affine) {
        let Color { r, g, b, a } = stamp.color;
        let key = (stamp.id, [r, g, b, a].map(f32::to_bits));
        let kept = self.kept.entry(key).or_insert_with(|| {
            self.sweep.added(key);
            let mut scene = self.spare.pop().unwrap_or_default();
            scene.reset();
            scene.fill(
                peniko::Fill::NonZero,
                kurbo::Affine::IDENTITY,
                linear_to_peniko(stamp.color),
                None,
                &path_to_bez(stamp.shape, &Transform::IDENTITY),
            );
            Kept { scene, frame: 0 }
        });
        kept.frame = self.frame;
        let (x, y) = stamp.at;
        let to = to_px * kurbo::Affine::translate((f64::from(x), f64::from(y)));
        scene.append(
            &kept.scene,
            Some(to * kurbo::Affine::rotate(f64::from(stamp.turn).to_radians())),
        );
    }
}

/// The Vello scene of one frame, `to_px` taking the list's units to device
/// pixels. The list holds what a view scene is painted with: fills, strokes,
/// clips and pictures, in plain colours.
pub fn view_frame_scene(
    list: &DisplayList,
    texts: &[Stamp<'_>],
    stamps: &mut Stamps,
    to_px: kurbo::Affine,
) -> Scene {
    let placed = texts.len();
    let mut scene = Scene::new();
    let mut fills = Fills::default();
    let mut texts = texts.iter().peekable();
    for (index, command) in list.commands.iter().enumerate() {
        while let Some(text) = texts.next_if(|t| t.before <= index) {
            stamps.place(&mut scene, text, to_px);
        }
        match command {
            DisplayCommand::FillPath {
                path_id,
                paint,
                transform,
            } => {
                let Some(brush) = resolve_paint(paint, list, transform, to_px) else {
                    continue;
                };
                // Rectangles land on whole device pixels, as a page's do.
                let Some(path) = fills.path(list, *path_id, transform, Some(to_px), false) else {
                    continue;
                };
                let rule = path_fill(list, *path_id);
                scene.fill(
                    rule,
                    to_px,
                    &brush_of(&brush),
                    brush.brush_transform(),
                    &path,
                );
            }
            DisplayCommand::StrokePath {
                path_id,
                paint,
                stroke,
                transform,
            } => {
                let (Some(data), Paint::Solid(color)) = (list.paths.get(*path_id), *paint) else {
                    continue;
                };
                let brush = linear_to_peniko(color);
                let path = path_to_bez(data, transform);
                match stroke_geometry(path, kurbo_stroke(stroke), Some(to_px)) {
                    StrokeGeometry::Outline(path) => {
                        scene.fill(peniko::Fill::NonZero, to_px, brush, None, &path);
                    }
                    StrokeGeometry::Stroke(path, stroke) => {
                        scene.stroke(&stroke, to_px, brush, None, &path);
                    }
                }
            }
            DisplayCommand::PushClip { path_id, transform } => {
                // An empty clip for a missing path, so that its pop finds one.
                let (path, rule) = match list.paths.get(*path_id) {
                    Some(data) => (path_to_bez(data, transform), fill_of(data.fill_rule)),
                    None => (kurbo::BezPath::new(), peniko::Fill::NonZero),
                };
                scene.push_clip_layer(rule, to_px, &path);
            }
            DisplayCommand::PopClip(_) => scene.pop_layer(),
            DisplayCommand::Image {
                image_id,
                transform,
            } => crate::vello_page::draw_picture(
                &mut scene,
                list,
                *image_id,
                transform,
                to_px,
                Some(1.0),
            ),
            other => debug_assert!(false, "a view scene paints no {other:?}"),
        }
    }
    for text in texts {
        stamps.place(&mut scene, text, to_px);
    }
    stamps.end(placed);
    scene
}

#[cfg(test)]
mod tests {
    use super::*;
    use paged_compose::PathSegment;

    fn square(size: f32) -> PathData {
        let at = [(0.0, 0.0), (size, 0.0), (size, size), (0.0, size)];
        let mut segments = vec![PathSegment::MoveTo { x: 0.0, y: 0.0 }];
        segments.extend(at[1..].iter().map(|&(x, y)| PathSegment::LineTo { x, y }));
        segments.push(PathSegment::Close);
        PathData::new(segments)
    }

    fn list() -> DisplayList {
        let mut list = DisplayList::new();
        let path_id = list.paths.push_anon(square(10.0));
        list.push(DisplayCommand::PushClip {
            path_id,
            transform: Transform::IDENTITY,
        });
        list.push(DisplayCommand::FillPath {
            path_id,
            paint: Paint::Solid(Color::WHITE),
            transform: Transform::IDENTITY,
        });
        list.push(DisplayCommand::PopClip(Transform::IDENTITY));
        list
    }

    fn stamp(shape: &PathData, before: usize, id: u64, x: f32) -> Stamp<'_> {
        Stamp {
            before,
            id,
            shape,
            color: Color::BLACK,
            at: (x, 4.0),
            turn: 0.0,
        }
    }

    #[test]
    fn a_text_is_encoded_once_and_placed_where_each_frame_shows_it() {
        let (list, shape, mut stamps) = (list(), square(2.0), Stamps::default());
        let to_px = kurbo::Affine::scale(2.0);
        let texts = [
            stamp(&shape, 1, 7, 1.0),
            stamp(&shape, 2, 7, 5.0),
            stamp(&shape, 3, 8, 9.0),
        ];
        let first = view_frame_scene(&list, &texts, &mut stamps, to_px);
        assert_eq!(stamps.len(), 2);
        // The clip's shape, the cell, three texts; the clip's end is no path.
        let paths = first.encoding().n_paths;
        let moved = [stamp(&shape, 1, 7, 1.5)];
        let second = view_frame_scene(&list, &moved, &mut stamps, to_px);
        assert_eq!(stamps.len(), 2);
        assert_eq!(paths - second.encoding().n_paths, 2);
        // The text stands where the frame put it.
        let places: Vec<[f32; 2]> = second
            .encoding()
            .transforms
            .iter()
            .map(|t| t.translation)
            .collect();
        assert!(places.contains(&[3.0, 8.0]), "{places:?}");
    }

    #[test]
    fn a_text_no_frame_shows_any_more_goes() {
        let (list, shape, mut stamps) = (list(), square(2.0), Stamps::default());
        let show = |texts: &[Stamp<'_>], stamps: &mut Stamps| {
            view_frame_scene(&list, texts, stamps, kurbo::Affine::IDENTITY);
        };
        show(&[stamp(&shape, 1, 7, 1.0)], &mut stamps);
        for _ in 0..2 * KEEP_FRAMES {
            show(&[stamp(&shape, 1, 8, 1.0)], &mut stamps);
        }
        assert_eq!(stamps.len(), 1);
    }

    #[test]
    fn a_turned_text_is_the_same_text_placed_otherwise() {
        let (list, shape, mut stamps) = (list(), square(2.0), Stamps::default());
        let turned = Stamp {
            turn: 90.0,
            ..stamp(&shape, 1, 7, 1.0)
        };
        let texts = [stamp(&shape, 1, 7, 1.0), turned];
        let scene = view_frame_scene(&list, &texts, &mut stamps, kurbo::Affine::IDENTITY);
        assert_eq!(stamps.len(), 1);
        let quarter = scene.encoding().transforms.iter().any(|t| {
            let [a, b, c, d] = t.matrix;
            a.abs() < 1e-6 && (b - 1.0).abs() < 1e-6 && (c + 1.0).abs() < 1e-6 && d.abs() < 1e-6
        });
        assert!(quarter, "{:?}", scene.encoding().transforms);
    }

    #[test]
    fn a_gradient_is_filled() {
        let mut list = list();
        let (path_id, color) = (list.paths.push_anon(square(4.0)), Color::WHITE);
        let stop = |offset| paged_compose::GradientStop {
            offset,
            color,
            ink: None,
        };
        let gradient = list.push_linear_gradient(paged_compose::LinearGradient {
            start: (0.0, 0.0),
            end: (4.0, 0.0),
            stops: vec![stop(0.0), stop(1.0)],
        });
        list.push(DisplayCommand::FillPath {
            path_id,
            paint: Paint::LinearGradient(gradient),
            transform: Transform::IDENTITY,
        });
        let mut stamps = Stamps::default();
        let scene = view_frame_scene(&list, &[], &mut stamps, kurbo::Affine::IDENTITY);
        assert_eq!(scene.encoding().resources.color_stops.len(), 2);
    }

    #[test]
    fn the_same_text_in_two_colours_is_kept_twice() {
        let (list, shape, mut stamps) = (list(), square(2.0), Stamps::default());
        let red = Stamp {
            color: Color::rgba(1.0, 0.0, 0.0, 1.0),
            ..stamp(&shape, 1, 7, 1.0)
        };
        let texts = [stamp(&shape, 1, 7, 1.0), red];
        view_frame_scene(&list, &texts, &mut stamps, kurbo::Affine::IDENTITY);
        assert_eq!(stamps.len(), 2);
    }
}
