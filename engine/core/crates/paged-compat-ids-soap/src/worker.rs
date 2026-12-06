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

//! The instance's side of a `RunScript` (engine ADR 1328): the worker an
//! instance of `paged-serve` runs, on a thread or in a child process. A
//! call arrives as JSON ([`Call`]: the parameters and the budget), runs
//! through [`script::run`] on the instance's host, and answers the
//! [`ScriptRun`] as JSON. At its start the worker keeps the server's
//! settings on the host and runs the startup scripts, in order.

use paged_compat_ids_dom::server::{configure, ServerSettings};
use paged_compat_ids_dom::RunBudget;
use paged_serve::Worker;
use serde::{Deserialize, Serialize};

use crate::codec::RunScriptParameters;
use crate::script::{self, ScriptRun};
use crate::Host;

/// One call, as it crosses into the instance.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Call {
    pub params: RunScriptParameters,
    pub budget: RunBudget,
}

/// A script an instance runs when it starts: a configuration home's
/// `startup/` file or `-onstartup`'s, read by the caller.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupScript {
    /// Its file name, for the log.
    pub name: String,
    pub text: String,
}

impl StartupScript {
    /// The language its name gives: UXP for `.idjs`, else JavaScript.
    fn language(&self) -> &'static str {
        if self.name.to_ascii_lowercase().ends_with(".idjs") {
            "uxpscript"
        } else {
            "javascript"
        }
    }
}

/// An instance's worker: its document host.
pub struct IdsWorker {
    host: Host,
}

impl Worker for IdsWorker {
    fn call(&mut self, request: &[u8]) -> Vec<u8> {
        let ran = match serde_json::from_slice::<Call>(request) {
            Ok(call) => script::run(self.host.as_mut(), &call.params, call.budget),
            Err(e) => script::refused(format!("the call did not reach the instance whole: {e}")),
        };
        serde_json::to_vec(&ran).unwrap_or_default()
    }
}

/// The worker over `host`: the settings kept on it, then each startup
/// script run with `budget`; what a startup script prints, and the error
/// it ends in, go to `log` (the instance's log), and a failing one does not
/// stop the start.
pub fn worker(
    mut host: Host,
    settings: ServerSettings,
    startup: &[StartupScript],
    budget: RunBudget,
    log: &mut dyn FnMut(String),
) -> Box<dyn Worker> {
    configure(host.as_mut(), settings);
    for s in startup {
        let params = RunScriptParameters {
            script_text: Some(s.text.clone()),
            script_language: Some(s.language().into()),
            ..RunScriptParameters::default()
        };
        let ran = script::run(host.as_mut(), &params, budget);
        for line in &ran.console {
            log(format!("startup script {}: {}", s.name, line.text));
        }
        match &ran.response.error_string {
            Some(e) if ran.response.error_number != 0 => log(format!(
                "startup script {} failed: {e} (error {})",
                s.name, ran.response.error_number
            )),
            _ => log(format!("startup script {} ran", s.name)),
        }
    }
    Box::new(IdsWorker { host })
}

/// What a call answered, read back by the service.
pub fn answer(bytes: &[u8]) -> Result<ScriptRun, String> {
    serde_json::from_slice(bytes)
        .map_err(|e| format!("the instance's answer did not arrive whole: {e}"))
}
