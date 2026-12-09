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

//! Engine ADR 1377 — 100 % black as RGB black. Converted through the CMYK
//! profile, black ink alone is a dark grey (about 11 % in sRGB under
//! FOGRA39), lighter than a rich black, so a page converted to RGB shows
//! two blacks where print shows one. An output that converts to RGB may ask
//! for every process colour of 100 % black ink, whatever else it holds, to
//! be RGB black; tints of black keep their conversion. Fills and strokes,
//! text included; gradients, images and effects keep theirs, as do spot
//! inks.

use std::borrow::Cow;

use crate::{Color, DisplayCommand, DisplayList, Paint};

/// The paint of a fill or stroke command.
fn paint(cmd: &DisplayCommand) -> Option<&Paint> {
    match cmd {
        DisplayCommand::FillPath { paint, .. }
        | DisplayCommand::FillPathBlend { paint, .. }
        | DisplayCommand::StrokePath { paint, .. }
        | DisplayCommand::FillPathOverprint { paint, .. }
        | DisplayCommand::StrokePathOverprint { paint, .. } => Some(paint),
        _ => None,
    }
}

/// [`paint`], to change.
fn paint_mut(cmd: &mut DisplayCommand) -> Option<&mut Paint> {
    match cmd {
        DisplayCommand::FillPath { paint, .. }
        | DisplayCommand::FillPathBlend { paint, .. }
        | DisplayCommand::StrokePath { paint, .. }
        | DisplayCommand::FillPathOverprint { paint, .. }
        | DisplayCommand::StrokePathOverprint { paint, .. } => Some(paint),
        _ => None,
    }
}

/// The RGB `paint` shows as RGB black, when it holds 100 % black ink and
/// does not show black already.
fn turns_black(paint: &Paint) -> bool {
    matches!(
        paint,
        Paint::Cmyk { k, spot: None, rgb, .. }
            if *k >= 1.0 && (rgb.r, rgb.g, rgb.b) != (0.0, 0.0, 0.0)
    )
}

/// `list` with every process colour of 100 % black ink shown as RGB black
/// (its CMYK numbers kept). A list without one is returned as it came.
pub fn rich_black(list: Cow<'_, DisplayList>) -> Cow<'_, DisplayList> {
    let mut list = list;
    if !list
        .commands
        .iter()
        .any(|c| paint(c).is_some_and(turns_black))
    {
        return list;
    }
    // Text is written from its glyph runs, which carry their command's paint.
    let out = list.to_mut();
    let glyphs = out.glyph_runs.iter_mut().flat_map(|t| t.entries.iter_mut());
    let paints = out.commands.iter_mut().filter_map(paint_mut);
    for p in paints.chain(glyphs.map(|g| &mut g.paint)) {
        if !turns_black(p) {
            continue;
        }
        if let Paint::Cmyk { rgb, .. } = p {
            *rgb = Color {
                a: rgb.a,
                ..Color::BLACK
            };
        }
    }
    list
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{PathId, Transform};

    fn cmyk(c: f32, m: f32, y: f32, k: f32) -> Paint {
        Paint::Cmyk {
            c,
            m,
            y,
            k,
            rgb: Color {
                r: 0.2,
                g: 0.2,
                b: 0.2,
                a: 0.5,
            },
            spot: None,
        }
    }

    #[test]
    fn full_black_ink_shows_rgb_black_and_tints_keep_their_grey() {
        let fill = |paint| DisplayCommand::FillPath {
            path_id: PathId(0),
            paint,
            transform: Transform::IDENTITY,
        };
        let list = DisplayList {
            commands: vec![
                fill(cmyk(0.0, 0.0, 0.0, 1.0)),
                fill(cmyk(0.6, 0.4, 0.4, 1.0)),
                fill(cmyk(0.0, 0.0, 0.0, 0.9)),
                fill(Paint::Solid(Color::WHITE)),
            ],
            ..Default::default()
        };
        let out = rich_black(Cow::Borrowed(&list));
        let rgb: Vec<_> = out
            .commands
            .iter()
            .map(|c| match c {
                DisplayCommand::FillPath {
                    paint: Paint::Cmyk { rgb, k, .. },
                    ..
                } => (rgb.r, rgb.a, *k),
                DisplayCommand::FillPath {
                    paint: Paint::Solid(c),
                    ..
                } => (c.r, c.a, -1.0),
                _ => unreachable!(),
            })
            .collect();
        assert_eq!(
            rgb,
            [
                (0.0, 0.5, 1.0),
                (0.0, 0.5, 1.0),
                (0.2, 0.5, 0.9),
                (1.0, 1.0, -1.0)
            ]
        );
        let tints = DisplayList {
            commands: vec![fill(cmyk(0.0, 0.0, 0.0, 0.5))],
            ..Default::default()
        };
        assert!(matches!(
            rich_black(Cow::Borrowed(&tints)),
            Cow::Borrowed(_)
        ));
    }
}
