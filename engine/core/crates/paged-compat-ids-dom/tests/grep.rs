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

//! Engine ADR 1346 — InDesign's GREP in paged's adapter, compared with
//! InDesign. `tests/grep/script.jsx` runs every pattern of
//! `tests/grep/patterns.json` (`story.findGrep()`, and `changeGrep()` for
//! the change cases) on one multilingual text; `recorded/indesign.json` is
//! what InDesign answered (`tooling/oracle/indesign/scripting/record-grep.mjs`).
//! The same script runs here. A pattern agrees when its hits (`[index,
//! contents]`), and for a change case the changed ranges and the story
//! after, are InDesign's, or both raise the same error number. At least 95 %
//! must agree, and the patterns that differ are exactly the ones
//! `tests/grep/differences.json` explains: a pattern fixed leaves that
//! list, a new difference enters it with its reason.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use paged_compat_ids_dom::{run, IdsValue, Language, Origin, RunBudget, RunRequest};
use paged_host_api::TestHost;
use serde_json::Value;
use sha2::{Digest, Sha256};

fn cases() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/grep")
}

fn read(name: &str) -> Vec<u8> {
    std::fs::read(cases().join(name)).unwrap_or_else(|e| panic!("{name}: {e}"))
}

fn sha256(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// JSON with every character beyond ASCII as a `\u` escape: the argument
/// the recorder hands InDesign.
fn ascii_json(value: &Value) -> String {
    let mut out = String::new();
    for c in value.to_string().chars() {
        if c.is_ascii() {
            out.push(c);
        } else {
            let mut units = [0u16; 2];
            for u in c.encode_utf16(&mut units) {
                out.push_str(&format!("\\u{u:04x}"));
            }
        }
    }
    out
}

fn host() -> (tempfile::TempDir, TestHost) {
    let dir = tempfile::tempdir().unwrap();
    let engine = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let options = paged_canvas::CanvasOptions {
        font_registry: paged_canvas::font_registry_from_paths(&[
            engine.join("corpus/fonts/OpenSans.ttf")
        ]),
        ..Default::default()
    };
    let host = TestHost::with_options(dir.path(), options);
    (dir, host)
}

/// Where a pattern's result in paged parts from InDesign's, if it does.
fn difference(paged: &Value, indesign: &Value) -> Option<String> {
    let error = |v: &Value| v.get("error").map(|e| e.get("number").cloned());
    match (error(paged), error(indesign)) {
        (None, None) => {}
        (Some(a), Some(b)) if a == b => return None,
        (a, b) => {
            let show = |e: Option<Option<Value>>| match e {
                Some(n) => format!("error {}", n.unwrap_or(Value::Null)),
                None => "no error".into(),
            };
            return Some(format!("{} (InDesign: {})", show(a), show(b)));
        }
    }
    for key in ["hits", "changed", "after"] {
        if paged.get(key) != indesign.get(key) {
            return Some(format!(
                "{key}: {} (InDesign: {})",
                short(paged.get(key)),
                short(indesign.get(key))
            ));
        }
    }
    None
}

fn short(v: Option<&Value>) -> String {
    let s = v.map_or("-".into(), |v| v.to_string());
    if s.chars().count() > 90 {
        format!("{}…", s.chars().take(90).collect::<String>())
    } else {
        s
    }
}

#[test]
fn grep_finds_and_changes_as_indesign_does() {
    let script = read("script.jsx");
    let patterns_bytes = read("patterns.json");
    let recorded: Value = serde_json::from_slice(&read("recorded/indesign.json")).unwrap();
    assert_eq!(
        recorded["scriptSha256"].as_str(),
        Some(sha256(&script).as_str()),
        "script.jsx changed since its recording: re-record with record-grep.mjs"
    );
    assert_eq!(
        recorded["patternsSha256"].as_str(),
        Some(sha256(&patterns_bytes).as_str()),
        "patterns.json changed since its recording: re-record with record-grep.mjs"
    );
    let patterns: Value = serde_json::from_slice(&patterns_bytes).unwrap();
    let patterns = patterns.as_array().expect("patterns.json is an array");
    let explained: BTreeMap<String, String> =
        serde_json::from_slice(&read("differences.json")).unwrap();

    let (_dir, mut host) = host();
    let out = run(
        &mut host,
        RunRequest {
            language: Language::ExtendScript,
            source: String::from_utf8(script).unwrap(),
            origin: Origin::Text,
            args: vec![(
                "patterns".into(),
                ascii_json(&Value::Array(patterns.clone())),
            )],
            budget: RunBudget {
                wall_clock_ms: Some(600_000),
                ..RunBudget::default()
            },
        },
    );
    assert!(out.error.is_none(), "the script failed: {:?}", out.error);
    let IdsValue::String(text) = out.result else {
        panic!("the script answered {:?}", out.result);
    };
    // PAGED_GREP_DUMP=<file> keeps paged's answers for a closer look.
    if let Some(path) = std::env::var_os("PAGED_GREP_DUMP") {
        std::fs::write(path, &text).unwrap();
    }
    let paged: Value = serde_json::from_str(&text).unwrap();

    let mut differing = BTreeSet::new();
    let mut table = String::new();
    for p in patterns {
        let id = p["id"].as_str().unwrap();
        let theirs = &recorded["results"][id];
        assert!(!theirs.is_null(), "{id} is not recorded");
        let ours = &paged["results"][id];
        let status = match difference(ours, theirs) {
            None => "same".to_string(),
            Some(d) => {
                differing.insert(id.to_string());
                d
            }
        };
        table.push_str(&format!(
            "{id:<24} {:<28} {status}\n",
            short(Some(&p["find"]))
        ));
    }
    println!("{table}");
    let same = patterns.len() - differing.len();
    println!(
        "{same} of {} patterns as InDesign ({:.1} %)",
        patterns.len(),
        100.0 * same as f64 / patterns.len() as f64
    );
    let expected: BTreeSet<String> = explained.keys().cloned().collect();
    let fixed: Vec<_> = expected.difference(&differing).collect();
    let new: Vec<_> = differing.difference(&expected).collect();
    assert!(
        fixed.is_empty() && new.is_empty(),
        "differences.json is stale: now as InDesign {fixed:?}; differing without a reason {new:?}"
    );
    assert!(
        same * 100 >= patterns.len() * 95,
        "only {same} of {} patterns as InDesign",
        patterns.len()
    );
}
