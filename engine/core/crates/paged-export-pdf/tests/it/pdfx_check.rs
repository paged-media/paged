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

//! Engine ADR 1335 — a structural checker of PDF/X-1a:2001 and
//! PDF/X-3:2002 files, read back with lopdf: every requirement the
//! exporter claims to meet, asserted on the written objects. It cites the
//! clauses' subjects (ISO 15930-1 and -3), not their text.
//!
//! [`check`] returns every violation it finds, so a failing test names
//! them all at once.

use std::collections::BTreeSet;

use lopdf::{Dictionary, Document, Object};

/// The two PDF/X levels the checker knows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    X1a2001,
    X3_2002,
}

impl Level {
    fn version(self) -> &'static str {
        match self {
            Level::X1a2001 => "PDF/X-1:2001",
            Level::X3_2002 => "PDF/X-3:2002",
        }
    }
}

/// Every violation of `level` in `bytes`.
pub fn check(bytes: &[u8], level: Level) -> Vec<String> {
    let mut v = Vec::new();
    // The header: PDF 1.3.
    if !bytes.starts_with(b"%PDF-1.3") {
        v.push(format!(
            "the header is {:?}, not %PDF-1.3",
            String::from_utf8_lossy(&bytes[..8.min(bytes.len())])
        ));
    }
    let doc = match Document::load_mem(bytes) {
        Ok(doc) => doc,
        Err(e) => {
            v.push(format!("lopdf cannot read the file: {e}"));
            return v;
        }
    };
    // No encryption; a file identifier.
    if doc.trailer.get(b"Encrypt").is_ok() {
        v.push("the file is encrypted".into());
    }
    match doc.trailer.get(b"ID").and_then(Object::as_array) {
        Ok(id) if id.len() == 2 => {}
        _ => v.push("the trailer has no /ID of two strings".into()),
    }
    check_info(&doc, level, &mut v);
    check_catalog(&doc, &mut v);
    check_pages(&doc, level, &mut v);
    check_objects(&doc, level, &mut v);
    v
}

fn name_of(o: &Object) -> Option<&[u8]> {
    o.as_name().ok()
}

fn deref<'a>(doc: &'a Document, o: &'a Object) -> &'a Object {
    doc.dereference(o).map(|(_, o)| o).unwrap_or(o)
}

fn text(dict: &Dictionary, key: &[u8]) -> Option<String> {
    let bytes = dict.get(key).ok()?.as_str().ok()?;
    Some(match bytes.strip_prefix(&[0xFE, 0xFF]) {
        Some(utf16) => String::from_utf16_lossy(
            &utf16
                .as_chunks::<2>()
                .0
                .iter()
                .map(|b| u16::from_be_bytes(*b))
                .collect::<Vec<_>>(),
        ),
        None => String::from_utf8_lossy(bytes).into_owned(),
    })
}

/// The Info dictionary: the version keys, a title, both dates, Trapped
/// True or False.
fn check_info(doc: &Document, level: Level, v: &mut Vec<String>) {
    let Some(info) = doc
        .trailer
        .get(b"Info")
        .ok()
        .map(|o| deref(doc, o))
        .and_then(|o| o.as_dict().ok())
    else {
        v.push("no Info dictionary".into());
        return;
    };
    if text(info, b"GTS_PDFXVersion").as_deref() != Some(level.version()) {
        v.push(format!(
            "Info /GTS_PDFXVersion is {:?}, not {:?}",
            text(info, b"GTS_PDFXVersion"),
            level.version()
        ));
    }
    if level == Level::X1a2001
        && text(info, b"GTS_PDFXConformance").as_deref() != Some("PDF/X-1a:2001")
    {
        v.push("Info /GTS_PDFXConformance is not PDF/X-1a:2001".into());
    }
    if text(info, b"Title").is_none_or(|t| t.is_empty()) {
        v.push("Info has no /Title".into());
    }
    for key in [b"CreationDate".as_slice(), b"ModDate"] {
        if text(info, key).is_none_or(|d| !d.starts_with("D:")) {
            v.push(format!(
                "Info has no /{} date",
                String::from_utf8_lossy(key)
            ));
        }
    }
    match info.get(b"Trapped").ok().and_then(name_of) {
        Some(b"True" | b"False") => {}
        other => v.push(format!(
            "Info /Trapped is {:?}, not True or False",
            other.map(String::from_utf8_lossy)
        )),
    }
}

/// The catalog: one GTS_PDFX output intent with its profile and
/// identifier; no actions, no JavaScript, nothing newer than PDF 1.3's
/// print features.
fn check_catalog(doc: &Document, v: &mut Vec<String>) {
    let Ok(catalog) = doc.catalog() else {
        v.push("no catalog".into());
        return;
    };
    let intents = catalog
        .get(b"OutputIntents")
        .ok()
        .map(|o| deref(doc, o))
        .and_then(|o| o.as_array().ok());
    let gts: Vec<&Dictionary> = intents
        .into_iter()
        .flatten()
        .filter_map(|o| deref(doc, o).as_dict().ok())
        .filter(|d| d.get(b"S").ok().and_then(name_of) == Some(b"GTS_PDFX"))
        .collect();
    match gts.as_slice() {
        [oi] => {
            if text(oi, b"OutputConditionIdentifier").is_none() {
                v.push("the output intent has no /OutputConditionIdentifier".into());
            }
            if text(oi, b"Info").is_none() {
                v.push("the output intent has no /Info".into());
            }
            match oi
                .get(b"DestOutputProfile")
                .ok()
                .map(|o| deref(doc, o))
                .and_then(|o| o.as_stream().ok())
            {
                Some(profile) => {
                    if profile.dict.get(b"N").and_then(Object::as_i64).is_err() {
                        v.push("the output profile has no /N".into());
                    }
                }
                None => v.push("the output intent embeds no /DestOutputProfile".into()),
            }
        }
        [] => v.push("no GTS_PDFX output intent".into()),
        _ => v.push("more than one GTS_PDFX output intent".into()),
    }
    for key in [
        b"OpenAction".as_slice(),
        b"AA",
        b"AcroForm",
        b"OCProperties",
        b"StructTreeRoot",
        b"MarkInfo",
    ] {
        if catalog.get(key).is_ok() {
            v.push(format!("the catalog has /{}", String::from_utf8_lossy(key)));
        }
    }
    if let Ok(names) = catalog.get(b"Names") {
        if let Ok(names) = deref(doc, names).as_dict() {
            if names.get(b"JavaScript").is_ok() {
                v.push("the catalog names JavaScript".into());
            }
        }
    }
}

fn rect(o: &Object) -> Option<[f32; 4]> {
    let a = o.as_array().ok()?;
    let f = |i: usize| a.get(i).and_then(|o| o.as_float().ok());
    Some([f(0)?, f(1)?, f(2)?, f(3)?])
}

fn inside(inner: [f32; 4], outer: [f32; 4]) -> bool {
    const EPS: f32 = 1e-3;
    inner[0] >= outer[0] - EPS
        && inner[1] >= outer[1] - EPS
        && inner[2] <= outer[2] + EPS
        && inner[3] <= outer[3] + EPS
}

/// Every page: a TrimBox inside its BleedBox inside its MediaBox; no
/// annotation but printer's marks; no transparency group; no UserUnit;
/// content that names only allowed colour.
fn check_pages(doc: &Document, level: Level, v: &mut Vec<String>) {
    let pages = doc.get_pages();
    if pages.is_empty() {
        v.push("no pages".into());
    }
    for (number, id) in pages {
        let Ok(page) = doc.get_dictionary(id) else {
            continue;
        };
        let media = page.get(b"MediaBox").ok().and_then(rect);
        let trim = page.get(b"TrimBox").ok().and_then(rect);
        let bleed = page.get(b"BleedBox").ok().and_then(rect);
        match (media, trim, bleed) {
            (Some(m), Some(t), Some(b)) => {
                if !inside(t, b) || !inside(b, m) {
                    v.push(format!(
                        "page {number}: the boxes do not nest (trim {t:?}, bleed {b:?}, media {m:?})"
                    ));
                }
            }
            (_, None, _) => v.push(format!("page {number}: no /TrimBox")),
            _ => v.push(format!("page {number}: no /MediaBox or /BleedBox")),
        }
        if page.get(b"UserUnit").is_ok() {
            v.push(format!("page {number}: /UserUnit (PDF 1.6)"));
        }
        if page.get(b"Group").is_ok() {
            v.push(format!("page {number}: a page group"));
        }
        if let Ok(annots) = page.get(b"Annots") {
            for a in deref(doc, annots).as_array().into_iter().flatten() {
                let kind = deref(doc, a)
                    .as_dict()
                    .ok()
                    .and_then(|d| d.get(b"Subtype").ok())
                    .and_then(name_of)
                    .map(|n| String::from_utf8_lossy(n).into_owned());
                if !matches!(kind.as_deref(), Some("PrinterMark" | "TrapNet")) {
                    v.push(format!("page {number}: a {kind:?} annotation"));
                }
            }
        }
        // The page's content and every form it draws.
        let resources = page
            .get(b"Resources")
            .ok()
            .map(|o| deref(doc, o))
            .and_then(|o| o.as_dict().ok());
        let content = doc.get_page_content(id);
        check_content(
            doc,
            &content,
            resources,
            level,
            &format!("page {number}"),
            v,
        );
    }
}

/// The colour a content stream names: under X-1a no RGB operator and no
/// `cs` of a disallowed space; under X-3 an RGB operator only where
/// `/DefaultRGB` defines it.
fn check_content(
    doc: &Document,
    content: &[u8],
    resources: Option<&Dictionary>,
    level: Level,
    at: &str,
    v: &mut Vec<String>,
) {
    let Ok(ops) = lopdf::content::Content::decode(content) else {
        v.push(format!("{at}: the content stream does not parse"));
        return;
    };
    let spaces = resources
        .and_then(|r| r.get(b"ColorSpace").ok())
        .map(|o| deref(doc, o))
        .and_then(|o| o.as_dict().ok());
    let default_rgb = spaces.is_some_and(|s| s.get(b"DefaultRGB").is_ok());
    let mut seen: BTreeSet<String> = BTreeSet::new();
    for op in &ops.operations {
        match op.operator.as_str() {
            "rg" | "RG" => {
                if level == Level::X1a2001 {
                    seen.insert(format!("{at}: the RGB operator {}", op.operator));
                } else if !default_rgb {
                    seen.insert(format!("{at}: {} without /DefaultRGB", op.operator));
                }
            }
            "cs" | "CS" => {
                let Some(name) = op.operands.first().and_then(name_of) else {
                    continue;
                };
                let space = match name {
                    b"DeviceGray" | b"DeviceCMYK" | b"DeviceRGB" | b"Pattern" => {
                        Object::Name(name.to_vec())
                    }
                    _ => match spaces.and_then(|s| s.get(name).ok()) {
                        Some(o) => deref(doc, o).clone(),
                        None => {
                            seen.insert(format!(
                                "{at}: cs names {} which the resources lack",
                                String::from_utf8_lossy(name)
                            ));
                            continue;
                        }
                    },
                };
                if let Err(e) = colour_space(doc, &space, level, default_rgb) {
                    seen.insert(format!("{at}: {e}"));
                }
            }
            _ => {}
        }
    }
    v.extend(seen);
}

/// Whether a colour space is allowed by `level`.
fn colour_space(
    doc: &Document,
    cs: &Object,
    level: Level,
    default_rgb: bool,
) -> Result<(), String> {
    let x1a = level == Level::X1a2001;
    match deref(doc, cs) {
        Object::Name(n) => match n.as_slice() {
            b"DeviceCMYK" | b"DeviceGray" | b"Pattern" => Ok(()),
            b"DeviceRGB" if x1a => Err("DeviceRGB".into()),
            b"DeviceRGB" if !default_rgb => Err("DeviceRGB without /DefaultRGB".into()),
            b"DeviceRGB" => Ok(()),
            other => Err(format!(
                "the colour space {}",
                String::from_utf8_lossy(other)
            )),
        },
        Object::Array(a) => {
            let family = a.first().and_then(name_of).unwrap_or(b"?");
            match family {
                b"ICCBased" | b"CalRGB" | b"CalGray" | b"Lab" if x1a => Err(format!(
                    "the colour space {}",
                    String::from_utf8_lossy(family)
                )),
                b"ICCBased" | b"CalRGB" | b"CalGray" | b"Lab" => Ok(()),
                b"Separation" | b"DeviceN" => {
                    let alt = a.get(2).ok_or("a spot space with no alternate")?;
                    let alt = deref(doc, alt);
                    if x1a && !matches!(name_of(alt), Some(b"DeviceCMYK" | b"DeviceGray")) {
                        return Err("a spot colour whose alternate is not CMYK or grey".into());
                    }
                    colour_space(doc, alt, level, default_rgb)
                }
                b"Indexed" | b"Pattern" => match a.get(1) {
                    Some(base) => colour_space(doc, base, level, default_rgb),
                    None => Ok(()),
                },
                other => Err(format!(
                    "the colour space {}",
                    String::from_utf8_lossy(other)
                )),
            }
        }
        other => Err(format!("a colour space that is a {}", other.enum_variant())),
    }
}

/// Every object of the file: no transparency, no disallowed colour, every
/// font embedded, no JavaScript, forms' content checked like a page's.
fn check_objects(doc: &Document, level: Level, v: &mut Vec<String>) {
    let mut seen: BTreeSet<String> = BTreeSet::new();
    for (id, obj) in &doc.objects {
        let (dict, stream) = match obj {
            Object::Dictionary(d) => (d, None),
            Object::Stream(s) => (&s.dict, Some(s)),
            _ => continue,
        };
        let at = format!("object {} {}", id.0, id.1);
        let ty = dict.get(b"Type").ok().and_then(name_of);
        let subtype = dict.get(b"Subtype").ok().and_then(name_of);
        // Transparency.
        if let Ok(group) = dict.get(b"Group") {
            if deref(doc, group)
                .as_dict()
                .ok()
                .and_then(|g| g.get(b"S").ok())
                .and_then(name_of)
                == Some(b"Transparency")
            {
                seen.insert(format!("{at}: a transparency group"));
            }
        }
        if ty == Some(b"ExtGState") || dict.get(b"CA").is_ok() || dict.get(b"ca").is_ok() {
            if let Ok(sm) = dict.get(b"SMask") {
                if name_of(deref(doc, sm)) != Some(b"None") {
                    seen.insert(format!("{at}: an ExtGState with a soft mask"));
                }
            }
            for key in [b"CA".as_slice(), b"ca"] {
                if let Ok(a) = dict.get(key) {
                    if a.as_float().is_ok_and(|a| a < 1.0) {
                        seen.insert(format!(
                            "{at}: an ExtGState with /{} below 1",
                            String::from_utf8_lossy(key)
                        ));
                    }
                }
            }
            if let Ok(bm) = dict.get(b"BM") {
                if !matches!(name_of(bm), Some(b"Normal" | b"Compatible")) {
                    seen.insert(format!("{at}: an ExtGState with a blend mode"));
                }
            }
            for key in [b"TR".as_slice(), b"TR2"] {
                if let Ok(tr) = dict.get(key) {
                    if name_of(deref(doc, tr)) != Some(b"Default") {
                        seen.insert(format!("{at}: an ExtGState with a transfer function"));
                    }
                }
            }
        }
        // Images: no soft mask; allowed colour.
        if subtype == Some(b"Image") {
            if dict.get(b"SMask").is_ok() || dict.get(b"SMaskInData").is_ok() {
                seen.insert(format!("{at}: an image with a soft mask"));
            }
            if !dict
                .get(b"ImageMask")
                .and_then(Object::as_bool)
                .unwrap_or(false)
            {
                match dict.get(b"ColorSpace") {
                    Ok(cs) => {
                        if let Err(e) = colour_space(doc, cs, level, true) {
                            seen.insert(format!("{at}: an image in {e}"));
                        }
                    }
                    Err(_) => {
                        // A JPX image may carry its own space; paged
                        // writes none.
                        seen.insert(format!("{at}: an image with no colour space"));
                    }
                }
            }
        }
        // Shadings.
        if dict.get(b"ShadingType").is_ok() {
            if let Ok(cs) = dict.get(b"ColorSpace") {
                if let Err(e) = colour_space(doc, cs, level, true) {
                    seen.insert(format!("{at}: a shading in {e}"));
                }
            }
        }
        // Resource dictionaries' colour spaces.
        if let Ok(spaces) = dict.get(b"ColorSpace") {
            if let Ok(spaces) = deref(doc, spaces).as_dict() {
                if level == Level::X1a2001 && spaces.get(b"DefaultRGB").is_ok() {
                    seen.insert(format!("{at}: /DefaultRGB"));
                }
                for (name, space) in spaces.iter() {
                    if name.as_slice() == b"DefaultRGB" {
                        continue;
                    }
                    if let Err(e) = colour_space(doc, space, level, true) {
                        seen.insert(format!("{at}: {e}"));
                    }
                }
            }
        }
        // Fonts: embedded.
        if ty == Some(b"Font") {
            let embedded = |fd: &Object| {
                deref(doc, fd).as_dict().is_ok_and(|fd| {
                    fd.get(b"FontFile").is_ok()
                        || fd.get(b"FontFile2").is_ok()
                        || fd.get(b"FontFile3").is_ok()
                })
            };
            match subtype {
                Some(b"Type0") => {
                    let ok = dict
                        .get(b"DescendantFonts")
                        .ok()
                        .map(|d| deref(doc, d))
                        .and_then(|d| d.as_array().ok())
                        .and_then(|d| d.first())
                        .and_then(|cid| deref(doc, cid).as_dict().ok())
                        .and_then(|cid| cid.get(b"FontDescriptor").ok())
                        .is_some_and(embedded);
                    if !ok {
                        seen.insert(format!("{at}: a font that is not embedded"));
                    }
                }
                Some(b"Type3") => {}
                Some(b"CIDFontType0" | b"CIDFontType2") => {}
                _ => {
                    if !dict.get(b"FontDescriptor").is_ok_and(embedded) {
                        seen.insert(format!("{at}: a font that is not embedded"));
                    }
                }
            }
            if let Ok(file) = dict.get(b"FontFile3") {
                if deref(doc, file)
                    .as_stream()
                    .ok()
                    .and_then(|s| s.dict.get(b"Subtype").ok())
                    .and_then(name_of)
                    == Some(b"OpenType")
                {
                    seen.insert(format!("{at}: an OpenType font file (PDF 1.6)"));
                }
            }
        }
        if let Ok(file) = dict.get(b"FontFile3") {
            if deref(doc, file)
                .as_stream()
                .ok()
                .and_then(|s| s.dict.get(b"Subtype").ok())
                .and_then(name_of)
                == Some(b"OpenType")
            {
                seen.insert(format!("{at}: an OpenType font file (PDF 1.6)"));
            }
        }
        // Actions.
        if dict.get(b"JS").is_ok() || dict.get(b"S").ok().and_then(name_of) == Some(b"JavaScript") {
            seen.insert(format!("{at}: JavaScript"));
        }
        if ty == Some(b"Annot") && !matches!(subtype, Some(b"PrinterMark" | b"TrapNet")) {
            seen.insert(format!("{at}: an annotation"));
        }
        if ty == Some(b"ObjStm") || ty == Some(b"XRef") {
            seen.insert(format!("{at}: a PDF 1.5 object or cross-reference stream"));
        }
        // A form's or a tiling pattern's content, against its own
        // resources.
        let cell = subtype == Some(b"Form")
            || dict.get(b"PatternType").and_then(Object::as_i64).ok() == Some(1);
        if let (Some(stream), true) = (stream, cell) {
            let resources = dict
                .get(b"Resources")
                .ok()
                .map(|o| deref(doc, o))
                .and_then(|o| o.as_dict().ok());
            let content = stream.decompressed_content().unwrap_or_default();
            let mut found = Vec::new();
            check_content(doc, &content, resources, level, &at, &mut found);
            seen.extend(found);
        }
    }
    v.extend(seen);
}
