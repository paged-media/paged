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

//! `paged data merge` (engine ADR 1350): the document's record template
//! filled once per record of a data source, through the host's merge
//! (`DocumentHost::data_merge`), which a script reaches as
//! `doc.dataMerge(path)`.
//! The flags fill `DataMergeOptions`, the type a script's option object
//! deserialises into.

use std::path::Path;

use anyhow::{anyhow, Context as _, Result};
use paged_host_api::DataMergeOptions;
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::export::{export_bytes, format_for, PdfOptions};
use crate::options::DocumentOptions;

/// The flags of a merge: `DataMergeOptions`, each by its own name.
#[derive(Debug, Clone, Default, clap::Args)]
pub struct MergeFlags {
    /// `single` (default): one record per page; `multiple`: as many as the
    /// margin box holds.
    #[arg(long = "per-page", value_name = "single|multiple")]
    pub per_page: Option<String>,
    /// Multiple records: `rows` (default) or `columns` first.
    #[arg(long, value_name = "rows|columns")]
    pub arrange: Option<String>,
    /// Multiple records: the space between rows, in points.
    #[arg(long = "row-spacing", value_name = "PT")]
    pub row_spacing: Option<f64>,
    /// Multiple records: the space between columns, in points.
    #[arg(long = "column-spacing", value_name = "PT")]
    pub column_spacing: Option<f64>,
    /// Remove Blank Lines for Empty Fields.
    #[arg(long = "remove-blank-lines")]
    pub remove_blank_lines: bool,
    /// The records to merge: one number or a range list (`1-3, 7`),
    /// 1-based. Default all.
    #[arg(long, value_name = "SELECTION")]
    pub records: Option<String>,
    /// Keep the template page and merge onto new pages after it.
    #[arg(long = "keep-template")]
    pub keep_template: bool,
    /// The template page: its id or 1-based number. Default the first.
    #[arg(long, value_name = "PAGE")]
    pub page: Option<String>,
    /// How image fields fit their frames (an IDML fitting; default
    /// `Proportionally`).
    #[arg(long, value_name = "FITTING")]
    pub fit: Option<String>,
    /// A frame that is an image placeholder beyond the document's own,
    /// repeatable: `--image-field u12=photo`.
    #[arg(long = "image-field", value_name = "FRAME=FIELD")]
    pub image_fields: Vec<String>,
    /// The data source's delimiter (default by its extension).
    #[arg(long, value_name = "comma|tab")]
    pub delimiter: Option<String>,
    /// The data source's encoding (default: a byte-order mark, else UTF-8,
    /// else Windows-1252).
    #[arg(long, value_name = "auto|utf8|utf16le|utf16be|windows1252|macRoman")]
    pub encoding: Option<String>,
}

/// A flag's word as the option type spells it.
fn word<T: DeserializeOwned>(flag: &str, value: &str) -> Result<T> {
    serde_json::from_value(Value::String(value.to_string()))
        .map_err(|e| anyhow!("--{flag} {value:?}: {e}"))
}

impl MergeFlags {
    /// The options the flags say.
    pub fn options(&self) -> Result<DataMergeOptions> {
        let mut o = DataMergeOptions::default();
        if let Some(v) = &self.per_page {
            o.records_per_page = word("per-page", v)?;
        }
        if let Some(v) = &self.arrange {
            o.arrange = word("arrange", v)?;
        }
        o.row_spacing = self.row_spacing.unwrap_or(0.0);
        o.column_spacing = self.column_spacing.unwrap_or(0.0);
        o.remove_blank_lines = self.remove_blank_lines;
        o.records = self.records.clone();
        if self.keep_template {
            o.template = paged_merge::TemplateUse::Keep;
        }
        o.page = self.page.clone();
        o.fit = self.fit.clone();
        for spec in &self.image_fields {
            let (frame, field) = spec
                .split_once('=')
                .ok_or_else(|| anyhow!("--image-field wants FRAME=FIELD, got {spec:?}"))?;
            o.image_fields.insert(frame.to_string(), field.to_string());
        }
        if let Some(v) = &self.delimiter {
            o.delimiter = Some(word("delimiter", v)?);
        }
        if let Some(v) = &self.encoding {
            o.encoding = word("encoding", v)?;
        }
        Ok(o)
    }
}

/// `paged data merge <doc> --source <file> -o <out>`: on the application
/// host, the file system its sandbox (`/` the root), through the host's
/// merge — the one a script's `doc.dataMerge(path)` runs.
pub fn run(
    doc: &Path,
    source: &Path,
    out: &Path,
    flags: &MergeFlags,
    json_out: bool,
    pdf: &PdfOptions,
    assets: &DocumentOptions,
) -> Result<()> {
    use paged_host::{App, AppOptions, ConsoleSink, Mount, NoticeSink};
    use paged_host_api::{DocumentHost, VPath};
    let format = format_for(out)?;
    let options = flags.options()?;
    let source =
        std::path::absolute(source).with_context(|| format!("resolve {}", source.display()))?;
    let root = source
        .ancestors()
        .last()
        .map(Path::to_path_buf)
        .unwrap_or_default();
    let within = source
        .strip_prefix(&root)
        .unwrap_or(&source)
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/");
    let source_path = VPath::parse(&format!("/{within}"))
        .map_err(|e| anyhow!("{}: {}", source.display(), e.message))?;
    let mut app = App::new(AppOptions {
        mounts: vec![Mount {
            at: VPath::root(),
            dir: root,
            writable: false,
        }],
        assets: assets.host(),
        notices: NoticeSink::Stderr,
        console: ConsoleSink::Keep,
        profiles: Vec::new(),
    });
    let handle = app.open_file(doc, &paged_host::OpenOptions::default())?;
    let report = app
        .data_merge(handle, &source_path, &options)
        .map_err(paged_host::app::host_error)?;
    let report: paged_merge::MergeReport = serde_json::from_value(report)?;
    let written = export_bytes(app.session(handle)?, format, pdf)?;
    std::fs::write(out, &written).with_context(|| format!("write {}", out.display()))?;
    if json_out {
        println!("{}", serde_json::to_string_pretty(&report)?);
    } else {
        println!(
            "{} — {format}, {} bytes: {} record(s) on {} page(s)",
            out.display(),
            written.len(),
            report.records.len(),
            report.pages.len()
        );
        if !report.overset.is_empty() {
            let numbers: Vec<String> = report
                .overset
                .iter()
                .filter_map(|r| report.records.get(*r))
                .map(|r| r.number.to_string())
                .collect();
            println!("overset: record(s) {}", numbers.join(", "));
        }
        for d in report.diagnostics.iter().filter(|d| !d.contains("overset")) {
            eprintln!("note: {d}");
        }
    }
    Ok(())
}
