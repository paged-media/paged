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

//! The ways to describe a [`SpotInk`].

use crate::display_list::SpotInk;

impl SpotInk {
    /// An ink described by its CMYK alternate (8-bit per channel).
    pub fn cmyk(name: impl Into<String>, cmyk_alternate: [u8; 4]) -> Self {
        Self {
            name: name.into(),
            cmyk_alternate,
            lab: None,
        }
    }

    /// Engine ADR 1379 — an ink described in Lab (D50), with the naive CMYK
    /// the late-bound preview composites as its alternate.
    pub fn lab(name: impl Into<String>, lab: [f32; 3], naive_cmyk: [u8; 4]) -> Self {
        Self {
            name: name.into(),
            cmyk_alternate: naive_cmyk,
            lab: Some(lab),
        }
    }
}
