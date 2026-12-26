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

//! The routes (engine ADRs 1363 and 1364), mounted at `/v3`, `/v4` and
//! `/ids-cloud` of the job API's server:
//!
//! | Route | paged |
//! |---|---|
//! | `POST /v3/create-rendition` | an `export` job |
//! | `POST /v3/merge-data`, `POST /v4/merge-data` | a `dataMerge` job |
//! | `POST /v3/merge-data-tags` | an `info` job (the template's fields) |
//! | `POST /v3/document-info` | an `info` job |
//! | `POST /v3/remap-links` | a `relink` job |
//! | `GET /v3/status/{id}` | the job's status as the documented events |
//! | `POST /v3/scripts`, `GET /v3/scripts`, `GET`/`DELETE /v3/scripts/{name}`, `PUT /v3/scripts/{name}/app-version` | the custom script registry |
//! | `POST /v3/{id}/{name}` | a `script` job of a registered bundle |
//! | `GET /v3/app-versions` | the object model's version |
//! | `POST /v3/convert-indesign-to-idml`, `POST /v3/convert-pdf-to-indesign` | refused (`unsupported_option`) |
//! | `GET /ids-cloud/unsupported` | the refused options, counted |
//! | `GET /ids-cloud/scripts/{id}/bundle.zip?expires=…&signature=…` | a bundle (the signature is the credential) |
//!
//! Every error answers the documented shape, `{"message", "error_code"}`;
//! the codes are paged's (the description names none).

use std::collections::BTreeMap;
use std::sync::Mutex;

use paged_jobs::auth::AuthError;
use paged_jobs::spec::rfc3339;
use paged_jobs::{Auth, JobSpec, Jobs, SubmitError};
use paged_serve::{now_ms, ConnectionCtx, Rejection, Request, Response, Service};
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::json;

use crate::map::{self, MapError};
use crate::schema::*;
use crate::scripts::{self, Record, ScriptError, Scripts};
use crate::status::{self, Window};

/// Where the routes are mounted.
pub const MOUNTS: &[&str] = &["/v3", "/v4", "/ids-cloud"];

/// The largest request a job route reads (the description's payload limit).
pub const MAX_REQUEST: usize = 1024 * 1024;

/// Scripts listed a page.
const SCRIPTS_PAGE: usize = 10;

/// How long a bundle's download URL lives (the description's 30 minutes).
const DOWNLOAD_TTL_S: u64 = 30 * 60;

/// The routes as a service.
pub struct CloudService {
    jobs: Jobs,
    auth: Auth,
    scripts: Scripts,
    /// Refused options by route and field.
    refused: Mutex<BTreeMap<(String, String), u64>>,
}

fn json_response<T: Serialize>(status: u16, body: &T) -> Response {
    Response::with_body(
        status,
        "application/json",
        serde_json::to_vec(body).unwrap_or_default(),
    )
}

/// An error in the documented shape.
fn error(status: u16, code: &str, message: impl Into<String>) -> Response {
    json_response(
        status,
        &ApiError {
            message: message.into(),
            error_code: code.into(),
        },
    )
}

fn read<T: DeserializeOwned>(body: &[u8]) -> Result<T, MapError> {
    serde_json::from_slice(body)
        .map_err(|e| MapError::Invalid(format!("the request does not read: {e}")))
}

fn query_number(query: Option<&str>, key: &str) -> Result<Option<usize>, String> {
    let Some(q) = query else { return Ok(None) };
    for kv in q.split('&') {
        let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
        if k == key {
            return v
                .parse::<usize>()
                .map(Some)
                .map_err(|_| format!("{key}: {v:?} is not a whole number"));
        }
    }
    Ok(None)
}

impl CloudService {
    /// The routes on `jobs`, the scripts kept below its store.
    pub fn new(jobs: Jobs, auth: Auth) -> Result<CloudService, String> {
        let scripts = Scripts::open(&jobs.config().store)?;
        Ok(CloudService {
            jobs,
            auth,
            scripts,
            refused: Mutex::new(BTreeMap::new()),
        })
    }

    /// The refused options, counted: `(route, field, count)`.
    pub fn refused(&self) -> Vec<(String, String, u64)> {
        self.refused
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .iter()
            .map(|((r, f), n)| (r.clone(), f.clone(), *n))
            .collect()
    }

    fn base(&self) -> String {
        self.jobs.public_url()
    }

    /// A route's request submitted as a job.
    fn job(&self, route: &str, mapped: Result<JobSpec, MapError>) -> Response {
        let spec = match mapped {
            Ok(spec) => spec,
            Err(MapError::Invalid(m)) => return error(400, "invalid_request", m),
            Err(MapError::Unsupported(refusals)) => {
                let mut counts = self.refused.lock().unwrap_or_else(|p| p.into_inner());
                let mut text = Vec::new();
                for r in &refusals {
                    *counts
                        .entry((route.to_string(), r.field.clone()))
                        .or_default() += 1;
                    eprintln!(
                        "paged ids-cloud: {route}: refused {}: {}",
                        r.field, r.reason
                    );
                    text.push(format!("{}: {}", r.field, r.reason));
                }
                return error(400, "unsupported_option", text.join("; "));
            }
        };
        match self.jobs.submit(spec) {
            Ok(status) => {
                let url = format!("{}/v3/status/{}", self.base(), status.id);
                json_response(
                    202,
                    &Accepted {
                        job_id: status.id.clone(),
                        status_url: url.clone(),
                    },
                )
                .header("link", &url)
                .header("retry-after", "1")
            }
            Err(SubmitError::Invalid(e)) => {
                let at = e.path.map(|p| format!(" ({p})")).unwrap_or_default();
                error(400, "invalid_request", format!("{}{at}", e.message))
            }
            Err(e @ SubmitError::Full(_)) => {
                error(429, "too_many_requests", e.error().message).header("retry-after", "10")
            }
            Err(e @ SubmitError::Conflict(_)) => error(409, "conflict", e.error().message),
            Err(e @ SubmitError::Stopping) => error(503, "unavailable", e.error().message),
        }
    }

    fn refuse(&self, route: &str, field: &str, message: &str) -> Response {
        self.job(
            route,
            Err(MapError::Unsupported(vec![map::Refusal {
                field: field.into(),
                reason: message.into(),
            }])),
        )
    }

    fn status(&self, request: &Request, id: &str) -> Response {
        let size = match query_number(request.query.as_deref(), "size") {
            Ok(n) => n.unwrap_or(10),
            Err(m) => return error(400, "invalid_request", m),
        };
        let page = match query_number(request.query.as_deref(), "page") {
            Ok(n) => n.unwrap_or(0),
            Err(m) => return error(400, "invalid_request", m),
        };
        if !(1..=1000).contains(&size) {
            return error(400, "invalid_request", "size: 1 to 1000");
        }
        let Some(s) = self.jobs.status(id) else {
            return error(404, "not_found", format!("no job {id}"));
        };
        let spec = self.jobs.spec(id);
        let url = format!("{}/v3/status/{id}", self.base());
        json_response(
            200,
            &status::event(&self.jobs, &s, spec.as_ref(), &Window { size, page }, &url),
        )
    }

    fn details(&self, r: &Record) -> ScriptDetails {
        let path = format!("/ids-cloud/scripts/{}/bundle.zip", r.id);
        let expires = now_ms() / 1000 + DOWNLOAD_TTL_S;
        let query = self.jobs.config().signer.query("GET", &path, expires);
        ScriptDetails {
            version: r.version.clone(),
            url: format!("{}/v3/{}/{}", self.base(), r.id, r.name),
            downloadurl: format!("{}{path}?{query}", self.base()),
            created_date: r.created.clone(),
            script_name: r.name.clone(),
            app_version_strategy: r.app_version_strategy.clone(),
            major_app_version: r.major_app_version.clone(),
            minor_app_version: r.minor_app_version.clone(),
        }
    }

    fn script_error(e: ScriptError) -> Response {
        match e {
            ScriptError::Invalid(m) => error(400, "invalid_request", m),
            ScriptError::NotFound(m) => error(404, "not_found", m),
            ScriptError::Conflict(m) => error(409, "conflict", m),
            ScriptError::Io(m) => error(500, "internal_error", m),
        }
    }

    fn register(&self, request: &Request) -> Response {
        let ct = request.header("content-type").unwrap_or_default();
        if !ct.to_ascii_lowercase().starts_with("multipart/form-data") {
            return error(
                400,
                "invalid_request",
                "send the bundle as multipart/form-data, in the field `file`",
            );
        }
        let Some(zip) = scripts::multipart_part(ct, &request.body, "file") else {
            return error(400, "invalid_request", "the request has no field `file`");
        };
        match self.scripts.register(zip, &rfc3339(now_ms())) {
            Ok(r) => json_response(
                202,
                &ScriptRegistered {
                    capability: r.name.clone(),
                    version: r.version.clone(),
                    url: format!("{}/v3/{}/{}", self.base(), r.id, r.name),
                },
            ),
            Err(e) => Self::script_error(e),
        }
    }

    fn list(&self, request: &Request) -> Response {
        let page = match query_number(request.query.as_deref(), "page") {
            Ok(n) => n.unwrap_or(0),
            Err(m) => return error(400, "invalid_request", m),
        };
        let all = self.scripts.list();
        let start = page.saturating_mul(SCRIPTS_PAGE);
        let capabilities = all
            .iter()
            .skip(start)
            .take(SCRIPTS_PAGE)
            .map(|r| self.details(r))
            .collect();
        let link = |p: usize| format!("{}/v3/scripts?page={p}", self.base());
        let next = (start + SCRIPTS_PAGE < all.len()).then(|| link(page + 1));
        let prev = (page > 0).then(|| link(page - 1));
        json_response(
            200,
            &ScriptList {
                capabilities,
                paging: (next.is_some() || prev.is_some()).then_some(Paging {
                    prev_url: prev,
                    next_url: next,
                }),
            },
        )
    }

    fn app_version(&self, name: &str, body: &[u8]) -> Response {
        let update: AppVersionUpdate = match read(body) {
            Ok(u) => u,
            Err(MapError::Invalid(m)) => return error(400, "invalid_request", m),
            Err(_) => unreachable!("read refuses nothing"),
        };
        match self.scripts.set_app_version(
            name,
            &update.app_version_strategy,
            update.major_app_version,
            update.minor_app_version,
        ) {
            Ok(_) => json_response(
                200,
                &json!({ "message": "App version configuration updated" }),
            ),
            Err(e) => Self::script_error(e),
        }
    }

    fn execute(&self, id: &str, name: &str, body: &[u8]) -> Response {
        let route = "script";
        let (record, files) = match self.scripts.bundle(id, name) {
            Ok(b) => b,
            Err(e) => return Self::script_error(e),
        };
        // paged runs one version of the object model: a script pinned to
        // another is refused, not run on this one.
        let (major, minor) = paged_compat_ids_dom::COMPAT_VERSION
            .split_once('.')
            .unwrap_or((paged_compat_ids_dom::COMPAT_VERSION, "0"));
        let pinned_major = record
            .major_app_version
            .as_deref()
            .is_some_and(|m| m != major);
        let pinned_minor = record.app_version_strategy == "fixed_major_and_minor_version"
            && record
                .minor_app_version
                .as_deref()
                .is_some_and(|m| m != minor);
        if pinned_major || pinned_minor {
            return self.refuse(
                route,
                "appVersionStrategy",
                &format!(
                    "the script is pinned to InDesign {}.{}; this server runs the object model of {}",
                    record.major_app_version.as_deref().unwrap_or("?"),
                    record.minor_app_version.as_deref().unwrap_or("x"),
                    paged_compat_ids_dom::COMPAT_VERSION
                ),
            );
        }
        let mapped = read::<ScriptJobRequest>(body)
            .and_then(|req| map::script(&req, &files, &record.entry, &record.name));
        self.job(route, mapped)
    }

    /// Why a bundle's download URL is refused: its signature is not this
    /// server's, or it has expired.
    fn unsigned(&self, request: &Request) -> Option<Response> {
        let signer = &self.jobs.config().signer;
        let query = request.query.as_deref();
        let e = signer
            .check("GET", &request.path, query, now_ms() / 1000)
            .err()?;
        let code = match e {
            paged_jobs::sign::SignatureError::Expired => "url_expired",
            _ => "bad_signature",
        };
        Some(error(403, code, e.to_string()))
    }

    fn bundle(&self, id: &str) -> Response {
        match self.scripts.zip(id) {
            Some(bytes) => Response::with_body(200, "application/zip", bytes),
            None => error(404, "not_found", format!("no script {id}")),
        }
    }
}

impl Service for CloudService {
    fn name(&self) -> &str {
        "paged-ids-cloud"
    }

    /// Everything a request's head decides: the signed downloads, and who may
    /// use the other routes.
    fn authorize(&self, request: &Request) -> Option<Response> {
        let path = request.path.trim_end_matches('/');
        let parts: Vec<&str> = path.split('/').skip(1).collect();
        // A signed download URL is its own credential.
        if let ["ids-cloud", "scripts", _, "bundle.zip"] = parts.as_slice() {
            if request.method != "GET" {
                return Some(error(405, "method_not_allowed", "GET a bundle"));
            }
            return self.unsigned(request);
        }
        let message = match self.auth.check(request).err()? {
            AuthError::Missing => "send paged's API key as the bearer token or x-api-key",
            AuthError::Unknown => "the API key is not one of this server's",
        };
        Some(error(401, "unauthorized", message).header("www-authenticate", "Bearer"))
    }

    fn call(&self, request: Request, _: &mut ConnectionCtx) -> Response {
        if let Some(answer) = self.authorize(&request) {
            return answer;
        }
        let path = request.path.trim_end_matches('/').to_string();
        let parts: Vec<&str> = path.split('/').skip(1).collect();
        if let ["ids-cloud", "scripts", id, "bundle.zip"] = parts.as_slice() {
            return self.bundle(id);
        }
        let method = request.method.as_str();
        let registering = method == "POST" && parts.as_slice() == ["v3", "scripts"];
        if !registering && request.body.len() > MAX_REQUEST {
            return error(
                413,
                "payload_too_large",
                format!("a request is at most {MAX_REQUEST} bytes"),
            );
        }
        let body = &request.body;
        match (method, parts.as_slice()) {
            ("POST", ["v3", "create-rendition"]) => self.job(
                "create-rendition",
                read(body).and_then(|r| map::rendition(&r)),
            ),
            ("POST", ["v3", "merge-data"]) => {
                self.job("merge-data", read(body).and_then(|r| map::merge(&r, false)))
            }
            ("POST", ["v4", "merge-data"]) => {
                self.job("merge-data", read(body).and_then(|r| map::merge(&r, true)))
            }
            ("POST", ["v3", "merge-data-tags"]) => self.job(
                "merge-data-tags",
                read(body).and_then(|r| map::merge_tags(&r)),
            ),
            ("POST", ["v3", "document-info"]) => self.job(
                "document-info",
                read(body).and_then(|r| map::document_info(&r)),
            ),
            ("POST", ["v3", "remap-links"]) => {
                // Required by the description; paged reads no asset
                // manager, so the token is never used or passed on.
                if request
                    .header("x-aem-token")
                    .is_none_or(|t| t.trim().is_empty())
                {
                    return error(400, "invalid_request", "the header x-aem-token is required");
                }
                self.job("remap-links", read(body).and_then(|r| map::remap_links(&r)))
            }
            ("POST", ["v3", "convert-indesign-to-idml"]) => self.refuse(
                "convert-indesign-to-idml",
                "params.targetDocuments",
                "paged reads IDML, not InDesign's own format: convert documents once in \
                 InDesign with the script `paged ids converter` writes",
            ),
            ("POST", ["v3", "convert-pdf-to-indesign"]) => self.refuse(
                "convert-pdf-to-indesign",
                "params.targetDocuments",
                "paged does not convert a PDF into an InDesign document",
            ),
            ("GET", ["v3", "status", id]) => self.status(&request, id),
            ("POST", ["v3", "scripts"]) => self.register(&request),
            ("GET", ["v3", "scripts"]) => self.list(&request),
            ("PUT", ["v3", "scripts", name @ .., "app-version"]) if !name.is_empty() => {
                self.app_version(&name.join("/"), body)
            }
            ("GET", ["v3", "scripts", name @ ..]) if !name.is_empty() => {
                match self.scripts.get(&name.join("/")) {
                    Some(r) => json_response(200, &self.details(&r)),
                    None => error(404, "not_found", format!("no script {}", name.join("/"))),
                }
            }
            ("DELETE", ["v3", "scripts", name @ ..]) if !name.is_empty() => {
                match self.scripts.delete(&name.join("/")) {
                    Ok(()) => Response::new(204),
                    Err(e) => Self::script_error(e),
                }
            }
            ("GET", ["v3", "app-versions"]) => {
                let (major, minor) = paged_compat_ids_dom::COMPAT_VERSION
                    .split_once('.')
                    .unwrap_or((paged_compat_ids_dom::COMPAT_VERSION, "0"));
                json_response(
                    200,
                    &[AppVersion {
                        product: "indesign".into(),
                        major_app_version: major.into(),
                        minor_app_version: minor.into(),
                        status: "active".into(),
                    }],
                )
            }
            ("GET", ["ids-cloud", "unsupported"]) => {
                let refused: Vec<_> = self
                    .refused()
                    .into_iter()
                    .map(|(route, field, count)| json!({ "route": route, "field": field, "count": count }))
                    .collect();
                let total: u64 = self.refused().iter().map(|r| r.2).sum();
                json_response(200, &json!({ "refused": refused, "total": total }))
            }
            ("POST", ["v3", id, name @ ..]) if !name.is_empty() => {
                self.execute(id, &name.join("/"), body)
            }
            (_, ["v3" | "v4", ..]) if method != "GET" && method != "POST" => error(
                405,
                "method_not_allowed",
                format!("{method} is not answered here"),
            ),
            _ => error(404, "not_found", format!("no route {method} {path}")),
        }
    }

    fn max_body(&self) -> usize {
        scripts::MAX_BUNDLE + 256 * 1024
    }

    fn overloaded(&self) -> Response {
        error(503, "unavailable", paged_serve::OVERLOADED)
    }

    fn reject(&self, why: &Rejection) -> Response {
        let code = match why {
            Rejection::TooLarge { .. } => "payload_too_large",
            Rejection::BodyTimeout => "timeout",
            Rejection::BadBody(_) => "invalid_request",
        };
        error(why.status(), code, why.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_numbers_read() {
        assert_eq!(query_number(Some("size=5&page=2"), "page"), Ok(Some(2)));
        assert_eq!(query_number(Some("size=5"), "page"), Ok(None));
        assert_eq!(query_number(None, "page"), Ok(None));
        assert!(query_number(Some("page=x"), "page").is_err());
    }
}
