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

//! A route's request as a job of paged's (engine ADR 1363).
//!
//! Every field a request sets is one of three things, and the table in
//! `docs/automation/jobs.md` says which:
//!
//! - **mapped**: onto the job's parameters (`pageRange` onto `pages`,
//!   `pdfPreset` onto the preset's PDF options, `recordRange` onto the
//!   merge's records, …). A mapped field the request leaves out takes the
//!   documented default.
//! - **paged's behaviour**: the field states something paged always does
//!   one way (a raster is anti-aliased, a PDF has no thumbnails).
//!   The value that matches is accepted; any other is refused. Left out,
//!   paged does what it does, and the table lists where that differs from
//!   the documented default.
//! - **not applicable**: the field does not concern the requested output
//!   (a PDF's `resolution`), as the description says; it is accepted and
//!   changes nothing.
//!
//! A value paged cannot honour is never dropped: the request is refused
//! (400, `unsupported_option`) naming each field, and each is counted.

use serde_json::{json, Map, Value};

use paged_jobs::spec::{plain_relative, Input, JobSpec, Output};

use crate::schema::*;

/// A field refused, and why.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refusal {
    /// The field's path in the request (`params.quality`).
    pub field: String,
    pub reason: String,
}

/// Why a request does not become a job.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MapError {
    /// The request is wrong: a missing field, a value outside the
    /// documented ones, a path that leaves the working folder.
    Invalid(String),
    /// The request is right and asks for something paged does not do.
    Unsupported(Vec<Refusal>),
}

/// What the adapter keeps with a job to answer its status in the route's
/// shape: it rides the job's `meta`.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Route {
    /// `create-rendition`, `merge-data`, `merge-data-tags`, `remap-links`,
    /// `document-info` or `script`.
    pub kind: String,
    /// The target document, as the request names it.
    #[serde(default)]
    pub document: String,
    /// The tags' filter of a `merge-data-tags` request.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub filter: Vec<String>,
    #[serde(default)]
    pub page_item_ids: bool,
}

/// The key of [`Route`] in a job's `meta`.
pub const META: &str = "idsCloud";

struct Cx {
    refusals: Vec<Refusal>,
}

impl Cx {
    fn refuse(&mut self, field: &str, reason: impl Into<String>) {
        self.refusals.push(Refusal {
            field: field.to_string(),
            reason: reason.into(),
        });
    }

    /// A field paged always does as `paged`.
    fn fixed<T: PartialEq + std::fmt::Debug>(
        &mut self,
        field: &str,
        value: Option<T>,
        paged: T,
        why: &str,
    ) {
        if let Some(v) = value {
            if v != paged {
                self.refuse(field, format!("{v:?} is not offered: {why}"));
            }
        }
    }

    fn present<T>(&mut self, field: &str, value: &Option<T>, why: &str) {
        if value.is_some() {
            self.refuse(field, why.to_string());
        }
    }

    fn done(self) -> Result<(), MapError> {
        if self.refusals.is_empty() {
            Ok(())
        } else {
            Err(MapError::Unsupported(self.refusals))
        }
    }
}

fn invalid(message: impl Into<String>) -> MapError {
    MapError::Invalid(message.into())
}

fn one_of(field: &str, value: &str, allowed: &[&str]) -> Result<(), MapError> {
    if allowed.contains(&value) {
        Ok(())
    } else {
        Err(invalid(format!(
            "{field}: {value:?} is not one of {}",
            allowed.join(", ")
        )))
    }
}

/// A path of the working folder as a request spells it: backslashes are
/// separators, a leading `./` or `/` is dropped.
pub fn rel(field: &str, path: &str) -> Result<String, MapError> {
    let p = path.replace('\\', "/");
    let p = p.trim_start_matches("./").trim_start_matches('/');
    if plain_relative(p) {
        Ok(p.to_string())
    } else {
        Err(invalid(format!(
            "{field}: {path:?} is not a relative path inside the working folder"
        )))
    }
}

/// The most assets, inputs and outputs together, a request names.
pub const MAX_ASSETS: usize = 1000;

/// The inputs and outputs every route has. An input's `storageType` is a
/// hint the fetch does not need (a URL is fetched as a URL); an output's
/// is one of the three the description names.
fn assets(
    assets: &[InputAsset],
    outputs: &[OutputAsset],
) -> Result<(Vec<Input>, Vec<Output>), MapError> {
    if assets.len() + outputs.len() > MAX_ASSETS {
        return Err(invalid(format!(
            "assets and outputs: at most {MAX_ASSETS} together"
        )));
    }
    let mut inputs = Vec::new();
    for (i, a) in assets.iter().enumerate() {
        let path = match &a.destination {
            Some(d) => rel(&format!("assets[{i}].destination"), d)?,
            // No destination: the URL's file name.
            None => {
                let name = a
                    .source
                    .url
                    .split(['?', '#'])
                    .next()
                    .unwrap_or_default()
                    .rsplit('/')
                    .next()
                    .unwrap_or_default();
                rel(&format!("assets[{i}].source.url"), name)?
            }
        };
        if path.starts_with("_script/") || path == "out" || path.starts_with("out/") {
            return Err(invalid(format!(
                "assets[{i}].destination: {path:?} is a folder the server keeps for itself"
            )));
        }
        inputs.push(Input {
            path,
            url: Some(a.source.url.clone()),
            data: None,
            local: None,
        });
    }
    let mut outs = Vec::new();
    for (i, o) in outputs.iter().enumerate() {
        for kind in [&o.destination.storage_type, &o.destination.kind]
            .into_iter()
            .flatten()
        {
            one_of(
                &format!("outputs[{i}].destination.storageType"),
                kind,
                &["Azure", "Dropbox", "AWS"],
            )?;
        }
        outs.push(Output {
            path: rel(&format!("outputs[{i}].source"), &o.source)?,
            url: Some(o.destination.url.clone()),
            local: None,
            content_type: None,
        });
    }
    Ok((inputs, outs))
}

fn has_input(inputs: &[Input], field: &str, path: &str) -> Result<String, MapError> {
    let p = rel(field, path)?;
    if inputs.iter().any(|i| i.path == p) {
        Ok(p)
    } else {
        Err(invalid(format!(
            "{field}: {path:?} is not the destination of any of the request's assets"
        )))
    }
}

/// The file a request's target document is opened from. paged reads IDML,
/// not InDesign's own format (PM-0022 §3): an `.indd` or `.indt` document
/// is read from the IDML `paged ids converter` wrote beside it
/// (`<name>.indd.idml`, then `<stem>.idml`), sent as an asset too, as the
/// scripting adapter's `app.open` does.
fn open_path(cx: &mut Cx, inputs: &[Input], field: &str, path: &str) -> Result<String, MapError> {
    let named = has_input(inputs, field, path)?;
    let lower = named.to_ascii_lowercase();
    if !(lower.ends_with(".indd") || lower.ends_with(".indt")) {
        return Ok(named);
    }
    let stem = &named[..named.len() - 5];
    for idml in [format!("{named}.idml"), format!("{stem}.idml")] {
        if inputs.iter().any(|i| i.path == idml) {
            return Ok(idml);
        }
    }
    cx.refuse(
        field,
        format!(
            "paged reads IDML, not InDesign's own format: convert the document once with \
             `paged ids converter` and send {named}.idml as an asset beside it"
        ),
    );
    Ok(named)
}

/// `generalSettings`, for the documents a job opens: the open options, the
/// relinks of `targetDocument`, and the refusals.
fn general(
    cx: &mut Cx,
    g: Option<&GeneralSettings>,
    inputs: &[Input],
    document: &str,
    logs_allowed: bool,
) -> Result<(Value, Vec<Value>, Option<String>), MapError> {
    let mut open = Map::new();
    let mut links = Vec::new();
    let mut logs = None;
    let Some(g) = g else {
        return Ok((Value::Object(open), links, logs));
    };
    // The cache: paged keeps no input between jobs, so either value
    // fetches the inputs, which is what a job sees either way.
    if let Some(fonts) = &g.fonts {
        if let Some(dirs) = &fonts.fonts_directories {
            let dirs: Vec<String> = dirs
                .iter()
                .map(|d| rel("params.generalSettings.fonts.fontsDirectories", d))
                .collect::<Result<_, _>>()?;
            open.insert("fontFolders".into(), json!(dirs));
        }
        if let Some(s) = &fonts.missing_font_strategy {
            one_of(
                "params.generalSettings.fonts.missingFontStrategy",
                s,
                &["fallback", "fail"],
            )?;
            open.insert("missingFonts".into(), json!(s));
        }
    }
    if let Some(l) = &g.links {
        for (i, r) in l.replace_links.iter().flatten().enumerate() {
            let target = rel(
                &format!("params.generalSettings.links.replaceLinks[{i}].targetDocument"),
                &r.target_document,
            )?;
            if target != document {
                cx.refuse(
                    &format!("params.generalSettings.links.replaceLinks[{i}].targetDocument"),
                    "only the request's target document is opened, so only its links are replaced",
                );
                continue;
            }
            for (k, m) in r.mapping.iter().enumerate() {
                let field = format!("params.generalSettings.links.replaceLinks[{i}].mapping[{k}]");
                let to = has_input(
                    inputs,
                    &format!("{field}.newAssetRelativePath"),
                    &m.new_asset_relative_path,
                )?;
                match (&m.current_uri, m.link_id) {
                    (Some(uri), _) => links.push(json!({ "uri": uri, "to": to })),
                    (None, Some(_)) => cx.refuse(
                        &format!("{field}.linkID"),
                        "paged names a link by its frame, not by InDesign's numeric link id: give currentURI",
                    ),
                    (None, None) => {
                        return Err(invalid(format!("{field}: give currentURI or linkID")))
                    }
                }
            }
        }
    }
    if let Some(a) = &g.app_logs {
        if let Some(path) = &a.logs_relative_path {
            if logs_allowed {
                logs = Some(rel(
                    "params.generalSettings.appLogs.logsRelativePath",
                    path,
                )?);
            } else {
                cx.refuse(
                    "params.generalSettings.appLogs",
                    "only a custom script's run writes an application log",
                );
            }
        }
    }
    Ok((Value::Object(open), links, logs))
}

/// An InDesign PDF preset's settings as paged's PDF options, from the
/// scripting adapter's one table (engine ADR 1359); none without a preset.
fn preset(cx: &mut Cx, field: &str, name: Option<&str>) -> Result<Map<String, Value>, MapError> {
    let Some(name) = name else {
        return Ok(Map::new());
    };
    one_of(
        field,
        name,
        &[
            "High Quality Print",
            "PDF/X-1a:2001",
            "PDF/X-3:2002",
            "PDF/X-4:2008",
            "Press Quality",
            "Smallest File Size",
        ],
    )?;
    match paged_compat_ids_dom::pdf_preset_options(name) {
        Ok(pdf) => Ok(pdf),
        Err(why) => {
            cx.refuse(field, format!("the preset {name:?}: {why}"));
            Ok(Map::new())
        }
    }
}

/// Whether this build's raster export reads the option `key` (engine ADR
/// 1360: the raster options are `RenderOptions`, so an option an older
/// build does not have is refused, not dropped).
fn render_reads(key: &str, value: Value) -> bool {
    paged_jobs::ops::render_options(&json!({ key: value })).is_ok()
}

/// JPEG quality by the documented names.
fn jpeg_quality(q: &str) -> u8 {
    match q {
        "low" => 30,
        "medium" => 60,
        "high" => 80,
        _ => 100,
    }
}

fn base_and_folder(
    document: &str,
    base: Option<&str>,
    folder: Option<&str>,
) -> Result<(String, String), MapError> {
    let stem = {
        let name = document.rsplit('/').next().unwrap_or(document);
        match name.rfind('.') {
            Some(i) if i > 0 => name[..i].to_string(),
            _ => name.to_string(),
        }
    };
    let base = match base {
        Some(b) if !b.is_empty() => {
            if b.contains(['/', '\\']) {
                return Err(invalid("params.outputFileBaseString: a name, not a path"));
            }
            b.to_string()
        }
        _ => stem,
    };
    let folder = match folder {
        Some(f) if !f.trim_matches(['/', '\\']).is_empty() => {
            format!("{}/", rel("params.outputFolderPath", f)?)
        }
        _ => String::new(),
    };
    Ok((base, folder))
}

fn spec(
    operation: &str,
    inputs: Vec<Input>,
    params: Value,
    outputs: Vec<Output>,
    route: Route,
) -> JobSpec {
    JobSpec {
        operation: operation.into(),
        inputs,
        params,
        outputs,
        meta: json!({ META: route }),
        request_id: None,
    }
}

/// `POST /v3/create-rendition`.
pub fn rendition(req: &JobRequest<RenditionParams>) -> Result<JobSpec, MapError> {
    let p = &req.params;
    let mut cx = Cx {
        refusals: Vec::new(),
    };
    let (inputs, outputs) = assets(&req.assets, &req.outputs)?;
    if p.target_documents.len() != 1 {
        return Err(invalid("params.targetDocuments: exactly one document"));
    }
    let named = has_input(&inputs, "params.targetDocuments[0]", &p.target_documents[0])?;
    let document = open_path(&mut cx, &inputs, "params.targetDocuments[0]", &named)?;
    let media = p.output_media_type.as_str();
    one_of(
        "params.outputMediaType",
        media,
        &["image/jpeg", "image/png", "application/pdf"],
    )?;
    if let Some(r) = p.resolution {
        if !(1..=2400).contains(&r) {
            return Err(invalid("params.resolution: 1 to 2400"));
        }
    }
    for (field, value, allowed) in [
        (
            "params.quality",
            &p.quality,
            &["low", "medium", "high", "maximum"][..],
        ),
        (
            "params.renderingStyle",
            &p.rendering_style,
            &["baseline_encoding", "progressive_encoding"][..],
        ),
        (
            "params.colorSpace",
            &p.color_space,
            &["rgb", "cmyk", "gray"][..],
        ),
        (
            "params.includeInteractiveElements",
            &p.include_interactive_elements,
            &["do_not_include", "appearance_only"][..],
        ),
        (
            "params.exportWhichLayers",
            &p.export_which_layers,
            &[
                "export_all_layers",
                "export_visible_layers",
                "export_visible_printable_layers",
            ][..],
        ),
    ] {
        if let Some(v) = value {
            one_of(field, v, allowed)?;
        }
    }
    let (open, links, _) = general(&mut cx, p.general_settings.as_ref(), &inputs, &named, false)?;
    let (base, folder) = base_and_folder(
        &named,
        p.output_file_base_string.as_deref(),
        p.output_folder_path.as_deref(),
    )?;
    let pages = p
        .page_range
        .clone()
        .filter(|r| !r.eq_ignore_ascii_case("all"));
    let mut params = json!({
        "document": document,
        "pages": pages,
        "open": open,
        "relink": links,
        "numbering": "sequence",
    });
    if media == "application/pdf" {
        let mut pdf = preset(&mut cx, "params.pdfPreset", p.pdf_preset.as_deref())?;
        cx.present(
            "params.jobOptionsFile",
            &p.job_options_file,
            "the cloud routes read no .joboptions file yet: name a pdfPreset",
        );
        cx.present(
            "params.colorSettingsFile",
            &p.color_settings_file,
            "paged reads no colour settings file",
        );
        cx.fixed(
            "params.exportingSpread",
            p.exporting_spread,
            false,
            "a PDF of paged's has one page per page",
        );
        cx.fixed(
            "params.optimizeForFastWebView",
            p.optimize_for_fast_web_view,
            false,
            "paged does not linearise a PDF",
        );
        cx.fixed(
            "params.embedPageThumbnails",
            p.embed_page_thumbnails,
            false,
            "paged writes no page thumbnails",
        );
        cx.fixed(
            "params.exportNonprintingObjects",
            p.export_nonprinting_objects,
            false,
            "paged does not export non-printing objects",
        );
        cx.fixed(
            "params.exportGuidesAndGrids",
            p.export_guides_and_grids,
            false,
            "paged does not export guides and grids",
        );
        cx.fixed(
            "params.simulateOverprint",
            p.simulate_overprint,
            false,
            "paged's PDF keeps overprint as attributes",
        );
        cx.fixed(
            "params.includeInteractiveElements",
            p.include_interactive_elements.as_deref(),
            "do_not_include",
            "paged exports no interactive elements",
        );
        cx.fixed(
            "params.exportWhichLayers",
            p.export_which_layers.as_deref(),
            "export_visible_printable_layers",
            "paged draws the visible, printable layers",
        );
        // The request's own fields over the preset's (engine ADR 1355 gives
        // paged's PDF a bleed of its own and hyperlinks to leave out).
        pdf.insert("tagged".into(), json!(p.create_tagged_pdf.unwrap_or(true)));
        pdf.insert(
            "bookmarks".into(),
            json!(p.include_bookmarks.unwrap_or(false)),
        );
        if let Some(on) = p.include_hyperlinks {
            pdf.insert("hyperlinks".into(), json!(on));
        }
        match p.use_document_bleeds {
            Some(true) => {
                pdf.remove("bleed");
            }
            Some(false) => {
                pdf.entry("bleed")
                    .or_insert_with(|| json!([0.0, 0.0, 0.0, 0.0]));
            }
            None => {}
        }
        params["format"] = json!("pdf");
        params["pdf"] = Value::Object(pdf);
        params["separate"] = json!(p.create_separate_files.unwrap_or(false));
        params["to"] = json!(format!("{folder}{base}.pdf"));
    } else {
        let jpeg = media == "image/jpeg";
        let mut render = Map::new();
        if let Some(r) = p.resolution {
            render.insert("dpi".into(), json!(r));
        } else {
            render.insert("dpi".into(), json!(72));
        }
        if jpeg {
            if !render_reads("format", json!("jpeg")) {
                cx.refuse(
                    "params.outputMediaType",
                    "this build of paged writes no JPEG: ask for image/png",
                );
            }
            render.insert("format".into(), json!("jpeg"));
            let q = p.quality.as_deref().unwrap_or("medium");
            if render_reads("quality", json!(60)) {
                render.insert("quality".into(), json!(jpeg_quality(q)));
            }
            cx.fixed(
                "params.renderingStyle",
                p.rendering_style.as_deref(),
                "baseline_encoding",
                "paged writes baseline JPEG",
            );
        }
        match p.color_space.as_deref() {
            Some("gray") if render_reads("colorSpace", json!("gray")) => {
                render.insert("colorSpace".into(), json!("gray"));
            }
            Some("gray") => cx.refuse("params.colorSpace", "this build renders RGB only"),
            Some("cmyk") => cx.refuse("params.colorSpace", "paged renders RGB or gray images"),
            _ => {}
        }
        cx.fixed(
            "params.embedColorProfile",
            p.embed_color_profile,
            false,
            "paged writes no colour profile into an image",
        );
        cx.fixed(
            "params.antiAlias",
            p.anti_alias,
            true,
            "paged's rasteriser always smooths",
        );
        cx.fixed(
            "params.simulateOverprint",
            p.simulate_overprint,
            false,
            "paged's raster export does not simulate overprint",
        );
        for (field, key, value) in [
            ("params.exportingSpread", "spreads", p.exporting_spread),
            ("params.useDocumentBleeds", "bleed", p.use_document_bleeds),
            (
                "params.transparentBackground",
                "transparent",
                p.transparent_background.filter(|_| !jpeg),
            ),
        ] {
            if value == Some(true) {
                if render_reads(key, json!(true)) {
                    render.insert(key.into(), json!(true));
                } else {
                    cx.refuse(field, "this build's raster export does not offer it");
                }
            }
        }
        params["format"] = json!(if jpeg { "jpeg" } else { "png" });
        params["render"] = Value::Object(render);
        let ext = if jpeg { "jpg" } else { "png" };
        params["to"] = json!(format!("{folder}{base}.{ext}"));
    }
    cx.done()?;
    Ok(spec(
        "export",
        inputs,
        params,
        outputs,
        Route {
            kind: "create-rendition".into(),
            document: p.target_documents[0].clone(),
            ..Route::default()
        },
    ))
}

fn spacing(field: &str, s: &Option<String>) -> Result<Option<f64>, MapError> {
    let Some(s) = s else { return Ok(None) };
    let t = s.trim().trim_end_matches("pt").trim();
    t.parse::<f64>()
        .ok()
        .filter(|v| v.is_finite() && *v >= 0.0)
        .map(Some)
        .ok_or_else(|| invalid(format!("{field}: {s:?} is not a length in points")))
}

/// `POST /v3/merge-data` (`v4` false) and `POST /v4/merge-data`.
pub fn merge(req: &JobRequest<MergeParams>, v4: bool) -> Result<JobSpec, MapError> {
    let p = &req.params;
    let mut cx = Cx {
        refusals: Vec::new(),
    };
    if !v4 {
        if let Some(f) = p.v4_fields().first() {
            return Err(invalid(format!(
                "params.{f}: not a field of /v3/merge-data (it is /v4/merge-data's)"
            )));
        }
    }
    let (inputs, outputs) = assets(&req.assets, &req.outputs)?;
    let named = has_input(&inputs, "params.targetDocument", &p.target_document)?;
    let document = open_path(&mut cx, &inputs, "params.targetDocument", &named)?;
    let source = has_input(&inputs, "params.dataSource", &p.data_source)?;
    let media = p
        .output_media_type
        .as_deref()
        .unwrap_or("application/x-indesign");
    one_of(
        "params.outputMediaType",
        media,
        &[
            "image/jpeg",
            "image/png",
            "application/pdf",
            "application/x-indesign",
        ],
    )?;
    let (open, links, _) = general(&mut cx, p.general_settings.as_ref(), &inputs, &named, false)?;
    let mut options = Map::new();
    if let Some(r) = p
        .record_range
        .as_deref()
        .filter(|r| !r.eq_ignore_ascii_case("all"))
    {
        options.insert("records".into(), json!(r));
    }
    if p.allow_multiple_records_per_page == Some(true) {
        options.insert("recordsPerPage".into(), json!("multiple"));
    }
    if let Some(m) = &p.multiple_record_layout_options {
        if let Some(a) = &m.arrange_by {
            one_of(
                "params.multipleRecordLayoutOptions.arrangeBy",
                a,
                &["rows_first", "columns_first"],
            )?;
            options.insert(
                "arrange".into(),
                json!(if a == "rows_first" { "rows" } else { "columns" }),
            );
        }
        for (field, value) in [
            ("topMargin", &m.top_margin),
            ("bottomMargin", &m.bottom_margin),
            ("leftMargin", &m.left_margin),
            ("rightMargin", &m.right_margin),
        ] {
            cx.present(
                &format!("params.multipleRecordLayoutOptions.{field}"),
                value,
                "paged lays records out in the template page's margins",
            );
        }
        if let Some(v) = spacing(
            "params.multipleRecordLayoutOptions.columnSpacing",
            &m.column_spacing,
        )? {
            options.insert("columnSpacing".into(), json!(v));
        }
        if let Some(v) = spacing(
            "params.multipleRecordLayoutOptions.rowSpacing",
            &m.row_spacing,
        )? {
            options.insert("rowSpacing".into(), json!(v));
        }
    }
    if let Some(i) = &p.image_placement_options {
        if let Some(f) = &i.fitting_option {
            one_of(
                "params.imagePlacementOptions.fittingOption",
                f,
                &[
                    "content_aware_fit",
                    "fill_proportional",
                    "fit_content_to_frame",
                    "fit_frame_to_content",
                    "honor_existing_style",
                    "preserve_sizes",
                    "proportional",
                ],
            )?;
            match f.as_str() {
                "proportional" => {}
                "fill_proportional" => {
                    options.insert("fit".into(), json!("FillProportionally"));
                }
                "fit_content_to_frame" => {
                    options.insert("fit".into(), json!("ContentToFrame"));
                }
                other => cx.refuse(
                    "params.imagePlacementOptions.fittingOption",
                    format!("paged's merge does not fit images {other:?}"),
                ),
            }
        }
        cx.fixed(
            "params.imagePlacementOptions.centerImage",
            i.center_image,
            false,
            "paged fits merged images as fittingOption says",
        );
        cx.fixed(
            "params.imagePlacementOptions.linkImages",
            i.link_images,
            false,
            "a merged image is placed as the merge reads it",
        );
    }
    cx.present(
        "params.hyphenationSettings",
        &p.hyphenation_settings,
        "paged's merge keeps the template's hyphenation",
    );
    cx.present(
        "params.pagesPerDocument",
        &p.pages_per_document,
        "paged's merge writes one document",
    );
    if p.remove_blank_lines == Some(true) {
        options.insert("removeBlankLines".into(), json!(true));
    }
    cx.fixed(
        "params.convertUrlToHyperlink",
        p.convert_url_to_hyperlink,
        false,
        "paged's merge sets a URL as text",
    );
    cx.present(
        "params.rulesFile",
        &p.rules_file,
        "paged's merge reads no rules file",
    );
    if let Some(c) = &p.copyfitting_settings {
        if c.get("enabled") != Some(&json!(false)) {
            cx.refuse(
                "params.copyfittingSettings",
                "paged's merge does not copyfit",
            );
        }
    }
    cx.present(
        "params.recordsPerFile",
        &p.records_per_file,
        "paged's merge writes one document",
    );
    cx.fixed(
        "params.presignedUrlsInDataSource",
        p.presigned_urls_in_data_source,
        false,
        "paged's merge reads images from the working folder",
    );
    cx.present(
        "params.outputCompressMediaType",
        &p.output_compress_media_type,
        "paged does not zip a merge's output",
    );
    cx.present(
        "params.outputCompressName",
        &p.output_compress_name,
        "paged does not zip a merge's output",
    );
    let (base, folder) = base_and_folder(
        &named,
        p.output_file_base_string.as_deref(),
        p.output_folder_path.as_deref(),
    )?;
    // The first range's folder, as the basic merge names it.
    let folder = if v4 {
        folder
    } else {
        format!("{folder}range1/")
    };
    let mut params = json!({
        "document": document,
        "source": source,
        "options": options,
        "open": open,
        "relink": links,
        "numbering": "sequence",
    });
    let export = p.export_settings.clone().unwrap_or(ExportSettings {
        job_options_file: None,
        pdf_preset: None,
        quality: None,
        link_images: None,
    });
    if let Some(q) = &export.quality {
        one_of(
            "params.exportSettings.quality",
            q,
            &["low", "medium", "high", "maximum"],
        )?;
    }
    cx.present(
        "params.exportSettings.jobOptionsFile",
        &export.job_options_file,
        "the cloud routes read no .joboptions file yet: name a pdfPreset",
    );
    cx.fixed(
        "params.exportSettings.linkImages",
        export.link_images,
        false,
        "a merged image is placed as the merge reads it",
    );
    match media {
        "application/x-indesign" => {
            // An InDesign document's name holding paged's document
            // (PM-0022 §3).
            params["format"] = json!("paged");
            params["to"] = json!(format!("{folder}{base}.indd"));
        }
        "application/pdf" => {
            let pdf = preset(
                &mut cx,
                "params.exportSettings.pdfPreset",
                export.pdf_preset.as_deref(),
            )?;
            params["format"] = json!("pdf");
            if !pdf.is_empty() {
                params["pdf"] = Value::Object(pdf);
            }
            params["to"] = json!(format!("{folder}{base}.pdf"));
        }
        _ => {
            let jpeg = media == "image/jpeg";
            let mut render = Map::new();
            if jpeg {
                if !render_reads("format", json!("jpeg")) {
                    cx.refuse(
                        "params.outputMediaType",
                        "this build of paged writes no JPEG: ask for image/png",
                    );
                }
                render.insert("format".into(), json!("jpeg"));
                if render_reads("quality", json!(60)) {
                    render.insert(
                        "quality".into(),
                        json!(jpeg_quality(export.quality.as_deref().unwrap_or("medium"))),
                    );
                }
            }
            params["format"] = json!(if jpeg { "jpeg" } else { "png" });
            params["render"] = Value::Object(render);
            params["to"] = json!(format!(
                "{folder}{base}.{}",
                if jpeg { "jpg" } else { "png" }
            ));
        }
    }
    cx.done()?;
    Ok(spec(
        "dataMerge",
        inputs,
        params,
        outputs,
        Route {
            kind: "merge-data".into(),
            document: p.target_document.clone(),
            ..Route::default()
        },
    ))
}

/// `POST /v3/merge-data-tags`.
pub fn merge_tags(req: &JobRequest<MergeTagsParams>) -> Result<JobSpec, MapError> {
    let p = &req.params;
    let mut cx = Cx {
        refusals: Vec::new(),
    };
    let (inputs, outputs) = assets(&req.assets, &req.outputs)?;
    let named = has_input(&inputs, "params.targetDocument", &p.target_document)?;
    let document = open_path(&mut cx, &inputs, "params.targetDocument", &named)?;
    let filter = p.filter.clone().unwrap_or_else(|| vec!["all".into()]);
    for f in &filter {
        one_of("params.filter", f, &["all", "text", "image", "qr"])?;
        if f == "qr" {
            cx.refuse("params.filter", "paged's merge has no QR code fields");
        }
    }
    cx.present(
        "params.dataSource",
        &p.data_source,
        "paged reads the tags from the document alone",
    );
    let (open, _, _) = general(&mut cx, p.general_settings.as_ref(), &inputs, &named, false)?;
    cx.done()?;
    Ok(spec(
        "info",
        inputs,
        json!({ "document": document, "pages": false, "fields": true, "open": open }),
        outputs,
        Route {
            kind: "merge-data-tags".into(),
            document: p.target_document.clone(),
            filter,
            page_item_ids: p.include_page_item_identifiers.unwrap_or(false),
        },
    ))
}

/// `POST /v3/document-info`.
pub fn document_info(req: &JobRequest<DocumentInfoParams>) -> Result<JobSpec, MapError> {
    let p = &req.params;
    let mut cx = Cx {
        refusals: Vec::new(),
    };
    let (inputs, outputs) = assets(&req.assets, &req.outputs)?;
    let named = has_input(&inputs, "params.targetDocument", &p.target_document)?;
    let document = open_path(&mut cx, &inputs, "params.targetDocument", &named)?;
    let on =
        |e: &Option<Enabled>, default: bool| e.as_ref().and_then(|e| e.enabled).unwrap_or(default);
    if on(&p.page_item_info, false) {
        cx.refuse(
            "params.pageItemInfo",
            "paged does not report page items here yet",
        );
    }
    if on(&p.text_story_info, false) {
        cx.refuse(
            "params.textStoryInfo",
            "paged does not report stories here yet",
        );
    }
    let (open, _, _) = general(&mut cx, p.general_settings.as_ref(), &inputs, &named, false)?;
    cx.done()?;
    Ok(spec(
        "info",
        inputs,
        json!({
            "document": document,
            "pages": on(&p.page_info, true),
            "links": on(&p.link_info, false),
            "fonts": on(&p.font_info, false),
            "open": open,
        }),
        outputs,
        Route {
            kind: "document-info".into(),
            document: p.target_document.clone(),
            ..Route::default()
        },
    ))
}

/// `POST /v3/remap-links`.
pub fn remap_links(req: &JobRequest<RemapLinksParams>) -> Result<JobSpec, MapError> {
    let p = &req.params;
    let mut cx = Cx {
        refusals: Vec::new(),
    };
    let (inputs, outputs) = assets(&req.assets, &req.outputs)?;
    if p.target_document.is_empty() || p.data_source.is_empty() {
        return Err(invalid(
            "params.targetDocument and params.dataSource: at least one each",
        ));
    }
    if p.target_document.len() > 1 {
        cx.refuse(
            "params.targetDocument",
            "paged remaps one document a request",
        );
    }
    let named = has_input(&inputs, "params.targetDocument[0]", &p.target_document[0])?;
    let document = open_path(&mut cx, &inputs, "params.targetDocument[0]", &named)?;
    let mut links = Vec::new();
    for (i, entry) in p.data_source.iter().enumerate() {
        let field = format!("params.dataSource[{i}].destinationURI");
        let local = rel(&field, &entry.destination_uri)
            .ok()
            .filter(|d| inputs.iter().any(|i| &i.path == d));
        match local {
            Some(to) => links.push(json!({ "uri": entry.source_uri, "to": to })),
            None => cx.refuse(
                &field,
                "paged links to a file of the request's assets, not to a remote asset URI",
            ),
        }
    }
    let (open, _, _) = general(&mut cx, p.general_settings.as_ref(), &inputs, &named, false)?;
    cx.done()?;
    // The document is saved in place: under the name the request gave it,
    // an InDesign document's name holding paged's document (PM-0022 §3).
    let format = if named.to_ascii_lowercase().ends_with(".idml") {
        "idml"
    } else {
        "paged"
    };
    Ok(spec(
        "relink",
        inputs,
        json!({
            "document": document,
            "relink": links,
            "open": open,
            "format": format,
            "to": named,
        }),
        outputs,
        Route {
            kind: "remap-links".into(),
            document: p.target_document[0].clone(),
            ..Route::default()
        },
    ))
}

/// A registered custom script's run: the bundle's files under `_script/`,
/// its entry point run by the capability runner.
pub fn script(
    req: &ScriptJobRequest,
    bundle: &[(String, Vec<u8>)],
    entry: &EntryPoint,
    capability: &str,
) -> Result<JobSpec, MapError> {
    use base64::Engine as _;
    let mut cx = Cx {
        refusals: Vec::new(),
    };
    let (mut inputs, outputs) = assets(&req.assets, &req.outputs)?;
    let assets: Vec<Value> = inputs.iter().map(|i| json!({ "path": i.path })).collect();
    let logs = match req.params.get("generalSettings") {
        Some(g) => {
            let g: GeneralSettings = serde_json::from_value(g.clone())
                .map_err(|e| invalid(format!("params.generalSettings: {e}")))?;
            let (_, _, logs) = general(&mut cx, Some(&g), &inputs, "", true)?;
            logs
        }
        None => None,
    };
    for (path, bytes) in bundle {
        inputs.push(Input {
            path: format!("_script/{path}"),
            url: None,
            data: Some(base64::engine::general_purpose::STANDARD.encode(bytes)),
            local: None,
        });
    }
    cx.done()?;
    Ok(spec(
        "script",
        inputs,
        json!({
            "runner": crate::runner::CAPABILITY,
            "script": format!("_script/{}", entry.path),
            "args": { "assets": assets, "params": req.params },
            "options": { "language": entry.language, "logs": logs },
        }),
        outputs,
        Route {
            kind: "script".into(),
            document: capability.to_string(),
            ..Route::default()
        },
    ))
}
