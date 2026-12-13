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

//! `paged data batch | bindings | apply`: the command line's door to the
//! bindings a document carries, read and applied by the host
//! (`paged_host::data`, core ADR 1014), which a script reaches as
//! `paged.dataBatch`, `doc.dataBindings()` and `doc.dataApply(options)`
//! (engine ADR 1350). Here: the files, the consented fetch and the printing.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use anyhow::{anyhow, Context, Result};
use paged_host::data::{ApplyRun, Fetch};
use paged_jobs::FetchPolicy;
use serde_json::Value;

use crate::engine::Session;
use crate::export::PdfOptions;
use crate::options::DocumentOptions;

/// The host's fetch for a run's consented origins: the one fetch policy
/// and its client (`paged_jobs::fetch`, engine ADR 1361).
pub fn fetch_factory(origins: &[String]) -> std::result::Result<Box<dyn Fetch>, String> {
    FetchPolicy::from_flags(origins).map(|p| Box::new(p) as Box<dyn Fetch>)
}

/// `paged data batch JOB` (`-` is stdin): the per-document lowered IR.
pub fn batch_job(job: &Path) -> Result<()> {
    use std::io::Read;
    let input = if job == Path::new("-") {
        let mut s = String::new();
        std::io::stdin()
            .read_to_string(&mut s)
            .context("cannot read stdin")?;
        s
    } else {
        std::fs::read_to_string(job).with_context(|| format!("cannot read '{}'", job.display()))?
    };
    let job: Value = serde_json::from_str(&input).map_err(|e| anyhow!("invalid job JSON: {e}"))?;
    let out = paged_host::data::run_batch(job, paged_host::data::clock_day())?;
    eprintln!(
        "generated {} document(s)",
        out["documentCount"]
            .as_u64()
            .or_else(|| out["document_count"].as_u64())
            .unwrap_or(0)
    );
    println!("{}", serde_json::to_string_pretty(&out)?);
    Ok(())
}

/// `paged data bindings DOC`.
pub fn bindings(doc: &Path, assets: &DocumentOptions, json: bool) -> Result<()> {
    let mut session = Session::new();
    assets.open(&mut session, doc)?;
    let out = paged_host::data::bindings(&mut session)?;
    if json {
        println!("{}", serde_json::to_string_pretty(&out)?);
        return Ok(());
    }
    let rows = out["bindings"].as_array().cloned().unwrap_or_default();
    if rows.is_empty() {
        println!(
            "no bindings (no {} label in the document)",
            data_session::labels::DATA_LABEL_KEY
        );
        return Ok(());
    }
    let text = |v: &Value| v.as_str().unwrap_or("-").to_string();
    for r in &rows {
        println!(
            "{}\t{}\t{}\t{}",
            text(&r["id"]),
            text(&r["kind"]),
            text(&r["query"]),
            text(&r["host"])
        );
    }
    for s in out["sources"].as_array().into_iter().flatten() {
        let id = text(&s["id"]);
        let how = match (s["file"].as_str(), s["remote"].as_bool().unwrap_or(false)) {
            (Some(f), _) => format!("--source {id}={f}"),
            (None, true) => format!("--source {id}=<a local copy> (remote)"),
            (None, false) => format!("--source {id}=<file>"),
        };
        eprintln!("source {id}: {how}");
    }
    Ok(())
}

/// A source a run names, read: its id, its file's name and its bytes.
pub type ReadSource = (String, String, Vec<u8>);

/// The sources a run names (`ID=FILE`), read, and the folders their files
/// are in (where an image binding's relative path is read).
pub fn read_sources(specs: &[String]) -> Result<(Vec<ReadSource>, Vec<PathBuf>)> {
    let mut sources = Vec::new();
    let mut dirs = Vec::new();
    for spec in specs {
        let (id, file) = paged_host::data::parse_source(spec)?;
        let bytes = std::fs::read(&file).with_context(|| format!("read {}", file.display()))?;
        if let Some(dir) = file.parent() {
            dirs.push(dir.to_path_buf());
        }
        sources.push((id, file.to_string_lossy().into_owned(), bytes));
    }
    Ok((sources, dirs))
}

/// An image binding's local path, read from disk: absolute as it is, a
/// relative one next to the `--source` files, else from here.
pub fn read_image_beside(
    dirs: &[PathBuf],
    given: &str,
) -> std::result::Result<(Vec<u8>, String), String> {
    let file = Path::new(given);
    let found = if file.is_absolute() {
        Some(file.to_path_buf())
    } else {
        dirs.iter()
            .map(|d| d.join(file))
            .chain(std::iter::once(file.to_path_buf()))
            .find(|p| p.is_file())
    };
    let Some(found) = found.filter(|p| p.is_file()) else {
        return Err(format!(
            "no image file {given} (relative paths are read next to the --source files)"
        ));
    };
    std::fs::read(&found)
        .map(|b| (b, found.display().to_string()))
        .map_err(|e| format!("read {}: {e}", found.display()))
}

/// `--key FIELD=VALUE`, repeated: the key as `DataApplyOptions::key` takes
/// it, each value as text (the apply types it as its field).
fn parse_key(given: &[String]) -> Result<Option<BTreeMap<String, Value>>> {
    if given.is_empty() {
        return Ok(None);
    }
    let mut key = BTreeMap::new();
    for g in given {
        let (field, value) = g
            .split_once('=')
            .filter(|(field, _)| !field.is_empty())
            .ok_or_else(|| anyhow!("--key {g}: give FIELD=VALUE"))?;
        if key
            .insert(field.to_string(), Value::String(value.to_string()))
            .is_some()
        {
            anyhow::bail!("--key names {field} twice");
        }
    }
    Ok(Some(key))
}

/// `paged data apply DOC --source ID=FILE … [--record N] [--key FIELD=VALUE …]
/// [--date YYYY-MM-DD] [--locale TAG] [--allow-origin ORIGIN …] [-o OUT]
/// [--strict]`.
#[allow(clippy::too_many_arguments)]
pub fn apply(
    doc: &Path,
    assets: &DocumentOptions,
    sources: &[String],
    record: Option<usize>,
    keys: &[String],
    date: Option<&str>,
    locale: Option<&str>,
    allow_origins: &[String],
    out: Option<&PathBuf>,
    strict: bool,
    pdf: &PdfOptions,
    json: bool,
) -> Result<()> {
    let origins = FetchPolicy::from_flags(allow_origins).map_err(|e| anyhow!(e))?;
    let key = parse_key(keys)?;
    let mut session = Session::new();
    assets.open(&mut session, doc)?;
    let (given, dirs) = read_sources(sources)?;
    let mut read_image = |given: &str| read_image_beside(&dirs, given);
    let container = !doc
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("idml"));
    let mut report = paged_host::data::apply(
        &mut session,
        &mut ApplyRun {
            record,
            key,
            today: paged_host::data::evaluation_day(date)?,
            locale: locale.map(str::to_string),
            sources: given,
            read_image: &mut read_image,
            fetch: &origins,
            container,
        },
    )?;
    // Engine ADR 1383: the output is released whole or withheld; a strict
    // run withholds it for anything the report lists as gone wrong.
    let problems = paged_host::data::problems(&report);
    let withheld = strict && !problems.is_empty();
    if let Some(dest) = out {
        if !withheld {
            let format = crate::export::format_for(dest)?;
            let bytes = crate::export::export_bytes(&mut session, format, pdf)?;
            crate::export::write_whole(dest, &bytes)?;
        }
    }
    // Only a strict run's report names its disposition: the default report
    // keeps its bytes.
    if strict {
        report["disposition"] = (if withheld { "withheld" } else { "released" }).into();
        report["problems"] = problems.clone().into();
    }
    let failed: Vec<String> = report["failed"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|f| f.as_str().map(str::to_string))
        .collect();
    if json {
        let fields = report.as_object_mut().expect("the report is an object");
        fields.remove("failed");
        let saved = out.filter(|_| !withheld).map(|p| p.display().to_string());
        fields.insert("saved".into(), saved.into());
        println!("{}", serde_json::to_string_pretty(&report)?);
    } else {
        let applied = report["applied"].as_array().cloned().unwrap_or_default();
        for a in &applied {
            let targets: Vec<&str> = a["targets"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            println!(
                "{}\t{}\t{}\t{}",
                a["binding"].as_str().unwrap_or_default(),
                a["outcome"].as_str().unwrap_or_default(),
                targets.join(","),
                a["message"]
                    .as_str()
                    .map(str::to_string)
                    .or_else(|| a.get("value").map(Value::to_string))
                    .unwrap_or_default()
            );
        }
        for q in report["queries"].as_array().into_iter().flatten() {
            eprintln!(
                "query {}: {}",
                q["query"].as_str().unwrap_or("?"),
                q["message"].as_str().unwrap_or("")
            );
        }
        for id in report["missingSources"].as_array().into_iter().flatten() {
            let id = id.as_str().unwrap_or_default();
            eprintln!("source {id}: not given (--source {id}=FILE)");
        }
        if withheld {
            eprintln!(
                "withheld: nothing written to {}",
                out.map_or("--out".into(), |p| p.display().to_string())
            );
        }
        if out.is_none() {
            let written = applied.iter().filter(|a| a["outcome"] == "written").count();
            eprintln!("{written} binding(s) written in the loaded document. Nothing saved — pass -o to write the result.");
        }
    }
    // The report above is complete either way; a binding that failed makes
    // the run a failure, so a script or a build does not take a document
    // with stale content for an applied one.
    if withheld {
        anyhow::bail!("withheld ({}): {}", problems.len(), problems.join("; "));
    }
    if !failed.is_empty() {
        anyhow::bail!("{} binding(s) failed: {}", failed.len(), failed.join("; "));
    }
    Ok(())
}

/// `paged data candidate DOC --source ID=FILE … [--record N] [--key FIELD=VALUE
/// …] [--date YYYY-MM-DD] [--locale TAG] [--allow-origin ORIGIN …] [--png DIR]`
/// (engine ADR 1382).
#[allow(clippy::too_many_arguments)]
pub fn candidate(
    doc: &Path,
    assets: &DocumentOptions,
    sources: &[String],
    record: Option<usize>,
    keys: &[String],
    date: Option<&str>,
    locale: Option<&str>,
    allow_origins: &[String],
    records: Option<&str>,
    png: Option<&Path>,
    json: bool,
) -> Result<()> {
    let origins = FetchPolicy::from_flags(allow_origins).map_err(|e| anyhow!(e))?;
    let key = parse_key(keys)?;
    let mut session = Session::new();
    assets.open(&mut session, doc)?;
    let (given, dirs) = read_sources(sources)?;
    let mut read_image = |given: &str| read_image_beside(&dirs, given);
    let container = !doc
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("idml"));
    let mut run = ApplyRun {
        record,
        key,
        today: paged_host::data::evaluation_day(date)?,
        locale: locale.map(str::to_string),
        sources: given,
        read_image: &mut read_image,
        fetch: &origins,
        container,
    };
    if let Some(spec) = records {
        let report = paged_host::data::check(&session, &mut run, spec)?;
        if json {
            println!("{}", serde_json::to_string_pretty(&report)?);
            return Ok(());
        }
        for r in report["records"].as_array().into_iter().flatten() {
            let n = r["record"].as_u64().unwrap_or_default() + 1;
            let overset = r["overset"].as_array().map_or(0, Vec::len);
            println!(
                "record {n}\t{} error(s), {} warning(s)\t{overset} overset",
                r["errors"], r["warnings"]
            );
        }
        for f in report["findings"].as_array().into_iter().flatten() {
            let at = f["context"]["record"]
                .as_u64()
                .map(|r| format!("record {}", r + 1))
                .unwrap_or_default();
            println!(
                "{}\t{}\t{at}\t{}",
                f["severity"].as_str().unwrap_or_default(),
                f["rule"].as_str().unwrap_or_default(),
                f["message"].as_str().unwrap_or_default()
            );
        }
        println!(
            "checked {} of {} record(s): {} error(s), {} warning(s)",
            report["coverage"]["checked"],
            report["coverage"]["of"],
            report["errors"],
            report["warnings"]
        );
        return Ok(());
    }
    let (report, mut copy) = paged_host::data::candidate(&session, &mut run)?;
    if let Some(dir) = png {
        std::fs::create_dir_all(dir).with_context(|| format!("create {}", dir.display()))?;
        let handle = copy.model()?.handle();
        let opts = paged_host::RenderOptions {
            all: true,
            ..paged_host::RenderOptions::default()
        };
        let dpi = opts.dpi;
        paged_host::render::render_pages(&mut copy, &handle, &opts, dir, |page| {
            if !json {
                crate::render::say_rendered(page, dpi);
            }
        })?;
    }
    if json {
        println!("{}", serde_json::to_string_pretty(&report)?);
        return Ok(());
    }
    let preflight = &report["preflight"];
    println!("pages\t{}", report["pages"]);
    for story in report["overset"].as_array().into_iter().flatten() {
        println!("overset\t{}", story.as_str().unwrap_or_default());
    }
    println!(
        "preflight\t{} error(s), {} warning(s)",
        preflight["errors"], preflight["warnings"]
    );
    println!("digest\t{}", report["digest"]["combined"]);
    for p in paged_host::data::problems(&report["apply"]) {
        eprintln!("{p}");
    }
    Ok(())
}
