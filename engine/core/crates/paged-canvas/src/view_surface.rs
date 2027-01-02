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

use bytes::Bytes;
use paged_compose::{Color, DisplayList};
use paged_renderer::view_pictures::ViewPictures;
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
    pictures: ViewPictures,
    /// The pictures the last frame shows and was never given.
    pictures_wanted: Vec<String>,
    /// The stand-in faces the last frame would use and does not have.
    stand_ins_wanted: Vec<StandInFace>,
}

/// The stand-ins `scene` would use and `fonts` does not have.
pub(crate) fn stand_ins_of(scene: &ViewScene, fonts: &[FontEntry]) -> Vec<StandInFace> {
    let asked = scene
        .faces
        .iter()
        .map(|f| (f.family.as_str(), Some(style_name(f.weight, f.italic))));
    wanted(asked, fonts)
}

/// Answers with `fonts`, the last of a family and style.
pub(crate) fn resolver_of(fonts: &[FontEntry]) -> BytesResolver {
    let mut resolver = BytesResolver::new();
    for entry in fonts {
        resolver.add_font(&entry.family, entry.style.as_deref(), entry.bytes.clone());
    }
    resolver
}

impl ViewSurface {
    /// The frame `bytes` describe, its text set in `fonts` (the last of a
    /// family and style wins) and in the first of them what they lack.
    pub fn frame(
        &mut self,
        bytes: &[u8],
        fonts: &[FontEntry],
    ) -> Result<ViewFrame, ViewSceneError> {
        let (scene, resolver, fallback) = self.read(bytes, fonts)?;
        let ViewPaint {
            list,
            texts,
            misses,
        } = self
            .painter
            .paint_apart(&scene, &resolver as &dyn AssetResolver, &fallback, &|p| {
                self.pictures.image(p)
            });
        self.want_pictures(&misses);
        Ok(ViewFrame {
            list,
            texts,
            background: background_of(&scene),
            misses,
        })
    }

    /// The same frame drawn here, where there is no GPU: `width` x `height`
    /// device pixels of opaque RGBA, `scale` of them to a point.
    #[cfg(feature = "cpu")]
    pub fn raster(
        &mut self,
        bytes: &[u8],
        fonts: &[FontEntry],
        (width, height): (u32, u32),
        scale: f32,
    ) -> Result<Vec<u8>, ViewSceneError> {
        let (scene, resolver, fallback) = self.read(bytes, fonts)?;
        let (list, misses) =
            self.painter
                .paint(&scene, &resolver as &dyn AssetResolver, &fallback, &|p| {
                    self.pictures.image(p)
                });
        self.want_pictures(&misses);
        let options = paged_gpu::RasterOptions {
            dpi: scale * 72.0,
            background: background_of(&scene),
            // Half a pixel less: the size in pixels is rounded up.
            ..paged_gpu::RasterOptions::new(
                (width as f32 - 0.5) / scale,
                (height as f32 - 0.5) / scale,
            )
        };
        Ok(paged_gpu::vcpu::rasterize(&list, &options).into_raw())
    }

    /// The scene in `bytes`, its faces, and the one that sets what they lack.
    fn read(
        &mut self,
        bytes: &[u8],
        fonts: &[FontEntry],
    ) -> Result<(ViewScene, BytesResolver, Bytes), ViewSceneError> {
        let scene = ViewScene::decode(bytes)?;
        self.stand_ins_wanted = stand_ins_of(&scene, fonts);
        let resolver = resolver_of(fonts);
        let fallback = fonts.first().map(|f| f.bytes.clone()).unwrap_or_default();
        Ok((scene, resolver, fallback))
    }

    fn want_pictures(&mut self, misses: &ViewMisses) {
        self.pictures_wanted = misses
            .images
            .iter()
            .filter(|key| !self.pictures.has(key))
            .cloned()
            .collect();
    }

    /// Keep a picture under the key scenes name it with. `false` when the
    /// engine cannot read it; it is then not asked for again.
    pub fn set_picture(&mut self, key: &str, bytes: &[u8]) -> bool {
        self.pictures.set(key, bytes)
    }

    /// Let one picture go, or all of them.
    pub fn forget_picture(&mut self, key: Option<&str>) {
        self.pictures.forget(key);
    }

    /// The keys of the pictures the last frame shows and was never given.
    pub fn pictures_wanted(&self) -> &[String] {
        &self.pictures_wanted
    }

    /// The stand-in faces the last frame would use and does not have.
    pub fn stand_ins_wanted(&self) -> &[StandInFace] {
        &self.stand_ins_wanted
    }
}

fn background_of(scene: &ViewScene) -> Color {
    let [r, g, b, _] = scene.background.0;
    Color::from_srgb8(r, g, b)
}

#[cfg(test)]
mod tests {
    use super::*;
    use paged_view_scene::{Rgba, TextBox, TextRun, Underline, ViewItem, ViewPicture, ViewRect};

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

    #[cfg(feature = "cpu")]
    #[test]
    fn a_frame_is_drawn_without_a_gpu() {
        let mut scene = ViewScene::new(200.0, 100.0, Rgba::rgb(0xF0F0F0));
        let face = scene.face("Inter", 400, false);
        let cell = ViewRect::new(0.0, 0.0, 64.0, 15.0);
        scene.items.push(ViewItem::FillRect(cell, Rgba::WHITE));
        scene.items.push(text(face));
        // Sizes no whole number of points gives.
        let (w, h, scale) = (333_u32, 101_u32, 4.0 / 3.0 * 1.25);
        let pixels = ViewSurface::default()
            .raster(&scene.encode(), &[inter()], (w, h), scale)
            .expect("a frame");
        assert_eq!(pixels.len(), (w * h * 4) as usize);
        let at = |x: u32, y: u32| &pixels[((y * w + x) * 4) as usize..][..4];
        assert_eq!(at(w - 1, h - 1), [0xF0, 0xF0, 0xF0, 255]);
        assert_eq!(at(100, 2), [255; 4]);
        // The text is in it.
        let dark = (0..25).any(|y| (0..60).any(|x| at(x, y)[0] < 80));
        assert!(dark);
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
    fn a_picture_is_asked_for_once_and_shown_when_it_is_here() {
        let mut scene = ViewScene::new(200.0, 100.0, Rgba::WHITE);
        let dest = ViewRect::new(0.0, 0.0, 20.0, 20.0);
        for key in ["logo", "chart.emf"] {
            let picture = ViewPicture::new(key, dest);
            scene.items.push(ViewItem::Image(picture));
        }
        let (bytes, mut surface) = (scene.encode(), ViewSurface::default());
        let frame = surface.frame(&bytes, &[inter()]).expect("a frame");
        assert!(frame.list.commands.is_empty());
        assert_eq!(surface.pictures_wanted(), ["logo", "chart.emf"]);
        let logo = include_bytes!("../../../corpus/generated-fixtures/checker-128.png");
        assert!(surface.set_picture("logo", logo));
        assert!(!surface.set_picture("chart.emf", b"a metafile"));
        let frame = surface.frame(&bytes, &[inter()]).expect("a frame");
        assert_eq!(frame.list.commands.len(), 1);
        assert_eq!(frame.misses.images, ["chart.emf"]);
        assert!(surface.pictures_wanted().is_empty());
        surface.forget_picture(None);
        surface.frame(&bytes, &[inter()]).expect("a frame");
        assert_eq!(surface.pictures_wanted().len(), 2);
    }

    #[test]
    fn bytes_that_are_no_scene_are_an_error() {
        assert!(ViewSurface::default().frame(b"a page", &[inter()]).is_err());
    }
}
