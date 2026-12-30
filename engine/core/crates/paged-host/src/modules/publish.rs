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

//! The publish module's commands: the document written as a PDF, IDML or
//! `.paged` file in the answer, and what a PDF of it would have wrong.

use std::sync::LazyLock;

use paged_canvas::channel::HostObjectError;
use serde_json::{json, Map, Value};

use super::manifest::Manifest;
use super::{failed, invalid, unknown, Answer, Module, Object, Op, Read};
use crate::export::{self, PdfExportOptions};
use crate::DocSession;

macro_rules! bundle {
    ($file:literal) => {
        (
            $file,
            include_str!(concat!(
                "../../../../../../modules/publish/packages/publish-bundle/",
                $file
            )),
        )
    };
}

static MANIFEST: LazyLock<Manifest> = LazyLock::new(|| {
    Manifest::read(
        bundle!("manifest.json").1,
        &[
            bundle!("schema/export-pdf.args.json"),
            bundle!("schema/export-idml.args.json"),
            bundle!("schema/export-paged.args.json"),
            bundle!("schema/import-idml.args.json"),
            bundle!("schema/export-result.json"),
            bundle!("schema/import-result.json"),
            bundle!("schema/preflight-result.json"),
        ],
    )
});

pub(super) struct Publish;

impl Module for Publish {
    fn manifest(&self) -> &'static Manifest {
        &MANIFEST
    }

    fn editor_only(&self) -> &'static [(&'static str, &'static str)] {
        &[(
            "importIdml",
            "it puts another document in the editor's window; a program opens a file by its \
             path (`paged.open`, or the document a `paged` command names)",
        )]
    }

    fn get(&self, _: &mut DocSession, object: &Object, _: &str) -> Answer<Read> {
        Err(no_objects(object))
    }

    fn list(&self, _: &mut DocSession, _: &str, _: Option<&str>) -> Answer<Vec<String>> {
        Ok(Vec::new())
    }

    fn write(&self, _: &mut DocSession, _: &[Op]) -> Answer<Vec<String>> {
        Err(unknown("this module has no objects"))
    }

    fn invoke(&self, doc: &mut DocSession, name: &str, args: Map<String, Value>) -> Answer<Value> {
        match name {
            "exportPdf" => {
                let (bytes, findings) = pdf(doc, args)?;
                file(doc, "pdf", "application/pdf", &bytes, findings)
            }
            "exportIdml" => {
                let base = args.get("linkBase").and_then(Value::as_str);
                let base = base.filter(|b| !b.is_empty()).map(str::to_string);
                let idml = export::export_idml(doc, base).map_err(failed)?;
                let rows = idml.lost.iter().map(|loss| {
                    let times = match loss.count {
                        0 | 1 => String::new(),
                        n => format!(" ({n}×)"),
                    };
                    let info = loss.severity.as_str() == "info";
                    let what = match loss.message.as_str() {
                        "" => &loss.code,
                        said => said,
                    };
                    let mut row = json!({
                        "severity": if info { "info" } else { "warning" },
                        "code": loss.code,
                        "message": format!("{what}{times}"),
                        "page": loss.pages.first().map_or(0, |p| p + 1),
                    });
                    if !loss.items.is_empty() {
                        row["items"] = json!(loss.items);
                    }
                    row
                });
                let rows = rows.collect();
                let mime = "application/vnd.adobe.indesign-idml-package";
                file(doc, "idml", mime, &idml.bytes, rows)
            }
            "exportPaged" => {
                let bytes = export::export_paged(doc).map_err(failed)?;
                file(doc, "paged", "application/zip", &bytes, Vec::new())
            }
            "preflight" => preflight(doc, args),
            other => Err(failed(format!("{other} has no native implementation"))),
        }
    }
}

fn no_objects(object: &Object) -> HostObjectError {
    unknown(format!("this module has no {} objects", object.kind))
}

/// The PDF options a command's arguments give: the engine's own option type,
/// whose range of pages is written `all`, `3` or `2-5`.
fn options(mut args: Map<String, Value>) -> Answer<PdfExportOptions> {
    let within = |name: &str, min: f64, max: f64| {
        let n = args.get(name).and_then(Value::as_f64);
        match n.filter(|n| !(min..=max).contains(n)) {
            Some(n) => Err(invalid(format!("{name} {n} is not {min} to {max}"))),
            None => Ok(()),
        }
    };
    within("marksOffset", 0.0, 72.0)?;
    within("effectDpi", 36.0, 1200.0)?;
    within("jpegQuality", 1.0, 100.0)?;
    for ppi in [
        "downsamplePpi",
        "downsampleAbovePpi",
        "grayDownsamplePpi",
        "grayDownsampleAbovePpi",
        "monoDownsamplePpi",
        "monoDownsampleAbovePpi",
    ] {
        within(ppi, 1.0, 2400.0)?;
    }
    if let Some(bleed) = args.get("bleed").and_then(Value::as_array) {
        let fits = |b: &Value| b.as_f64().is_some_and(|b| (0.0..=432.0).contains(&b));
        if bleed.len() != 4 || !bleed.iter().all(fits) {
            let what = "bleed is [top, inside, bottom, outside], each 0 to 432 pt";
            return Err(invalid(what));
        }
    }
    let pages = args.remove("pages");
    // An empty name is none.
    args.retain(|_, v| v.as_str() != Some(""));
    let mut options: PdfExportOptions =
        serde_json::from_value(Value::Object(args)).map_err(|e| invalid(e.to_string()))?;
    match pages.as_ref().and_then(Value::as_str).map(str::trim) {
        None | Some("") => {}
        Some(all) if all.eq_ignore_ascii_case("all") => {}
        Some(range) => {
            let (from, to) = export::parse_page_range(range).map_err(|e| invalid(e.to_string()))?;
            (options.page_from, options.page_to) = (Some(from), Some(to));
        }
    }
    if options.standard != export::DEFAULT_PDF_STANDARD && options.output_intent.is_none() {
        let standard = &options.standard;
        return Err(invalid(format!(
            "{standard} needs an outputIntentProfile (a registered profile name)"
        )));
    }
    // `true` is the engine's own default, a finished PDF's links kept.
    options.hyperlinks = options.hyperlinks.filter(|on| !on);
    options.rich_black = options.rich_black.filter(|on| *on);
    Ok(options)
}

/// The document as a PDF, and what the writer says of it.
fn pdf(doc: &mut DocSession, args: Map<String, Value>) -> Answer<(Vec<u8>, Vec<Value>)> {
    let options = options(args)?;
    doc.show_web_frames().map_err(failed)?;
    let out = export::export_pdf(doc, options.wire_options()).map_err(failed)?;
    let known = |line: &str| out.findings.iter().any(|f| line.contains(&f.message));
    let findings = out.findings.iter().map(|f| {
        json!({
            "severity": severity(&f.severity),
            "code": f.code,
            "message": f.message,
            "page": f.page_index.map_or(0, |p| p + 1),
        })
    });
    let rest = out.diagnostics.iter().filter(|line| !known(line));
    let rest =
        rest.map(|line| json!({ "severity": "info", "code": "pdf", "message": line, "page": 0 }));
    let rows = findings.chain(rest).collect();
    Ok((out.bytes, rows))
}

fn severity(s: &str) -> &'static str {
    match s {
        "error" => "error",
        "warning" => "warning",
        _ => "info",
    }
}

/// The document's name without the ending of its file.
pub(super) fn stem(doc: &DocSession) -> &str {
    let name = doc.title.as_str();
    let known = [".idml", ".paged", ".pdf"];
    let lower = name.to_ascii_lowercase();
    let cut = known.iter().find(|e| lower.ends_with(**e));
    match name[..name.len() - cut.map_or(0, |e| e.len())].trim() {
        "" => "document",
        name => name,
    }
}

fn file(
    doc: &DocSession,
    extension: &str,
    mime: &str,
    bytes: &[u8],
    diagnostics: Vec<Value>,
) -> Answer<Value> {
    use base64::Engine as _;
    let model = doc.model().map_err(failed)?;
    let name = stem(doc);
    Ok(json!({
        "bytes": base64::engine::general_purpose::STANDARD.encode(bytes),
        "fileName": format!("{name}.{extension}"),
        "mimeType": mime,
        "pageCount": model.page_count(),
        "diagnostics": diagnostics,
    }))
}

/// What the PDF writer reports of the layout, which the preflight judges
/// under its own rules.
const JUDGED: &[&str] = &[
    "overset_text_dropped",
    "image_link_missing",
    "image_decode_failed",
    "image_content_unrenderable",
    "image_drawn_from_preview",
    "footnote_overflow",
    "font_substituted",
];

fn preflight(doc: &mut DocSession, args: Map<String, Value>) -> Answer<Value> {
    let range = options(args.clone())?;
    let reports = paged_preflight::Reports {
        links: crate::links::list(doc).map_err(failed)?,
        fonts: crate::links::fonts(doc).map_err(failed)?,
        links_on_disk: true,
    };
    let model = doc.model().map_err(failed)?;
    let report =
        paged_preflight::preflight(model, &Default::default(), &reports).map_err(failed)?;
    let first = range.page_from.unwrap_or(0) as usize;
    let last = range.page_to.map_or(usize::MAX, |p| p as usize);
    let on_a_page = |page: Option<usize>| page.is_none_or(|p| p > first && p - 1 <= last);
    let mut findings: Vec<Value> = Vec::new();
    for f in report.findings.iter().filter(|f| on_a_page(f.page)) {
        let mut row = json!({
            "severity": f.severity,
            "code": f.rule,
            "message": f.message,
            "page": f.page.unwrap_or(0),
        });
        if let Some(item) = &f.item {
            let id = item.split_once(':').map_or(item.as_str(), |(_, id)| id);
            row["items"] = json!([id]);
        }
        findings.push(row);
    }
    let page_count = model.page_count();
    let (_, of_the_writer) = pdf(doc, args)?;
    let more = of_the_writer.into_iter();
    findings.extend(more.filter(|d| !JUDGED.contains(&d["code"].as_str().unwrap_or_default())));
    let count = |s: &str| findings.iter().filter(|f| f["severity"] == s).count();
    let errors = count("error");
    Ok(json!({
        "ok": errors == 0,
        "pageCount": page_count,
        "errors": errors,
        "warnings": count("warning"),
        "findings": findings,
    }))
}
