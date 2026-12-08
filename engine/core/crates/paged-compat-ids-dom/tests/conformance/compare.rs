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

//! The comparison of a run with its recording, dimension by dimension:
//!
//! | Dimension | Pass when |
//! |---|---|
//! | `result` | the completion value and its type are InDesign's; numbers as ExtendScript prints them (15 significant digits) |
//! | `console` | the console's lines are InDesign's |
//! | `error` | both end without an error, or the error fields the case names are InDesign's |
//! | `state` | the state dumps agree: text exactly, numbers within the case's geometry tolerance |
//! | `exports` | the same files were left; those compared by bytes have InDesign's digest, those compared by presence exist |
//! | `pdf` | each PDF export has InDesign's page count and every page is within the case's ΔE and SSIM thresholds |
//!
//! A dimension a case does not have is `n/a`; one that cannot be measured
//! here (no `pdftoppm`) is `unavailable`, never a pass.

use std::collections::BTreeMap;
use std::path::Path;

use serde_json::Value;

use super::case::{digest, Case, ExportCompare, Recording};
use super::runner::Observation;

/// The dimensions, in the order reports list them.
pub const DIMENSIONS: [&str; 6] = ["result", "console", "error", "state", "exports", "pdf"];

/// One dimension's verdict.
#[derive(Debug, Clone, PartialEq)]
pub enum Verdict {
    Pass,
    Fail(String),
    NotApplicable,
    Unavailable(String),
}

impl Verdict {
    pub fn status(&self) -> &'static str {
        match self {
            Verdict::Pass => "pass",
            Verdict::Fail(_) => "fail",
            Verdict::NotApplicable => "n/a",
            Verdict::Unavailable(_) => "unavailable",
        }
    }
}

/// A number as ExtendScript prints it: 15 significant digits.
pub fn printed(n: f64) -> f64 {
    if n == 0.0 || !n.is_finite() {
        return n;
    }
    format!("{n:.14e}").parse().unwrap_or(n)
}

/// Where `a` (InDesign's) and `b` (paged's) part, or `None`; numbers
/// compare by `same`.
fn diverge(a: &Value, b: &Value, path: &str, same: &dyn Fn(f64, f64) -> bool) -> Option<String> {
    let short = |v: &Value| {
        let s = v.to_string();
        if s.chars().count() > 80 {
            format!("{}…", s.chars().take(80).collect::<String>())
        } else {
            s
        }
    };
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => {
            let (x, y) = (
                x.as_f64().unwrap_or(f64::NAN),
                y.as_f64().unwrap_or(f64::NAN),
            );
            (!same(x, y)).then(|| format!("{path}: InDesign {x}, paged {y}"))
        }
        (Value::Array(x), Value::Array(y)) => {
            if x.len() != y.len() {
                return Some(format!(
                    "{path}: InDesign {} item(s) {}, paged {} {}",
                    x.len(),
                    short(a),
                    y.len(),
                    short(b)
                ));
            }
            x.iter()
                .zip(y)
                .enumerate()
                .find_map(|(i, (p, q))| diverge(p, q, &format!("{path}[{i}]"), same))
        }
        (Value::Object(x), Value::Object(y)) => {
            let keys: std::collections::BTreeSet<&String> = x.keys().chain(y.keys()).collect();
            keys.into_iter().find_map(|k| {
                let null = Value::Null;
                diverge(
                    x.get(k).unwrap_or(&null),
                    y.get(k).unwrap_or(&null),
                    &format!("{path}.{k}"),
                    same,
                )
            })
        }
        _ if a == b => None,
        _ => Some(format!("{path}: InDesign {}, paged {}", short(a), short(b))),
    }
}

fn verdict(found: Option<String>) -> Verdict {
    found.map_or(Verdict::Pass, Verdict::Fail)
}

fn result(case: &Case, rec: &Recording, obs: &Observation) -> Verdict {
    if rec.result_type != obs.result_type {
        return Verdict::Fail(format!(
            "type: InDesign {}, paged {} ({})",
            rec.result_type, obs.result_type, obs.result
        ));
    }
    let within = case.config.compare.numbers;
    verdict(diverge(&rec.result, &obs.result, "result", &|x, y| {
        printed(x) == printed(y) || (x - y).abs() <= within
    }))
}

fn lines(text: &str) -> Vec<&str> {
    let mut lines: Vec<&str> = text.split('\n').collect();
    if lines.last() == Some(&"") {
        lines.pop();
    }
    lines
}

fn console(rec: &Recording, obs: &Observation) -> Verdict {
    let (a, b) = (lines(&rec.console), lines(&obs.console));
    if a == b {
        return Verdict::Pass;
    }
    let at = a
        .iter()
        .zip(&b)
        .position(|(x, y)| x != y)
        .unwrap_or(a.len().min(b.len()));
    Verdict::Fail(format!(
        "line {}: InDesign {:?}, paged {:?}",
        at + 1,
        a.get(at).copied().unwrap_or("(none)"),
        b.get(at).copied().unwrap_or("(none)")
    ))
}

fn error(case: &Case, rec: &Recording, obs: &Observation) -> Verdict {
    match (&rec.error, &obs.error) {
        (None, None) => Verdict::Pass,
        (None, Some(e)) => Verdict::Fail(format!(
            "InDesign ran without an error; paged: {} {}",
            e["number"], e["message"]
        )),
        (Some(e), None) => Verdict::Fail(format!(
            "InDesign: {} {}; paged ran without an error",
            e["number"], e["message"]
        )),
        (Some(a), Some(b)) => {
            // A surface compares the fields it carries (SOAP's answer has
            // the number and the message, not the line).
            let carried = |f: &str| obs.error_fields.as_ref().is_none_or(|c| c.contains(&f));
            for field in case.config.compare.error.iter().filter(|f| carried(f)) {
                let (x, y) = (&a[field.as_str()], &b[field.as_str()]);
                if x != y && !(x.is_number() && y.is_number() && x.as_f64() == y.as_f64()) {
                    return Verdict::Fail(format!("{field}: InDesign {x}, paged {y}"));
                }
            }
            Verdict::Pass
        }
    }
}

fn state(case: &Case, rec: &Recording, obs: &Observation) -> Verdict {
    if !case.config.compare.state {
        return Verdict::NotApplicable;
    }
    let tolerance = case.config.compare.geometry;
    let (Some(a), Some(b)) = (&rec.state, &obs.state) else {
        return Verdict::Fail("no state dump".into());
    };
    verdict(diverge(a, b, "state", &|x, y| (x - y).abs() <= tolerance))
}

fn exports(case: &Case, rec: &Recording, obs: &Observation) -> Verdict {
    if rec.exports.is_empty() && obs.exports.is_empty() {
        return Verdict::NotApplicable;
    }
    // InDesign leaves its font cache list (`AdobeFnt*.lst`) in a document's
    // `Document fonts/` folder when it activates the fonts there: its own
    // bookkeeping, no output of the script (engine ADR 1333).
    let cache = |p: &&str| {
        let name = p.rsplit('/').next().unwrap_or(p);
        name.starts_with("AdobeFnt") && name.ends_with(".lst")
    };
    let recorded: Vec<&str> = rec
        .exports
        .iter()
        .map(|e| e.path.as_str())
        .filter(|p| !cache(p))
        .collect();
    if recorded.is_empty() && obs.exports.is_empty() {
        return Verdict::NotApplicable;
    }
    let observed: Vec<&str> = obs.exports.iter().map(|e| e.path.as_str()).collect();
    let missing: Vec<&str> = recorded
        .iter()
        .filter(|p| !observed.contains(p))
        .copied()
        .collect();
    let extra: Vec<&str> = observed
        .iter()
        .filter(|p| !recorded.contains(p))
        .copied()
        .collect();
    if !missing.is_empty() || !extra.is_empty() {
        return Verdict::Fail(format!("files: missing {missing:?}, unexpected {extra:?}"));
    }
    for declared in &case.config.export {
        if declared.compare != ExportCompare::Bytes {
            continue;
        }
        let want = rec.exports.iter().find(|e| e.path == declared.path);
        let got = obs.exports.iter().find(|e| e.path == declared.path);
        match (want, got) {
            (Some(w), Some(g)) if w.sha256 == digest(&g.bytes) => {}
            (Some(w), Some(g)) => {
                return Verdict::Fail(format!(
                    "{}: {} bytes, InDesign wrote {}",
                    declared.path,
                    g.bytes.len(),
                    w.bytes
                ))
            }
            _ => return Verdict::Fail(format!("{}: not written", declared.path)),
        }
    }
    Verdict::Pass
}

fn pdf(case: &Case, obs: &Observation, pdftoppm: Option<&Path>) -> Verdict {
    let declared: Vec<_> = case
        .config
        .export
        .iter()
        .filter(|e| e.compare == ExportCompare::Pdf)
        .collect();
    if declared.is_empty() {
        return Verdict::NotApplicable;
    }
    for e in &declared {
        let Some(got) = obs.exports.iter().find(|x| x.path == e.path) else {
            return Verdict::Fail(format!("paged wrote no {}", e.path));
        };
        let Some(tool) = pdftoppm else {
            return Verdict::Unavailable("pdftoppm is not on PATH".into());
        };
        let name = Path::new(&e.path)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let reference = case.dir.join("recorded").join(name);
        match super::pdf::compare(tool, &reference, &got.bytes, &case.config.pdf) {
            Ok(None) => {}
            Ok(Some(why)) => return Verdict::Fail(format!("{}: {why}", e.path)),
            Err(why) => return Verdict::Fail(format!("{}: {why}", e.path)),
        }
    }
    Verdict::Pass
}

/// Every dimension's verdict for one case.
pub fn compare(
    case: &Case,
    rec: &Recording,
    obs: &Observation,
    pdftoppm: Option<&Path>,
) -> BTreeMap<&'static str, Verdict> {
    let policy = &case.config.compare;
    let mut out = BTreeMap::new();
    out.insert(
        "result",
        if policy.result {
            result(case, rec, obs)
        } else {
            Verdict::NotApplicable
        },
    );
    out.insert(
        "console",
        if policy.console {
            console(rec, obs)
        } else {
            Verdict::NotApplicable
        },
    );
    out.insert("error", error(case, rec, obs));
    out.insert("state", state(case, rec, obs));
    out.insert("exports", exports(case, rec, obs));
    out.insert("pdf", pdf(case, obs, pdftoppm));
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn numbers_compare_as_extendscript_prints_them() {
        assert_eq!(printed(0.1 + 0.2), printed(0.3));
        assert_ne!(printed(0.3), printed(0.31));
        assert_eq!(printed(523.276), 523.276);
    }

    #[test]
    fn values_part_where_they_differ() {
        let same = |x: f64, y: f64| (x - y).abs() <= 0.01;
        assert_eq!(
            diverge(&json!([1, [2, 3.001]]), &json!([1, [2, 3.0]]), "r", &same),
            None
        );
        assert_eq!(
            diverge(&json!({"a": [1, "x"]}), &json!({"a": [1, "y"]}), "s", &same).as_deref(),
            Some("s.a[1]: InDesign \"x\", paged \"y\"")
        );
        assert!(diverge(&json!([1]), &json!([1, 2]), "r", &same)
            .unwrap()
            .contains("1 item(s)"));
        assert_eq!(lines("a\nb\n"), vec!["a", "b"]);
        assert_eq!(lines("a\nb"), vec!["a", "b"]);
        assert!(lines("").is_empty());
    }
}
