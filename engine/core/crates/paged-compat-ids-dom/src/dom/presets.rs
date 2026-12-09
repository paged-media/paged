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

//! Engine ADR 1359 — PDF export presets: InDesign's six built-in presets,
//! those a `.joboptions` file adds for the session, and
//! `app.pdfExportPreferences`, each the values of `PDFExportPreference`'s
//! members, mapped onto paged's PDF export options (engine ADR 1355) by one
//! function, [`options`].

use boa_engine::{Context, JsResult, JsValue};
use serde_json::{json, Map, Value};

use super::{class_index, enum_of, preference_of};
use crate::description::{MemberDef, Units};
use crate::generated::CLASSES;
use crate::with_state;

/// A built-in PDF preset of InDesign: its values as InDesign 20.0.1 holds
/// them (lengths in points), and the profile of paged's the same settings
/// make.
pub(crate) struct Preset {
    /// The English name.
    pub name: &'static str,
    /// The same preset as other installs name it: InDesign gives its
    /// built-in presets' names in the language it is installed in, and
    /// scripts name them so.
    pub spellings: &'static [&'static str],
    /// paged's export profile with the same settings
    /// (`paged_host_api::profiles`), what [`options`] starts from.
    pub profile: &'static str,
    /// `PDFExportPreference` member, value (a description default: JSON or
    /// `Enum.NAME`).
    pub values: &'static [(&'static str, &'static str)],
}

/// A preset a `.joboptions` file added for the session.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct SessionPreset {
    pub name: String,
    pub values: Vec<(String, String)>,
}

/// One member's value, as [`options`] reads it.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum PV {
    Num(f64),
    Bool(bool),
    /// An enumeration's value name.
    Enum(String),
    Text(String),
}

impl PV {
    /// A value as the presets and the descriptions write it: JSON, or
    /// `Enum.NAME`.
    pub(crate) fn parse(text: &str) -> PV {
        match serde_json::from_str::<Value>(text) {
            Ok(Value::Bool(b)) => PV::Bool(b),
            Ok(Value::Number(n)) => PV::Num(n.as_f64().unwrap_or(0.0)),
            Ok(Value::String(s)) => PV::Text(s),
            _ => PV::Enum(text.split_once('.').map_or(text, |(_, v)| v).to_string()),
        }
    }

    fn num(&self) -> Option<f64> {
        match self {
            PV::Num(n) => Some(*n),
            _ => None,
        }
    }

    fn on(&self) -> bool {
        matches!(self, PV::Bool(true))
    }

    fn word(&self) -> &str {
        match self {
            PV::Enum(e) => e,
            _ => "",
        }
    }
}

/// Why a preset's settings cannot be exported: the member, a code and the
/// reason, refused as `unsupported`.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Refusal {
    pub member: &'static str,
    pub code: &'static str,
    pub reason: String,
}

fn refuse(member: &'static str, code: &'static str, reason: &str) -> Refusal {
    Refusal {
        member,
        code,
        reason: reason.to_string(),
    }
}

/// The JPEG quality a compression quality asks for.
fn jpeg_quality(q: &str) -> Option<u8> {
    Some(match q {
        "MINIMUM" => 25,
        "LOW" => 50,
        "MEDIUM" => 65,
        "HIGH" => 80,
        "MAXIMUM" => 95,
        _ => return None,
    })
}

/// paged's PDF export options for a preset's values (`get` answers a
/// member's value): the profile of the PDF/X level, then every setting
/// paged has. A setting paged cannot honour is refused, never dropped.
pub(crate) fn options(get: &dyn Fn(&str) -> Option<PV>) -> Result<Map<String, Value>, Refusal> {
    let mut o = Map::new();
    let val = |m: &str| get(m).unwrap_or(PV::Text(String::new()));
    let standard = val("standardsCompliance");
    let profile = match standard.word() {
        "" | "NONE" => "standard",
        "PDFX1A2001_STANDARD" => "print-x1a",
        "PDFX32002_STANDARD" => "print-x3",
        "PDFX42010_STANDARD" => "print",
        other => {
            return Err(refuse(
                "standardsCompliance",
                "pdfx-level",
                &format!(
                    "PDFXStandards.{other}: paged writes PDF/X-1a:2001, PDF/X-3:2002 and PDF/X-4"
                ),
            ))
        }
    };
    o.insert("profile".into(), json!(profile));
    if profile == "standard" {
        // A plain PDF's version; PDF 1.3 holds no transparency, so
        // Acrobat 4 writes 1.4.
        let version = match val("acrobatCompatibility").word() {
            "ACROBAT_6" => "1.5",
            "ACROBAT_7" => "1.6",
            "ACROBAT_8" => "1.7",
            _ => "1.4",
        };
        o.insert("pdfVersion".into(), json!(version));
        match val("pdfColorSpace").word() {
            "CMYK" | "REPURPOSE_CMYK" => {
                o.insert("colorPolicy".into(), json!("convertToDestination"));
            }
            // Engine ADR 1377 — to sRGB, the destination InDesign's
            // presets name (`pdfDestinationProfile`, which paged does not
            // offer to change).
            "RGB" | "REPURPOSE_RGB" => {
                o.insert("colorPolicy".into(), json!("convertToDestination"));
                o.insert("colorDestination".into(), json!("srgb"));
                // InDesign's Appearance of Black preference, at its
                // default (Output All Blacks as Rich Black), which no
                // script reads.
                o.insert("richBlack".into(), json!(true));
            }
            "GRAY" => {
                return Err(refuse(
                    "pdfColorSpace",
                    "pdf-gray",
                    "PDFColorSpace.GRAY: paged converts a PDF's colour to its CMYK output intent or to sRGB, or keeps it",
                ))
            }
            _ => {}
        }
    }
    // Engine ADR 1377 — the profiles the colour spaces carry.
    let icc = match val("includeICCProfiles").word() {
        "INCLUDE_ALL" => Some("all"),
        "INCLUDE_RGB_AND_TAGGED" => Some("rgb"),
        "INCLUDE_TAGGED" => Some("tagged"),
        "INCLUDE_NONE" => Some("none"),
        _ => None,
    };
    if let Some(icc) = icc {
        o.insert("iccProfiles".into(), json!(icc));
    }
    // Engine ADR 1377 — effects as InDesign 20.0.1 draws them on export
    // (measured on its six built-in presets): at 300 ppi for PDF/X-4 and
    // 200 for a plain PDF, JPEG-encoded at the pictures' quality where the
    // pictures are.
    o.insert(
        "effectDpi".into(),
        json!(if profile == "print" { 300.0 } else { 200.0 }),
    );
    // Pictures by kind: a target and a threshold, or none.
    for (sampling, dpi, above, key, above_key) in [
        (
            "colorBitmapSampling",
            "colorBitmapSamplingDPI",
            "thresholdToCompressColor",
            "downsamplePpi",
            "downsampleAbovePpi",
        ),
        (
            "grayscaleBitmapSampling",
            "grayscaleBitmapSamplingDPI",
            "thresholdToCompressGray",
            "grayDownsamplePpi",
            "grayDownsampleAbovePpi",
        ),
        (
            "monochromeBitmapSampling",
            "monochromeBitmapSamplingDPI",
            "thresholdToCompressMonochrome",
            "monoDownsamplePpi",
            "monoDownsampleAbovePpi",
        ),
    ] {
        let on = !matches!(val(sampling).word(), "" | "NONE");
        if let (true, Some(ppi)) = (on, val(dpi).num()) {
            o.insert(key.into(), json!(ppi));
            if let Some(t) = val(above).num() {
                o.insert(above_key.into(), json!(t.max(ppi)));
            }
        }
    }
    let compression = match val("colorBitmapCompression").word() {
        "AUTO_COMPRESSION" => "auto",
        "JPEG" => "jpeg",
        "ZIP" | "NONE" => "zip",
        "" => "keep",
        other => {
            return Err(refuse(
                "colorBitmapCompression",
                "jpeg-2000",
                &format!("BitmapCompression.{other}: paged writes JPEG and Flate"),
            ))
        }
    };
    o.insert("imageCompression".into(), json!(compression));
    if matches!(compression, "auto" | "jpeg") {
        if let Some(q) = jpeg_quality(val("colorBitmapQuality").word()) {
            o.insert("jpegQuality".into(), json!(q));
        }
        o.insert("effectCompression".into(), json!("jpeg"));
    }
    if let Some(p) = val("subsetFontsBelow").num() {
        o.insert("fontSubsetBelow".into(), json!(p));
    }
    for (member, key) in [
        ("cropMarks", "cropMarks"),
        ("registrationMarks", "registrationMarks"),
        ("colorBars", "colorBars"),
        ("pageInformationMarks", "pageInfo"),
        ("includeSlugWithPDF", "includeSlug"),
        ("includeBookmarks", "bookmarks"),
        ("includeStructure", "tagged"),
    ] {
        o.insert(key.into(), json!(val(member).on()));
    }
    // Hyperlinks are on unless a preset turns them off.
    if !val("includeHyperlinks").on() {
        o.insert("hyperlinks".into(), json!(false));
    }
    if let Some(offset) = val("pageMarksOffset").num() {
        o.insert("marksOffset".into(), json!(offset));
    }
    if !val("useDocumentBleedWithPDF").on() {
        let b = |m: &str| val(m).num().unwrap_or(0.0);
        o.insert(
            "bleed".into(),
            json!([
                b("bleedTop"),
                b("bleedInside"),
                b("bleedBottom"),
                b("bleedOutside")
            ]),
        );
    }
    if let PV::Text(c) = val("outputCondition") {
        if !c.is_empty() {
            o.insert("outputCondition".into(), json!(c));
        }
    }
    for (member, code, what) in [
        (
            "bleedMarks",
            "bleed-marks",
            "bleed marks: paged draws crop marks at the bleed",
        ),
        (
            "exportReaderSpreads",
            "reader-spreads",
            "spreads: paged's PDF export writes pages",
        ),
        (
            "exportGuidesAndGrids",
            "guides",
            "guides and grids: paged's PDF holds what prints",
        ),
        (
            "exportNonprintingObjects",
            "nonprinting",
            "nonprinting objects: paged's PDF holds what prints",
        ),
    ] {
        if val(member).on() {
            return Err(refuse(member, code, what));
        }
    }
    Ok(o)
}

/// How many presets there are: the built-in ones, then the session's.
pub(crate) fn count(ctx: &Context) -> usize {
    PRESETS.len() + with_state(ctx, |s| s.session.pdf_presets.len())
}

/// The preset a name names, in any recorded spelling.
pub(crate) fn named(ctx: &Context, name: &str) -> Option<usize> {
    PRESETS
        .iter()
        .position(|p| p.name == name || p.spellings.contains(&name))
        .or_else(|| {
            with_state(ctx, |s| {
                s.session
                    .pdf_presets
                    .iter()
                    .position(|p| p.name == name)
                    .map(|i| PRESETS.len() + i)
            })
        })
}

/// Preset `i`'s name.
pub(crate) fn name(ctx: &Context, i: usize) -> Option<String> {
    match PRESETS.get(i) {
        Some(p) => Some(p.name.to_string()),
        None => with_state(ctx, |s| {
            s.session
                .pdf_presets
                .get(i - PRESETS.len())
                .map(|p| p.name.clone())
        }),
    }
}

/// Preset `i`'s value of `member`, as written. A session preset's file
/// may leave a setting out: it has the preferences' default, as InDesign
/// gives an imported preset.
fn value_text(ctx: &Context, i: usize, member: &str) -> Option<String> {
    let default = || {
        CLASSES[class_index("PDFExportPreference")]
            .members
            .iter()
            .find(|m| m.name == member)
            .and_then(|m| m.default)
            .map(str::to_string)
    };
    match PRESETS.get(i) {
        Some(p) => p
            .values
            .iter()
            .find(|(m, _)| *m == member)
            .map(|(_, v)| (*v).to_string()),
        None => with_state(ctx, |s| {
            s.session.pdf_presets.get(i - PRESETS.len()).and_then(|p| {
                p.values
                    .iter()
                    .find(|(m, _)| m == member)
                    .map(|(_, v)| v.clone())
            })
        })
        .or_else(default),
    }
}

/// InDesign keeps the settings of an export through a preset as its PDF
/// export preferences (recorded with InDesign 20.0.1): preset `i`'s values
/// become `app.pdfExportPreferences`'.
pub(crate) fn adopt(ctx: &mut Context, i: usize) -> JsResult<()> {
    let def = &CLASSES[class_index("PDFExportPreference")];
    for member in def.members {
        let Some(text) = value_text(ctx, i, member.name) else {
            continue;
        };
        let value = super::default_value(ctx, &text)?;
        let stored = super::checked(ctx, def, member, &value)?;
        let key = format!("{}.{}", def.name, member.name);
        with_state(ctx, |s| s.session.prefs.insert(key, stored));
    }
    Ok(())
}

/// The options preset `i` exports with.
pub(crate) fn preset_options(ctx: &Context, i: usize) -> Result<Map<String, Value>, Refusal> {
    let texts: Vec<(String, Option<String>)> = CLASSES[class_index("PDFExportPreference")]
        .members
        .iter()
        .map(|m| (m.name.to_string(), value_text(ctx, i, m.name)))
        .collect();
    let mut o = options(&|m| {
        texts
            .iter()
            .find(|(n, _)| n == m)
            .and_then(|(_, t)| t.as_deref().map(PV::parse))
    })?;
    // A built-in preset starts from the profile of paged's it equals.
    if let Some(p) = PRESETS.get(i) {
        o.insert("profile".into(), json!(p.profile));
    }
    Ok(o)
}

/// The options of the built-in preset `name` (any recorded spelling), every
/// setting explicit over the profile of its PDF/X level: resolved, what
/// [`preset_options`] exports with (the profile it starts from is the one
/// that equals the preset), and a field a caller sets afterwards wins (a
/// `tagged` false would not over a profile's true). The cloud adapter's
/// `pdfPreset` (engine ADR 1363).
pub(crate) fn builtin_options(name: &str) -> Option<Result<Map<String, Value>, Refusal>> {
    let p = PRESETS
        .iter()
        .find(|p| p.name == name || p.spellings.contains(&name))?;
    Some(options(&|m| {
        p.values
            .iter()
            .find(|(n, _)| *n == m)
            .map(|(_, v)| PV::parse(v))
    }))
}

/// The options `app.pdfExportPreferences` export with.
pub(crate) fn preference_options(
    ctx: &mut Context,
) -> JsResult<Result<Map<String, Value>, Refusal>> {
    let class = &CLASSES[class_index("PDFExportPreference")];
    let mut values = Vec::new();
    for m in class.members {
        let v = stored_points(ctx, m)?;
        values.push((m.name, pv_of(&v)));
    }
    Ok(options(&|m| {
        values
            .iter()
            .find(|(n, _)| *n == m)
            .and_then(|(_, v)| v.clone())
    }))
}

/// A member's kept value with lengths in points, as kept.
fn stored_points(ctx: &mut Context, member: &MemberDef) -> JsResult<JsValue> {
    preference_of(ctx, "PDFExportPreference", member.name)
}

/// A script value as [`options`] reads it.
fn pv_of(v: &JsValue) -> Option<PV> {
    if let Some(b) = v.as_boolean() {
        return Some(PV::Bool(b));
    }
    if let Some(n) = v.as_number() {
        return Some(PV::Num(n));
    }
    if let Some(s) = v.as_string() {
        return Some(PV::Text(s.to_std_string_escaped()));
    }
    let obj = v.as_object()?;
    let (_, name, _) = enum_of(&obj)?;
    Some(PV::Enum(name.to_string()))
}

/// Points per unit of a length member read or written in the script's
/// unit; 1 for a value that is no length.
pub(crate) fn unit_points(ctx: &mut Context, member: &MemberDef) -> JsResult<f64> {
    if matches!(member.units, Units::None | Units::Angle) {
        return Ok(1.0);
    }
    let unit = match super::convert::script_unit(ctx)? {
        // An application preference has no document's rulers: points.
        "ruler" => "pt",
        u => u,
    };
    Ok(super::convert::points_per(unit))
}

/// `PDFExportPreset.<member>`: preset `i`'s value, a length in the
/// script's unit.
pub(crate) fn preset_value(ctx: &mut Context, i: usize, member: &MemberDef) -> JsResult<JsValue> {
    let Some(text) = value_text(ctx, i, member.name) else {
        return Ok(JsValue::undefined());
    };
    let v = super::default_value(ctx, &text)?;
    match v.as_number() {
        Some(n) if !matches!(member.units, Units::None | Units::Angle) => {
            Ok(JsValue::from(n / unit_points(ctx, member)?))
        }
        _ => Ok(v),
    }
}

pub(crate) const PRESETS: &[Preset] = &[
    Preset {
        name: "[High Quality Print]",
        spellings: &["[Qualitativ hochwertiger Druck]"],
        profile: "proof",
        values: &[
            ("acrobatCompatibility", "AcrobatCompatibility.ACROBAT_5"),
            ("standardsCompliance", "PDFXStandards.NONE"),
            ("pdfColorSpace", "PDFColorSpace.UNCHANGED_COLOR_SPACE"),
            ("includeICCProfiles", "ICCProfiles.INCLUDE_TAGGED"),
            ("colorBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("colorBitmapSamplingDPI", "300"),
            ("thresholdToCompressColor", "450"),
            (
                "colorBitmapCompression",
                "BitmapCompression.AUTO_COMPRESSION",
            ),
            ("colorBitmapQuality", "CompressionQuality.MAXIMUM"),
            ("grayscaleBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("grayscaleBitmapSamplingDPI", "300"),
            ("thresholdToCompressGray", "450"),
            (
                "grayscaleBitmapCompression",
                "BitmapCompression.AUTO_COMPRESSION",
            ),
            ("grayscaleBitmapQuality", "CompressionQuality.MAXIMUM"),
            ("monochromeBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("monochromeBitmapSamplingDPI", "1200"),
            ("thresholdToCompressMonochrome", "1800"),
            ("monochromeBitmapCompression", "MonoBitmapCompression.CCIT4"),
            ("subsetFontsBelow", "100"),
            ("cropMarks", "false"),
            ("registrationMarks", "false"),
            ("colorBars", "false"),
            ("pageInformationMarks", "false"),
            ("bleedMarks", "false"),
            ("pageMarksOffset", "6"),
            ("useDocumentBleedWithPDF", "false"),
            ("bleedTop", "0"),
            ("bleedBottom", "0"),
            ("bleedInside", "0"),
            ("bleedOutside", "0"),
            ("includeSlugWithPDF", "false"),
            ("includeHyperlinks", "false"),
            ("includeBookmarks", "false"),
            ("includeStructure", "true"),
            ("exportReaderSpreads", "false"),
            ("exportGuidesAndGrids", "false"),
            ("exportNonprintingObjects", "false"),
            ("exportLayers", "false"),
            ("generateThumbnails", "false"),
            ("optimizePDF", "true"),
            ("compressTextAndLineArt", "true"),
            ("cropImagesToFrames", "true"),
            ("outputCondition", "\"\""),
            ("outputConditionName", "\"\""),
        ],
    },
    Preset {
        name: "[Press Quality]",
        spellings: &["[Druckausgabequalität]"],
        profile: "press",
        values: &[
            ("acrobatCompatibility", "AcrobatCompatibility.ACROBAT_5"),
            ("standardsCompliance", "PDFXStandards.NONE"),
            ("pdfColorSpace", "PDFColorSpace.REPURPOSE_CMYK"),
            ("includeICCProfiles", "ICCProfiles.INCLUDE_NONE"),
            ("colorBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("colorBitmapSamplingDPI", "300"),
            ("thresholdToCompressColor", "450"),
            (
                "colorBitmapCompression",
                "BitmapCompression.AUTO_COMPRESSION",
            ),
            ("colorBitmapQuality", "CompressionQuality.MAXIMUM"),
            ("grayscaleBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("grayscaleBitmapSamplingDPI", "300"),
            ("thresholdToCompressGray", "450"),
            (
                "grayscaleBitmapCompression",
                "BitmapCompression.AUTO_COMPRESSION",
            ),
            ("grayscaleBitmapQuality", "CompressionQuality.MAXIMUM"),
            ("monochromeBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("monochromeBitmapSamplingDPI", "1200"),
            ("thresholdToCompressMonochrome", "1800"),
            ("monochromeBitmapCompression", "MonoBitmapCompression.CCIT4"),
            ("subsetFontsBelow", "100"),
            ("cropMarks", "false"),
            ("registrationMarks", "false"),
            ("colorBars", "false"),
            ("pageInformationMarks", "false"),
            ("bleedMarks", "false"),
            ("pageMarksOffset", "6"),
            ("useDocumentBleedWithPDF", "false"),
            ("bleedTop", "0"),
            ("bleedBottom", "0"),
            ("bleedInside", "0"),
            ("bleedOutside", "0"),
            ("includeSlugWithPDF", "false"),
            ("includeHyperlinks", "false"),
            ("includeBookmarks", "false"),
            ("includeStructure", "false"),
            ("exportReaderSpreads", "false"),
            ("exportGuidesAndGrids", "false"),
            ("exportNonprintingObjects", "false"),
            ("exportLayers", "false"),
            ("generateThumbnails", "false"),
            ("optimizePDF", "true"),
            ("compressTextAndLineArt", "true"),
            ("cropImagesToFrames", "true"),
            ("outputCondition", "\"\""),
            ("outputConditionName", "\"\""),
        ],
    },
    Preset {
        name: "[Smallest File Size]",
        spellings: &["[Kleinste Dateigröße]"],
        profile: "small",
        values: &[
            ("acrobatCompatibility", "AcrobatCompatibility.ACROBAT_6"),
            ("standardsCompliance", "PDFXStandards.NONE"),
            ("pdfColorSpace", "PDFColorSpace.RGB"),
            ("includeICCProfiles", "ICCProfiles.INCLUDE_ALL"),
            ("colorBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("colorBitmapSamplingDPI", "100"),
            ("thresholdToCompressColor", "150"),
            (
                "colorBitmapCompression",
                "BitmapCompression.AUTO_COMPRESSION",
            ),
            ("colorBitmapQuality", "CompressionQuality.LOW"),
            ("grayscaleBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("grayscaleBitmapSamplingDPI", "150"),
            ("thresholdToCompressGray", "225"),
            (
                "grayscaleBitmapCompression",
                "BitmapCompression.AUTO_COMPRESSION",
            ),
            ("grayscaleBitmapQuality", "CompressionQuality.LOW"),
            ("monochromeBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("monochromeBitmapSamplingDPI", "300"),
            ("thresholdToCompressMonochrome", "450"),
            ("monochromeBitmapCompression", "MonoBitmapCompression.CCIT4"),
            ("subsetFontsBelow", "100"),
            ("cropMarks", "false"),
            ("registrationMarks", "false"),
            ("colorBars", "false"),
            ("pageInformationMarks", "false"),
            ("bleedMarks", "false"),
            ("pageMarksOffset", "6"),
            ("useDocumentBleedWithPDF", "false"),
            ("bleedTop", "0"),
            ("bleedBottom", "0"),
            ("bleedInside", "0"),
            ("bleedOutside", "0"),
            ("includeSlugWithPDF", "false"),
            ("includeHyperlinks", "false"),
            ("includeBookmarks", "false"),
            ("includeStructure", "false"),
            ("exportReaderSpreads", "false"),
            ("exportGuidesAndGrids", "false"),
            ("exportNonprintingObjects", "false"),
            ("exportLayers", "false"),
            ("generateThumbnails", "false"),
            ("optimizePDF", "true"),
            ("compressTextAndLineArt", "true"),
            ("cropImagesToFrames", "true"),
            ("outputCondition", "\"\""),
            ("outputConditionName", "\"\""),
        ],
    },
    Preset {
        name: "[PDF/X-1a:2001]",
        spellings: &[],
        profile: "print-x1a",
        values: &[
            ("acrobatCompatibility", "AcrobatCompatibility.ACROBAT_4"),
            ("standardsCompliance", "PDFXStandards.PDFX1A2001_STANDARD"),
            ("pdfColorSpace", "PDFColorSpace.REPURPOSE_CMYK"),
            ("includeICCProfiles", "ICCProfiles.INCLUDE_NONE"),
            ("colorBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("colorBitmapSamplingDPI", "300"),
            ("thresholdToCompressColor", "450"),
            (
                "colorBitmapCompression",
                "BitmapCompression.AUTO_COMPRESSION",
            ),
            ("colorBitmapQuality", "CompressionQuality.MAXIMUM"),
            ("grayscaleBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("grayscaleBitmapSamplingDPI", "300"),
            ("thresholdToCompressGray", "450"),
            (
                "grayscaleBitmapCompression",
                "BitmapCompression.AUTO_COMPRESSION",
            ),
            ("grayscaleBitmapQuality", "CompressionQuality.MAXIMUM"),
            ("monochromeBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("monochromeBitmapSamplingDPI", "1200"),
            ("thresholdToCompressMonochrome", "1800"),
            ("monochromeBitmapCompression", "MonoBitmapCompression.CCIT4"),
            ("subsetFontsBelow", "100"),
            ("cropMarks", "false"),
            ("registrationMarks", "false"),
            ("colorBars", "false"),
            ("pageInformationMarks", "false"),
            ("bleedMarks", "false"),
            ("pageMarksOffset", "6"),
            ("useDocumentBleedWithPDF", "false"),
            ("bleedTop", "0"),
            ("bleedBottom", "0"),
            ("bleedInside", "0"),
            ("bleedOutside", "0"),
            ("includeSlugWithPDF", "false"),
            ("includeHyperlinks", "false"),
            ("includeBookmarks", "false"),
            ("includeStructure", "false"),
            ("exportReaderSpreads", "false"),
            ("exportGuidesAndGrids", "false"),
            ("exportNonprintingObjects", "false"),
            ("exportLayers", "false"),
            ("generateThumbnails", "false"),
            ("optimizePDF", "false"),
            ("compressTextAndLineArt", "true"),
            ("cropImagesToFrames", "true"),
            ("outputCondition", "\"CGATS TR 001\""),
            ("outputConditionName", "\"\""),
        ],
    },
    Preset {
        name: "[PDF/X-3:2002]",
        spellings: &[],
        profile: "print-x3",
        values: &[
            ("acrobatCompatibility", "AcrobatCompatibility.ACROBAT_4"),
            ("standardsCompliance", "PDFXStandards.PDFX32002_STANDARD"),
            ("pdfColorSpace", "PDFColorSpace.UNCHANGED_COLOR_SPACE"),
            ("includeICCProfiles", "ICCProfiles.INCLUDE_RGB_AND_TAGGED"),
            ("colorBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("colorBitmapSamplingDPI", "300"),
            ("thresholdToCompressColor", "450"),
            (
                "colorBitmapCompression",
                "BitmapCompression.AUTO_COMPRESSION",
            ),
            ("colorBitmapQuality", "CompressionQuality.MAXIMUM"),
            ("grayscaleBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("grayscaleBitmapSamplingDPI", "300"),
            ("thresholdToCompressGray", "450"),
            (
                "grayscaleBitmapCompression",
                "BitmapCompression.AUTO_COMPRESSION",
            ),
            ("grayscaleBitmapQuality", "CompressionQuality.MAXIMUM"),
            ("monochromeBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("monochromeBitmapSamplingDPI", "1200"),
            ("thresholdToCompressMonochrome", "1800"),
            ("monochromeBitmapCompression", "MonoBitmapCompression.CCIT4"),
            ("subsetFontsBelow", "100"),
            ("cropMarks", "false"),
            ("registrationMarks", "false"),
            ("colorBars", "false"),
            ("pageInformationMarks", "false"),
            ("bleedMarks", "false"),
            ("pageMarksOffset", "6"),
            ("useDocumentBleedWithPDF", "false"),
            ("bleedTop", "0"),
            ("bleedBottom", "0"),
            ("bleedInside", "0"),
            ("bleedOutside", "0"),
            ("includeSlugWithPDF", "false"),
            ("includeHyperlinks", "false"),
            ("includeBookmarks", "false"),
            ("includeStructure", "false"),
            ("exportReaderSpreads", "false"),
            ("exportGuidesAndGrids", "false"),
            ("exportNonprintingObjects", "false"),
            ("exportLayers", "false"),
            ("generateThumbnails", "false"),
            ("optimizePDF", "false"),
            ("compressTextAndLineArt", "true"),
            ("cropImagesToFrames", "true"),
            ("outputCondition", "\"FOGRA27\""),
            ("outputConditionName", "\"\""),
        ],
    },
    Preset {
        name: "[PDF/X-4:2008]",
        spellings: &[],
        profile: "print",
        values: &[
            ("acrobatCompatibility", "AcrobatCompatibility.ACROBAT_7"),
            ("standardsCompliance", "PDFXStandards.PDFX42010_STANDARD"),
            ("pdfColorSpace", "PDFColorSpace.UNCHANGED_COLOR_SPACE"),
            ("includeICCProfiles", "ICCProfiles.INCLUDE_RGB_AND_TAGGED"),
            ("colorBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("colorBitmapSamplingDPI", "300"),
            ("thresholdToCompressColor", "450"),
            (
                "colorBitmapCompression",
                "BitmapCompression.AUTO_COMPRESSION",
            ),
            ("colorBitmapQuality", "CompressionQuality.MAXIMUM"),
            ("grayscaleBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("grayscaleBitmapSamplingDPI", "300"),
            ("thresholdToCompressGray", "450"),
            (
                "grayscaleBitmapCompression",
                "BitmapCompression.AUTO_COMPRESSION",
            ),
            ("grayscaleBitmapQuality", "CompressionQuality.MAXIMUM"),
            ("monochromeBitmapSampling", "Sampling.BICUBIC_DOWNSAMPLE"),
            ("monochromeBitmapSamplingDPI", "1200"),
            ("thresholdToCompressMonochrome", "1800"),
            ("monochromeBitmapCompression", "MonoBitmapCompression.CCIT4"),
            ("subsetFontsBelow", "100"),
            ("cropMarks", "false"),
            ("registrationMarks", "false"),
            ("colorBars", "false"),
            ("pageInformationMarks", "false"),
            ("bleedMarks", "false"),
            ("pageMarksOffset", "6"),
            ("useDocumentBleedWithPDF", "false"),
            ("bleedTop", "0"),
            ("bleedBottom", "0"),
            ("bleedInside", "0"),
            ("bleedOutside", "0"),
            ("includeSlugWithPDF", "false"),
            ("includeHyperlinks", "false"),
            ("includeBookmarks", "false"),
            ("includeStructure", "false"),
            ("exportReaderSpreads", "false"),
            ("exportGuidesAndGrids", "false"),
            ("exportNonprintingObjects", "false"),
            ("exportLayers", "false"),
            ("generateThumbnails", "false"),
            ("optimizePDF", "false"),
            ("compressTextAndLineArt", "true"),
            ("cropImagesToFrames", "true"),
            ("outputCondition", "\"FOGRA27\""),
            ("outputConditionName", "\"\""),
        ],
    },
];

/// `app.importFile(format, from)` (engine ADR 1359): a `.joboptions`
/// file's preset joins the session's PDF presets, named after the file
/// (replacing one of that name); the other preset formats are refused.
pub(crate) fn import_file(
    ctx: &mut Context,
    class: &crate::description::ClassDef,
    member: &MemberDef,
    args: &[JsValue],
) -> JsResult<JsValue> {
    use boa_engine::JsArgs;
    match super::enum_arg(args.get_or_undefined(0), "ExportPresetFormat") {
        Some("PDF_EXPORT_PRESETS_FORMAT") => {}
        Some(other) => {
            return Err(super::unsupported(
                ctx,
                class.name,
                member.name,
                "preset-format",
                &format!("ExportPresetFormat.{other}: paged imports PDF export presets"),
            ))
        }
        None => {
            let received = super::received(ctx, args.get_or_undefined(0))?;
            return Err(crate::error::throw(
                ctx,
                "invalidParameter",
                class.name,
                member.name,
                &format!("ExportPresetFormat enumerator, but received {received}."),
            ));
        }
    }
    let path = super::doc::path_or_error(ctx, class, member, args.get_or_undefined(1))?;
    let bytes = crate::host::with_host(ctx, |h| h.fs().read(&path).ok());
    let Some(bytes) = bytes else {
        return Err(crate::error::throw(
            ctx,
            "missingFile",
            class.name,
            member.name,
            path.as_str(),
        ));
    };
    let values = super::joboptions::read(&bytes).map_err(|e| {
        crate::error::throw(
            ctx,
            "invalidParameter",
            class.name,
            member.name,
            &format!(" {path} is not a PDF export preset: {}.", e.0),
        )
    })?;
    let file = path.as_str().rsplit('/').next().unwrap_or("");
    let name = file
        .rsplit_once('.')
        .map_or(file, |(stem, _)| stem)
        .to_string();
    with_state(ctx, |s| {
        let presets = &mut s.session.pdf_presets;
        presets.retain(|p| p.name != name);
        presets.push(SessionPreset { name, values });
    });
    Ok(JsValue::undefined())
}

/// `PDFExportPreset.remove()` (engine ADR 1359): a preset a `.joboptions`
/// file added leaves the session's presets; a built-in one is refused.
pub(crate) fn remove(
    ctx: &mut Context,
    r: &super::DomRef,
    class: &crate::description::ClassDef,
    member: &MemberDef,
) -> JsResult<JsValue> {
    let super::Target::Preset(i) = r.target else {
        return Err(crate::error::throw(
            ctx,
            "invalidObject",
            class.name,
            member.name,
            "",
        ));
    };
    if i < PRESETS.len() {
        return Err(super::unsupported(
            ctx,
            class.name,
            member.name,
            "built-in-preset",
            "a built-in PDF preset stays",
        ));
    }
    let gone = with_state(ctx, |s| {
        let presets = &mut s.session.pdf_presets;
        let at = i - PRESETS.len();
        (at < presets.len()).then(|| presets.remove(at)).is_some()
    });
    if !gone {
        return Err(crate::error::throw(
            ctx,
            "invalidObject",
            class.name,
            member.name,
            "",
        ));
    }
    Ok(JsValue::undefined())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(p: &Preset) -> Map<String, Value> {
        options(&|m| {
            p.values
                .iter()
                .find(|(n, _)| *n == m)
                .map(|(_, v)| PV::parse(v))
        })
        .unwrap()
    }

    #[test]
    fn each_built_in_preset_maps_onto_its_profile() {
        for p in PRESETS {
            let o = of(p);
            let base = match p.profile {
                "print-x1a" | "print-x3" | "print" => p.profile,
                _ => "standard",
            };
            assert_eq!(o["profile"], json!(base), "{}", p.name);
            // The settings the profile itself makes, the preset makes too.
            let profile = paged_host_api::profiles::pdf_profile(p.profile).unwrap();
            if base == "standard" {
                assert_eq!(o["pdfVersion"], json!(profile.pdf_version), "{}", p.name);
                assert_eq!(o["tagged"], json!(profile.tagged), "{}", p.name);
                assert_eq!(
                    o["downsamplePpi"],
                    json!(profile.downsample_ppi),
                    "{}",
                    p.name
                );
                assert_eq!(o["jpegQuality"], json!(profile.jpeg_quality), "{}", p.name);
                assert_eq!(o["iccProfiles"], json!(profile.icc_profiles), "{}", p.name);
                assert_eq!(o["effectDpi"], json!(profile.effect_dpi), "{}", p.name);
                assert_eq!(
                    o["effectCompression"],
                    json!(profile.effect_compression),
                    "{}",
                    p.name
                );
                assert_eq!(
                    o.get("colorDestination").cloned().unwrap_or(Value::Null),
                    json!(profile.color_destination),
                    "{}",
                    p.name
                );
                assert_eq!(
                    o.get("richBlack").cloned().unwrap_or(Value::Null),
                    json!(profile.rich_black),
                    "{}",
                    p.name
                );
            }
        }
    }

    #[test]
    fn what_paged_cannot_write_is_refused() {
        let x = options(&|m| {
            (m == "standardsCompliance").then(|| PV::Enum("PDFX1A2003_STANDARD".into()))
        });
        assert_eq!(x.unwrap_err().code, "pdfx-level");
        let spreads = options(&|m| (m == "exportReaderSpreads").then_some(PV::Bool(true)));
        assert_eq!(spreads.unwrap_err().member, "exportReaderSpreads");
    }
}
