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

//! The extractor on hand-written fixture scripts (`tests/fixtures/scripts`,
//! two directories standing for two repositories), which between them use
//! every feature flag.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use paged_compat_ids_census::census::{self, Census, Rules};
use paged_compat_ids_census::preprocess::Host;
use paged_compat_ids_census::usage::Feature;
use paged_compat_ids_census::{analyse, Language, Method, ScriptReport};

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/scripts")
}

fn report(rel: &str) -> ScriptReport {
    let path = fixtures().join(rel);
    let bytes = std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let ext = paged_compat_ids_census::is_script(rel).expect("a script extension");
    analyse(&ext, &bytes)
}

fn flags(r: &ScriptReport) -> BTreeSet<Feature> {
    r.usage.flags.clone()
}

#[test]
fn the_feature_script_parses_and_flags_what_it_uses() {
    let r = report("alpha/features.jsx");
    assert_eq!(r.method, Method::Parsed, "{:?}", r.parse_error);
    assert_eq!(r.host, Host::InDesign);
    assert_eq!(r.language, Language::ExtendScript);
    let expected = [
        Feature::Include,
        Feature::TargetEngine,
        Feature::Dollar,
        Feature::FileFolder,
        Feature::TripleQuote,
        Feature::XmlClass,
        Feature::UnitValue,
        Feature::DoScriptLanguage,
        Feature::DoScript,
        Feature::Socket,
        Feature::ScriptUi,
        Feature::ActiveDocument,
        Feature::Selection,
        Feature::ScriptArgs,
        Feature::ExportFile,
        Feature::Place,
        Feature::DataMerge,
        Feature::FindChangeGrep,
        Feature::FindChangeText,
    ];
    let got = flags(&r);
    for f in expected {
        assert!(got.contains(&f), "{} not flagged; flags: {got:?}", f.name());
    }
    assert!(!got.contains(&Feature::E4x) && !got.contains(&Feature::Uxp));
    let u = &r.usage;
    assert!(u.set.contains("geometricBounds") && u.set.contains("contents"));
    assert!(u.get.contains("label") && u.set.contains("label"));
    assert!(u.call.contains("exportFile") && u.call.contains("findGrep") && u.call.contains("add"));
    // Only written: a plain assignment is no read.
    assert!(!u.get.contains("findWhat") && u.set.contains("findWhat"));
    assert!(u.get.contains("PDF_TYPE") && u.get.contains("ENTIRE_SCRIPT"));
}

#[test]
fn e4x_falls_back_to_the_lexical_scan() {
    let r = report("alpha/e4x.jsx");
    assert_eq!(r.method, Method::Lexical);
    assert!(r.parse_error.is_some());
    let got = flags(&r);
    assert!(got.contains(&Feature::E4x) && got.contains(&Feature::ActiveDocument));
    assert!(r.usage.call.contains("add") && r.usage.set.contains("label"));
    assert!(r.usage.get.contains("pages") && r.usage.get.contains("textFrames"));
}

#[test]
fn a_compiled_script_is_counted_and_not_read() {
    let r = report("alpha/compiled.jsxbin");
    assert_eq!(r.method, Method::Jsxbin);
    assert_eq!(r.language, Language::Jsxbin);
    assert!(flags(&r).contains(&Feature::Jsxbin));
    assert!(r.usage.members().is_empty());
}

#[test]
fn legacy_syntax_parses_with_annex_b() {
    let r = report("alpha/library.jsxinc");
    assert_eq!(r.method, Method::Parsed, "{:?}", r.parse_error);
    assert!(r.usage.call.contains("everyItem"));
}

#[test]
fn uxp_scripts_and_modules_parse() {
    for rel in ["beta/uxp.idjs", "beta/module.idjs"] {
        let r = report(rel);
        assert_eq!(r.method, Method::Parsed, "{rel}: {:?}", r.parse_error);
        assert_eq!(r.language, Language::Uxp, "{rel}");
        assert!(r.usage.call.contains("add"), "{rel}");
    }
}

#[test]
fn another_hosts_script_is_recognised() {
    assert_eq!(report("alpha/other-host.jsx").host, Host::Photoshop);
}

#[test]
fn the_fixtures_cover_every_feature_flag() {
    let all: BTreeSet<Feature> = [
        "alpha/features.jsx",
        "alpha/e4x.jsx",
        "alpha/compiled.jsxbin",
        "alpha/library.jsxinc",
        "beta/uxp.idjs",
        "beta/module.idjs",
    ]
    .iter()
    .flat_map(|rel| flags(&report(rel)))
    .collect();
    for f in Feature::ALL {
        assert!(all.contains(&f), "no fixture uses {}", f.name());
    }
}

#[test]
fn the_census_dedupes_drops_other_hosts_and_withholds_rare_names() {
    let mut c = Census::new();
    census::add_dir(&mut c, "alpha", &fixtures().join("alpha"));
    census::add_dir(&mut c, "beta", &fixtures().join("beta"));
    let s = c.sources();
    assert_eq!((s[0].files, s[0].scripts, s[0].other_host), (5, 4, 1));
    assert_eq!((s[1].files, s[1].scripts, s[1].duplicates), (3, 2, 1));
    assert_eq!(c.scripts(), 6);
    assert_eq!(c.method_count(Method::Lexical), 1);
    assert_eq!(c.method_count(Method::Jsxbin), 1);
    assert_eq!(c.language_count(Language::Uxp), 2);

    let json: serde_json::Value =
        serde_json::from_str(&c.to_json(Rules::PUBLIC, "-", "-")).expect("valid JSON");
    assert_eq!(json["schema"], "paged.ids-census/1");
    let members = json["members"].as_object().expect("members");
    // In five scripts of both directories.
    assert_eq!(members["textFrames"]["repos"], 2);
    assert_eq!(members["activeDocument"]["scripts"], 4);
    // In one script only.
    assert!(!members.contains_key("findGrep"));
    assert!(!members.contains_key("artLayers"), "another host's member");
    for (name, m) in members {
        assert!(m["scripts"].as_u64().unwrap() >= 3, "{name}");
        assert!(m["repos"].as_u64().unwrap() >= 2, "{name}");
    }
    assert_eq!(
        json["totals"]["membersKept"].as_u64().unwrap() as usize,
        members.len()
    );
}
