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

//! The command line and scripting are one surface (PM-0022 §2, engine ADR
//! 1323), held mechanically: every command has a scripting counterpart or a
//! recorded reason, every document-lifecycle function a command or a
//! reason, every counterpart exists, every flag maps onto a field of the
//! host's option type it fills and back, each conformance pair has its
//! byte-for-byte test, and `docs/reference/cli-script-parity.json` is
//! current.

use std::collections::BTreeSet;

use clap::{Args, CommandFactory};
use paged_cli::parity::{Counterpart, CAPABILITIES, COMMANDS, OPTION_MAPS};
use serde_json::Value;

/// Every leaf of the command tree, as `cli.json` names it.
fn commands() -> BTreeSet<String> {
    fn walk(prefix: &str, c: &Value, out: &mut BTreeSet<String>) {
        let name = c["name"].as_str().unwrap();
        let path = if prefix.is_empty() {
            name.to_string()
        } else {
            format!("{prefix} {name}")
        };
        match c["subcommands"].as_array() {
            Some(subs) if !subs.is_empty() => {
                for s in subs {
                    walk(&path, s, out);
                }
            }
            _ => {
                out.insert(path);
            }
        }
    }
    let surface = paged_cli::cli::surface();
    let mut out = BTreeSet::new();
    for c in surface["commands"].as_array().unwrap() {
        walk("", c, &mut out);
    }
    out
}

#[test]
fn every_command_has_a_counterpart_or_a_reason() {
    let leaves = commands();
    assert!(
        leaves.len() > 50,
        "the walk found {} commands",
        leaves.len()
    );
    let listed: BTreeSet<String> = COMMANDS.iter().map(|(c, _)| c.to_string()).collect();
    let missing: Vec<&String> = leaves.difference(&listed).collect();
    assert!(
        missing.is_empty(),
        "commands with no scripting counterpart and no recorded reason — pair them in \
         paged-cli/src/parity.rs: {missing:?}"
    );
    let phantom: Vec<&String> = listed.difference(&leaves).collect();
    assert!(
        phantom.is_empty(),
        "the table names commands cli.json has not: {phantom:?}"
    );
    for (command, c) in COMMANDS {
        match c {
            Counterpart::Process { reason } | Counterpart::Pending { reason } => {
                assert!(reason.len() > 30, "{command}: a reason says why")
            }
            Counterpart::Script { members, .. } => assert!(!members.is_empty(), "{command}"),
        }
    }
}

/// What a `kind.member` may name: the object model's collections, methods
/// and properties, and a document's own members.
fn model_members() -> BTreeSet<String> {
    let d = paged_script::object_model::description();
    let mut out = BTreeSet::new();
    for k in d["kinds"].as_array().unwrap() {
        let kind = k["kind"].as_str().unwrap();
        for list in ["properties", "collections", "methods"] {
            for m in k[list].as_array().unwrap() {
                out.insert(format!("{kind}.{}", m["name"].as_str().unwrap()));
            }
        }
    }
    let doc = &d["documents"]["document"];
    for m in doc["methods"].as_array().unwrap() {
        out.insert(format!("document.{}", m["name"].as_str().unwrap()));
    }
    for p in doc["properties"].as_array().unwrap() {
        out.insert(format!("document.{}", p.as_str().unwrap()));
    }
    // The records a document's reports hold (engine ADRs 1330, 1331) and
    // its XML elements (engine ADR 1358).
    for record in ["link", "font", "xmlElement"] {
        let r = &d["documents"][record];
        for m in r["methods"].as_array().unwrap() {
            out.insert(format!("{record}.{}", m["name"].as_str().unwrap()));
        }
        for p in r["properties"].as_array().unwrap() {
            out.insert(format!("{record}.{}", p.as_str().unwrap()));
        }
    }
    out
}

#[test]
fn every_counterpart_exists() {
    let functions: BTreeSet<&str> = paged_script::api_catalog()
        .host_functions
        .iter()
        .map(|f| f.name)
        .collect();
    let members = model_members();
    for (command, c) in COMMANDS {
        let Counterpart::Script { members: named, .. } = c else {
            continue;
        };
        for m in *named {
            let known = if m.starts_with("paged.") {
                functions.contains(m)
            } else {
                members.contains(*m)
            };
            assert!(
                known,
                "{command}: {m} is neither a catalog function nor an object-model member"
            );
        }
    }
}

#[test]
fn every_lifecycle_function_has_a_command_or_a_reason() {
    let lifecycle: BTreeSet<&str> = paged_script::api_catalog()
        .host_functions
        .iter()
        .filter(|f| f.kind == "document")
        .map(|f| f.name)
        .collect();
    let listed: BTreeSet<&str> = CAPABILITIES.iter().map(|(f, _)| *f).collect();
    assert_eq!(
        lifecycle, listed,
        "every catalog function of kind `document` is paired in paged-cli/src/parity.rs"
    );
    let leaves = commands();
    for (f, c) in CAPABILITIES {
        match c {
            Ok(command) => assert!(leaves.contains(*command), "{f}: no command {command}"),
            Err(reason) => assert!(reason.len() > 30, "{f}: a reason says why"),
        }
    }
}

/// The flags a group or a command has, by long name (or id, for a
/// positional).
fn flags_of(source: &str) -> BTreeSet<String> {
    let names = |cmd: &clap::Command| -> BTreeSet<String> {
        cmd.get_arguments()
            .filter(|a| a.get_id() != "help" && a.get_id() != "version")
            .map(|a| {
                a.get_long()
                    .map(str::to_string)
                    .unwrap_or_else(|| a.get_id().to_string())
            })
            .collect()
    };
    let group = |name: &str| -> Option<BTreeSet<String>> {
        let empty = clap::Command::new("x");
        Some(names(&match name {
            "DocumentOptions" => paged_cli::options::DocumentOptions::augment_args(empty),
            "PdfOptions" => paged_cli::export::PdfOptions::augment_args(empty),
            _ => return None,
        }))
    };
    if let Some(flags) = group(source) {
        return flags;
    }
    let cli = paged_cli::cli::Cli::command();
    // `data merge`: a subcommand's subcommand.
    let cmd = source.split(' ').fold(&cli, |cmd, name| {
        cmd.find_subcommand(name)
            .unwrap_or_else(|| panic!("no command {source}"))
    });
    // A group the command flattens: all its flags are the command's.
    let mut own = names(cmd);
    for name in ["DocumentOptions", "PdfOptions"] {
        let flags = group(name).unwrap();
        if flags.is_subset(&own) {
            own = own.difference(&flags).cloned().collect();
        }
    }
    own
}

/// The fields of a host option type, as a script's object spells them.
fn fields_of(host_type: &str) -> BTreeSet<String> {
    let value = match host_type {
        "OpenOptions" => serde_json::to_value(paged_host::OpenOptions::default()),
        "PdfExportOptions" => serde_json::to_value(paged_host::PdfExportOptions::default()),
        "RenderOptions" => serde_json::to_value(paged_host::RenderOptions::default()),
        "PackageOptions" => serde_json::to_value(paged_host::PackageOptions::default()),
        "PlaceOptions" => serde_json::to_value(paged_host::PlaceOptions::default()),
        "NewDocument" => serde_json::to_value(paged_host_api::NewDocument::default()),
        "XmlImportOptions" => serde_json::to_value(paged_host_api::XmlImportOptions::default()),
        "XmlExportOptions" => serde_json::to_value(paged_host_api::XmlExportOptions::default()),
        "PlaceSnippetOptions" => {
            serde_json::to_value(paged_snippet::PlaceSnippetOptions::default())
        }
        "PreflightOptions" => serde_json::to_value(paged_host_api::PreflightOptions::default()),
        "SignOffOptions" => serde_json::to_value(paged_host_api::SignOffOptions::default()),
        "DataApplyOptions" => serde_json::to_value(paged_host_api::DataApplyOptions::default()),
        "DataComposeOptions" => serde_json::to_value(paged_host_api::DataComposeOptions::default()),
        "DataOverrideOptions" => {
            serde_json::to_value(paged_host_api::DataOverrideOptions::default())
        }
        "DataMergeOptions" => serde_json::to_value(paged_host_api::DataMergeOptions::default()),
        other => panic!("no host type {other}"),
    }
    .unwrap();
    value.as_object().unwrap().keys().cloned().collect()
}

#[test]
fn every_flag_maps_to_a_field_of_its_host_type_and_back() {
    for m in OPTION_MAPS {
        let flags = flags_of(m.flags);
        let mapped: BTreeSet<String> = m
            .fields
            .iter()
            .map(|(f, _)| f.to_string())
            .chain(m.not_options.iter().map(|(f, _)| f.to_string()))
            .collect();
        assert_eq!(
            flags, mapped,
            "{}: every flag maps onto {} (or is recorded as no option)",
            m.flags, m.host_type
        );
        let fields = fields_of(m.host_type);
        let filled: BTreeSet<String> = m
            .fields
            .iter()
            .flat_map(|(_, fs)| fs.iter().map(|f| f.to_string()))
            .chain(m.unflagged.iter().map(|(f, _)| f.to_string()))
            .collect();
        assert_eq!(
            fields, filled,
            "{}: every field of {} is a flag's (or recorded as no flag's)",
            m.flags, m.host_type
        );
    }
}

#[test]
fn every_conformance_pair_has_its_test() {
    let tests = include_str!("script_conformance.rs");
    for (command, c) in COMMANDS {
        if let Counterpart::Script {
            conformance: Some(test),
            ..
        } = c
        {
            assert!(
                tests.contains(&format!("fn {test}()")),
                "{command}: no conformance test {test} in script_conformance.rs"
            );
        }
    }
}

#[test]
fn the_parity_table_is_current() {
    let generated = serde_json::to_string_pretty(&paged_cli::parity::table()).unwrap();
    let committed = include_str!("../../../../docs/reference/cli-script-parity.json");
    assert_eq!(
        committed.trim_end(),
        generated.trim_end(),
        "docs/reference/cli-script-parity.json is stale — regenerate: cargo run -p paged-cli \
         --example emit-cli-script-parity > docs/reference/cli-script-parity.json"
    );
}
