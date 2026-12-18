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

//! # slide-native — a resolved deck as a native document
//!
//! The host opens decks with `host.nativeDocument.open` (ADR 700). The deck
//! is built as the engine's own model (`paged_scene::Document`, ADR 708) and
//! packaged by core's one `.paged` writer
//! (`paged_store::package::wrap_document`): one master spread per used
//! layout, one single-page spread per slide, a story per text frame, RGB
//! swatches (theme colours by name), gradients, paragraph styles for list
//! levels (`Body L1` …), and pictures as image blobs.
//!
//! Every page sits at the spread origin with identity transforms, so an
//! item's transform maps its own box straight onto page points — the
//! resolver's transform, as is.
//!
//! Values are kept to the thousandth of a point the deck has always opened
//! with, so a deck opens to the same model it did when it was written as
//! IDML (the equivalence the ADR records).

use std::collections::{BTreeMap, BTreeSet, HashMap};

use dml_native::{
    axis_start, compound_type, placement, Mapper, Picture, Placement, StrokeFields, Transparency,
    NONE_SWATCH,
};
use paged_model::live_shape::{PresetConnector, PresetGlue, PresetPart, PresetShape, PresetText};
use paged_model::{
    ArrowheadType, AutoSizingReferencePoint, AutoSizingType, Bounds, CellStyleDef, CharacterRun,
    CharacterStyleDef, ColorEntry, ColorModel, ColorSpace, DesignMap, DocumentPreference,
    FirstBaselineOffset, FrameRef, Graphic, Group, Justification, ObjectStyleDef, Page, Paragraph,
    ParagraphStyleDef, PathAnchor, Polygon, Rectangle, Spread, SpreadRef, Story, StoryRef,
    StyleSheet, SwatchEntry, Table as NativeTable, TableCell, TableColumn, TableRow, TableStyleDef,
    TextFrame as NativeFrame, VerticalJustification, XmlTag, AUTO_PAGE_NUMBER_MARKER,
};
use paged_scene::{Document, ParsedMasterSpread, ParsedSpread, ParsedStory};
use slide_geom::live::Part;
use slide_geom::SubPath;
pub mod live;
pub mod migrate;

use pptx_core::loss::{LossEntry, LossLog};
use slide_resolve::model::*;
use slide_resolve::theme::{self as live_theme, Key, ThemeIr};

/// What a deck became: the `.paged` package, and what the bundle needs
/// beside it.
pub struct Written {
    pub paged: Vec<u8>,
    /// Story id of each text frame, by item id (for the host's metadata).
    pub stories: BTreeMap<String, String>,
    /// The page element each item became, by item id: its wire kind
    /// (`polygon`, `rectangle`, `textFrame`, `group`) and `Self` id. A shape
    /// with both art and text names its polygon.
    pub elements: BTreeMap<String, (&'static str, String)>,
    pub diagnostics: Vec<LossEntry>,
}

/// [`Written`] before packaging: the document itself.
pub struct Built {
    pub document: Document,
    pub stories: BTreeMap<String, String>,
    pub elements: BTreeMap<String, (&'static str, String)>,
    pub diagnostics: Vec<LossEntry>,
    /// The media the deck's video and audio name (slide ADR 718), by
    /// container path (`paged/core/media/…`, engine ADR 1027).
    pub media: BTreeMap<String, Vec<u8>>,
}

/// Where PowerPoint puts a text frame's first baseline, in pt below the top
/// inset, when the font does not decide it. With a percentage line spacing
/// it is three quarters of the first line's pitch, whatever the font
/// (measured: fixture `baselines`, five fonts × three sizes × four
/// spacings). `None`: the font's ascent places it, as in the engine.
pub fn first_baseline(tf: &TextFrame) -> Option<f64> {
    match tf.paragraphs.first() {
        Some(Para {
            line_percent: Some(_),
            leading: Some(lead),
            ..
        }) => Some(0.75 * lead),
        _ => None,
    }
}

/// The width a cell border is drawn with. PowerPoint draws a double
/// border wider than its width: two lines and the gap between them each
/// 4/9 of it, centred on the edge (measured: fixture `tablestyles`, 3 pt
/// borders drawn 4 pt across, 288 dpi).
fn border_width(s: &Stroke) -> f64 {
    if s.compound.as_deref() == Some("dbl") {
        s.width * 4.0 / 3.0
    } else {
        s.width
    }
}

/// How far the engine moves a table into its frame: half the widest top
/// border of the first row, half the widest left border of the first
/// column (InDesign's rule). PowerPoint centres borders on the cell
/// boundary and moves nothing, so the frame is pulled back by this.
fn table_border_offset(t: &Table) -> (f64, f64) {
    let half = |b: &Option<Stroke>| b.as_ref().map_or(0.0, |s| border_width(s) / 2.0);
    let top = t.rows.first().map_or(0.0, |(_, cells)| {
        cells
            .iter()
            .map(|c| half(&c.borders[2]))
            .fold(0.0, f64::max)
    });
    let left = t
        .rows
        .iter()
        .filter_map(|(_, cells)| cells.first())
        .map(|c| half(&c.borders[0]))
        .fold(0.0, f64::max);
    (left, top)
}

/// The width a `wrap="none"` text frame is widened to.
const UNWRAPPED_WIDTH_PT: f64 = 4000.0;

/// A length or coordinate as the model keeps it: to the thousandth of a
/// point, the precision a deck has always opened with.
fn n(v: f64) -> f32 {
    dml_native::pt(v)
}

/// A fill gradient's placement on an item whose local box is `(0, 0)`–
/// `(w, h)` (its outline's coordinates, which `transform` places): the
/// start stated for a linear gradient too. The engine starts an unplaced
/// linear gradient at the box's bottom-left corner, which is PowerPoint's
/// start only for an axis running up or right; a vertical or down-diagonal
/// one would draw mostly its first stop (slide ADR 722, amendment
/// 2026-10-28).
fn box_placement(p: &Paint, w: f64, h: f64) -> Placement {
    let mut gp = placement(p, w, h);
    gp.start = axis_start(&gp, w, h);
    gp
}

fn matrix(m: &[f64; 6]) -> [f32; 6] {
    m.map(n)
}

/// The plugin-metadata key a slide's own state lives under on its page.
pub const SLIDE_LABEL_KEY: &str = "x-paged:media.paged.slide";

/// A slide's own state as its page's plugin metadata (the engine's JSON
/// envelope): its layout, speaker notes, the hidden flag and the
/// transition. `None` when the slide has none of them.
pub fn slide_label(s: &SlidePage) -> Option<String> {
    slide_label_with(s, &BTreeMap::new())
}

/// A slide's animation timing with the document's names for its shapes
/// (slide ADR 714): each shape target's `item` is the page element the
/// top-level shape with that `cNvPr id` became (`elements`, by item id),
/// its `key` the shape key `<part>#<id>`. A target that names no top-level
/// shape of the slide keeps neither.
pub fn named_timing(
    s: &SlidePage,
    elements: &BTreeMap<String, (&'static str, String)>,
) -> Option<pptx_core::anim::Timing> {
    let mut t = s.timing.clone()?;
    let by_spid: BTreeMap<String, &Item> = s
        .items
        .iter()
        .filter(|it| it.meta.shape_id != 0)
        .map(|it| (it.meta.shape_id.to_string(), it))
        .collect();
    t.for_each_sp_target(&mut |spid, item, key| {
        if let Some(it) = by_spid.get(spid.trim()) {
            *key = Some(format!("{}#{}", s.part, slide_key(it)));
            *item = elements.get(&it.id).map(|(_, id)| id.clone());
        }
    });
    Some(t)
}

/// [`slide_label`] with the page elements the slide's items became (by
/// item id), so the label's timing names them (slide ADR 714).
pub fn slide_label_with(
    s: &SlidePage,
    elements: &BTreeMap<String, (&'static str, String)>,
) -> Option<String> {
    let mut data = serde_json::Map::new();
    // The layout the slide was made from: its master spread's id. A new
    // slide "from this layout" copies a slide that has it.
    // The slide part of the deck it came from: export writes the page back
    // as that slide (a duplicate as a copy of it).
    if !s.part.is_empty() {
        data.insert("part".into(), s.part.clone().into());
    }
    if let Some(m) = &s.master {
        data.insert("layout".into(), m.clone().into());
    }
    if let Some(n) = s.notes.as_ref().filter(|n| !n.trim().is_empty()) {
        data.insert("notes".into(), n.clone().into());
    }
    if s.hidden {
        data.insert("hidden".into(), true.into());
    }
    if let Some(t) = &s.transition {
        data.insert(
            "transition".into(),
            serde_json::json!({
                "kind": t.kind,
                "dir": t.dir,
                "speed": t.speed,
                "durationMs": t.duration_ms,
                "xml": t.xml,
            }),
        );
    }
    if let Some(t) = named_timing(s, elements) {
        if let Ok(v) = serde_json::to_value(&t) {
            data.insert("timing".into(), v);
        }
    }
    // The section that starts here (slide ADR 720): it moves, duplicates
    // and undoes with its first slide.
    if let Some(sec) = &s.section {
        data.insert(
            "section".into(),
            serde_json::json!({ "id": sec.id, "name": sec.name }),
        );
    }
    if data.is_empty() {
        return None;
    }
    Some(ascii(
        &serde_json::json!({ "v": 1, "data": data }).to_string(),
    ))
}

/// The deck's own state as the document's plugin metadata, under
/// [`SLIDE_LABEL_KEY`]: its name, page size and fonts (slide ADR 703). The
/// importer writes it into the package, so opening an imported deck makes
/// no edit (UX audit F-08). Non-ASCII characters are `\uXXXX` escapes, as
/// the bundle's envelope writes them (labels travel through InDesign as
/// XML attribute text).
///
/// The deck's custom shows (slide ADR 720) ride the same label, by page id,
/// so editing one is an undoable write of the document label.
pub fn deck_label(
    name: &str,
    width: f64,
    height: f64,
    fonts: &[String],
    custom_shows: &[slide_resolve::model::CustomShowPages],
) -> String {
    deck_label_with_theme(name, width, height, fonts, custom_shows, None)
}

/// [`deck_label`] with the deck's theme (slide ADR 713): `theme` is the
/// theme the document shows (changed by Design ▸ Themes, in the same undo
/// step as its swatches and styles), `deckTheme` the deck's own, which the
/// gallery keeps offering.
pub fn deck_label_with_theme(
    name: &str,
    width: f64,
    height: f64,
    fonts: &[String],
    custom_shows: &[slide_resolve::model::CustomShowPages],
    theme: Option<&ThemeIr>,
) -> String {
    let mut data = serde_json::json!({
        "deck": {
            "name": name,
            "width": width,
            "height": height,
            "fonts": fonts,
        },
    });
    if let Some(t) = theme {
        data["theme"] = serde_json::to_value(t).unwrap_or_default();
        data["deckTheme"] = serde_json::to_value(t).unwrap_or_default();
    }
    if !custom_shows.is_empty() {
        data["customShows"] = custom_shows
            .iter()
            .map(|c| serde_json::json!({ "id": c.id, "name": c.name, "pages": c.pages }))
            .collect();
    }
    ascii(&serde_json::json!({ "v": 1, "data": data }).to_string())
}

/// JSON text with every non-ASCII character as a `\uXXXX` escape.
pub(crate) fn ascii(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if c.is_ascii() {
            out.push(c);
        } else {
            let mut units = [0u16; 2];
            for u in c.encode_utf16(&mut units) {
                out.push_str(&format!("\\u{u:04x}"));
            }
        }
    }
    out
}

/// The `Self` of master spread `id`'s page.
pub fn master_page_id(id: &str) -> String {
    format!("{id}pg")
}

/// A master spread's page metadata (slide ADR 712): whether it is a slide
/// master or a layout, its part, a layout's type, its name and the
/// preserve flag.
pub fn master_label(m: &slide_resolve::model::MasterPage) -> Option<String> {
    let mut data = serde_json::Map::new();
    data.insert(
        "kind".into(),
        if m.is_master { "master" } else { "layout" }.into(),
    );
    let part = if m.is_master {
        &m.master_part
    } else {
        &m.layout_part
    };
    if !part.is_empty() {
        data.insert("part".into(), part.clone().into());
    }
    if let Some(t) = &m.layout_type {
        data.insert("type".into(), t.clone().into());
    }
    if m.preserve {
        data.insert("preserve".into(), true.into());
    }
    Some(ascii(
        &serde_json::json!({ "v": 1, "data": { "master": data } }).to_string(),
    ))
}

/// Every element id on `spread` each of `items` (and its members) became:
/// the item's own id, or it with a suffix the builder derives (`p`, `s`,
/// `t`, …, never a hex digit).
fn item_elements(spread: &Spread, items: &[Item]) -> HashMap<String, Vec<String>> {
    let mut all: Vec<&str> = Vec::new();
    all.extend(
        spread
            .text_frames
            .iter()
            .filter_map(|f| f.self_id.as_deref()),
    );
    all.extend(
        spread
            .rectangles
            .iter()
            .filter_map(|f| f.self_id.as_deref()),
    );
    all.extend(spread.ovals.iter().filter_map(|f| f.self_id.as_deref()));
    all.extend(
        spread
            .graphic_lines
            .iter()
            .filter_map(|f| f.self_id.as_deref()),
    );
    all.extend(spread.polygons.iter().filter_map(|f| f.self_id.as_deref()));
    all.extend(spread.groups.iter().filter_map(|f| f.self_id.as_deref()));
    fn of_item(it: &Item, all: &[&str], out: &mut Vec<String>) {
        for e in all {
            let derived = e.strip_prefix(it.id.as_str()).is_some_and(|rest| {
                rest.is_empty() || !rest.starts_with(|c: char| c.is_ascii_hexdigit())
            });
            if derived {
                out.push(e.to_string());
            }
        }
        if let ItemKind::Group { children } = &it.kind {
            for c in children {
                of_item(c, all, out);
            }
        }
    }
    items
        .iter()
        .map(|it| {
            let mut v = Vec::new();
            of_item(it, &all, &mut v);
            (it.id.clone(), v)
        })
        .collect()
}

/// A placeholder item's metadata: its PowerPoint type and index.
pub fn placeholder_label(it: &Item) -> Option<String> {
    item_label(it, None)
}

/// A shape action or link as item metadata: a URL, a slide part, a show
/// action (`ppaction://…`) and the tooltip, as the deck wrote them.
pub fn link_json(h: &pptx_core::Hyperlink) -> serde_json::Value {
    let mut m = serde_json::Map::new();
    if let Some(u) = &h.url {
        m.insert("url".into(), u.clone().into());
    }
    if let Some(p) = &h.target_part {
        m.insert("slide".into(), p.clone().into());
    }
    if let Some(a) = h.action.as_ref().filter(|a| !a.is_empty()) {
        m.insert("action".into(), a.clone().into());
    }
    if let Some(t) = &h.tooltip {
        m.insert("tooltip".into(), t.clone().into());
    }
    serde_json::Value::Object(m)
}

/// An item's metadata (slide ADR 703, ADR 711): the shape it came from
/// (`key`: its slide part, `#`, then the `cNvPr` ids from the slide's tree
/// down: `ppt/slides/slide2.xml#4/12` for shape 12 in group 4, `…#bg` for
/// the background), its placeholder type and index, its click action and
/// what a graphic frame drawn as a group holds. Export reads it to write
/// the shape back. A preset's geometry, its box and a connector's glue
/// are the engine's (`Polygon::preset`, engine ADR 1096), not the
/// label's. `None` when there is nothing to say.
pub fn item_label(it: &Item, key: Option<&str>) -> Option<String> {
    let mut data = serde_json::Map::new();
    if let Some(k) = key {
        data.insert("shape".into(), k.into());
    }
    if !matches!(it.kind, ItemKind::Group { .. }) {
        if let Some((kind, idx)) = &it.meta.placeholder {
            data.insert(
                "placeholder".into(),
                serde_json::json!({ "type": kind, "idx": idx }),
            );
        }
    }
    if let Some(h) = &it.meta.link {
        data.insert("link".into(), link_json(h));
    }
    if let Some(f) = &it.meta.frame {
        data.insert("frame".into(), f.clone().into());
    }
    // SmartArt (slide W4, the text pane): a drawing shape's points, and the
    // frame's outline of them with their text as the deck had it.
    if let (Some(d), Some(m)) = (&it.meta.dgm, &it.meta.model_id) {
        data.insert("dgm".into(), serde_json::json!({ "shape": m, "points": d }));
    }
    if let Some(m) = &it.meta.smartart {
        let points: Vec<serde_json::Value> = m
            .points
            .iter()
            .map(|p| serde_json::json!({ "id": p.id, "depth": p.depth, "text": p.paragraphs.join("\n") }))
            .collect();
        data.insert("smartart".into(), serde_json::json!({ "points": points }));
    }
    if let Some(c) = &it.meta.chart {
        data.insert("chart".into(), c.clone().into());
        // The frame's box on the page (x, y, w, h), where a redraw of the
        // live chart starts from (ADR 715).
        let m = &it.transform;
        let r = |v: f64| (v * 1000.0).round() / 1000.0;
        data.insert(
            "box".into(),
            serde_json::json!([
                r(m[4]),
                r(m[5]),
                r(it.w * m[0].hypot(m[1])),
                r(it.h * m[2].hypot(m[3]))
            ]),
        );
    }
    if data.is_empty() {
        return None;
    }
    Some(ascii(
        &serde_json::json!({ "v": 1, "data": data }).to_string(),
    ))
}

/// A name as the model keeps it: no control characters, and the white
/// space ones (tab, line feed, carriage return) as spaces.
fn clean_name(s: &str) -> String {
    s.chars()
        .filter_map(|c| match c {
            '\t' | '\n' | '\r' => Some(' '),
            c if (c as u32) < 0x20 => None,
            c => Some(c),
        })
        .collect()
}

/// Run text as the model keeps it: a line break as U+2028, no control
/// characters but tab, and U+2029 as the paragraph break it names.
fn clean_text(s: &str) -> String {
    s.chars()
        .filter_map(|c| match c {
            '\n' | '\r' => Some('\u{2028}'),
            '\u{2029}' => Some('\n'),
            '\t' => Some('\t'),
            c if (c as u32) < 0x20 => None,
            c => Some(c),
        })
        .collect()
}

/// A property value as the model keeps it: no control characters but
/// white space, trimmed.
fn clean_value(s: &str) -> String {
    s.chars()
        .filter(|&c| (c as u32) >= 0x20 || matches!(c, '\t' | '\n' | '\r'))
        .collect::<String>()
        .trim()
        .to_string()
}

/// Pixel size of a picture (pptx-core's `media`: every format the engine
/// decodes, an SVG in CSS pixels).
fn image_size(b: &[u8]) -> Option<(u32, u32)> {
    pptx_core::media::pixel_size(b)
}

const NO_CHAR_STYLE: &str = "CharacterStyle/$ID/[No character style]";
const NO_PARA_STYLE: &str = "ParagraphStyle/$ID/[No paragraph style]";
const NORMAL_PARA_STYLE: &str = "ParagraphStyle/$ID/NormalParagraphStyle";
const NO_OBJECT_STYLE: &str = "ObjectStyle/$ID/[None]";
const NO_CELL_STYLE: &str = "CellStyle/$ID/[None]";
const NO_TABLE_STYLE: &str = "TableStyle/$ID/[No table style]";
/// The character styles a run in a theme font takes when its paragraph's
/// style is not rooted in that font (slide ADR 713).
pub const HEADINGS_FONT_STYLE: &str = "CharacterStyle/Headings font";
pub const BODY_FONT_STYLE: &str = "CharacterStyle/Body font";
/// The root paragraph styles the theme fonts live on.
pub const TITLE_STYLE: &str = "ParagraphStyle/Title";
pub const BODY_STYLE: &str = "ParagraphStyle/Body";

/// The swatch a theme colour key fills with (slide ADR 713).
fn theme_namer(key: &str) -> Option<(String, String)> {
    let k = Key::parse(key)?;
    Some((k.swatch_id(), k.name()))
}
/// The interchange DOM version the model records. The engine reads it
/// only to report it; it is kept so a deck reads as it did.
const DOM_VERSION: &str = "20.0";

/// A style's colour: none for the None swatch (a style that paints
/// nothing names no colour).
fn swatch(id: String) -> Option<String> {
    (id != NONE_SWATCH).then_some(id)
}

/// The paths of one outline as the model keeps them: the anchors, where
/// each contour after the first starts, which contours are open.
struct Outline {
    anchors: Vec<PathAnchor>,
    starts: Vec<usize>,
    open: Vec<bool>,
    /// The `a:path` each contour belongs to (one entry per contour).
    paths: Vec<usize>,
}

impl Outline {
    fn of(subpaths: &[SubPath]) -> Outline {
        let mut anchors = Vec::new();
        let mut starts = Vec::new();
        let mut open = Vec::new();
        let mut paths = Vec::new();
        for sp in subpaths {
            starts.push(anchors.len());
            open.push(!sp.closed);
            paths.push(sp.path);
            for p in &sp.points {
                anchors.push(PathAnchor {
                    anchor: (n(p.anchor.0), n(p.anchor.1)),
                    left: (n(p.left.0), n(p.left.1)),
                    right: (n(p.right.0), n(p.right.1)),
                });
            }
        }
        // A contour start past the last anchor marks nothing; one
        // contour is the canonical empty list (an open one keeps its
        // flag).
        let len = anchors.len();
        let (starts, (open, paths)): (Vec<usize>, (Vec<bool>, Vec<usize>)) = starts
            .into_iter()
            .zip(open.into_iter().zip(paths))
            .filter(|(s, _)| *s < len)
            .unzip();
        let paths = if starts.len() <= 1 {
            paths.into_iter().take(1).collect()
        } else {
            paths
        };
        let (starts, open) = if starts.len() <= 1 {
            if open.first().copied().unwrap_or(false) {
                (Vec::new(), vec![true])
            } else {
                (Vec::new(), Vec::new())
            }
        } else {
            (starts, open)
        };
        Outline {
            anchors,
            starts,
            open,
            paths,
        }
    }

    /// The box of the anchors (handles pull past the curve).
    fn bounds(&self) -> Bounds {
        let (mut l, mut r, mut t, mut b) = (
            f32::INFINITY,
            f32::NEG_INFINITY,
            f32::INFINITY,
            f32::NEG_INFINITY,
        );
        for a in &self.anchors {
            let (x, y) = a.anchor;
            if x < l {
                l = x;
            }
            if x > r {
                r = x;
            }
            if y < t {
                t = y;
            }
            if y > b {
                b = y;
            }
        }
        Bounds {
            top: t,
            left: l,
            bottom: b,
            right: r,
        }
    }

    /// One closed contour of four corners on two x and two y values: the
    /// box a rectangle's bounds already describe.
    fn is_plain_box(&self) -> bool {
        let a = &self.anchors;
        if a.len() != 4 || self.starts.len() > 1 || self.open.iter().any(|&o| o) {
            return false;
        }
        let eq = |a: f32, b: f32| (a - b).abs() < 1e-3;
        let corner = |a: &PathAnchor| {
            eq(a.left.0, a.anchor.0)
                && eq(a.left.1, a.anchor.1)
                && eq(a.right.0, a.anchor.0)
                && eq(a.right.1, a.anchor.1)
        };
        if !a.iter().all(corner) {
            return false;
        }
        let mut xs: Vec<f32> = a.iter().map(|a| a.anchor.0).collect();
        let mut ys: Vec<f32> = a.iter().map(|a| a.anchor.1).collect();
        xs.sort_by(f32::total_cmp);
        ys.sort_by(f32::total_cmp);
        eq(xs[0], xs[1]) && eq(xs[2], xs[3]) && eq(ys[0], ys[1]) && eq(ys[2], ys[3])
    }
}

/// The engine's live preset (engine ADR 1096) of an element drawing `part`
/// of item `it`'s preset geometry: the program, its authored adjust values
/// and the box `(0, 0)`–`(w, h)` in the element's own coordinates (the
/// flips stay in the item's transform). Every element of one shape shares
/// its key: the slide shape key, else the item's id (a master's shape). A
/// connector's glue is filled in once the slide's elements are known
/// ([`glue_connectors`]). `None` for custom geometry or a name the engine
/// does not know (drawn as a rectangle).
fn live_preset(it: &Item, key: Option<&str>, part: Part) -> Option<PresetShape> {
    let (name, adjusts) = it.meta.preset.as_ref()?;
    paged_preset_geom::preset_geometry(name)?;
    if !(it.w.is_finite() && it.h.is_finite()) || it.w < 0.0 || it.h < 0.0 {
        return None;
    }
    Some(PresetShape {
        adjusts: adjusts.clone(),
        part: match part {
            Part::Fill => PresetPart::Fill,
            Part::All => PresetPart::All,
            Part::Detail => PresetPart::Detail,
        },
        key: Some(key.map_or_else(|| it.id.clone(), str::to_string)),
        ..PresetShape::new(name.clone(), it.w as f32, it.h as f32)
    })
}

/// A DrawingML line end as the engine's Office head; `None` for none or a
/// type Office does not define (the InDesign arrowhead stays).
fn office_head(e: Option<&paged_ooxml::drawingml::LineEnd>) -> Option<paged_model::OfficeLineEnd> {
    slide_geom::heads::office_end(e?).ok().flatten()
}

/// Glue the slide's connectors (engine ADR 1096): each glued end of a
/// connector item names the `cNvPr` id of a shape on the same slide; the
/// engine's glue names the element that shape became, its outline first,
/// then its picture frame, then its text frame (the element `elements`
/// recorded first for it), with the site's index.
fn glue_connectors(
    spread: &mut Spread,
    items: &[Item],
    elements: &BTreeMap<String, (&'static str, String)>,
) {
    fn ids(items: &[Item], out: &mut HashMap<u32, String>) {
        for it in items {
            out.entry(it.meta.shape_id).or_insert_with(|| it.id.clone());
            if let ItemKind::Group { children } = &it.kind {
                if it.meta.frame.is_none() {
                    ids(children, out);
                }
            }
        }
    }
    fn connectors<'a>(items: &'a [Item], out: &mut Vec<&'a Item>) {
        for it in items {
            if it.meta.connector.is_some() {
                out.push(it);
            }
            if let ItemKind::Group { children } = &it.kind {
                if it.meta.frame.is_none() {
                    connectors(children, out);
                }
            }
        }
    }
    let mut by_shape = HashMap::new();
    ids(items, &mut by_shape);
    let mut glued = Vec::new();
    connectors(items, &mut glued);
    for it in glued {
        let Some(c) = &it.meta.connector else {
            continue;
        };
        let glue = |e: &Option<slide_resolve::model::CxnEnd>| {
            let e = e.as_ref()?;
            let item = by_shape.get(&e.id)?;
            let (_, element) = elements.get(item)?;
            Some(PresetGlue {
                item: element.clone(),
                site: e.idx,
            })
        };
        let connector = PresetConnector {
            start: glue(&c.st),
            end: glue(&c.end),
        };
        if connector.start.is_none() && connector.end.is_none() {
            continue;
        }
        for p in spread.polygons.iter_mut() {
            let mine = p
                .self_id
                .as_deref()
                .is_some_and(|id| id == it.id || id.strip_suffix('p') == Some(it.id.as_str()));
            if let (true, Some(preset)) = (mine, p.preset.as_mut()) {
                if preset.part != PresetPart::Detail {
                    preset.connector = Some(connector.clone());
                }
            }
        }
    }
}

fn rect_path(l: f64, t: f64, r: f64, b: f64) -> Vec<SubPath> {
    let c = |x: f64, y: f64| slide_geom::PathPoint {
        anchor: (x, y),
        left: (x, y),
        right: (x, y),
    };
    vec![SubPath {
        points: vec![c(l, t), c(l, b), c(r, b), c(r, t)],
        closed: true,
        filled: true,
        stroked: true,
        fill_mode: None,
        path: 0,
    }]
}

/// The items of one spread, as the model's spread holds them, and the
/// groups being filled.
struct SpreadBuilder {
    spread: Spread,
    /// Open groups, innermost last: their members.
    open_groups: Vec<Vec<FrameRef>>,
}

impl SpreadBuilder {
    fn new(spread: Spread) -> Self {
        SpreadBuilder {
            spread,
            open_groups: Vec::new(),
        }
    }

    /// Place a page item: in the open group, or on the spread in order.
    fn register(&mut self, r: FrameRef) {
        match self.open_groups.last_mut() {
            Some(g) => g.push(r),
            None => self.spread.frames_in_order.push(r),
        }
    }

    fn name(&mut self, id: &str, name: &str) {
        let name = clean_name(name);
        if !name.is_empty() && name != "$ID/" {
            self.spread.item_names.insert(id.to_string(), name);
        }
    }

    fn label(&mut self, id: &str, label: Option<&str>) {
        if let Some(v) = label {
            let entries = self.spread.labels.entry(id.to_string()).or_default();
            match entries.iter_mut().find(|(k, _)| k == SLIDE_LABEL_KEY) {
                Some(slot) => slot.1 = v.to_string(),
                None => entries.push((SLIDE_LABEL_KEY.to_string(), v.to_string())),
            }
        }
    }
}

struct Builder<'a> {
    images: &'a dyn Fn(&str) -> Option<Vec<u8>>,
    /// The shared DrawingML mapper (slide ADR 722): swatches, strokes,
    /// effects, and what the engine cannot hold.
    dml: Mapper,
    stories: Vec<ParsedStory>,
    story_of: BTreeMap<String, String>,
    para_styles: BTreeSet<String>,
    elements: BTreeMap<String, (&'static str, String)>,
    /// Native table styles, deduplicated by what they say.
    table_styles: Vec<(TableStyleKey, TableStyleDef)>,
    /// Region cell styles: id and fill.
    cell_styles: Vec<(String, String)>,
    /// The character styles of list markers whose font, colour or size differ
    /// from their text's (a bullet's `buFont` / `buClr` / `buSzPct`), keyed by
    /// what they set.
    bullet_styles: Vec<(String, CharacterStyleDef)>,
    /// The page each slide part became, for links to slides.
    page_of_part: BTreeMap<String, String>,
    /// Text hyperlinks: (number, destination).
    links: Vec<(usize, paged_model::HyperlinkDestinationKind)>,
    /// Shape click actions as the engine's page-item hyperlinks (engine ADR
    /// 1026): the element clicked, and where it goes.
    item_links: Vec<(String, paged_model::HyperlinkDestinationKind)>,
    /// Object styles from shape styles (slide ADR 719): references → id,
    /// and each one's definition.
    object_styles: Vec<(String, ObjectStyleDef)>,
    diagnostics: Vec<LossEntry>,
    /// The media parts the video and audio pictures name, by container path.
    media: BTreeMap<String, Vec<u8>>,
    /// How the slide being built plays its media, by `spid` (slide ADR 718).
    media_timing: BTreeMap<String, pptx_core::av::MediaTiming>,
}

/// What makes two table styles one: name, region cell styles, alternating
/// fills.
type TableStyleKey = (
    String,
    [String; 5],
    Option<(bool, String, String, u32, u32)>,
);

impl Builder<'_> {
    /// Record the element an item became (the first one wins).
    fn element(&mut self, item: &str, kind: &'static str, id: &str) {
        self.elements
            .entry(item.to_string())
            .or_insert_with(|| (kind, id.to_string()));
    }

    /// A text run's colour: its theme colour's swatch, else a plain one.
    fn run_color(&mut self, rgb: Rgb, theme: Option<&str>) -> String {
        match theme.and_then(theme_namer) {
            Some((id, name)) => self.dml.palette.themed(&id, &name, rgb),
            None => self.dml.palette.literal(rgb),
        }
    }

    /// The object style a shape style maps to (slide ADR 719), made the
    /// first time it is met.
    fn object_style(&mut self, look: &ShapeStyleLook) -> String {
        if let Some(i) = self.object_styles.iter().position(|(r, _)| *r == look.refs) {
            return self.object_styles[i].1.self_id.clone();
        }
        let mut id = format!("ObjectStyle/{}", clean_name(&look.name));
        let taken =
            |id: &str, all: &[(String, ObjectStyleDef)]| all.iter().any(|(_, d)| d.self_id == id);
        let mut n = 2;
        while taken(&id, &self.object_styles) {
            id = format!("ObjectStyle/{} {n}", clean_name(&look.name));
            n += 1;
        }
        let fill = self.paint(&look.fill);
        let sf = self.stroke(look.stroke.as_ref());
        let def = ObjectStyleDef {
            self_id: id.clone(),
            name: Some(id["ObjectStyle/".len()..].to_string()),
            fill_color: Some(fill),
            stroke_color: sf.color,
            stroke_weight: sf.weight,
            ..ObjectStyleDef::default()
        };
        self.object_styles.push((look.refs.clone(), def));
        id
    }

    /// The swatch a paint fills with.
    fn paint(&mut self, p: &Paint) -> String {
        self.dml.paint(p)
    }

    fn transparency(&mut self, opacity: f64, fx: &Effects, fade: Option<&Paint>) -> Transparency {
        self.dml.transparency(opacity, fx, fade)
    }

    fn stroke(&mut self, s: Option<&Stroke>) -> StrokeFields {
        self.dml.stroke(s)
    }

    /// An empty graphic frame over `outline`: no fill, no stroke, no
    /// picture (an empty picture placeholder).
    fn empty_frame(
        &mut self,
        sb: &mut SpreadBuilder,
        it: &Item,
        outline: &[SubPath],
        label: Option<&str>,
    ) {
        let path = Outline::of(outline);
        if path.anchors.is_empty() {
            return;
        }
        self.element(&it.id, "rectangle", &it.id);
        sb.name(&it.id, &it.name);
        sb.label(&it.id, label);
        let sf = self.stroke(None);
        let mut rect = Rectangle {
            item_transform: Some(matrix(&it.transform)),
            fill_color: Some(NONE_SWATCH.into()),
            stroke_color: sf.color,
            stroke_weight: sf.weight,
            applied_object_style: Some(NO_OBJECT_STYLE.into()),
            ..Rectangle::new(it.id.clone(), path.bounds())
        };
        if !path.is_plain_box() {
            rect.anchors = path.anchors;
            rect.subpath_starts = path.starts;
            rect.subpath_open = path.open;
        }
        let idx = sb.spread.rectangles.len();
        sb.spread.rectangles.push(rect);
        sb.register(FrameRef::Rectangle(idx));
    }

    /// Write `it`; `key` is its shape key on a slide (`None` on a master
    /// or inside a drawn graphic frame).
    fn item(&mut self, sb: &mut SpreadBuilder, it: &Item, key: Option<&str>) {
        // A placeholder carries its PowerPoint identity as item metadata, on
        // every element it is written as (outline and text frame): a copied
        // slide knows which of its frames are placeholders. Every element
        // of a slide's shape names the shape (ADR 711).
        let label = item_label(it, key);
        self.item_body(sb, it, label.as_deref(), key);
        // A slide shape's click action is also the engine's page-item
        // hyperlink (engine ADR 1026), so every host follows it; the label
        // keeps PowerPoint's own spelling for export.
        if let (Some(h), Some(_)) = (&it.meta.link, key) {
            if let Some((_, element)) = self.elements.get(&it.id) {
                if let Some(dest) = self.link_destination(h) {
                    self.item_links.push((element.clone(), dest));
                }
            }
        }
    }

    /// Where a link goes in the document: its URL, the page of the slide it
    /// jumps to, or a show action as a `ppaction://` URL.
    fn link_destination(
        &self,
        h: &pptx_core::Hyperlink,
    ) -> Option<paged_model::HyperlinkDestinationKind> {
        use paged_model::HyperlinkDestinationKind as K;
        let action = h.action.as_deref().filter(|a| !a.is_empty());
        if let Some(u) = &h.url {
            Some(K::Url(u.clone()))
        } else if let Some(page) = h
            .target_part
            .as_ref()
            .and_then(|p| self.page_of_part.get(p))
        {
            Some(K::Page(page.clone()))
        } else {
            action
                .filter(|a| a.starts_with("ppaction://"))
                .map(|a| K::Url(a.to_string()))
        }
    }

    fn item_body(
        &mut self,
        sb: &mut SpreadBuilder,
        it: &Item,
        label: Option<&str>,
        key: Option<&str>,
    ) {
        match &it.kind {
            ItemKind::Group { children } => {
                self.element(&it.id, "group", &it.id);
                sb.name(&it.id, &it.name);
                sb.label(&it.id, label);
                sb.open_groups.push(Vec::new());
                // The members of a drawn chart or diagram are not shapes of
                // the slide: they carry no key.
                let inner = key.filter(|_| it.meta.frame.is_none());
                for c in children {
                    let ck = inner.map(|k| format!("{k}/{}", c.meta.shape_id));
                    self.item(sb, c, ck.as_deref());
                }
                let members = sb.open_groups.pop().unwrap_or_default();
                let idx = sb.spread.groups.len();
                sb.spread.groups.push(Group {
                    self_id: Some(it.id.clone()),
                    members,
                    item_transform: Some([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]),
                    ..Group::default()
                });
                sb.register(FrameRef::Group(idx));
            }
            ItemKind::Shape {
                outline,
                fill,
                stroke,
                text,
            } => {
                // Detail paths a preset draws stroke-only (fill="none", a
                // callout's leader) still belong to the outline; the engine
                // fills every subpath, so a filled shape writes them as a
                // second, unfilled polygon above it.
                let has_fill = !matches!(fill, Paint::None);
                let paths: Vec<SubPath> = outline
                    .iter()
                    .filter(|s| s.filled || !has_fill)
                    .cloned()
                    .collect();
                if has_fill || stroke.is_some() {
                    // A pattern fill is drawn as a picture of its tiles in
                    // the outline (the engine on main has no pattern paint,
                    // ADR 723); the deck's `a:pattFill` is written back.
                    let tile = match fill {
                        Paint::Pattern(pp) => {
                            // The item's opacity already carries an alpha
                            // both colours share (slide-resolve).
                            let op = it.opacity.clamp(1e-3, 1.0);
                            let pp = PatternPaint {
                                fg_alpha: (pp.fg_alpha / op).min(1.0),
                                bg_alpha: (pp.bg_alpha / op).min(1.0),
                                ..pp.clone()
                            };
                            self.dml.pattern_tile(&pp, slide_box(it))
                        }
                        _ => None,
                    };
                    let fc = if tile.is_some() {
                        NONE_SWATCH.to_string()
                    } else {
                        self.paint(fill)
                    };
                    let sf = self.stroke(stroke.as_ref());
                    let gp = box_placement(fill, it.w, it.h);
                    // Item ids are `u` + hex, so derived ids take suffixes
                    // that are not hex digits (`p`, `s`, `t`, `i`).
                    let pid = if text.is_some() {
                        format!("{}p", it.id)
                    } else {
                        it.id.clone()
                    };
                    self.element(&it.id, "polygon", &pid);
                    // A gradient whose stops differ in alpha fades the item:
                    // the fill's, or the stroke's on an unfilled shape.
                    let feather = if has_fill {
                        Some(fill)
                    } else {
                        stroke.as_ref().map(|s| &s.paint)
                    };
                    let tr = self.transparency(it.opacity, &it.effects, feather);
                    // A shape with a style (`p:style`) takes the object style
                    // it maps to; its own fill and line stay (slide ADR 719).
                    let os = it.meta.shape_style.as_ref().map(|l| self.object_style(l));
                    self.polygon(
                        sb,
                        it,
                        &pid,
                        Some(fc.clone()),
                        &sf,
                        &gp,
                        &paths,
                        tr,
                        label,
                        os.as_deref(),
                        live_preset(it, key, if has_fill { Part::Fill } else { Part::All }),
                    );
                    if let Some(t) = tile {
                        if let Some(poly) = sb
                            .spread
                            .polygons
                            .last_mut()
                            .filter(|p| p.self_id.as_deref() == Some(pid.as_str()))
                        {
                            place_tile(poly, &t, &it.transform, &it.id);
                        }
                    }
                    let details: Vec<SubPath> = outline
                        .iter()
                        .filter(|s| !s.filled && s.stroked)
                        .cloned()
                        .collect();
                    if has_fill && stroke.is_some() && !details.is_empty() {
                        let sf = self.stroke(stroke.as_ref());
                        let tr = self.transparency(it.opacity, &Effects::default(), None);
                        let sid = format!("{}s", it.id);
                        self.polygon(
                            sb,
                            it,
                            &sid,
                            Some(NONE_SWATCH.into()),
                            &sf,
                            &Placement::default(),
                            &details,
                            tr,
                            label,
                            None,
                            live_preset(it, key, Part::Detail),
                        );
                    }
                }
                let slot = key.is_some()
                    && it
                        .meta
                        .placeholder
                        .as_ref()
                        .is_some_and(|(t, _)| t == "pic");
                if slot && !has_fill && stroke.is_none() && text.is_none() {
                    // An empty picture placeholder (slide-resolve keeps one
                    // on a slide, slide ADR 712): an empty graphic frame at
                    // its place, the slot a picture goes into.
                    self.empty_frame(sb, it, outline, label);
                    return;
                }
                if let Some(tf) = text {
                    self.text_frame(sb, it, tf, label);
                    // The shape's text frame follows its preset's box
                    // (engine ADR 1096): the key of its outline's preset.
                    let pid = format!("{}p", it.id);
                    let outline_key = sb
                        .spread
                        .polygons
                        .iter()
                        .rev()
                        .find(|p| p.self_id.as_deref() == Some(pid.as_str()))
                        .and_then(|p| p.preset.as_ref()?.key.clone());
                    if let Some(key) = outline_key {
                        let fid = format!("{}t", it.id);
                        if let Some(f) = sb
                            .spread
                            .text_frames
                            .iter_mut()
                            .rev()
                            .find(|f| f.self_id.as_deref() == Some(fid.as_str()))
                        {
                            f.preset_text = Some(PresetText { key });
                        }
                    }
                }
            }
            ItemKind::Picture {
                outline,
                stroke,
                image_part,
                crop,
                image_effects,
                media,
            } => {
                // Engine ADR 1037 — the blip's picture effects the engine
                // models ride the frame's filter stack; the rest are reported.
                let pic = Picture {
                    opacity: it.opacity,
                    effects: image_effects.clone(),
                };
                let Some(bytes) = (self.images)(image_part) else {
                    self.diagnostics.dropped(
                        "pptx.picture.missing",
                        &format!("{image_part}: image bytes missing"),
                    );
                    return;
                };
                let Some((pw, ph)) = image_size(&bytes) else {
                    self.diagnostics.dropped(
                        "pptx.picture.format",
                        &format!("{image_part}: not a picture format the engine reads, not placed"),
                    );
                    return;
                };
                // The visible part of the image is (l, t)–(1-r, 1-b); stretch it
                // over the frame (`dml_native::crop`; a negative side pads).
                let (l, t, r, b) = *crop;
                let sides = [l, t, r, b];
                let frame = (it.w, it.h);
                // A picture blur is in the image's own pixels: its pixels
                // per point as placed.
                let px_per_pt = dml_native::crop::px_per_pt(
                    (pw, ph),
                    dml_native::crop::display_size(sides, frame),
                );
                let Some(m) = dml_native::crop::placement(sides, frame, (pw, ph)) else {
                    self.diagnostics.dropped(
                        "pptx.picture.empty",
                        &format!("{image_part}: a picture of no pixels, not placed"),
                    );
                    return;
                };
                let sf = self.stroke(stroke.as_ref());
                self.element(&it.id, "rectangle", &it.id);
                sb.name(&it.id, &it.name);
                let tr = self.transparency(it.opacity, &it.effects, None);
                let mapped = self.dml.picture_at(&pic, px_per_pt);
                let uri = format!(
                    "file:{}",
                    image_part.rsplit('/').next().unwrap_or(image_part)
                );
                let path = Outline::of(outline);
                sb.label(&it.id, label);
                if path.anchors.is_empty() {
                    // An outline with no point is no item.
                    return;
                }
                let mut rect = Rectangle {
                    item_transform: Some(matrix(&it.transform)),
                    fill_color: Some(NONE_SWATCH.into()),
                    stroke_color: sf.color,
                    stroke_weight: sf.weight,
                    stroke_type: sf.kind,
                    end_cap: sf.cap,
                    end_join: sf.join,
                    miter_limit: sf.miter_limit,
                    stroke_dash: sf.dash,
                    applied_object_style: Some(NO_OBJECT_STYLE.into()),
                    has_image_element: true,
                    image_link: Some(uri),
                    image_item_transform: Some(matrix(&m)),
                    image_bytes: Some(bytes),
                    opacity: tr.opacity,
                    drop_shadow: tr.shadow,
                    effects: tr.effects,
                    effect_stack: tr.stack,
                    image_adjustments: mapped.adjustments,
                    fill_rule: self.dml.fill_rule(
                        &path.anchors,
                        &path.starts,
                        &path.open,
                        &path.paths,
                    ),
                    ..Rectangle::new(it.id.clone(), path.bounds())
                };
                if !path.is_plain_box() {
                    rect.anchors = path.anchors;
                    rect.subpath_starts = path.starts;
                    rect.subpath_open = path.open;
                }
                // Slide ADR 718: a video or audio picture is a movie or
                // sound frame; the picture is its poster.
                if let Some(m) = media {
                    rect.media = self.media_item(m, it.meta.shape_id);
                }
                let idx = sb.spread.rectangles.len();
                sb.spread.rectangles.push(rect);
                sb.register(FrameRef::Rectangle(idx));
            }
            ItemKind::Table(t) => self.table(sb, it, t, label),
        }
    }

    /// A video or audio picture's medium as the engine's (engine ADR 1027):
    /// an embedded medium becomes a media part of the document, a linked
    /// one stays a link; trim and fade from `p14:media`, volume, loop,
    /// hide and start from the slide's timing. `None` (and a diagnostic)
    /// when the medium is missing.
    fn media_item(&mut self, m: &pptx_core::PicMedia, spid: u32) -> Option<paged_model::MediaItem> {
        use paged_model::{MediaItem, MediaKind, MediaPlay, MediaSource};
        let kind = match m.kind {
            pptx_core::PicMediaKind::Video => MediaKind::Movie,
            pptx_core::PicMediaKind::Audio => MediaKind::Sound,
        };
        let file = m.part.as_deref().or(m.link.as_deref()).unwrap_or("");
        let ext = file
            .rsplit('/')
            .next()
            .and_then(|f| f.rsplit_once('.').map(|(_, e)| e))
            .unwrap_or("");
        let source = if let Some(part) = &m.part {
            let Some(bytes) = (self.images)(part) else {
                self.diagnostics.dropped(
                    "pptx.media.missing",
                    &format!("{part}: the medium is missing from the deck"),
                );
                return None;
            };
            let path = paged_store::media_part_path(&bytes, ext);
            self.media.entry(path.clone()).or_insert(bytes);
            MediaSource::Part { path }
        } else if let Some(uri) = &m.link {
            MediaSource::Link { uri: uri.clone() }
        } else {
            return None;
        };
        let timing = self.media_timing.get(&spid.to_string());
        let ms = |v: Option<f64>| v.map(|v| v.max(0.0).round() as u32).unwrap_or(0);
        let mut out = MediaItem {
            mime: pptx_core::av::mime_for_extension(ext, m.kind).map(str::to_string),
            name: m
                .name
                .clone()
                .filter(|n| !n.is_empty())
                .or_else(|| file.rsplit('/').next().map(str::to_string)),
            trim_start_ms: ms(m.trim_start_ms),
            trim_end_ms: ms(m.trim_end_ms),
            fade_in_ms: ms(m.fade_in_ms),
            fade_out_ms: ms(m.fade_out_ms),
            ..MediaItem::new(kind, source)
        };
        if let Some(t) = timing {
            if t.muted {
                out.volume = 0.0;
            } else if let Some(v) = t.volume {
                out.volume = v as f32;
            }
            out.looped = t.looped;
            out.hide_while_not_playing = t.hide_while_not_playing;
            out.full_screen = t.full_screen;
            out.play = match t.start {
                Some(pptx_core::av::MediaStart::Auto) => MediaPlay::Auto,
                _ => MediaPlay::OnClick,
            };
        }
        out.is_valid().then_some(out)
    }

    #[allow(clippy::too_many_arguments)]
    fn polygon(
        &mut self,
        sb: &mut SpreadBuilder,
        it: &Item,
        id: &str,
        fill: Option<String>,
        sf: &StrokeFields,
        gp: &Placement,
        paths: &[SubPath],
        tr: Transparency,
        label: Option<&str>,
        object_style: Option<&str>,
        preset: Option<PresetShape>,
    ) {
        sb.name(id, &it.name);
        sb.label(id, label);
        let path = Outline::of(paths);
        if path.anchors.is_empty() {
            // An outline with no point is no item.
            return;
        }
        // PowerPoint fills a path even-odd (engine ADR 1006); an outline
        // with no fill has no rule to keep.
        let fill_rule = match fill.as_deref() {
            Some(f) if f != NONE_SWATCH => {
                self.dml
                    .fill_rule(&path.anchors, &path.starts, &path.open, &path.paths)
            }
            _ => paged_model::FillRule::NonZero,
        };
        let poly = Polygon {
            item_transform: Some(matrix(&it.transform)),
            fill_color: fill,
            stroke_color: sf.color.clone(),
            stroke_weight: sf.weight,
            stroke_type: sf.kind.clone(),
            end_cap: sf.cap.clone(),
            end_join: sf.join.clone(),
            miter_limit: sf.miter_limit,
            stroke_dash: sf.dash.clone(),
            start_arrow: sf.head.unwrap_or(ArrowheadType::None),
            end_arrow: sf.tail.unwrap_or(ArrowheadType::None),
            // Office's own heads (engine ADR 1093, amendment 2): the
            // renderer draws them in place of the InDesign arrowhead above,
            // which stays the nearest kind for IDML.
            start_office_head: office_head(it.meta.line_ends.0.as_ref()),
            end_office_head: office_head(it.meta.line_ends.1.as_ref()),
            preset,
            gradient_fill_angle: gp.angle,
            gradient_fill_length: gp.length,
            gradient_fill_start: gp.start,
            applied_object_style: Some(object_style.unwrap_or(NO_OBJECT_STYLE).into()),
            opacity: tr.opacity,
            drop_shadow: tr.shadow,
            effects: tr.effects,
            effect_stack: tr.stack,
            fill_rule,
            bounds: path.bounds(),
            anchors: path.anchors,
            subpath_starts: path.starts,
            subpath_open: path.open,
            ..Polygon::new(id.to_string(), Bounds::ZERO)
        };
        // A preset is kept only while the element draws it: what the
        // engine's live arithmetic cannot fit back onto it stays a path.
        let mut poly = poly;
        if poly.preset.is_some() && paged_preset_geom::model::live_preset(&poly).is_none() {
            poly.preset = None;
        }
        let idx = sb.spread.polygons.len();
        sb.spread.polygons.push(poly);
        sb.register(FrameRef::Polygon(idx));
    }

    /// A text frame on `paths`, threading `story`.
    #[allow(clippy::too_many_arguments)]
    fn frame(
        &mut self,
        sb: &mut SpreadBuilder,
        id: &str,
        name: &str,
        story: &str,
        transform: [f32; 6],
        fill: String,
        gp: &Placement,
        paths: &[SubPath],
        label: Option<&str>,
    ) -> Option<usize> {
        sb.name(id, name);
        sb.label(id, label);
        let path = Outline::of(paths);
        if path.anchors.is_empty() {
            return None;
        }
        let frame = NativeFrame {
            item_transform: Some(transform),
            fill_color: Some(fill),
            stroke_color: Some(NONE_SWATCH.into()),
            stroke_weight: Some(0.0),
            next_text_frame: Some("n".into()),
            applied_object_style: Some(NO_OBJECT_STYLE.into()),
            gradient_fill_angle: gp.angle,
            gradient_fill_length: gp.length,
            gradient_fill_start: gp.start,
            bounds: path.bounds(),
            anchors: path.anchors,
            subpath_starts: path.starts,
            subpath_open: path.open,
            ..NativeFrame::new(id.to_string(), Some(story.to_string()), Bounds::ZERO)
        };
        let idx = sb.spread.text_frames.len();
        sb.spread.text_frames.push(frame);
        sb.register(FrameRef::TextFrame(idx));
        Some(idx)
    }

    /// The native table style for `look` (region cell styles carrying the
    /// fills, and alternating fills at full tint), shared by every table
    /// that looks the same.
    fn table_style(&mut self, look: &TableLook) -> String {
        let mut regions: [String; 5] = Default::default();
        for (k, (paint, tag)) in [
            (&look.header, "header"),
            (&look.footer, "footer"),
            (&look.left, "left"),
            (&look.right, "right"),
            (&look.body, "body"),
        ]
        .into_iter()
        .enumerate()
        {
            regions[k] = if matches!(paint, Paint::None) {
                NO_CELL_STYLE.to_string()
            } else {
                // Regions with the same fill share one cell style.
                let fill = self.paint(paint);
                match self.cell_styles.iter().find(|(_, f)| *f == fill) {
                    Some((id, _)) => id.clone(),
                    None => {
                        let id = format!("CellStyle/{} {tag}", look.name);
                        let id = if self.cell_styles.iter().any(|(i, _)| *i == id) {
                            format!("{id} {}", self.cell_styles.len() + 1)
                        } else {
                            id
                        };
                        self.cell_styles.push((id.clone(), fill));
                        id
                    }
                }
            };
        }
        let alternate = look.alternate.as_ref().map(|a| {
            let (start, end) = (self.paint(&a.start), self.paint(&a.end));
            (a.rows, start, end, a.skip_first, a.skip_last)
        });
        let key: TableStyleKey = (look.name.clone(), regions.clone(), alternate.clone());
        if let Some((_, def)) = self.table_styles.iter().find(|(k, _)| *k == key) {
            return def.self_id.clone();
        }
        let id = format!("TableStyle/{} {}", look.name, self.table_styles.len() + 1);
        let [header, footer, left, right, body] = regions;
        let mut def = TableStyleDef {
            self_id: id.clone(),
            name: Some(look.name.clone()),
            header_region_cell_style: Some(header),
            footer_region_cell_style: Some(footer),
            left_column_region_cell_style: Some(left),
            right_column_region_cell_style: Some(right),
            body_region_cell_style: Some(body),
            ..TableStyleDef::default()
        };
        if let Some((rows, start, end, skip_first, skip_last)) = alternate {
            let (start, end) = (swatch(start), swatch(end));
            if rows {
                def.alternating_fills = Some("AlternatingRows".into());
                def.start_row_fill_color = start;
                def.start_row_fill_count = Some(1);
                def.start_row_fill_tint = Some(100.0);
                def.end_row_fill_color = end;
                def.end_row_fill_count = Some(1);
                def.end_row_fill_tint = Some(100.0);
                def.skip_first_alternating_fill_rows = Some(skip_first);
                def.skip_last_alternating_fill_rows = Some(skip_last);
            } else {
                def.alternating_fills = Some("AlternatingColumns".into());
                def.start_column_fill_color = start;
                def.start_column_fill_count = Some(1);
                def.start_column_fill_tint = Some(100.0);
                def.end_column_fill_color = end;
                def.end_column_fill_count = Some(1);
                def.end_column_fill_tint = Some(100.0);
                def.skip_first_alternating_fill_columns = Some(skip_first);
                def.skip_last_alternating_fill_columns = Some(skip_last);
            }
        }
        self.table_styles.push((key, def));
        id
    }

    /// A table: a text frame at the table's box holding a story with one
    /// paragraph that carries the table.
    fn table(&mut self, sb: &mut SpreadBuilder, it: &Item, t: &Table, label: Option<&str>) {
        let story = format!("st{}", it.id);
        let fid = format!("{}t", it.id);
        self.element(&it.id, "textFrame", &fid);
        // The table style's background (a theme gradient for the themed
        // styles) fills the frame behind the cells.
        let bg = self.paint(&t.background);
        let h: f64 = t.rows.iter().map(|r| r.0).sum();
        let w: f64 = t.columns.iter().sum();
        let gp = box_placement(&t.background, w, h);
        let (dx, dy) = table_border_offset(t);
        let m = &it.transform;
        let shifted = [
            m[0],
            m[1],
            m[2],
            m[3],
            m[4] - m[0] * dx - m[2] * dy,
            m[5] - m[1] * dx - m[3] * dy,
        ];
        if let Some(i) = self.frame(
            sb,
            &fid,
            &it.name,
            &story,
            matrix(&shifted),
            bg,
            &gp,
            &rect_path(0.0, 0.0, it.w, it.h),
            label,
        ) {
            let f = &mut sb.spread.text_frames[i];
            f.first_baseline_offset = Some(FirstBaselineOffset::AscentOffset);
            f.auto_sizing = Some(AutoSizingType::HeightOnly);
            f.auto_sizing_reference_point = Some(AutoSizingReferencePoint::TopCenterPoint);
            f.inset_spacing = Some([0.0; 4]);
        }
        let rows = t.rows.len();
        let cols = t.columns.len();
        let tid = format!("{}tb", it.id);
        let (style, header, footer) = match &t.look {
            Some(look) => (
                self.table_style(look),
                look.header_rows as usize,
                look.footer_rows as usize,
            ),
            None => (NO_TABLE_STYLE.to_string(), 0, 0),
        };
        let body = rows.saturating_sub(header + footer);
        let mut table = NativeTable {
            self_id: Some(tid.clone()),
            header_row_count: header as u32,
            footer_row_count: footer as u32,
            body_row_count: body as u32,
            column_count: cols as u32,
            applied_table_style: Some(style),
            ..NativeTable::default()
        };
        for (r, (h, _)) in t.rows.iter().enumerate() {
            table.rows.push(TableRow {
                self_id: Some(format!("{tid}_R{r}")),
                name: Some(r.to_string()),
                single_row_height: Some(n(*h)),
                minimum_height: Some(n(*h)),
                auto_grow: Some(true),
                ..TableRow::default()
            });
        }
        for (c, w) in t.columns.iter().enumerate() {
            table.columns.push(TableColumn {
                self_id: Some(format!("{tid}_C{c}")),
                name: Some(c.to_string()),
                single_column_width: Some(n(*w)),
            });
        }
        // Cells are listed column by column; a spanning cell occupies the
        // slots it covers, and PowerPoint's continuation cells are skipped.
        let mut occupied = vec![false; rows * cols];
        for c in 0..cols {
            for r in 0..rows {
                if occupied[r * cols + c] {
                    continue;
                }
                let Some(cell) = t.rows[r].1.get(c) else {
                    continue;
                };
                // A span comes from the file: held to the grid, so a
                // rowSpan or gridSpan of thousands of millions marks only
                // the slots that exist.
                let (rs, cs) = (
                    (cell.span.0.max(1) as usize).min(rows - r),
                    (cell.span.1.max(1) as usize).min(cols - c),
                );
                for dr in 0..rs {
                    for dc in 0..cs {
                        occupied[(r + dr) * cols + c + dc] = true;
                    }
                }
                let (il, it_, ir, ib) = cell
                    .text
                    .as_ref()
                    .map(|t| t.inset)
                    .unwrap_or((7.2, 3.6, 7.2, 3.6));
                let vj = match cell.text.as_ref().map(|t| t.anchor.as_str()) {
                    Some("middle") => "CenterAlign",
                    Some("bottom") => "BottomAlign",
                    _ => "TopAlign",
                };
                let mut nc = TableCell {
                    self_id: Some(format!("{tid}_{c}_{r}")),
                    name: Some(format!("{c}:{r}")),
                    row_span: rs as u32,
                    column_span: cs as u32,
                    applied_cell_style: Some(NO_CELL_STYLE.into()),
                    text_left_inset: n(il),
                    text_top_inset: n(it_),
                    text_right_inset: n(ir),
                    text_bottom_inset: n(ib),
                    vertical_justification: Some(vj.into()),
                    ..TableCell::default()
                };
                // A fill the table style already paints here is left to it, so
                // the cell keeps following its style.
                if !cell.fill_from_style {
                    nc.fill_color = Some(self.paint(&cell.fill));
                }
                for (edge, b) in cell.borders.iter().enumerate() {
                    let (color, weight, kind) = match b {
                        Some(s) => (
                            Some(self.paint(&s.paint)),
                            Some(n(border_width(s))),
                            compound_type(s.compound.as_deref()).map(str::to_string),
                        ),
                        None => (None, Some(0.0), None),
                    };
                    match edge {
                        0 => {
                            nc.left_edge_stroke_color = color;
                            nc.left_edge_stroke_weight = weight;
                            nc.left_edge_stroke_type = kind;
                        }
                        1 => {
                            nc.right_edge_stroke_color = color;
                            nc.right_edge_stroke_weight = weight;
                            nc.right_edge_stroke_type = kind;
                        }
                        2 => {
                            nc.top_edge_stroke_color = color;
                            nc.top_edge_stroke_weight = weight;
                            nc.top_edge_stroke_type = kind;
                        }
                        _ => {
                            nc.bottom_edge_stroke_color = color;
                            nc.bottom_edge_stroke_weight = weight;
                            nc.bottom_edge_stroke_type = kind;
                        }
                    }
                }
                if let Some(tf) = &cell.text {
                    nc.paragraphs = self.paragraphs(&tf.paragraphs);
                }
                table.cells.push(nc);
            }
        }
        let para = Paragraph {
            paragraph_style: Some(NORMAL_PARA_STYLE.into()),
            table: Some(table),
            table_anchor: Some(0),
            ..Paragraph::default()
        };
        self.story_of.insert(it.id.clone(), story.clone());
        self.stories.push(ParsedStory {
            src: format!("Stories/Story_{story}.xml"),
            self_id: story,
            story: Story {
                paragraphs: vec![para],
                ..Story::default()
            },
        });
    }

    fn text_frame(
        &mut self,
        sb: &mut SpreadBuilder,
        it: &Item,
        tf: &TextFrame,
        label: Option<&str>,
    ) {
        let story = format!("st{}", it.id);
        let (mut l, t, mut r, b) = tf.rect;
        // `wrap="none"`: PowerPoint lays each line out unbounded and places
        // it by its alignment against the box. The engine always wraps at
        // the frame width (its HeightAndWidth sizing looks for the narrowest
        // column), so the frame is widened away from the alignment edge
        // instead: no line reaches the far side, and every line keeps its
        // place.
        if !tf.wrap {
            let extra = (UNWRAPPED_WIDTH_PT - (r - l)).max(0.0);
            match tf.paragraphs.first().map(|p| p.align.as_str()) {
                Some("ctr") => {
                    l -= extra / 2.0;
                    r += extra / 2.0;
                }
                Some("r") => l -= extra,
                _ => r += extra,
            }
        }
        // Vertical text (`vert`, `vert270`): the frame is the text rectangle
        // turned a quarter, so lines run along its long side. A text box
        // turned in its shape (`turn`, a SmartArt shape's `txXfrm`) keeps
        // its extent and turns about its centre too.
        let turn = tf.rotation + tf.turn;
        let (paths, transform) = if turn != 0.0 {
            let (cx, cy) = ((l + r) / 2.0, (t + b) / 2.0);
            let (hw, hh) = if tf.rotation != 0.0 {
                ((b - t) / 2.0, (r - l) / 2.0)
            } else {
                ((r - l) / 2.0, (b - t) / 2.0)
            };
            let (sn, cs) = turn.to_radians().sin_cos();
            let rot = [
                cs,
                sn,
                -sn,
                cs,
                cx - cs * cx + sn * cy,
                cy - sn * cx - cs * cy,
            ];
            let m = &it.transform;
            let mul = paged_geom::affine64::multiply(m, &rot);
            (rect_path(cx - hw, cy - hh, cx + hw, cy + hh), mul)
        } else {
            (rect_path(l, t, r, b), it.transform)
        };
        let fid = format!("{}t", it.id);
        self.element(&it.id, "textFrame", &fid);
        if let Some(i) = self.frame(
            sb,
            &fid,
            &it.name,
            &story,
            matrix(&transform),
            NONE_SWATCH.into(),
            &Placement::default(),
            &paths,
            label,
        ) {
            let f = &mut sb.spread.text_frames[i];
            f.vertical_justification = Some(match tf.anchor.as_str() {
                "middle" => VerticalJustification::Center,
                "bottom" => VerticalJustification::Bottom,
                _ => VerticalJustification::Top,
            });
            // PowerPoint draws text that does not fit past its box; the
            // engine hides overset text. Growing the frame from its
            // anchored edge shows the same lines in the same place (a frame
            // that fits is unchanged in effect: shrinking toward the anchor
            // moves no line).
            // WordArt is the exception: its text is bent onto the box
            // itself (engine ADR 1091), so the box keeps its size.
            let warped = tf.warp.is_some();
            if !warped {
                f.auto_sizing = Some(AutoSizingType::HeightOnly);
                f.auto_sizing_reference_point = Some(match tf.anchor.as_str() {
                    "middle" => AutoSizingReferencePoint::CenterPoint,
                    "bottom" => AutoSizingReferencePoint::BottomCenterPoint,
                    _ => AutoSizingReferencePoint::TopCenterPoint,
                });
            }
            match first_baseline(tf) {
                Some(v) => {
                    f.first_baseline_offset = Some(FirstBaselineOffset::FixedHeight);
                    f.minimum_first_baseline_offset = Some(n(v));
                }
                None => f.first_baseline_offset = Some(FirstBaselineOffset::AscentOffset),
            }
            if tf.columns > 1 {
                f.column_count = Some(tf.columns);
                f.column_gutter = Some(n(tf.column_gap));
            }
            let (il, it_, ir, ib) = tf.inset;
            f.inset_spacing = Some([n(it_), n(il), n(ib), n(ir)]);
            // Engine ADR 1061 — `normAutofit`: the text keeps its written
            // sizes and the engine sets it at the saved fit, smaller when it
            // no longer fits. (`spAutoFit` is the height auto-sizing above.)
            f.shrink_to_fit = tf.shrink.map(|(font, line)| {
                paged_model::text_fit::ShrinkToFit::new(font as f32, line as f32)
            });
            // Engine ADR 1091 — WordArt bends the frame's text.
            f.text_warp = tf.warp.as_ref().map(|w| paged_model::text_warp::TextWarp {
                preset: w.preset.clone(),
                adjusts: w.adjusts.clone(),
            });
        }
        let paragraphs = self.paragraphs(&tf.paragraphs);
        self.story_of.insert(it.id.clone(), story.clone());
        self.stories.push(ParsedStory {
            src: format!("Stories/Story_{story}.xml"),
            self_id: story,
            story: Story {
                paragraphs,
                ..Story::default()
            },
        });
    }

    /// A run's link as the engine's text hyperlink: its source id, with
    /// the hyperlink and its destination recorded for the designmap. A
    /// URL is a URL destination, a slide the page it became, a show
    /// action (next slide, end show, …) its `ppaction://` URL.
    fn text_link(&mut self, h: &pptx_core::Hyperlink) -> Option<String> {
        use paged_model::HyperlinkDestinationKind as K;
        let action = h.action.as_deref().filter(|a| !a.is_empty());
        let dest = if let Some(u) = &h.url {
            K::Url(u.clone())
        } else if let Some(page) = h
            .target_part
            .as_ref()
            .and_then(|p| self.page_of_part.get(p))
        {
            K::Page(page.clone())
        } else if let Some(a) = action.filter(|a| a.starts_with("ppaction://")) {
            K::Url(a.to_string())
        } else {
            if let Some(p) = &h.target_part {
                self.diagnostics.dropped(
                    "pptx.link.target",
                    &format!("a text link to {p} is not a slide of the deck; dropped"),
                );
            }
            return None;
        };
        let k = self.links.len() + 1;
        self.links.push((k, dest));
        Some(format!("HyperlinkTextSource/hl{k}"))
    }

    /// The character style a list marker takes when its font, colour or size
    /// is not its text's: one style per distinct look, made the first time it
    /// is met. `text_size` is the size of the paragraph's first run, which a
    /// size percentage scales.
    fn marker_style(
        &mut self,
        font: Option<&str>,
        rgb: Option<Rgb>,
        size_percent: f64,
        text_size: f64,
    ) -> Option<String> {
        let scaled = size_percent > 0.0 && (size_percent - 100.0).abs() > 0.5 && text_size > 0.0;
        let font = font.map(clean_value).filter(|f| !f.is_empty());
        if font.is_none() && rgb.is_none() && !scaled {
            return None;
        }
        let size = scaled.then(|| text_size * size_percent / 100.0);
        let key = format!("{font:?}|{rgb:?}|{size:?}");
        if let Some((_, def)) = self.bullet_styles.iter().find(|(k, _)| *k == key) {
            return Some(def.self_id.clone());
        }
        let id = format!(
            "CharacterStyle/List marker {}",
            self.bullet_styles.len() + 1
        );
        let fill_color = rgb.map(|c| self.run_color(c, None));
        let def = CharacterStyleDef {
            self_id: id.clone(),
            name: Some(id["CharacterStyle/".len()..].to_string()),
            font,
            point_size: size.map(n),
            fill_color,
            ..CharacterStyleDef::default()
        };
        self.bullet_styles.push((key, def));
        Some(id)
    }

    fn paragraphs(&mut self, paras: &[Para]) -> Vec<Paragraph> {
        let mut out = Vec::with_capacity(paras.len());
        for p in paras {
            // The theme font the paragraph's style is rooted in: a run in
            // that font takes it from the style, a run in the other theme
            // font from its character style (slide ADR 713).
            let root_font = match p.style.as_deref() {
                Some("Title") => Some("major"),
                Some(_) => Some("minor"),
                None => None,
            };
            let style = match &p.style {
                Some(name) => {
                    self.para_styles.insert(name.clone());
                    format!("ParagraphStyle/{name}")
                }
                None => NORMAL_PARA_STYLE.to_string(),
            };
            let mut para = Paragraph {
                paragraph_style: Some(style),
                justification: Some(match p.align.as_str() {
                    "ctr" => Justification::CenterAlign,
                    "r" => Justification::RightAlign,
                    "just" => Justification::LeftJustified,
                    "dist" => Justification::FullyJustified,
                    _ => Justification::LeftAlign,
                }),
                left_indent: Some(n(p.margin_left)),
                first_line_indent: Some(n(p.indent)),
                space_before: Some(n(p.space_before)),
                space_after: Some(n(p.space_after)),
                hyphenation: Some(false),
                bullets_list_type: Some(
                    match &p.bullet {
                        Some(Bullet::Char { .. }) => "BulletList",
                        Some(Bullet::Number { .. }) => "NumberedList",
                        None => "NoList",
                    }
                    .into(),
                ),
                ..Paragraph::default()
            };
            if let Some(Bullet::Char { ch, .. }) = &p.bullet {
                para.bullet_character = Some(ch.chars().next().map(|c| c as u32).unwrap_or(0x2022));
            }
            if let Some(Bullet::Number { scheme, start, .. }) = &p.bullet {
                apply_numbering(&mut para, scheme, *start);
            }
            // The marker's own font, colour and size (`buFont`, `buClr`,
            // `buSzPct`) as a character style on the paragraph.
            let text_size = p
                .runs
                .iter()
                .map(|r| r.size)
                .find(|s| *s > 0.0)
                .unwrap_or(0.0);
            match &p.bullet {
                Some(Bullet::Char {
                    font,
                    rgb,
                    size_percent,
                    ..
                }) => {
                    para.bullets_character_style =
                        self.marker_style(font.as_deref(), *rgb, *size_percent, text_size);
                }
                Some(Bullet::Number {
                    rgb, size_percent, ..
                }) => {
                    para.bullets_and_numbering_digits_character_style =
                        self.marker_style(None, *rgb, *size_percent, text_size);
                }
                None => {}
            }
            // An empty paragraph's line is its size alone: no run.
            let mut chars = 0u32;
            for r in &p.runs {
                // Engine ADR 1090 — an equation stands at its character, at
                // the size of its own run.
                if let Some(math) = &r.math {
                    para.equations.push(paged_model::equation::Equation {
                        offset: chars,
                        math: math.clone(),
                        point_size: (r.size > 0.0).then(|| n(r.size)),
                    });
                    continue;
                }
                let color = self.run_color(r.rgb, r.theme.as_deref());
                let (font, character_style) = match r.theme_font.as_deref() {
                    Some(f) if Some(f) == root_font => (None, NO_CHAR_STYLE),
                    Some("major") => (None, HEADINGS_FONT_STYLE),
                    Some(_) => (None, BODY_FONT_STYLE),
                    None => (
                        Some(clean_value(&r.font)).filter(|f| !f.is_empty()),
                        NO_CHAR_STYLE,
                    ),
                };
                let text = if r.line_break {
                    "\u{2028}".to_string()
                } else if r.field.as_deref() == Some("slidenum") {
                    // The page's own number, so it follows the slide when
                    // slides move (and resolves per page on a master).
                    AUTO_PAGE_NUMBER_MARKER.to_string()
                } else {
                    clean_text(&r.text)
                };
                if text.is_empty() {
                    continue;
                }
                chars += text.chars().count() as u32;
                let tracking = if r.size > 0.0 {
                    r.tracking / r.size * 1000.0
                } else {
                    0.0
                };
                para.runs.push(CharacterRun {
                    character_style: Some(character_style.into()),
                    font,
                    font_style: Some(
                        match (r.bold, r.italic) {
                            (true, true) => "Bold Italic",
                            (true, false) => "Bold",
                            (false, true) => "Italic",
                            _ => "Regular",
                        }
                        .into(),
                    ),
                    point_size: Some(n(r.size)),
                    fill_color: Some(color),
                    underline: r.underline.then_some(true),
                    strikethru: r.strike.then_some(true),
                    capitalization: match r.caps.as_deref() {
                        Some("all") => Some("AllCaps".into()),
                        Some("small") => Some("SmallCaps".into()),
                        _ => None,
                    },
                    tracking: (tracking.abs() > 0.01).then(|| n(tracking)),
                    baseline_shift: (r.baseline.abs() > 0.01)
                        .then(|| n(r.baseline / 100.0 * r.size)),
                    // Leading is a character attribute: a line takes the
                    // largest leading of its runs, so every run carries it.
                    leading: p.leading.map(n),
                    hyperlink_source: r.link.as_ref().and_then(|h| self.text_link(h)),
                    field: r.field.as_deref().and_then(datetime_field),
                    text,
                    ..CharacterRun::default()
                });
            }
            out.push(para);
        }
        out
    }
}

/// A top-level slide item's shape key: its `cNvPr` id, or `bg` for the
/// slide's background (the one item with no shape behind it).
/// The box an item covers on its slide, `[left, top, right, bottom]` pt:
/// its local box `(0, 0)`–`(w, h)` through its transform.
fn slide_box(it: &Item) -> [f64; 4] {
    let m = &it.transform;
    let at = |x: f64, y: f64| (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
    let pts = [at(0.0, 0.0), at(it.w, 0.0), at(0.0, it.h), at(it.w, it.h)];
    let xs = pts.iter().map(|p| p.0);
    let ys = pts.iter().map(|p| p.1);
    [
        xs.clone().fold(f64::INFINITY, f64::min),
        ys.clone().fold(f64::INFINITY, f64::min),
        xs.fold(f64::NEG_INFINITY, f64::max),
        ys.fold(f64::NEG_INFINITY, f64::max),
    ]
}

/// Place a pattern's tile picture in `poly`: the picture's pixels on the
/// slide's grid, mapped into the item's inner space through the inverse
/// of its transform, so the pattern stays upright as PowerPoint draws it.
fn place_tile(
    poly: &mut paged_model::Polygon,
    t: &dml_native::pattern::PatternTile,
    transform: &[f64; 6],
    id: &str,
) {
    let [a, b, c, d, e, f] = *transform;
    let det = a * d - b * c;
    if det.abs() < 1e-12 {
        return;
    }
    // inv(T) ∘ S, S the pixels' scale and origin on the slide.
    let inv = [
        d / det,
        -b / det,
        -c / det,
        a / det,
        (c * f - d * e) / det,
        (b * e - a * f) / det,
    ];
    let k = 1.0 / t.px_per_pt;
    let s = [k, 0.0, 0.0, k, t.origin[0], t.origin[1]];
    let m = paged_geom::affine64::multiply(&inv, &s);
    poly.has_image_element = true;
    poly.image_link = Some(format!("file:pattern-{id}.png"));
    poly.image_item_transform = Some(matrix(&m));
    poly.image_bytes = Some(pptx_core::transcode::png_indexed(
        t.w, t.h, &t.palette, &t.indices,
    ));
}

pub fn slide_key(it: &Item) -> String {
    if it.meta.shape_id == 0 && it.meta.order == 0 {
        "bg".to_string()
    } else {
        it.meta.shape_id.to_string()
    }
}

/// Build `deck` as a native document. `images` returns a package part's
/// bytes.
pub fn build(deck: &Deck, images: &dyn Fn(&str) -> Option<Vec<u8>>, name: &str) -> Built {
    let mut w = Builder {
        images,
        dml: Mapper::with_theme_keys(&deck.theme_colors, theme_namer)
            .alpha_stops()
            .pattern_swatches(),
        stories: Vec::new(),
        story_of: BTreeMap::new(),
        para_styles: BTreeSet::new(),
        elements: BTreeMap::new(),
        table_styles: Vec::new(),
        cell_styles: Vec::new(),
        bullet_styles: Vec::new(),
        page_of_part: deck
            .slides
            .iter()
            .map(|s| (s.part.clone(), s.id.clone()))
            .collect(),
        links: Vec::new(),
        item_links: Vec::new(),
        object_styles: Vec::new(),
        diagnostics: Vec::new(),
        media: BTreeMap::new(),
        media_timing: BTreeMap::new(),
    };
    const IDENTITY: [f32; 6] = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
    let bounds = Bounds {
        top: 0.0,
        left: 0.0,
        bottom: n(deck.height),
        right: n(deck.width),
    };
    let page = |id: String, master: &str, name: String| Page {
        applied_master: Some(master.to_string()),
        item_transform: Some(IDENTITY),
        master_page_transform: Some(IDENTITY),
        name: Some(name),
        ..Page::new(id, bounds)
    };

    let mut master_spreads = HashMap::new();
    let mut master_srcs = Vec::new();
    // Slide ADR 712: every element each master spread's items became, so
    // the spreads based on it (layouts, slides) can hide them by id.
    let mut elements_of: HashMap<String, HashMap<String, Vec<String>>> = HashMap::new();
    for m in &deck.masters {
        let parent = m.parent.as_deref().unwrap_or("n");
        let page_name = if m.is_master {
            format!("S{}", m.id)
        } else {
            m.id.to_uppercase()
        };
        let mut p = page(master_page_id(&m.id), parent, page_name);
        p.show_master_items = Some(true);
        p.override_list = m
            .overrides
            .iter()
            .flat_map(|id| {
                m.parent
                    .as_ref()
                    .and_then(|pm| elements_of.get(pm))
                    .and_then(|e| e.get(id))
                    .cloned()
                    .unwrap_or_default()
            })
            .collect();
        let mut sb = SpreadBuilder::new(Spread {
            self_id: Some(m.id.clone()),
            item_transform: Some(IDENTITY),
            pages: vec![p],
            ..Spread::default()
        });
        // A master's and a layout's items carry their shape keys, as a
        // slide's do: export writes an edited layout back from them.
        let part = if m.is_master {
            &m.master_part
        } else {
            &m.layout_part
        };
        for it in &m.items {
            let key = (it.meta.shape_id != 0).then(|| format!("{part}#{}", slide_key(it)));
            w.item(&mut sb, it, key.as_deref());
        }
        sb.label(&master_page_id(&m.id), master_label(m).as_deref());
        elements_of.insert(m.id.clone(), item_elements(&sb.spread, &m.items));
        let src = format!("MasterSpreads/MasterSpread_{}.xml", m.id);
        master_srcs.push(src.clone());
        let name = clean_name(&m.name);
        master_spreads.insert(
            m.id.clone(),
            ParsedMasterSpread {
                src,
                self_id: m.id.clone(),
                spread: sb.spread,
                name: Some(name),
            },
        );
    }

    let mut spreads = Vec::new();
    for s in &deck.slides {
        let master = s.master.as_deref().unwrap_or("n");
        let mut p = page(s.id.clone(), master, (s.index + 1).to_string());
        p.show_master_items = Some(s.show_master_items);
        // Slide ADR 712: the slide hides its layout's placeholders; its own
        // stand in for them.
        p.override_list = s
            .overrides
            .iter()
            .flat_map(|id| {
                s.master
                    .as_ref()
                    .and_then(|m| elements_of.get(m))
                    .and_then(|e| e.get(id))
                    .cloned()
                    .unwrap_or_default()
            })
            .collect();
        let mut sb = SpreadBuilder::new(Spread {
            self_id: Some(format!("s{}", s.id)),
            item_transform: Some(IDENTITY),
            pages: vec![p],
            ..Spread::default()
        });
        // The slide's notes, hidden flag and transition ride its page as
        // plugin metadata, so they move, duplicate and undo with it.
        w.media_timing = s
            .timing
            .as_ref()
            .map(pptx_core::av::media_timing)
            .unwrap_or_default();
        for it in &s.items {
            w.item(&mut sb, it, Some(&format!("{}#{}", s.part, slide_key(it))));
        }
        glue_connectors(&mut sb.spread, &s.items, &w.elements);
        // After the items: the timing names the elements they became.
        sb.label(&s.id, slide_label_with(s, &w.elements).as_deref());
        spreads.push(ParsedSpread {
            src: format!("Spreads/Spread_s{}.xml", s.id),
            spread: sb.spread,
        });
    }

    // The theme (slide ADR 713): every slot and the colour picker's tints
    // as swatches, whether the deck's art uses them or not, so a colour
    // picked from the "Theme" group stays a theme colour.
    let theme_table: Vec<(String, Rgb)> = deck
        .theme
        .as_ref()
        .map(ThemeIr::rgb_table)
        .unwrap_or_else(|| deck.theme_colors.clone());
    if !theme_table.is_empty() {
        for k in live_theme::group_keys(&theme_table) {
            if let Some(rgb) = k.rgb(&theme_table) {
                w.dml.palette.themed(&k.swatch_id(), &k.name(), rgb);
            }
        }
    }
    // The paragraph styles placeholders map to (slide ADR 719): the roots
    // carry the theme fonts, each level its master text style's look.
    let (major, minor) = deck
        .theme
        .as_ref()
        .map(|t| (t.major.clone(), t.minor.clone()))
        .unwrap_or_default();
    let font_of = |which: &str| {
        let f = if which == "major" { &major } else { &minor };
        Some(clean_value(f)).filter(|f| !f.is_empty())
    };
    let mut para_defs: Vec<ParagraphStyleDef> = Vec::new();
    for ps in &deck.paragraph_styles {
        let id = format!("ParagraphStyle/{}", ps.name);
        let mut def = ParagraphStyleDef {
            self_id: id.clone(),
            name: Some(ps.name.clone()),
            based_on: ps.based_on.as_ref().map(|b| format!("ParagraphStyle/{b}")),
            font: ps.theme_font.as_deref().and_then(font_of),
            ..ParagraphStyleDef::default()
        };
        if let Some(p) = &ps.level {
            if let Some(r) = p.runs.first() {
                def.point_size = Some(n(r.size));
                def.fill_color = Some(w.run_color(r.rgb, r.theme.as_deref()));
                if r.theme_font.is_none() && ps.theme_font.is_none() {
                    def.font = Some(clean_value(&r.font)).filter(|f| !f.is_empty());
                }
            }
            def.justification = Some(match p.align.as_str() {
                "ctr" => Justification::CenterAlign,
                "r" => Justification::RightAlign,
                "just" => Justification::LeftJustified,
                "dist" => Justification::FullyJustified,
                _ => Justification::LeftAlign,
            });
            def.left_indent = Some(n(p.margin_left));
            def.first_line_indent = Some(n(p.indent));
            def.space_before = Some(n(p.space_before));
            def.space_after = Some(n(p.space_after));
        }
        para_defs.push(def);
    }

    // Resources (after the items, which registered colours and styles).
    let mut palette = Graphic::default();
    let mut color = |id: &str, name: &str, space: ColorSpace, value: Vec<f32>| {
        palette.colors.insert(
            id.to_string(),
            ColorEntry {
                self_id: id.to_string(),
                name: Some(name.to_string()),
                space,
                value,
                model: ColorModel::Process,
                alternate_space: None,
                alternate_value: Vec::new(),
                tint: None,
                alpha: None,
                theme_ref: None,
            },
        );
    };
    color(
        "Color/Black",
        "Black",
        ColorSpace::Cmyk,
        vec![0.0, 0.0, 0.0, 100.0],
    );
    color("Color/Paper", "Paper", ColorSpace::Cmyk, vec![0.0; 4]);
    // The engine's theme (ADR 1056): the swatches that are keys of its
    // slots follow them, so a theme change recolours the art.
    let theme = engine_theme(deck, images);
    for mut c in w.dml.palette.color_entries() {
        if let Some(t) = &theme {
            c.theme_ref = theme_ref_of(t, &c);
        }
        palette.colors.insert(c.self_id.clone(), c);
    }
    for g in w.dml.palette.gradient_entries() {
        palette.gradients.insert(g.self_id.clone(), g);
    }
    for p in w.dml.palette.pattern_entries() {
        palette.patterns.insert(p.self_id.clone(), p);
    }
    palette.swatches.insert(
        NONE_SWATCH.into(),
        SwatchEntry {
            self_id: NONE_SWATCH.into(),
            name: Some("None".into()),
            color_ref: None,
        },
    );
    // The "Theme" swatch group: the slots, their tints, then any other
    // theme colour the deck's art names (slide ADR 713).
    if !theme_table.is_empty() {
        let mut members: Vec<String> = live_theme::group_keys(&theme_table)
            .iter()
            .map(Key::swatch_id)
            .collect();
        for (id, _) in w.dml.palette.named() {
            if Key::of_swatch(id).is_some() && !members.contains(id) {
                members.push(id.clone());
            }
        }
        palette.color_groups.insert(
            live_theme::GROUP_ID.into(),
            paged_model::ColorGroupEntry {
                self_id: live_theme::GROUP_ID.into(),
                name: Some(live_theme::GROUP_NAME.into()),
                members,
            },
        );
    }

    let mut styles = StyleSheet::default();
    styles.character_styles.insert(
        NO_CHAR_STYLE.into(),
        CharacterStyleDef {
            self_id: NO_CHAR_STYLE.into(),
            name: Some("$ID/[No character style]".into()),
            ..CharacterStyleDef::default()
        },
    );
    let mut para_style = |id: String, name: String| {
        styles.paragraph_styles.insert(
            id.clone(),
            ParagraphStyleDef {
                self_id: id,
                name: Some(name),
                ..ParagraphStyleDef::default()
            },
        );
    };
    para_style(NO_PARA_STYLE.into(), "$ID/[No paragraph style]".into());
    para_style(NORMAL_PARA_STYLE.into(), "$ID/NormalParagraphStyle".into());
    for s in &w.para_styles {
        para_style(format!("ParagraphStyle/{s}"), s.clone());
    }
    for def in para_defs {
        styles.paragraph_styles.insert(def.self_id.clone(), def);
    }
    // The theme fonts as character styles, for runs in a theme font their
    // paragraph's style is not rooted in.
    for (id, which) in [(HEADINGS_FONT_STYLE, "major"), (BODY_FONT_STYLE, "minor")] {
        styles.character_styles.insert(
            id.to_string(),
            CharacterStyleDef {
                self_id: id.to_string(),
                name: Some(id["CharacterStyle/".len()..].to_string()),
                font: font_of(which),
                ..CharacterStyleDef::default()
            },
        );
    }
    for (_, def) in w.bullet_styles.drain(..) {
        styles.character_styles.insert(def.self_id.clone(), def);
    }
    let mut cell_style = |id: &str, name: &str, fill: Option<String>| {
        styles.cell_styles.insert(
            id.to_string(),
            CellStyleDef {
                self_id: id.to_string(),
                name: Some(name.to_string()),
                fill_color: fill,
                ..CellStyleDef::default()
            },
        );
    };
    cell_style(NO_CELL_STYLE, "$ID/[None]", None);
    for (id, fill) in &w.cell_styles {
        cell_style(id, &id["CellStyle/".len()..], swatch(fill.clone()));
    }
    styles.table_styles.insert(
        NO_TABLE_STYLE.into(),
        TableStyleDef {
            self_id: NO_TABLE_STYLE.into(),
            name: Some("$ID/[No table style]".into()),
            ..TableStyleDef::default()
        },
    );
    for (_, def) in w.table_styles.drain(..) {
        styles.table_styles.insert(def.self_id.clone(), def);
    }
    styles.object_styles.insert(
        NO_OBJECT_STYLE.into(),
        ObjectStyleDef {
            self_id: NO_OBJECT_STYLE.into(),
            name: Some("$ID/[None]".into()),
            ..ObjectStyleDef::default()
        },
    );
    for (_, def) in w.object_styles.drain(..) {
        styles.object_styles.insert(def.self_id.clone(), def);
    }

    let mut hyperlinks = Vec::new();
    let mut hyperlink_destinations = Vec::new();
    for (k, dest) in std::mem::take(&mut w.links) {
        let kind = match dest {
            paged_model::HyperlinkDestinationKind::Page(_) => "HyperlinkPageDestination",
            _ => "HyperlinkURLDestination",
        };
        let did = format!("{kind}/hl{k}");
        hyperlink_destinations.push(paged_model::HyperlinkDestination {
            self_id: did.clone(),
            kind: dest,
        });
        hyperlinks.push(paged_model::Hyperlink {
            self_id: format!("Hyperlink/hl{k}"),
            name: Some(format!("Hyperlink {k}")),
            source: Some(format!("HyperlinkTextSource/hl{k}")),
            destination: Some(did),
        });
    }
    let mut hyperlink_page_item_sources = Vec::new();
    for (n, (element, dest)) in std::mem::take(&mut w.item_links).into_iter().enumerate() {
        let n = n + 1;
        let kind = match dest {
            paged_model::HyperlinkDestinationKind::Page(_) => "HyperlinkPageDestination",
            _ => "HyperlinkURLDestination",
        };
        let did = format!("{kind}/hs{n}");
        hyperlink_destinations.push(paged_model::HyperlinkDestination {
            self_id: did.clone(),
            kind: dest,
        });
        let src = format!("HyperlinkPageItemSource/hs{n}");
        hyperlink_page_item_sources.push(paged_model::HyperlinkPageItemSource {
            self_id: src.clone(),
            source_page_item: element,
            name: None,
        });
        hyperlinks.push(paged_model::Hyperlink {
            self_id: format!("Hyperlink/hs{n}"),
            name: Some(format!("Shape link {n}")),
            source: Some(src),
            destination: Some(did),
        });
    }
    let designmap = DesignMap {
        hyperlinks,
        hyperlink_destinations,
        hyperlink_page_item_sources,
        spreads: spreads
            .iter()
            .map(|s| SpreadRef { src: s.src.clone() })
            .collect(),
        stories: w
            .stories
            .iter()
            .map(|s| StoryRef { src: s.src.clone() })
            .collect(),
        master_spreads: master_srcs,
        dom_version: Some(DOM_VERSION.into()),
        document_name: Some(name.to_string()),
        labels: std::iter::once((
            SLIDE_LABEL_KEY.to_string(),
            deck_label_with_theme(
                name,
                deck.width,
                deck.height,
                &deck.fonts,
                &deck.custom_shows,
                deck.theme.as_ref(),
            ),
        ))
        .chain(
            paged_ooxml::docprops::label_value(&deck.properties)
                .map(|v| (paged_ooxml::docprops::LABEL_KEY.to_string(), v)),
        )
        .collect(),
        document_preference: DocumentPreference {
            page_width: Some(n(deck.width)),
            page_height: Some(n(deck.height)),
            facing_pages: Some(false),
            ..DocumentPreference::default()
        },
        xml_tags: vec![XmlTag {
            self_id: "XMLTag/$ID/Root".into(),
            name: "Root".into(),
            color: None,
        }],
        ..DesignMap::default()
    };

    // The derived caches are not part of the model part; the engine
    // rebuilds them when it opens the package.
    let document = Document {
        designmap,
        palette,
        spreads,
        stories: std::mem::take(&mut w.stories),
        master_spreads,
        frame_for_story: HashMap::new(),
        text_frame_index: HashMap::new(),
        styles,
        anchors: Vec::new(),
        symbols: Vec::new(),
        comment_threads: Vec::new(),
        people: Vec::new(),
        theme,
    };
    Built {
        document,
        stories: w.story_of,
        elements: w.elements,
        diagnostics: {
            // What the engine could not hold of the deck's paint, once
            // per kind, under the shared mapper's own `dml.*` codes.
            let mut d = w.diagnostics;
            d.extend_losses(w.dml.take_losses());
            d
        },
        media: w.media,
    }
}

/// The deck's theme as the engine's theme (engine ADR 1056): the twelve
/// slots, the font scheme with its scripts, and the theme part as the file
/// wrote it. Read from the part when the package has it; else from the
/// deck's own data (`ThemeIr`: slots and the two Latin fonts).
fn engine_theme(
    deck: &Deck,
    images: &dyn Fn(&str) -> Option<Vec<u8>>,
) -> Option<paged_model::Theme> {
    use paged_model::{Theme, ThemeColor, ThemeFonts};

    // The part as the shared reader lowers it (dml-native, engine ADR 1056).
    if let Some(t) = deck
        .theme_part
        .as_deref()
        .and_then(images)
        .and_then(|bytes| dml_native::theme::engine_theme(&bytes))
    {
        return Some(t);
    }
    let ir = deck.theme.as_ref()?;
    let face = |f: &str| Some(f.to_string()).filter(|f| !f.is_empty());
    Some(Theme {
        name: ir.name.clone(),
        colors: ir
            .colors
            .iter()
            .map(|(slot, hex)| ThemeColor {
                slot: slot.clone(),
                value: hex.to_uppercase(),
                system: None,
            })
            .collect(),
        major: ThemeFonts {
            latin: face(&ir.major),
            ..ThemeFonts::default()
        },
        minor: ThemeFonts {
            latin: face(&ir.minor),
            ..ThemeFonts::default()
        },
        ..Theme::default()
    })
}

/// The theme slot (and transforms) a swatch follows, when its id is a key
/// of the deck's own theme and the engine theme resolves it to the swatch's
/// colour (so following it changes nothing today).
fn theme_ref_of(theme: &paged_model::Theme, c: &ColorEntry) -> Option<paged_model::ThemeRef> {
    let key = Key::of_swatch(&c.self_id).filter(|k| k.theme.is_none())?;
    dml_native::theme::follow(
        theme,
        paged_model::ThemeRef {
            slot: key.slot,
            transforms: key.transforms,
        },
        &c.value,
    )
}

/// Build `deck` and package it as `.paged`. `images` returns a package
/// part's bytes.
pub fn write(
    deck: &Deck,
    images: &dyn Fn(&str) -> Option<Vec<u8>>,
    name: &str,
) -> Result<Written, String> {
    let built = build(deck, images, name);
    let paged = paged_store::package::wrap_document_with_parts(
        &built.document,
        name,
        n(deck.width),
        n(deck.height),
        &built.media,
    )
    .map_err(|e| format!("package the deck: {e}"))?;
    Ok(Written {
        paged,
        stories: built.stories,
        elements: built.elements,
        diagnostics: built.diagnostics,
    })
}

/// The `format` of the engine's page-item snippets (engine ADR 193).
pub const SNIPPET_FORMAT: &str = "paged.snippet/1";

/// One item of a slide as a page-item snippet (engine ADR 193): the item
/// built exactly as [`build`] builds it on its slide (its members, stories,
/// label and the colours, gradients and styles they name), in the JSON the
/// engine's `pasteElements` takes. A live chart redrawn after its data
/// changed (ADR 715) is pasted in place of the group it replaces. `slide`
/// is the item's slide in `deck`; the item must be one of its top-level
/// items.
pub fn snippet(deck: &Deck, slide: usize, item: &Item) -> Result<String, String> {
    let page = deck
        .slides
        .get(slide)
        .ok_or_else(|| format!("no slide {slide}"))?;
    let mini = Deck {
        masters: Vec::new(),
        slides: vec![SlidePage {
            items: vec![item.clone()],
            notes: None,
            transition: None,
            timing_xml: None,
            ..page.clone()
        }],
        diagnostics: Vec::new(),
        ..deck.clone()
    };
    let built = build(&mini, &|_| None, "snippet");
    let mut doc = built.document;
    let mut spread = doc
        .spreads
        .pop()
        .ok_or_else(|| "the item built no spread".to_string())?
        .spread;
    spread.pages.clear();
    spread.labels.remove(&page.id);
    // The box of the item's outline, spread space: [top, left, bottom, right].
    let m = &item.transform;
    let corners = [(0.0, 0.0), (item.w, 0.0), (0.0, item.h), (item.w, item.h)];
    let (mut l, mut t, mut r, mut b) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for (x, y) in corners {
        let (px, py) = (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
        l = l.min(px);
        t = t.min(py);
        r = r.max(px);
        b = b.max(py);
    }
    let text = doc
        .stories
        .iter()
        .flat_map(|s| s.story.paragraphs.iter())
        .flat_map(|p| p.runs.iter())
        .map(|r| r.text.as_str())
        .collect::<Vec<_>>()
        .join("");
    let value = serde_json::json!({
        "format": SNIPPET_FORMAT,
        "spread": spread,
        "stories": doc.stories,
        "hyperlinks": [],
        "bounds": [n(t), n(l), n(b), n(r)],
        "page_origin": [0.0, 0.0],
        "page_id": page.id,
        "resources": {
            "colors": doc.palette.colors,
            "swatches": doc.palette.swatches,
            "gradients": doc.palette.gradients,
            "paragraph_styles": doc.styles.paragraph_styles,
            "character_styles": doc.styles.character_styles,
        },
        "text": text,
    });
    serde_json::to_string(&value).map_err(|e| e.to_string())
}

/// PowerPoint's `a:buAutoNum type` (ECMA-376 `ST_TextAutonumberScheme`) as the
/// engine's numbering: the format sample (`1, 2, 3, 4...`) and the expression
/// around the number (`^#.^t`: the number, a period, a tab). The Latin schemes
/// (arabic, roman and alphabetic, in upper and lower case, with a period, one
/// or two parentheses, or nothing); any other scheme reads as `1.`.
fn numbering_of(scheme: &str) -> (&'static str, &'static str) {
    let format = if scheme.starts_with("alphaUc") {
        "A, B, C, D..."
    } else if scheme.starts_with("alphaLc") {
        "a, b, c, d..."
    } else if scheme.starts_with("romanUc") {
        "I, II, III, IV..."
    } else if scheme.starts_with("romanLc") {
        "i, ii, iii, iv..."
    } else {
        "1, 2, 3, 4..."
    };
    let expression = if scheme.ends_with("ParenBoth") {
        "(^#)^t"
    } else if scheme.ends_with("ParenR") {
        "^#)^t"
    } else if scheme.ends_with("Plain") {
        "^#^t"
    } else {
        "^#.^t"
    };
    (format, expression)
}

/// PowerPoint's date and time field types (`a:fld type="datetimeN"`) and the
/// Word-style picture the engine's `DATE` / `TIME` field formats them with,
/// as PowerPoint 16 renders them in the English (US) language (read back
/// from the application, not from the specification).
const DATETIME_PICTURES: [(&str, &str); 13] = [
    ("datetime1", "M/d/yy"),
    ("datetime2", "dddd, MMMM d, yyyy"),
    ("datetime3", "d MMMM yyyy"),
    ("datetime4", "MMMM d, yyyy"),
    ("datetime5", "d-MMM-yy"),
    ("datetime6", "MMMM yy"),
    ("datetime7", "MMM-yy"),
    ("datetime8", "M/d/yy h:mm AM/PM"),
    ("datetime9", "M/d/yy h:mm:ss AM/PM"),
    ("datetime10", "H:mm"),
    ("datetime11", "H:mm:ss"),
    ("datetime12", "h:mm AM/PM"),
    ("datetime13", "h:mm:ss AM/PM"),
];

/// The engine field a PowerPoint `a:fld type` is: a date or time that follows
/// the clock, with the run's own text as the result it came with. `None` for
/// every other field type (`slidenum` has its own marker).
pub fn datetime_field(field_type: &str) -> Option<paged_model::WordField> {
    let (_, picture) = DATETIME_PICTURES.iter().find(|(t, _)| *t == field_type)?;
    let time = picture.contains(['h', 'H']);
    Some(paged_model::WordField {
        code: format!("{} \\@ \"{picture}\"", if time { "TIME" } else { "DATE" }),
        kind: paged_model::WordFieldKind::Date {
            format: Some((*picture).to_string()),
            time,
        },
        number_format: None,
    })
}

/// The PowerPoint `a:fld type` of an engine date or time field, when its
/// picture is one of PowerPoint's thirteen.
pub fn datetime_type_of(field: &paged_model::WordField) -> Option<&'static str> {
    let paged_model::WordFieldKind::Date { format, .. } = &field.kind else {
        return None;
    };
    let picture = format.as_deref()?;
    DATETIME_PICTURES
        .iter()
        .find(|(_, p)| *p == picture)
        .map(|(t, _)| *t)
}

/// Give a numbered paragraph PowerPoint's scheme and start.
fn apply_numbering(para: &mut Paragraph, scheme: &str, start: i32) {
    let (format, expression) = numbering_of(scheme);
    para.numbering_format = Some(format.to_string());
    para.numbering_expression = Some(expression.to_string());
    if start > 1 {
        para.numbering_start_at = Some(start);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn powerpoints_date_and_time_types_are_engine_date_fields_and_back() {
        for n in 1..=13 {
            let t = format!("datetime{n}");
            let f = datetime_field(&t).expect("a known type");
            assert_eq!(datetime_type_of(&f), Some(DATETIME_PICTURES[n - 1].0));
        }
        let f = datetime_field("datetime1").unwrap();
        assert_eq!(f.code, "DATE \\@ \"M/d/yy\"");
        assert!(matches!(
            datetime_field("datetime12").unwrap().kind,
            paged_model::WordFieldKind::Date { time: true, .. }
        ));
        assert!(datetime_field("slidenum").is_none());
        assert!(datetime_field("datetime14").is_none());
        // The engine formats a field with PowerPoint's own result.
        let at = paged_model::word_field::CivilDateTime {
            year: 2026,
            month: 11,
            day: 1,
            hour: 19,
            minute: 48,
            second: 56,
        };
        let shown = |t: &str| match datetime_field(t).unwrap().kind {
            paged_model::WordFieldKind::Date { format, time } => {
                paged_model::word_field::format_word_date(format.as_deref(), &at, time)
            }
            _ => unreachable!(),
        };
        // Read back from PowerPoint 16 on 2026-11-01 19:48:56.
        for (t, want) in [
            ("datetime1", "11/1/26"),
            ("datetime2", "Sunday, November 1, 2026"),
            ("datetime3", "1 November 2026"),
            ("datetime4", "November 1, 2026"),
            ("datetime5", "1-Nov-26"),
            ("datetime6", "November 26"),
            ("datetime7", "Nov-26"),
            ("datetime8", "11/1/26 7:48 PM"),
            ("datetime9", "11/1/26 7:48:56 PM"),
            ("datetime10", "19:48"),
            ("datetime11", "19:48:56"),
            ("datetime12", "7:48 PM"),
            ("datetime13", "7:48:56 PM"),
        ] {
            assert_eq!(shown(t), want, "{t}");
        }
    }

    #[test]
    fn a_numbering_scheme_becomes_the_engines_format_and_expression() {
        assert_eq!(numbering_of("arabicPeriod"), ("1, 2, 3, 4...", "^#.^t"));
        assert_eq!(numbering_of("arabicParenR"), ("1, 2, 3, 4...", "^#)^t"));
        assert_eq!(numbering_of("arabicParenBoth"), ("1, 2, 3, 4...", "(^#)^t"));
        assert_eq!(numbering_of("arabicPlain"), ("1, 2, 3, 4...", "^#^t"));
        assert_eq!(
            numbering_of("romanUcPeriod"),
            ("I, II, III, IV...", "^#.^t")
        );
        assert_eq!(
            numbering_of("romanLcParenR"),
            ("i, ii, iii, iv...", "^#)^t")
        );
        assert_eq!(numbering_of("alphaUcPeriod"), ("A, B, C, D...", "^#.^t"));
        assert_eq!(
            numbering_of("alphaLcParenBoth"),
            ("a, b, c, d...", "(^#)^t")
        );
        // A scheme this does not map reads as `1.`.
        assert_eq!(
            numbering_of("ea1JpnChsDbPeriod"),
            ("1, 2, 3, 4...", "^#.^t")
        );
    }

    #[test]
    fn a_numbered_paragraph_takes_the_scheme_and_a_start_past_one() {
        let mut p = Paragraph::default();
        apply_numbering(&mut p, "romanLcPeriod", 4);
        assert_eq!(p.numbering_format.as_deref(), Some("i, ii, iii, iv..."));
        assert_eq!(p.numbering_expression.as_deref(), Some("^#.^t"));
        assert_eq!(p.numbering_start_at, Some(4));
        // Starting at 1 is the default: nothing is written.
        let mut q = Paragraph::default();
        apply_numbering(&mut q, "arabicPeriod", 1);
        assert_eq!(q.numbering_start_at, None);
    }

    #[test]
    fn the_deck_label_is_an_ascii_envelope_of_the_deck() {
        let label = deck_label("Präsentation 🎉", 960.0, 540.0, &["Calibri".into()], &[]);
        assert!(label.is_ascii(), "{label}");
        assert!(
            label.contains("Pr\\u00e4sentation \\ud83c\\udf89"),
            "{label}"
        );
        let v: serde_json::Value = serde_json::from_str(&label).unwrap();
        assert_eq!(v["v"], 1);
        assert_eq!(v["data"]["deck"]["name"], "Präsentation 🎉");
        assert_eq!(v["data"]["deck"]["width"], 960.0);
        assert_eq!(v["data"]["deck"]["fonts"][0], "Calibri");
    }

    #[test]
    fn a_cell_span_of_thousands_of_millions_is_held_to_the_grid() {
        // Every cell claims 4294967295 rows and columns: marking the slots
        // a span covers must stop at the grid, not loop over the span.
        let cell = pptx_core::TableCell {
            grid_span: u32::MAX,
            row_span: u32::MAX,
            ..Default::default()
        };
        let row = pptx_core::TableRow {
            height: 370_840,
            cells: vec![cell.clone(), cell.clone(), cell],
        };
        let table = pptx_core::Table {
            columns: vec![914_400, 914_400],
            rows: vec![row.clone(), row],
            ..Default::default()
        };
        let deck = slide_resolve::resolve(&pptx_core::Presentation {
            slide_size: (9_144_000, 6_858_000),
            slides: vec![pptx_core::Slide {
                shapes: vec![pptx_core::Shape::Frame(pptx_core::GraphicFrame {
                    nv: Default::default(),
                    xfrm: Some(Default::default()),
                    content: pptx_core::FrameContent::Table(table),
                })],
                ..Default::default()
            }],
            // A slide resolves against a master; a default one will do.
            masters: vec![Default::default()],
            ..Default::default()
        });
        let built = build(&deck, &|_| None, "deck");
        let tables: Vec<&NativeTable> = built
            .document
            .stories
            .iter()
            .flat_map(|s| &s.story.paragraphs)
            .filter_map(|p| p.table.as_ref())
            .collect();
        assert_eq!(tables.len(), 1);
        // The first cell covers the whole 2 x 2 grid; the rest are its
        // continuation.
        assert_eq!(tables[0].cells.len(), 1);
        assert_eq!(
            (tables[0].cells[0].row_span, tables[0].cells[0].column_span),
            (2, 2)
        );
    }
}
