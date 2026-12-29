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

//! What a job runs on: an instance of `paged-serve`'s pool (engine ADR
//! 1328), on a thread or in a supervised child process. A call is one
//! job's operation as JSON; the instance opens a fresh application host
//! whose sandbox is the job's working folder, runs the operation
//! ([`crate::ops`]) and answers its report. Nothing is kept between jobs.

use std::path::PathBuf;
use std::sync::Arc;

use paged_host::profiles::NamedProfile;
use paged_host::{App, AppOptions, ConsoleSink, Mount, NoticeSink, OpenOptions};
use paged_host_api::VPath;
use paged_serve::{InstanceInfo, Isolation, Worker};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::ops::{self, OpContext, ScriptRunners};
use crate::spec::JobError;

/// What every job of an instance runs with; it crosses into the
/// instance's child process as JSON (`paged internal-instance jobs …`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerSettings {
    /// The fonts and the colour profile every document opens with.
    pub assets: OpenOptions,
    /// A configuration home's `profiles/`: the operator's export profiles.
    pub profiles: Option<PathBuf>,
    /// A script's wall clock, in milliseconds (`--job-timeout`).
    pub budget_ms: Option<u64>,
    /// The operator's mounted folders: beside the job's own folder, the
    /// only places a job's documents read links from (engine ADR 1366).
    #[serde(default)]
    pub link_roots: Vec<PathBuf>,
    /// The server's fetch policy: a job's data run is granted the origins
    /// it asks for that the policy lists ([`crate::fetch::within`]).
    #[serde(default)]
    pub fetch: crate::fetch::FetchPolicy,
}

/// One job's operation, as the runner sends it to an instance.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerCall {
    pub job: String,
    pub operation: String,
    pub params: Value,
    /// The job's working folder.
    pub dir: PathBuf,
}

/// What an instance answers.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerReply {
    pub ok: bool,
    #[serde(default)]
    pub result: Value,
    #[serde(default)]
    pub error: Option<JobError>,
}

struct JobWorker {
    settings: WorkerSettings,
    profiles: Vec<NamedProfile>,
    runners: ScriptRunners,
}

impl JobWorker {
    fn run(&mut self, call: &WorkerCall) -> Result<Value, JobError> {
        let mut app = App::new(AppOptions {
            mounts: vec![Mount {
                at: VPath::root(),
                dir: call.dir.clone(),
                writable: true,
            }],
            // A job's documents read links in its folder and the operator's
            // mounts only (engine ADR 1366).
            assets: OpenOptions {
                link_roots: Some(self.settings.link_roots.clone()),
                ..self.settings.assets.clone()
            },
            notices: NoticeSink::Stderr,
            console: ConsoleSink::Discard,
            profiles: self.profiles.clone(),
        });
        app.set_fetch(Some(crate::fetch::within(self.settings.fetch.clone())));
        let mut cx = OpContext {
            app: &mut app,
            dir: &call.dir,
            runners: &self.runners,
            job: &call.job,
            budget_ms: self.settings.budget_ms,
        };
        ops::run(&mut cx, &call.operation, &call.params)
    }
}

impl Worker for JobWorker {
    fn warm(&mut self) {
        if let Err(e) = paged_host::warm(&self.settings.assets) {
            eprintln!("the instance's warm-up: {e}");
        }
    }

    fn call(&mut self, request: &[u8]) -> Vec<u8> {
        let reply = match serde_json::from_slice::<WorkerCall>(request) {
            Ok(call) => match self.run(&call) {
                Ok(result) => WorkerReply {
                    ok: true,
                    result,
                    error: None,
                },
                Err(e) => WorkerReply {
                    ok: false,
                    result: Value::Null,
                    error: Some(e),
                },
            },
            Err(e) => WorkerReply {
                ok: false,
                result: Value::Null,
                error: Some(JobError::new(
                    "internal",
                    format!("the instance could not read the job: {e}"),
                )),
            },
        };
        serde_json::to_vec(&reply).unwrap_or_default()
    }
}

/// An instance's worker: what `paged internal-instance jobs` runs in a
/// child, and a thread runs in the server.
pub fn worker(
    settings: &WorkerSettings,
    runners: ScriptRunners,
) -> Result<Box<dyn Worker>, String> {
    let profiles = match &settings.profiles {
        Some(dir) => paged_host::profiles::load_profiles(dir).map_err(|e| format!("{e:#}"))?,
        None => Vec::new(),
    };
    Ok(Box::new(JobWorker {
        settings: settings.clone(),
        profiles,
        runners,
    }))
}

/// Instances as threads of the server (development and tests).
pub fn thread_isolation(settings: WorkerSettings, runners: ScriptRunners) -> Isolation {
    Isolation::Thread(Arc::new(move |_: &InstanceInfo| {
        worker(&settings, runners.clone())
    }))
}
