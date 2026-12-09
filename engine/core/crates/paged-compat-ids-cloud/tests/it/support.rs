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

//! What the tests share: the routes and the job API on one in-process
//! server (thread instances with the adapter's script runners), the local
//! presigned-URL stub, the repository's license-clear templates.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use paged_compat_ids_cloud::CloudService;
use paged_jobs::stub::Stub;
use paged_jobs::{
    Auth, FetchLimits, FetchPolicy, Jobs, JobsConfig, JobsService, ScriptRunners, WorkerSettings,
};
use paged_serve::{ConnId, ConnectionCtx, Pool, PoolConfig, Request, Response, Service};
use serde_json::Value;

/// The base of the URLs the server answers.
pub const BASE: &str = "http://jobs.test";

fn engine() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// A file of the repository: the InDesign conformance cases' templates
/// (`corpus/ids-scripts/templates`) and paged.data's merge lane.
pub fn file(rel: &str) -> Vec<u8> {
    let path = if let Some(lane) = rel.strip_prefix("merge/") {
        engine()
            .join("../../modules/data/conformance/indesign-merge")
            .join(lane)
    } else {
        engine().join("corpus/ids-scripts/templates").join(rel)
    };
    std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

/// A fixture request of this crate's (`tests/fixtures`).
pub fn fixture(name: &str) -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(name);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

/// The routes and the job API on one store, inputs fetched from `stub`.
pub struct Server {
    pub jobs: Jobs,
    pub cloud: CloudService,
    pub api: JobsService,
    _store: tempfile::TempDir,
}

pub fn server(auth: Auth, stub: Option<&Stub>) -> Server {
    let store = tempfile::tempdir().expect("a store");
    let runners = paged_compat_ids_cloud::runner::register(ScriptRunners::default());
    let pool = Pool::start(
        PoolConfig {
            name: "test-ids-cloud".into(),
            instances: 2,
            queue: 2,
            ..PoolConfig::default()
        },
        paged_jobs::worker::thread_isolation(WorkerSettings::default(), runners),
    )
    .expect("the pool");
    let mut config = JobsConfig::new(store.path().to_path_buf());
    config.public_url = BASE.into();
    if let Some(stub) = stub {
        config.fetch =
            FetchPolicy::new(&[stub.origin()], true, FetchLimits::default()).expect("the policy");
    }
    let jobs = Jobs::start(config, pool).expect("the job engine");
    Server {
        cloud: CloudService::new(jobs.clone(), auth.clone()).expect("the routes"),
        api: JobsService::new(jobs.clone(), auth),
        jobs,
        _store: store,
    }
}

impl Server {
    /// One call, routed as `paged jobs serve` mounts the services.
    pub fn call(
        &self,
        method: &str,
        target: &str,
        body: &[u8],
        headers: &[(&str, &str)],
    ) -> Response {
        let target = target.strip_prefix(BASE).unwrap_or(target);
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
        let service: &dyn Service = if path.starts_with("/jobs") || path == "/healthz" {
            &self.api
        } else {
            &self.cloud
        };
        service.call(request, &mut ctx)
    }

    pub fn post(&self, route: &str, body: &Value) -> Response {
        self.call(
            "POST",
            route,
            body.to_string().as_bytes(),
            &[
                ("content-type", "application/json"),
                ("x-aem-token", "test-token"),
            ],
        )
    }

    /// Submit `body` to `route` and answer the job's final status event.
    pub fn run(&self, route: &str, body: &Value) -> Value {
        let r = self.post(route, body);
        assert_eq!(r.status, 202, "{route}: {}", text(&r));
        let accepted = json(&r);
        let url = accepted["statusUrl"]
            .as_str()
            .expect("a status URL")
            .to_string();
        assert_eq!(header(&r, "link"), Some(url.as_str()));
        assert!(header(&r, "retry-after").is_some());
        self.wait(&url)
    }

    /// Poll a status URL until the job has ended.
    pub fn wait(&self, status_url: &str) -> Value {
        let deadline = Instant::now() + Duration::from_secs(180);
        loop {
            let r = self.call("GET", status_url, b"", &[]);
            assert_eq!(r.status, 200, "{}", text(&r));
            let ev = json(&r);
            let status = ev["status"].as_str().unwrap_or_default().to_string();
            assert!(
                paged_compat_ids_cloud::schema::STATUSES.contains(&status.as_str()),
                "{ev}"
            );
            if matches!(status.as_str(), "succeeded" | "failed" | "partial_success") {
                return ev;
            }
            assert!(Instant::now() < deadline, "the job did not end: {ev}");
            std::thread::sleep(Duration::from_millis(25));
        }
    }
}

pub fn text(r: &Response) -> String {
    String::from_utf8_lossy(&r.body).into_owned()
}

pub fn json(r: &Response) -> Value {
    serde_json::from_slice(&r.body).unwrap_or_else(|e| panic!("not JSON ({e}): {}", text(r)))
}

pub fn header<'a>(r: &'a Response, name: &str) -> Option<&'a str> {
    r.headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.as_str())
}

/// The documented error shape, and its code.
pub fn error_code(r: &Response) -> String {
    let body = json(r);
    let obj = body.as_object().expect("an object");
    assert!(obj.contains_key("message"), "{body}");
    assert_eq!(obj.len(), 2, "only message and error_code: {body}");
    body["error_code"].as_str().expect("error_code").to_string()
}
