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

//! The job API's routes (engine ADR 1360), a service of `paged-serve`
//! mounted at `/jobs` (and `/healthz`):
//!
//! | Route | Answer |
//! |---|---|
//! | `POST /jobs` | 202, the job's status (`Location: /jobs/{id}`) |
//! | `GET /jobs` | `{"jobs": [...]}`, the newest first, without results |
//! | `GET /jobs/{id}` | the job's status, its outputs' URLs signed |
//! | `GET /jobs/{id}/outputs` | `{"outputs": [...]}` |
//! | `GET /jobs/{id}/outputs/{path}?expires=…&signature=…` | the file (the signature is the credential) |
//! | `POST /jobs/{id}/cancel`, `DELETE /jobs/{id}` | the job's status |
//! | `GET /healthz` | `"ok"` |
//!
//! Every other route needs an API key ([`crate::auth`]). An error answers
//! `{"error": {"code", "message"}}`.

use paged_serve::{now_ms, ConnectionCtx, Rejection, Request, Response, Service};
use serde_json::{json, Value};

use crate::auth::{Auth, AuthError};
use crate::jobs::{CancelError, Jobs, SubmitError};
use crate::spec::{JobError, JobSpec};

/// The largest job a client may submit, inline inputs included, by default.
pub const DEFAULT_MAX_BODY: usize = 64 * 1024 * 1024;

/// The job API as a service.
pub struct JobsService {
    jobs: Jobs,
    auth: Auth,
    max_body: usize,
}

/// A JSON answer.
pub fn json_response(status: u16, body: &Value) -> Response {
    Response::with_body(
        status,
        "application/json",
        serde_json::to_vec(body).unwrap_or_default(),
    )
}

/// An error in the API's shape.
pub fn error_response(status: u16, error: &JobError) -> Response {
    json_response(status, &json!({ "error": error }))
}

/// The request's path without a trailing `/`.
fn route(request: &Request) -> &str {
    request.path.trim_end_matches('/')
}

fn not_found(what: &str) -> Response {
    error_response(404, &JobError::new("not-found", format!("no {what}")))
}

impl JobsService {
    pub fn new(jobs: Jobs, auth: Auth) -> JobsService {
        JobsService {
            jobs,
            auth,
            max_body: DEFAULT_MAX_BODY,
        }
    }

    /// The largest request body read.
    pub fn with_max_body(mut self, bytes: usize) -> JobsService {
        self.max_body = bytes;
        self
    }

    pub fn jobs(&self) -> &Jobs {
        &self.jobs
    }

    fn submit(&self, body: &[u8]) -> Response {
        let spec: JobSpec = match serde_json::from_slice(body) {
            Ok(s) => s,
            Err(e) => {
                return error_response(
                    400,
                    &JobError::new("invalid-spec", format!("the job does not read: {e}")),
                )
            }
        };
        match self.jobs.submit(spec) {
            Ok(status) => {
                let location = format!("/jobs/{}", status.id);
                json_response(202, &serde_json::to_value(status).unwrap_or_default())
                    .header("location", &location)
            }
            Err(e @ SubmitError::Invalid(_)) => error_response(400, &e.error()),
            Err(e @ SubmitError::Full(_)) => error_response(429, &e.error()),
            Err(e @ SubmitError::Conflict(_)) => error_response(409, &e.error()),
            Err(e @ SubmitError::Stopping) => error_response(503, &e.error()),
        }
    }

    fn output(&self, id: &str, path: &str) -> Response {
        let Some(path) = crate::decode_path(path) else {
            return not_found("such output");
        };
        let Some(file) = self.jobs.output_file(id, &path) else {
            return not_found("such output (the job may have been removed)");
        };
        match std::fs::read(&file) {
            Ok(bytes) => Response::with_body(200, crate::content_type(&path), bytes),
            Err(e) => error_response(500, &JobError::new("io", e.to_string())),
        }
    }
}

impl Service for JobsService {
    fn name(&self) -> &str {
        "paged-jobs"
    }

    /// Everything a request's head decides: the routes that need no key,
    /// and who may use the others.
    fn authorize(&self, request: &Request) -> Option<Response> {
        let parts: Vec<&str> = route(request).split('/').skip(1).collect();
        let method = request.method.as_str();
        if parts == ["healthz"] && method == "GET" {
            return Some(json_response(200, &json!("ok")));
        }
        if parts.first() != Some(&"jobs") {
            return Some(not_found("such route"));
        }
        // A signed output URL is its own credential.
        if let ["jobs", _, "outputs", _, ..] = parts.as_slice() {
            if method != "GET" {
                let e = JobError::new("method", "GET an output");
                return Some(error_response(405, &e));
            }
            let signer = &self.jobs.config().signer;
            let signed = signer.check(
                "GET",
                &request.path,
                request.query.as_deref(),
                now_ms() / 1000,
            );
            return signed.err().map(|e| {
                let code = match e {
                    crate::sign::SignatureError::Expired => "url-expired",
                    _ => "bad-signature",
                };
                error_response(403, &JobError::new(code, e.to_string()))
            });
        }
        self.auth.check(request).err().map(|e| {
            let code = match e {
                AuthError::Missing => "unauthenticated",
                AuthError::Unknown => "unauthorized",
            };
            error_response(401, &JobError::new(code, e.to_string()))
                .header("www-authenticate", "Bearer")
        })
    }

    fn call(&self, request: Request, _: &mut ConnectionCtx) -> Response {
        if let Some(answer) = self.authorize(&request) {
            return answer;
        }
        let path = route(&request);
        let parts: Vec<&str> = path.split('/').skip(1).collect();
        if let ["jobs", id, "outputs", _, ..] = parts.as_slice() {
            let prefix = format!("/jobs/{id}/outputs/");
            return self.output(id, path.strip_prefix(&prefix).unwrap_or_default());
        }
        let method = request.method.as_str();
        match (method, parts.as_slice()) {
            ("POST", ["jobs"]) => self.submit(&request.body),
            ("GET", ["jobs"]) => json_response(200, &json!({ "jobs": self.jobs.list() })),
            ("GET", ["jobs", id]) => match self.jobs.status(id) {
                Some(s) => json_response(200, &serde_json::to_value(s).unwrap_or_default()),
                None => not_found("such job"),
            },
            ("GET", ["jobs", id, "outputs"]) => match self.jobs.status(id) {
                Some(s) => json_response(200, &json!({ "outputs": s.outputs })),
                None => not_found("such job"),
            },
            ("POST", ["jobs", id, "cancel"]) | ("DELETE", ["jobs", id]) => {
                match self.jobs.cancel(id) {
                    Ok(s) => json_response(200, &serde_json::to_value(s).unwrap_or_default()),
                    Err(CancelError::NotFound) => not_found("such job"),
                    Err(CancelError::Ended(state)) => error_response(
                        409,
                        &JobError::new("ended", format!("the job has ended ({})", state.as_str())),
                    ),
                }
            }
            (_, ["jobs"]) | (_, ["jobs", _]) | (_, ["jobs", _, "outputs" | "cancel"]) => {
                error_response(
                    405,
                    &JobError::new("method", format!("{method} is not answered here")),
                )
            }
            _ => not_found("such route"),
        }
    }

    fn max_body(&self) -> usize {
        self.max_body
    }

    fn reject(&self, why: &Rejection) -> Response {
        let code = match why {
            Rejection::TooLarge { .. } => "too-large",
            Rejection::BodyTimeout => "timed-out",
            Rejection::BadBody(_) => "bad-request",
        };
        error_response(why.status(), &JobError::new(code, why.to_string()))
    }

    fn overloaded(&self) -> Response {
        error_response(503, &JobError::new("busy", paged_serve::OVERLOADED))
    }
}
