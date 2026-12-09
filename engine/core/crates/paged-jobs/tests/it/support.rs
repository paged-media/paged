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

//! What the tests share: the merge lane's license-clear templates, a job
//! server on thread instances, and calls of its routes.

use std::path::Path;
use std::time::{Duration, Instant};

use paged_jobs::{
    Auth, JobState, JobStatus, Jobs, JobsConfig, JobsService, ScriptRunners, WorkerSettings,
};
use paged_serve::{ConnId, ConnectionCtx, Pool, PoolConfig, Request, Response, Service};

/// A file of paged.data's merge conformance lane (templates and sources
/// written for the tests, in the public repository).
pub fn lane(rel: &str) -> Vec<u8> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/data/conformance/indesign-merge")
        .join(rel);
    std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

pub fn b64(bytes: &[u8]) -> String {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// The settings of a test's instances: the bundled face, no limit.
pub fn settings() -> WorkerSettings {
    WorkerSettings::default()
}

/// A job server on `instances` thread instances, its store in `store`.
pub struct Server {
    pub jobs: Jobs,
    pub service: JobsService,
    _store: tempfile::TempDir,
}

impl Server {
    pub fn store(&self) -> &Path {
        &self.jobs.config().store
    }
}

pub fn server(
    instances: usize,
    settings: WorkerSettings,
    auth: Auth,
    configure: impl FnOnce(&mut JobsConfig),
) -> Server {
    let store = tempfile::tempdir().expect("a store");
    let pool = Pool::start(
        PoolConfig {
            name: "test-jobs".into(),
            instances,
            queue: instances,
            ..PoolConfig::default()
        },
        paged_jobs::worker::thread_isolation(settings, ScriptRunners::default()),
    )
    .expect("the pool");
    let mut config = JobsConfig::new(store.path().to_path_buf());
    config.public_url = "http://jobs.test".into();
    configure(&mut config);
    let jobs = Jobs::start(config, pool).expect("the job engine");
    Server {
        service: JobsService::new(jobs.clone(), auth),
        jobs,
        _store: store,
    }
}

/// The job's status once it has ended.
pub fn wait(jobs: &Jobs, id: &str) -> JobStatus {
    let deadline = Instant::now() + Duration::from_secs(180);
    loop {
        let status = jobs.status(id).expect("the job is kept");
        if status.state.is_final() {
            return status;
        }
        assert!(
            Instant::now() < deadline,
            "the job {id} did not end: {status:?}"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// One call of a service.
pub fn call(
    service: &dyn Service,
    method: &str,
    target: &str,
    body: &[u8],
    headers: &[(&str, &str)],
) -> Response {
    let (path, query) = match target.split_once('?') {
        Some((p, q)) => (p, Some(q.to_string())),
        None => (target, None),
    };
    let mut request = Request::new(method, path);
    request.query = query;
    request.body = body.to_vec();
    for (k, v) in headers {
        request
            .headers
            .push((k.to_ascii_lowercase(), v.to_string()));
    }
    let addr = "127.0.0.1:1".parse().unwrap();
    let mut ctx = ConnectionCtx::new(ConnId(1), addr, addr);
    service.call(request, &mut ctx)
}

pub fn json(response: &Response) -> serde_json::Value {
    serde_json::from_slice(&response.body).unwrap_or_else(|e| {
        panic!(
            "not JSON ({e}): {}",
            String::from_utf8_lossy(&response.body)
        )
    })
}

/// The path and query of a signed URL of `http://jobs.test`.
pub fn local(url: &str) -> String {
    url.strip_prefix("http://jobs.test")
        .unwrap_or_else(|| panic!("{url} is not the test server's"))
        .to_string()
}

pub fn succeeded(status: &JobStatus) {
    assert_eq!(
        status.state,
        JobState::Succeeded,
        "the job failed: {:?} {:?}",
        status.error,
        status.warnings
    );
}
