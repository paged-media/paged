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

//! The sign-off (engine ADR 1388): a person approves the document's
//! publication contract (editor ADR 1236). One rule on every surface: there
//! is a contract, the document meets it (no `contract.*` error), and a name
//! signs. An error the contract says nothing about (a missing font it does
//! not ask for) does not block; the answer names it (`otherErrors`). Where the contract asks for a second person
//! (`approval.secondPerson`) two different names sign the same pages: each
//! signature keeps the digest of the pages it saw, and one whose pages have
//! changed since no longer counts. A name is typed, not proven, and the
//! signature says so (`verified: false`).

use paged_canvas::{CanvasModel, Mutation};
use paged_host_api::{PreflightOptions, SignOffOptions};
use serde_json::{json, Value};

use crate::contract::{contract_of, CONTRACT_KEY};
use crate::{preflight, FindingSeverity, Reports};

/// What a sign-off did: the answer every surface gives, and the contract's
/// label to write (one undo step), absent when it was refused.
pub struct SignOff {
    pub report: Value,
    pub label: Option<String>,
}

fn name_key(name: &str) -> String {
    name.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

/// What a signature is of: the pages' `combined` digest of a
/// `digest_report`, as text, since a 64-bit number does not survive a
/// JavaScript reader that writes the label back.
pub fn pages_digest(report: &Value) -> String {
    format!("{:016x}", report["combined"].as_u64().unwrap_or_default())
}

/// The pages an approved contract was signed for: what a production run in
/// approved mode reproduces (engine ADR 1386).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Signed {
    /// [`pages_digest`] of the pages signed.
    pub digest: String,
    /// Who signed them.
    pub by: Vec<String>,
    /// The day of the last signature (days since 1970-01-01), when it says.
    pub day: Option<i32>,
}

/// The signed pages of `model`, or why it is not signed off.
pub fn signed(model: &CanvasModel) -> Result<Signed, String> {
    let Some(contract) = contract_of(model)? else {
        return Err("the document has no publication contract: nothing was signed off".into());
    };
    let approval = contract.approval;
    if approval.status != "approved" {
        return Err("the publication contract is not approved".into());
    }
    let Some(last) = approval.signatures.last() else {
        return Err(
            "the publication contract was approved without a signature: sign it off".into(),
        );
    };
    let mut by: Vec<String> = Vec::new();
    for s in approval
        .signatures
        .iter()
        .filter(|s| s.digest == last.digest)
    {
        if !by.iter().any(|b| name_key(b) == name_key(&s.by)) {
            by.push(s.by.clone());
        }
    }
    if approval.second_person && by.len() < 2 {
        return Err("the publication contract asks for two people to sign the same pages".into());
    }
    Ok(Signed {
        digest: last.digest.clone(),
        by,
        day: (last.at > 0.0).then(|| (last.at / 86_400_000.0) as i32),
    })
}

/// Sign `model`'s publication contract off as `options.by`, at `options.at`
/// or else the host's clock (`now`). Refused (an `Err`) when no one signs,
/// no one says when, or there is no contract to sign;
/// `blocked`, with the reasons, when the document does not meet its contract.
pub fn sign_off(
    model: &CanvasModel,
    options: &SignOffOptions,
    reports: &Reports,
    now: Option<i64>,
) -> Result<SignOff, String> {
    let by = options.by.split_whitespace().collect::<Vec<_>>().join(" ");
    if by.is_empty() {
        return Err("a sign-off names who signs (by)".into());
    }
    let at = options
        .at
        .or(now)
        .ok_or("there is no clock here: a sign-off says when (at, ms since 1970)")?;
    let Some(contract) = contract_of(model)? else {
        return Err("the document has no publication contract to sign off".into());
    };
    let checked = preflight(
        model,
        &PreflightOptions {
            profile: Some("contract".into()),
            ..Default::default()
        },
        reports,
    )?;
    let (contracts, others): (Vec<_>, Vec<_>) = checked
        .findings
        .iter()
        .filter(|f| f.severity == FindingSeverity::Error)
        .partition(|f| f.rule.starts_with("contract"));
    let worded = |found: Vec<&crate::Finding>| -> Vec<String> {
        found
            .iter()
            .map(|f| format!("{}: {}", f.rule, f.message))
            .collect()
    };
    let mut reasons = worded(contracts);
    if let Some(n) = options
        .data_errors
        .filter(|n| *n > 0 && contract.data_complete)
    {
        reasons.push(format!(
            "contract.data: the data has {n} issue(s); the contract asks for complete data"
        ));
    }
    // What the contract asks for and this check could not see is said, not
    // passed over.
    let unchecked: Vec<String> = checked
        .rules
        .iter()
        .filter(|r| r.state == "unavailable" && r.rule.starts_with("contract"))
        .filter(|r| !(r.rule == "contract.data" && options.data_errors.is_some()))
        .map(|r| format!("{}: {}", r.rule, r.why.as_deref().unwrap_or("not checked")))
        .collect();
    let digest = pages_digest(&model.digest_report());
    let mut report = json!({
        "status": "blocked",
        "by": by,
        "reasons": reasons,
        "unchecked": unchecked,
        "otherErrors": worded(others),
        "digest": digest,
    });
    if !reasons.is_empty() {
        return Ok(SignOff {
            report,
            label: None,
        });
    }

    // The label's own JSON is edited, so a field a newer editor wrote stays.
    let raw = model
        .scene()
        .designmap
        .labels
        .iter()
        .find(|(k, _)| k == CONTRACT_KEY)
        .map(|(_, v)| v.as_str())
        .unwrap_or_default();
    let mut envelope: Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;
    let approval = &mut envelope["data"]["approval"];
    if !approval.is_object() {
        *approval = json!({ "reviewers": [] });
    }
    let second_person = approval["secondPerson"] == true;
    let key = name_key(&by);
    let mut signatures: Vec<Value> = approval["signatures"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|s| s["digest"] == digest && s["by"].as_str().is_some_and(|b| name_key(b) != key))
        .cloned()
        .collect();
    let mut mine = json!({ "by": by, "at": at, "digest": digest, "verified": false });
    let note = options.note.as_deref().map(str::trim).unwrap_or_default();
    if !note.is_empty() {
        mine["note"] = note.into();
    }
    signatures.push(mine);
    let approved = !second_person || signatures.len() >= 2;
    approval["status"] = if approved { "approved" } else { "in-review" }.into();
    approval["by"] = by.into();
    approval["at"] = at.into();
    if note.is_empty() {
        approval.as_object_mut().map(|a| a.remove("note"));
    } else {
        approval["note"] = note.into();
    }
    approval["signatures"] = json!(signatures);
    report["status"] = if approved {
        "approved"
    } else {
        "awaitingSecond"
    }
    .into();
    report["signatures"] = json!(signatures);
    Ok(SignOff {
        report,
        label: Some(envelope.to_string()),
    })
}

/// [`sign_off`], its label written to `model` (one undo step): the report.
pub fn sign(
    model: &mut CanvasModel,
    options: &SignOffOptions,
    reports: &Reports,
    now: Option<i64>,
) -> Result<Value, String> {
    let out = sign_off(model, options, reports, now)?;
    if let Some(label) = out.label {
        model
            .apply_mutation(&Mutation::SetDocumentMetadata {
                key: CONTRACT_KEY.into(),
                value: Some(label),
                caller: None,
            })
            .map_err(|e| format!("the approval was not written: {e:?}"))?;
    }
    Ok(out.report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use paged_canvas::CanvasOptions;

    fn doc(contract: Value) -> CanvasModel {
        let s = paged_gen::samples::build("geometry").expect("a sample");
        let bytes = paged_gen::write_idml(&s).expect("writes");
        let mut m = CanvasModel::load("sign", &bytes, CanvasOptions::default()).expect("loads");
        if !contract.is_null() {
            write(&mut m, &json!({ "v": 1, "data": contract }).to_string());
        }
        m
    }

    fn write(m: &mut CanvasModel, label: &str) {
        m.apply_mutation(&Mutation::SetDocumentMetadata {
            key: CONTRACT_KEY.into(),
            value: Some(label.into()),
            caller: None,
        })
        .expect("the contract label");
    }

    /// Sign as `by` at `at`.
    fn sign(m: &mut CanvasModel, by: &str, at: i64) -> Value {
        let options = SignOffOptions {
            by: by.into(),
            ..Default::default()
        };
        let reports = Reports::of_model(m);
        super::sign(m, &options, &reports, Some(at)).expect("signs")
    }

    fn approval(m: &CanvasModel) -> Value {
        let labels = &m.scene().designmap.labels;
        let raw = &labels.iter().find(|(k, _)| k == CONTRACT_KEY).unwrap().1;
        serde_json::from_str::<Value>(raw).unwrap()["data"]["approval"].clone()
    }

    #[test]
    fn one_person_approves_and_the_name_is_recorded_as_typed() {
        let mut m = doc(json!({
            "standard": "pdf17",
            "later": { "kept": 1 },
            "approval": { "status": "draft", "reviewers": ["Production"] },
        }));
        let r = sign(&mut m, "  Ada   Reader ", 5);
        assert_eq!(r["status"], "approved", "{r}");
        // The sample names a font no machine serves: the contract does not
        // ask for it, and the answer says so.
        assert!(r["otherErrors"].as_array().is_some_and(|e| e
            .iter()
            .all(|e| !e.as_str().unwrap().starts_with("contract"))));
        let a = approval(&m);
        assert_eq!(a["status"], "approved");
        assert_eq!(a["by"], "Ada Reader");
        assert_eq!(a["at"], 5);
        assert_eq!(signed(&m).map(|s| s.day), Ok(Some(0)));
        assert_eq!(a["reviewers"], json!(["Production"]));
        assert_eq!(a["signatures"][0]["verified"], false);
        // Text, not a 64-bit number a JavaScript reader would round.
        let digest = a["signatures"][0]["digest"].as_str().unwrap();
        assert_eq!(digest, pages_digest(&m.digest_report()));
        assert_eq!(digest.len(), 16);
        let pages = signed(&m).unwrap();
        assert_eq!(
            (pages.digest.as_str(), pages.by),
            (digest, vec!["Ada Reader".to_string()])
        );
        // A field this engine does not know stays in the contract.
        let labels = &m.scene().designmap.labels;
        assert!(labels.iter().any(|(_, v)| v.contains("\"later\"")));
        assert!(contract_of(&m).unwrap().is_some());
    }

    #[test]
    fn a_second_person_signs_the_same_pages() {
        let mut m = doc(json!({
            "standard": "pdf17",
            "approval": { "status": "draft", "reviewers": [], "secondPerson": true },
        }));
        assert_eq!(sign(&mut m, "Ada Reader", 1)["status"], "awaitingSecond");
        assert_eq!(approval(&m)["status"], "in-review");
        assert!(signed(&m).unwrap_err().contains("not approved"));
        // The same name again, however it is typed, is the same person.
        assert_eq!(sign(&mut m, "ada  READER", 2)["status"], "awaitingSecond");
        let r = sign(&mut m, "Ben Writer", 3);
        assert_eq!(r["status"], "approved");
        assert_eq!(r["signatures"].as_array().unwrap().len(), 2);
        assert_eq!(signed(&m).unwrap().by, ["ada READER", "Ben Writer"]);
        // A label that says approved and holds one signature is not enough.
        let mut a = approval(&m);
        a["signatures"].as_array_mut().unwrap().remove(0);
        let label = json!({ "v": 1, "data": { "standard": "pdf17", "approval": a } });
        write(&mut m, &label.to_string());
        assert!(signed(&m).unwrap_err().contains("two people"));
    }

    #[test]
    fn a_signature_on_other_pages_no_longer_counts() {
        let mut m = doc(json!({
            "standard": "pdf17",
            "approval": { "status": "draft", "reviewers": [], "secondPerson": true },
        }));
        sign(&mut m, "Ada Reader", 1);
        let mut label = json!({ "v": 1, "data": {
            "standard": "pdf17", "approval": approval(&m),
        }});
        label["data"]["approval"]["signatures"][0]["digest"] = "other pages".into();
        write(&mut m, &label.to_string());
        let r = sign(&mut m, "Ben Writer", 2);
        assert_eq!(r["status"], "awaitingSecond");
        assert_eq!(r["signatures"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn a_broken_contract_is_not_signed() {
        let size = CanvasModel::pages(&doc(Value::Null))[0].size_pt;
        let mut m = doc(json!({
            "standard": "pdf17",
            "page": { "widthPt": size[0] + 10.0, "heightPt": size[1] },
            "approval": { "status": "draft", "reviewers": [] },
        }));
        let r = sign(&mut m, "Ada Reader", 1);
        assert_eq!(r["status"], "blocked");
        assert!(r["reasons"][0]
            .as_str()
            .unwrap()
            .starts_with("contract.page"));
        assert_eq!(approval(&m)["status"], "draft");
    }

    #[test]
    fn complete_data_is_the_runs_to_say() {
        let m = doc(json!({
            "standard": "pdf17",
            "dataComplete": true,
            "approval": { "status": "draft", "reviewers": [] },
        }));
        let at = |data_errors| {
            let options = SignOffOptions {
                by: "Ada".into(),
                data_errors,
                ..Default::default()
            };
            sign_off(&m, &options, &Reports::of_model(&m), Some(1))
                .unwrap()
                .report
        };
        assert_eq!(at(Some(2))["status"], "blocked");
        assert_eq!(at(Some(0))["unchecked"], json!([]));
        let unknown = at(None);
        assert_eq!(unknown["status"], "approved");
        assert!(unknown["unchecked"][0]
            .as_str()
            .unwrap()
            .starts_with("contract.data"));
    }

    #[test]
    fn no_name_and_no_contract_are_refused() {
        let m = doc(Value::Null);
        let sign = |by: &str| {
            let options = SignOffOptions {
                by: by.into(),
                ..Default::default()
            };
            sign_off(&m, &options, &Reports::of_model(&m), Some(1)).err()
        };
        assert!(sign(" ").unwrap().contains("names who signs"));
        assert!(sign("Ada").unwrap().contains("no publication contract"));
        let options = SignOffOptions {
            by: "Ada".into(),
            ..Default::default()
        };
        let untimed = sign_off(&m, &options, &Reports::of_model(&m), None).err();
        assert!(untimed.unwrap().contains("no clock"));
    }
}
