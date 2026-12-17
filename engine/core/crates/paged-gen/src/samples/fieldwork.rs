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

//! `fieldwork-issue-04.idml` — the reference publication of the editor's
//! Direct Layout programme: "Fieldwork · Issue 04", a fictional magazine
//! about paper and print. Every Direct Layout journey starts from it, so
//! it carries exactly the scene the design brief describes, and the
//! editor's harness (`apps/editor/apps/canvas/tests/drivers`) opens it by
//! name.
//!
//! Like `annual-base`, a realistic document, not a fidelity fixture: no
//! reference PDF, no threshold. What a journey relies on:
//!
//!   * 96 A4 pages, facing (p1 a single recto, pp2–95 reader spreads, p96
//!     a single verso), 3 mm bleed;
//!   * masters `A-Standard` and `B-Feature`;
//!   * two sections: front matter pp1–4 in lower-case roman (i–iv), the
//!     features from p5 in arabic, starting at 5, so a page's folio is its
//!     ordinal from there on;
//!   * four layers, bottom first: `Background` (locked), `Artwork`,
//!     `Type`, `Folio` (locked);
//!   * the paragraph style `Feature title`, used twelve times on eight
//!     pages ([`FEATURE_TITLES`]); one use, the headline on p6, carries a
//!     local leading ([`HEADLINE_LOCAL_LEADING_PT`] over the style's
//!     [`FEATURE_TITLE_LEADING_PT`]);
//!   * on p6 the four-word headline [`HEADLINE`] in the frame `Headline`,
//!     with `Red fold detail` (a vector path) and `Paper texture` (the
//!     locked background);
//!   * the feature's story threaded p6 → p7 → p9 (`Final frame`), ending
//!     overset;
//!   * on p7 the picture frame `Paper fold` placing [`IMAGE_FILE`] (drawn
//!     here, embedded, and written beside the IDML by `paged-gen links`);
//!   * on p8 the table `Paper weights`, whose cell B3 reads [`B3_TEXT`].
//!
//! Its companion, `cover-studies` ([`super::cover_studies`]), is the
//! second open document of the multi-document journeys.

use std::io::Cursor;

use crate::builders::designmap::{
    write_designmap_with_markers, DesignMap, LayerDef, MarkerResources, SectionDef,
};
use crate::builders::master::{write_facing_master, FacingMaster};
use crate::builders::page_item::{
    PageItem, PathPoint, PlacedImage, Polygon, PolygonSubPath, Rect, TextFramePref,
};
use crate::builders::resources::{
    container_xml, fonts_xml, graphic_xml_with_extras, styles_xml_with_raw, ExtraColor,
};
use crate::builders::spread::{
    write_facing_spread, write_spread, FacingPage, FacingSpread, MarginPreference, Spread,
};
use crate::builders::story::{write_story, Cell, Paragraph, Story, Table};
use crate::builders::xml_folder::{backing_story_xml, mapping_xml, tags_xml};
use crate::geometry::translate;
use crate::ids::self_id;
use crate::package::Sample;
use crate::xml::{format_f32, XmlBuilder};

pub const SAMPLE: &str = "fieldwork-issue-04";

/// A4 portrait.
pub const PAGE_W_PT: f32 = 595.276;
pub const PAGE_H_PT: f32 = 841.89;
pub const PAGE_COUNT: usize = 96;
/// 3 mm.
pub const BLEED_PT: f32 = 8.504;

const MARGIN_TOP: f32 = 57.0;
const MARGIN_BOTTOM: f32 = 71.0;
const MARGIN_INSIDE: f32 = 48.0;
const MARGIN_OUTSIDE: f32 = 57.0;
const LIVE_W: f32 = PAGE_W_PT - MARGIN_INSIDE - MARGIN_OUTSIDE;
const GUTTER: f32 = 14.0;
const COLUMN_W: f32 = (LIVE_W - GUTTER) / 2.0;

pub const MASTER_A_NAME: &str = "A-Standard";
pub const MASTER_B_NAME: &str = "B-Feature";

pub const STYLE_FEATURE_TITLE: &str = "ParagraphStyle/Feature title";
pub const STYLE_FEATURE_TITLE_NAME: &str = "Feature title";
pub const STYLE_BODY: &str = "ParagraphStyle/Body";
pub const STYLE_STANDFIRST: &str = "ParagraphStyle/Standfirst";
pub const STYLE_CAPTION: &str = "ParagraphStyle/Caption";
pub const STYLE_SECTION_HEAD: &str = "ParagraphStyle/Section head";
pub const STYLE_MASTHEAD: &str = "ParagraphStyle/Masthead";
pub const STYLE_FOLIO: &str = "ParagraphStyle/Folio";
pub const STYLE_RUNNING_HEAD: &str = "ParagraphStyle/Running head";
pub const STYLE_TABLE_HEAD: &str = "ParagraphStyle/Table head";
pub const STYLE_TABLE_BODY: &str = "ParagraphStyle/Table body";

pub const FEATURE_TITLE_POINT_SIZE_PT: f32 = 96.0;
pub const FEATURE_TITLE_LEADING_PT: f32 = 112.0;
/// The headline's local leading: the one preserved override of the
/// style-impact review.
pub const HEADLINE_LOCAL_LEADING_PT: f32 = 106.0;

/// The four-word headline on p6.
pub const HEADLINE: &str = "The shape of paper";
/// Physical (1-based) page of the headline.
pub const HEADLINE_PAGE: usize = 6;

/// Every use of `Feature title`: (physical page, text). Twelve uses on
/// eight pages; the first is the headline.
///
/// A page with two titles gives each half the live area, so its titles
/// are short words that set in two lines at the style's size.
pub const FEATURE_TITLES: [(usize, &str); 12] = [
    (6, HEADLINE),
    (10, "Quiet press"),
    (10, "Grain"),
    (18, "Cold margins"),
    (18, "Bindery notes"),
    (26, "Folding at scale"),
    (34, "Page weight"),
    (34, "Mill letters"),
    (47, "Cutting to register"),
    (58, "In the gutter"),
    (58, "Cream stock"),
    (72, "Ink that stays"),
];

/// Layers, bottom first (the engine's designmap order), with their lock.
pub const LAYERS: [(&str, bool); 4] = [
    ("Background", true),
    ("Artwork", false),
    ("Type", false),
    ("Folio", true),
];

/// The picture the feature places, and where.
pub const IMAGE_FILE: &str = "paper-fold.tif";
pub const IMAGE_FRAME_NAME: &str = "Paper fold";
pub const IMAGE_PAGE: usize = 7;
/// Its pixel size.
pub const IMAGE_SIZE: (u32, u32) = (720, 480);

pub const TABLE_NAME: &str = "Paper weights";
pub const TABLE_PAGE: usize = 8;
/// The text of cell B3: column B, the third row (the header is row 1).
pub const B3_TEXT: &str = "115 gsm";

/// The pages the feature's story is threaded through; it ends overset in
/// the last.
pub const THREAD_PAGES: [usize; 3] = [6, 7, 9];
pub const FINAL_FRAME_NAME: &str = "Final frame";

/// Front matter: pp1–4, lower-case roman.
pub const FRONT_MATTER_PAGES: usize = 4;

const NO_CHAR_STYLE: &str = "CharacterStyle/$ID/[No character style]";
const PKG_NS: (&str, &str) = (
    "xmlns:idPkg",
    "http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging",
);
const DOM_VERSION: (&str, &str) = ("DOMVersion", "20.0");

const COLOR_FOLD_RED: &str = "Color/FieldworkFoldRed";
const COLOR_PAPER_CREAM: &str = "Color/FieldworkPaperCream";
const COLOR_SLATE: &str = "Color/FieldworkSlate";

/// The pages that apply `B-Feature`: the feature spreads 6–9 and every
/// page that opens a feature.
fn uses_feature_master(page: usize) -> bool {
    (6..=9).contains(&page) || FEATURE_TITLES.iter().any(|(p, _)| *p == page)
}

/// A page's label: its folio in its section.
pub fn folio(page: usize) -> String {
    if page <= FRONT_MATTER_PAGES {
        ["i", "ii", "iii", "iv"][page - 1].to_string()
    } else {
        page.to_string()
    }
}

/// Whether a physical page is a verso (left, even) page.
fn is_verso(page: usize) -> bool {
    page.is_multiple_of(2)
}

/// Spread x of a page-local x: a verso sits left of the spine. The two
/// single-page spreads (p1, p96) put their page at x = 0.
fn spread_x(page: usize, x: f32) -> f32 {
    if page == 1 || page == PAGE_COUNT || !is_verso(page) {
        x
    } else {
        x - PAGE_W_PT
    }
}

/// Page-local x of the live area's left edge.
fn live_left(page: usize) -> f32 {
    if is_verso(page) {
        MARGIN_OUTSIDE
    } else {
        MARGIN_INSIDE
    }
}

fn margins(page: usize) -> MarginPreference {
    let (left, right) = if is_verso(page) {
        (MARGIN_OUTSIDE, MARGIN_INSIDE)
    } else {
        (MARGIN_INSIDE, MARGIN_OUTSIDE)
    };
    MarginPreference {
        top: MARGIN_TOP,
        bottom: MARGIN_BOTTOM,
        left,
        right,
        column_count: 2,
        column_gutter: GUTTER,
    }
}

// ── Text ─────────────────────────────────────────────────────────────

/// Body sentences, all invented; a page's paragraphs are picked from
/// here by its number, so the text is plausible and deterministic.
const SENTENCES: [&str; 16] = [
    "The mill at the edge of the valley runs two machines, and on a cold morning the felts steam as the first web comes through.",
    "A sheet carries its history in the grain: fold with it and the crease lies down, fold against it and the fibres break along the line.",
    "Our correspondent spent a week at a small bindery where every signature is still sewn by hand, one section at a time.",
    "Coated stock holds a dot more tightly, but an uncoated sheet gives the type a softness that many readers prefer.",
    "The folding test is simple: score the sheet, bend it slowly and watch the outer edge of the crease as it opens.",
    "Weights are given in grams per square metre, a unit that says nothing about bulk, opacity or the way a page turns.",
    "In the pressroom the sheets rest overnight so that the ink can set before the job goes to the folder.",
    "A designer who knows the stock early can choose margins that suit both the paper and the binding.",
    "Long runs reward patience; the first hundred sheets are rarely the ones that go into the finished issue.",
    "When the humidity changes, paper grows and shrinks, and the register marks drift by fractions of a millimetre.",
    "The archive keeps one copy of every issue, wrapped in tissue and stored flat in a drawer that smells faintly of cedar.",
    "Recycled fibre is shorter than virgin pulp, so the mill blends the two until the sheet folds cleanly again.",
    "A deckle edge is what remains where the pulp met the frame, and no two sheets keep quite the same line.",
    "The press operator reads the colour bar by eye first and by instrument second, and trusts both only together.",
    "Paper that has travelled needs a day in the room before it is printed, or it will curl as it dries.",
    "Every fold adds a little thickness at the spine, which is why the inner pages of a thick issue creep outwards.",
];

/// `n` sentences starting at `seed`, joined into one paragraph.
fn prose(seed: usize, n: usize) -> String {
    (0..n)
        .map(|i| SENTENCES[(seed * 7 + i * 5) % SENTENCES.len()])
        .collect::<Vec<_>>()
        .join(" ")
}

fn styled(style: &'static str, text: impl Into<String>) -> Paragraph {
    Paragraph::plain(text).with_para_attrs(vec![("AppliedParagraphStyle", style)])
}

fn story(id: &str, paragraphs: Vec<Paragraph>) -> (String, Vec<u8>) {
    (
        id.to_string(),
        write_story(&Story {
            self_id: id.to_string(),
            paragraphs,
            extra_story_attrs: Vec::new(),
        }),
    )
}

/// A one-paragraph master story whose text is the page-number marker
/// (`<?ACE 18?>`) or a literal.
fn furniture_story(id: &str, style: &str, justification: &str, text: Option<&str>) -> Vec<u8> {
    let mut b = XmlBuilder::new();
    b.write_decl();
    b.start("idPkg:Story", &[PKG_NS, DOM_VERSION]);
    b.start("Story", &[("Self", id)]);
    b.start(
        "ParagraphStyleRange",
        &[
            ("AppliedParagraphStyle", style),
            ("Justification", justification),
        ],
    );
    b.start(
        "CharacterStyleRange",
        &[("AppliedCharacterStyle", NO_CHAR_STYLE)],
    );
    b.start("Content", &[]);
    match text {
        Some(t) => b.text(t),
        None => b.write_pi("ACE", "18"),
    }
    b.end("Content");
    b.end("CharacterStyleRange");
    b.end("ParagraphStyleRange");
    b.end("Story");
    b.end("idPkg:Story");
    b.into_bytes()
}

// ── Page items ───────────────────────────────────────────────────────

fn rect(id: String, name: &str, layer: &str, x: f32, y: f32, w: f32, h: f32) -> Rect {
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
        extra_attrs: vec![
            ("Name".to_string(), name.to_string()),
            ("ItemLayer".to_string(), layer.to_string()),
        ],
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

/// A text frame in spread coordinates hosting `story`.
#[allow(clippy::too_many_arguments)]
fn text_frame(
    id: String,
    name: &str,
    layer: &str,
    story: &str,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
) -> Rect {
    Rect {
        parent_story: Some(story.to_string()),
        ..rect(id, name, layer, x, y, w, h)
    }
}

/// The red paper sculpture's outline: a folded sheet, two faces meeting
/// at a crease, drawn with curves so it reads as paper, not as a box.
fn fold_outline(w: f32, h: f32) -> Vec<PolygonSubPath> {
    vec![PolygonSubPath {
        points: vec![
            PathPoint::curve((0.0, h * 0.18), (0.0, h * 0.18), (w * 0.2, h * 0.05)),
            PathPoint::corner((w * 0.62, 0.0)),
            PathPoint::curve((w, h * 0.42), (w * 0.9, h * 0.18), (w * 0.94, h * 0.7)),
            PathPoint::corner((w * 0.7, h)),
            PathPoint::curve((w * 0.38, h * 0.55), (w * 0.5, h * 0.8), (w * 0.2, h * 0.4)),
        ],
        closed: true,
    }]
}

/// `paper-fold.tif`'s pixels, RGB8: a warm paper ground with a red fold
/// whose two faces are lit differently, soft-edged and asymmetric.
pub fn paper_fold_rgb() -> Vec<u8> {
    let (w, h) = IMAGE_SIZE;
    let mut px = Vec::with_capacity((w * h * 3) as usize);
    for y in 0..h {
        for x in 0..w {
            let u = x as f32 / w as f32;
            let v = y as f32 / h as f32;
            // Ground: cream, darker toward the lower right.
            let shade = 0.94 - 0.12 * (u * 0.4 + v * 0.6);
            let mut c = [shade, shade * 0.96, shade * 0.86];
            // The fold: a band between two slanted edges, its left face
            // lit, its right face in shadow.
            let crease = 0.52 + 0.18 * (v - 0.5);
            let d = u - crease;
            let inside = (0.24 - d.abs() - 0.1 * (v - 0.5).abs()).clamp(0.0, 0.03) / 0.03;
            let face = if d < 0.0 {
                [0.86, 0.2, 0.16]
            } else {
                [0.6, 0.1, 0.09]
            };
            for (ch, f) in c.iter_mut().zip(face) {
                *ch += (f - *ch) * inside;
            }
            px.extend(c.map(|ch| (ch.clamp(0.0, 1.0) * 255.0).round() as u8));
        }
    }
    px
}

/// `paper-fold.tif`: [`paper_fold_rgb`] as an LZW-compressed TIFF.
pub fn paper_fold_tif() -> Vec<u8> {
    tif_of(IMAGE_SIZE, &paper_fold_rgb())
}

pub(crate) fn tif_of((w, h): (u32, u32), rgb: &[u8]) -> Vec<u8> {
    use tiff::encoder::{colortype, Compression, Predictor, TiffEncoder};
    let mut out = Cursor::new(Vec::new());
    TiffEncoder::new(&mut out)
        .expect("a TIFF header")
        .with_compression(Compression::Lzw)
        .with_predictor(Predictor::Horizontal)
        .write_image::<colortype::RGB8>(w, h, rgb)
        .expect("a TIFF of a valid buffer");
    out.into_inner()
}

pub(crate) fn placed(
    file: &str,
    image_id: String,
    size: (u32, u32),
    bytes: Vec<u8>,
) -> PlacedImage {
    PlacedImage {
        link_resource_uri: format!("file:{file}"),
        fitting: "FillProportionally",
        left_crop: 0.0,
        top_crop: 0.0,
        right_crop: 0.0,
        bottom_crop: 0.0,
        image_self_id: image_id,
        image_w_pt: size.0 as f32,
        image_h_pt: size.1 as f32,
        image_item_transform: None,
        effective_ppi: None,
        actual_ppi: None,
        color_space: Some("$ID/RGB"),
        inline_bytes: Some(bytes),
        clipping_path: None,
        pdf: None,
    }
}

/// The table on p8: four columns, a header row and four body rows.
fn paper_weights_table(id: String) -> Table {
    let rows: [[&str; 4]; 5] = [
        ["Stock", "Weight", "Finish", "Used for"],
        ["Valley Bond", "90 gsm", "Uncoated", "Body pages"],
        ["Harbour Matt", B3_TEXT, "Matt", "Feature pages"],
        ["Cedar Wove", "150 gsm", "Wove", "Inserts"],
        ["Slate Card", "300 gsm", "Silk", "Cover"],
    ];
    let mut cells = Vec::new();
    // Column-major, as the builder expects.
    for col in 0..4 {
        for (r, row) in rows.iter().enumerate() {
            let style = if r == 0 {
                STYLE_TABLE_HEAD
            } else {
                STYLE_TABLE_BODY
            };
            let mut cell = Cell::plain("");
            cell.paragraphs = vec![styled(style, row[col])];
            if r == 0 {
                cell.fill_color = Some(COLOR_PAPER_CREAM.to_string());
            }
            cells.push(cell);
        }
    }
    Table {
        self_id: id,
        header_row_count: 1,
        footer_row_count: 0,
        body_row_count: 4,
        column_count: 4,
        applied_table_style: None,
        row_heights_pt: vec![24.0; 5],
        column_widths_pt: vec![150.0, 100.0, 100.0, LIVE_W - 350.0],
        cells,
        extra_row_attrs: Vec::new(),
    }
}

// ── Resources ────────────────────────────────────────────────────────

fn colors() -> Vec<ExtraColor> {
    vec![
        ExtraColor {
            self_id: COLOR_FOLD_RED.to_string(),
            name: "Fold red".to_string(),
            space: "CMYK",
            value: "0 88 85 6".to_string(),
        },
        ExtraColor {
            self_id: COLOR_PAPER_CREAM.to_string(),
            name: "Paper cream".to_string(),
            space: "CMYK",
            value: "0 3 12 2".to_string(),
        },
        ExtraColor {
            self_id: COLOR_SLATE.to_string(),
            name: "Slate".to_string(),
            space: "CMYK",
            value: "45 25 15 55".to_string(),
        },
    ]
}

/// One `<ParagraphStyle>`: the face as typed `<Properties>` children (the
/// spelling InDesign reads), leading among them.
fn paragraph_style(
    self_id: &str,
    size: f32,
    leading: f32,
    face: &str,
    fill: &str,
    extra: &str,
) -> String {
    let name = self_id.trim_start_matches("ParagraphStyle/");
    format!(
        "<ParagraphStyle Self=\"{self_id}\" Name=\"{name}\" PointSize=\"{size}\" \
FontStyle=\"{face}\" FillColor=\"{fill}\"{extra}>\
<Properties><AppliedFont type=\"string\">Open Sans</AppliedFont>\
<Leading type=\"unit\">{leading}</Leading></Properties></ParagraphStyle>",
        size = format_f32(size),
        leading = format_f32(leading),
    )
}

fn styles() -> Vec<u8> {
    let ink = "Color/Black";
    let styles = [
        paragraph_style(
            STYLE_FEATURE_TITLE,
            FEATURE_TITLE_POINT_SIZE_PT,
            FEATURE_TITLE_LEADING_PT,
            "Bold",
            COLOR_FOLD_RED,
            " Tracking=\"-20\"",
        ),
        paragraph_style(STYLE_BODY, 9.5, 13.5, "Regular", ink, " SpaceAfter=\"6\""),
        paragraph_style(
            STYLE_STANDFIRST,
            15.0,
            20.0,
            "Regular",
            COLOR_SLATE,
            " SpaceAfter=\"8\"",
        ),
        paragraph_style(STYLE_CAPTION, 8.0, 10.5, "Italic", COLOR_SLATE, ""),
        paragraph_style(
            STYLE_SECTION_HEAD,
            24.0,
            28.0,
            "Bold",
            ink,
            " SpaceAfter=\"12\"",
        ),
        paragraph_style(STYLE_MASTHEAD, 88.0, 92.0, "Bold", COLOR_FOLD_RED, ""),
        paragraph_style(STYLE_FOLIO, 8.0, 10.0, "Bold", ink, ""),
        paragraph_style(STYLE_RUNNING_HEAD, 7.5, 10.0, "Regular", COLOR_SLATE, ""),
        paragraph_style(STYLE_TABLE_HEAD, 8.5, 11.0, "Bold", ink, ""),
        paragraph_style(STYLE_TABLE_BODY, 8.5, 11.0, "Regular", ink, ""),
    ];
    styles_xml_with_raw(&format!(
        "<RootParagraphStyleGroup>{}</RootParagraphStyleGroup>",
        styles.concat()
    ))
}

/// `Resources/Preferences.xml`: a facing A4 document with a 3 mm bleed.
fn preferences() -> Vec<u8> {
    let w = format_f32(PAGE_W_PT);
    let h = format_f32(PAGE_H_PT);
    let bleed = format_f32(BLEED_PT);
    let pages = PAGE_COUNT.to_string();
    let mut b = XmlBuilder::new();
    b.write_decl();
    b.start("idPkg:Preferences", &[PKG_NS, DOM_VERSION]);
    b.empty(
        "DocumentPreference",
        &[
            ("PageHeight", &h),
            ("PageWidth", &w),
            ("PagesPerDocument", &pages),
            ("FacingPages", "true"),
            ("DocumentBleedTopOffset", &bleed),
            ("DocumentBleedBottomOffset", &bleed),
            ("DocumentBleedInsideOrLeftOffset", &bleed),
            ("DocumentBleedOutsideOrRightOffset", &bleed),
            ("DocumentBleedUniformSize", "true"),
            ("PageBinding", "LeftToRight"),
        ],
    );
    b.empty("TextPreference", &[("UseOpticalSize", "false")]);
    b.end("idPkg:Preferences");
    b.into_bytes()
}

// ── Build ────────────────────────────────────────────────────────────

/// Deterministic ids, one counter per kind.
struct Ids {
    story: u32,
    frame: u32,
}

impl Ids {
    fn story(&mut self) -> String {
        self.story += 1;
        self_id(SAMPLE, "Story", self.story)
    }
    fn frame(&mut self) -> String {
        self.frame += 1;
        self_id(SAMPLE, "Frame", self.frame)
    }
}

pub fn build() -> Sample {
    let layer = |name: &str| -> String {
        let i = LAYERS
            .iter()
            .position(|(n, _)| *n == name)
            .expect("a layer");
        self_id(SAMPLE, "Layer", i as u32)
    };
    let (bg, art, ty, fo) = (
        layer("Background"),
        layer("Artwork"),
        layer("Type"),
        layer("Folio"),
    );
    let mut ids = Ids { story: 0, frame: 0 };
    let mut stories: Vec<(String, Vec<u8>)> = Vec::new();

    // ── Masters: folios and running heads on the locked Folio layer, each
    // in its own story (a master story shared with a body frame is skipped).
    let master_ids = [
        self_id(SAMPLE, "MasterSpread", 0),
        self_id(SAMPLE, "MasterSpread", 1),
    ];
    let foot_y = PAGE_H_PT - MARGIN_BOTTOM + 24.0;
    let head_y = MARGIN_TOP - 30.0;
    let mut masters: Vec<(String, Vec<u8>)> = Vec::new();
    for (m, (prefix, base)) in [("A", "Standard"), ("B", "Feature")].iter().enumerate() {
        let mut items: Vec<PageItem> = Vec::new();
        let mut furniture = |name: &str, text: Option<&str>, verso: bool, y: f32, style: &str| {
            let id = ids.story();
            let justification = if verso { "LeftAlign" } else { "RightAlign" };
            stories.push((id.clone(), furniture_story(&id, style, justification, text)));
            let x = if verso {
                MARGIN_OUTSIDE - PAGE_W_PT
            } else {
                MARGIN_INSIDE
            };
            items.push(text_frame(ids.frame(), name, &fo, &id, x, y, LIVE_W, 14.0).into());
        };
        furniture("Page number", None, true, foot_y, STYLE_FOLIO);
        furniture("Page number", None, false, foot_y, STYLE_FOLIO);
        let head = if m == 0 {
            "Fieldwork · Issue 04"
        } else {
            "Fieldwork · Feature"
        };
        furniture("Running head", Some(head), true, head_y, STYLE_RUNNING_HEAD);
        furniture(
            "Running head",
            Some(head),
            false,
            head_y,
            STYLE_RUNNING_HEAD,
        );
        masters.push((
            master_ids[m].clone(),
            write_facing_master(&FacingMaster {
                self_id: format!("MasterSpread/{}", master_ids[m]),
                name_prefix: prefix.to_string(),
                base_name: base.to_string(),
                verso_page_self_id: self_id(SAMPLE, "MasterPage", 2 * m as u32),
                recto_page_self_id: self_id(SAMPLE, "MasterPage", 2 * m as u32 + 1),
                page_width_pt: PAGE_W_PT,
                page_height_pt: PAGE_H_PT,
                page_items: items,
            }),
        ));
    }

    // ── Page items, per physical page (1-based).
    let mut items: Vec<Vec<PageItem>> = (0..=PAGE_COUNT).map(|_| Vec::new()).collect();
    let top = MARGIN_TOP;

    // p1: the cover.
    {
        let id = ids.story();
        stories.push(story(
            &id,
            vec![
                styled(STYLE_MASTHEAD, "Fieldwork"),
                styled(
                    STYLE_STANDFIRST,
                    "Issue 04 · Paper, print and the people who make them",
                ),
            ],
        ));
        items[1].push(
            text_frame(
                ids.frame(),
                "Masthead",
                &ty,
                &id,
                MARGIN_INSIDE,
                top + 40.0,
                LIVE_W,
                260.0,
            )
            .into(),
        );
    }
    // pp2–4: contents, a letter, the colophon.
    {
        let id = ids.story();
        let mut paragraphs = vec![styled(STYLE_SECTION_HEAD, "Contents")];
        for (page, title) in FEATURE_TITLES {
            paragraphs.push(styled(STYLE_BODY, format!("{title}\t{page}")));
        }
        stories.push(story(&id, paragraphs));
        items[2].push(
            text_frame(
                ids.frame(),
                "Contents",
                &ty,
                &id,
                spread_x(2, live_left(2)),
                top,
                LIVE_W,
                400.0,
            )
            .into(),
        );
        let id = ids.story();
        stories.push(story(
            &id,
            vec![
                styled(STYLE_SECTION_HEAD, "From the editors"),
                styled(STYLE_BODY, prose(3, 4)),
                styled(STYLE_BODY, prose(4, 3)),
            ],
        ));
        items[3].push(
            text_frame(
                ids.frame(),
                "Letter",
                &ty,
                &id,
                spread_x(3, live_left(3)),
                top,
                LIVE_W,
                400.0,
            )
            .into(),
        );
        let id = ids.story();
        stories.push(story(
            &id,
            vec![
                styled(STYLE_SECTION_HEAD, "Colophon"),
                styled(
                    STYLE_BODY,
                    "Fieldwork is an independent magazine about paper, print and the craft between them. \
Issue 04 is set in Open Sans and printed on four stocks, listed on page 8.",
                ),
            ],
        ));
        items[4].push(
            text_frame(
                ids.frame(),
                "Colophon",
                &ty,
                &id,
                spread_x(4, live_left(4)),
                top,
                LIVE_W,
                300.0,
            )
            .into(),
        );
    }

    // The feature, pp6–9.
    // p6: the headline, its standfirst, the red fold and the paper texture.
    {
        let p = HEADLINE_PAGE;
        let id = ids.story();
        let mut headline = styled(STYLE_FEATURE_TITLE, HEADLINE);
        headline.leading = Some(HEADLINE_LOCAL_LEADING_PT);
        stories.push(story(&id, vec![headline]));
        let mut texture = rect(
            ids.frame(),
            "Paper texture",
            &bg,
            spread_x(p, -BLEED_PT),
            -BLEED_PT,
            PAGE_W_PT + BLEED_PT,
            PAGE_H_PT + 2.0 * BLEED_PT,
        );
        texture.fill_color = Some(COLOR_PAPER_CREAM.to_string());
        items[p].push(texture.into());
        items[p].push(
            Polygon {
                self_id: ids.frame(),
                item_transform: translate(spread_x(p, live_left(p) + COLUMN_W + GUTTER), 520.0),
                fill_color: Some(COLOR_FOLD_RED.to_string()),
                stroke_color: None,
                stroke_weight_pt: None,
                extra_attrs: vec![
                    ("Name".to_string(), "Red fold detail".to_string()),
                    ("ItemLayer".to_string(), art.clone()),
                ],
                subpaths: fold_outline(COLUMN_W, 230.0),
                text_path: None,
            }
            .into(),
        );
        items[p].push(
            text_frame(
                ids.frame(),
                "Headline",
                &ty,
                &id,
                spread_x(p, live_left(p)),
                top + 20.0,
                LIVE_W,
                350.0,
            )
            .into(),
        );
        let id = ids.story();
        stories.push(story(
            &id,
            vec![styled(
                STYLE_STANDFIRST,
                "How a single sheet becomes a structure: a week of folding tests, a table of stocks \
and a photograph that took four hundred tries.",
            )],
        ));
        items[p].push(
            text_frame(
                ids.frame(),
                "Standfirst",
                &ty,
                &id,
                spread_x(p, live_left(p)),
                430.0,
                LIVE_W,
                80.0,
            )
            .into(),
        );
    }
    // The threaded story: p6 → p7 → p9, about twice what the three frames
    // hold, so it ends overset.
    let feature_story = ids.story();
    stories.push(story(
        &feature_story,
        (0..30)
            .map(|i| styled(STYLE_BODY, prose(i + 11, 2)))
            .collect(),
    ));
    let thread: Vec<String> = THREAD_PAGES.iter().map(|_| ids.frame()).collect();
    let thread_geometry = [(520.0, 230.0), (420.0, 350.0), (top, 200.0)];
    for (i, page) in THREAD_PAGES.iter().enumerate() {
        let (y, h) = thread_geometry[i];
        let name = if i + 1 == THREAD_PAGES.len() {
            FINAL_FRAME_NAME
        } else {
            "Feature column"
        };
        let mut frame = text_frame(
            thread[i].clone(),
            name,
            &ty,
            &feature_story,
            spread_x(*page, live_left(*page)),
            y,
            COLUMN_W,
            h,
        );
        frame.previous_text_frame = i.checked_sub(1).map(|j| thread[j].clone());
        frame.next_text_frame = thread.get(i + 1).cloned();
        items[*page].push(frame.into());
    }
    // p7: the photograph and its caption.
    {
        let p = IMAGE_PAGE;
        let mut frame = rect(
            ids.frame(),
            IMAGE_FRAME_NAME,
            &art,
            spread_x(p, live_left(p)),
            top,
            432.0,
            288.0,
        );
        frame.placed_image = Some(placed(
            IMAGE_FILE,
            self_id(SAMPLE, "Image", 0),
            IMAGE_SIZE,
            paper_fold_tif(),
        ));
        items[p].push(frame.into());
        let id = ids.story();
        stories.push(story(
            &id,
            vec![styled(
                STYLE_CAPTION,
                "The paper fold, photographed in raking light on the studio table.",
            )],
        ));
        items[p].push(
            text_frame(
                ids.frame(),
                "Caption",
                &ty,
                &id,
                spread_x(p, live_left(p)),
                top + 296.0,
                432.0,
                30.0,
            )
            .into(),
        );
    }
    // p8: the table.
    {
        let p = TABLE_PAGE;
        let id = ids.story();
        stories.push(story(
            &id,
            vec![
                styled(STYLE_STANDFIRST, "The four stocks of this issue"),
                Paragraph::plain("").with_table(paper_weights_table(self_id(SAMPLE, "Table", 0))),
            ],
        ));
        items[p].push(
            text_frame(
                ids.frame(),
                TABLE_NAME,
                &ty,
                &id,
                spread_x(p, live_left(p)),
                top,
                LIVE_W,
                220.0,
            )
            .into(),
        );
    }
    // The other feature openers: a title (or two) over a short body each.
    let mut by_page: Vec<(usize, Vec<&str>)> = Vec::new();
    for (page, title) in FEATURE_TITLES.iter().skip(1) {
        match by_page.last_mut() {
            Some((p, titles)) if p == page => titles.push(title),
            _ => by_page.push((*page, vec![title])),
        }
    }
    // A title gets three lines of the style's leading on its own page,
    // two when it shares the page.
    for (page, titles) in &by_page {
        let x = spread_x(*page, live_left(*page));
        let slot = (PAGE_H_PT - MARGIN_TOP - MARGIN_BOTTOM) / titles.len() as f32;
        let title_h = if titles.len() == 1 { 350.0 } else { 240.0 };
        for (k, title) in titles.iter().enumerate() {
            let y = top + slot * k as f32;
            let id = ids.story();
            stories.push(story(&id, vec![styled(STYLE_FEATURE_TITLE, *title)]));
            items[*page]
                .push(text_frame(ids.frame(), "Title", &ty, &id, x, y, LIVE_W, title_h).into());
            let id = ids.story();
            stories.push(story(&id, vec![styled(STYLE_BODY, prose(page + k, 3))]));
            let body_y = y + title_h + 10.0;
            let body_h = slot - title_h - 20.0;
            items[*page]
                .push(text_frame(ids.frame(), "Body", &ty, &id, x, body_y, LIVE_W, body_h).into());
        }
    }
    // Every other page: two short paragraphs in a two-column frame.
    for (page, on_page) in items.iter_mut().enumerate().skip(5) {
        if !on_page.is_empty() || (6..=9).contains(&page) {
            continue;
        }
        let id = ids.story();
        stories.push(story(
            &id,
            vec![
                styled(STYLE_BODY, prose(page, 3)),
                styled(STYLE_BODY, prose(page + 1, 2)),
            ],
        ));
        let mut frame = text_frame(
            ids.frame(),
            "Body",
            &ty,
            &id,
            spread_x(page, live_left(page)),
            top,
            LIVE_W,
            PAGE_H_PT - MARGIN_TOP - MARGIN_BOTTOM,
        );
        frame.text_frame_pref = Some(TextFramePref {
            text_column_count: Some(2),
            text_column_gutter: Some(GUTTER),
            ..TextFramePref::default()
        });
        on_page.push(frame.into());
    }

    // ── Spreads.
    let page_ids: Vec<String> = (0..PAGE_COUNT)
        .map(|i| self_id(SAMPLE, "Page", i as u32))
        .collect();
    let master_of = |page: usize| -> String {
        let m = if uses_feature_master(page) { 1 } else { 0 };
        format!("MasterSpread/{}", master_ids[m])
    };
    let facing_page = |page: usize| FacingPage {
        self_id: page_ids[page - 1].clone(),
        name: folio(page),
        applied_master: master_of(page),
        override_list: Vec::new(),
        margins: Some(margins(page)),
    };
    let single = |page: usize, items: Vec<PageItem>, spread_id: &str| {
        write_spread(&Spread {
            self_id: spread_id.to_string(),
            page_self_id: page_ids[page - 1].clone(),
            page_name: folio(page),
            applied_master: master_of(page),
            page_width_pt: PAGE_W_PT,
            page_height_pt: PAGE_H_PT,
            page_items: items,
            override_list: Vec::new(),
            margins: Some(margins(page)),
            item_transform: None,
        })
    };
    let mut spreads: Vec<(String, Vec<u8>)> = Vec::new();
    let mut spread_seq = 0u32;
    let mut next_spread_id = || {
        let id = self_id(SAMPLE, "Spread", spread_seq);
        spread_seq += 1;
        id
    };
    let id = next_spread_id();
    spreads.push((id.clone(), single(1, std::mem::take(&mut items[1]), &id)));
    for verso in (2..PAGE_COUNT).step_by(2) {
        let recto = verso + 1;
        let id = next_spread_id();
        let mut page_items = std::mem::take(&mut items[verso]);
        page_items.append(&mut items[recto]);
        spreads.push((
            id.clone(),
            write_facing_spread(&FacingSpread {
                self_id: id.clone(),
                page_width_pt: PAGE_W_PT,
                page_height_pt: PAGE_H_PT,
                verso: facing_page(verso),
                recto: facing_page(recto),
                page_items,
            }),
        ));
    }
    let id = next_spread_id();
    spreads.push((
        id.clone(),
        single(PAGE_COUNT, std::mem::take(&mut items[PAGE_COUNT]), &id),
    ));
    debug_assert!(
        items.iter().all(Vec::is_empty),
        "every item found its spread"
    );

    // ── The document.
    let markers = MarkerResources {
        layers: LAYERS
            .iter()
            .enumerate()
            .map(|(i, (name, locked))| LayerDef {
                self_id: self_id(SAMPLE, "Layer", i as u32),
                name: name.to_string(),
                locked: *locked,
            })
            .collect(),
        sections: vec![
            SectionDef {
                self_id: format!("Section/{}", self_id(SAMPLE, "Section", 0)),
                page_start: page_ids[0].clone(),
                number_style: Some("LowerRoman".to_string()),
                start_at: Some(1),
                marker: Some("Front matter".to_string()),
                continue_numbering: Some(false),
                length: Some(FRONT_MATTER_PAGES as u32),
            },
            SectionDef {
                self_id: format!("Section/{}", self_id(SAMPLE, "Section", 1)),
                page_start: page_ids[FRONT_MATTER_PAGES].clone(),
                number_style: Some("Arabic".to_string()),
                start_at: Some(FRONT_MATTER_PAGES as u32 + 1),
                marker: Some("Features".to_string()),
                continue_numbering: Some(false),
                length: Some((PAGE_COUNT - FRONT_MATTER_PAGES) as u32),
            },
        ],
        ..MarkerResources::default()
    };
    let designmap = write_designmap_with_markers(
        &DesignMap {
            self_id: "d".to_string(),
            master_spreads: masters.iter().map(|(id, _)| id.clone()).collect(),
            spreads: spreads.iter().map(|(id, _)| id.clone()).collect(),
            stories: stories.iter().map(|(id, _)| id.clone()).collect(),
        },
        &markers,
    );

    Sample {
        container_xml: container_xml(),
        designmap_xml: designmap,
        graphic_xml: graphic_xml_with_extras(&colors()),
        fonts_xml: fonts_xml(),
        styles_xml: styles(),
        preferences_xml: preferences(),
        backing_story_xml: backing_story_xml(),
        tags_xml: tags_xml(),
        mapping_xml: mapping_xml(),
        master_spreads: masters,
        spreads,
        stories,
    }
}
