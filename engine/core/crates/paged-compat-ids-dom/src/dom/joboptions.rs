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

//! Engine ADR 1359 — a `.joboptions` file: Acrobat Distiller's parameters
//! (`<< … >> setdistillerparams`), in PostScript syntax read by paged-ps's
//! scanner, and the Creative Suite and InDesign namespaces' settings among
//! its `/OtherNamespaces`, read into the values of `PDFExportPreference`'s
//! members (a preset). Nothing in the file runs. A key paged has no member
//! for is left out.

use paged_ps::syntax::{tokens, Token};

/// A parsed value.
#[derive(Debug, Clone, PartialEq)]
enum Val {
    Num(f64),
    Bool(bool),
    Name(String),
    Str(String),
    Array(Vec<Val>),
    Dict(Vec<(String, Val)>),
}

impl Val {
    fn num(&self) -> Option<f64> {
        match self {
            Val::Num(n) => Some(*n),
            _ => None,
        }
    }
    fn on(&self) -> Option<bool> {
        match self {
            Val::Bool(b) => Some(*b),
            _ => None,
        }
    }
    fn name(&self) -> Option<&str> {
        match self {
            Val::Name(n) => Some(n),
            _ => None,
        }
    }
    fn get(&self, key: &str) -> Option<&Val> {
        match self {
            Val::Dict(d) => d.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }
}

/// The value at `t[*i..]`, moving past it.
fn value(t: &[Token], i: &mut usize) -> Option<Val> {
    let tok = t.get(*i)?;
    *i += 1;
    Some(match tok {
        Token::Int(n) => Val::Num(*n as f64),
        Token::Real(r) => Val::Num(*r),
        Token::Name(n) => Val::Name(n.clone()),
        Token::Str(s) => Val::Str(String::from_utf8_lossy(s).into_owned()),
        Token::Proc(_) => Val::Array(Vec::new()),
        Token::Word(w) => match w.as_str() {
            "true" => Val::Bool(true),
            "false" => Val::Bool(false),
            "[" => {
                let mut items = Vec::new();
                while !matches!(t.get(*i), Some(Token::Word(w)) if w == "]") {
                    items.push(value(t, i)?);
                }
                *i += 1;
                Val::Array(items)
            }
            "<<" => {
                let mut entries = Vec::new();
                while !matches!(t.get(*i), Some(Token::Word(w)) if w == ">>") {
                    let Some(Token::Name(k)) = t.get(*i) else {
                        return None;
                    };
                    *i += 1;
                    entries.push((k.clone(), value(t, i)?));
                }
                *i += 1;
                Val::Dict(entries)
            }
            other => Val::Name(other.to_string()),
        },
    })
}

/// Why a file is not a `.joboptions` file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct NotJobOptions(pub &'static str);

/// The Distiller parameters: the dictionary `setdistillerparams` takes.
fn distiller_params(bytes: &[u8]) -> Result<Val, NotJobOptions> {
    let t = tokens(bytes).map_err(|_| NotJobOptions("it is not PostScript syntax"))?;
    let mut i = 0;
    let mut last = None;
    while i < t.len() {
        match &t[i] {
            Token::Word(w) if w == "setdistillerparams" => {
                return last.ok_or(NotJobOptions("setdistillerparams has no dictionary"));
            }
            _ => {
                let v = value(&t, &mut i).ok_or(NotJobOptions("a dictionary is not closed"))?;
                if matches!(v, Val::Dict(_)) {
                    last = Some(v);
                }
            }
        }
    }
    Err(NotJobOptions("it sets no Distiller parameters"))
}

/// A Distiller quality factor as InDesign's compression quality.
fn quality(q: f64) -> &'static str {
    match q {
        q if q <= 0.15 => "MAXIMUM",
        q if q <= 0.4 => "HIGH",
        q if q <= 0.76 => "MEDIUM",
        q if q <= 1.3 => "LOW",
        _ => "MINIMUM",
    }
}

fn e(name: &str, value: &str) -> String {
    format!("{name}.{value}")
}

/// The preset a `.joboptions` file holds: each member's value as the
/// descriptions write it (JSON, or `Enum.NAME`), lengths in points.
pub(crate) fn read(bytes: &[u8]) -> Result<Vec<(String, String)>, NotJobOptions> {
    let p = distiller_params(bytes)?;
    let mut out: Vec<(String, String)> = Vec::new();
    let mut set = |m: &str, v: String| out.push((m.to_string(), v));

    if let Some(level) = p.get("CompatibilityLevel").and_then(Val::num) {
        let acrobat = match (level * 10.0).round() as i64 {
            ..=13 => "ACROBAT_4",
            14 => "ACROBAT_5",
            15 => "ACROBAT_6",
            16 => "ACROBAT_7",
            _ => "ACROBAT_8",
        };
        set("acrobatCompatibility", e("AcrobatCompatibility", acrobat));
    }
    let mut standard = "NONE";
    if let Some(Val::Array(levels)) = p.get("CheckCompliance") {
        for l in levels.iter().filter_map(Val::name) {
            standard = match l {
                "PDFX1a:2001" => "PDFX1A2001_STANDARD",
                "PDFX1a:2003" => "PDFX1A2003_STANDARD",
                "PDFX3:2002" => "PDFX32002_STANDARD",
                "PDFX3:2003" => "PDFX32003_STANDARD",
                "PDFX4:2008" | "PDFX4:2010" => "PDFX42010_STANDARD",
                _ => standard,
            };
        }
    }
    if p.get("PDFX1aCheck").and_then(Val::on) == Some(true) && standard == "NONE" {
        standard = "PDFX1A2001_STANDARD";
    }
    if p.get("PDFX3Check").and_then(Val::on) == Some(true) && standard == "NONE" {
        standard = "PDFX32002_STANDARD";
    }
    set("standardsCompliance", e("PDFXStandards", standard));
    if let Some(Val::Str(c)) = p.get("PDFXOutputConditionIdentifier") {
        set("outputCondition", serde_json::json!(c).to_string());
    }

    // Pictures by kind.
    for (kind, member, sampling, dpi, above) in [
        (
            "Color",
            "colorBitmap",
            "colorBitmapSampling",
            "colorBitmapSamplingDPI",
            "thresholdToCompressColor",
        ),
        (
            "Gray",
            "grayscaleBitmap",
            "grayscaleBitmapSampling",
            "grayscaleBitmapSamplingDPI",
            "thresholdToCompressGray",
        ),
        (
            "Mono",
            "monochromeBitmap",
            "monochromeBitmapSampling",
            "monochromeBitmapSamplingDPI",
            "thresholdToCompressMonochrome",
        ),
    ] {
        let get = |k: &str| p.get(&format!("{kind}Image{k}"));
        let down = p
            .get(&format!("Downsample{kind}Images"))
            .and_then(Val::on)
            .unwrap_or(false);
        let how = match get("DownsampleType").and_then(Val::name) {
            Some("Average") => "DOWNSAMPLE",
            Some("Subsample") => "SUBSAMPLE",
            _ => "BICUBIC_DOWNSAMPLE",
        };
        set(sampling, e("Sampling", if down { how } else { "NONE" }));
        if let Some(r) = get("Resolution").and_then(Val::num) {
            set(dpi, r.to_string());
            // The threshold is a multiple of the target.
            if let Some(t) = get("DownsampleThreshold").and_then(Val::num) {
                set(above, (r * t).round().to_string());
            }
        }
        let filter = get("Filter").and_then(Val::name);
        if kind == "Mono" {
            let mono = match filter {
                Some("CCITTFaxEncode") => "CCIT4",
                Some("FlateEncode") => "ZIP",
                Some("RunLengthEncode") => "RUN_LENGTH",
                _ => "NONE",
            };
            set(
                "monochromeBitmapCompression",
                e("MonoBitmapCompression", mono),
            );
            continue;
        }
        let encode = p
            .get(&format!("Encode{kind}Images"))
            .and_then(Val::on)
            .unwrap_or(true);
        let auto = p
            .get(&format!("AutoFilter{kind}Images"))
            .and_then(Val::on)
            .unwrap_or(false);
        let compression = match (encode, auto, filter) {
            (false, ..) => "NONE",
            (true, true, _) => "AUTO_COMPRESSION",
            (true, false, Some("DCTEncode")) => "JPEG",
            (true, false, Some("FlateEncode")) => "ZIP",
            _ => "AUTO_COMPRESSION",
        };
        set(
            &format!("{member}Compression"),
            e("BitmapCompression", compression),
        );
        let dict = if auto { "ACSImageDict" } else { "ImageDict" };
        if let Some(q) = p
            .get(&format!("{kind}{dict}"))
            .and_then(|d| d.get("QFactor"))
            .and_then(Val::num)
        {
            set(
                &format!("{member}Quality"),
                e("CompressionQuality", quality(q)),
            );
        }
    }

    let subset = p.get("SubsetFonts").and_then(Val::on).unwrap_or(true);
    let below = p.get("MaxSubsetPct").and_then(Val::num).unwrap_or(100.0);
    set(
        "subsetFontsBelow",
        if subset { below } else { 0.0 }.to_string(),
    );

    // The Creative Suite and InDesign namespaces.
    let mut namespaces = Vec::new();
    if let Some(Val::Array(others)) = p.get("OtherNamespaces") {
        namespaces.extend(others.iter());
    }
    for ns in namespaces {
        for (key, member) in [
            ("AddCropMarks", "cropMarks"),
            ("AddRegMarks", "registrationMarks"),
            ("AddColorBars", "colorBars"),
            ("AddPageInfo", "pageInformationMarks"),
            ("AddBleedMarks", "bleedMarks"),
            ("IncludeBookmarks", "includeBookmarks"),
            ("IncludeHyperlinks", "includeHyperlinks"),
            ("GenerateStructure", "includeStructure"),
            ("UseDocumentBleed", "useDocumentBleedWithPDF"),
            ("IncludeSlug", "includeSlugWithPDF"),
            ("AsReaderSpreads", "exportReaderSpreads"),
            ("IncludeGuidesGrids", "exportGuidesAndGrids"),
            ("IncludeNonPrinting", "exportNonprintingObjects"),
            ("IncludeLayers", "exportLayers"),
            ("CropImagesToFrames", "cropImagesToFrames"),
        ] {
            if let Some(b) = ns.get(key).and_then(Val::on) {
                set(member, b.to_string());
            }
        }
        if let Some(offset) = ns.get("MarksOffset").and_then(Val::num) {
            set("pageMarksOffset", offset.to_string());
        }
        if let Some(Val::Array(b)) = ns.get("BleedOffset") {
            let n: Vec<f64> = b.iter().filter_map(Val::num).collect();
            if let [top, inside, bottom, outside] = n[..] {
                for (m, v) in [
                    ("bleedTop", top),
                    ("bleedInside", inside),
                    ("bleedBottom", bottom),
                    ("bleedOutside", outside),
                ] {
                    set(m, v.to_string());
                }
            }
        }
        if let Some(c) = ns.get("ConvertColors").and_then(Val::name) {
            let space = match c {
                "ConvertToCMYK" => "CMYK",
                "ConvertToRGB" => "RGB",
                _ => "UNCHANGED_COLOR_SPACE",
            };
            set("pdfColorSpace", e("PDFColorSpace", space));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PRESS: &str = r#"
% A preset written for this test.
<<
  /CompatibilityLevel 1.5
  /DownsampleColorImages true /ColorImageDownsampleType /Bicubic
  /ColorImageResolution 300 /ColorImageDownsampleThreshold 1.5
  /EncodeColorImages true /AutoFilterColorImages true
  /ColorACSImageDict << /QFactor 0.15 /HSamples [1 1 1 1] >>
  /DownsampleMonoImages false /MonoImageFilter /CCITTFaxEncode
  /SubsetFonts true /MaxSubsetPct 100
  /CheckCompliance [ /None ]
  /OtherNamespaces [
    << /AsReaderSpreads false /IncludeSlug true /Namespace [ (Adobe) (InDesign) (4.0) ] >>
    << /AddCropMarks true /MarksOffset 6 /BleedOffset [ 9 9 9 9 ] /UseDocumentBleed false
       /ConvertColors /ConvertToCMYK /Namespace [ (Adobe) (CreativeSuite) (2.0) ] >>
  ]
>> setdistillerparams
<< /HWResolution [2400 2400] /PageSize [612 792] >> setpagedevice
"#;

    fn get<'a>(v: &'a [(String, String)], m: &str) -> Option<&'a str> {
        v.iter().find(|(k, _)| k == m).map(|(_, v)| v.as_str())
    }

    #[test]
    fn a_job_options_file_reads_as_a_preset() {
        let v = read(PRESS.as_bytes()).unwrap();
        assert_eq!(
            get(&v, "acrobatCompatibility"),
            Some("AcrobatCompatibility.ACROBAT_6")
        );
        assert_eq!(get(&v, "standardsCompliance"), Some("PDFXStandards.NONE"));
        assert_eq!(get(&v, "colorBitmapSamplingDPI"), Some("300"));
        assert_eq!(get(&v, "thresholdToCompressColor"), Some("450"));
        assert_eq!(
            get(&v, "colorBitmapCompression"),
            Some("BitmapCompression.AUTO_COMPRESSION")
        );
        assert_eq!(
            get(&v, "colorBitmapQuality"),
            Some("CompressionQuality.MAXIMUM")
        );
        assert_eq!(get(&v, "monochromeBitmapSampling"), Some("Sampling.NONE"));
        assert_eq!(get(&v, "cropMarks"), Some("true"));
        assert_eq!(get(&v, "includeSlugWithPDF"), Some("true"));
        assert_eq!(get(&v, "bleedTop"), Some("9"));
        assert_eq!(get(&v, "pdfColorSpace"), Some("PDFColorSpace.CMYK"));
    }

    #[test]
    fn a_pdf_x_level_and_a_broken_file() {
        let x =
            read(b"<< /CompatibilityLevel 1.3 /PDFX1aCheck true >> setdistillerparams").unwrap();
        assert_eq!(
            get(&x, "standardsCompliance"),
            Some("PDFXStandards.PDFX1A2001_STANDARD")
        );
        assert!(read(b"<< /CompatibilityLevel 1.4 ").is_err());
        assert!(read(b"(nothing) pop").is_err());
    }
}
