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

//! The conformance ratchet (`paged.ids-conformance/1`): per case and
//! dimension, `pass`, `n/a` or `{"fail": reason}`. It only rises: a
//! dimension that passed and fails is a regression, and one that failed
//! and passes fails too until the ratchet records it
//! (`PAGED_IDS_CONFORMANCE_WRITE=1` rewrites the file from the run). The
//! reasons document where each case stands; the statuses are what is held.

use std::collections::BTreeMap;
use std::path::Path;

use serde_json::{json, Map, Value};

use crate::compare::{Verdict, DIMENSIONS};

/// The verdicts of a run, by case.
pub type Verdicts = BTreeMap<String, (Vec<String>, BTreeMap<&'static str, Verdict>)>;

pub const SCHEMA: &str = "paged.ids-conformance/1";

/// The ratchet's JSON for `verdicts`.
pub fn to_json(runner: &str, verdicts: &Verdicts) -> Value {
    let mut cases = Map::new();
    let mut passing = 0;
    let mut totals: BTreeMap<&str, BTreeMap<&str, u32>> = BTreeMap::new();
    for (name, (covers, dims)) in verdicts {
        let mut entry = Map::new();
        entry.insert("covers".into(), json!(covers));
        let mut all = true;
        for d in DIMENSIONS {
            let v = &dims[d];
            *totals.entry(d).or_default().entry(v.status()).or_default() += 1;
            all &= matches!(v, Verdict::Pass | Verdict::NotApplicable);
            entry.insert(
                d.into(),
                match v {
                    Verdict::Fail(why) => json!({ "fail": why }),
                    other => json!(other.status()),
                },
            );
        }
        passing += u32::from(all);
        cases.insert(name.clone(), Value::Object(entry));
    }
    json!({
        "schema": SCHEMA,
        "about": "The InDesign Server scripting conformance ratchet (engine ADR 1326): each case of engine/core/corpus/ids-scripts replayed through a runner and compared with InDesign's recording, per dimension. Statuses only rise; PAGED_IDS_CONFORMANCE_WRITE=1 cargo nextest run -p paged-compat-ids-dom --test conformance rewrites this file.",
        "runner": runner,
        "cases": verdicts.len(),
        "passing": passing,
        "dimensions": totals,
        "results": cases,
    })
}

/// The status a ratchet entry holds.
fn status(v: &Value) -> &str {
    match v {
        Value::String(s) => s,
        Value::Object(o) if o.contains_key("fail") => "fail",
        _ => "?",
    }
}

/// How `verdicts` stand against the ratchet at `path`: the regressions,
/// the dimensions that pass unexpectedly, and the cases only one of them
/// has. Unavailable dimensions are not held.
pub fn check(path: &Path, verdicts: &Verdicts) -> Vec<String> {
    let committed: Value = match std::fs::read_to_string(path) {
        Ok(text) => match serde_json::from_str(&text) {
            Ok(v) => v,
            Err(e) => return vec![format!("{}: {e}", path.display())],
        },
        Err(e) => return vec![format!("no ratchet at {}: {e}", path.display())],
    };
    let empty = Map::new();
    let results = committed["results"].as_object().unwrap_or(&empty);
    let mut problems = Vec::new();
    for name in results.keys() {
        if !verdicts.contains_key(name) {
            problems.push(format!("{name}: in the ratchet, but no such case"));
        }
    }
    for (name, (_, dims)) in verdicts {
        let Some(entry) = results.get(name) else {
            problems.push(format!("{name}: a case the ratchet does not list"));
            continue;
        };
        for d in DIMENSIONS {
            let now = &dims[d];
            if matches!(now, Verdict::Unavailable(_)) {
                continue;
            }
            let was = status(&entry[d]);
            if was == now.status() {
                continue;
            }
            let detail = match now {
                Verdict::Fail(why) => format!(": {why}"),
                _ => String::new(),
            };
            let what = match (was, now.status()) {
                ("pass", _) => "regressed",
                (_, "pass") => "passes unexpectedly (record it in the ratchet)",
                _ => "changed",
            };
            problems.push(format!(
                "{name} / {d}: {what}, was {was}, now {}{detail}",
                now.status()
            ));
        }
    }
    problems
}

/// The run as a table, one line per case.
pub fn table(verdicts: &Verdicts) -> String {
    let mut out = format!("{:<20}", "case");
    for d in DIMENSIONS {
        out.push_str(&format!(" {d:<12}"));
    }
    out.push('\n');
    for (name, (_, dims)) in verdicts {
        out.push_str(&format!("{name:<20}"));
        for d in DIMENSIONS {
            out.push_str(&format!(" {:<12}", dims[d].status()));
        }
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(result: Verdict) -> Verdicts {
        let mut dims = BTreeMap::new();
        for d in DIMENSIONS {
            dims.insert(d, Verdict::NotApplicable);
        }
        dims.insert("result", result);
        BTreeMap::from([("case".to_string(), (vec![], dims))])
    }

    #[test]
    fn the_ratchet_only_rises() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("r.json");
        std::fs::write(
            &path,
            to_json("adapter", &run(Verdict::Fail("x".into()))).to_string(),
        )
        .unwrap();
        assert!(
            check(&path, &run(Verdict::Fail("y".into()))).is_empty(),
            "a reason may change"
        );
        let up = check(&path, &run(Verdict::Pass));
        assert!(up[0].contains("passes unexpectedly"), "{up:?}");
        std::fs::write(&path, to_json("adapter", &run(Verdict::Pass)).to_string()).unwrap();
        let down = check(&path, &run(Verdict::Fail("broke".into())));
        assert!(
            down[0].contains("regressed") && down[0].contains("broke"),
            "{down:?}"
        );
        assert!(check(&path, &run(Verdict::Unavailable("no tool".into()))).is_empty());
        let mut more = run(Verdict::Pass);
        more.insert("other".into(), more["case"].clone());
        assert!(check(&path, &more)[0].contains("does not list"));
    }
}
