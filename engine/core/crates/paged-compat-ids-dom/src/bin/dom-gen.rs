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
//! nothing and fails when a file is stale.

use std::process::ExitCode;

use paged_compat_ids_dom::gen::{
    census_coverage_now, coverage, crate_dir, load, outputs, validate,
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
