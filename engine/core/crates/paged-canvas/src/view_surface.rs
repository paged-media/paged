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

//! A surface that is no page: it shows what a module drew
//! ([`paged_view_scene`]), a worksheet's grid say, and needs no document.
//!
//! The module sends the bytes of one frame; the surface reads them, shapes
//! the text with the session's faces and hands back a display list for the
//! GPU presenter or the CPU rasteriser.

use paged_compose::{Color, DisplayList};
use paged_renderer::view_scene::{ViewMisses, ViewPainter};
use paged_renderer::{AssetResolver, BytesResolver};
use paged_view_scene::{ViewScene, ViewSceneError};

use crate::model::FontEntry;

/// One frame, ready to draw: its list is in view units.
pub struct ViewFrame {
    pub list: DisplayList,
    pub background: Color,
    /// The faces and pictures it asked for that are not here.
    pub misses: ViewMisses,
}

/// A view surface's state between frames.
#[derive(Default)]
pub struct ViewSurface {
    painter: ViewPainter,
}

impl ViewSurface {
    /// The frame `bytes` describe, its text set in `fonts` (the last of a
    /// family and style wins) and in the first of them what they lack.
    pub fn frame(
        &mut self,
        bytes: &[u8],
        fonts: &[FontEntry],
    ) -> Result<ViewFrame, ViewSceneError> {
        let scene = ViewScene::decode(bytes)?;
        let mut resolver = BytesResolver::new();
        for entry in fonts {
            resolver.add_font(&entry.family, entry.style.as_deref(), entry.bytes.clone());
        }
        let fallback = fonts.first().map(|f| f.bytes.clone()).unwrap_or_default();
        let (list, misses) =
            self.painter
                .paint(&scene, &resolver as &dyn AssetResolver, &fallback, &|_| {
                    None
                });
        let [r, g, b, _] = scene.background.0;
        Ok(ViewFrame {
            list,
            background: Color::from_srgb8(r, g, b),
            misses,
        })
    }
}
