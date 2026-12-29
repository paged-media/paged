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

//! A client for paged.server: push a local repository's ref, pull one back,
//! fetch a projection. The negotiation is the one core's `paged-repo` runs
//! in-process (`push`), over HTTP: offer addresses, send what the server
//! lacks, then ask it to move the ref.

#[cfg(any(test, feature = "testing"))]
pub mod testing;

use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;

use paged_repo::{
    pack_of, reachable, read_records, Ctx, Error as RepoError, Hash, Kind, Repo, Store,
};

/// Packs above this are split, keeping each upload well under request limits.
const PACK_MAX: usize = 32 * 1024 * 1024;
const OFFER_BATCH: usize = 4096;

type Objects = BTreeMap<Hash, (Kind, Vec<u8>)>;

type Response = ureq::http::Response<ureq::Body>;

/// A request to send: the method, and the JSON body for those that carry one.
enum Call {
    Get(String),
    Delete(String),
    Post(String, serde_json::Value),
    Put(String, serde_json::Value),
}

/// Where a call goes, and as whom.
#[derive(Clone)]
struct Server {
    agent: ureq::Agent,
    base: String,
    token: String,
}

impl Server {
    fn new(agent: ureq::Agent, base: &str, token: &str) -> Server {
        Server {
            agent,
            base: base.trim_end_matches('/').to_string(),
            token: token.to_string(),
        }
    }

    fn send(&self, call: Call) -> Result<Response, Error> {
        let auth = format!("Bearer {}", self.token);
        let (req, body) = match call {
            Call::Get(url) => {
                return answer(self.agent.get(&url).header("authorization", &auth).call())
            }
            Call::Delete(url) => {
                return answer(
                    self.agent
                        .delete(&url)
                        .header("authorization", &auth)
                        .call(),
                )
            }
            Call::Post(url, body) => (self.agent.post(&url), body),
            Call::Put(url, body) => (self.agent.put(&url), body),
        };
        // Compact JSON (ureq 3's own writer pretty-prints).
        answer(
            req.header("authorization", &auth)
                .header("content-type", "application/json")
                .send(&body.to_string().into_bytes()[..]),
        )
    }

    fn json(&self, call: Call) -> Result<serde_json::Value, Error> {
        read_json(self.send(call)?)
    }
}

/// A response below 400 is the answer; from 400 up it is the server's
/// problem, read from its JSON body.
fn answer(r: Result<Response, ureq::Error>) -> Result<Response, Error> {
    match r {
        Ok(resp) if resp.status().as_u16() < 400 => Ok(resp),
        Ok(resp) => {
            let status = resp.status().as_u16();
            let p: serde_json::Value = read_json(resp).unwrap_or_default();
            let s = |k: &str| p.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
            Err(Error::Server(status, s("title"), s("detail")))
        }
        // An agent that reports a status as an error has read no body.
        Err(ureq::Error::StatusCode(status)) => {
            Err(Error::Server(status, String::new(), String::new()))
        }
        Err(e) => Err(Error::Transport(e.to_string())),
    }
}

/// The JSON a response carries. Read without the 10 MB cap ureq puts on
/// `read_json`, as ureq 2 read it.
fn read_json<T: serde::de::DeserializeOwned>(resp: Response) -> Result<T, Error> {
    serde_json::from_reader(resp.into_body().into_reader())
        .map_err(|e| Error::Transport(e.to_string()))
}

#[derive(Debug)]
pub enum Error {
    Repo(RepoError),
    /// The server answered with a problem: status, title, detail.
    Server(u16, String, String),
    Transport(String),
}

impl From<RepoError> for Error {
    fn from(e: RepoError) -> Self {
        Error::Repo(e)
    }
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Repo(e) => write!(f, "{e}"),
            Error::Server(s, t, d) => write!(f, "{s} {t}: {d}"),
            Error::Transport(e) => write!(f, "{e}"),
        }
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct PushReport {
    pub offered: usize,
    pub sent: usize,
    pub bytes: usize,
}

/// What a push sends ([`Remote::offer`]).
#[derive(Debug, Clone)]
pub struct Push {
    ref_name: String,
    head: Hash,
    expected: Option<Hash>,
    offered: usize,
    /// The objects the server lacks, in the order they are sent.
    pub objects: Vec<(Kind, Hash)>,
}

/// What a pull brought ([`Remote::fetch`]).
#[derive(Debug, Clone)]
pub struct Fetched {
    ref_name: String,
    expected: Option<Hash>,
    /// The server's head of the ref.
    pub head: Hash,
    objects: Objects,
}

impl Fetched {
    /// Whether the server's head is another than `local`'s was.
    pub fn changed(&self) -> bool {
        self.expected != Some(self.head)
    }

    /// Moves the local ref through the local kernel, so local policy still
    /// applies: a server that moved away from this history is refused.
    pub fn receive(&self, local: &mut Repo<impl Store>, ctx: &Ctx) -> Result<(), RepoError> {
        if !self.changed() {
            return Ok(());
        }
        local.receive(
            self.objects.clone(),
            &self.ref_name,
            self.expected,
            Some(self.head),
            ctx,
            false,
        )
    }
}

/// One repository of a server.
pub struct Remote {
    server: Server,
    /// `r/{repo}` for a personal repository, `w/{ws}/r/{repo}` for a workspace's.
    prefix: String,
}

impl Remote {
    /// The repository `repo` (or `workspace/repo`) of the server at `base`,
    /// reached through `agent` as the bearer of `token`.
    pub fn new(agent: ureq::Agent, base: &str, repo: &str, token: &str) -> Remote {
        Remote {
            server: Server::new(agent, base, token),
            prefix: match repo.split_once('/') {
                Some((ws, repo)) => format!("w/{ws}/r/{repo}"),
                None => format!("r/{repo}"),
            },
        }
    }

    fn url(&self, route: &str) -> String {
        format!("{}/v1/{}/{}", self.server.base, self.prefix, route)
    }

    fn json(&self, call: Call) -> Result<serde_json::Value, Error> {
        self.server.json(call)
    }

    /// Opens a change request to merge `source` into `target`.
    pub fn open_change(
        &self,
        source: &str,
        target: &str,
        title: &str,
    ) -> Result<serde_json::Value, Error> {
        let body = serde_json::json!({ "source": source, "target": target, "title": title });
        self.json(Call::Post(self.url("cr"), body))
    }

    pub fn changes(&self) -> Result<serde_json::Value, Error> {
        self.json(Call::Get(self.url("cr")))
    }

    /// `approve`, `merge` or `close` change request `id`.
    pub fn change(&self, id: i64, action: &str) -> Result<serde_json::Value, Error> {
        self.json(Call::Post(
            self.url(&format!("cr/{id}/{action}")),
            serde_json::json!({}),
        ))
    }

    fn bytes(resp: Response) -> Result<Vec<u8>, Error> {
        let mut out = Vec::new();
        resp.into_body()
            .into_reader()
            .read_to_end(&mut out)
            .map_err(|e| Error::Transport(e.to_string()))?;
        Ok(out)
    }

    pub fn refs(&self) -> Result<BTreeMap<String, Hash>, Error> {
        match self.server.send(Call::Get(self.url("refs"))) {
            Ok(resp) => {
                let m: BTreeMap<String, String> = read_json(resp)?;
                Ok(m.into_iter()
                    .filter_map(|(k, v)| Hash::from_hex(&v).map(|h| (k, h)))
                    .collect())
            }
            // A repository nobody has pushed to yet has no refs to read.
            Err(Error::Server(404, ..)) => Ok(BTreeMap::new()),
            Err(e) => Err(e),
        }
    }

    /// Pushes `ref_name`: only what the server lacks travels.
    pub fn push(&self, local: &Repo<impl Store>, ref_name: &str) -> Result<PushReport, Error> {
        let push = self.offer(local, ref_name)?;
        self.send(local, push)
    }

    /// The first half of a push: what `ref_name` reaches that the server
    /// lacks. A store that reads objects from disk reads
    /// [`Push::objects`] in before [`Remote::send`].
    pub fn offer(&self, local: &Repo<impl Store>, ref_name: &str) -> Result<Push, Error> {
        let head = local.head(ref_name).ok_or_else(|| {
            Error::Repo(RepoError::RefConflict {
                name: ref_name.into(),
                expected: None,
                found: None,
            })
        })?;
        let remote = self.refs()?;
        // A commit the server already has a ref at, it has all of.
        let known: BTreeSet<Hash> = remote
            .values()
            .copied()
            .filter(|h| local.store.has(h))
            .collect();
        let offer = reachable(&local.store, &[head], |c| known.contains(c))?;
        let mut missing = BTreeSet::new();
        for batch in offer.chunks(OFFER_BATCH) {
            let hex: Vec<String> = batch.iter().map(|(_, h)| h.to_hex()).collect();
            let lacks: Vec<String> = read_json(
                self.server
                    .send(Call::Post(self.url("have"), serde_json::json!(hex)))?,
            )?;
            missing.extend(lacks.iter().filter_map(|h| Hash::from_hex(h)));
        }
        Ok(Push {
            ref_name: ref_name.to_string(),
            head,
            expected: remote.get(ref_name).copied(),
            offered: offer.len(),
            objects: offer
                .into_iter()
                .filter(|(_, h)| missing.contains(h))
                .collect(),
        })
    }

    /// The second half: uploads what the offer found missing, then moves the
    /// server's ref from where it was.
    pub fn send(&self, local: &Repo<impl Store>, push: Push) -> Result<PushReport, Error> {
        let mut report = PushReport {
            offered: push.offered,
            ..Default::default()
        };
        let mut rest = &push.objects[..];
        while !rest.is_empty() {
            let mut size = 0;
            let count = rest
                .iter()
                .take_while(|(_, h)| {
                    let before = size;
                    size += local.store.get(h).map_or(0, |b| b.len());
                    before == 0 || size <= PACK_MAX
                })
                .count();
            let (now, later) = rest.split_at(count);
            let pack = pack_of(&local.store, now)?;
            answer(
                self.server
                    .agent
                    .put(self.url("objects"))
                    .header("authorization", &format!("Bearer {}", self.server.token))
                    .header("content-type", "application/octet-stream")
                    .send(&pack[..]),
            )?;
            report.bytes += pack.len();
            report.sent += now.len();
            rest = later;
        }
        let body = serde_json::json!({
            "expected": push.expected.map(|h| h.to_hex()),
            "new": push.head.to_hex(),
        });
        self.server.send(Call::Post(
            self.url(&format!("refs/{}", push.ref_name)),
            body,
        ))?;
        Ok(report)
    }

    /// Pulls `ref_name` into `local` ([`Remote::fetch`], then
    /// [`Fetched::receive`]).
    pub fn pull(
        &self,
        local: &mut Repo<impl Store>,
        ref_name: &str,
        ctx: &Ctx,
    ) -> Result<Hash, Error> {
        let fetched = self.fetch(local, ref_name)?;
        fetched.receive(local, ctx)?;
        Ok(fetched.head)
    }

    /// One pack of what the server's head of `ref_name` adds to what
    /// `local`'s heads reach; nothing travels when `local` is there already.
    pub fn fetch(&self, local: &Repo<impl Store>, ref_name: &str) -> Result<Fetched, Error> {
        let head = *self.refs()?.get(ref_name).ok_or_else(|| {
            Error::Server(
                404,
                "Not found".into(),
                format!("no `{ref_name}` on the server"),
            )
        })?;
        let expected = local.head(ref_name);
        let mut objects = Objects::new();
        if expected != Some(head) {
            let have: Vec<String> = local
                .store
                .refs()
                .into_iter()
                .map(|(_, h)| h.to_hex())
                .collect();
            let body = serde_json::json!({ "want": head.to_hex(), "have": have });
            let pack = Self::bytes(self.server.send(Call::Post(self.url("fetch"), body))?)?;
            objects.extend(
                read_records(&pack)?
                    .into_iter()
                    .map(|(k, h, b)| (h, (k, b))),
            );
        }
        Ok(Fetched {
            ref_name: ref_name.to_string(),
            expected,
            head,
            objects,
        })
    }

    /// The server's `.paged` projection of `ref_name`.
    pub fn file(&self, ref_name: &str, history: bool) -> Result<Vec<u8>, Error> {
        let q = if history { "?history=1" } else { "" };
        Self::bytes(
            self.server
                .send(Call::Get(self.url(&format!("file/{ref_name}{q}"))))?,
        )
    }

    pub fn evidence(&self) -> Result<Vec<serde_json::Value>, Error> {
        read_json(self.server.send(Call::Get(self.url("evidence")))?)
    }
}

/// A workspace: members' roles and the policy its repositories obey.
pub struct Workspace {
    server: Server,
    ws: String,
}

impl Workspace {
    pub fn new(agent: ureq::Agent, base: &str, ws: &str, token: &str) -> Workspace {
        Workspace {
            server: Server::new(agent, base, token),
            ws: ws.to_string(),
        }
    }

    fn url(&self, route: &str) -> String {
        format!("{}/v1/w/{}{route}", self.server.base, self.ws)
    }

    pub fn create(&self) -> Result<serde_json::Value, Error> {
        self.server
            .json(Call::Post(self.url(""), serde_json::json!({})))
    }

    /// `{seq, policy}`.
    pub fn policy(&self) -> Result<serde_json::Value, Error> {
        self.server.json(Call::Get(self.url("/policy")))
    }

    /// Replaces the policy at version `expected_seq`.
    pub fn set_policy(
        &self,
        expected_seq: i64,
        policy: serde_json::Value,
    ) -> Result<serde_json::Value, Error> {
        let body = serde_json::json!({ "expected_seq": expected_seq, "policy": policy });
        self.server.json(Call::Put(self.url("/policy"), body))
    }

    pub fn policy_log(&self) -> Result<serde_json::Value, Error> {
        self.server.json(Call::Get(self.url("/policy/log")))
    }
}

impl Remote {
    /// Collects what no ref reaches (owner only).
    pub fn collect(&self) -> Result<serde_json::Value, Error> {
        self.json(Call::Post(self.url("gc"), serde_json::json!({})))
    }

    /// Erases the repository: its key first, then its bytes (owner only).
    pub fn erase(&self) -> Result<serde_json::Value, Error> {
        let url = self.url("").trim_end_matches('/').to_string();
        self.json(Call::Delete(url))
    }

    /// Moves `ref_name` from `expected` to nothing.
    pub fn delete_ref(&self, ref_name: &str, expected: Hash) -> Result<(), Error> {
        let body = serde_json::json!({ "expected": expected.to_hex(), "new": null });
        self.server
            .send(Call::Post(self.url(&format!("refs/{ref_name}")), body))?;
        Ok(())
    }
}
