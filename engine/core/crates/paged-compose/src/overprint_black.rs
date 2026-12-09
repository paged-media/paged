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

//! Engine ADR 1357 — `[Black]` at 100 % overprints. The build records the
//! document's `OverprintBlack` on each page's list ([`OverprintBlack`]);
//! output applies it through [`overprint_black`]: the PDF export, the
//! separations and the overprint preview, where InDesign applies it too.
//! The screen otherwise, image exports, the fidelity gates and snapshots
//! draw the list as built, `[Black]` knocking out, as InDesign's screen and
//! its JPEG and PNG exports (Simulate Overprint off) draw it.
//!
//! The pass turns every solid fill and stroke painted with the black ink
//! alone (process C 0, M 0, Y 0, K 100, no spot) into its overprint
//! command, text included; the rest of the engine already honours those
//! commands. The list carries inks, not swatch names, so a process colour
//! of the same ink that is not `[Black]` overprints too. Tints of black
//! (K below 100), rich black, gradients, images and effects do not, nor
//! does placed vector art (an EPS, a PDF page, an SVG), whose colours are
//! its own.

use std::borrow::Cow;

use crate::{DisplayCommand, DisplayList, Paint, PathId};

/// A page's Overprint `[Black]`, as the build records it.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct OverprintBlack {
    /// The document's preference.
    pub on: bool,
    /// The path ids `[start, end)` of placed art, whose black is its own.
    pub placed: Vec<(u32, u32)>,
}

impl DisplayList {
    /// Marks the paths this list gained since it held `start` as placed art.
    pub fn mark_placed(&mut self, start: usize) {
        let end = self.paths.len();
        if end > start {
            self.overprint_black.placed.push((start as u32, end as u32));
        }
    }
}

/// Whether `paint` is the black ink alone at 100 %.
fn is_full_black(paint: &Paint) -> bool {
    matches!(
        paint,
        Paint::Cmyk { c, m, y, k, spot: None, .. }
            if *c == 0.0 && *m == 0.0 && *y == 0.0 && *k >= 1.0
    )
}

/// Whether `cmd` is a fill or stroke of `[Black]` the list's own art paints.
fn overprints(cmd: &DisplayCommand, placed: &[(u32, u32)]) -> bool {
    let own = |path: &PathId| !placed.iter().any(|&(s, e)| (s..e).contains(&path.0));
    match cmd {
        DisplayCommand::FillPath { path_id, paint, .. }
        | DisplayCommand::StrokePath { path_id, paint, .. } => is_full_black(paint) && own(path_id),
        _ => false,
    }
}

/// Whether output draws anything of `list` overprinting: an overprint
/// command, or `[Black]` with the preference on.
pub fn draws_overprint(list: &DisplayList) -> bool {
    let placed = &list.overprint_black.placed;
    list.commands.iter().any(|c| {
        matches!(
            c,
            DisplayCommand::FillPathOverprint { .. } | DisplayCommand::StrokePathOverprint { .. }
        ) || (list.overprint_black.on && overprints(c, placed))
    })
}

/// `list` as output draws it: with its Overprint `[Black]` on, every fill
/// and stroke painted with black alone becomes its overprint command. A
/// list the preference does not change is borrowed, not copied.
pub fn overprint_black(list: &DisplayList) -> Cow<'_, DisplayList> {
    let ob = &list.overprint_black;
    if !ob.on || !list.commands.iter().any(|c| overprints(c, &ob.placed)) {
        return Cow::Borrowed(list);
    }
    let mut out = list.clone();
    for cmd in out.commands.iter_mut() {
        if !overprints(cmd, &ob.placed) {
            continue;
        }
        *cmd = match *cmd {
            DisplayCommand::FillPath {
                path_id,
                paint,
                transform,
            } => DisplayCommand::FillPathOverprint {
                path_id,
                paint,
                transform,
            },
            DisplayCommand::StrokePath {
                path_id,
                paint,
                stroke,
                transform,
            } => DisplayCommand::StrokePathOverprint {
                path_id,
                paint,
                stroke,
                transform,
            },
            _ => unreachable!("only fills and strokes overprint"),
        };
    }
    Cow::Owned(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Color, Transform};

    fn cmyk(c: f32, m: f32, y: f32, k: f32) -> Paint {
        Paint::Cmyk {
            c,
            m,
            y,
            k,
            rgb: Color::BLACK,
            spot: None,
        }
    }

    fn fill(path: u32, paint: Paint) -> DisplayCommand {
        DisplayCommand::FillPath {
            path_id: PathId(path),
            paint,
            transform: Transform::IDENTITY,
        }
    }

    fn overprinting(list: &DisplayList) -> Vec<bool> {
        overprint_black(list)
            .commands
            .iter()
            .map(|c| matches!(c, DisplayCommand::FillPathOverprint { .. }))
            .collect()
    }

    #[test]
    fn only_black_alone_at_full_strength_overprints() {
        let mut list = DisplayList {
            commands: vec![
                fill(0, cmyk(0.0, 0.0, 0.0, 1.0)),
                fill(0, cmyk(0.0, 0.0, 0.0, 0.5)),
                fill(0, cmyk(0.6, 0.4, 0.4, 1.0)),
                fill(0, Paint::Solid(Color::BLACK)),
            ],
            ..Default::default()
        };
        assert_eq!(overprinting(&list), [false; 4], "off: the list as built");
        assert!(!draws_overprint(&list));
        list.overprint_black.on = true;
        assert_eq!(overprinting(&list), [true, false, false, false]);
        assert!(draws_overprint(&list));
    }

    #[test]
    fn placed_art_keeps_its_black() {
        let mut list = DisplayList {
            commands: vec![
                fill(0, cmyk(0.0, 0.0, 0.0, 1.0)),
                fill(1, cmyk(0.0, 0.0, 0.0, 1.0)),
            ],
            ..Default::default()
        };
        list.overprint_black.on = true;
        list.overprint_black.placed.push((1, 2));
        assert_eq!(overprinting(&list), [true, false]);
    }
}
