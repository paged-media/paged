/*
 * This file is part of paged (https://paged.media): paged.server, the optional
 * remote for paged repositories.
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

//! `/mcp`: paged.server as an MCP server (Streamable HTTP, one JSON answer per
//! POST, no server-initiated stream), for a model client such as Claude.
//!
//! The tools are core's `paged-mcp` catalog. The caller signs in with OAuth
//! (a 401 names the protected-resource metadata), and every call is an
//! agent's: `agent:<client>` acting for the signed-in person, in a run named by
//! the MCP session. Repositories check that person's role and the kernel
//! confines the agent to `agent/<run>/…` refs at the default autonomy, so what
//! a model writes reaches `main` only through a change request a person
//! approves. Engine tools act in the person's open editor tab (`session`).

use paged_mcp::{tools, Content, Host, Outcome};
use serde_json::{json, Value};
use worker::{Env, Headers, Method, Request, RequestInit, Response, Result};

use crate::problem::problem;
use crate::{
    auth, oauth, ACTOR_HEADER, CLIENT_HEADER, ON_BEHALF_HEADER, REPO_HEADER, ROUTE_HEADER,
    RUN_HEADER, VERSION_HEADER, WORKSPACE_HEADER,
};

const SESSION_HEADER: &str = "mcp-session-id";

pub struct WorkerHost<'a> {
    env: &'a Env,
    principal: String,
    client: String,
    run: String,
    origin: String,
}

fn valid(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// `repo` or `workspace/repo`.
fn document(args: &Value) -> std::result::Result<(Option<String>, String), String> {
    let d = args["document"].as_str().unwrap_or("");
    match d.split_once('/') {
        Some((ws, repo)) if valid(ws) && valid(repo) => {
            Ok((Some(ws.into()), format!("{ws}/{repo}")))
        }
        None if valid(d) => Ok((None, d.into())),
        _ => Err(format!(
            "`{d}` is not a document name (repository, or workspace/repository)"
        )),
    }
}

fn reference(args: &Value, key: &str) -> String {
    args[key]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or("main")
        .to_string()
}

fn enc(s: &str) -> String {
    worker::url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
}

/// What a Durable Object answered; `version` for a document's file.
struct Answer {
    status: u16,
    version: Option<String>,
    bytes: Vec<u8>,
}

/// What the run's engine object answered, and the document it holds: the ref
/// it was opened by and the version it is.
struct Working {
    document: String,
    reference: String,
    version: String,
    bytes: Vec<u8>,
}

impl WorkerHost<'_> {
    fn agent(&self) -> String {
        format!(
            "agent:{}",
            if self.client.is_empty() {
                "mcp"
            } else {
                &self.client
            }
        )
    }

    /// One call into a Durable Object, as this agent (or, for a directory, as the person).
    async fn call_object(
        &self,
        ns: &str,
        object: &str,
        headers: &[(&str, &str)],
        method: Method,
        url: &str,
        body: Option<Value>,
    ) -> std::result::Result<Answer, String> {
        let h = Headers::new();
        for (k, v) in headers {
            h.set(k, v).map_err(|e| e.to_string())?;
        }
        let mut init = RequestInit::new();
        init.with_method(method).with_headers(h);
        if let Some(b) = body {
            init.with_body(Some(b.to_string().into()));
        }
        let req = Request::new_with_init(url, &init).map_err(|e| e.to_string())?;
        let namespace = self.env.durable_object(ns).map_err(|e| e.to_string())?;
        let stub = namespace
            .id_from_name(object)
            .and_then(|id| id.get_stub())
            .map_err(|e| e.to_string())?;
        let mut resp = stub
            .fetch_with_request(req)
            .await
            .map_err(|e| e.to_string())?;
        Ok(Answer {
            status: resp.status_code(),
            version: resp.headers().get(VERSION_HEADER).ok().flatten(),
            bytes: resp.bytes().await.map_err(|e| e.to_string())?,
        })
    }

    async fn repo(
        &self,
        args: &Value,
        method: Method,
        route: &str,
        query: &str,
        body: Option<Value>,
    ) -> std::result::Result<Vec<u8>, String> {
        self.repo_answer(args, method, route, query, body)
            .await
            .map(|a| a.bytes)
    }

    async fn repo_answer(
        &self,
        args: &Value,
        method: Method,
        route: &str,
        query: &str,
        body: Option<Value>,
    ) -> std::result::Result<Answer, String> {
        let (ws, name) = document(args)?;
        let agent = self.agent();
        let mut headers = vec![
            (ACTOR_HEADER, agent.as_str()),
            (ON_BEHALF_HEADER, self.principal.as_str()),
            (RUN_HEADER, self.run.as_str()),
            (CLIENT_HEADER, self.client.as_str()),
            (ROUTE_HEADER, route),
            (REPO_HEADER, name.as_str()),
        ];
        if let Some(ws) = &ws {
            headers.push((WORKSPACE_HEADER, ws.as_str()));
        }
        let url = format!("https://repo/mcp?{query}");
        let answer = self
            .call_object("REPO", &name, &headers, method, &url, body)
            .await?;
        if answer.status >= 400 {
            let p: Value = serde_json::from_slice(&answer.bytes).unwrap_or_default();
            return Err(format!(
                "{} — {}",
                p["title"].as_str().unwrap_or("refused"),
                p["detail"].as_str().unwrap_or("")
            ));
        }
        Ok(answer)
    }

    async fn repo_json(
        &self,
        args: &Value,
        method: Method,
        route: &str,
        query: &str,
        body: Option<Value>,
    ) -> Outcome {
        match self.repo(args, method, route, query, body).await {
            Ok(b) => Outcome::json(serde_json::from_slice(&b).unwrap_or(Value::Null)),
            Err(e) => Outcome::error(e),
        }
    }

    async fn list_documents(&self, args: &Value) -> Outcome {
        let (object, route, headers) = match args["workspace"].as_str() {
            Some(ws) if valid(ws) => (
                ws.to_string(),
                "repos",
                vec![(ACTOR_HEADER, self.principal.as_str())],
            ),
            Some(ws) => return Outcome::error(format!("`{ws}` is not a workspace name")),
            None => (format!("home:{}", self.principal), "internal/repos", vec![]),
        };
        let mut headers = headers;
        headers.push((ROUTE_HEADER, route));
        let url = format!("https://workspace/v1/w/{object}/{route}");
        match self
            .call_object("WORKSPACE", &object, &headers, Method::Get, &url, None)
            .await
        {
            Ok(a) if a.status < 400 => Outcome::json(
                json!({ "documents": serde_json::from_slice::<Value>(&a.bytes).unwrap_or_default() }),
            ),
            Ok(_) => Outcome::error("no such workspace, or you are not a member"),
            Err(e) => Outcome::error(e),
        }
    }
}

impl WorkerHost<'_> {
    /// One raw call into this run's engine object.
    async fn engine_op(
        &self,
        op: &str,
        extra: &[(&str, &str)],
        body: Option<Vec<u8>>,
    ) -> std::result::Result<Working, String> {
        let h = Headers::new();
        let base = [
            ("x-paged-engine-op", op),
            ("x-paged-run", self.run.as_str()),
            (ON_BEHALF_HEADER, self.principal.as_str()),
        ];
        for (k, v) in base.iter().chain(extra.iter()) {
            h.set(k, v).map_err(|e| e.to_string())?;
        }
        let mut init = RequestInit::new();
        init.with_method(Method::Post).with_headers(h);
        if let Some(b) = body {
            init.with_body(Some(worker::js_sys::Uint8Array::from(b.as_slice()).into()));
        }
        let req = Request::new_with_init("https://engine/op", &init).map_err(|e| e.to_string())?;
        let ns = self
            .env
            .durable_object("ENGINE")
            .map_err(|e| e.to_string())?;
        let stub = ns
            .id_from_name(&self.run)
            .and_then(|id| id.get_stub())
            .map_err(|e| e.to_string())?;
        let mut resp = stub
            .fetch_with_request(req)
            .await
            .map_err(|e| e.to_string())?;
        let header = |k: &str| resp.headers().get(k).ok().flatten().unwrap_or_default();
        let (document, reference, version) = (
            header("x-paged-document"),
            header("x-paged-ref"),
            header(VERSION_HEADER),
        );
        let status = resp.status_code();
        let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
        if status >= 400 {
            let p: Value = serde_json::from_slice(&bytes).unwrap_or_default();
            return Err(format!(
                "{} — {}",
                p["title"].as_str().unwrap_or("refused"),
                p["detail"].as_str().unwrap_or("")
            ));
        }
        Ok(Working {
            document,
            reference,
            version,
            bytes,
        })
    }

    /// Engine tools with no tab: the run's working copy, in the headless engine.
    async fn headless(&self, tool: &str, args: &Value) -> Outcome {
        let json = |b: &[u8]| serde_json::from_slice::<Value>(b).unwrap_or_default();
        match tool {
            "open_document" => {
                let reference = reference(args, "ref");
                let route = format!("file/{reference}");
                let file = match self.repo_answer(args, Method::Get, &route, "", None).await {
                    Ok(f) => f,
                    Err(e) => return Outcome::error(e),
                };
                let version = file.version.unwrap_or_default();
                let (_, name) = match document(args) {
                    Ok(d) => d,
                    Err(e) => return Outcome::error(e),
                };
                match self
                    .engine_op(
                        "open",
                        &[
                            ("x-paged-document", &name),
                            ("x-paged-ref", &reference),
                            (VERSION_HEADER, &version),
                        ],
                        Some(file.bytes),
                    )
                    .await
                {
                    Ok(opened) => {
                        // The repository learns of the run's working copy, so
                        // that erasing the repository removes it. A copy the
                        // repository does not know of is not kept.
                        let note = self
                            .repo(
                                args,
                                Method::Post,
                                crate::repo_object::INTERNAL_WORKING,
                                "",
                                Some(json!({ "run": self.run })),
                            )
                            .await;
                        if let Err(e) = note {
                            let doc = [("x-paged-document", name.as_str())];
                            let _ = self.engine_op("erase", &doc, None).await;
                            return Outcome::error(e);
                        }
                        Outcome::json(
                            json!({ "opened": json(&opened.bytes), "engine": "headless" }),
                        )
                    }
                    Err(e) => Outcome::error(e),
                }
            }
            "run_script" | "render_page" => {
                let call = if tool == "run_script" {
                    json!({ "script": args["source"] })
                } else {
                    json!({ "render": { "page": args["page"].as_u64().unwrap_or(1) } })
                };
                match self
                    .engine_op("run", &[], Some(call.to_string().into_bytes()))
                    .await
                {
                    Ok(ran) => {
                        let out = json(&ran.bytes);
                        if let Some(png) = out["png"].as_str() {
                            return Outcome {
                                content: vec![Content::Image {
                                    data: png.to_string(),
                                    mime: "image/png".into(),
                                }],
                                ..Default::default()
                            };
                        }
                        let failed = out["error"].is_string();
                        Outcome {
                            is_error: failed,
                            ..Outcome::json(
                                json!({ "output": out["output"], "error": out["error"] }),
                            )
                        }
                    }
                    Err(e) => Outcome::error(e),
                }
            }
            "save_document" => {
                let w = match self.engine_op("file", &[], None).await {
                    Ok(w) => w,
                    Err(e) => return Outcome::error(e),
                };
                let q = format!(
                    "opened={}&base={}&message={}",
                    enc(&w.reference),
                    enc(&w.version),
                    enc(args["message"].as_str().unwrap_or("Save"))
                );
                let doc = json!({ "document": w.document });
                let saved = match self.repo_bytes(&doc, &q, w.bytes).await {
                    Ok(b) => json(&b),
                    Err(e) => return Outcome::error(e),
                };
                // The working copy is that version now: the next save is over it.
                let on = [
                    ("x-paged-ref", saved["ref"].as_str().unwrap_or("")),
                    (VERSION_HEADER, saved["at"].as_str().unwrap_or("")),
                ];
                if let Err(e) = self.engine_op("saved", &on, None).await {
                    return Outcome::error(e);
                }
                Outcome::json(json!({
                    "saved": saved,
                    "next": "On your branch; propose_change asks for it to reach main.",
                }))
            }
            other => Outcome::error(format!("no tool {other}")),
        }
    }

    /// POSTs a whole file to the repository's `commit-file` route, as this agent.
    async fn repo_bytes(
        &self,
        args: &Value,
        query: &str,
        file: Vec<u8>,
    ) -> std::result::Result<Vec<u8>, String> {
        let (ws, name) = document(args)?;
        let agent = self.agent();
        let h = Headers::new();
        let mut pairs = vec![
            (ACTOR_HEADER, agent.as_str()),
            (ON_BEHALF_HEADER, self.principal.as_str()),
            (RUN_HEADER, self.run.as_str()),
            (CLIENT_HEADER, self.client.as_str()),
            (ROUTE_HEADER, "commit-file"),
            (REPO_HEADER, name.as_str()),
        ];
        if let Some(ws) = &ws {
            pairs.push((WORKSPACE_HEADER, ws.as_str()));
        }
        for (k, v) in pairs {
            h.set(k, v).map_err(|e| e.to_string())?;
        }
        let mut init = RequestInit::new();
        init.with_method(Method::Post)
            .with_headers(h)
            .with_body(Some(
                worker::js_sys::Uint8Array::from(file.as_slice()).into(),
            ));
        let req = Request::new_with_init(&format!("https://repo/mcp?{query}"), &init)
            .map_err(|e| e.to_string())?;
        let ns = self.env.durable_object("REPO").map_err(|e| e.to_string())?;
        let stub = ns
            .id_from_name(&name)
            .and_then(|id| id.get_stub())
            .map_err(|e| e.to_string())?;
        let mut resp = stub
            .fetch_with_request(req)
            .await
            .map_err(|e| e.to_string())?;
        let status = resp.status_code();
        let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
        if status >= 400 {
            let p: Value = serde_json::from_slice(&bytes).unwrap_or_default();
            return Err(format!(
                "{} — {}",
                p["title"].as_str().unwrap_or("refused"),
                p["detail"].as_str().unwrap_or("")
            ));
        }
        Ok(bytes)
    }
}

impl Host for WorkerHost<'_> {
    fn name(&self) -> &str {
        "paged.server"
    }

    fn tools(&self) -> Vec<tools::Tool> {
        tools::select(&[tools::STORE, tools::REFERENCE, tools::ENGINE, tools::LIVE])
    }

    fn view(&self) -> Option<String> {
        Some(crate::view::HTML.to_string())
    }

    async fn call(&self, tool: &str, args: Value) -> Outcome {
        match tool {
            "list_documents" => self.list_documents(&args).await,
            "describe_document" => {
                let q = format!("ref={}", enc(&reference(&args, "ref")));
                self.repo_json(&args, Method::Get, "tree", &q, None).await
            }
            "read_part" => {
                let path = args["path"].as_str().unwrap_or("");
                let q = format!("ref={}&path={}", enc(&reference(&args, "ref")), enc(path));
                match self.repo(&args, Method::Get, "part", &q, None).await {
                    Ok(b) => match String::from_utf8(b) {
                        Ok(t) if t.len() <= 200_000 => Outcome::ok(t),
                        Ok(t) => Outcome::ok(format!(
                            "{path}: {} bytes of text; too long to show whole.\n{}",
                            t.len(),
                            &t[..t.char_indices().nth(20_000).map_or(t.len(), |(i, _)| i)]
                        )),
                        Err(e) => {
                            Outcome::ok(format!("{path}: {} bytes, not text", e.as_bytes().len()))
                        }
                    },
                    Err(e) => Outcome::error(e),
                }
            }
            "history" => {
                let route = format!("log/{}", reference(&args, "ref"));
                match self.repo(&args, Method::Get, &route, "", None).await {
                    Ok(b) => {
                        let log: Vec<Value> = serde_json::from_slice(&b).unwrap_or_default();
                        let versions: Vec<Value> = log
                            .iter()
                            .map(|e| {
                                let c = &e["commit"];
                                json!({
                                    "version": e["hash"], "message": c["message"], "author": c["author"]["id"],
                                    "agent": c["author"]["kind"] == "agent", "ts": c["ts"],
                                    "for": c["provenance"]["on_behalf_of"],
                                })
                            })
                            .collect();
                        Outcome::json(json!({ "versions": versions }))
                    }
                    Err(e) => Outcome::error(e),
                }
            }
            "diff" => {
                let q = format!(
                    "from={}&to={}",
                    enc(&reference(&args, "from")),
                    enc(&reference(&args, "to"))
                );
                self.repo_json(&args, Method::Get, "diff", &q, None).await
            }
            "create_branch" => {
                let name = args["name"].as_str().unwrap_or("");
                if !valid(name) {
                    return Outcome::error("a branch name is lowercase letters, digits and '-'");
                }
                let to = format!("agent/{}/{name}", self.run);
                let body = json!({ "from": reference(&args, "from"), "to": to });
                self.repo_json(&args, Method::Post, "branch", "", Some(body))
                    .await
            }
            "commit_parts" => {
                let body = json!({ "branch": args["branch"], "message": args["message"], "parts": args["parts"] });
                self.repo_json(&args, Method::Post, "commit", "", Some(body))
                    .await
            }
            "propose_change" => {
                let body = json!({ "source": args["branch"], "target": reference(&args, "target"), "title": args["title"] });
                match self.repo(&args, Method::Post, "cr", "", Some(body)).await {
                    Ok(b) => {
                        let cr: Value = serde_json::from_slice(&b).unwrap_or_default();
                        Outcome::json(json!({
                            "change_request": cr,
                            "next": "A person with review rights approves it and merges it; it is not on main yet.",
                        }))
                    }
                    Err(e) => Outcome::error(e),
                }
            }
            "list_changes" => self.repo_json(&args, Method::Get, "cr", "", None).await,
            "download_link" => {
                let Some(cfg) = oauth::Config::from(self.env) else {
                    return Outcome::error("this server signs no links (no token secret)");
                };
                let (ws, name) = match document(&args) {
                    Ok(d) => d,
                    Err(e) => return Outcome::error(e),
                };
                // The link names the version the ref is at now, read as this
                // person: someone who may not read the repository gets no
                // link, and the link does not follow the ref.
                let reference = reference(&args, "ref");
                let q = format!("ref={}", enc(&reference));
                let version = match self.repo(&args, Method::Get, "tree", &q, None).await {
                    Ok(b) => serde_json::from_slice::<Value>(&b)
                        .ok()
                        .and_then(|t| t["version"].as_str().map(String::from)),
                    Err(e) => return Outcome::error(e),
                };
                let Some(version) = version else {
                    return Outcome::error("that version could not be read");
                };
                let link = oauth::mint_link(
                    &cfg,
                    &self.origin,
                    &oauth::Link {
                        object: name,
                        workspace: ws,
                        reference,
                        version: version.clone(),
                        actor: self.principal.clone(),
                    },
                );
                Outcome::json(
                    json!({ "url": link, "version": version, "expires_in": oauth::LINK_TTL }),
                )
            }
            "lookup_api" => {
                Outcome::json(paged_mcp::lookup(args["query"].as_str().unwrap_or(""), 12))
            }
            t if tools::ENGINE.contains(&t)
                && args.get("session").is_none()
                && crate::engine_object::available(self.env) =>
            {
                // No tab named: the person's tab when one is connected, else the headless engine.
                if crate::session::live_sessions(self.env, &self.principal)
                    .await
                    .is_empty()
                {
                    self.headless(t, &args).await
                } else {
                    crate::session::engine_call(
                        self.env,
                        &self.principal,
                        &self.agent(),
                        &self.run,
                        t,
                        args,
                    )
                    .await
                }
            }
            t if tools::ENGINE.contains(&t) || tools::LIVE.contains(&t) => {
                crate::session::engine_call(
                    self.env,
                    &self.principal,
                    &self.agent(),
                    &self.run,
                    t,
                    args,
                )
                .await
            }
            other => Outcome::error(format!("no tool {other}")),
        }
    }
}

/// `/mcp` itself.
pub async fn serve(mut req: Request, env: &Env) -> Result<Response> {
    let url = req.url()?;
    if req.method() != Method::Post {
        let mut r = problem(
            405,
            "Method not allowed",
            "POST JSON-RPC messages; this server opens no stream",
        )?;
        r.headers_mut().set("allow", "POST")?;
        return Ok(r);
    }
    let who = match auth::principal(&req, env) {
        Ok(p) => p,
        Err(_) => {
            let mut r = problem(401, "Unauthenticated", "sign in with OAuth")?;
            r.headers_mut()
                .set("www-authenticate", &oauth::challenge(&url))?;
            return Ok(r);
        }
    };
    let session = req.headers().get(SESSION_HEADER)?.filter(|s| {
        !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    });
    let raw = req.bytes().await?;
    // Every message is charged to the signed-in person, by count and by size.
    let charges = [
        (crate::limit::Limit::Mcp, 1),
        (crate::limit::Limit::Bytes, raw.len() as u64),
    ];
    if let Some(refused) = crate::limit::identity(env, &who.id, &charges).await? {
        return Ok(refused);
    }
    let msg: Value = match serde_json::from_slice(&raw) {
        Ok(m) => m,
        Err(_) => {
            return Response::from_json(
                &json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": "parse error" } }),
            )
        }
    };
    let initializing = msg["method"] == "initialize";
    // A new session names a run; a session's calls share it, so its branches do.
    let run = match (&session, initializing) {
        (Some(s), false) => s.to_lowercase(),
        _ => crate::crypto::random(9).to_lowercase().replace('_', "-"),
    };
    let host = WorkerHost {
        env,
        principal: who.id,
        client: who
            .client
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
            .take(32)
            .collect::<String>()
            .to_lowercase(),
        run: run
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
            .collect(),
        origin: oauth::origin(&url),
    };
    match paged_mcp::handle(&host, &msg).await {
        None => Ok(Response::empty()?.with_status(202)),
        Some(answer) => {
            let mut r = Response::from_json(&answer)?;
            if initializing {
                r.headers_mut().set(SESSION_HEADER, &host.run)?;
            }
            Ok(r)
        }
    }
}
