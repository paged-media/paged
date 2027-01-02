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
pub use paged_renderer::view_scene::PlacedText;
use paged_renderer::view_scene::{style_name, ViewMisses, ViewPaint, ViewPainter};
use paged_renderer::{AssetResolver, BytesResolver};
use paged_view_scene::{ViewScene, ViewSceneError};

use crate::model::FontEntry;
use crate::stand_ins::{wanted, StandInFace};

/// One frame, ready to draw: its list is in view units, with its text beside
/// it, which a surface keeps from frame to frame.
pub struct ViewFrame {
    pub list: DisplayList,
    pub texts: Vec<PlacedText>,
    pub background: Color,
    /// The faces and pictures it asked for that are not here.
    pub misses: ViewMisses,
}

/// A view surface's state between frames.
#[derive(Default)]
pub struct ViewSurface {
    painter: ViewPainter,
    /// The stand-in faces the last frame would use and does not have.
    stand_ins_wanted: Vec<StandInFace>,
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
        self.stand_ins_wanted = wanted(
            scene
                .faces
                .iter()
                .map(|f| (f.family.as_str(), Some(style_name(f.weight, f.italic)))),
            fonts,
        );
        let mut resolver = BytesResolver::new();
        for entry in fonts {
            resolver.add_font(&entry.family, entry.style.as_deref(), entry.bytes.clone());
        }
        let fallback = fonts.first().map(|f| f.bytes.clone()).unwrap_or_default();
        let ViewPaint {
            list,
            texts,
            misses,
        } = self
            .painter
            .paint_apart(&scene, &resolver as &dyn AssetResolver, &fallback, &|_| {
                None
            });
        let [r, g, b, _] = scene.background.0;
        Ok(ViewFrame {
            list,
            texts,
            background: Color::from_srgb8(r, g, b),
            misses,
        })
    }

    /// The stand-in faces the last frame would use and does not have.
    pub fn stand_ins_wanted(&self) -> &[StandInFace] {
        &self.stand_ins_wanted
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use paged_view_scene::{Rgba, TextBox, TextRun, Underline, ViewItem, ViewRect};

    fn inter() -> FontEntry {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../corpus/fonts/Inter.ttf");
        FontEntry {
            family: "Inter".into(),
            style: None,
            bytes: std::fs::read(path).expect("the repository's Inter").into(),
        }
    }

    fn text(face: u16) -> ViewItem {
        let rect = ViewRect::new(2.0, 2.0, 60.0, 15.0);
        ViewItem::Text(TextBox {
            rect,
            ink: rect,
            runs: vec![TextRun {
                face,
                size: 11.0,
                color: Rgba::BLACK,
                underline: Underline::None,
                strikethrough: false,
                rise: 0.0,
                text: "Sum".into(),
            }],
            ..Default::default()
        })
    }

    #[test]
    fn a_frame_is_drawn_without_a_document() {
        let mut scene = ViewScene::new(200.0, 100.0, Rgba::rgb(0xF0F0F0));
        let face = scene.face("Inter", 400, false);
        scene.items.push(ViewItem::FillRect(
            ViewRect::new(0.0, 0.0, 64.0, 15.0),
            Rgba::WHITE,
        ));
        scene.items.push(text(face));
        let frame = ViewSurface::default()
            .frame(&scene.encode(), &[inter()])
            .expect("a frame");
        assert_eq!(frame.misses, ViewMisses::default());
        assert_eq!(frame.background, Color::from_srgb8(0xF0, 0xF0, 0xF0));
        // The cell, and its text beside the list.
        assert_eq!(frame.list.commands.len(), 1);
        assert_eq!(frame.texts.len(), 1);
    }

    #[test]
    fn text_is_measured_without_a_document() {
        let of = |family: &str, text: &str| {
            crate::measure_without_document(&[inter()], family, None, text, 11.0)
        };
        let sum = of("Inter", "Sum").expect("measured");
        assert!(sum.advance > 15.0 && sum.advance < 30.0, "{sum:?}");
        assert!(sum.ascender > 0.0 && sum.descender < 0.0);
        // Set in the first face as a frame sets it, not as nothing.
        assert_eq!(of("No such family", "Sum"), Some(sum));
        assert!(crate::measure_without_document(&[], "Inter", None, "Sum", 11.0).is_none());
    }

    #[test]
    fn a_face_that_is_not_here_is_named_and_its_text_still_shows() {
        let mut scene = ViewScene::new(200.0, 100.0, Rgba::WHITE);
        let face = scene.face("Calibri", 400, false);
        scene.items.push(text(face));
        let mut surface = ViewSurface::default();
        let frame = surface.frame(&scene.encode(), &[inter()]).expect("a frame");
        assert_eq!(frame.misses.faces.len(), 1);
        assert_eq!(frame.misses.faces[0].family, "Calibri");
        assert!(frame.texts[0].text.outline().is_some());
        // Its stand-in is asked for, and with it the face is not missing.
        assert_eq!(surface.stand_ins_wanted()[0].family, "Carlito");
        let carlito = FontEntry {
            family: "Carlito".into(),
            ..inter()
        };
        let frame = surface.frame(&scene.encode(), &[inter(), carlito]);
        assert_eq!(frame.expect("a frame").misses, ViewMisses::default());
        assert!(surface.stand_ins_wanted().is_empty());
    }

    #[test]
    fn bytes_that_are_no_scene_are_an_error() {
        assert!(ViewSurface::default().frame(b"a page", &[inter()]).is_err());
    }
}
