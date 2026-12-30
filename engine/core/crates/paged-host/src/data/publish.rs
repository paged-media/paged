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

//! The production run (engine ADR 1386): a candidate of the run (ADR 1382),
//! checked as it would be published (its preflight, the run's data findings
//! and the document's contract, ADR 1384), compared with an approved proof
//! when one is given (its digest), and only then applied to the document,
//! one undo step. A run that is not released writes nothing.

use anyhow::Result;
use serde_json::{json, Value};

use super::{apply, candidate, carried, held, ApplyRun, RunSource};
use crate::session::DocSession as Session;

/// Why a candidate may not be released: each error of its preflight and,
/// against an approved `proof` (a candidate's answer, or its `digest`), each
/// page whose drawing differs. Empty: it may be released.
pub fn verdict(candidate: &Value, proof: Option<&Value>) -> Vec<String> {
    let mut reasons: Vec<String> = candidate["preflight"]["findings"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|f| f["severity"] == "error")
        .map(|f| {
            format!(
                "{}: {}",
                f["rule"].as_str().unwrap_or("?"),
                f["message"].as_str().unwrap_or("")
            )
        })
        .collect();
    if let Some(proof) = proof {
        let want = if proof["digest"].is_object() {
            &proof["digest"]
        } else {
            proof
        };
        let have = &candidate["digest"];
        if want["combined"] != have["combined"] {
            let pages = |d: &Value| d["pageDigests"].as_object().cloned().unwrap_or_default();
            let (want, have) = (pages(want), pages(have));
            if want.len() != have.len() {
                reasons.push(format!(
                    "the publication has {} page(s), its approved proof {}",
                    have.len(),
                    want.len()
                ));
            } else {
                let changed: Vec<String> = have
                    .keys()
                    .enumerate()
                    .filter(|(_, id)| want.get(*id) != have.get(*id))
                    .map(|(i, _)| (i + 1).to_string())
                    .collect();
                reasons.push(format!(
                    "the publication differs from its approved proof on page(s) {}",
                    if changed.is_empty() {
                        "?".into()
                    } else {
                        changed.join(", ")
                    }
                ));
            }
        }
    }
    reasons
}

/// What an approved run must reproduce.
pub enum Proof<'a> {
    /// A candidate's JSON answer, or its `digest`.
    Candidate(&'a Value),
    /// The pages the document's own contract was signed for (engine ADR
    /// 1388): the files and the locale the caller does not name are the
    /// document's, as in every run, and, unless it names a date (`dated`),
    /// the day is that of the signature.
    Signed { dated: bool },
}

/// Publish `run` on `session`'s document: the candidate, its verdict and,
/// when nothing stands in the way, the apply. Answers the run's report:
/// `disposition` (`released` or `withheld`), the `reasons`, the `mode`
/// (`approved` against a proof, else `recurring`), the candidate's pages,
/// overset stories, preflight counts and digest, and the apply's report when
/// released, with whether the written document draws as its candidate did
/// (`reproduced`). Against the signature, `signed` says who signed.
pub fn publish(
    session: &mut Session,
    run: &mut ApplyRun<'_>,
    proof: Option<Proof<'_>>,
) -> Result<Value> {
    let document = held::Document::read(session)?;
    carried::complete(session, &document, run)?;
    let signed = match proof {
        Some(Proof::Signed { dated }) => {
            let signed = paged_preflight::sign_off::signed(session.model()?);
            if let (false, Ok(Some(day))) = (dated, signed.as_ref().map(|s| s.day)) {
                run.today = day;
            }
            Some(signed)
        }
        _ => None,
    };
    let sources: Vec<Value> = run.sources.iter().map(RunSource::row).collect();
    let (cand, _) = candidate(session, run)?;
    let mut reasons = verdict(
        &cand,
        match proof {
            Some(Proof::Candidate(value)) => Some(value),
            _ => None,
        },
    );
    match &signed {
        Some(Err(why)) => reasons.push(why.clone()),
        Some(Ok(s)) if paged_preflight::sign_off::pages_digest(&cand["digest"]) != s.digest => {
            reasons.push(format!(
                "the publication does not draw as the pages {} signed",
                s.by.join(" and ")
            ));
        }
        _ => {}
    }
    let mut report = json!({
        "disposition": if reasons.is_empty() { "released" } else { "withheld" },
        "reasons": reasons,
        "mode": if proof.is_some() { "approved" } else { "recurring" },
        "sources": sources,
        "candidate": {
            "pages": cand["pages"],
            "overset": cand["overset"],
            "digest": cand["digest"],
            "preflight": {
                "profile": cand["preflight"]["profile"],
                "ok": cand["preflight"]["ok"],
                "errors": cand["preflight"]["errors"],
                "warnings": cand["preflight"]["warnings"],
            },
        },
    });
    if let Some(Ok(s)) = signed {
        report["signed"] = json!({ "by": s.by, "digest": s.digest });
    }
    if report["disposition"] == "released" {
        let applied = apply(session, run)?;
        session.show_web_frames()?;
        let drawn = session.model()?.digest_report();
        report["reproduced"] = json!(drawn["pageDigests"] == cand["digest"]["pageDigests"]);
        report["apply"] = applied;
    }
    Ok(report)
}

/// The engine's version a manifest names: the release's when the build was
/// told one (`PAGED_RELEASE_VERSION`, as `paged --version`), else the
/// workspace's.
pub const ENGINE_VERSION: &str = match option_env!("PAGED_RELEASE_VERSION") {
    Some(v) => v,
    None => env!("CARGO_PKG_VERSION"),
};

/// The manifest a released run writes after its output (engine ADR 1386):
/// what was published, from what, by which engine. `output` is the output's
/// bytes as written (read back), `name` its file name, `report` the run's.
pub fn manifest(report: &Value, name: &str, output: &[u8], engine: &str) -> Value {
    let apply = &report["apply"];
    json!({
        "v": 1,
        "output": { "file": name, "bytes": output.len(), "sha256": super::sha256_hex(output) },
        "engine": engine,
        "mode": report["mode"],
        "digest": report["candidate"]["digest"]["combined"],
        "evaluationDate": apply["evaluationDate"],
        "locale": apply["locale"],
        "record": apply["record"],
        "key": apply["key"],
        "sources": report["sources"],
        "proof": report["proofSha256"].as_str().map(|sha| json!({ "sha256": sha })),
        "signed": report["signed"],
    })
}

#[cfg(test)]
mod tests {
    use super::verdict;
    use serde_json::json;

    fn cand(digest: u64, pages: &[(&str, u64)], errors: &[(&str, &str)]) -> serde_json::Value {
        json!({
            "digest": {
                "combined": digest,
                "pageDigests": pages.iter().map(|(p, d)| (p.to_string(), json!(d))).collect::<serde_json::Map<_, _>>(),
            },
            "preflight": {
                "findings": errors
                    .iter()
                    .map(|(r, m)| json!({ "rule": r, "severity": "error", "message": m }))
                    .chain([json!({ "rule": "contract.approval", "severity": "info", "message": "in review" })])
                    .collect::<Vec<_>>(),
            },
        })
    }

    #[test]
    fn a_candidate_is_released_only_without_errors_and_as_its_proof_drew_it() {
        let good = cand(7, &[("p1", 1), ("p2", 2)], &[]);
        assert!(verdict(&good, None).is_empty());
        assert!(verdict(&good, Some(&good)).is_empty());
        // A proof given as its bare digest is read the same.
        assert!(verdict(&good, Some(&good["digest"])).is_empty());
        let bad = cand(7, &[("p1", 1)], &[("text.overset", "the title is overset")]);
        assert_eq!(verdict(&bad, None), ["text.overset: the title is overset"]);
        let changed = cand(8, &[("p1", 1), ("p2", 3)], &[]);
        assert_eq!(
            verdict(&changed, Some(&good)),
            ["the publication differs from its approved proof on page(s) 2"]
        );
        let longer = cand(9, &[("p1", 1), ("p2", 2), ("p3", 4)], &[]);
        assert_eq!(
            verdict(&longer, Some(&good)),
            ["the publication has 3 page(s), its approved proof 2"]
        );
    }
}
