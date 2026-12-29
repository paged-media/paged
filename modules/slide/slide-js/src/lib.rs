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

//! The wasm-bindgen surface of paged.slide. One module serves import and
//! export; the TypeScript bundle never interprets PresentationML itself.
//!
//! Opening a deck and writing one are `slide-file`'s (ADR 728), which every
//! headless surface calls natively: `importPptx` answers the whole document
//! and the import report, `exportPptx` writes the deck a document describes.

pub mod anim;

use pptx_core::loss::LossEntry;
use wasm_bindgen::prelude::*;

/// Read a `.pptx` and return the format-level IR as JSON (inspection).
#[wasm_bindgen(js_name = readPptx)]
pub fn read_pptx(bytes: &[u8]) -> Result<String, JsError> {
    let deck = pptx_import::import_pptx(bytes).map_err(|e| JsError::new(&e.to_string()))?;
    serde_json::to_string(&deck).map_err(|e| JsError::new(&e.to_string()))
}

/// A deck opened as a document ([`slide_file::open`]).
#[wasm_bindgen]
pub struct Imported {
    paged: Vec<u8>,
    report: String,
}

#[wasm_bindgen]
impl Imported {
    /// The `.paged` container for `host.nativeDocument.open`, with every
    /// part the deck keeps.
    #[wasm_bindgen(getter)]
    pub fn paged(&self) -> Vec<u8> {
        self.paged.clone()
    }

    /// [`slide_file::Report`] as JSON.
    #[wasm_bindgen(getter)]
    pub fn report(&self) -> String {
        self.report.clone()
    }
}

/// Read a `.pptx` into the `.paged` container of its native slides.
#[wasm_bindgen(js_name = importPptx)]
pub fn import_pptx(bytes: &[u8], name: &str) -> Result<Imported, JsError> {
    let opened = slide_file::open(bytes, name).map_err(|e| JsError::new(&e))?;
    Ok(Imported {
        paged: opened.paged,
        report: serde_json::to_string(&opened.report).map_err(|e| JsError::new(&e.to_string()))?,
    })
}

/// A deck's embedded faces a document may use: a JSON list of
/// `{ family, style, offset, length }` and their bytes, one after the other.
#[wasm_bindgen]
pub struct DeckFonts {
    faces: String,
    data: Vec<u8>,
}

#[wasm_bindgen]
impl DeckFonts {
    #[wasm_bindgen(getter)]
    pub fn faces(&self) -> String {
        self.faces.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn data(&self) -> Vec<u8> {
        self.data.clone()
    }
}

/// The faces of the source deck a document keeps, for one saved before it
/// carried them itself (engine ADR 1535).
#[wasm_bindgen(js_name = embeddedFonts)]
pub fn embedded_fonts(deck: &[u8]) -> DeckFonts {
    let mut data = Vec::new();
    let faces: Vec<serde_json::Value> = slide_file::deck_faces(deck)
        .into_iter()
        .map(|f| {
            let offset = data.len();
            data.extend_from_slice(&f.bytes);
            serde_json::json!({
                "family": f.family,
                "style": f.style,
                "offset": offset,
                "length": f.bytes.len(),
            })
        })
        .collect();
    DeckFonts {
        faces: serde_json::Value::from(faces).to_string(),
        data,
    }
}

/// The result of [`export_pptx`]: the deck and what it could not carry.
#[wasm_bindgen]
pub struct ExportedDeck {
    bytes: Vec<u8>,
    diagnostics: Vec<LossEntry>,
    not_exported: Vec<LossEntry>,
    rasters_needed: Vec<(String, f64)>,
}

#[wasm_bindgen]
impl ExportedDeck {
    #[wasm_bindgen(getter)]
    pub fn bytes(&self) -> Vec<u8> {
        self.bytes.clone()
    }

    /// What the export could not carry, as JSON loss entries (engine ADR
    /// 1097).
    #[wasm_bindgen(getter)]
    pub fn diagnostics(&self) -> String {
        serde_json::to_string(&self.diagnostics).unwrap_or_else(|_| "[]".into())
    }

    /// What is on the slides that could not round-trip, as JSON loss
    /// entries.
    #[wasm_bindgen(getter, js_name = notExported)]
    pub fn not_exported(&self) -> String {
        serde_json::to_string(&self.not_exported).unwrap_or_else(|_| "[]".into())
    }

    /// The pictures that need a PNG the host renders (an SVG's fallback, a
    /// format PowerPoint does not open), as JSON `[{id, dpi}]`. Export again
    /// with them in the plan's `rasters`.
    #[wasm_bindgen(getter, js_name = rastersNeeded)]
    pub fn rasters_needed(&self) -> String {
        let v: Vec<serde_json::Value> = self
            .rasters_needed
            .iter()
            .map(|(id, dpi)| serde_json::json!({ "id": id, "dpi": dpi }))
            .collect();
        serde_json::to_string(&v).unwrap_or_else(|_| "[]".into())
    }
}

/// Write the deck the document's container `paged` describes
/// ([`slide_file::export`]) as `format` (`pptx`, `potx`, `ppsx`). `rasters`
/// is a JSON object of PNGs by element id (base64), what a first export
/// asked for in `rastersNeeded`.
#[wasm_bindgen(js_name = exportPptx)]
pub fn export_pptx(paged: &[u8], format: &str, rasters: &str) -> Result<ExportedDeck, JsError> {
    let format = serde_json::from_value(serde_json::Value::from(format))
        .map_err(|e| JsError::new(&format!("format: {e}")))?;
    let rasters: std::collections::BTreeMap<String, String> =
        serde_json::from_str(rasters).map_err(|e| JsError::new(&format!("rasters: {e}")))?;
    let rasters = rasters
        .into_iter()
        .map(|(id, png)| {
            use base64::Engine as _;
            let png = base64::engine::general_purpose::STANDARD.decode(png)?;
            Ok((id, png))
        })
        .collect::<Result<_, base64::DecodeError>>()
        .map_err(|e| JsError::new(&format!("rasters: {e}")))?;
    let out = slide_file::export(paged, format, &rasters).map_err(|e| JsError::new(&e))?;
    Ok(ExportedDeck {
        bytes: out.bytes,
        diagnostics: out.diagnostics,
        not_exported: out.not_exported,
        rasters_needed: out.rasters_needed,
    })
}

// ── live charts (ADR 715) ───────────────────────────────────────────────────

/// The live charts of a deck document (ADR 715): its chart workbooks,
/// opened as the user edits them, and the redrawing of a chart frame from
/// its workbook as a page-item snippet.
#[wasm_bindgen]
pub struct LiveCharts {
    deck: pptx_core::Presentation,
    charts: slide_sheet::DeckCharts,
}

#[wasm_bindgen]
impl LiveCharts {
    /// The deck's charts, from the source deck the document keeps.
    #[wasm_bindgen(constructor)]
    pub fn new(pptx: &[u8]) -> Result<LiveCharts, JsError> {
        let deck = pptx_import::import_pptx(pptx).map_err(|e| JsError::new(&e.to_string()))?;
        let pkg = paged_ooxml::OpcPackage::read(pptx).map_err(|e| JsError::new(&e.to_string()))?;
        let (charts, _) = slide_sheet::DeckCharts::open(&pkg, &deck);
        Ok(LiveCharts { deck, charts })
    }

    /// Open a chart's workbook from the document's copy (`origin`:
    /// `embedded` or `synthesized`); without one, the deck's. Answers its
    /// grid (JSON).
    pub fn open(
        &mut self,
        part: &str,
        workbook: Option<Vec<u8>>,
        origin: &str,
    ) -> Result<String, JsError> {
        if let Some(bytes) = workbook {
            let origin = match origin {
                "synthesized" => slide_sheet::Origin::Synthesized,
                _ => slide_sheet::Origin::Embedded,
            };
            let xml = self
                .chart_xml(part)
                .ok_or_else(|| JsError::new(&format!("no chart part {part}")))?;
            let book = slide_sheet::ChartBook::reopen(&bytes, &xml, origin)
                .map_err(|e| JsError::new(&e))?;
            self.charts.books.insert(part.to_string(), book);
        }
        self.grid(part)
    }

    fn chart_xml(&self, part: &str) -> Option<Vec<u8>> {
        // The chart part as the deck has it, which every book keeps.
        self.charts
            .books
            .get(part)
            .map(|b| b.original_xml().to_vec())
    }

    fn book(&mut self, part: &str) -> Result<&mut slide_sheet::ChartBook, JsError> {
        self.charts
            .books
            .get_mut(part)
            .ok_or_else(|| JsError::new(&format!("chart {part} is not live")))
    }

    /// The chart's workbook and the cells its series read (JSON
    /// `{ sheets: GridSheet[], origin }`). The cells are edited in
    /// paged.sheet's grid through the workbook door (extensions ADR 1102);
    /// `open` takes the edited bytes back.
    pub fn grid(&mut self, part: &str) -> Result<String, JsError> {
        let book = self.book(part)?;
        let v = serde_json::json!({ "sheets": book.grid(), "origin": book.origin() });
        Ok(v.to_string())
    }

    /// The chart's workbook as an `.xlsx`.
    pub fn workbook(&mut self, part: &str) -> Result<Vec<u8>, JsError> {
        self.book(part)?.save_xlsx().map_err(|e| JsError::new(&e))
    }

    /// The chart frame `shapeId` of `slidePart` redrawn from its workbook,
    /// in the box `x, y, w, h` (pt, page space), as a page-item snippet
    /// for the engine's `pasteElements`.
    #[allow(clippy::too_many_arguments)] // a flat wasm signature
    pub fn snippet(
        &self,
        part: &str,
        slide_part: &str,
        shape_id: u32,
        x: f64,
        y: f64,
        w: f64,
        h: f64,
    ) -> Result<String, JsError> {
        live_snippet(
            &self.deck,
            &self.charts,
            part,
            slide_part,
            shape_id,
            (x, y, w, h),
        )
        .map_err(|e| JsError::new(&e))
    }
}

/// [`LiveCharts::snippet`] without the wasm types.
pub fn live_snippet(
    deck: &pptx_core::Presentation,
    charts: &slide_sheet::DeckCharts,
    part: &str,
    slide_part: &str,
    shape_id: u32,
    frame: (f64, f64, f64, f64),
) -> Result<String, String> {
    let mut deck = deck.clone();
    if let (Some(book), Some(chart)) = (charts.books.get(part), deck.charts.get_mut(part)) {
        book.apply(chart);
    }
    let si = deck
        .slides
        .iter()
        .position(|s| s.part == slide_part)
        .ok_or_else(|| format!("no slide {slide_part}"))?;
    // The frame where the document has it now.
    const EMU: f64 = 12700.0;
    let found = deck.slides[si].shapes.iter_mut().find_map(|s| match s {
        pptx_core::Shape::Frame(f) if f.nv.id == shape_id => Some(f),
        _ => None,
    });
    let f = found.ok_or_else(|| format!("no chart frame {shape_id} on {slide_part}"))?;
    if let Some(x) = f.xfrm.as_mut() {
        x.off = (
            (frame.0 * EMU).round() as i64,
            (frame.1 * EMU).round() as i64,
        );
        x.ext = (
            (frame.2 * EMU).round() as i64,
            (frame.3 * EMU).round() as i64,
        );
    }
    let resolved = slide_resolve::resolve_with(&deck, &|p, w, h| charts.draw(p, w, h));
    let slide = resolved
        .slides
        .iter()
        .position(|s| s.part == slide_part)
        .ok_or_else(|| format!("{slide_part} did not resolve"))?;
    let item = resolved.slides[slide]
        .items
        .iter()
        .find(|i| i.meta.shape_id == shape_id && i.meta.chart.as_deref() == Some(part))
        .ok_or_else(|| format!("chart frame {shape_id} did not resolve"))?;
    slide_native::snippet(&resolved, slide, item)
}
/// The deck's outline (slide ADR 720) from the document's `.paged`
/// serialization: the titles and body paragraphs of `pages` (a JSON array
/// of page ids, in order) as `rtf` or `txt` (UTF-8) bytes.
#[wasm_bindgen(js_name = exportOutline)]
pub fn export_outline(document: &[u8], pages: &str, format: &str) -> Result<Vec<u8>, JsError> {
    outline_bytes(document, pages, format).map_err(|e| JsError::new(&e))
}

/// [`export_outline`] without the wasm boundary.
pub fn outline_bytes(document: &[u8], pages: &str, format: &str) -> Result<Vec<u8>, String> {
    let pages: Vec<String> = serde_json::from_str(pages).map_err(|e| format!("pages: {e}"))?;
    let o = pptx_export::outline::outline(document, &pages)?;
    match format {
        "rtf" => Ok(slide_output::outline_rtf(&o).into_bytes()),
        "txt" => Ok(slide_output::outline_txt(&o).into_bytes()),
        other => Err(format!("unknown outline format {other:?}")),
    }
}

/// A PDF of the deck's slides, handouts or notes pages (slide ADR 720),
/// built one slide at a time so a long deck never holds every image
/// uncompressed: each slide's pixels are deflated as they arrive.
#[wasm_bindgen]
pub struct PdfWriter {
    options: slide_output::pdf::Options,
    slides: Vec<slide_output::pdf::Slide>,
}

#[wasm_bindgen]
impl PdfWriter {
    /// `options`: `slide_output::pdf::Options` as JSON.
    #[wasm_bindgen(constructor)]
    pub fn new(options: &str) -> Result<PdfWriter, JsError> {
        let options =
            serde_json::from_str(options).map_err(|e| JsError::new(&format!("options: {e}")))?;
        Ok(PdfWriter {
            options,
            slides: Vec::new(),
        })
    }

    /// Add the next slide: its straight-alpha RGBA pixels, its number in
    /// the deck and its speaker notes.
    #[wasm_bindgen(js_name = addSlide)]
    pub fn add_slide(
        &mut self,
        rgba: &[u8],
        width: u32,
        height: u32,
        number: u32,
        notes: &str,
    ) -> Result<(), JsError> {
        let image = slide_output::pdf::image_from_rgba(rgba, width, height)
            .map_err(|e| JsError::new(&e))?;
        self.slides.push(slide_output::pdf::Slide {
            image,
            number,
            notes: notes.to_string(),
        });
        Ok(())
    }

    /// Lay the slides out and write the file.
    pub fn finish(&self) -> Result<PdfOut, JsError> {
        let w =
            slide_output::pdf::write(&self.slides, &self.options).map_err(|e| JsError::new(&e))?;
        Ok(PdfOut {
            bytes: w.bytes,
            pages: w.pages as u32,
            replaced: w.replaced as u32,
        })
    }
}

/// A written PDF: its bytes, its page count and how many characters of
/// text the PDF's standard font could not draw.
#[wasm_bindgen]
pub struct PdfOut {
    bytes: Vec<u8>,
    pages: u32,
    replaced: u32,
}

#[wasm_bindgen]
impl PdfOut {
    #[wasm_bindgen(getter)]
    pub fn bytes(&self) -> Vec<u8> {
        self.bytes.clone()
    }
    #[wasm_bindgen(getter)]
    pub fn pages(&self) -> u32 {
        self.pages
    }
    #[wasm_bindgen(getter)]
    pub fn replaced(&self) -> u32 {
        self.replaced
    }
}

/// Presets and pictures (slide ADR 717): one JSON request, one JSON
/// answer. A preset on the document is the engine's live shape (engine ADR
/// 1096), which refits, routes and serves the adjust handles itself. `op` is
/// - `migrate` (`paged`, base64): what a document saved with the earlier
///   live-preset labels lifts onto the engine's fields
///   (`slide_native::migrate`),
/// - `newShape` (`prst`, `w`, `h`, `key`): a preset drawn as new elements,
/// - `gallery`: every preset by Insert ▸ Shapes category with a thumbnail,
/// - `picture` (`head`, base64): a picture's format and pixel size,
/// - `pictureFormats`: every picture format the engine reads.
#[wasm_bindgen(js_name = live)]
pub fn live(request: &str) -> Result<String, JsError> {
    live_json(request).map_err(|e| JsError::new(&e))
}

/// [`live`] without the wasm boundary.
pub fn live_json(request: &str) -> Result<String, String> {
    use slide_native::live as l;
    let v: serde_json::Value = serde_json::from_str(request).map_err(|e| e.to_string())?;
    let op = v.get("op").and_then(|o| o.as_str()).unwrap_or("");
    let out = match op {
        "migrate" => {
            use base64::Engine;
            let paged = v.get("paged").and_then(|h| h.as_str()).unwrap_or("");
            let b = base64::engine::general_purpose::STANDARD
                .decode(paged)
                .map_err(|e| format!("paged: {e}"))?;
            serde_json::to_value(slide_native::migrate::plan_paged(&b)?)
        }
        "newShape" => {
            let prst = v.get("prst").and_then(|p| p.as_str()).unwrap_or("");
            let num = |k: &str| v.get(k).and_then(|x| x.as_f64()).unwrap_or(0.0);
            let key = v.get("key").and_then(|k| k.as_str()).unwrap_or("new:1");
            serde_json::to_value(l::new_shape(prst, num("w"), num("h"), key))
        }
        "gallery" => serde_json::to_value(l::gallery()),
        "picture" => {
            // A picture's format and pixel size from its first bytes
            // (base64; the header is enough, an SVG's root tag included).
            use base64::Engine;
            let head = v.get("head").and_then(|h| h.as_str()).unwrap_or("");
            let b = base64::engine::general_purpose::STANDARD
                .decode(head)
                .map_err(|e| format!("head: {e}"))?;
            Ok(match pptx_core::media::sniff(&b) {
                Some(f) => {
                    let size = pptx_core::media::pixel_size(&b);
                    serde_json::json!({
                        "format": f.extension(),
                        "mime": f.mime(),
                        "inDeck": f.in_deck(),
                        "width": size.map(|s| s.0),
                        "height": size.map(|s| s.1),
                    })
                }
                None => serde_json::Value::Null,
            })
        }
        "pictureFormats" => Ok(serde_json::json!(pptx_core::media::PicFormat::ALL
            .iter()
            .map(|f| serde_json::json!({ "format": f.extension(), "mime": f.mime() }))
            .collect::<Vec<_>>())),
        other => return Err(format!("unknown live op {other:?}")),
    }
    .map_err(|e| e.to_string())?;
    Ok(out.to_string())
}

/// The live theme (slide ADR 713): one JSON request, one JSON answer.
/// `op` is
/// - `gallery`: the Design gallery's themes, each with its four variants,
/// - `variants` (`theme`): a theme's variants,
/// - `swatches` (`theme`, `ids`): the colour each theme swatch among `ids`
///   takes under `theme`, with its name (`[{id, name, rgb}]`),
/// - `read` (`data`, base64): the themes of a `.thmx`, `.potx` or `.pptx`,
///   as gallery themes (a `.thmx`'s own variants as its variants).
#[wasm_bindgen(js_name = theme)]
pub fn theme(request: &str) -> Result<String, JsError> {
    theme_json(request).map_err(|e| JsError::new(&e))
}

/// [`theme`] without the wasm boundary.
pub fn theme_json(request: &str) -> Result<String, String> {
    use slide_resolve::theme as th;
    let v: serde_json::Value = serde_json::from_str(request).map_err(|e| e.to_string())?;
    let op = v.get("op").and_then(|o| o.as_str()).unwrap_or("");
    let theme_arg = || -> Result<th::ThemeIr, String> {
        serde_json::from_value(v.get("theme").cloned().unwrap_or_default())
            .map_err(|e| format!("theme: {e}"))
    };
    let out = match op {
        "gallery" => serde_json::to_value(th::gallery()),
        "variants" => serde_json::to_value(th::variants(&theme_arg()?)),
        "swatches" => {
            let ids: Vec<String> =
                serde_json::from_value(v.get("ids").cloned().unwrap_or_default())
                    .map_err(|e| format!("ids: {e}"))?;
            Ok(serde_json::Value::Array(
                th::swatch_values(&theme_arg()?, &ids)
                    .into_iter()
                    .map(|(id, rgb)| {
                        let name = th::Key::of_swatch(&id).map(|k| k.name());
                        serde_json::json!({ "id": id, "name": name, "rgb": rgb })
                    })
                    .collect(),
            ))
        }
        "read" => {
            use base64::Engine;
            let data = v.get("data").and_then(|d| d.as_str()).unwrap_or("");
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(data)
                .map_err(|e| format!("data: {e}"))?;
            let themes = pptx_import::themes_in(&bytes).map_err(|e| e.to_string())?;
            serde_json::to_value(read_gallery(&themes))
        }
        other => return Err(format!("unknown theme op {other:?}")),
    }
    .map_err(|e| e.to_string())?;
    Ok(out.to_string())
}

/// A package's themes as gallery themes: a theme under `themeVariants/` is
/// a variant of the main theme before it (a `.thmx`); every other theme is
/// a gallery theme of its own with the derived variants.
fn read_gallery(themes: &[pptx_core::Theme]) -> Vec<slide_resolve::theme::GalleryTheme> {
    use slide_resolve::theme as th;
    let mut out: Vec<th::GalleryTheme> = Vec::new();
    let mut own_variants: Vec<Vec<th::ThemeIr>> = Vec::new();
    for t in themes {
        let ir = th::ThemeIr::of(t);
        if t.part.contains("themeVariants/") {
            if let Some(v) = own_variants.last_mut() {
                let name = format!("Variant {}", v.len() + 1);
                v.push(th::ThemeIr {
                    variant: Some(name),
                    ..ir
                });
                continue;
            }
        }
        if out.iter().any(|g| g.theme == ir) {
            continue;
        }
        out.push(th::GalleryTheme {
            id: format!("file:{}", out.len() + 1),
            name: ir.name.clone(),
            variants: th::variants(&ir),
            theme: ir.clone(),
        });
        own_variants.push(vec![th::ThemeIr {
            variant: Some("Original".into()),
            ..ir
        }]);
    }
    for (g, own) in out.iter_mut().zip(own_variants) {
        if own.len() > 1 {
            g.variants = own;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::live_json;

    #[test]
    fn the_theme_door_lists_the_gallery_recolours_and_reads_a_decks_themes() {
        use super::theme_json;
        let g: serde_json::Value =
            serde_json::from_str(&theme_json(r#"{"op":"gallery"}"#).unwrap()).unwrap();
        assert!(g.as_array().unwrap().len() >= 6);
        let dark = g[2]["variants"][1].clone();
        let req = serde_json::json!({
            "op": "swatches",
            "theme": dark,
            "ids": ["Color/lt1", "Color/accent1 lumMod75000", "Color/R000000"],
        });
        let s: serde_json::Value =
            serde_json::from_str(&theme_json(&req.to_string()).unwrap()).unwrap();
        assert_eq!(s.as_array().unwrap().len(), 2);
        assert_eq!(s[1]["name"], "Accent 1, Darker 25%");
        let deck = std::fs::read(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../slide-conformance/fixtures/text.pptx"),
        )
        .unwrap();
        use base64::Engine;
        let req = serde_json::json!({
            "op": "read",
            "data": base64::engine::general_purpose::STANDARD.encode(deck),
        });
        let r: serde_json::Value =
            serde_json::from_str(&theme_json(&req.to_string()).unwrap()).unwrap();
        // The deck's two masters share one theme.
        assert_eq!(r.as_array().unwrap().len(), 1);
        assert_eq!(r[0]["theme"]["major"], "Aptos Display");
        assert_eq!(r[0]["variants"].as_array().unwrap().len(), 4);
        assert!(theme_json(r#"{"op":"nope"}"#).unwrap_err().contains("nope"));
    }

    #[test]
    fn the_live_door_answers_json_and_names_an_unknown_op() {
        let g: serde_json::Value =
            serde_json::from_str(&live_json(r#"{"op":"gallery"}"#).unwrap()).unwrap();
        assert_eq!(g.as_array().unwrap().len(), 187);
        let s: serde_json::Value = serde_json::from_str(
            &live_json(r#"{"op":"newShape","prst":"roundRect","w":100,"h":50,"key":"new:1"}"#)
                .unwrap(),
        )
        .unwrap();
        assert_eq!(s["elements"], 1);
        // A document with nothing to lift answers no writes.
        let bytes = std::fs::read(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../slide-conformance/fixtures/connectors.pptx"),
        )
        .unwrap();
        let deck = slide_resolve::resolve(&pptx_import::import_pptx(&bytes).unwrap());
        let paged = slide_native::write(&deck, &|_| None, "deck").unwrap().paged;
        use base64::Engine;
        let req = serde_json::json!({
            "op": "migrate",
            "paged": base64::engine::general_purpose::STANDARD.encode(paged),
        });
        assert_eq!(live_json(&req.to_string()).unwrap(), "[]");
        assert!(live_json(r#"{"op":"nope"}"#).unwrap_err().contains("nope"));
    }
}
