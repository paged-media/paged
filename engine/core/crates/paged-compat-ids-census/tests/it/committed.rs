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

//! The committed records against what they were made from. Regenerating the
//! census needs the network (the sources are fetched), so CI cannot; it
//! checks instead that the committed census was made from the committed
//! `sources.toml` (its sha256), that it keeps the privacy rule, and that the
//! desktop semantics recording was made by the committed probe.

use std::path::Path;

use paged_compat_ids_census::sources;
use serde_json::Value;
use sha2::{Digest, Sha256};

fn census() -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/reference/ids-census.json");
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    serde_json::from_str(&text).expect("ids-census.json is JSON")
}

#[test]
fn the_committed_census_was_made_from_sources_toml() {
    let (file, sha) = sources::load(&sources::sources_path()).expect("sources.toml");
    let c = census();
    assert_eq!(c["schema"], "paged.ids-census/1");
    assert_eq!(
        c["input"]["sourcesSha256"], sha,
        "sources.toml changed since the census was made: \
         `cargo run -p paged-compat-ids-census -- fetch` and `-- public`, and commit both"
    );
    let rows = c["sources"].as_array().expect("sources");
    assert_eq!(rows.len(), file.sources.len());
    for (row, s) in rows.iter().zip(&file.sources) {
        assert_eq!(row["name"], s.name.as_str());
        assert_eq!(row["commit"], s.commit.as_str());
        assert_eq!(row["license"], s.license.as_str());
    }
    let hash = c["input"]["inputSha256"].as_str().unwrap_or("");
    assert!(hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()));
}

#[test]
fn the_committed_census_keeps_the_privacy_rule() {
    let c = census();
    assert_eq!(c["rules"]["minScripts"], 3);
    assert_eq!(c["rules"]["minRepositories"], 2);
    let members = c["members"].as_object().expect("members");
    for (name, m) in members {
        assert!(
            m["scripts"].as_u64().unwrap() >= 3,
            "{name}: fewer than 3 scripts"
        );
        assert!(
            m["repos"].as_u64().unwrap() >= 2,
            "{name}: fewer than 2 repositories"
        );
        let mut chars = name.chars();
        assert!(
            chars
                .next()
                .is_some_and(|c| c.is_ascii_alphabetic() || c == '_' || c == '$')
                && chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$'),
            "{name}: not an identifier"
        );
    }
    let t = &c["totals"];
    assert_eq!(t["membersKept"].as_u64().unwrap() as usize, members.len());
    let scripts: u64 = c["sources"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["scripts"].as_u64().unwrap())
        .sum();
    assert_eq!(t["scripts"].as_u64().unwrap(), scripts);
    let by_method = ["parsed", "lexical", "jsxbin"]
        .iter()
        .map(|k| t[*k].as_u64().unwrap())
        .sum::<u64>();
    assert_eq!(by_method, scripts);
    // Engine ADR 1359 — one row per script, each a set of indices into
    // the kept members and the two marks; nothing else.
    let rows = c["scripts"]["rows"].as_array().expect("script rows");
    assert_eq!(rows.len() as u64, scripts);
    for r in rows {
        let row = r.as_object().expect("a row");
        assert!(row
            .keys()
            .all(|k| ["m", "scriptUI", "jsxbin"].contains(&k.as_str())));
        let m: Vec<u64> = row["m"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| i.as_u64().unwrap())
            .collect();
        assert!(m.windows(2).all(|w| w[0] < w[1]), "a sorted set");
        assert!(m.iter().all(|i| (*i as usize) < members.len()));
    }
}

#[test]
fn the_semantics_recording_is_of_the_committed_probe() {
    let dir = paged_test_resources::repo_root().join("tooling/oracle/indesign/scripting");
    let probe = std::fs::read(dir.join("semantics-probe.jsx")).expect("the probe");
    let text = std::fs::read_to_string(dir.join("recorded/semantics.json")).expect("the recording");
    let rec: Value = serde_json::from_str(&text).expect("the recording is JSON");
    assert_eq!(rec["schema"], "paged.ids-semantics/1");
    let sha: String = Sha256::digest(&probe)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    assert_eq!(
        rec["probe"]["sha256"], sha,
        "semantics-probe.jsx changed since the recording: re-record with record.sh"
    );
    let obs = rec["observations"].as_array().expect("observations");
    let mut ids = std::collections::BTreeSet::new();
    for o in obs {
        let id = o["id"].as_str().expect("an id");
        assert!(ids.insert(id), "{id} recorded twice");
        assert!(o.get("value").is_some() != o.get("error").is_some(), "{id}");
    }
}
