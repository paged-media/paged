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

//! A data run's findings (engine ADR 1384): what a data apply or a candidate
//! met, as findings of the one preflight report, each with the data it is
//! about. The rules: `data.key.missing` (a kept key no record holds),
//! `data.key.duplicate` (one held by several), `data.binding.failed`,
//! `data.override.conflict` (kept text whose data changed since, engine ADR
//! 1387), `data.binding.notHeadless` (a binding the headless lane cannot write),
//! `data.layout.failed` (a repeat layout the run could not compose, engine ADR
//! 1385, or a catalogue it could not make, data ADR 560), `data.query.failed`
//! and `data.source.missing`. Every one withholds a strict run (engine ADR
//! 1383).

use serde_json::Value;

use crate::{Finding, FindingContext, FindingSeverity, PreflightReport, RuleState};

/// The data rules, in report order.
pub const DATA_RULES: &[&str] = &[
    "data.source.missing",
    "data.query.failed",
    "data.key.missing",
    "data.key.duplicate",
    "data.binding.failed",
    "data.override.conflict",
    "data.binding.notHeadless",
    "data.layout.failed",
];

fn finding(rule: &str, severity: FindingSeverity, message: String) -> Finding {
    Finding {
        rule: rule.into(),
        severity,
        message,
        item: None,
        story: None,
        page: None,
        subject: None,
        context: None,
        detail: None,
        key: None,
        exception: None,
    }
}

/// The findings of a data run's report (`data::apply`'s): its sources not
/// given, its queries that did not run and its bindings that failed or
/// cannot be written headless.
pub fn data_findings(apply: &Value) -> Vec<Finding> {
    let mut out = Vec::new();
    for id in apply["missingSources"].as_array().into_iter().flatten() {
        let id = id.as_str().unwrap_or("?");
        let mut f = finding(
            "data.source.missing",
            FindingSeverity::Error,
            format!("source {id} was not given"),
        );
        f.subject = Some(id.into());
        out.push(f);
    }
    for q in apply["queries"].as_array().into_iter().flatten() {
        let query = q["query"].as_str().unwrap_or("?");
        let why = q["message"].as_str().unwrap_or("");
        let mut f = finding(
            "data.query.failed",
            FindingSeverity::Error,
            format!("query {query} did not run: {why}"),
        );
        f.context = Some(FindingContext {
            query: Some(query.into()),
            ..FindingContext::default()
        });
        out.push(f);
    }
    for a in apply["applied"].as_array().into_iter().flatten() {
        let binding = a["binding"].as_str().unwrap_or("?");
        let why = a["message"]
            .as_str()
            .map(|m| format!(": {m}"))
            .unwrap_or_default();
        let (rule, severity, message) = match (a["outcome"].as_str(), a["code"].as_str()) {
            (Some("failed"), code) => (
                match code {
                    Some("keyMissing") => "data.key.missing",
                    Some("keyDuplicate") => "data.key.duplicate",
                    Some("overrideConflict") => "data.override.conflict",
                    _ => "data.binding.failed",
                },
                FindingSeverity::Error,
                format!("binding {binding} failed{why}"),
            ),
            (Some("notHeadless"), _) => (
                "data.binding.notHeadless",
                FindingSeverity::Warning,
                format!("binding {binding} cannot be written headless{why}"),
            ),
            _ => continue,
        };
        let mut f = finding(rule, severity, message);
        f.item = a["targets"][0].as_str().map(str::to_string);
        f.context = Some(FindingContext {
            binding: Some(binding.into()),
            query: None,
            record: a["record"].as_u64().map(|r| r as usize),
            key: a["key"].as_str().map(str::to_string),
        });
        out.push(f);
    }
    for l in apply["layouts"].as_array().into_iter().flatten() {
        let Some(why) = l["error"].as_str() else {
            continue;
        };
        let group = l["layout"].as_str().unwrap_or("?");
        let mut f = finding(
            "data.layout.failed",
            FindingSeverity::Error,
            format!("the repeat layout of group {group} was not composed: {why}"),
        );
        f.item = Some(format!("group:{group}"));
        f.context = Some(FindingContext {
            query: l["query"].as_str().map(str::to_string),
            ..FindingContext::default()
        });
        out.push(f);
    }
    for c in apply["catalogues"].as_array().into_iter().flatten() {
        let Some(why) = c["error"].as_str() else {
            continue;
        };
        let page = c["page"].as_str().unwrap_or("?");
        let mut f = finding(
            "data.layout.failed",
            FindingSeverity::Error,
            format!("the catalogue of page {page} was not made: {why}"),
        );
        f.item = Some(format!("page:{page}"));
        f.context = Some(FindingContext {
            query: c["query"].as_str().map(str::to_string),
            ..FindingContext::default()
        });
        out.push(f);
    }
    out
}

/// Add a data run's findings to `report`, and name the record it ran at on
/// each `text.overset` finding (a candidate's copy is that record's).
pub fn add_data(report: &mut PreflightReport, apply: &Value) {
    let record = apply["record"].as_u64().map(|r| r as usize);
    let key = apply["key"].as_object().map(|k| {
        k.iter()
            .map(|(f, v)| {
                format!(
                    "{f}={}",
                    v.as_str().map_or_else(|| v.to_string(), str::to_string)
                )
            })
            .collect::<Vec<_>>()
            .join(", ")
    });
    if record.is_some() || key.is_some() {
        for f in report
            .findings
            .iter_mut()
            .filter(|f| f.rule == "text.overset")
        {
            f.context = Some(FindingContext {
                record,
                key: key.clone(),
                ..FindingContext::default()
            });
        }
    }
    report.findings.extend(data_findings(apply));
    report.recount();
    report.rules.extend(DATA_RULES.iter().map(|r| RuleState {
        rule: r.to_string(),
        state: "checked".into(),
        why: None,
    }));
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn apply() -> Value {
        json!({
            "record": null,
            "key": { "sku": "P-101" },
            "missingSources": ["prices"],
            "queries": [{ "query": "q", "outcome": "failed", "message": "no table" }],
            "applied": [
                { "binding": "title", "outcome": "written", "targets": ["textVariable:t"] },
                { "binding": "card", "outcome": "failed", "code": "keyMissing",
                  "message": "no record of q has sku=P-9", "targets": ["textFrame:u1"] },
                { "binding": "twin", "outcome": "failed", "code": "keyDuplicate",
                  "message": "2 records of q have sku=P-1" },
                { "binding": "price", "outcome": "failed", "message": "a bad value", "record": 3 },
                { "binding": "photo", "outcome": "notHeadless", "message": "remote" },
            ],
            "layouts": [
                { "layout": "u4", "query": "q", "copies": 2 },
                { "layout": "u9", "query": "q", "error": "copy 1 is 60.0 pt tall; a page holds 38.0 pt" },
            ],
            "catalogues": [
                { "page": "usp", "query": "q", "error": "2, field title: a value is required" },
            ],
        })
    }

    #[test]
    fn each_problem_of_a_run_is_a_finding_with_its_data() {
        let f = data_findings(&apply());
        let rules: Vec<(&str, FindingSeverity)> =
            f.iter().map(|f| (f.rule.as_str(), f.severity)).collect();
        assert_eq!(
            rules,
            [
                ("data.source.missing", FindingSeverity::Error),
                ("data.query.failed", FindingSeverity::Error),
                ("data.key.missing", FindingSeverity::Error),
                ("data.key.duplicate", FindingSeverity::Error),
                ("data.binding.failed", FindingSeverity::Error),
                ("data.binding.notHeadless", FindingSeverity::Warning),
                ("data.layout.failed", FindingSeverity::Error),
                ("data.layout.failed", FindingSeverity::Error),
            ]
        );
        assert_eq!(
            f[7].message,
            "the catalogue of page usp was not made: 2, field title: a value is required"
        );
        assert_eq!(f[7].item.as_deref(), Some("page:usp"));
        assert_eq!(
            f[6].message,
            "the repeat layout of group u9 was not composed: copy 1 is 60.0 pt tall; a page holds 38.0 pt"
        );
        assert_eq!(f[6].item.as_deref(), Some("group:u9"));
        assert_eq!(
            f[2].message,
            "binding card failed: no record of q has sku=P-9"
        );
        assert_eq!(f[2].item.as_deref(), Some("textFrame:u1"));
        assert_eq!(
            f[2].context.as_ref().unwrap().binding.as_deref(),
            Some("card")
        );
        assert_eq!(f[4].context.as_ref().unwrap().record, Some(3));
        assert!(data_findings(&json!({ "applied": [] })).is_empty());
    }

    #[test]
    fn a_runs_findings_join_the_report_and_its_overset_names_the_record() {
        let mut report = PreflightReport {
            profile: "basic".into(),
            ok: true,
            errors: 0,
            warnings: 0,
            findings: vec![finding(
                "text.overset",
                FindingSeverity::Error,
                "overset".into(),
            )],
            rules: Vec::new(),
            print: None,
            design: None,
        };
        add_data(&mut report, &apply());
        assert!(!report.ok);
        assert_eq!((report.errors, report.warnings), (8, 1));
        assert_eq!(
            report.findings[0].context.as_ref().unwrap().key.as_deref(),
            Some("sku=P-101")
        );
        assert_eq!(report.rules.len(), DATA_RULES.len());
    }
}
