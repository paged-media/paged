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

//! A job's status in the documented events (engine ADR 1363):
//!
//! | paged | the route's status |
//! |---|---|
//! | `queued` | `not_started` |
//! | `running` | `running`, the phase as its `message` |
//! | `succeeded` | `succeeded` |
//! | `failed` while its outputs were sent, some of them sent | `partial_success` |
//! | `failed`, `cancelled` | `failed` |
//!
//! A finished job's `outputs` list each file: the client's own upload URL
//! when an output of the request names it, else paged's signed URL, a
//! page of `size` at a time (`page` from 0) with `paging` links. `data` is
//! the route's report in its documented names.

use serde_json::{json, Map, Value};

use paged_jobs::spec::{JobState, JobStatus, Phase};
use paged_jobs::{JobSpec, Jobs};

use crate::map::{Route, META};
use crate::schema::{JobErrorItem, Paging, StatusDestination, StatusEvent, StatusOutput};

/// The route a job was submitted through, from its `meta`.
pub fn route_of(status: &JobStatus) -> Option<Route> {
    serde_json::from_value(status.meta.get(META)?.clone()).ok()
}

/// The error codes of the routes' answers (the description gives the
/// field, not its values: these are paged's, in its style).
fn code_of(paged: &str) -> &'static str {
    match paged {
        "origin-not-allowed" | "address-refused" => "forbidden_url",
        "too-large" => "payload_too_large",
        "timed-out" => "timeout",
        "transfer-failed" | "no-client" => "asset_transfer_failed",
        "output-missing" => "output_not_found",
        "not-found" => "file_not_found",
        "missing-fonts" => "missing_fonts",
        "script-error" | "script-failure" => "script_error",
        "invalid-params" | "invalid-spec" | "invalid" => "invalid_request",
        "unsupported" => "unsupported_option",
        "cancelled" => "cancelled",
        _ => "internal_error",
    }
}

/// The page `page` (from 0) of `size` outputs.
pub struct Window {
    pub size: usize,
    pub page: usize,
}

impl Default for Window {
    fn default() -> Self {
        Window { size: 10, page: 0 }
    }
}

/// The event `GET /v3/status/{id}` answers for `status`.
pub fn event(
    jobs: &Jobs,
    status: &JobStatus,
    spec: Option<&JobSpec>,
    window: &Window,
    status_url: &str,
) -> StatusEvent {
    let route = route_of(status).unwrap_or_default();
    let timestamp = status
        .finished_at
        .clone()
        .or_else(|| status.started_at.clone())
        .unwrap_or_else(|| status.submitted_at.clone());
    let mut ev = StatusEvent {
        job_id: status.id.clone(),
        status: String::new(),
        timestamp: Some(timestamp),
        message: None,
        data: None,
        data_url: None,
        outputs: None,
        errors: None,
        paging: None,
    };
    match status.state {
        JobState::Queued => ev.status = "not_started".into(),
        JobState::Running => {
            ev.status = "running".into();
            ev.message = status.progress.map(|p| match p.phase {
                Phase::Fetch => format!("fetching the assets ({} of {})", p.done, p.total),
                Phase::Run => "running".to_string(),
                Phase::Upload => format!("uploading the outputs ({} of {})", p.done, p.total),
            });
        }
        JobState::Cancelled => {
            ev.status = "failed".into();
            ev.errors = Some(vec![JobErrorItem {
                error_code: code_of("cancelled").into(),
                message: "the job was cancelled".into(),
                source: None,
                url: None,
            }]);
        }
        JobState::Failed | JobState::Succeeded => {
            let mut errors: Vec<JobErrorItem> = status
                .error
                .iter()
                .chain(&status.warnings)
                .map(|e| JobErrorItem {
                    error_code: code_of(&e.code).into(),
                    message: e.message.clone(),
                    source: e.path.clone(),
                    url: None,
                })
                .collect();
            let sent_any = status.outputs.iter().any(|o| o.sent_to.is_some());
            let upload_failure = status.error.as_ref().is_some_and(|e| {
                matches!(
                    e.code.as_str(),
                    "output-missing"
                        | "transfer-failed"
                        | "too-large"
                        | "timed-out"
                        | "address-refused"
                        | "origin-not-allowed"
                ) && e
                    .path
                    .as_deref()
                    .is_some_and(|p| spec.is_some_and(|s| s.outputs.iter().any(|o| o.path == p)))
            });
            ev.status = match status.state {
                JobState::Succeeded => "succeeded",
                _ if upload_failure && (sent_any || !status.result.is_null()) => "partial_success",
                _ => "failed",
            }
            .into();
            if ev.status != "failed" {
                ev.data = data(&route, &status.result);
                let script_data = status
                    .result
                    .pointer("/script/dataFile")
                    .and_then(Value::as_str);
                if let Some(file) = script_data {
                    ev.data_url = jobs.output_url(&status.id, file);
                }
                let (outputs, paging) = outputs(jobs, status, spec, window, status_url);
                ev.outputs = Some(outputs);
                ev.paging = paging;
            }
            if !errors.is_empty() {
                // Each error names an output by its URL when the request
                // gave one.
                for e in &mut errors {
                    e.url = e.source.as_ref().and_then(|p| {
                        spec.and_then(|s| s.outputs.iter().find(|o| &o.path == p))
                            .and_then(|o| o.url.clone())
                    });
                }
                ev.errors = Some(errors);
            }
        }
    }
    ev
}

fn outputs(
    jobs: &Jobs,
    status: &JobStatus,
    spec: Option<&JobSpec>,
    window: &Window,
    status_url: &str,
) -> (Vec<StatusOutput>, Option<Paging>) {
    let all: Vec<StatusOutput> = status
        .outputs
        .iter()
        .filter(|o| !o.path.starts_with("_script/"))
        .map(|o| {
            let theirs = spec
                .and_then(|s| s.outputs.iter().find(|x| x.path == o.path))
                .and_then(|x| x.url.clone());
            StatusOutput {
                destination: StatusDestination {
                    url: theirs
                        .or_else(|| o.url.clone())
                        .or_else(|| jobs.output_url(&status.id, &o.path))
                        .unwrap_or_default(),
                },
                source: o.path.clone(),
            }
        })
        .collect();
    let size = window.size.max(1);
    let start = window.page.saturating_mul(size);
    let page: Vec<StatusOutput> = all.iter().skip(start).take(size).cloned().collect();
    let link = |p: usize| format!("{status_url}?size={size}&page={p}");
    let prev = (window.page > 0 && start <= all.len()).then(|| link(window.page - 1));
    let next = (start + size < all.len()).then(|| link(window.page + 1));
    let paging = (prev.is_some() || next.is_some()).then_some(Paging {
        prev_url: prev,
        next_url: next,
    });
    (page, paging)
}

/// The route's report, in the documented names.
fn data(route: &Route, result: &Value) -> Option<Value> {
    match route.kind.as_str() {
        "create-rendition" => {
            let renditions: Vec<Value> = result["files"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|f| json!({ "pageIndex": f["page"], "path": [f["path"]] }))
                .collect();
            Some(json!({ "outputs": [{ "input": route.document, "renditions": renditions }] }))
        }
        "document-info" => Some(document_info(result)),
        "merge-data-tags" => {
            let all = route.filter.is_empty() || route.filter.iter().any(|f| f == "all");
            let mut tags: Vec<Value> = Vec::new();
            for f in result
                .pointer("/fields/fields")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                let kind = f["kind"].as_str().unwrap_or("text");
                if !all && !route.filter.iter().any(|x| x == kind) {
                    continue;
                }
                let name = f["field"].clone();
                let existing = tags
                    .iter_mut()
                    .find(|t| t["name"] == name && t["type"] == kind);
                match existing {
                    Some(t) => {
                        if route.page_item_ids {
                            if let Some(ids) = t["pageItemIds"].as_array_mut() {
                                ids.push(f["frame"].clone());
                            }
                        }
                    }
                    None => {
                        let mut t = json!({ "name": name, "type": kind });
                        if route.page_item_ids {
                            t["pageItemIds"] = json!([f["frame"]]);
                        }
                        tags.push(t);
                    }
                }
            }
            Some(json!({ "tags": tags }))
        }
        "script" => {
            let d = result
                .pointer("/script/data")
                .cloned()
                .unwrap_or(Value::Null);
            (!d.is_null()).then_some(d)
        }
        _ => None,
    }
}

/// `document-info`'s report: pages by spread, links, fonts.
fn document_info(result: &Value) -> Value {
    let mut out = Map::new();
    let pages = result["pages"].as_array().cloned().unwrap_or_default();
    let spreads = result["spreads"].as_array().cloned().unwrap_or_default();
    out.insert("numPages".into(), json!(result["document"]["pages"]));
    if result.get("pages").is_some() {
        out.insert("numSpreads".into(), json!(spreads.len()));
        let mut items = Vec::new();
        for (si, s) in spreads.iter().enumerate() {
            let id = &s["selfId"];
            let on: Vec<&Value> = pages.iter().filter(|p| &p["spreadId"] == id).collect();
            let pages: Vec<Value> = on
                .iter()
                .enumerate()
                .map(|(k, p)| {
                    let w = p["sizePt"][0].as_f64().unwrap_or(0.0);
                    let h = p["sizePt"][1].as_f64().unwrap_or(0.0);
                    json!({
                        "pageId": p["selfId"],
                        "pageIndexInDocument": p["index"].as_u64().map_or(0, |i| i.saturating_sub(1)),
                        "pageIndexInSpread": k,
                        "pageName": p["name"],
                        "bounds": { "left": 0, "top": 0, "right": w, "bottom": h },
                    })
                })
                .collect();
            items.push(json!({ "spreadId": id, "spreadIndex": si, "pages": pages }));
        }
        out.insert("pageInfo".into(), json!({ "items": items }));
    }
    if let Some(links) = result["links"].as_array() {
        let items: Vec<Value> = links
            .iter()
            .map(|l| {
                let status = match l["status"].as_str().unwrap_or_default() {
                    "normal" => "normal",
                    "missing" => "link_missing",
                    "outOfDate" => "link_out_of_date",
                    "embedded" => "link_embedded",
                    _ => "unknown",
                };
                json!({
                    "linkId": l["id"],
                    "status": status,
                    "uri": l["uri"],
                    "linkType": l["format"],
                    "linkName": l["name"],
                })
            })
            .collect();
        out.insert("linkInfo".into(), json!({ "items": items }));
    }
    if let Some(fonts) = result["fonts"].as_array() {
        let items: Vec<Value> = fonts
            .iter()
            .map(|f| {
                json!({
                    "fontFamily": f["family"],
                    "fontStyleName": f["style"],
                    "postscriptName": f["postscriptName"],
                    "available": f["status"] == "installed",
                })
            })
            .collect();
        out.insert("fontInfo".into(), json!({ "items": items }));
    }
    Value::Object(out)
}
