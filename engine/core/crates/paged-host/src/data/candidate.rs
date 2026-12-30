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

//! A candidate (engine ADR 1382): what a data apply would make, made on a
//! copy of the document. The copy is the model's sandbox (engine ADR 1310):
//! the scene cloned and built cold with the same fonts, profiles and
//! settings, so the apply runs the writers it always runs and touches
//! nothing of the open document: not its content, its undo history, its
//! revision nor its labels. The candidate answers the apply's report and
//! what a production check reads: its pages, the stories it leaves overset,
//! the publication check (preflight) and the digest a later run is compared
//! with (`digest_report`).

use anyhow::Result;
use serde_json::{json, Value};

use super::{apply, ApplyRun};
use crate::session::DocSession as Session;

/// The candidate of `run` on `session`'s document, and the copy it was made
/// on, for a caller that renders it.
pub fn candidate(session: &Session, run: &mut ApplyRun<'_>) -> Result<(Value, Session)> {
    let revision = session.model()?.document_revision();
    let mut copy = session.sandbox()?;
    let report = apply(&mut copy, run)?;
    copy.show_web_frames()?;
    let model = copy.model()?;
    let mut preflight = paged_preflight::preflight(
        model,
        &paged_host_api::PreflightOptions::default(),
        &paged_preflight::Reports::of_model(model),
    )
    .map_err(anyhow::Error::msg)?;
    // The run's own findings beside the copy's (engine ADR 1384), and the
    // document's publication contract when it has one: the candidate is the
    // copy a run would publish, so complete data is known here.
    paged_preflight::data::add_data(&mut preflight, &report);
    if let Ok(Some(_)) = paged_preflight::contract::contract_of(model) {
        let data_errors = paged_preflight::data::data_findings(&report)
            .iter()
            .filter(|f| f.severity == paged_preflight::FindingSeverity::Error)
            .count();
        paged_preflight::contract::add_contract(
            &mut preflight,
            model,
            &paged_preflight::Reports::of_model(model),
            Some(data_errors),
        );
        preflight.profile = "contract".into();
        preflight.recount();
    }
    let overset: Vec<&str> = preflight
        .findings
        .iter()
        .filter(|f| f.rule == "text.overset")
        .filter_map(|f| f.story.as_deref())
        .collect();
    let out = json!({
        "revision": revision,
        "apply": report,
        "pages": model.page_count(),
        "overset": overset,
        "preflight": preflight,
        "digest": model.digest_report(),
    });
    Ok((out, copy))
}

/// The records a range names, 0-based and in order: InDesign's Data Merge
/// spelling (`1-3, 7`, 1-based, inclusive) or `all`, over `count` records.
pub fn parse_records(spec: &str, count: usize) -> Result<Vec<usize>> {
    if spec.trim().eq_ignore_ascii_case("all") {
        return Ok((0..count).collect());
    }
    let number = |s: &str| -> Result<usize> {
        let n: usize = s
            .trim()
            .parse()
            .map_err(|_| anyhow::anyhow!("{s:?} is no record number (records count from 1)"))?;
        if n == 0 || n > count {
            anyhow::bail!("record {n} is not one of the {count} records");
        }
        Ok(n - 1)
    };
    let mut out = Vec::new();
    for part in spec.split(',').filter(|p| !p.trim().is_empty()) {
        match part.split_once('-') {
            Some((a, b)) => {
                let (a, b) = (number(a)?, number(b)?);
                if a > b {
                    anyhow::bail!("{} runs backwards", part.trim());
                }
                out.extend(a..=b);
            }
            None => out.push(number(part)?),
        }
    }
    if out.is_empty() {
        anyhow::bail!("{spec:?} names no record");
    }
    Ok(out)
}

/// The full check (engine ADR 1384): a candidate of each record `spec` names
/// (`all`, or `1-3, 7`), so every record is tried as it would be published.
/// Answers each record's outcome, the findings of all of them in one list
/// (the copy's document-wide findings once; overset text and the data
/// findings per record, each naming its record) and how many of the records
/// were checked. The document is untouched.
pub fn check(session: &Session, run: &mut ApplyRun<'_>, spec: &str) -> Result<Value> {
    run.key = None;
    run.record = Some(0);
    let (first, _) = candidate(session, run)?;
    let count = first["apply"]["recordCounts"]
        .as_object()
        .and_then(|c| c.values().filter_map(Value::as_u64).max())
        .unwrap_or(0) as usize;
    if count == 0 {
        anyhow::bail!("no query of the document has records to check");
    }
    let records = parse_records(spec, count)?;
    let per_record = |f: &Value| {
        f["rule"]
            .as_str()
            .is_some_and(|r| r.starts_with("data.") || r == "text.overset")
    };
    let mut rows = Vec::new();
    let mut findings: Vec<Value> = Vec::new();
    let (mut errors, mut warnings) = (0, 0);
    for (i, r) in records.iter().enumerate() {
        let report = if *r == 0 {
            first.clone()
        } else {
            run.record = Some(*r);
            candidate(session, run)?.0
        };
        let preflight = &report["preflight"];
        for f in preflight["findings"].as_array().into_iter().flatten() {
            if per_record(f) {
                let mut f = f.clone();
                if !f["context"].is_object() {
                    f["context"] = json!({});
                }
                f["context"]["record"] = json!(r);
                findings.push(f);
            } else if i == 0 {
                findings.push(f.clone());
            }
        }
        rows.push(json!({
            "record": r,
            "ok": preflight["ok"],
            "errors": preflight["errors"],
            "warnings": preflight["warnings"],
            "overset": report["overset"],
            "digest": report["digest"]["combined"],
        }));
    }
    for f in &findings {
        if f["severity"] == "error" {
            errors += 1;
        } else {
            warnings += 1;
        }
    }
    Ok(json!({
        "revision": first["revision"],
        "ok": errors == 0,
        "errors": errors,
        "warnings": warnings,
        "coverage": { "checked": records.len(), "of": count },
        "records": rows,
        "findings": findings,
    }))
}

#[cfg(test)]
mod tests {
    use super::parse_records;

    #[test]
    fn a_range_is_read_as_data_merge_writes_it() {
        assert_eq!(parse_records("all", 3).unwrap(), [0, 1, 2]);
        assert_eq!(parse_records("1-3, 7", 8).unwrap(), [0, 1, 2, 6]);
        assert_eq!(parse_records(" 2 ", 2).unwrap(), [1]);
        for (bad, why) in [
            ("0", "not one of"),
            ("9", "not one of"),
            ("3-1", "backwards"),
            ("x", "no record number"),
            (",", "names no record"),
        ] {
            let e = parse_records(bad, 8).unwrap_err().to_string();
            assert!(e.contains(why), "{bad}: {e}");
        }
    }
}
