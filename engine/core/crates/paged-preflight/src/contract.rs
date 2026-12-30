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

//! The publication contract's checks (editor ADR 1236, engine ADR 1384): the
//! promises a document's `x-paged:contract` label makes — its page size and
//! bleed, its output intent, no RGB picture, its fonts, its pictures'
//! resolution, complete data, an approval — checked by the engine, so the
//! editor's contract panel, a production run and a headless check read one
//! answer. The `contract` profile is `basic` with these rules.

use paged_canvas::CanvasModel;
use paged_host_api::FontStatus;
use serde::Deserialize;

use crate::{Finding, FindingException, FindingSeverity, PreflightReport, Reports, RuleState};

/// The label the contract is stored in, as a `{ v, data }` envelope.
pub const CONTRACT_KEY: &str = "x-paged:contract";

/// The contract rules, in report order.
pub const CONTRACT_RULES: &[&str] = &[
    "contract.page",
    "contract.bleed",
    "contract.outputIntent",
    "contract.rgb",
    "contract.fonts",
    "contract.ppi",
    "contract.data",
    "contract.approval",
];

/// What a publication promises to be (the editor's `PublicationContract`).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Contract {
    pub standard: String,
    pub page: Option<PageSize>,
    pub bleed_pt: Option<f32>,
    pub output_intent: Option<OutputIntent>,
    pub no_rgb_images: bool,
    pub fonts: Option<FontsRule>,
    pub min_image_ppi: Option<f32>,
    pub data_complete: bool,
    pub exceptions: Vec<Exception>,
    pub approval: Approval,
}

/// Findings the reviewers let pass, with who and why (engine ADR 1519).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Exception {
    pub reason: String,
    pub by: String,
    /// The findings it lets pass, each by its [`Finding::identity`]. `None`
    /// in one recorded before findings had one: it says only what an
    /// editor showed, in that editor's language, and lets nothing pass
    /// until the editor records it again.
    pub findings: Option<Vec<String>>,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageSize {
    pub width_pt: f32,
    pub height_pt: f32,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OutputIntent {
    pub required: bool,
    pub profile: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FontsRule {
    pub available: bool,
    pub allowed: Option<Vec<String>>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Approval {
    pub status: String,
    pub reviewers: Vec<String>,
    pub by: Option<String>,
    /// Two different names sign (engine ADR 1388).
    pub second_person: bool,
    pub signatures: Vec<Signature>,
}

/// One signature: who, on which pages (`sign_off::pages_digest`).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct Signature {
    pub by: String,
    /// When, in milliseconds since 1970.
    pub at: f64,
    pub digest: String,
}

#[derive(Deserialize)]
struct Envelope {
    v: u32,
    data: Contract,
}

/// The document's contract: `None` when it has none, why when its label
/// cannot be read.
pub fn contract_of(model: &CanvasModel) -> Result<Option<Contract>, String> {
    let Some((_, raw)) = model
        .scene()
        .designmap
        .labels
        .iter()
        .find(|(k, _)| k == CONTRACT_KEY)
    else {
        return Ok(None);
    };
    let e: Envelope = serde_json::from_str(raw)
        .map_err(|e| format!("the publication contract cannot be read: {e}"))?;
    if e.v < 1 {
        return Err("the publication contract has no version".into());
    }
    Ok(Some(e.data))
}

pub(crate) fn finding(rule: &str, severity: FindingSeverity, message: String) -> Finding {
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

/// Two decimals at most, for a message.
pub(crate) fn round2(v: f32) -> f32 {
    (v * 100.0).round() / 100.0
}

/// Whether every page has a bleed of `want` pt on every side, which `who`
/// asks for.
pub(crate) fn bleed(model: &CanvasModel, want: f32, rule: &str, who: &str) -> Option<Finding> {
    let have = model
        .pages()
        .iter()
        .flat_map(|p| {
            [
                p.bleed_top_pt,
                p.bleed_left_pt,
                p.bleed_bottom_pt,
                p.bleed_right_pt,
            ]
        })
        .fold(f32::INFINITY, f32::min);
    if !have.is_finite() || have + 0.5 >= want {
        return None;
    }
    let mut f = finding(
        rule,
        FindingSeverity::Error,
        format!(
            "the bleed is {} pt; {who} asks for {} pt on every side",
            round2(have),
            round2(want)
        ),
    );
    f.detail = Some(serde_json::json!({ "havePt": have, "wantPt": want }));
    Some(f)
}

/// Whether two names stand for one printing condition: the same registered
/// one, or `want` found in `have`.
fn same_condition(have: &str, want: &str) -> bool {
    use paged_export_pdf::output_condition::registered;
    have.to_lowercase().contains(&want.to_lowercase())
        || registered(have).is_some_and(|h| registered(want) == Some(h))
}

/// The name of the profile an export of `model` states as its output
/// intent: the profile's own description where it is a registered
/// condition's, since a profile given for the document's keeps the
/// document's name for it, else the name it goes by.
fn intent_in_use(model: &CanvasModel) -> Option<String> {
    use paged_export_pdf::output_condition::registered;
    let meta = model.document_meta();
    let own = model.color_settings_state().output_intent.clone();
    let (bytes, name) = match own {
        Some(name) => (model.output_intent_profile(&name)?, Some(name)),
        None => (model.active_cmyk_profile()?, meta.cmyk_profile_name),
    };
    paged_color::profile_description(bytes)
        .filter(|d| registered(d).is_some())
        .or(name)
}

/// Whether the document's output intent is the one `who` asks for.
pub(crate) fn output_intent(
    model: &CanvasModel,
    intent: &OutputIntent,
    rule: &str,
    who: &str,
) -> Option<Finding> {
    let have = intent_in_use(model);
    let message = match (&have, &intent.profile) {
        (None, _) if intent.required => format!("{who} needs an output intent and none is loaded"),
        (Some(name), Some(want)) if !same_condition(name, want) => {
            format!("the output intent is {name}; {who} asks for {want}")
        }
        _ => return None,
    };
    let mut f = finding(rule, FindingSeverity::Error, message);
    f.detail = Some(serde_json::json!({ "have": have, "want": intent.profile }));
    Some(f)
}

/// The contract's findings on `model`. `data_errors` is how many errors a
/// data run found (`None`: no data run was made, so complete data cannot be
/// checked). Answers the findings and each contract rule's state.
pub fn contract_findings(
    model: &CanvasModel,
    contract: &Contract,
    reports: &Reports,
    data_errors: Option<usize>,
) -> (Vec<Finding>, Vec<RuleState>) {
    let mut out = Vec::new();
    let mut states = Vec::new();
    let mut state = |rule: &str, checked: bool, why: Option<&str>| {
        states.push(RuleState {
            rule: rule.into(),
            state: if checked { "checked" } else { "unavailable" }.into(),
            why: why.map(str::to_string),
        })
    };
    let pages = model.pages();
    let near = |a: f32, b: f32| (a - b).abs() <= 0.5;
    if let Some(want) = contract.page {
        let off: Vec<usize> = pages
            .iter()
            .enumerate()
            .filter(|(_, p)| {
                !(near(p.size_pt[0], want.width_pt) && near(p.size_pt[1], want.height_pt))
            })
            .map(|(i, _)| i + 1)
            .collect();
        if !off.is_empty() {
            let list: Vec<String> = off.iter().map(usize::to_string).collect();
            let mut f = finding(
                "contract.page",
                FindingSeverity::Error,
                format!(
                    "page(s) {} are not {} × {} pt",
                    list.join(", "),
                    want.width_pt,
                    want.height_pt
                ),
            );
            f.page = off.first().copied();
            // Each page's own size with it: an exception made for one size
            // does not let another pass.
            let rounded = |v: f32| (f64::from(v) * 100.0).round() / 100.0;
            let sizes: Vec<[f64; 2]> = off
                .iter()
                .map(|n| pages[n - 1].size_pt.map(rounded))
                .collect();
            f.detail = Some(serde_json::json!({
                "pages": off, "sizesPt": sizes,
                "widthPt": want.width_pt, "heightPt": want.height_pt,
            }));
            out.push(f);
        }
    }
    state("contract.page", true, None);
    if let Some(want) = contract.bleed_pt {
        out.extend(bleed(model, want, "contract.bleed", "the contract"));
    }
    state("contract.bleed", true, None);
    if let Some(intent) = &contract.output_intent {
        out.extend(output_intent(
            model,
            intent,
            "contract.outputIntent",
            "the contract",
        ));
    }
    state("contract.outputIntent", true, None);
    let links = model.links();
    if contract.no_rgb_images {
        for l in links.iter().filter(|l| {
            l.colorspace
                .as_deref()
                .is_some_and(|c| c.eq_ignore_ascii_case("rgb"))
        }) {
            let mut f = finding(
                "contract.rgb",
                FindingSeverity::Error,
                format!("{} is RGB; the contract allows none", l.uri),
            );
            f.item = Some(format!("{}:{}", l.host_kind, l.host_self_id));
            f.subject = Some(l.uri.clone());
            out.push(f);
        }
    }
    state("contract.rgb", true, None);
    if let Some(fonts) = &contract.fonts {
        if fonts.available {
            let missing: Vec<&str> = reports
                .fonts
                .iter()
                .filter(|f| f.status == FontStatus::Missing)
                .map(|f| f.family.as_str())
                .collect();
            if !missing.is_empty() {
                let mut f = finding(
                    "contract.fonts",
                    FindingSeverity::Error,
                    format!(
                        "missing fonts, the contract needs every font: {}",
                        missing.join(", ")
                    ),
                );
                f.detail = Some(serde_json::json!({ "missing": missing }));
                out.push(f);
            }
        }
        if let Some(allowed) = fonts.allowed.as_ref().filter(|a| !a.is_empty()) {
            let allowed: Vec<String> = allowed.iter().map(|a| a.to_lowercase()).collect();
            let mut outside: Vec<&str> = reports
                .fonts
                .iter()
                .map(|f| f.family.as_str())
                .filter(|f| !allowed.contains(&f.to_lowercase()))
                .collect();
            outside.sort_unstable();
            outside.dedup();
            if !outside.is_empty() {
                let mut f = finding(
                    "contract.fonts",
                    FindingSeverity::Error,
                    format!("fonts outside the contract: {}", outside.join(", ")),
                );
                f.detail = Some(serde_json::json!({ "outside": outside }));
                out.push(f);
            }
        }
    }
    state("contract.fonts", true, None);
    if let Some(min) = contract.min_image_ppi {
        let mut unknown = 0;
        for l in &links {
            match l.effective_ppi {
                Some(ppi) if ppi + 0.5 < min => {
                    let mut f = finding(
                        "contract.ppi",
                        FindingSeverity::Error,
                        format!("{} is {} ppi, below {min} ppi", l.uri, ppi.round()),
                    );
                    f.item = Some(format!("{}:{}", l.host_kind, l.host_self_id));
                    f.subject = Some(l.uri.clone());
                    f.detail = Some(serde_json::json!({ "ppi": ppi.round(), "min": min }));
                    out.push(f);
                }
                Some(_) => {}
                None => unknown += 1,
            }
        }
        if unknown > 0 {
            let mut f = finding(
                "contract.ppi",
                FindingSeverity::Info,
                format!("{unknown} picture(s) have no measured resolution"),
            );
            f.detail = Some(serde_json::json!({ "unknown": unknown, "min": min }));
            out.push(f);
        }
    }
    state("contract.ppi", true, None);
    if contract.data_complete {
        match data_errors {
            Some(0) => state("contract.data", true, None),
            Some(n) => {
                let mut f = finding(
                    "contract.data",
                    FindingSeverity::Error,
                    format!("the data has {n} issue(s); the contract asks for complete data"),
                );
                f.detail = Some(serde_json::json!({ "issues": n }));
                out.push(f);
                state("contract.data", true, None);
            }
            None => state(
                "contract.data",
                false,
                Some("complete data is checked by a data run (paged data candidate)"),
            ),
        }
    } else {
        state("contract.data", true, None);
    }
    let a = &contract.approval;
    let (severity, message) = match a.status.as_str() {
        "approved" => (None, String::new()),
        "changes-requested" => (
            Some(FindingSeverity::Warning),
            "changes requested".to_string(),
        ),
        "in-review" if !a.reviewers.is_empty() => (
            Some(FindingSeverity::Info),
            format!("in review by {}", a.reviewers.join(", ")),
        ),
        "in-review" => (Some(FindingSeverity::Info), "in review".to_string()),
        _ => (Some(FindingSeverity::Info), "not approved yet".to_string()),
    };
    if let Some(severity) = severity {
        let mut f = finding("contract.approval", severity, message);
        f.detail = Some(serde_json::json!({ "status": a.status, "reviewers": a.reviewers }));
        out.push(f);
    }
    state("contract.approval", true, None);
    (out, states)
}

/// Add the document's contract findings to `report` (its counts are left to
/// the caller's `recount`): the rule `contract` is unavailable when the
/// document has none, an error when its label cannot be read.
pub fn add_contract(
    report: &mut PreflightReport,
    model: &CanvasModel,
    reports: &Reports,
    data_errors: Option<usize>,
) {
    match contract_of(model) {
        Ok(Some(c)) => {
            let (findings, states) = contract_findings(model, &c, reports, data_errors);
            report.findings.extend(findings);
            report.rules.extend(states);
            except(report, &c.exceptions);
        }
        Ok(None) => report.rules.push(RuleState {
            rule: "contract".into(),
            state: "unavailable".into(),
            why: Some("the document has no publication contract".into()),
        }),
        Err(why) => report
            .findings
            .push(finding("contract", FindingSeverity::Error, why)),
    }
}

/// Name every finding, and let the ones an exception names pass: each stays
/// in the report as information, with who let it pass and why.
fn except(report: &mut PreflightReport, exceptions: &[Exception]) {
    for f in &mut report.findings {
        let key = f.identity();
        if f.severity != FindingSeverity::Info {
            let by = exceptions
                .iter()
                .find(|e| e.findings.iter().flatten().any(|k| *k == key));
            if let Some(e) = by {
                f.severity = FindingSeverity::Info;
                f.exception = Some(FindingException {
                    by: e.by.clone(),
                    reason: e.reason.clone(),
                });
            }
        }
        f.key = Some(key);
    }
    for e in exceptions.iter().filter(|e| e.findings.is_none()) {
        report.findings.push(finding(
            "contract.exceptions",
            FindingSeverity::Info,
            format!(
                "the exception by {} names no finding, so it lets none pass: record it again in \
                 the publication contract",
                e.by
            ),
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{preflight, PreflightOptions};
    use paged_canvas::{CanvasOptions, Mutation};

    fn with_contract(contract: serde_json::Value) -> CanvasModel {
        let s = paged_gen::samples::build("geometry").expect("a sample");
        let bytes = paged_gen::write_idml(&s).expect("writes");
        let mut m = CanvasModel::load("contract", &bytes, CanvasOptions::default()).expect("loads");
        m.apply_mutation(&Mutation::SetDocumentMetadata {
            key: CONTRACT_KEY.into(),
            value: Some(serde_json::json!({ "v": 1, "data": contract }).to_string()),
            caller: None,
        })
        .expect("the contract label");
        m
    }

    fn rules(r: &PreflightReport, prefix: &str) -> Vec<(String, FindingSeverity)> {
        r.findings
            .iter()
            .filter(|f| f.rule.starts_with(prefix))
            .map(|f| (f.rule.clone(), f.severity))
            .collect()
    }

    fn contract_profile(m: &CanvasModel) -> PreflightReport {
        preflight(
            m,
            &PreflightOptions {
                profile: Some("contract".into()),
                ..Default::default()
            },
            &Reports::of_model(m),
        )
        .expect("preflight")
    }

    #[test]
    fn a_contract_the_document_breaks_is_a_list_of_errors() {
        let size = CanvasModel::pages(&with_contract(serde_json::json!({})))[0].size_pt;
        let m = with_contract(serde_json::json!({
            "standard": "pdfx4",
            "page": { "widthPt": size[0] + 10.0, "heightPt": size[1] },
            "bleedPt": 9,
            "outputIntent": { "required": true },
            "dataComplete": true,
            "approval": { "status": "changes-requested", "reviewers": [] },
        }));
        let r = contract_profile(&m);
        assert_eq!(r.profile, "contract");
        assert_eq!(
            rules(&r, "contract"),
            [
                ("contract.page".to_string(), FindingSeverity::Error),
                ("contract.bleed".to_string(), FindingSeverity::Error),
                ("contract.outputIntent".to_string(), FindingSeverity::Error),
                ("contract.approval".to_string(), FindingSeverity::Warning),
            ]
        );
        assert!(!r.ok);
        // Complete data is a data run's to check: unavailable here.
        let data = r.rules.iter().find(|s| s.rule == "contract.data").unwrap();
        assert_eq!(data.state, "unavailable");
    }

    /// An exception names findings by what was measured: the finding passes,
    /// one whose facts changed does not, and sign-off judges the same.
    #[test]
    fn an_exception_lets_the_finding_it_names_pass() {
        let promise = |bleed: f32, exceptions: serde_json::Value| {
            with_contract(serde_json::json!({
                "standard": "pdf17",
                "bleedPt": bleed,
                "exceptions": exceptions,
                "approval": { "status": "draft", "reviewers": [] },
            }))
        };
        let open = contract_profile(&promise(9.0, serde_json::json!([])));
        let found = |r: &PreflightReport| {
            let f = r.findings.iter().find(|f| f.rule == "contract.bleed");
            f.cloned().unwrap()
        };
        assert_eq!(found(&open).severity, FindingSeverity::Error);
        let key = found(&open).key.unwrap();
        assert!(key.starts_with("contract.bleed:"), "{key}");
        let by_ada = |findings: serde_json::Value| {
            serde_json::json!([{ "check": "bleed", "text": "Beschnitt", "reason": "A proof",
                "by": "Ada", "at": 1, "findings": findings }])
        };
        let sign = |m: &CanvasModel| {
            let options = crate::SignOffOptions {
                by: "Grace".into(),
                at: Some(1),
                ..Default::default()
            };
            crate::sign_off::sign_off(m, &options, &Reports::of_model(m), None)
                .unwrap()
                .report["status"]
                .clone()
        };

        let m = promise(9.0, by_ada(serde_json::json!([key])));
        let passed = found(&contract_profile(&m));
        assert_eq!(passed.severity, FindingSeverity::Info);
        let e = passed.exception.unwrap();
        assert_eq!((e.by.as_str(), e.reason.as_str()), ("Ada", "A proof"));
        assert_eq!(sign(&m), "approved");

        // The contract asks for more bleed now: another finding, still open.
        let m = promise(12.0, by_ada(serde_json::json!([key])));
        assert_eq!(
            found(&contract_profile(&m)).severity,
            FindingSeverity::Error
        );
        assert_eq!(sign(&m), "blocked");

        // One recorded before findings had a key says so, and lets none pass.
        let r = contract_profile(&promise(9.0, by_ada(serde_json::Value::Null)));
        assert_eq!(found(&r).severity, FindingSeverity::Error);
        assert!(r.findings.iter().any(|f| f.rule == "contract.exceptions"));
    }

    /// The page rule measures too: two wrong sizes are two findings.
    #[test]
    fn a_page_of_another_wrong_size_is_another_finding() {
        let size = CanvasModel::pages(&with_contract(serde_json::json!({})))[0].size_pt;
        let mut m = with_contract(serde_json::json!({
            "page": { "widthPt": size[0], "heightPt": size[1] },
        }));
        let page = CanvasModel::pages(&m)[0].self_id.clone();
        let mut key_at = |width: f32| {
            m.apply_mutation(&paged_canvas::Mutation::ResizePage {
                page_id: paged_canvas::PageId(page.clone()),
                bounds: (0.0, 0.0, width, size[1]),
            })
            .expect("resize");
            let r = contract_profile(&m);
            let f = r.findings.iter().find(|f| f.rule == "contract.page");
            f.expect("a page finding").key.clone().unwrap()
        };
        let (first, second) = (key_at(size[0] + 100.0), key_at(size[0] + 200.0));
        assert_ne!(first, second);
        assert_eq!(first, key_at(size[0] + 100.0));
    }

    #[test]
    fn a_kept_contract_not_yet_approved_is_information() {
        let size = CanvasModel::pages(&with_contract(serde_json::json!({})))[0].size_pt;
        let m = with_contract(serde_json::json!({
            "standard": "pdf17",
            "page": { "widthPt": size[0], "heightPt": size[1] },
            "approval": { "status": "in-review", "reviewers": ["Production"] },
        }));
        let r = contract_profile(&m);
        assert_eq!(
            rules(&r, "contract"),
            [("contract.approval".to_string(), FindingSeverity::Info)]
        );
        assert_eq!(
            r.findings
                .iter()
                .find(|f| f.rule == "contract.approval")
                .unwrap()
                .message,
            "in review by Production"
        );
        // Information is neither an error nor a warning.
        let warnings = r
            .findings
            .iter()
            .filter(|f| f.severity == FindingSeverity::Warning)
            .count();
        assert_eq!(r.warnings, warnings);
    }

    #[test]
    fn a_document_without_a_contract_says_so() {
        let s = paged_gen::samples::build("geometry").expect("a sample");
        let bytes = paged_gen::write_idml(&s).expect("writes");
        let m = CanvasModel::load("none", &bytes, CanvasOptions::default()).expect("loads");
        let r = contract_profile(&m);
        let state = r.rules.iter().find(|s| s.rule == "contract").unwrap();
        assert_eq!(state.state, "unavailable");
        assert!(rules(&r, "contract").is_empty());
    }
}
