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

//! Pages that are no document's, as a PDF (engine ADR 1586): a module sends
//! the scene of one page after another ([`paged_view_scene`]) and gets the
//! file at the end. A page is written and let go before the next one comes,
//! so a long print holds no more than its fonts and the pages' bytes.
//!
//! The pages are painted as [`crate::view_surface`] paints them, with the
//! same faces and stand-ins. Their text stays text, in embedded fonts.

use std::collections::HashMap;

use bytes::Bytes;
use paged_export_pdf::{
    text::fs_type_allows_embedding, ExportInkSettings, ExportInput, ExportOptions, ExportProfiles,
    ExportSession, FontByteSource, IccProfiles,
};
use paged_renderer::view_pictures::ViewPictures;
use paged_renderer::view_scene::{style_name, ViewPainter};
use paged_renderer::{AssetResolver, BuiltDocument, BuiltPage};
use paged_view_scene::{Rgba, ViewFace, ViewItem, ViewRect, ViewScene};

use crate::model::{CanvasModel, FontEntry};
use crate::stand_ins::StandInFace;
use crate::view_surface::{resolver_of, stand_ins_of};

/// The printed pages.
#[derive(Debug)]
pub struct PrintedPdf {
    pub bytes: Vec<u8>,
    pub pages: usize,
    /// The faces that are not here and have no stand-in, by name: their text
    /// is set in the first face there is.
    pub missing: Vec<String>,
    /// The faces whose makers do not let a file embed them: their text is
    /// drawn, and cannot be searched.
    pub outlined: Vec<String>,
}

/// The faces the pages are set in, by the id the writer asks for.
#[derive(Default)]
struct Faces(HashMap<u32, Bytes>);

impl FontByteSource for Faces {
    fn font_bytes(&self, font_id: u32) -> Option<&[u8]> {
        self.0.get(&font_id).map(AsRef::as_ref)
    }
}

/// What every call to the writer is given again.
struct Setting {
    built: BuiltDocument,
    palette: paged_model::Graphic,
    faces: Faces,
    cmm: paged_color::IccCmm,
    srgb: Vec<u8>,
    options: ExportOptions,
}

impl Setting {
    fn input(&self) -> ExportInput<'_> {
        ExportInput {
            doc: &self.built,
            palette: &self.palette,
            fonts: Some(&self.faces),
            cmm: &self.cmm,
            profiles: ExportProfiles {
                srgb: Some(&self.srgb),
                ..Default::default()
            },
            inks: ExportInkSettings::default(),
            options: self.options.clone(),
            doc_bleed: [0.0; 4],
            doc_slug: [0.0; 4],
        }
    }
}

/// A print under way.
pub struct ViewPrint {
    setting: Setting,
    session: ExportSession,
    painter: ViewPainter,
    pictures: ViewPictures,
    missing: Vec<String>,
    outlined: Vec<String>,
    pictures_wanted: Vec<String>,
    stand_ins_wanted: Vec<StandInFace>,
    fallback: Option<Bytes>,
}

/// What a person calls a face: `Calibri`, `Calibri Bold`.
fn name_of(face: &ViewFace) -> String {
    match style_name(face.weight, face.italic) {
        "Regular" => face.family.clone(),
        style => format!("{} {style}", face.family),
    }
}

impl ViewPrint {
    /// A file without pages yet; `title` is the one a reader shows.
    pub fn begin(title: Option<String>) -> Result<Self, String> {
        let setting = Setting {
            built: BuiltDocument::without_pages(),
            palette: Default::default(),
            faces: Faces::default(),
            cmm: paged_color::IccCmm::new(None, Default::default()),
            srgb: paged_raster::srgb_icc(),
            options: ExportOptions {
                title,
                // A scene's colours are sRGB.
                icc_profiles: IccProfiles::Rgb,
                blending_space: paged_model::CompositingSpace::Rgb,
                ..Default::default()
            },
        };
        let session = ExportSession::begin(&setting.input()).map_err(|e| e.to_string())?;
        Ok(ViewPrint {
            setting,
            session,
            painter: ViewPainter::new(),
            pictures: ViewPictures::default(),
            missing: Vec::new(),
            outlined: Vec::new(),
            pictures_wanted: Vec::new(),
            stand_ins_wanted: Vec::new(),
            fallback: None,
        })
    }

    /// The face [`Self::add`] sets text in where it is given none at all.
    pub fn fall_back_on(&mut self, face: Option<Bytes>) {
        self.fallback = face;
    }

    /// Write the page `bytes` describe, in points. `false`, and no page, when
    /// it shows pictures the print was not given or is set in stand-ins that
    /// are not here ([`Self::pictures_wanted`], [`Self::stand_ins_wanted`]):
    /// the host sends it again when it has them, or `anyway`.
    pub fn add(&mut self, bytes: &[u8], fonts: &[FontEntry], anyway: bool) -> Result<bool, String> {
        let scene = ViewScene::decode(bytes).map_err(|e| e.to_string())?;
        self.stand_ins_wanted = stand_ins_of(&scene, fonts);
        self.pictures_wanted = self.lacking(&scene);
        let lacks = !self.stand_ins_wanted.is_empty() || !self.pictures_wanted.is_empty();
        if lacks && !anyway {
            return Ok(false);
        }
        let first = fonts.first().map(|f| f.bytes.clone());
        let fallback = first.or_else(|| self.fallback.clone()).unwrap_or_default();
        self.write(scene, &resolver_of(fonts), &fallback)?;
        Ok(true)
    }

    /// Write the page `scene` for a host that has all it can show at hand:
    /// its text in the faces `doc` is set in, the host's own font sources
    /// among them, and its pictures from `picture`, which answers the file of
    /// the one a key names.
    pub fn add_beside(
        &mut self,
        scene: ViewScene,
        doc: &CanvasModel,
        picture: &mut dyn FnMut(&str) -> Option<Vec<u8>>,
    ) -> Result<(), String> {
        for key in self.lacking(&scene) {
            if let Some(bytes) = picture(&key) {
                self.pictures.set(&key, &bytes);
            }
        }
        let fonts = doc.asset_resolver().unwrap_or_default();
        let fallback = doc.default_font_bytes().cloned().unwrap_or_default();
        self.write(scene, &fonts, &fallback)
    }

    /// The pictures `scene` shows and the print was not given, each once.
    fn lacking(&self, scene: &ViewScene) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for item in &scene.items {
            if let ViewItem::Image(p) = item {
                if !self.pictures.has(&p.key) && !out.contains(&p.key) {
                    out.push(p.key.clone());
                }
            }
        }
        out
    }

    fn write(
        &mut self,
        mut scene: ViewScene,
        fonts: &dyn AssetResolver,
        fallback: &Bytes,
    ) -> Result<(), String> {
        let size = (scene.width, scene.height);
        if scene.background != Rgba::WHITE {
            let all = ViewRect::new(0.0, 0.0, size.0, size.1);
            let paper = ViewItem::FillRect(all, scene.background);
            scene.items.insert(0, paper);
        }
        let painted = self
            .painter
            .paint_for_file(&scene, fonts, fallback, &|picture| {
                self.pictures.image(picture)
            });
        for face in &painted.misses.faces {
            let name = name_of(face);
            if !self.missing.contains(&name) {
                self.missing.push(name);
            }
        }
        for (id, face, bytes) in painted.faces {
            let known = self.setting.faces.0.contains_key(&id);
            if !known && !fs_type_allows_embedding(&bytes, 0) {
                self.outlined.push(name_of(&face));
            }
            self.setting.faces.0.entry(id).or_insert(bytes);
        }
        let page = BuiltPage::of_list(self.session.pages_done(), size, painted.list);
        self.session
            .add_page(&self.setting.input(), &page)
            .map_err(|e| e.to_string())
    }

    /// Give the print a picture, as its file has it, under the key its pages
    /// name it with. `false` when the engine cannot read it: the pages are
    /// then without it.
    pub fn set_picture(&mut self, key: &str, bytes: &[u8]) -> bool {
        self.pictures.set(key, bytes)
    }

    /// Let the pictures go; the next page asks again for the ones it shows.
    pub fn forget_pictures(&mut self) {
        self.pictures.forget(None);
    }

    /// The keys of the pictures the last page lacks.
    pub fn pictures_wanted(&self) -> &[String] {
        &self.pictures_wanted
    }

    /// The stand-in faces the last page lacks.
    pub fn stand_ins_wanted(&self) -> &[StandInFace] {
        &self.stand_ins_wanted
    }

    /// How many pages are written.
    pub fn pages(&self) -> usize {
        self.session.pages_done()
    }

    /// The file.
    pub fn finish(self) -> Result<PrintedPdf, String> {
        let pages = self.session.pages_done();
        let done = self
            .session
            .finish(&self.setting.input())
            .map_err(|e| e.to_string())?;
        Ok(PrintedPdf {
            bytes: done.bytes,
            pages,
            missing: self.missing,
            outlined: self.outlined,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use paged_view_scene::{PathSeg, StrokeStyle, TextBox, TextRun, Underline, ViewPicture};

    fn inter() -> FontEntry {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../corpus/fonts/Inter.ttf");
        FontEntry {
            family: "Inter".into(),
            style: None,
            bytes: std::fs::read(path).expect("the repository's Inter").into(),
        }
    }

    fn page(words: &str, family: &str, weight: u16) -> ViewScene {
        let mut scene = ViewScene::new(595.0, 842.0, Rgba::WHITE);
        let face = scene.face(family, weight, false);
        let rect = ViewRect::new(50.0, 60.0, 300.0, 15.0);
        let line = vec![PathSeg::Move(50.0, 80.0), PathSeg::Line(350.0, 80.0)];
        scene.items = vec![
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
                    text: words.into(),
                }],
                ..Default::default()
            }),
            ViewItem::Stroke(line, StrokeStyle::solid(0.5, Rgba::rgb(0x2B6CB0))),
        ];
        scene
    }

    fn png() -> Vec<u8> {
        let pixels = [[255u8, 0, 0, 255]; 8].concat();
        paged_raster::encode_rgba8_png(&pixels, 4, 2).expect("a png")
    }

    #[test]
    fn pages_come_one_by_one_and_their_text_can_be_read() {
        let fonts = [inter()];
        let mut print = ViewPrint::begin(Some("Umsätze".into())).expect("a print");
        for (words, weight) in [("Sum 1234", 400), ("Total 5678", 700)] {
            let scene = page(words, "Inter", weight).encode();
            assert_eq!(print.add(&scene, &fonts, false), Ok(true));
        }
        assert_eq!(print.pages(), 2);
        let pdf = print.finish().expect("a file");
        assert_eq!(pdf.pages, 2);
        assert!(pdf.missing.is_empty() && pdf.outlined.is_empty());
        let file = lopdf::Document::load_mem(&pdf.bytes).expect("a PDF");
        let pages = file.get_pages();
        let size = file
            .get_dictionary(pages[&1])
            .and_then(|p| p.get(b"MediaBox"))
            .and_then(|b| b.as_array())
            .expect("a media box");
        let size: Vec<f32> = size.iter().map(|v| v.as_float().unwrap()).collect();
        assert_eq!(size, [0.0, 0.0, 595.0, 842.0]);
        let text = |n: u32| file.extract_text(&[n]).expect("its text").replace(' ', "");
        assert!(text(1).contains("Sum1234"), "{}", text(1));
        assert!(text(2).contains("Total5678"), "{}", text(2));
        // Two weights of one file are two fonts of the PDF.
        let fonts = file.objects.values().filter_map(|o| o.as_dict().ok());
        let faces = fonts.filter(|d| d.has(b"FontFile2")).count();
        assert_eq!(faces, 2);
    }

    #[test]
    fn a_page_waits_for_its_pictures_and_stand_ins() {
        let mut print = ViewPrint::begin(None).expect("a print");
        let mut scene = page("Sum", "Calibri", 400);
        let at = ViewRect::new(50.0, 100.0, 40.0, 20.0);
        scene.items.push(ViewItem::Image(ViewPicture::new("a", at)));
        let bytes = scene.encode();
        assert_eq!(print.add(&bytes, &[inter()], false), Ok(false));
        assert_eq!(
            (print.pages(), print.pictures_wanted()),
            (0, &["a".to_string()][..])
        );
        assert_eq!(print.stand_ins_wanted()[0].family, "Carlito");
        assert!(print.set_picture("a", &png()));
        let carlito = FontEntry {
            family: "Carlito".into(),
            ..inter()
        };
        assert_eq!(print.add(&bytes, &[inter(), carlito], false), Ok(true));
        // Without the stand-in the text shows in the first face, and without
        // any face in the one to fall back on.
        print.fall_back_on(Some(inter().bytes));
        assert_eq!(print.add(&bytes, &[], true), Ok(true));
        print.forget_pictures();
        assert_eq!(print.add(&bytes, &[inter()], true), Ok(true));
        let pdf = print.finish().expect("a file");
        assert_eq!(
            (pdf.pages, &pdf.missing[..]),
            (3, &["Calibri".to_string()][..])
        );
        let file = lopdf::Document::load_mem(&pdf.bytes).expect("a PDF");
        let images = file.objects.values().filter_map(|o| o.as_stream().ok());
        let images = images.filter(|s| {
            matches!(
                s.dict.get(b"Subtype").and_then(|t| t.as_name()),
                Ok(b"Image")
            )
        });
        // Shown on two pages, written once.
        assert_eq!(images.count(), 1);
    }

    #[test]
    fn a_page_that_is_no_scene_leaves_the_print_as_it_was() {
        let mut print = ViewPrint::begin(None).expect("a print");
        assert!(print.add(b"PVS1", &[inter()], false).is_err());
        let scene = page("Sum", "Inter", 400).encode();
        assert_eq!(print.add(&scene, &[inter()], false), Ok(true));
        assert_eq!(print.finish().expect("a file").pages, 1);
    }
}
