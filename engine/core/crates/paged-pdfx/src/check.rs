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

//! Where a file breaks the PDF/X level it claims: PDF/X-1a:2001,
//! PDF/X-3:2002 (engine ADR 1335) and PDF/X-4, read off the written objects.
//! It cites the clauses' subjects (ISO 15930-1, -3 and -7), not their text,
//! and is no certified validator: it finds what it looks for.
//!
//! [`check`] returns every violation it finds, so a failing test names
//! them all at once.

use std::collections::BTreeSet;

use lopdf::{Dictionary, Document, Object};

/// The PDF/X levels the checker knows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    X1a2001,
    X3_2002,
    X4,
}

impl Level {
    /// The level's `/GTS_PDFXVersion`.
    pub fn version(self) -> &'static str {
        match self {
            Level::X1a2001 => "PDF/X-1:2001",
            Level::X3_2002 => "PDF/X-3:2002",
            Level::X4 => "PDF/X-4",
        }
    }

    /// PDF/X-1a and X-3 are PDF 1.3: opaque, without annotations or
    /// structure.
    fn is_pdf13(self) -> bool {
        self != Level::X4
    }
}

/// Every violation of `level` in `bytes`.
pub fn check(bytes: &[u8], level: Level) -> Vec<String> {
    match Document::load_mem(bytes) {
        Ok(doc) => check_document(&doc, bytes, level),
        Err(e) => vec![format!("the file cannot be read: {e}")],
    }
}

/// [`check`] over a file already read.
pub(crate) fn check_document(doc: &Document, bytes: &[u8], level: Level) -> Vec<String> {
    let mut v = Vec::new();
    let header = String::from_utf8_lossy(&bytes[..8.min(bytes.len())]).into_owned();
    let allowed = if level.is_pdf13() {
        header == "%PDF-1.3"
    } else {
        // PDF 1.6 or lower; a catalog may raise what the header says.
        matches!(header.strip_prefix("%PDF-1."), Some("3" | "4" | "5" | "6"))
            && !matches!(
                doc.catalog()
                    .ok()
                    .and_then(|c| c.get(b"Version").ok())
                    .and_then(name_of),
                Some(b"1.7" | b"2.0")
            )
    };
    if !allowed {
        v.push(format!(
            "the PDF version ({header}) is not {}'s",
            level.version()
        ));
    }
    // No encryption; a file identifier.
    if doc.trailer.get(b"Encrypt").is_ok() {
        v.push("the file is encrypted".into());
    }
    match doc.trailer.get(b"ID").and_then(Object::as_array) {
        Ok(id) if id.len() == 2 => {}
        _ => v.push("the trailer has no /ID of two strings".into()),
    }
    check_info(doc, level, &mut v);
    if level == Level::X4 {
        check_metadata(doc, &mut v);
    }
    check_catalog(doc, level, &mut v);
    let intent = intent_channels(doc);
    check_pages(doc, level, intent, &mut v);
    check_objects(doc, level, intent, &mut v);
    v
}

/// The channel count of the output intent's profile (`/N`).
fn intent_channels(doc: &Document) -> Option<i64> {
    pdfx_intents(doc).first().and_then(|oi| {
        deref(doc, oi.get(b"DestOutputProfile").ok()?)
            .as_stream()
            .ok()?
            .dict
            .get(b"N")
            .and_then(Object::as_i64)
            .ok()
    })
}

/// The catalog's `GTS_PDFX` output intents.
pub(crate) fn pdfx_intents(doc: &Document) -> Vec<&Dictionary> {
    doc.catalog()
        .ok()
        .and_then(|c| c.get(b"OutputIntents").ok())
        .map(|o| deref(doc, o))
        .and_then(|o| o.as_array().ok())
        .into_iter()
        .flatten()
        .filter_map(|o| deref(doc, o).as_dict().ok())
        .filter(|d| d.get(b"S").ok().and_then(name_of) == Some(b"GTS_PDFX"))
        .collect()
}

/// The XMP packet, as text.
pub(crate) fn metadata(doc: &Document) -> Option<String> {
    let stream = deref(doc, doc.catalog().ok()?.get(b"Metadata").ok()?)
        .as_stream()
        .ok()?;
    let bytes = stream
        .decompressed_content()
        .unwrap_or_else(|_| stream.content.clone());
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

/// The value of the XMP property `name`, spelled as an element (its text,
/// through an `rdf:Alt` or `rdf:Seq`) or as an attribute.
pub(crate) fn xmp_value(xmp: &str, name: &str) -> Option<String> {
    let unescape = |s: &str| {
        s.replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&apos;", "'")
            .replace("&#xA;", "\n")
            .replace("&amp;", "&")
    };
    if let Some(at) = xmp.find(&format!("<{name}>")) {
        let rest = &xmp[at + name.len() + 2..];
        let inner = &rest[..rest.find(&format!("</{name}>"))?];
        // The text between the innermost tags.
        let text = inner
            .split('<')
            .map(|part| part.rsplit_once('>').map_or(part, |(_, t)| t))
            .find(|t| !t.trim().is_empty())?;
        return Some(unescape(text.trim()));
    }
    let at = xmp.find(&format!("{name}=\""))?;
    let rest = &xmp[at + name.len() + 2..];
    Some(unescape(&rest[..rest.find('"')?]))
}

/// PDF/X-4 declares itself in the XMP packet, and what the Info dictionary
/// says too must agree.
fn check_metadata(doc: &Document, v: &mut Vec<String>) {
    let Some(xmp) = metadata(doc) else {
        v.push("no XMP metadata".into());
        return;
    };
    let declared = xmp_value(&xmp, "pdfxid:GTS_PDFXVersion");
    if declared.as_deref() != Some("PDF/X-4") {
        v.push(format!(
            "XMP pdfxid:GTS_PDFXVersion is {declared:?}, not PDF/X-4"
        ));
    }
    for name in [
        "xmp:CreateDate",
        "xmp:ModifyDate",
        "xmp:MetadataDate",
        "xmpMM:DocumentID",
        "xmpMM:RenditionClass",
        "xmpMM:VersionID",
        "dc:title",
    ] {
        if xmp_value(&xmp, name).is_none() {
            v.push(format!("XMP has no {name}"));
        }
    }
    let Some(info) = info_dict(doc) else {
        return;
    };
    let digits = |s: &str| -> String { s.chars().filter(char::is_ascii_digit).take(14).collect() };
    for (key, name, date) in [
        (b"Title".as_slice(), "dc:title", false),
        (b"Creator", "xmp:CreatorTool", false),
        (b"Producer", "pdf:Producer", false),
        (b"CreationDate", "xmp:CreateDate", true),
        (b"ModDate", "xmp:ModifyDate", true),
    ] {
        if let (Some(a), Some(b)) = (text(info, key), xmp_value(&xmp, name)) {
            let same = if date {
                digits(&a) == digits(&b)
            } else {
                a.trim() == b
            };
            if !same {
                v.push(format!(
                    "Info /{} ({a}) and XMP {name} ({b}) differ",
                    String::from_utf8_lossy(key)
                ));
            }
        }
    }
    let trapped = info.get(b"Trapped").ok().and_then(name_of);
    let xmp_trapped = xmp_value(&xmp, "pdf:Trapped");
    if trapped.map(String::from_utf8_lossy).as_deref() != xmp_trapped.as_deref() {
        v.push(format!(
            "Info /Trapped and XMP pdf:Trapped ({xmp_trapped:?}) differ"
        ));
    }
}

/// The trailer's Info dictionary.
pub(crate) fn info_dict(doc: &Document) -> Option<&Dictionary> {
    deref(doc, doc.trailer.get(b"Info").ok()?).as_dict().ok()
}

pub(crate) fn name_of(o: &Object) -> Option<&[u8]> {
    o.as_name().ok()
}

pub(crate) fn deref<'a>(doc: &'a Document, o: &'a Object) -> &'a Object {
    doc.dereference(o).map(|(_, o)| o).unwrap_or(o)
}

pub(crate) fn text(dict: &Dictionary, key: &[u8]) -> Option<String> {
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
    let Some(info) = info_dict(doc) else {
        v.push("no Info dictionary".into());
        return;
    };
    // X-4 declares itself in the XMP packet; the Info key is a repetition.
    let declared = text(info, b"GTS_PDFXVersion");
    let repeats = level == Level::X4 && declared.is_none();
    if !repeats && declared.as_deref() != Some(level.version()) {
        v.push(format!(
            "Info /GTS_PDFXVersion is {:?}, not {:?}",
            declared,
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
fn check_catalog(doc: &Document, level: Level, v: &mut Vec<String>) {
    let Ok(catalog) = doc.catalog() else {
        v.push("no catalog".into());
        return;
    };
    let gts = pdfx_intents(doc);
    match gts.as_slice() {
        [oi] => {
            if text(oi, b"OutputConditionIdentifier").is_none() {
                v.push("the output intent has no /OutputConditionIdentifier".into());
            }
            // A condition of the registry is known by its identifier; any
            // other says what it is.
            if text(oi, b"Info").is_none() && text(oi, b"RegistryName").is_none() {
                v.push("the output intent has neither /Info nor /RegistryName".into());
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
    let pdf13 = [b"OCProperties".as_slice(), b"StructTreeRoot", b"MarkInfo"];
    for key in [b"OpenAction".as_slice(), b"AA", b"AcroForm"]
        .into_iter()
        .chain(pdf13.into_iter().filter(|_| level.is_pdf13()))
    {
        if catalog.get(key).is_ok() {
            v.push(format!("the catalog has /{}", String::from_utf8_lossy(key)));
        }
    }
    if let Ok(names) = catalog.get(b"Names") {
        if let Ok(names) = deref(doc, names).as_dict() {
            for (key, what) in [
                (b"JavaScript".as_slice(), "JavaScript"),
                (b"EmbeddedFiles", "embedded files"),
            ] {
                if names.get(key).is_ok() {
                    v.push(format!("the catalog names {what}"));
                }
            }
        }
    }
}

pub(crate) fn rect(o: &Object) -> Option<[f32; 4]> {
    let a = o.as_array().ok()?;
    let f = |i: usize| a.get(i).and_then(|o| o.as_float().ok());
    Some([f(0)?, f(1)?, f(2)?, f(3)?])
}

/// A page's box, through the page tree for the one a page may inherit.
pub(crate) fn page_box(doc: &Document, page: &Dictionary, key: &[u8]) -> Option<[f32; 4]> {
    let mut at = page;
    for _ in 0..64 {
        if let Ok(o) = at.get(key) {
            return rect(deref(doc, o));
        }
        if key != b"MediaBox" {
            return None;
        }
        at = deref(doc, at.get(b"Parent").ok()?).as_dict().ok()?;
    }
    None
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
fn check_pages(doc: &Document, level: Level, intent: Option<i64>, v: &mut Vec<String>) {
    let pages = doc.get_pages();
    if pages.is_empty() {
        v.push("no pages".into());
    }
    for (number, id) in pages {
        let Ok(page) = doc.get_dictionary(id) else {
            continue;
        };
        let media = page_box(doc, page, b"MediaBox");
        let trim = page_box(doc, page, b"TrimBox");
        let bleed = page_box(doc, page, b"BleedBox");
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
        if page.get(b"ArtBox").is_ok() && trim.is_some() {
            v.push(format!("page {number}: both a /TrimBox and an /ArtBox"));
        }
        if level.is_pdf13() && page.get(b"UserUnit").is_ok() {
            v.push(format!("page {number}: /UserUnit (PDF 1.6)"));
        }
        if level.is_pdf13() && page.get(b"Group").is_ok() {
            v.push(format!("page {number}: a page group"));
        }
        if page.get(b"AA").is_ok() {
            v.push(format!("page {number}: an action"));
        }
        if let Ok(annots) = page.get(b"Annots") {
            for a in deref(doc, annots).as_array().into_iter().flatten() {
                let Ok(annot) = deref(doc, a).as_dict() else {
                    continue;
                };
                let kind = annot.get(b"Subtype").ok().and_then(name_of);
                if matches!(kind, Some(b"PrinterMark" | b"TrapNet")) {
                    continue;
                }
                let kind = kind.map(String::from_utf8_lossy).unwrap_or_default();
                // X-4 allows an annotation that stays clear of the bleed.
                let clear = annot
                    .get(b"Rect")
                    .ok()
                    .and_then(|r| rect(deref(doc, r)))
                    .zip(bleed.or(trim))
                    .is_some_and(|(r, b)| {
                        r[2] <= b[0] || r[0] >= b[2] || r[3] <= b[1] || r[1] >= b[3]
                    });
                if level.is_pdf13() || !clear {
                    v.push(format!("page {number}: a {kind} annotation"));
                }
            }
        }
        // The page's content and every form it draws.
        let resources = page_resources(doc, page);
        let content = doc.get_page_content(id);
        check_content(
            doc,
            &content,
            resources,
            level,
            intent,
            &format!("page {number}"),
            v,
        );
    }
}

/// A page's resources, its own or inherited.
pub(crate) fn page_resources<'a>(
    doc: &'a Document,
    page: &'a Dictionary,
) -> Option<&'a Dictionary> {
    let mut at = page;
    for _ in 0..64 {
        if let Ok(o) = at.get(b"Resources") {
            return deref(doc, o).as_dict().ok();
        }
        at = deref(doc, at.get(b"Parent").ok()?).as_dict().ok()?;
    }
    None
}

/// The colour a content stream names: under X-1a no RGB operator and no
/// `cs` of a disallowed space; under X-3 an RGB operator only where
/// `/DefaultRGB` defines it; under X-4 the same, and a CMYK operator only
/// under a CMYK output intent or `/DefaultCMYK`.
fn check_content(
    doc: &Document,
    content: &[u8],
    resources: Option<&Dictionary>,
    level: Level,
    intent: Option<i64>,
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
    let device = Device::of(level, intent, spaces);
    let mut seen: BTreeSet<String> = BTreeSet::new();
    for op in &ops.operations {
        match op.operator.as_str() {
            "rg" | "RG" => {
                if level == Level::X1a2001 {
                    seen.insert(format!("{at}: the RGB operator {}", op.operator));
                } else if !device.rgb {
                    seen.insert(format!("{at}: {} without /DefaultRGB", op.operator));
                }
            }
            "k" | "K" if !device.cmyk => {
                seen.insert(format!(
                    "{at}: {} under an output intent that is not CMYK, without /DefaultCMYK",
                    op.operator
                ));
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
                if let Err(e) = colour_space(doc, &space, level, device) {
                    seen.insert(format!("{at}: {e}"));
                }
            }
            _ => {}
        }
    }
    v.extend(seen);
}

/// Which device colours are defined where they stand: by the output intent,
/// or by a `/Default…` space of the resources.
#[derive(Debug, Clone, Copy)]
struct Device {
    rgb: bool,
    cmyk: bool,
}

impl Device {
    /// Judged where the space is used, not where it is defined.
    const ANY: Device = Device {
        rgb: true,
        cmyk: true,
    };

    fn of(level: Level, intent: Option<i64>, spaces: Option<&Dictionary>) -> Device {
        let default = |key: &[u8]| spaces.is_some_and(|s| s.get(key).is_ok());
        Device {
            rgb: default(b"DefaultRGB") || (level == Level::X4 && intent == Some(3)),
            cmyk: level.is_pdf13() || default(b"DefaultCMYK") || intent == Some(4),
        }
    }
}

/// Whether a colour space is allowed by `level`.
fn colour_space(doc: &Document, cs: &Object, level: Level, device: Device) -> Result<(), String> {
    let x1a = level == Level::X1a2001;
    match deref(doc, cs) {
        Object::Name(n) => match n.as_slice() {
            b"DeviceCMYK" if !device.cmyk => Err("DeviceCMYK without /DefaultCMYK".into()),
            b"DeviceCMYK" | b"DeviceGray" | b"Pattern" => Ok(()),
            b"DeviceRGB" if x1a => Err("DeviceRGB".into()),
            b"DeviceRGB" if !device.rgb => Err("DeviceRGB without /DefaultRGB".into()),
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
                    colour_space(doc, alt, level, device)
                }
                b"Indexed" | b"Pattern" => match a.get(1) {
                    Some(base) => colour_space(doc, base, level, device),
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
fn check_objects(doc: &Document, level: Level, intent: Option<i64>, v: &mut Vec<String>) {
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
        if let (true, Ok(group)) = (level.is_pdf13(), dict.get(b"Group")) {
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
            if level.is_pdf13() {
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
            let soft = dict.get(b"SMask").is_ok() || dict.get(b"SMaskInData").is_ok();
            if level.is_pdf13() && soft {
                seen.insert(format!("{at}: an image with a soft mask"));
            }
            if !dict
                .get(b"ImageMask")
                .and_then(Object::as_bool)
                .unwrap_or(false)
            {
                match dict.get(b"ColorSpace") {
                    Ok(cs) => {
                        if let Err(e) = colour_space(doc, cs, level, Device::ANY) {
                            seen.insert(format!("{at}: an image in {e}"));
                        }
                    }
                    // A JPX image may carry its own space.
                    Err(_) if level == Level::X4 && has_filter(dict, b"JPXDecode") => {}
                    Err(_) => {
                        seen.insert(format!("{at}: an image with no colour space"));
                    }
                }
            }
        }
        // Shadings.
        if dict.get(b"ShadingType").is_ok() {
            if let Ok(cs) = dict.get(b"ColorSpace") {
                if let Err(e) = colour_space(doc, cs, level, Device::ANY) {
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
                    if let Err(e) = colour_space(doc, space, level, Device::ANY) {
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
        }
        if let (true, Ok(file)) = (level.is_pdf13(), dict.get(b"FontFile3")) {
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
        if subtype == Some(b"PS") || dict.get(b"PS").is_ok() && subtype == Some(b"Form") {
            seen.insert(format!("{at}: PostScript code"));
        }
        if dict.get(b"OPI").is_ok() {
            seen.insert(format!("{at}: an OPI picture that is not in the file"));
        }
        if subtype == Some(b"Form") && dict.get(b"Ref").is_ok() {
            seen.insert(format!("{at}: a page referenced from another file"));
        }
        // X-4's are judged on their page, by where they stand.
        if level.is_pdf13()
            && ty == Some(b"Annot")
            && !matches!(subtype, Some(b"PrinterMark" | b"TrapNet"))
        {
            seen.insert(format!("{at}: an annotation"));
        }
        if level.is_pdf13() && matches!(ty, Some(b"ObjStm" | b"XRef")) {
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
            check_content(doc, &content, resources, level, intent, &at, &mut found);
            seen.extend(found);
        }
    }
    v.extend(seen);
}

/// Does the stream dictionary name `filter`?
pub(crate) fn has_filter(dict: &Dictionary, filter: &[u8]) -> bool {
    match dict.get(b"Filter") {
        Ok(Object::Name(n)) => n.as_slice() == filter,
        Ok(Object::Array(a)) => a.iter().any(|o| name_of(o) == Some(filter)),
        _ => false,
    }
}
