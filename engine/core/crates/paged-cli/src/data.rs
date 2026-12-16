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
use paged_host::data::{ApplyRun, Fetch, Proof, RunSource};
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

/// The sources a run names (`ID=FILE`), read, and the folders their files
/// are in (where an image binding's relative path is read).
pub fn read_sources(specs: &[String]) -> Result<(Vec<RunSource>, Vec<PathBuf>)> {
    let mut sources = Vec::new();
    let mut dirs = Vec::new();
    for spec in specs {
        let (id, file) = paged_host::data::parse_source(spec)?;
        let bytes = std::fs::read(&file).with_context(|| format!("read {}", file.display()))?;
        if let Some(dir) = file.parent() {
            dirs.push(dir.to_path_buf());
        }
        sources.push(RunSource::given(
            id,
            file.to_string_lossy().into_owned(),
            bytes,
        ));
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

/// `paged data publish`'s arguments.
pub struct PublishArgs<'a> {
    pub sources: &'a [String],
    pub record: Option<usize>,
    pub keys: &'a [String],
    pub date: Option<&'a str>,
    pub locale: Option<&'a str>,
    pub allow_origins: &'a [String],
    pub proof: Option<&'a Path>,
    pub approved: bool,
    pub out: &'a Path,
    pub manifest: Option<&'a Path>,
}

/// `paged data publish DOC [--source ID=FILE]… [--record N | --key FIELD=VALUE]
/// [--proof PROOF.json | --approved] -o OUT [--manifest FILE]` (engine ADR 1386).
pub fn publish(
    doc: &Path,
    assets: &DocumentOptions,
    a: &PublishArgs<'_>,
    pdf: &PdfOptions,
    json: bool,
) -> Result<()> {
    let origins = FetchPolicy::from_flags(a.allow_origins).map_err(|e| anyhow!(e))?;
    let key = parse_key(a.keys)?;
    let proof_bytes = match a.proof {
        Some(p) => Some(std::fs::read(p).with_context(|| format!("read {}", p.display()))?),
        None => None,
    };
    let proof: Option<Value> = match &proof_bytes {
        Some(b) => Some(serde_json::from_slice(b).context("the proof is not a candidate's JSON")?),
        None => None,
    };
    let format = crate::export::format_for(a.out)?;
    let mut session = Session::new();
    assets.open(&mut session, doc)?;
    let (given, dirs) = read_sources(a.sources)?;
    let mut read_image = |given: &str| read_image_beside(&dirs, given);
    let container = !doc
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("idml"));
    let today = paged_host::data::evaluation_day(a.date)?;
    let mut report = paged_host::data::publish(
        &mut session,
        &mut ApplyRun {
            record: a.record,
            key,
            today,
            locale: a.locale.map(str::to_string),
            sources: given,
            read_image: &mut read_image,
            fetch: &origins,
            container,
        },
        match &proof {
            Some(value) => Some(Proof::Candidate(value)),
            None => a.approved.then_some(Proof::Signed {
                dated: a.date.is_some(),
            }),
        },
    )?;
    let released = report["disposition"] == "released";
    if released {
        // The output whole, then read back: the manifest names what is
        // there, and comes last, so a consumer that sees it sees the output.
        let bytes = crate::export::export_bytes(&mut session, format, pdf)?;
        crate::export::write_whole(a.out, &bytes)?;
        let written = std::fs::read(a.out).with_context(|| format!("read {}", a.out.display()))?;
        let manifest_path = a.manifest.map(Path::to_path_buf).unwrap_or_else(|| {
            let mut name = a.out.as_os_str().to_owned();
            name.push(".manifest.json");
            PathBuf::from(name)
        });
        if let Some(b) = &proof_bytes {
            report["proofSha256"] = paged_host::data::sha256_hex(b).into();
        }
        let name = a
            .out
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let manifest = paged_host::data::manifest(&report, &name, &written, crate::VERSION);
        crate::export::write_whole(&manifest_path, &serde_json::to_vec_pretty(&manifest)?)?;
        report["saved"] = a.out.display().to_string().into();
        report["manifest"] = manifest_path.display().to_string().into();
    }
    if json {
        println!("{}", serde_json::to_string_pretty(&report)?);
    } else {
        println!(
            "{}\t{} page(s)\t{} error(s), {} warning(s)",
            report["disposition"].as_str().unwrap_or_default(),
            report["candidate"]["pages"],
            report["candidate"]["preflight"]["errors"],
            report["candidate"]["preflight"]["warnings"]
        );
        for r in report["reasons"].as_array().into_iter().flatten() {
            eprintln!("{}", r.as_str().unwrap_or_default());
        }
        if released {
            println!(
                "{}\n{}",
                report["saved"].as_str().unwrap_or_default(),
                report["manifest"].as_str().unwrap_or_default()
            );
        }
    }
    if !released {
        let reasons = report["reasons"].as_array().map_or(0, Vec::len);
        anyhow::bail!(
            "withheld ({reasons} reason(s)): nothing written to {}",
            a.out.display()
        );
    }
    Ok(())
}

/// `paged data compose`'s arguments.
pub struct ComposeArgs<'a> {
    pub group: Option<&'a str>,
    pub page: Option<&'a str>,
    pub query: Option<&'a str>,
    pub fields: &'a [String],
    pub by: &'a [String],
    pub columns: Option<u32>,
    pub column_gap: Option<f64>,
    pub row_gap: Option<f64>,
    pub image_fields: &'a [String],
    pub fit: Option<&'a str>,
    pub image_base: Option<&'a Path>,
    pub sources: &'a [String],
    pub date: Option<&'a str>,
    pub locale: Option<&'a str>,
    pub allow_origins: &'a [String],
    pub preview: bool,
}

/// `paged data compose DOC [--group G [--query Q [--columns N] [--column-gap
/// PT] [--row-gap PT]] | --page P [--query Q [--field F=EXPR]… [--by C]…]]
/// -o OUT` (engine ADR 1385, data ADR 560): one layout or catalogue, given
/// or kept, or every kept one.
pub fn compose(
    doc: &Path,
    assets: &DocumentOptions,
    a: &ComposeArgs<'_>,
    out: Option<&Path>,
    pdf: &PdfOptions,
    json: bool,
) -> Result<()> {
    let origins = FetchPolicy::from_flags(a.allow_origins).map_err(|e| anyhow!(e))?;
    let (column_gap, row_gap) = (a.column_gap.unwrap_or(0.0), a.row_gap.unwrap_or(0.0));
    if !(column_gap.is_finite() && column_gap >= 0.0 && row_gap.is_finite() && row_gap >= 0.0) {
        anyhow::bail!("--column-gap and --row-gap are zero or more points");
    }
    let mut image_fields = std::collections::BTreeMap::new();
    for spec in a.image_fields {
        let (frame, field) = spec
            .split_once('=')
            .ok_or_else(|| anyhow!("--image-field wants FRAME=FIELD, got {spec:?}"))?;
        image_fields.insert(frame.to_string(), field.to_string());
    }
    let image_base = a.image_base.map(|d| d.to_string_lossy().into_owned());
    let mut fields = std::collections::BTreeMap::new();
    for spec in a.fields {
        let (field, expr) = spec
            .split_once('=')
            .ok_or_else(|| anyhow!("--field wants FIELD=EXPR, got {spec:?}"))?;
        fields.insert(field.to_string(), expr.to_string());
    }
    let what = match (a.group, a.page) {
        (_, Some(page)) => paged_host::data::Compose::Page {
            page: page.to_string(),
            query: a.query.unwrap_or_default().to_string(),
            fields,
            by: a.by.to_vec(),
            preview: a.preview,
        },
        (None, None) if a.query.is_some() => {
            anyhow::bail!("--query reads the records of --group or of a catalogue's --page")
        }
        (None, None) => paged_host::data::Compose::Kept {
            preview: a.preview,
            image_base,
        },
        (Some(group), None) => paged_host::data::Compose::One(paged_host::data::ComposeSpec {
            group: group.to_string(),
            query: a.query.unwrap_or_default().to_string(),
            columns: a.columns.unwrap_or(1),
            column_gap,
            row_gap,
            preview: a.preview,
            image_fields,
            fit: a.fit.map(str::to_string),
            image_base,
            kept: Vec::new(),
        }),
    };
    let format = out.map(crate::export::format_for).transpose()?;
    let mut session = Session::new();
    assets.open(&mut session, doc)?;
    let (given, dirs) = read_sources(a.sources)?;
    let mut read_image = |given: &str| read_image_beside(&dirs, given);
    let container = !doc
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("idml"));
    let report = paged_host::data::compose(
        &mut session,
        &mut ApplyRun {
            record: None,
            key: None,
            today: paged_host::data::evaluation_day(a.date)?,
            locale: a.locale.map(str::to_string),
            sources: given,
            read_image: &mut read_image,
            fetch: &origins,
            container,
        },
        &what,
    )?;
    if let (Some(out), Some(format)) = (out, format) {
        let bytes = crate::export::export_bytes(&mut session, format, pdf)?;
        crate::export::write_whole(out, &bytes)?;
    }
    if json {
        println!("{}", serde_json::to_string_pretty(&report)?);
    } else {
        let one = |r: &serde_json::Value| {
            let tallest = r["placements"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|p| p["height"].as_f64())
                .fold(0.0, f64::max);
            format!(
                "{}{} copies of {} over {} on {} page(s), the tallest {tallest} pt",
                if a.preview { "would set " } else { "" },
                r["copies"],
                r["layout"].as_str().unwrap_or("?"),
                r["query"].as_str().unwrap_or("?"),
                r["pages"].as_array().map_or(0, Vec::len)
            )
        };
        // A catalogue's report names its page.
        let line = |r: &serde_json::Value| match r["page"].as_str() {
            Some(page) => format!(
                "{}{} copies of page {page} over {} ({} record(s))",
                if a.preview { "would make " } else { "" },
                r["copies"],
                r["query"].as_str().unwrap_or("?"),
                r["records"]
            ),
            None => one(r),
        };
        match report["layouts"].as_array() {
            Some(all) => all
                .iter()
                .chain(report["catalogues"].as_array().into_iter().flatten())
                .for_each(|r| println!("{}", line(r))),
            None => println!("{}", line(&report)),
        }
    }
    Ok(())
}

/// `paged data override`'s arguments.
pub struct OverrideArgs<'a> {
    pub binding: &'a str,
    pub field: Option<&'a str>,
    pub value: Option<&'a str>,
    pub clear: bool,
    pub on_source_change: Option<&'a str>,
    pub sources: &'a [String],
    pub record: Option<usize>,
    pub keys: &'a [String],
    pub date: Option<&'a str>,
    pub locale: Option<&'a str>,
    pub allow_origins: &'a [String],
}

/// `paged data override DOC --binding B [--field F] (--value TEXT | --clear)
/// [--on-source-change POLICY] [--record N | --key FIELD=VALUE] -o OUT`
/// (engine ADR 1387).
pub fn override_text(
    doc: &Path,
    assets: &DocumentOptions,
    a: &OverrideArgs<'_>,
    out: &Path,
    pdf: &PdfOptions,
    json: bool,
) -> Result<()> {
    use data_session::core::overrides::OnSourceChange;
    let origins = FetchPolicy::from_flags(a.allow_origins).map_err(|e| anyhow!(e))?;
    let on_source_change = match a.on_source_change.unwrap_or("review") {
        "review" => OnSourceChange::Review,
        "keep" => OnSourceChange::Keep,
        "follow" => OnSourceChange::Follow,
        other => anyhow::bail!("--on-source-change {other}: give review, keep or follow"),
    };
    let key = parse_key(a.keys)?;
    let format = crate::export::format_for(out)?;
    let mut session = Session::new();
    assets.open(&mut session, doc)?;
    let (given, dirs) = read_sources(a.sources)?;
    let mut read_image = |given: &str| read_image_beside(&dirs, given);
    let container = !doc
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("idml"));
    let report = paged_host::data::set_override(
        &mut session,
        &mut ApplyRun {
            record: a.record,
            key,
            today: paged_host::data::evaluation_day(a.date)?,
            locale: a.locale.map(str::to_string),
            sources: given,
            read_image: &mut read_image,
            fetch: &origins,
            container,
        },
        &paged_host::data::OverrideSpec {
            binding: a.binding.to_string(),
            field: a.field.map(str::to_string),
            value: if a.clear {
                None
            } else {
                a.value.map(str::to_string)
            },
            on_source_change,
        },
    )?;
    let bytes = crate::export::export_bytes(&mut session, format, pdf)?;
    crate::export::write_whole(out, &bytes)?;
    if json {
        println!("{}", serde_json::to_string_pretty(&report)?);
    } else if report["cleared"] == true || report["override"].is_null() {
        println!("{}\trecord {}\tcleared", a.binding, report["record"]);
    } else {
        println!(
            "{}\trecord {}\t{}",
            a.binding,
            report["record"],
            report["override"]["value"].as_str().unwrap_or_default()
        );
    }
    Ok(())
}
