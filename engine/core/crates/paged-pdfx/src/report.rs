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

//! What a PDF holds, read off its objects.

use std::collections::{BTreeMap, BTreeSet};

use lopdf::content::Content;
use lopdf::{Dictionary, Document, Object, ObjectId};
use serde::Serialize;

use crate::check::{
    check_document, deref, info_dict, metadata, name_of, page_box, page_resources, pdfx_intents,
    text, xmp_value, Level,
};

/// How deep forms may stand inside each other before the walk stops.
const MAX_FORM_DEPTH: usize = 16;

/// A finished PDF.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfReport {
    /// The header's version, `1.6`.
    pub version: String,
    /// The PDF/X version the file declares, `PDF/X-4`.
    pub standard: Option<String>,
    pub output_intent: Option<OutputIntent>,
    pub pages: Vec<PageReport>,
    pub fonts: Vec<FontUse>,
    /// Where the file breaks the level it declares; empty for a file that
    /// declares none.
    pub violations: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputIntent {
    pub identifier: Option<String>,
    pub condition: Option<String>,
    pub registry: Option<String>,
    /// Whether the profile itself is in the file.
    pub profile_embedded: bool,
}

/// One page. Boxes are `[left, bottom, right, top]` in points.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageReport {
    pub media_box: [f32; 4],
    pub trim_box: Option<[f32; 4]>,
    pub bleed_box: Option<[f32; 4]>,
    /// The bleed past the trim, `[top, right, bottom, left]` in points.
    pub bleed: Option<[f32; 4]>,
    pub pictures: Vec<Picture>,
}

/// A picture as a page shows it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Picture {
    pub width: u32,
    pub height: u32,
    pub bits: u32,
    /// The pixels per inch it is printed at, the lower of the two axes.
    pub ppi: f32,
    /// A stencil or another 1-bit picture.
    pub line_art: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub struct FontUse {
    pub name: String,
    pub kind: String,
    pub embedded: bool,
    pub subset: bool,
}

/// Read `bytes`. `Err` says why the file cannot be read.
pub fn read(bytes: &[u8]) -> Result<PdfReport, String> {
    let doc = Document::load_mem(bytes).map_err(|e| format!("the PDF does not read: {e}"))?;
    let standard = declared_standard(&doc);
    let level = match standard.as_deref() {
        Some("PDF/X-4" | "PDF/X-4p") => Some(Level::X4),
        Some(s) if s.starts_with("PDF/X-1") => Some(Level::X1a2001),
        Some(s) if s.starts_with("PDF/X-3") => Some(Level::X3_2002),
        _ => None,
    };
    let pages = doc
        .get_pages()
        .values()
        .filter_map(|id| page_report(&doc, *id))
        .collect();
    Ok(PdfReport {
        version: doc.version.clone(),
        output_intent: pdfx_intents(&doc).first().map(|oi| OutputIntent {
            identifier: text(oi, b"OutputConditionIdentifier"),
            condition: text(oi, b"OutputCondition"),
            registry: text(oi, b"RegistryName"),
            profile_embedded: oi
                .get(b"DestOutputProfile")
                .is_ok_and(|p| deref(&doc, p).as_stream().is_ok()),
        }),
        pages,
        fonts: fonts(&doc),
        violations: level.map_or_else(Vec::new, |level| check_document(&doc, bytes, level)),
        standard,
    })
}

fn declared_standard(doc: &Document) -> Option<String> {
    metadata(doc)
        .and_then(|xmp| xmp_value(&xmp, "pdfxid:GTS_PDFXVersion"))
        .or_else(|| text(info_dict(doc)?, b"GTS_PDFXVersion"))
}

fn page_report(doc: &Document, id: ObjectId) -> Option<PageReport> {
    let page = doc.get_dictionary(id).ok()?;
    let media_box = page_box(doc, page, b"MediaBox")?;
    let trim_box = page_box(doc, page, b"TrimBox").or_else(|| page_box(doc, page, b"ArtBox"));
    let bleed_box = page_box(doc, page, b"BleedBox");
    let unit = page
        .get(b"UserUnit")
        .and_then(Object::as_float)
        .unwrap_or(1.0);
    let bleed = trim_box.zip(bleed_box).map(|(t, b)| {
        [b[3] - t[3], b[2] - t[2], t[1] - b[1], t[0] - b[0]].map(|v| (v * unit).max(0.0))
    });
    let mut pictures = Vec::new();
    let content = doc.get_page_content(id);
    let ctm = [unit, 0.0, 0.0, unit, 0.0, 0.0];
    walk(
        doc,
        &content,
        page_resources(doc, page),
        ctm,
        0,
        &mut pictures,
    );
    Some(PageReport {
        media_box,
        trim_box,
        bleed_box,
        bleed,
        pictures,
    })
}

type Matrix = [f32; 6];

/// `a` applied before `b`.
fn concat(a: Matrix, b: Matrix) -> Matrix {
    [
        a[0] * b[0] + a[1] * b[2],
        a[0] * b[1] + a[1] * b[3],
        a[2] * b[0] + a[3] * b[2],
        a[2] * b[1] + a[3] * b[3],
        a[4] * b[0] + a[5] * b[2] + b[4],
        a[4] * b[1] + a[5] * b[3] + b[5],
    ]
}

fn matrix(operands: &[Object]) -> Option<Matrix> {
    let v: Vec<f32> = operands.iter().filter_map(|o| o.as_float().ok()).collect();
    v.try_into().ok()
}

/// Follow a content stream's transforms down to every picture it paints.
fn walk(
    doc: &Document,
    content: &[u8],
    resources: Option<&Dictionary>,
    start: Matrix,
    depth: usize,
    out: &mut Vec<Picture>,
) {
    let Ok(content) = Content::decode(content) else {
        return;
    };
    let xobjects = resources
        .and_then(|r| r.get(b"XObject").ok())
        .and_then(|x| deref(doc, x).as_dict().ok());
    let mut ctm = start;
    let mut saved = Vec::new();
    for op in &content.operations {
        match op.operator.as_str() {
            "q" => saved.push(ctm),
            "Q" => ctm = saved.pop().unwrap_or(start),
            "cm" => {
                if let Some(m) = matrix(&op.operands) {
                    ctm = concat(m, ctm);
                }
            }
            "Do" => {
                let stream = op
                    .operands
                    .first()
                    .and_then(name_of)
                    .and_then(|name| xobjects?.get(name).ok())
                    .and_then(|o| deref(doc, o).as_stream().ok());
                let Some(stream) = stream else { continue };
                match stream.dict.get(b"Subtype").ok().and_then(name_of) {
                    Some(b"Image") => out.extend(picture(&stream.dict, ctm)),
                    Some(b"Form") if depth < MAX_FORM_DEPTH => {
                        let own = stream
                            .dict
                            .get(b"Matrix")
                            .ok()
                            .and_then(|m| matrix(deref(doc, m).as_array().ok()?));
                        let inner = own.map_or(ctm, |m| concat(m, ctm));
                        let bytes = stream
                            .decompressed_content()
                            .unwrap_or_else(|_| stream.content.clone());
                        let res = stream
                            .dict
                            .get(b"Resources")
                            .ok()
                            .and_then(|r| deref(doc, r).as_dict().ok())
                            .or(resources);
                        walk(doc, &bytes, res, inner, depth + 1, out);
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }
}

/// The picture `dict` painted on the unit square under `ctm`.
fn picture(dict: &Dictionary, ctm: Matrix) -> Option<Picture> {
    let number = |key: &[u8]| dict.get(key).and_then(Object::as_i64).ok();
    let width = u32::try_from(number(b"Width")?).ok()?;
    let height = u32::try_from(number(b"Height")?).ok()?;
    let stencil = matches!(dict.get(b"ImageMask"), Ok(Object::Boolean(true)));
    let bits = if stencil {
        1
    } else {
        u32::try_from(number(b"BitsPerComponent").unwrap_or(8)).ok()?
    };
    let inches = |x: f32, y: f32| x.hypot(y) / 72.0;
    let (w, h) = (inches(ctm[0], ctm[1]), inches(ctm[2], ctm[3]));
    if w <= 0.0 || h <= 0.0 {
        return None;
    }
    Some(Picture {
        width,
        height,
        bits,
        ppi: (width as f32 / w).min(height as f32 / h),
        line_art: bits == 1,
    })
}

/// Every font dictionary of the file, once per name and kind.
fn fonts(doc: &Document) -> Vec<FontUse> {
    let mut found: BTreeMap<(String, String), FontUse> = BTreeMap::new();
    let descendants: BTreeSet<ObjectId> = doc
        .objects
        .values()
        .filter_map(|o| o.as_dict().ok()?.get(b"DescendantFonts").ok())
        .filter_map(|d| deref(doc, d).as_array().ok())
        .flatten()
        .filter_map(|o| o.as_reference().ok())
        .collect();
    for (id, object) in &doc.objects {
        let Ok(font) = object.as_dict() else { continue };
        if font.get(b"Type").ok().and_then(name_of) != Some(b"Font") || descendants.contains(id) {
            continue;
        }
        let named = |key: &[u8]| {
            let name = font.get(key).ok().and_then(name_of)?;
            Some(String::from_utf8_lossy(name).into_owned())
        };
        let kind = named(b"Subtype").unwrap_or_default();
        let base = named(b"BaseFont").unwrap_or_else(|| "(unnamed)".into());
        let holder = font
            .get(b"DescendantFonts")
            .ok()
            .and_then(|d| deref(doc, d).as_array().ok()?.first())
            .and_then(|d| deref(doc, d).as_dict().ok())
            .unwrap_or(font);
        let descriptor = holder
            .get(b"FontDescriptor")
            .ok()
            .and_then(|d| deref(doc, d).as_dict().ok());
        // A Type 3 font is its glyphs: it cannot be missing.
        let embedded = kind == "Type3"
            || descriptor.is_some_and(|d| {
                [b"FontFile".as_slice(), b"FontFile2", b"FontFile3"]
                    .iter()
                    .any(|k| d.get(k).is_ok())
            });
        let tagged = base
            .split_once('+')
            .filter(|(tag, _)| tag.len() == 6 && tag.bytes().all(|b| b.is_ascii_uppercase()));
        let name = tagged.map_or(base.as_str(), |(_, n)| n).to_string();
        let entry = found
            .entry((name.clone(), kind.clone()))
            .or_insert(FontUse {
                name,
                kind,
                embedded: true,
                subset: false,
            });
        // One use without its font program is one the printer cannot set.
        entry.embedded &= embedded;
        entry.subset |= tagged.is_some();
    }
    found.into_values().collect()
}
