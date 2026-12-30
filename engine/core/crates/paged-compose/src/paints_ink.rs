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

//! Whether a list's colours depend on the CMYK working space.

use crate::display_list::{DisplayCommand, DisplayList, Paint};
use crate::GradientStop;

impl DisplayList {
    /// Whether the list paints a process or spot ink: colour that depends on
    /// the CMYK working space.
    pub fn paints_ink(&self) -> bool {
        let ink = |s: &[GradientStop]| s.iter().any(|s| s.ink.is_some());
        self.commands.iter().any(|c| match c {
            DisplayCommand::FillPath { paint, .. }
            | DisplayCommand::FillPathBlend { paint, .. }
            | DisplayCommand::FillPathOverprint { paint, .. }
            | DisplayCommand::StrokePath { paint, .. }
            | DisplayCommand::StrokePathOverprint { paint, .. } => {
                matches!(paint, Paint::Cmyk { .. })
            }
            _ => false,
        }) || self.gradients.iter().any(|g| ink(&g.stops))
            || self.radial_gradients.iter().any(|g| ink(&g.stops))
            || self.sweep_gradients.iter().any(|g| ink(&g.stops))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::display_list::PathId;
    use crate::{Color, Transform};

    #[test]
    fn an_overprinting_ink_is_ink_and_a_screen_colour_is_not() {
        let fill = |paint| DisplayCommand::FillPathOverprint {
            path_id: PathId(0),
            paint,
            transform: Transform::IDENTITY,
        };
        let mut list = DisplayList::default();
        list.push(fill(Paint::Solid(Color::WHITE)));
        assert!(!list.paints_ink());
        list.push(fill(Paint::Cmyk {
            c: 0.0,
            m: 1.0,
            y: 0.0,
            k: 0.0,
            rgb: Color::WHITE,
            spot: None,
        }));
        assert!(list.paints_ink());
    }
}
