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

//! `paged internal-instance <kind> <settings>`: a server's instance in a
//! child process of its own (engine ADR 1328). The server's supervisor
//! starts the running `paged` again with this hidden command and the
//! instance's settings as JSON; the child connects back, builds the worker
//! `paged serve` (`serve`), `paged ids serve` (`ids`) or `paged jobs serve`
//! (`jobs`) runs on a thread otherwise, and answers calls until the
//! supervisor goes.

use anyhow::{Context as _, Result};
use paged_serve::{ChildCommand, InstanceInfo};
use serde::Serialize;

/// What a server says of its exposure as it starts (engine ADR 1366): a
/// server without keys (`keyed` false) on an address other than loopback
/// answers anyone who reaches it; instances on threads are for
/// development, production runs them as processes.
pub fn say_exposure(what: &str, bind: &str, keyed: bool, threads: bool) {
    if !keyed && !paged_serve::is_loopback(bind) {
        eprintln!(
            "warning: {what} on {bind} answers anyone who reaches it: it has no keys \
             (keep it on a private network or behind a proxy that authenticates)"
        );
    }
    if threads {
        eprintln!(
            "note: --isolation thread runs every instance in the server's own process, \
             for development and tests: a crash ends the server, a call past its limit \
             runs on; production runs `process` (the default)"
        );
    }
}

/// The command that starts an instance of `kind` with `settings`.
pub fn child_command(kind: &str, settings: &impl Serialize) -> Result<ChildCommand> {
    Ok(ChildCommand {
        program: std::env::current_exe().context("the running paged's path")?,
        args: vec![
            "internal-instance".into(),
            kind.into(),
            serde_json::to_string(settings)?,
        ],
        env: Vec::new(),
    })
}

/// Serve as the instance; the process's exit status.
pub fn run(kind: &str, settings: &str) -> i32 {
    match kind {
        "serve" => match serde_json::from_str::<crate::serve::CallSettings>(settings) {
            Ok(s) => paged_serve::serve_child(&|info: &InstanceInfo| {
                crate::serve::instance_worker(&s, info, crate::serve::run_call)
            }),
            Err(e) => {
                eprintln!("paged internal-instance serve: the settings do not parse: {e}");
                2
            }
        },
        "ids" => match serde_json::from_str::<crate::ids::IdsInstance>(settings) {
            Ok(s) => paged_serve::serve_child(&|info: &InstanceInfo| {
                crate::ids::instance_worker(&s, info)
            }),
            Err(e) => {
                eprintln!("paged internal-instance ids: the settings do not parse: {e}");
                2
            }
        },
        "jobs" => match serde_json::from_str::<paged_jobs::WorkerSettings>(settings) {
            Ok(s) => paged_serve::serve_child(&|_: &InstanceInfo| crate::jobs::instance_worker(&s)),
            Err(e) => {
                eprintln!("paged internal-instance jobs: the settings do not parse: {e}");
                2
            }
        },
        other => {
            eprintln!("paged internal-instance: no server `{other}` (serve, ids, jobs)");
            2
        }
    }
}
