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

//! `paged jobs`: paged's job API (engine ADRs 1360–1362) served on
//! `paged-serve`, with the cloud REST routes of the InDesign adapter beside
//! it when asked (`--ids-cloud`, engine ADRs 1363–1364), and the client
//! commands that submit, watch, fetch, cancel and list jobs.
//!
//! This binary is the composition root: the job API is the core's, the
//! routes and the script runners are the adapter's, and only here do they
//! meet (`tooling/ci/adapter-layer.mjs`).

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use anyhow::{anyhow, bail, Context as _, Result};
use paged_host::{Mount, OpenOptionsExt as _};
use paged_host_api::VPath;
use paged_jobs::{
    Auth, FetchLimits, FetchPolicy, Jobs, JobsConfig, JobsService, ScriptRunners, Signer,
    WorkerSettings,
};
use paged_serve::{Config, Home, Isolation, Pool, PoolConfig, Routes, Server};
use serde_json::{json, Value};

use crate::cli::{IsolationArg, RuntimeArgs};
use crate::options::DocumentOptions;
use crate::serve::{event_log, request_log};

/// The port `paged jobs serve` listens on and the client calls by default.
pub const DEFAULT_PORT: u16 = 8090;

/// The server the client calls: `--server`, else `$PAGED_JOBS_URL`, else
/// the local default.
pub fn server_url(flag: Option<&str>) -> String {
    flag.map(str::to_string)
        .or_else(|| {
            std::env::var("PAGED_JOBS_URL")
                .ok()
                .filter(|v| !v.is_empty())
        })
        .unwrap_or_else(|| format!("http://127.0.0.1:{DEFAULT_PORT}"))
}

/// The script runners every instance offers: paged's own, and the
/// InDesign adapter's (`ids-extendscript`, `ids-uxp`, `ids-capability`).
pub fn runners() -> ScriptRunners {
    paged_compat_ids_cloud::runner::register(ScriptRunners::default())
}

/// The worker of an instance (`paged internal-instance jobs`).
pub fn instance_worker(settings: &WorkerSettings) -> Result<Box<dyn paged_serve::Worker>, String> {
    paged_jobs::worker::worker(settings, runners())
}

/// `paged jobs serve`'s command line.
pub struct ServeArgs {
    pub port: u16,
    pub bind: String,
    pub instances: Option<usize>,
    pub isolation: IsolationArg,
    pub job_timeout: Option<f64>,
    pub store: Option<PathBuf>,
    pub retention_hours: f64,
    pub max_jobs: usize,
    pub max_queued: usize,
    pub max_queued_bytes: u64,
    pub max_input_bytes: u64,
    pub url_ttl: f64,
    pub allow_origins: Vec<String>,
    pub allow_private_addresses: bool,
    pub fetch_timeout: f64,
    pub mounts: Vec<String>,
    pub mounts_writable: Vec<String>,
    pub api_key_file: Option<PathBuf>,
    pub signing_key_file: Option<PathBuf>,
    pub public_url: Option<String>,
    pub ids_cloud: bool,
    pub admin_port: Option<u16>,
    pub runtime: RuntimeArgs,
    pub home: Option<PathBuf>,
    pub assets: DocumentOptions,
}

fn seconds(flag: &str, s: f64) -> Result<Duration> {
    if s > 0.0 && s.is_finite() {
        Ok(Duration::from_secs_f64(s))
    } else {
        bail!("{flag} wants a number above 0, not {s}")
    }
}

/// `VPATH=DIR`: a folder of the server's disk a job's `local` inputs and
/// outputs name by its sandbox path.
fn mount(flag: &str, value: &str, writable: bool) -> Result<Mount> {
    let (at, dir) = value
        .split_once('=')
        .ok_or_else(|| anyhow!("{flag} {value:?}: want VPATH=DIR (`/in=./inputs`)"))?;
    let at = VPath::parse(at).map_err(|e| anyhow!("{flag} {value:?}: {}", e.message))?;
    let dir = PathBuf::from(dir);
    let dir = dir
        .canonicalize()
        .with_context(|| format!("{flag} {value:?}: the folder {}", dir.display()))?;
    if !dir.is_dir() {
        bail!("{flag} {value:?}: {} is not a folder", dir.display());
    }
    Ok(Mount { at, dir, writable })
}

/// The keys: `--api-key-file`, else `$PAGED_API_KEYS` (comma-separated),
/// else none.
fn auth(file: Option<&Path>) -> Result<Auth> {
    paged_jobs::auth::keys(file).map_err(|e| anyhow!(e))
}

fn signer(file: Option<&Path>) -> Result<Signer> {
    match file {
        None => Ok(Signer::random()),
        Some(f) => {
            let key = std::fs::read(f)
                .with_context(|| format!("the signing key file {}", f.display()))?;
            let key: Vec<u8> = key
                .into_iter()
                .rev()
                .skip_while(|b| b.is_ascii_whitespace())
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect();
            Signer::new(&key).map_err(|e| anyhow!("--signing-key-file {}: {e}", f.display()))
        }
    }
}

pub fn serve(args: ServeArgs) -> Result<()> {
    let assets = args.assets.host();
    assets.check_cmyk_profile()?;
    assets.fallback_font()?;
    let auth = auth(args.api_key_file.as_deref())?;
    paged_jobs::auth::check_exposure(&auth, &args.bind).map_err(|e| anyhow!(e))?;
    // Refused before anything starts: an admin endpoint off loopback
    // without a key (engine ADR 1366).
    let access = args
        .admin_port
        .map(|_| args.runtime.admin_access())
        .transpose()
        .map_err(|e| anyhow!(e))?;
    crate::instance::say_exposure(
        "paged jobs serve",
        &args.bind,
        auth.required(),
        args.isolation == IsolationArg::Thread,
    );
    let home = args
        .home
        .as_deref()
        .map(Home::open)
        .transpose()
        .context("the configuration home")?;
    let job_timeout = args
        .job_timeout
        .map(|s| seconds("--job-timeout", s))
        .transpose()?;
    // What the server fetches from and uploads to, and what a job's data
    // run may fetch its pictures from.
    let fetch = FetchPolicy::new(
        &args.allow_origins,
        args.allow_private_addresses,
        FetchLimits {
            max_bytes: args.max_input_bytes,
            timeout: seconds("--fetch-timeout", args.fetch_timeout)?,
            ..FetchLimits::default()
        },
    )
    .map_err(|e| anyhow!("--allow-origin {e}"))?;
    let mut settings = WorkerSettings {
        assets,
        profiles: None,
        budget_ms: job_timeout.map(|t| t.as_millis() as u64),
        link_roots: Vec::new(),
        fetch: fetch.clone(),
    };
    let mut mounts = Vec::new();
    for m in &args.mounts {
        mounts.push(mount("--mount", m, false)?);
    }
    for m in &args.mounts_writable {
        mounts.push(mount("--mount-writable", m, true)?);
    }
    // A job's documents read links in its folder and these only (engine
    // ADR 1366).
    settings.link_roots = mounts.iter().map(|m| m.dir.clone()).collect();
    if let Some(home) = &home {
        settings.assets.font_folders.push(home.fonts());
        paged_host::profiles::load_profiles(&home.profiles())?;
        settings.profiles = Some(home.profiles());
    }
    let instances = args
        .instances
        .unwrap_or_else(|| std::thread::available_parallelism().map_or(1, |n| n.get()))
        .max(1);
    let isolation = match args.isolation {
        IsolationArg::Thread => paged_jobs::worker::thread_isolation(settings, runners()),
        IsolationArg::Process => {
            Isolation::Process(crate::instance::child_command("jobs", &settings)?)
        }
    };
    let pool = Pool::start(
        PoolConfig {
            name: "paged-jobs".into(),
            instances,
            queue: instances,
            call_timeout: job_timeout.map(paged_serve::kill_after),
            spares: args.runtime.spares,
            events: event_log(home.as_ref())?,
            ..PoolConfig::default()
        },
        isolation,
    )
    .map_err(|e| anyhow!(e))?;

    let store = match &args.store {
        Some(s) => s.clone(),
        None => std::env::temp_dir().join("paged-jobs"),
    };
    std::fs::create_dir_all(&store)
        .with_context(|| format!("the job store {}", store.display()))?;
    let mut config = JobsConfig::new(store);
    config.retention = seconds("--retention", args.retention_hours * 3600.0)?;
    config.max_jobs = args.max_jobs.max(1);
    config.max_queued = args.max_queued;
    config.max_queued_bytes = args.max_queued_bytes;
    config.max_input_bytes = args.max_input_bytes;
    config.url_ttl = seconds("--url-ttl", args.url_ttl)?;
    config.fetch = fetch;
    config.mounts = mounts;
    config.signer = signer(args.signing_key_file.as_deref())?;
    if let Some(url) = &args.public_url {
        config.public_url = url.clone();
    }
    let jobs = Jobs::start(config, pool.clone()).map_err(|e| anyhow!(e))?;

    let mut routes = Routes::new()
        .mount(
            "/jobs",
            Arc::new(JobsService::new(jobs.clone(), auth.clone())),
        )
        .mount(
            "/healthz",
            Arc::new(JobsService::new(jobs.clone(), auth.clone())),
        );
    if args.ids_cloud {
        let cloud = Arc::new(
            paged_compat_ids_cloud::CloudService::new(jobs.clone(), auth.clone())
                .map_err(|e| anyhow!(e))?,
        );
        for prefix in paged_compat_ids_cloud::MOUNTS {
            routes = routes.mount(prefix, cloud.clone());
        }
    }
    let mut server = Server::new(Config {
        header_timeout: Duration::from_secs(60),
        body_timeout: Duration::from_secs(60),
        log: request_log(home.as_ref())?,
        ..Config::default()
    })
    .listen((args.bind.as_str(), args.port), routes)
    .with_context(|| format!("binding {}:{}", args.bind, args.port))?;
    let mut admin = None;
    if let (Some(port), Some(access)) = (args.admin_port, &access) {
        let about = json!({
            "command": "paged jobs serve",
            "port": args.port,
            "idsCloud": args.ids_cloud,
            "home": home.as_ref().map(|h| h.root().to_path_buf()),
            "jobTimeout": job_timeout.map(|t| t.as_secs_f64()),
        });
        let (with_admin, endpoint) = server.admin(access, port, about, vec![pool.clone()])?;
        server = with_admin;
        admin = Some(endpoint);
    }
    let server = server.start()?;
    if let Some(admin) = &admin {
        admin.stop_with(server.stopper());
    }
    let addr = server.local_addrs()[0];
    if args.public_url.is_none() {
        jobs.set_public_url(&format!("http://{addr}"));
    }
    eprintln!("paged jobs on {addr}");
    eprintln!(
        "{instances} instance(s) ({}), keys {}, fetches from {}{}",
        pool.isolation(),
        if auth.required() {
            "required"
        } else {
            "off (loopback)"
        },
        match jobs.config().fetch.origins() {
            o if o.is_empty() => "no origin".to_string(),
            o => o.join(", "),
        },
        if args.ids_cloud {
            ", the InDesign cloud routes at /v3 and /v4"
        } else {
            ""
        }
    );
    server.join();
    jobs.stop();
    Ok(())
}

// ── the client ──────────────────────────────────────────────────────

/// How the client reaches the server.
pub struct ClientArgs {
    pub server: Option<String>,
}

#[cfg(feature = "fetch")]
fn client(args: &ClientArgs) -> Result<paged_jobs::client::Client> {
    let key = std::env::var("PAGED_API_KEY")
        .ok()
        .filter(|k| !k.is_empty());
    paged_jobs::client::Client::new(
        &server_url(args.server.as_deref()),
        key,
        Duration::from_secs(300),
    )
    .map_err(|e| anyhow!(e))
}

#[cfg(not(feature = "fetch"))]
fn no_client() -> anyhow::Error {
    anyhow!("this build of paged has no network client (the `fetch` feature)")
}

/// A spec file's `{"path": …, "file": …}` inputs inlined: the file's bytes
/// as `data`, so a job reaches the server from the client's disk.
pub fn inline_files(spec: &mut Value, base: &Path) -> Result<()> {
    use base64::Engine as _;
    let Some(inputs) = spec.get_mut("inputs").and_then(Value::as_array_mut) else {
        return Ok(());
    };
    for input in inputs {
        let Some(obj) = input.as_object_mut() else {
            continue;
        };
        let Some(file) = obj.remove("file") else {
            continue;
        };
        let file = file
            .as_str()
            .ok_or_else(|| anyhow!("an input's `file` is a path"))?;
        let path = base.join(file);
        let bytes =
            std::fs::read(&path).with_context(|| format!("the input {}", path.display()))?;
        obj.insert(
            "data".into(),
            json!(base64::engine::general_purpose::STANDARD.encode(bytes)),
        );
    }
    Ok(())
}

fn print(value: &Value) {
    println!(
        "{}",
        serde_json::to_string_pretty(value).unwrap_or_default()
    );
}

/// A status as one line: `<id> <state> <operation>`, the error after it.
fn line(status: &Value) -> String {
    let mut s = format!(
        "{} {} {}",
        status["id"].as_str().unwrap_or("?"),
        status["state"].as_str().unwrap_or("?"),
        status["operation"].as_str().unwrap_or("?"),
    );
    if let Some(e) = status["error"]["message"].as_str() {
        s.push_str(&format!(": {e}"));
    }
    s
}

fn failed(status: &Value) -> bool {
    matches!(status["state"].as_str(), Some("failed" | "cancelled"))
}

/// `paged jobs submit`.
pub fn submit(
    args: &ClientArgs,
    spec: &Path,
    wait: bool,
    out: Option<&Path>,
    json_out: bool,
) -> Result<()> {
    let (text, base) = if spec == Path::new("-") {
        let mut s = String::new();
        std::io::Read::read_to_string(&mut std::io::stdin(), &mut s)?;
        (s, PathBuf::from("."))
    } else {
        (
            std::fs::read_to_string(spec).with_context(|| format!("the job {}", spec.display()))?,
            spec.parent().map(Path::to_path_buf).unwrap_or_default(),
        )
    };
    let mut value: Value =
        serde_json::from_str(&text).with_context(|| format!("the job {}", spec.display()))?;
    inline_files(&mut value, &base)?;
    let spec: paged_jobs::JobSpec =
        serde_json::from_value(value).context("the job does not read")?;
    #[cfg(feature = "fetch")]
    {
        let client = client(args)?;
        let mut status = client.submit(&spec)?;
        if wait || out.is_some() {
            let id = status["id"].as_str().unwrap_or_default().to_string();
            while !matches!(
                status["state"].as_str(),
                Some("succeeded" | "failed" | "cancelled")
            ) {
                std::thread::sleep(Duration::from_millis(200));
                status = client.status(&id)?;
            }
            if let (Some(out), false) = (out, failed(&status)) {
                download(&client, &status, out)?;
            }
        }
        if json_out {
            print(&status);
        } else {
            println!("{}", line(&status));
        }
        if failed(&status) {
            bail!("the job {}", status["state"].as_str().unwrap_or("failed"));
        }
        Ok(())
    }
    #[cfg(not(feature = "fetch"))]
    {
        let _ = (args, spec, wait, out, json_out);
        Err(no_client())
    }
}

#[cfg(feature = "fetch")]
fn download(client: &paged_jobs::client::Client, status: &Value, out: &Path) -> Result<()> {
    for o in status["outputs"].as_array().into_iter().flatten() {
        let path = o["path"].as_str().unwrap_or_default();
        if !paged_jobs::spec::plain_relative(path) {
            bail!("the server named an output {path:?}, not a relative path");
        }
        let Some(url) = o["url"].as_str() else {
            bail!("the output {path} has no URL (the job may have been removed)");
        };
        let to = out.join(path);
        let n = client.download(url, &to)?;
        eprintln!("{path} ({n} bytes)");
    }
    Ok(())
}

/// `paged jobs status`.
pub fn status(args: &ClientArgs, id: &str, json_out: bool) -> Result<()> {
    #[cfg(feature = "fetch")]
    {
        let status = client(args)?.status(id)?;
        if json_out {
            print(&status);
        } else {
            println!("{}", line(&status));
        }
        Ok(())
    }
    #[cfg(not(feature = "fetch"))]
    {
        let _ = (args, id, json_out);
        Err(no_client())
    }
}

/// `paged jobs result`: a finished job's outputs, downloaded into `out`.
pub fn result(args: &ClientArgs, id: &str, out: &Path) -> Result<()> {
    #[cfg(feature = "fetch")]
    {
        let client = client(args)?;
        let status = client.status(id)?;
        match status["state"].as_str() {
            Some("succeeded") => download(&client, &status, out),
            Some(state @ ("queued" | "running")) => {
                bail!("the job is {state}: its outputs are there once it has succeeded")
            }
            _ => bail!("{}", line(&status)),
        }
    }
    #[cfg(not(feature = "fetch"))]
    {
        let _ = (args, id, out);
        Err(no_client())
    }
}

/// `paged jobs cancel`.
pub fn cancel(args: &ClientArgs, id: &str) -> Result<()> {
    #[cfg(feature = "fetch")]
    {
        let status = client(args)?.cancel(id)?;
        println!("{}", line(&status));
        Ok(())
    }
    #[cfg(not(feature = "fetch"))]
    {
        let _ = (args, id);
        Err(no_client())
    }
}

/// `paged jobs list`.
pub fn list(args: &ClientArgs, json_out: bool) -> Result<()> {
    #[cfg(feature = "fetch")]
    {
        let all = client(args)?.list()?;
        if json_out {
            print(&all);
        } else {
            for s in all["jobs"].as_array().into_iter().flatten() {
                println!("{}", line(s));
            }
        }
        Ok(())
    }
    #[cfg(not(feature = "fetch"))]
    {
        let _ = (args, json_out);
        Err(no_client())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_server_comes_from_the_flag_then_the_default() {
        assert_eq!(server_url(Some("http://x:1")), "http://x:1");
        // The variable is the user's; this only checks the flag wins.
        assert!(server_url(None).starts_with("http"));
    }

    #[test]
    fn a_mount_wants_a_path_and_a_folder() {
        assert!(mount("--mount", "nothing", false).is_err());
        let dir = std::env::temp_dir();
        let m = mount("--mount", &format!("/in={}", dir.display()), true).unwrap();
        assert_eq!(m.at.as_str(), "/in");
        assert!(m.writable);
    }

    #[test]
    fn file_inputs_are_inlined() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a.txt"), "hi").unwrap();
        let mut spec = json!({"operation": "info", "inputs": [{"path": "a.txt", "file": "a.txt"}]});
        inline_files(&mut spec, dir.path()).unwrap();
        assert_eq!(spec["inputs"][0]["data"], json!("aGk="));
        assert!(spec["inputs"][0].get("file").is_none());
    }
}
