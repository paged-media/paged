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

use paged_compat_ids_dom::gen::{coverage, crate_dir, load, outputs, validate};

fn main() -> ExitCode {
    let check = std::env::args().any(|a| a == "--check");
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
    if stale {
        ExitCode::FAILURE
    } else {
        ExitCode::SUCCESS
    }
}
