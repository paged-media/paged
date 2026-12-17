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

//! `cover-studies.idml` — the second document of the Direct Layout
//! journeys: four single-sided A4 pages of cover sketches for
//! `fieldwork-issue-04` ([`super::fieldwork`]). The multi-document and
//! file-replacement journeys open it beside (or over) the issue, so it is
//! small and unlike the issue at a glance: one master, one paragraph
//! style ([`STYLE_COVER_LINE_NAME`]), one placed picture ([`IMAGE_FILE`]
//! on p1).

use crate::builders::designmap::{write_designmap, DesignMap};
use crate::builders::master::{write_master, Master};
use crate::builders::page_item::{PageItem, Rect};
use crate::builders::resources::{
    container_xml, fonts_xml, graphic_xml_with_extras, styles_xml_with_raw, ExtraColor,
};
use crate::builders::spread::{write_spread, MarginPreference, Spread};
use crate::builders::story::{write_story, Paragraph, Story};
use crate::builders::xml_folder::{backing_story_xml, mapping_xml, tags_xml};
use crate::geometry::translate;
use crate::ids::self_id;
use crate::package::Sample;
use crate::xml::XmlBuilder;

use super::fieldwork::{placed, tif_of, PAGE_H_PT, PAGE_W_PT};

pub const SAMPLE: &str = "cover-studies";
pub const PAGE_COUNT: usize = 4;
pub const MASTER_NAME: &str = "A-Cover";
pub const STYLE_COVER_LINE: &str = "ParagraphStyle/Cover line";
pub const STYLE_COVER_LINE_NAME: &str = "Cover line";
pub const IMAGE_FILE: &str = "fold-detail.tif";
pub const IMAGE_FRAME_NAME: &str = "Fold detail";
pub const IMAGE_SIZE: (u32, u32) = (360, 480);
/// The cover line of each page.
pub const COVER_LINES: [&str; PAGE_COUNT] = [
    "Cover study A",
    "Cover study B",
    "Cover study C",
    "Cover study D",
];

const MARGIN: f32 = 48.0;
const COLOR_SKY: &str = "Color/CoverStudiesSky";

/// `fold-detail.tif`'s pixels: a cool ground with one pale diagonal fold.
pub fn fold_detail_rgb() -> Vec<u8> {
    let (w, h) = IMAGE_SIZE;
    let mut px = Vec::with_capacity((w * h * 3) as usize);
    for y in 0..h {
        for x in 0..w {
            let u = x as f32 / w as f32;
            let v = y as f32 / h as f32;
            let ground = [0.32 + 0.2 * v, 0.44 + 0.15 * v, 0.58 - 0.1 * u];
            let fold = (1.0 - ((u - v * 0.8 - 0.1).abs() * 8.0)).clamp(0.0, 1.0);
            let c = ground.map(|g| g + (0.95 - g) * fold);
            px.extend(c.map(|ch| (ch.clamp(0.0, 1.0) * 255.0).round() as u8));
        }
    }
    px
}

/// `fold-detail.tif`: [`fold_detail_rgb`] as an LZW-compressed TIFF.
pub fn fold_detail_tif() -> Vec<u8> {
    tif_of(IMAGE_SIZE, &fold_detail_rgb())
}

fn frame(id: String, name: &str, x: f32, y: f32, w: f32, h: f32) -> Rect {
    Rect {
        self_id: id,
        width_pt: w,
        height_pt: h,
        item_transform: translate(x, y),
        fill_color: None,
        stroke_color: None,
        stroke_weight_pt: None,
        parent_story: None,
        next_text_frame: None,
        previous_text_frame: None,
        extra_attrs: vec![("Name".to_string(), name.to_string())],
        blending: None,
        drop_shadow: None,
        placed_image: None,
        text_wrap: None,
        anchored_setting: None,
        frame_effects: Vec::new(),
        text_frame_pref: None,
        custom_subpaths: None,
    }
}

fn styles() -> Vec<u8> {
    styles_xml_with_raw(&format!(
        "<RootParagraphStyleGroup><ParagraphStyle Self=\"{STYLE_COVER_LINE}\" \
Name=\"{STYLE_COVER_LINE_NAME}\" PointSize=\"54\" FontStyle=\"Bold\" FillColor=\"{COLOR_SKY}\">\
<Properties><AppliedFont type=\"string\">Open Sans</AppliedFont>\
<Leading type=\"unit\">60</Leading></Properties></ParagraphStyle></RootParagraphStyleGroup>"
    ))
}

/// A single-sided A4 document.
fn preferences() -> Vec<u8> {
    let mut b = XmlBuilder::new();
    b.write_decl();
    b.start(
        "idPkg:Preferences",
        &[
            (
                "xmlns:idPkg",
                "http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging",
            ),
            ("DOMVersion", "20.0"),
        ],
    );
    b.empty(
        "DocumentPreference",
        &[
            ("PageHeight", "841.89"),
            ("PageWidth", "595.276"),
            ("PagesPerDocument", "4"),
            ("FacingPages", "false"),
        ],
    );
    b.empty("TextPreference", &[("UseOpticalSize", "false")]);
    b.end("idPkg:Preferences");
    b.into_bytes()
}

/// `write_master` with a name, as InDesign splits it.
fn named_master(m: &Master) -> Vec<u8> {
    let bare = m.self_id.trim_start_matches("MasterSpread/");
    let xml = String::from_utf8(write_master(m)).expect("master xml is utf-8");
    xml.replacen(
        &format!("<MasterSpread Self=\"{bare}\" Name=\"$ID/None\""),
        &format!("<MasterSpread Self=\"{bare}\" Name=\"{MASTER_NAME}\" NamePrefix=\"A\" BaseName=\"Cover\""),
        1,
    )
    .into_bytes()
}

pub fn build() -> Sample {
    let master_id = self_id(SAMPLE, "MasterSpread", 0);
    let master = named_master(&Master {
        self_id: format!("MasterSpread/{master_id}"),
        page_self_id: self_id(SAMPLE, "MasterPage", 0),
        page_width_pt: PAGE_W_PT,
        page_height_pt: PAGE_H_PT,
        page_items: Vec::new(),
    });

    let mut stories = Vec::new();
    let mut spreads = Vec::new();
    for (i, line) in COVER_LINES.iter().enumerate() {
        let seq = i as u32;
        let story_id = self_id(SAMPLE, "Story", seq);
        stories.push((
            story_id.clone(),
            write_story(&Story {
                self_id: story_id.clone(),
                paragraphs: vec![Paragraph::plain(*line)
                    .with_para_attrs(vec![("AppliedParagraphStyle", STYLE_COVER_LINE)])],
                extra_story_attrs: Vec::new(),
            }),
        ));
        let mut items: Vec<PageItem> = Vec::new();
        if i == 0 {
            let mut picture = frame(
                self_id(SAMPLE, "Rectangle", 0),
                IMAGE_FRAME_NAME,
                MARGIN,
                200.0,
                PAGE_W_PT - 2.0 * MARGIN,
                560.0,
            );
            picture.placed_image = Some(placed(
                IMAGE_FILE,
                self_id(SAMPLE, "Image", 0),
                IMAGE_SIZE,
                fold_detail_tif(),
            ));
            items.push(picture.into());
        }
        let mut line_frame = frame(
            self_id(SAMPLE, "TextFrame", seq),
            "Cover line",
            MARGIN,
            MARGIN,
            PAGE_W_PT - 2.0 * MARGIN,
            140.0,
        );
        line_frame.parent_story = Some(story_id);
        items.push(line_frame.into());
        let spread_id = self_id(SAMPLE, "Spread", seq);
        spreads.push((
            spread_id.clone(),
            write_spread(&Spread {
                self_id: spread_id,
                page_self_id: self_id(SAMPLE, "Page", seq),
                page_name: (i + 1).to_string(),
                applied_master: format!("MasterSpread/{master_id}"),
                page_width_pt: PAGE_W_PT,
                page_height_pt: PAGE_H_PT,
                page_items: items,
                override_list: Vec::new(),
                margins: Some(MarginPreference::symmetric(MARGIN, MARGIN, MARGIN, MARGIN)),
                item_transform: None,
            }),
        ));
    }

    let designmap = write_designmap(&DesignMap {
        self_id: "d".to_string(),
        master_spreads: vec![master_id.clone()],
        spreads: spreads.iter().map(|(id, _)| id.clone()).collect(),
        stories: stories.iter().map(|(id, _)| id.clone()).collect(),
    });

    Sample {
        container_xml: container_xml(),
        designmap_xml: designmap,
        graphic_xml: graphic_xml_with_extras(&[ExtraColor {
            self_id: COLOR_SKY.to_string(),
            name: "Sky".to_string(),
            space: "CMYK",
            value: "70 30 0 10".to_string(),
        }]),
        fonts_xml: fonts_xml(),
        styles_xml: styles(),
        preferences_xml: preferences(),
        backing_story_xml: backing_story_xml(),
        tags_xml: tags_xml(),
        mapping_xml: mapping_xml(),
        master_spreads: vec![(master_id, master)],
        spreads,
        stories,
    }
}
