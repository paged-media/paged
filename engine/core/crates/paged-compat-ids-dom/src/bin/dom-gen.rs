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

//! `cargo run -p paged-compat-ids-dom --bin dom-gen [-- --check]`: read
//! `dom/`, check it, and write the runtime's tables and
//! `docs/reference/ids-dom.json` (engine ADR 1320). `--check` writes
//! nothing and fails when a file is stale. `--queue [N]` writes nothing and
//! prints the census queue (engine ADR 1370): the unserved members in the
//! order that covers the most server scripts soonest; `--served` the names
//! the census counts as served.

use std::process::ExitCode;

use paged_compat_ids_dom::gen::{
    census_coverage_now, census_queue, coverage, crate_dir, load, outputs, validate,
};

fn main() -> ExitCode {
    let check = std::env::args().any(|a| a == "--check");
    let allow_fall = std::env::args().any(|a| a == "--allow-fall");
    let dir = crate_dir();
    let description = match load(&dir.join("dom")) {
        Ok(d) => d,
        Err(problems) => {
            for p in problems {
                eprintln!("dom-gen: {p}");
            }
            return ExitCode::FAILURE;
        }
    };
    let problems = validate(&description);
    if !problems.is_empty() {
        for p in problems {
            eprintln!("dom-gen: {p}");
        }
        return ExitCode::FAILURE;
    }
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--served") {
        for n in paged_compat_ids_dom::gen::served_names(&description) {
            println!("{n}");
        }
        return ExitCode::SUCCESS;
    }
    if let Some(i) = args.iter().position(|a| a == "--queue") {
        let limit = args.get(i + 1).and_then(|n| n.parse().ok()).unwrap_or(60);
        let census = census_coverage_now(&description);
        let server = u64::from(census.scripts.server);
        let mut covered = u64::from(census.scripts.server_covered);
        println!("step  member                          blocks  covers  server%  usage");
        for (i, s) in census_queue(&description, limit).iter().enumerate() {
            covered += s.completes;
            println!(
                "{:>4}  {:<30}  {:>6}  {:>6}  {:>6.1}%  {:>5}{}",
                i + 1,
                s.name,
                s.blocking,
                s.completes,
                covered as f64 * 100.0 / server.max(1) as f64,
                s.usage,
                if s.desktop { "  (desktop-only)" } else { "" }
            );
        }
        return ExitCode::SUCCESS;
    }
    // The census's weighted coverage is a ratchet (engine ADR 1344), and
    // so are the server's coverage and the scripts covered (engine ADR
    // 1359): none falls without `--allow-fall`.
    let census = census_coverage_now(&description);
    let now = census.weighted_members;
    let committed = std::fs::read_to_string(dir.join("../../docs/reference/ids-dom.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok());
    for (key, value) in [
        ("weightedMembers", census.weighted_members),
        ("weightedMembersServer", census.weighted_members_server),
        ("scriptsCovered", census.scripts_covered),
        ("scriptsCoveredServer", census.scripts_covered_server),
    ] {
        let Some(was) = committed.as_ref().and_then(|v| v["census"][key].as_f64()) else {
            continue;
        };
        if value < was && !allow_fall {
            eprintln!(
                "dom-gen: the census's {key} would fall from {was}% to {value}% \
                 (a ratchet: pass --allow-fall to record a deliberate fall)"
            );
            return ExitCode::FAILURE;
        }
    }
    let mut stale = false;
    for (rel, content) in outputs(&description) {
        let path = dir.join(&rel);
        let current = std::fs::read_to_string(&path).unwrap_or_default();
        if current == content {
            continue;
        }
        if check {
            eprintln!("dom-gen: {} is stale", rel.display());
            stale = true;
        } else if let Err(e) = std::fs::write(&path, content) {
            eprintln!("dom-gen: {}: {e}", path.display());
            return ExitCode::FAILURE;
        } else {
            println!("dom-gen: wrote {}", rel.display());
        }
    }
    let c = coverage(&description);
    println!(
        "dom-gen: {} classes, {} members, {} bound ({}%), {} unsupported, {} runnable now",
        description.classes.len(),
        c.total.members,
        c.total.bound,
        c.percent,
        c.total.unsupported,
        c.total.runnable
    );
    println!(
        "dom-gen: the census's weighted coverage is {now}% ({}% of the server's members); \
         scripts covered {}% ({}% of the server's {} scripts)",
        census.weighted_members_server,
        census.scripts_covered,
        census.scripts_covered_server,
        census.scripts.server
    );
    if stale {
        ExitCode::FAILURE
    } else {
        ExitCode::SUCCESS
    }
}
