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

//! The conformance harness (engine ADRs 1326, 1327): the cases, the
//! comparison, the PDF measure, the ratchet and the runners, as one module
//! another crate's tests include (`#[path]`) to run the cases through more
//! surfaces (`paged-cli`'s SOAP, `paged ids run` and `paged serve` runners).

#[path = "case.rs"]
pub mod case;
#[path = "compare.rs"]
pub mod compare;
#[path = "pdf.rs"]
pub mod pdf;
#[path = "ratchet.rs"]
pub mod ratchet;
#[path = "runner.rs"]
pub mod runner;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use case::Case;
use compare::Verdict;
use paged_test_resources::Resource;
use ratchet::Verdicts;
use runner::Runner;

/// `engine/core`.
pub fn engine() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

pub fn public_cases() -> PathBuf {
    engine().join("corpus/ids-scripts")
}

pub fn dump_state() -> PathBuf {
    public_cases().join("lib/dump-state.jsx")
}

/// `pdftoppm` on `PATH`, looked up without reporting (only a case that
/// needs it reports its absence).
pub fn pdftoppm() -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .map(|d| d.join("pdftoppm"))
        .find(|p| p.is_file())
}

/// Replay `cases`: the recording problems (missing or stale recordings)
/// and the verdicts.
pub fn replay(cases: &[Case], runner: &mut dyn Runner) -> (Vec<String>, Verdicts) {
    let tool = pdftoppm();
    let dump = dump_state();
    let mut problems = Vec::new();
    let mut verdicts = Verdicts::new();
    for case in cases {
        let rec = match case.recording() {
            Ok(r) => r,
            Err(e) => {
                problems.push(format!("{}: {e}", case.name));
                continue;
            }
        };
        if rec.schema != "paged.ids-conformance-recording/1" || rec.case != case.name {
            problems.push(format!(
                "{}: the recording is {} of case {}",
                case.name, rec.schema, rec.case
            ));
        }
        match case.inputs_hash(&dump) {
            Ok(h) if h == rec.inputs => {}
            Ok(_) => problems.push(format!(
                "{}: the case changed since it was recorded; re-record it \
                 (bash tooling/oracle/indesign/scripting/run-conformance.sh {})",
                case.name, case.name
            )),
            Err(e) => problems.push(format!("{}: {e}", case.name)),
        }
        let dims = match runner.run(case, &dump) {
            Ok(obs) => compare::compare(case, &rec, &obs, tool.as_deref()),
            Err(e) => compare::DIMENSIONS
                .iter()
                .map(|d| (*d, Verdict::Fail(format!("the runner failed: {e}"))))
                .collect::<BTreeMap<_, _>>(),
        };
        for (d, v) in &dims {
            if let Verdict::Unavailable(why) = v {
                paged_test_resources::unavailable(
                    Resource::Tools,
                    format_args!("{} / {d}: {why}", case.name),
                );
            }
        }
        verdicts.insert(case.name.clone(), (case.config.covers.clone(), dims));
    }
    (problems, verdicts)
}
