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

//! A library of repositories on disk, laid out as the editor keeps its own in
//! the browser (core ADR 180, `docs/reference/paged-repo-format.md`):
//! `repos/<name>/{meta.json, refs.json, evidence.jsonl, packs/<n>.pack|idx}`.
//! `paged library` fills it; `paged mcp` serves it.
//!
//! Several processes may use one library: a writer holds the repository's
//! `.lock` from before it reads the refs until its files are written
//! ([`DiskLibrary::lock`]), and a reader shares it while it opens. Each file
//! is written whole, a pack never over another, and `meta.json`, which says
//! the document is there, last.

use std::fs;
use std::io::{ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use anyhow::{anyhow, bail, Context as _, Result};
use paged_host::write_whole;
use paged_repo::{faulting, Ctx, Error, Loc, PackStore, Policy, Repo};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::cli::RemoteArgs;

/// The person a local library belongs to.
pub const LOCAL_OWNER: &str = "user:local";

pub struct DiskLibrary {
    root: PathBuf,
}

/// The file in a repository's folder its writers lock.
const LOCK: &str = ".lock";

/// One repository held for writing: nobody else writes or opens it until
/// this is dropped (or its process ends).
#[derive(Debug)]
pub struct RepoLock {
    name: String,
    _file: fs::File,
}

/// The lock `taken`; a file system without locks has one writer at a time by
/// agreement, as before there was a lock.
fn held(taken: std::io::Result<()>) -> std::io::Result<()> {
    match taken {
        Err(e) if e.kind() == ErrorKind::Unsupported => Ok(()),
        taken => taken,
    }
}

pub fn valid_name(name: &str) -> bool {
    paged_repo::tools::valid_name(name)
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

impl DiskLibrary {
    pub fn new(root: impl Into<PathBuf>) -> DiskLibrary {
        DiskLibrary { root: root.into() }
    }

    /// `$PAGED_LIBRARY`, else `~/.paged/library`.
    pub fn default_root() -> PathBuf {
        if let Some(p) = std::env::var_os("PAGED_LIBRARY") {
            return p.into();
        }
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| ".".into());
        home.join(".paged").join("library")
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn dir(&self, name: &str) -> Result<PathBuf> {
        if !valid_name(name) {
            bail!("`{name}` is not a document name: lowercase letters, digits and '-'");
        }
        Ok(self.root.join("repos").join(name))
    }

    /// Whether the library holds a document named `name`: its import ended,
    /// so it has both its refs and its `meta.json`.
    pub fn exists(&self, name: &str) -> bool {
        self.dir(name).is_ok_and(|d| complete(&d))
    }

    pub fn list(&self) -> Result<Vec<Value>> {
        let mut out = Vec::new();
        let Ok(entries) = fs::read_dir(self.root.join("repos")) else {
            return Ok(out);
        };
        for e in entries.flatten().filter(|e| complete(&e.path())) {
            if let Ok(meta) = fs::read(e.path().join("meta.json")) {
                out.push(serde_json::from_slice(&meta)?);
            }
        }
        out.sort_by_key(|m: &Value| std::cmp::Reverse(m["updatedAt"].as_i64().unwrap_or(0)));
        Ok(out)
    }

    /// The folder of the document `name`, which must be there.
    fn existing(&self, name: &str) -> Result<PathBuf> {
        let dir = self.dir(name)?;
        if !complete(&dir) {
            bail!("no document `{name}` in {}", self.root.display());
        }
        Ok(dir)
    }

    /// The document `name` held for writing. Take it before
    /// [`DiskLibrary::open_held`]: what is read under it is what the write
    /// builds on.
    pub fn lock(&self, name: &str) -> Result<RepoLock> {
        lock_dir(name, &self.existing(name)?)
    }

    /// The repository `name`, with its commits, trees and chunk lists read
    /// in, to read from. It waits for a writer to finish.
    pub fn open(&self, name: &str) -> Result<Repo<PackStore>> {
        let dir = self.existing(name)?;
        // A library nothing wrote since there are locks has no lock file.
        let lock = fs::File::open(dir.join(LOCK)).ok();
        if let Some(lock) = &lock {
            held(lock.lock_shared()).with_context(|| format!("locking {}", dir.display()))?;
        }
        self.load(name, &dir)
    }

    /// The repository a writer holds, as it is now.
    pub fn open_held(&self, lock: &RepoLock) -> Result<Repo<PackStore>> {
        self.load(&lock.name, &self.existing(&lock.name)?)
    }

    fn load(&self, name: &str, dir: &Path) -> Result<Repo<PackStore>> {
        let mut store = PackStore::new();
        if let Ok(packs) = fs::read_dir(dir.join("packs")) {
            for p in packs.flatten() {
                let file = p.file_name().to_string_lossy().to_string();
                // A pack with no index is a write that did not finish: ignored.
                if let Some(n) = file
                    .strip_suffix(".idx")
                    .and_then(|n| n.parse::<u32>().ok())
                {
                    store
                        .load_index(n, &fs::read(p.path())?)
                        .map_err(|e| anyhow!("{e}"))?;
                }
            }
        }
        if let Ok(refs) = fs::read(dir.join("refs.json")) {
            store.load_refs(&refs).map_err(|e| anyhow!("{e}"))?;
        }
        store
            .load_evidence(&fs::read(dir.join("evidence.jsonl")).unwrap_or_default())
            .map_err(|e| anyhow!("{e}"))?;
        for (h, loc) in store.metadata() {
            let bytes = self.read(name, &loc)?;
            store.provide(h, bytes).map_err(|e| anyhow!("{e}"))?;
        }
        Ok(Repo::new(store, Ok(Policy::local(LOCAL_OWNER))))
    }

    fn read(&self, name: &str, loc: &Loc) -> Result<Vec<u8>> {
        let mut f = fs::File::open(
            self.dir(name)?
                .join("packs")
                .join(format!("{}.pack", loc.pack)),
        )?;
        f.seek(SeekFrom::Start(loc.offset))?;
        let mut buf = vec![0u8; loc.len as usize];
        f.read_exact(&mut buf)?;
        Ok(buf)
    }

    /// Runs `op`, reading from the packs whatever object it turns out to need.
    pub fn run<T>(
        &self,
        name: &str,
        repo: &mut Repo<PackStore>,
        op: impl FnMut(&mut Repo<PackStore>) -> std::result::Result<T, Error>,
    ) -> Result<T> {
        faulting(
            repo,
            |l| {
                self.read(name, l)
                    .map_err(|e| Error::Package(e.to_string()))
            },
            op,
        )
        .map_err(|e| anyhow!("{e}"))
    }

    /// Writes what the last operations changed: pack, index, refs, evidence,
    /// then `meta.json`. `repo` was opened under `lock`.
    pub fn persist(&self, lock: &RepoLock, repo: &mut Repo<PackStore>) -> Result<()> {
        let name = &lock.name;
        let dir = self.dir(name)?;
        let packs = dir.join("packs");
        fs::create_dir_all(&packs)?;
        let f = repo.store.flush();
        if let Some(p) = f.pack {
            let pack = packs.join(format!("{}.pack", p.id));
            let index = packs.join(format!("{}.idx", p.id));
            // A pack with no index is a write that did not finish.
            if pack.exists() && !index.exists() {
                fs::remove_file(&pack)?;
            }
            fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&pack)
                .and_then(|mut file| file.write_all(&p.data))
                .with_context(|| format!("writing {}", pack.display()))?;
            write_whole(&index, &p.index)?;
        }
        write_whole(dir.join("refs.json"), &f.refs)?;
        if !f.evidence.is_empty() {
            let path = dir.join("evidence.jsonl");
            let mut lines = match fs::read(&path) {
                Ok(lines) => lines,
                Err(e) if e.kind() == ErrorKind::NotFound => Vec::new(),
                Err(e) => return Err(e).with_context(|| format!("reading {}", path.display())),
            };
            for line in f.evidence {
                lines.extend_from_slice(&line);
                lines.push(b'\n');
            }
            write_whole(&path, lines)?;
        }
        let meta_path = dir.join("meta.json");
        let mut meta: Value = fs::read(&meta_path)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_else(|| json!({ "id": name, "name": name, "createdAt": now() }));
        meta["updatedAt"] = json!(now());
        meta["head"] = json!(repo.head("main").map(|h| h.to_hex()));
        write_whole(meta_path, serde_json::to_vec(&meta)?)?;
        Ok(())
    }

    /// The server repository the document `name` last synced with.
    pub fn remote(&self, name: &str) -> Result<Option<RemoteRef>> {
        let meta = fs::read(self.existing(name)?.join("meta.json"))?;
        let meta: Value = serde_json::from_slice(&meta)?;
        Ok(serde_json::from_value(meta["remote"].clone()).ok())
    }

    /// Remembers `remote` as the one the document held syncs with.
    pub fn set_remote(&self, lock: &RepoLock, remote: &RemoteRef) -> Result<()> {
        let path = self.existing(&lock.name)?.join("meta.json");
        let mut meta: Value = serde_json::from_slice(&fs::read(&path)?)?;
        meta["remote"] = serde_json::to_value(remote)?;
        write_whole(path, serde_json::to_vec(&meta)?)?;
        Ok(())
    }

    /// Opens a file as a new document named `name`.
    pub fn import(&self, name: &str, file: &[u8], file_name: &str) -> Result<String> {
        let (_, head) = self.create(name, |repo| {
            repo.import(file, file_name, "main", &Ctx::human(LOCAL_OWNER, now()))
                .map_err(|e| anyhow!("{e}"))
        })?;
        Ok(head.to_hex())
    }

    /// A new document named `name`, with what `fill` puts in its repository.
    fn create<T>(
        &self,
        name: &str,
        fill: impl FnOnce(&mut Repo<PackStore>) -> Result<T>,
    ) -> Result<(RepoLock, T)> {
        let taken = || anyhow!("a document named `{name}` exists");
        let dir = self.dir(name)?;
        if complete(&dir) {
            return Err(taken());
        }
        // In memory first: a file that is no document leaves nothing.
        let mut repo = Repo::new(PackStore::new(), Ok(Policy::local(LOCAL_OWNER)));
        let filled = fill(&mut repo)?;
        fs::create_dir_all(&dir).with_context(|| format!("creating {}", dir.display()))?;
        let lock = lock_dir(name, &dir)?;
        if complete(&dir) {
            return Err(taken());
        }
        // What an import that did not finish left.
        for left in ["packs", "refs.json", "evidence.jsonl", "meta.json"] {
            let left = dir.join(left);
            let gone = match fs::symlink_metadata(&left) {
                Ok(m) if m.is_dir() => fs::remove_dir_all(&left),
                Ok(_) => fs::remove_file(&left),
                Err(_) => Ok(()),
            };
            gone.with_context(|| format!("removing {}", left.display()))?;
        }
        self.persist(&lock, &mut repo)?;
        Ok((lock, filled))
    }
}

/// A repository of a paged.server, as `meta.json` keeps it (the editor's
/// library writes the same).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RemoteRef {
    pub url: String,
    /// `NAME`, or `WORKSPACE/NAME`.
    pub repo: String,
}

impl std::fmt::Display for RemoteRef {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}/{}", self.url, self.repo)
    }
}

/// How long one request to a server may take: a pack is up to 32 MiB.
#[cfg(feature = "fetch")]
const SYNC_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(900);

#[cfg(feature = "fetch")]
impl RemoteRef {
    fn new(url: &str, repo: &str) -> Result<RemoteRef> {
        // The token goes with every request, so plain http is for this
        // machine only, as in the fetch policy (engine ADR 1361).
        let origin = paged_jobs::fetch::Origin::of(url).map_err(|e| anyhow!(e))?;
        if origin.scheme() != "https" && !origin.is_loopback() {
            bail!("{url} is not https: the token would travel in the clear");
        }
        let parts: Vec<&str> = repo.split('/').collect();
        if parts.len() > 2 || !parts.iter().all(|p| valid_name(p)) {
            bail!("`{repo}` is not a repository: NAME, or WORKSPACE/NAME");
        }
        Ok(RemoteRef {
            url: url.trim_end_matches('/').to_string(),
            repo: repo.to_string(),
        })
    }

    /// What `args` name, else what `document` last synced with.
    fn of(lib: &DiskLibrary, document: &str, args: &RemoteArgs) -> Result<RemoteRef> {
        let last = lib.remote(document)?;
        let url = args
            .server
            .as_deref()
            .or(last.as_ref().map(|r| r.url.as_str()))
            .ok_or_else(|| anyhow!("`{document}` has not synced yet: name the --server"))?;
        let repo = args
            .repo
            .as_deref()
            .or(last.as_ref().map(|r| r.repo.as_str()))
            .unwrap_or(document);
        RemoteRef::new(url, repo)
    }

    fn connect(&self) -> Result<paged_sync::Remote> {
        let token = std::env::var("PAGED_SERVER_TOKEN").unwrap_or_default();
        if token.is_empty() {
            bail!("$PAGED_SERVER_TOKEN is not set: the token of {}", self.url);
        }
        let agent =
            paged_jobs::fetch::server_agent(&self.url, SYNC_TIMEOUT).map_err(|e| anyhow!(e))?;
        Ok(paged_sync::Remote::new(
            agent, &self.url, &self.repo, &token,
        ))
    }
}

/// `paged library push <document>`.
#[cfg(feature = "fetch")]
pub fn push_cmd(root: &Path, document: &str, args: &RemoteArgs) -> Result<()> {
    let lib = DiskLibrary::new(root);
    let lock = lib.lock(document)?;
    let mut repo = lib.open_held(&lock)?;
    let to = RemoteRef::of(&lib, document, args)?;
    let remote = to.connect()?;
    let head = repo
        .head(&args.ref_name)
        .ok_or_else(|| anyhow!("`{document}` has no `{}`", args.ref_name))?;
    let push = remote
        .offer(&repo, &args.ref_name)
        .map_err(|e| anyhow!("{e}"))?;
    for (_, hash) in &push.objects {
        if let Some(loc) = repo.store.locate(hash) {
            let bytes = lib.read(document, &loc)?;
            repo.store
                .provide(*hash, bytes)
                .map_err(|e| anyhow!("{e}"))?;
        }
    }
    let sent = remote.send(&repo, push).map_err(|e| anyhow!("{e}"))?;
    let ctx = Ctx::human(LOCAL_OWNER, now());
    repo.record(&ctx, "push", &to.to_string(), "ok");
    lib.persist(&lock, &mut repo)?;
    lib.set_remote(&lock, &to)?;
    println!(
        "{document} {} {head} to {to}: {} objects, {} bytes",
        args.ref_name, sent.sent, sent.bytes
    );
    Ok(())
}

/// `paged library pull <document>`.
#[cfg(feature = "fetch")]
pub fn pull_cmd(root: &Path, document: &str, args: &RemoteArgs) -> Result<()> {
    let lib = DiskLibrary::new(root);
    let lock = lib.lock(document)?;
    let mut repo = lib.open_held(&lock)?;
    let from = RemoteRef::of(&lib, document, args)?;
    let fetched = from
        .connect()?
        .fetch(&repo, &args.ref_name)
        .map_err(|e| anyhow!("{e}"))?;
    let head = fetched.head;
    if !fetched.changed() {
        println!("{document} {} {head} is what {from} has", args.ref_name);
        return Ok(());
    }
    let ctx = Ctx::human(LOCAL_OWNER, now());
    lib.run(document, &mut repo, |r| fetched.receive(r, &ctx))?;
    repo.record(&ctx, "pull", &from.to_string(), "ok");
    lib.persist(&lock, &mut repo)?;
    lib.set_remote(&lock, &from)?;
    println!("{document} {} {head} from {from}", args.ref_name);
    Ok(())
}

/// `paged library clone <repository> --server URL`.
#[cfg(feature = "fetch")]
pub fn clone_cmd(root: &Path, repo: &str, server: &str, name: Option<&str>) -> Result<()> {
    let lib = DiskLibrary::new(root);
    let from = RemoteRef::new(server, repo)?;
    let name = name.unwrap_or_else(|| repo.rsplit('/').next().unwrap_or(repo));
    let (lock, head) = lib.create(name, |repo| {
        let ctx = Ctx::human(LOCAL_OWNER, now());
        let head = from
            .connect()?
            .pull(repo, "main", &ctx)
            .map_err(|e| anyhow!("{e}"))?;
        repo.record(&ctx, "clone", &from.to_string(), "ok");
        Ok(head)
    })?;
    lib.set_remote(&lock, &from)?;
    println!("{name} {head} from {from}");
    Ok(())
}

#[cfg(not(feature = "fetch"))]
fn no_client() -> Result<()> {
    bail!("this build of paged has no network client (the `fetch` feature)")
}

#[cfg(not(feature = "fetch"))]
pub fn push_cmd(_: &Path, _: &str, _: &RemoteArgs) -> Result<()> {
    no_client()
}

#[cfg(not(feature = "fetch"))]
pub fn pull_cmd(_: &Path, _: &str, _: &RemoteArgs) -> Result<()> {
    no_client()
}

#[cfg(not(feature = "fetch"))]
pub fn clone_cmd(_: &Path, _: &str, _: &str, _: Option<&str>) -> Result<()> {
    no_client()
}

/// Whether `dir` holds a document: `meta.json` is written last, but an
/// import before it was could fail with only that written.
fn complete(dir: &Path) -> bool {
    dir.join("meta.json").exists() && dir.join("refs.json").exists()
}

/// Hold the folder `dir` of `name` for writing.
fn lock_dir(name: &str, dir: &Path) -> Result<RepoLock> {
    let locking = || format!("locking {}", dir.display());
    let file = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(dir.join(LOCK))
        .with_context(locking)?;
    held(file.lock()).with_context(locking)?;
    Ok(RepoLock {
        name: name.to_string(),
        _file: file,
    })
}

/// `paged library import <file> [--name]` and `paged library list`.
pub fn import_cmd(root: &Path, file: &Path, name: Option<&str>) -> Result<()> {
    let lib = DiskLibrary::new(root);
    let stem = file
        .file_stem()
        .map(|s| s.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let derived: String = stem
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let name = name
        .map(String::from)
        .unwrap_or_else(|| derived.trim_matches('-').to_string());
    let bytes = fs::read(file).with_context(|| format!("reading {}", file.display()))?;
    let file_name = file
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let head = lib.import(&name, &bytes, &file_name)?;
    println!("{name} {head}");
    Ok(())
}

pub fn list_cmd(root: &Path) -> Result<()> {
    for d in DiskLibrary::new(root).list()? {
        println!(
            "{}\t{}",
            d["name"].as_str().unwrap_or(""),
            d["head"].as_str().unwrap_or("-")
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn document() -> Vec<u8> {
        paged_gen::fixtures::tagged_template_idml()
    }

    #[test]
    fn a_failed_import_leaves_the_name_free() {
        let dir = tempfile::tempdir().unwrap();
        let lib = DiskLibrary::new(dir.path());
        assert!(lib.import("book", b"no document", "book.idml").is_err());
        assert!(lib.list().unwrap().is_empty());
        lib.import("book", &document(), "book.idml").unwrap();
        let again = lib.import("book", &document(), "book.idml").unwrap_err();
        assert_eq!(again.to_string(), "a document named `book` exists");
    }

    /// Before, `meta.json` was written first: what such an import left does
    /// not hold the name either.
    #[test]
    fn what_an_unfinished_import_left_is_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let lib = DiskLibrary::new(dir.path());
        let repo = dir.path().join("repos/book");
        fs::create_dir_all(repo.join("packs")).unwrap();
        fs::write(repo.join("meta.json"), br#"{"name":"book","createdAt":1}"#).unwrap();
        fs::write(repo.join("packs/0.pack"), b"half").unwrap();
        assert!(!lib.exists("book"));
        assert!(lib.list().unwrap().is_empty());
        lib.import("book", &document(), "book.idml").unwrap();
        lib.open("book").unwrap();
    }

    #[test]
    fn an_unknown_document_is_not_created_by_locking_it() {
        let dir = tempfile::tempdir().unwrap();
        let lib = DiskLibrary::new(dir.path());
        let e = lib.lock("none").unwrap_err().to_string();
        assert!(e.starts_with("no document `none` in "), "{e}");
        assert!(!dir.path().join("repos").exists());
    }

    /// Writers at once: every one's branch and pack is there afterwards.
    #[test]
    fn writers_at_once_lose_nothing() {
        const WRITERS: usize = 6;
        const ROUNDS: usize = 5;
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        DiskLibrary::new(root)
            .import("book", &document(), "book.idml")
            .unwrap();
        std::thread::scope(|s| {
            for w in 0..WRITERS {
                s.spawn(move || {
                    let lib = DiskLibrary::new(root);
                    for n in 0..ROUNDS {
                        let lock = lib.lock("book").unwrap();
                        let mut repo = lib.open_held(&lock).unwrap();
                        let ctx = Ctx::human(LOCAL_OWNER, 1);
                        let to = format!("drafts/{LOCAL_OWNER}/{w}-{n}");
                        let at = lib
                            .run("book", &mut repo, |r| r.branch("main", &to, &ctx))
                            .unwrap();
                        let tree = lib
                            .run("book", &mut repo, |r| Ok(r.read_commit(&at)?.tree))
                            .unwrap();
                        lib.run("book", &mut repo, |r| {
                            r.commit(Default::default(), tree, &to, &ctx, &to, None)
                        })
                        .unwrap();
                        lib.persist(&lock, &mut repo).unwrap();
                        drop(lock);
                        lib.open("book").unwrap();
                    }
                });
            }
        });
        let lib = DiskLibrary::new(root);
        let mut repo = lib.open("book").unwrap();
        for w in 0..WRITERS {
            for n in 0..ROUNDS {
                let at = format!("drafts/{LOCAL_OWNER}/{w}-{n}");
                let log = lib.run("book", &mut repo, |r| r.log(&at)).unwrap();
                assert_eq!(log.len(), 2, "{at}");
            }
        }
        let packs = fs::read_dir(root.join("repos/book/packs")).unwrap().count();
        assert_eq!(packs, 2 * (1 + WRITERS * ROUNDS));
    }
}
