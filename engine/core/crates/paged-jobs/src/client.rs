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

//! A client of the job API (engine ADR 1360): what `paged jobs
//! submit|status|result|cancel|list` call. It talks to the server its user
//! names, so the fetch policy, which guards a server's own requests, does
//! not apply to it.

use std::path::Path;
use std::time::Duration;

use serde_json::Value;

use crate::spec::JobSpec;

/// Why a call failed: the server's error, or no answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClientError {
    /// The HTTP status; `None` when nothing was answered.
    pub status: Option<u16>,
    pub code: String,
    pub message: String,
}

impl std::fmt::Display for ClientError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self.status {
            Some(s) => write!(
                f,
                "the job server answered {s} ({}): {}",
                self.code, self.message
            ),
            None => write!(f, "the job server: {}", self.message),
        }
    }
}

impl std::error::Error for ClientError {}

fn transport(e: impl std::fmt::Display) -> ClientError {
    ClientError {
        status: None,
        code: "transport".into(),
        message: e.to_string(),
    }
}

/// The job API of one server.
pub struct Client {
    base: String,
    key: Option<String>,
    agent: ureq::Agent,
}

/// The largest JSON answer read.
const MAX_ANSWER: u64 = 64 * 1024 * 1024;

impl Client {
    /// The server at `base` (`http://127.0.0.1:8090`), with `key` if it
    /// asks for one.
    pub fn new(base: &str, key: Option<String>, timeout: Duration) -> Result<Client, String> {
        let base = base.trim_end_matches('/').to_string();
        if !(base.starts_with("http://") || base.starts_with("https://")) {
            return Err(format!("the job server {base:?} is not an http(s) URL"));
        }
        let tls = crate::fetch::tls_config(&base)?;
        let config = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .user_agent(format!("paged/{}", env!("CARGO_PKG_VERSION")))
            .timeout_global(Some(timeout))
            .tls_config(tls)
            .build();
        Ok(Client {
            base,
            key,
            agent: ureq::Agent::new_with_config(config),
        })
    }

    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.base)
    }

    fn answer(mut response: ureq::http::Response<ureq::Body>) -> Result<Value, ClientError> {
        let status = response.status().as_u16();
        let bytes = response
            .body_mut()
            .with_config()
            .limit(MAX_ANSWER)
            .read_to_vec()
            .map_err(transport)?;
        let value: Value = serde_json::from_slice(&bytes).map_err(|e| ClientError {
            status: Some(status),
            code: "not-json".into(),
            message: format!("the answer is not JSON: {e}"),
        })?;
        if (200..300).contains(&status) {
            return Ok(value);
        }
        Err(ClientError {
            status: Some(status),
            code: value["error"]["code"].as_str().unwrap_or("error").into(),
            message: value["error"]["message"]
                .as_str()
                .unwrap_or("no message")
                .into(),
        })
    }

    fn auth<B>(&self, request: ureq::RequestBuilder<B>) -> ureq::RequestBuilder<B> {
        match &self.key {
            Some(key) => request.header("authorization", &format!("Bearer {key}")),
            None => request,
        }
    }

    /// Submit a job; its status.
    pub fn submit(&self, spec: &JobSpec) -> Result<Value, ClientError> {
        let body = serde_json::to_vec(spec).map_err(transport)?;
        let response = self
            .auth(self.agent.post(&self.url("/jobs")))
            .content_type("application/json")
            .send(&body[..])
            .map_err(transport)?;
        Client::answer(response)
    }

    /// A job's status.
    pub fn status(&self, id: &str) -> Result<Value, ClientError> {
        let response = self
            .auth(self.agent.get(&self.url(&format!("/jobs/{id}"))))
            .call()
            .map_err(transport)?;
        Client::answer(response)
    }

    /// The jobs the server keeps.
    pub fn list(&self) -> Result<Value, ClientError> {
        let response = self
            .auth(self.agent.get(&self.url("/jobs")))
            .call()
            .map_err(transport)?;
        Client::answer(response)
    }

    /// Cancel a job; its status.
    pub fn cancel(&self, id: &str) -> Result<Value, ClientError> {
        let response = self
            .auth(self.agent.post(&self.url(&format!("/jobs/{id}/cancel"))))
            .send_empty()
            .map_err(transport)?;
        Client::answer(response)
    }

    /// Fetch an output's signed URL into `to`; its size.
    pub fn download(&self, url: &str, to: &Path) -> Result<u64, ClientError> {
        let mut response = self.agent.get(url).call().map_err(transport)?;
        let status = response.status().as_u16();
        if status != 200 {
            return Client::answer(response).map(|_| 0);
        }
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent).map_err(transport)?;
        }
        let mut file = std::fs::File::create(to).map_err(transport)?;
        let mut reader = response.body_mut().with_config().limit(u64::MAX).reader();
        std::io::copy(&mut reader, &mut file).map_err(transport)
    }
}
