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

//! `paged mcp`: the paged MCP tools over stdio, for Claude Desktop and Claude
//! Code, with nothing deployed. Store tools work on the disk library
//! (`paged library`); engine tools run on the application host
//! ([`paged_host::App`], PM-0026), as `paged script`, `paged serve` and
//! `paged jobs` do, so a tool answers what the command of its name answers:
//! `preflight_document` is `paged preflight`, `package_document` is `paged
//! package`. Their arguments are the host's option types.
//!
//! A script a model writes reads the library's folder (`/`) and writes its
//! `exports` folder (`/exports`); the versions are written by the store tools
//! alone. It reaches the network only for the origins `--allow-origin` lists.
//!
//! Writes are an agent's, as on paged.server: `agent:local` acting for
//! `user:local`, on `agent/<run>/…` branches, with provenance; the local
//! library's owner merges them (the editor, or `paged`).

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::path::PathBuf;

use anyhow::{anyhow, bail};
use paged_host::{
    App, AppOptions, ConsoleSink, ExportFormat, Mount, NoticeSink, OpenOptions, PackageOptions,
    PdfExportOptions, RenderOptions,
};
use paged_host_api::{
    DataApplyOptions, DocHandle, DocumentHost as _, NewDocument, PreflightOptions, SaveChoice,
    SignOffOptions, VPath,
};
use paged_jobs::fetch::FetchPolicy;
use paged_mcp::{tools, Content, Host, Outcome};
use paged_repo::{Actor, Commit, Ctx, Hash, PackStore, Provenance, Repo};
use serde::de::DeserializeOwned;
use serde_json::{json, Value};

use crate::library::{valid_name, DiskLibrary, RepoLock, LOCAL_OWNER};
use crate::options::DocumentOptions;

/// The library document the engine tools act on.
struct Opened {
    document: String,
    version: Hash,
    /// The ref (or version) it was opened by, then the branch it is saved on.
    reference: String,
    doc: DocHandle,
}

pub struct LocalHost {
    lib: DiskLibrary,
    app: RefCell<App>,
    opened: RefCell<Option<Opened>>,
    run: String,
    scratch: PathBuf,
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

fn reference(args: &Value, key: &str) -> String {
    args[key]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or("main")
        .to_string()
}

/// A failure as the tool's answer, its causes included.
fn fail(e: impl std::fmt::Display) -> Outcome {
    Outcome::error(format!("{e:#}"))
}

/// The arguments of `args` that are not the tool's `own`, as an option type
/// of the host: one it does not know is refused by its name.
fn options<T: DeserializeOwned>(args: &Value, own: &[&str]) -> anyhow::Result<T> {
    let mut rest = args.as_object().cloned().unwrap_or_default();
    rest.retain(|k, v| !own.contains(&k.as_str()) && !v.is_null());
    Ok(serde_json::from_value(Value::Object(rest))?)
}

/// `v` with what the document's host had to say since the last tool.
fn with_diagnostics(app: &mut App, doc: DocHandle, mut v: Value) -> anyhow::Result<Value> {
    let said: Vec<String> = app
        .session(doc)?
        .take_notices()
        .iter()
        .map(ToString::to_string)
        .collect();
    if !said.is_empty() {
        v["diagnostics"] = json!(said);
    }
    Ok(v)
}

impl LocalHost {
    pub fn new(
        library: PathBuf,
        allow_origins: &[String],
        assets: &DocumentOptions,
    ) -> anyhow::Result<LocalHost> {
        let run = format!("local-{:x}", now() as u64 & 0xff_ffff_ffff);
        let scratch = std::env::temp_dir().join(format!("paged-mcp-{}", std::process::id()));
        let lib = DiskLibrary::new(library);
        let exports = lib.root().join("exports");
        let mount = |at: &str, dir: PathBuf, writable| -> anyhow::Result<Mount> {
            let at = VPath::parse(at)?;
            Ok(Mount { at, dir, writable })
        };
        let mut app = App::new(AppOptions {
            mounts: vec![
                mount("/", lib.root().to_path_buf(), false)?,
                mount("/exports", exports, true)?,
            ],
            // The documents read links below the mounts and the operator's
            // link folders only (engine ADR 1366): a script may read what a
            // document packages.
            assets: OpenOptions {
                link_roots: Some(Vec::new()),
                ..assets.host()
            },
            notices: NoticeSink::Keep,
            console: ConsoleSink::Discard,
            profiles: Vec::new(),
        });
        app.set_fetch(Some(paged_jobs::fetch::within(
            FetchPolicy::from_flags(allow_origins).map_err(|e| anyhow!(e))?,
        )));
        Ok(LocalHost {
            lib,
            app: RefCell::new(app),
            opened: RefCell::new(None),
            run,
            scratch,
        })
    }

    fn ctx(&self) -> Ctx {
        Ctx {
            actor: Actor::agent("agent:local"),
            ts: now(),
            provenance: Some(Provenance {
                client: "paged mcp".into(),
                model: None,
                run: self.run.clone(),
                on_behalf_of: LOCAL_OWNER.into(),
            }),
        }
    }

    /// The document `args` name; held for writing when the tool `writes`.
    fn document(
        &self,
        args: &Value,
        writes: bool,
    ) -> anyhow::Result<(String, Repo<PackStore>, Option<RepoLock>)> {
        let d = args["document"].as_str().unwrap_or("");
        if !valid_name(d) {
            bail!("`{d}` is not a document name in this library");
        }
        let opened = if writes {
            self.lib
                .lock(d)
                .and_then(|lock| Ok((self.lib.open_held(&lock)?, Some(lock))))
        } else {
            self.lib.open(d).map(|repo| (repo, None))
        };
        opened.map(|(repo, lock)| (d.to_string(), repo, lock))
    }

    /// Write what the tool changed, under the lock it took.
    fn persist(&self, lock: &Option<RepoLock>, repo: &mut Repo<PackStore>) -> anyhow::Result<()> {
        let lock = lock
            .as_ref()
            .ok_or_else(|| anyhow!("the document was opened to read only"))?;
        self.lib.persist(lock, repo)
    }

    fn version(repo: &Repo<PackStore>, r: &str) -> Option<Hash> {
        repo.head(r).or_else(|| Hash::from_hex(r))
    }

    fn tree(
        &self,
        name: &str,
        repo: &mut Repo<PackStore>,
        at: Hash,
    ) -> anyhow::Result<paged_repo::Tree> {
        self.lib.run(name, repo, |r| {
            let c: Commit = r.read_commit(&at)?;
            r.read_tree(&c.tree)
        })
    }

    fn file(&self, ext: &str) -> PathBuf {
        let _ = std::fs::create_dir_all(&self.scratch);
        self.scratch.join(format!("{}-{}.{ext}", self.run, now()))
    }

    fn store_tool(&self, tool: &str, args: &Value) -> Outcome {
        if tool == "list_documents" {
            return match self.lib.list() {
                Ok(d) => Outcome::json(json!({ "documents": d, "library": self.lib.root() })),
                Err(e) => fail(e),
            };
        }
        let writes = matches!(
            tool,
            "create_branch" | "commit_parts" | "propose_change" | "download_link"
        );
        let (name, mut repo, lock) = match self.document(args, writes) {
            Ok(x) => x,
            Err(e) => return fail(e),
        };
        let ctx = self.ctx();
        let out = (|| -> anyhow::Result<Value> {
            match tool {
                "describe_document" => {
                    let at = Self::version(&repo, &reference(args, "ref"))
                        .ok_or_else(|| anyhow!("no such ref"))?;
                    let t = self.tree(&name, &mut repo, at)?;
                    let refs: BTreeMap<String, String> = paged_repo::Store::refs(&repo.store)
                        .into_iter()
                        .map(|(k, v)| (k, v.to_hex()))
                        .collect();
                    Ok(json!({ "version": at.to_hex(), "refs": refs,
                               "parts": t.entries.iter().map(|e| json!({ "path": e.path, "size": e.size })).collect::<Vec<_>>() }))
                }
                "read_part" => {
                    let at = Self::version(&repo, &reference(args, "ref"))
                        .ok_or_else(|| anyhow!("no such ref"))?;
                    let path = args["path"].as_str().unwrap_or("");
                    let t = self.tree(&name, &mut repo, at)?;
                    let e = t
                        .get(path)
                        .cloned()
                        .ok_or_else(|| anyhow!("no part {path}"))?;
                    let bytes = self
                        .lib
                        .run(&name, &mut repo, |r| paged_repo::read_part(&r.store, &e))?;
                    Ok(match String::from_utf8(bytes) {
                        Ok(t) => Value::String(t),
                        Err(b) => {
                            json!({ "path": path, "bytes": b.as_bytes().len(), "text": false })
                        }
                    })
                }
                "history" => {
                    let log = self
                        .lib
                        .run(&name, &mut repo, |r| r.log(&reference(args, "ref")))?;
                    Ok(json!({ "versions": log.iter().map(|(h, c)| json!({
                        "version": h.to_hex(), "message": c.message, "author": c.author.id,
                        "agent": c.provenance.is_some(), "ts": c.ts,
                        "for": c.provenance.as_ref().map(|p| p.on_behalf_of.clone()),
                    })).collect::<Vec<_>>() }))
                }
                "diff" => {
                    let a = Self::version(&repo, &reference(args, "from"))
                        .ok_or_else(|| anyhow!("no such ref"))?;
                    let b = Self::version(&repo, &reference(args, "to"))
                        .ok_or_else(|| anyhow!("no such ref"))?;
                    let (ta, tb) = (
                        self.tree(&name, &mut repo, a)?,
                        self.tree(&name, &mut repo, b)?,
                    );
                    Ok(json!(paged_repo::diff_trees(&ta, &tb).iter()
                        .map(|c| json!({ "path": c.path, "change": format!("{:?}", c.kind).to_lowercase() }))
                        .collect::<Vec<_>>()))
                }
                "create_branch" => {
                    let short = args["name"].as_str().unwrap_or("");
                    if !valid_name(short) {
                        bail!("a branch name is lowercase letters, digits and '-'");
                    }
                    let to = format!("agent/{}/{short}", self.run);
                    let at = self.lib.run(&name, &mut repo, |r| {
                        r.branch(&reference(args, "from"), &to, &ctx)
                    })?;
                    self.persist(&lock, &mut repo)?;
                    Ok(json!({ "ref": to, "at": at.to_hex() }))
                }
                "commit_parts" => {
                    let branch = args["branch"].as_str().unwrap_or("").to_string();
                    let head = repo
                        .head(&branch)
                        .ok_or_else(|| anyhow!("no such branch: start one first"))?;
                    let base = self.tree(&name, &mut repo, head)?;
                    let mut entries: BTreeMap<String, paged_repo::TreeEntry> = base
                        .entries
                        .into_iter()
                        .map(|e| (e.path.clone(), e))
                        .collect();
                    let mut objects = BTreeMap::new();
                    for p in args["parts"].as_array().into_iter().flatten() {
                        let path = p["path"].as_str().unwrap_or("").to_string();
                        if p["delete"] == true {
                            entries.remove(&path);
                            continue;
                        }
                        let bytes = match (p["text"].as_str(), p["base64"].as_str()) {
                            (Some(t), _) => t.as_bytes().to_vec(),
                            (None, Some(b)) => base64::Engine::decode(
                                &base64::engine::general_purpose::STANDARD,
                                b.trim(),
                            )?,
                            _ => bail!("`{path}` needs text, base64 or delete"),
                        };
                        entries.insert(
                            path.clone(),
                            paged_repo::part_entry(path, bytes, &mut objects),
                        );
                    }
                    let tree = paged_repo::Tree {
                        v: 1,
                        entries: entries.into_values().collect(),
                    };
                    tree.validate().map_err(|e| anyhow!("{e}"))?;
                    let tb = paged_repo::encode(&tree);
                    let th = paged_repo::address(paged_repo::Kind::Tree, &tb);
                    objects.insert(th, (paged_repo::Kind::Tree, tb));
                    let message = args["message"].as_str().unwrap_or("").to_string();
                    let at = self.lib.run(&name, &mut repo, |r| {
                        r.commit(objects.clone(), th, &branch, &ctx, &message, None)
                    })?;
                    self.persist(&lock, &mut repo)?;
                    Ok(json!({ "ref": branch, "at": at.to_hex() }))
                }
                "propose_change" | "list_changes" => {
                    let path = self
                        .lib
                        .root()
                        .join("repos")
                        .join(&name)
                        .join("changes.json");
                    let mut list: Vec<Value> = std::fs::read(&path)
                        .ok()
                        .and_then(|b| serde_json::from_slice(&b).ok())
                        .unwrap_or_default();
                    if tool == "list_changes" {
                        return Ok(json!(list));
                    }
                    let source = args["branch"].as_str().unwrap_or("");
                    repo.head(source)
                        .ok_or_else(|| anyhow!("no such branch {source}"))?;
                    let cr = json!({ "id": list.len() + 1, "source": source, "target": reference(args, "target"),
                                     "title": args["title"], "author": ctx.actor.id, "status": "open", "created": now() });
                    list.push(cr.clone());
                    paged_host::write_whole(&path, serde_json::to_vec_pretty(&list)?)?;
                    Ok(
                        json!({ "change_request": cr, "next": "The library's owner reviews and merges it; it is not on main yet." }),
                    )
                }
                "download_link" => {
                    let at = Self::version(&repo, &reference(args, "ref"))
                        .ok_or_else(|| anyhow!("no such ref"))?;
                    let target = reference(args, "ref");
                    let bytes = self.lib.run(&name, &mut repo, |r| {
                        r.export_commit(at, &target, &ctx, false)
                    })?;
                    self.persist(&lock, &mut repo)?;
                    let out = self
                        .lib
                        .root()
                        .join("exports")
                        .join(format!("{name}-{}.paged", &at.to_hex()[..12]));
                    std::fs::create_dir_all(out.parent().expect("has a parent"))?;
                    paged_host::write_whole(&out, bytes)?;
                    Ok(json!({ "url": format!("file://{}", out.display()) }))
                }
                other => bail!("no tool {other}"),
            }
        })();
        match out {
            Ok(v) => Outcome::json(v),
            Err(e) => fail(e),
        }
    }

    /// The library document the engine tools act on.
    fn current(&self) -> anyhow::Result<DocHandle> {
        self.opened
            .borrow()
            .as_ref()
            .map(|o| o.doc)
            .ok_or_else(|| anyhow!("open a document first"))
    }

    /// Open `bytes`, a version of the library's `name`, as the document the
    /// engine tools act on; the one before it is closed. It is a document of
    /// the exports folder: `doc.save()` in a script writes it there.
    fn open_version(
        &self,
        app: &mut App,
        name: &str,
        bytes: &[u8],
        version: Hash,
        reference: String,
    ) -> anyhow::Result<Value> {
        let path = self.file("paged");
        paged_host::write_whole(&path, bytes)?;
        let own = self
            .lib
            .root()
            .join("exports")
            .join(format!("{name}.paged"));
        let doc = app.open_file(
            &path,
            &OpenOptions {
                save_to: Some(own),
                ..OpenOptions::default()
            },
        );
        let _ = std::fs::remove_file(&path);
        let doc = doc?;
        let before = self.opened.borrow_mut().replace(Opened {
            document: name.to_string(),
            version,
            reference,
            doc,
        });
        if let Some(before) = before {
            app.close_document(before.doc, SaveChoice::Discard)?;
        }
        let ids: Vec<String> = app
            .session(doc)?
            .model()?
            .page_ids()
            .map(|p| p.0.clone())
            .collect();
        with_diagnostics(
            app,
            doc,
            json!({ "document": name, "version": version.to_hex(),
                    "loaded": { "pageCount": ids.len(), "pageIds": ids } }),
        )
    }

    fn engine_tool(&self, tool: &str, args: &Value) -> Outcome {
        self.engine_call(&mut self.app.borrow_mut(), tool, args)
            .unwrap_or_else(fail)
    }

    fn engine_call(&self, app: &mut App, tool: &str, args: &Value) -> anyhow::Result<Outcome> {
        match tool {
            "open_document" => {
                let (name, mut repo, lock) = self.document(args, true)?;
                let r = reference(args, "ref");
                let at = Self::version(&repo, &r).ok_or_else(|| anyhow!("no such ref {r}"))?;
                let ctx = self.ctx();
                let bytes = self
                    .lib
                    .run(&name, &mut repo, |x| x.export_commit(at, &r, &ctx, false))?;
                self.persist(&lock, &mut repo)?;
                drop(lock);
                Ok(Outcome::json(self.open_version(app, &name, &bytes, at, r)?))
            }
            "run_script" => self.run_script(app, args["source"].as_str().unwrap_or("")),
            "render_page" => {
                let doc = self.current()?;
                let path = self.file("png");
                let page = args["page"].as_u64().unwrap_or(1).to_string();
                app.render_file(
                    doc,
                    &path,
                    &RenderOptions {
                        page: Some(page),
                        dpi: 96.0,
                        format: Some("png".into()),
                        ..RenderOptions::default()
                    },
                    |_| {},
                )?;
                let png = std::fs::read(&path)?;
                let _ = std::fs::remove_file(&path);
                let data = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, png);
                let mut content = vec![Content::Image {
                    data,
                    mime: "image/png".into(),
                }];
                content.extend(
                    app.session(doc)?
                        .take_notices()
                        .iter()
                        .map(|n| Content::Text(n.to_string())),
                );
                Ok(Outcome {
                    content,
                    ..Default::default()
                })
            }
            "save_document" => self.save_document(app, args),
            "create_document" => self.create_document(app, args),
            "export_document" => {
                let doc = self.current()?;
                let format = args["format"].as_str().unwrap_or("");
                let kind = match format {
                    "pdf" => ExportFormat::Pdf,
                    "idml" => ExportFormat::Idml,
                    "paged" => ExportFormat::Paged,
                    _ => bail!("format is pdf, idml or paged"),
                };
                let mut pdf: PdfExportOptions = options(args, &["format", "file", "pages"])?;
                if let Some(pages) = args["pages"].as_str() {
                    let (from, to) = paged_host::export::parse_page_range(pages)?;
                    (pdf.page_from, pdf.page_to) = (Some(from), Some(to));
                }
                if kind != ExportFormat::Pdf && pdf != PdfExportOptions::default() {
                    bail!("the PDF options go with format pdf");
                }
                let out = self.export_path(args, "", Some(format))?;
                let bytes = app.export_file(doc, &out, kind, &pdf)?;
                Ok(Outcome::json(with_diagnostics(
                    app,
                    doc,
                    json!({ "path": out, "url": format!("file://{}", out.display()),
                            "format": format, "bytes": bytes }),
                )?))
            }
            "package_document" => {
                let doc = self.current()?;
                let package: PackageOptions = options(args, &["file"])?;
                let out = self.export_path(args, "-package", None)?;
                let made = app.package_folder(doc, &out, &package)?;
                Ok(Outcome::json(with_diagnostics(
                    app,
                    doc,
                    json!({ "path": out, "url": format!("file://{}", out.display()),
                            "report": made.report }),
                )?))
            }
            "preflight_document" => {
                let doc = self.current()?;
                let asked: PreflightOptions = options(args, &[])?;
                Ok(Outcome::json(json!(paged_preflight::on_host(
                    app, doc, &asked
                )?)))
            }
            "sign_off_document" => {
                let doc = self.current()?;
                // An agent signs as itself: the name is not an argument.
                let sign = SignOffOptions {
                    by: format!("agent:local for {LOCAL_OWNER}"),
                    ..options(args, &["by", "at"])?
                };
                Ok(Outcome::json(paged_preflight::sign_off_on_host(
                    app, doc, &sign,
                )?))
            }
            "list_links" => {
                let doc = self.current()?;
                Ok(Outcome::json(json!({ "links": app.links(doc)? })))
            }
            "change_link" => {
                let doc = self.current()?;
                let link = args["link"].as_str().unwrap_or("");
                let after = match args["action"].as_str().unwrap_or("") {
                    "relink" => {
                        let file = args["file"].as_str().ok_or_else(|| {
                            anyhow!("relink needs `file`, a path like /photo.jpg")
                        })?;
                        app.relink(doc, link, &VPath::parse(file)?)?
                    }
                    "update" => app.update_link(doc, link)?,
                    "embed" => app.embed_link(doc, link)?,
                    _ => bail!("action is relink, update or embed"),
                };
                Ok(Outcome::json(json!(after)))
            }
            "list_fonts" => {
                let doc = self.current()?;
                Ok(Outcome::json(json!({ "fonts": app.document_fonts(doc)? })))
            }
            "fill_template" => {
                let doc = self.current()?;
                let values = paged_host::template::values_from_json(args["values"].clone())?;
                let fields = values.len();
                app.fill(doc, values)?;
                Ok(Outcome::json(with_diagnostics(
                    app,
                    doc,
                    json!({ "filled": fields }),
                )?))
            }
            "data_bindings" => {
                let doc = self.current()?;
                Ok(Outcome::json(app.data_bindings(doc)?))
            }
            "apply_data" => {
                let doc = self.current()?;
                let run: DataApplyOptions = options(args, &[])?;
                Ok(Outcome::json(app.data_apply(doc, &run)?))
            }
            other => bail!("no tool {other}"),
        }
    }

    /// Where a tool writes: `<library>/exports/<file>[.ext]`, `file` the
    /// document's name (with `suffix`) when the call names none.
    fn export_path(
        &self,
        args: &Value,
        suffix: &str,
        ext: Option<&str>,
    ) -> anyhow::Result<PathBuf> {
        let file = match (args["file"].as_str(), self.opened.borrow().as_ref()) {
            (Some(file), _) => file.to_string(),
            (None, Some(o)) => format!("{}{suffix}", o.document),
            (None, None) => bail!("open a document first"),
        };
        if !valid_name(&file) {
            bail!("a file name is lowercase letters, digits and '-'");
        }
        let dir = self.lib.root().join("exports");
        std::fs::create_dir_all(&dir)?;
        Ok(dir.join(match ext {
            Some(ext) => format!("{file}.{ext}"),
            None => file,
        }))
    }

    /// Run a model's script. It starts on the library document, and only
    /// that one stays open after it.
    fn run_script(&self, app: &mut App, source: &str) -> anyhow::Result<Outcome> {
        let doc = self.current().ok();
        app.activate(doc);
        let result = app.run_script(source, paged_script::ScriptBudget::default());
        let failed = result.error.is_some();
        let mut out = json!({ "ok": !failed, "result": result });
        let mut said = Vec::new();
        for open in app.documents() {
            if Some(open) == doc {
                continue;
            }
            if app.modified(open)? {
                said.push(format!(
                    "{} was closed with unsaved changes: only the library document stays open between scripts",
                    app.info(open)?.name
                ));
            }
            app.close_document(open, SaveChoice::Discard)?;
        }
        match doc {
            Some(doc) if app.documents().contains(&doc) => {
                out = with_diagnostics(app, doc, out)?;
            }
            Some(_) => {
                *self.opened.borrow_mut() = None;
                said.push(
                    "the script closed the library document: open_document opens it again".into(),
                );
            }
            None => {}
        }
        if !said.is_empty() {
            let mut all = out["diagnostics"].as_array().cloned().unwrap_or_default();
            all.extend(said.into_iter().map(Value::String));
            out["diagnostics"] = Value::Array(all);
        }
        Ok(Outcome {
            is_error: failed,
            ..Outcome::json(out)
        })
    }

    fn save_document(&self, app: &mut App, args: &Value) -> anyhow::Result<Outcome> {
        let mut opened = self.opened.borrow_mut();
        let o = opened
            .as_mut()
            .ok_or_else(|| anyhow!("open a document first"))?;
        let bytes = app.export_bytes(o.doc, ExportFormat::Paged, &PdfExportOptions::default())?;
        let snap = paged_repo::import(&bytes, "save").map_err(|e| anyhow!("{e}"))?;
        let lock = self.lib.lock(&o.document)?;
        let mut repo = self.lib.open_held(&lock)?;
        let ctx = self.ctx();
        let message = args["message"].as_str().unwrap_or("Save").to_string();
        let (branch, at) = self.lib.run(&o.document, &mut repo, |r| {
            r.save_edit(
                &o.reference,
                o.version,
                snap.objects.clone(),
                snap.tree,
                &ctx,
                &message,
            )
        })?;
        self.lib.persist(&lock, &mut repo)?;
        o.version = at;
        o.reference.clone_from(&branch);
        Ok(Outcome::json(json!({ "ref": branch, "at": at.to_hex(),
            "next": "On your branch; propose_change asks for it to reach main." })))
    }

    fn create_document(&self, app: &mut App, args: &Value) -> anyhow::Result<Outcome> {
        let name = args["name"].as_str().unwrap_or("");
        if !valid_name(name) {
            bail!("a document name is lowercase letters, digits and '-'");
        }
        if self.lib.exists(name) {
            bail!("a document named `{name}` exists: open_document opens it");
        }
        let spec: NewDocument = options(args, &["name"])?;
        let given = |k: &str| args[k].as_f64().is_some_and(|v| v.is_finite() && v > 0.0);
        let sized = (given("width") || given("widthPt")) && (given("height") || given("heightPt"));
        if !sized && spec.size.is_none() && spec.profile.is_none() {
            bail!("width and height are page sizes in points, above 0 (or name a size, like a4)");
        }
        let made = app.create_document(&spec)?;
        let bytes = app.export_bytes(made, ExportFormat::Paged, &PdfExportOptions::default());
        app.close_document(made, SaveChoice::Discard)?;
        let bytes = bytes?;
        let head = self.lib.import(name, &bytes, &format!("{name}.paged"))?;
        let version = Hash::from_hex(&head).ok_or_else(|| anyhow!("bad version {head}"))?;
        let open = self.open_version(app, name, &bytes, version, "main".into())?;
        Ok(Outcome::json(
            json!({ "document": name, "version": head, "pages": open["loaded"]["pageCount"],
                    "next": "It is open: build it with run_script, keep it with save_document." }),
        ))
    }
}

impl Host for LocalHost {
    fn name(&self) -> &str {
        "paged (local)"
    }

    fn tools(&self) -> Vec<tools::Tool> {
        tools::select(&[tools::STORE, tools::REFERENCE, tools::ENGINE, tools::LOCAL])
    }

    async fn call(&self, tool: &str, args: Value) -> Outcome {
        if tool == "lookup_api" {
            return Outcome::json(paged_mcp::lookup(args["query"].as_str().unwrap_or(""), 12));
        }
        if tools::ENGINE.contains(&tool) || tools::LOCAL.contains(&tool) {
            return self.engine_tool(tool, &args);
        }
        self.store_tool(tool, &args)
    }
}

pub fn run(
    library: PathBuf,
    allow_origins: &[String],
    assets: &DocumentOptions,
) -> anyhow::Result<()> {
    let host = LocalHost::new(library, allow_origins, assets)?;
    paged_mcp::serve_stdio(&host)?;
    let _ = std::fs::remove_dir_all(&host.scratch);
    Ok(())
}
