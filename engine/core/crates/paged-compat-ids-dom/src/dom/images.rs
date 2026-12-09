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

//! `exportFile(ExportFormat.JPG | ExportFormat.PNG_FORMAT, …)` (engine ADR
//! 1359): `app.jpegExportPreferences` and `app.pngExportPreferences` onto
//! paged's image export (engine ADR 1356), one call of the document's
//! `export` per image, the files named as InDesign names them. A setting
//! paged cannot honour is refused, never dropped.

use boa_engine::{Context, JsResult, JsString, JsValue};
use paged_host_api::VPath;
use serde_json::{json, Map, Value};

use super::{enum_arg, preference_of, unsupported};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::model;

/// One image format: its preferences class, its members' prefix, its file
/// suffix and paged's name of it.
struct Kind {
    class: &'static str,
    /// `jpeg` or `png`: `jpegExportRange`, `pngColorSpace`, …
    prefix: &'static str,
    suffix: &'static str,
    format: &'static str,
    /// The enumeration of its colour space.
    spaces: &'static str,
}

const JPEG: Kind = Kind {
    class: "JPEGExportPreference",
    prefix: "jpeg",
    suffix: ".jpg",
    format: "jpeg",
    spaces: "JpegColorSpaceEnum",
};

const PNG: Kind = Kind {
    class: "PNGExportPreference",
    prefix: "png",
    suffix: ".png",
    format: "png",
    spaces: "PNGColorSpaceEnum",
};

/// The JPEG quality each of InDesign's quality names stands for: what
/// InDesign's own quantisation tables measure as against the reference
/// tables JPEG qualities scale (the geometric mean of the luminance
/// tables' ratio), so a file of paged's weighs about what InDesign's does.
fn jpeg_quality(name: &str) -> u8 {
    match name {
        "LOW" => 75,
        "MEDIUM" => 78,
        "HIGH" => 94,
        _ => 99,
    }
}

/// The highest resolution InDesign's image export takes.
const MAX_RESOLUTION: f64 = 2400.0;

/// The image files of an export to `to`: the first at the path, the n-th
/// beside it as the name and n (`r.jpg`, `r2.jpg`, …), InDesign's way. A
/// path that does not end in the format's suffix gets it, as InDesign
/// appends it (`r.jpeg` writes `r.jpeg.jpg`).
pub(crate) fn file_names(to: &str, suffix: &str, n: usize) -> Vec<String> {
    let base = to.strip_suffix(suffix).unwrap_or(to);
    (0..n)
        .map(|i| match i {
            0 => format!("{base}{suffix}"),
            i => format!("{base}{}{suffix}", i + 1),
        })
        .collect()
}

/// The pages a page string names (0-based, in document order, each once):
/// page names, spans of them (`2-4`) and lists (`1,3`), `+n` for the n-th
/// page of the document whatever its name. `Err`: the part that names no
/// page.
pub(crate) fn pages_named(text: &str, names: &[String]) -> Result<Vec<usize>, String> {
    let find = |name: &str| -> Result<usize, String> {
        let name = name.trim();
        if let Some(n) = name.strip_prefix('+').and_then(|n| n.parse::<usize>().ok()) {
            if (1..=names.len()).contains(&n) {
                return Ok(n - 1);
            }
        }
        names
            .iter()
            .position(|n| n == name)
            .ok_or_else(|| name.to_string())
    };
    let mut chosen = vec![false; names.len()];
    for part in text.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        // A page name may hold a hyphen: the whole part first.
        let (a, b) = match find(part) {
            Ok(i) => (i, i),
            Err(_) => match part.split_once('-') {
                Some((a, b)) => (find(a)?, find(b)?),
                None => return Err(part.to_string()),
            },
        };
        for slot in &mut chosen[a.min(b)..=a.max(b)] {
            *slot = true;
        }
    }
    Ok((0..names.len()).filter(|&i| chosen[i]).collect())
}

/// Write a JPEG or PNG export preference: kept for the session once it
/// has the member's type, the resolution in InDesign's range.
pub(crate) fn set_preference(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    if member.name == "exportResolution"
        && !value
            .as_number()
            .is_some_and(|n| (1.0..=MAX_RESOLUTION).contains(&n))
    {
        let received = super::received(ctx, value)?;
        return Err(throw(
            ctx,
            "invalidValue",
            class.name,
            member.name,
            &format!("Real (1 - 2400), but received {received}."),
        ));
    }
    let stored = super::checked(ctx, class, member, value)?;
    let key = format!("{}.{}", class.name, member.name);
    crate::with_state(ctx, |s| s.session.prefs.insert(key, stored));
    Ok(())
}

/// A preference of the format's class, by its member's name.
fn pref(ctx: &mut Context, kind: &Kind, member: &str) -> JsResult<JsValue> {
    preference_of(ctx, kind.class, member)
}

/// paged's render options every image of the export shares; a value
/// paged's image export cannot honour refused, counted under the
/// preference that asks for it.
fn options(ctx: &mut Context, kind: &Kind) -> JsResult<Map<String, Value>> {
    let mut o = Map::new();
    o.insert("format".into(), json!(kind.format));
    let space_member = format!("{}ColorSpace", kind.prefix);
    let space = pref(ctx, kind, &space_member)?;
    match enum_arg(&space, kind.spaces) {
        Some("GRAY") => o.insert("colorSpace".into(), json!("gray")),
        Some("CMYK") => {
            return Err(unsupported(
                ctx,
                kind.class,
                &space_member,
                "image-cmyk",
                "paged writes RGB and grey images",
            ))
        }
        _ => o.insert("colorSpace".into(), json!("rgb")),
    };
    // In range: the setter holds it there.
    let ppi = pref(ctx, kind, "exportResolution")?
        .as_number()
        .unwrap_or(72.0);
    o.insert("dpi".into(), json!(ppi));
    if pref(ctx, kind, "antiAlias")?.as_boolean() == Some(false) {
        return Err(unsupported(
            ctx,
            kind.class,
            "antiAlias",
            "image-no-antialias",
            "paged's rasteriser always smooths edges",
        ));
    }
    if pref(ctx, kind, "simulateOverprint")?.as_boolean() == Some(true) {
        return Err(unsupported(
            ctx,
            kind.class,
            "simulateOverprint",
            "image-overprint",
            "paged's image export does not simulate overprinting",
        ));
    }
    if pref(ctx, kind, "useDocumentBleeds")?.as_boolean() == Some(true) {
        o.insert("bleed".into(), json!(true));
    }
    if kind.prefix == "jpeg" {
        let style = pref(ctx, kind, "jpegRenderingStyle")?;
        if enum_arg(&style, "JPEGOptionsFormat") == Some("PROGRESSIVE_ENCODING") {
            return Err(unsupported(
                ctx,
                kind.class,
                "jpegRenderingStyle",
                "jpeg-progressive",
                "paged writes baseline JPEG",
            ));
        }
        let q = pref(ctx, kind, "jpegQuality")?;
        let q = enum_arg(&q, "JPEGOptionsQuality").unwrap_or("MAXIMUM");
        o.insert("quality".into(), json!(jpeg_quality(q)));
    } else if pref(ctx, kind, "transparentBackground")?.as_boolean() == Some(true) {
        o.insert("transparent".into(), json!(true));
    }
    // `pngQuality` has no effect: a PNG is lossless.
    Ok(o)
}

/// The images to write, each as the 1-based position of its page (of the
/// first page of its spread), and whether they are spreads.
fn subjects(
    ctx: &mut Context,
    doc: u32,
    kind: &Kind,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<(Vec<usize>, bool)> {
    let pages = model::items(ctx, doc, "doc", "pages")?;
    let range = pref(ctx, kind, &format!("{}ExportRange", kind.prefix))?;
    let text = pref(ctx, kind, "pageString")?
        .as_string()
        .map(|s| s.to_std_string_escaped())
        .unwrap_or_default();
    let mut chosen: Vec<usize> = (0..pages.len()).collect();
    if enum_arg(&range, "ExportRangeOrAllPages") == Some("EXPORT_RANGE") && !text.trim().is_empty()
    {
        let mut names = Vec::with_capacity(pages.len());
        for p in &pages {
            let name = model::get(ctx, doc, p, "name", None)?;
            names.push(name.as_str().unwrap_or("").to_string());
        }
        chosen = match pages_named(&text, &names) {
            Ok(c) => c,
            Err(name) => {
                return Err(throw(
                    ctx,
                    "outOfRange",
                    class.name,
                    member.name,
                    &format!(" No page is named {name:?} (pageString {text:?})."),
                ))
            }
        };
    }
    if pref(ctx, kind, "exportingSpread")?.as_boolean() != Some(true) {
        return Ok((chosen.into_iter().map(|i| i + 1).collect(), false));
    }
    // One image per spread a chosen page is on, named by its first page.
    let mut firsts: Vec<usize> = Vec::new();
    for spread in model::items(ctx, doc, "doc", "spreads")? {
        let on = model::items(ctx, doc, &spread, "pages")?;
        let at: Vec<usize> = on
            .iter()
            .filter_map(|p| pages.iter().position(|q| q == p))
            .collect();
        if at.iter().any(|i| chosen.contains(i)) {
            if let Some(first) = at.iter().min() {
                firsts.push(first + 1);
            }
        }
    }
    firsts.sort_unstable();
    Ok((firsts, true))
}

/// `exportFile(ExportFormat.JPG | PNG_FORMAT, to, …)`: an image per page
/// (per spread) the preferences choose.
pub(crate) fn export_file(
    ctx: &mut Context,
    doc: u32,
    class: &ClassDef,
    member: &MemberDef,
    format: &str,
    to: &VPath,
) -> JsResult<JsValue> {
    let kind = if format == "JPG" { &JPEG } else { &PNG };
    let shared = options(ctx, kind)?;
    let (subjects, spread) = subjects(ctx, doc, kind, class, member)?;
    let files = file_names(to.as_str(), kind.suffix, subjects.len());
    for (page, file) in subjects.iter().zip(&files) {
        let mut o = shared.clone();
        o.insert("pages".into(), json!(page.to_string()));
        if spread {
            o.insert("spreads".into(), json!(true));
        }
        let options = model::json(ctx, &Value::Object(o));
        model::call(
            ctx,
            "exportFile",
            &[
                JsValue::from(doc),
                JsString::from(file.as_str()).into(),
                options,
            ],
        )
        .map_err(|e| {
            let message = model::message(&e, ctx);
            throw(ctx, "host", class.name, member.name, &message)
        })?;
    }
    Ok(JsValue::undefined())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_are_named_as_indesign_names_them() {
        assert_eq!(
            file_names("/o/r.jpg", ".jpg", 3),
            ["/o/r.jpg", "/o/r2.jpg", "/o/r3.jpg"]
        );
        assert_eq!(
            file_names("/o/noext", ".jpg", 2),
            ["/o/noext.jpg", "/o/noext2.jpg"]
        );
        assert_eq!(file_names("/o/r.jpeg", ".jpg", 1), ["/o/r.jpeg.jpg"]);
        assert_eq!(
            file_names("/o/R.JPG", ".jpg", 2),
            ["/o/R.JPG.jpg", "/o/R.JPG2.jpg"]
        );
        assert_eq!(
            file_names("/o/a.b.png", ".png", 2),
            ["/o/a.b.png", "/o/a.b2.png"]
        );
    }

    #[test]
    fn page_strings_name_pages() {
        let names: Vec<String> = ["1", "2", "3", "iv"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(pages_named("2-3", &names), Ok(vec![1, 2]));
        assert_eq!(pages_named("3,1", &names), Ok(vec![0, 2]));
        assert_eq!(pages_named("+4", &names), Ok(vec![3]));
        assert_eq!(pages_named("iv-2", &names), Ok(vec![1, 2, 3]));
        assert_eq!(pages_named("9", &names), Err("9".to_string()));
    }

    #[test]
    fn qualities_rise() {
        let q: Vec<u8> = ["LOW", "MEDIUM", "HIGH", "MAXIMUM"]
            .iter()
            .map(|n| jpeg_quality(n))
            .collect();
        assert!(q.windows(2).all(|w| w[0] < w[1]));
    }
}
