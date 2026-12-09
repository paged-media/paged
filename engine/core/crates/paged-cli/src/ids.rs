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

//! `paged ids`: the InDesign Server compatibility adapter's commands
//! (PM-0022, engine ADR 1325). `serve` mounts the adapter's SOAP service on
//! the one server (`paged-serve`), `wsdl` prints its description, `run`
//! runs a script as `RunScript` runs it, through the same function, without
//! HTTP. This module only assembles: the protocol, the flags and the run are
//! the adapter's (`paged-compat-ids-soap`).

use std::path::{Path, PathBuf};
use std::sync::Arc;

use anyhow::{anyhow, Context as _, Result};
use paged_compat_ids_dom::server::{ServerSettings, DEFAULT_MAXIMUM_ERRORS};
use paged_compat_ids_dom::{IdsValue, RunBudget};
use paged_compat_ids_soap::codec::RunScriptParameters;
use paged_compat_ids_soap::flags::{self, IsolationKind, Parsed};
use paged_compat_ids_soap::worker::StartupScript;
use paged_compat_ids_soap::{script, wsdl, Host, Logs};
use paged_host::{App, AppOptions, ConsoleSink, Mount, NoticeSink, OpenOptions};
use paged_host_api::VPath;
use paged_serve::{Home, InstanceInfo, Isolation, Worker};
use serde::{Deserialize, Serialize};
use serde_json::json;

/// The document host of an instance: paged's application host (engine ADR
/// 1323), its sandbox the directory `root` (read-write, at `/`), the
/// documents opened, saved and exported through the functions the command
/// line's commands use. What scripts print through the host is echoed to
/// standard error with `echo` and kept nowhere (a server runs for long).
fn instance_host(
    root: &Path,
    echo: bool,
    assets: OpenOptions,
    profiles: Vec<paged_host::profiles::NamedProfile>,
) -> Host {
    Box::new(App::new(AppOptions {
        mounts: vec![Mount {
            at: VPath::root(),
            dir: root.to_path_buf(),
            writable: true,
        }],
        assets,
        notices: NoticeSink::Stderr,
        console: if echo {
            ConsoleSink::Stderr
        } else {
            ConsoleSink::Discard
        },
        profiles,
    }))
}

/// The settings an instance of `paged ids serve` is built from; they cross
/// into its child process as JSON (`paged internal-instance ids …`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdsInstance {
    /// The scripts' file system.
    pub root: PathBuf,
    /// `-console`.
    pub echo: bool,
    /// The fonts every document opens with (the home's `fonts/`).
    pub assets: OpenOptions,
    /// The configuration home: its `startup/` scripts and `profiles/`.
    pub home: Option<PathBuf>,
    /// `-onstartup`'s scripts, after the home's.
    pub on_startup: Vec<PathBuf>,
    pub settings: ServerSettings,
    pub budget: RunBudget,
}

/// The startup scripts, read now: an instance reads them each time it
/// starts, so a script changed between two restarts runs as it is.
fn startup_scripts(cfg: &IdsInstance) -> Result<Vec<StartupScript>, String> {
    let mut files = Vec::new();
    if let Some(home) = &cfg.home {
        let home = Home::open(home).map_err(|e| format!("{}: {e}", home.display()))?;
        files.extend(
            home.startup_scripts(&["jsx", "js", "idjs"])
                .map_err(|e| format!("{}: {e}", home.startup().display()))?,
        );
    }
    files.extend(cfg.on_startup.iter().cloned());
    files
        .iter()
        .map(|f| {
            Ok(StartupScript {
                name: f
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default(),
                text: std::fs::read_to_string(f)
                    .map_err(|e| format!("the startup script {}: {e}", f.display()))?,
            })
        })
        .collect()
}

/// An instance's worker: the host, the settings, the startup scripts run.
/// What `paged internal-instance ids` runs in a child, and a thread runs in
/// the server.
pub fn instance_worker(cfg: &IdsInstance, _: &InstanceInfo) -> Result<Box<dyn Worker>, String> {
    let profiles = match &cfg.home {
        Some(home) => paged_host::profiles::load_profiles(&home.join(Home::PROFILES))
            .map_err(|e| format!("{e:#}"))?,
        None => Vec::new(),
    };
    let scripts = startup_scripts(cfg)?;
    // A server's documents read links inside its sandbox only (engine ADR
    // 1366); `paged ids run` on the operator's machine reads them anywhere.
    let assets = OpenOptions {
        link_roots: Some(Vec::new()),
        ..cfg.assets.clone()
    };
    let host = instance_host(&cfg.root, cfg.echo, assets, profiles);
    Ok(Box::new(Warmed {
        worker: paged_compat_ids_soap::worker::worker(
            host,
            cfg.settings.clone(),
            &scripts,
            cfg.budget,
            &mut |line| eprintln!("{line}"),
        ),
        assets: cfg.assets.clone(),
    }))
}

/// An instance's worker warmed by paged's own host before its first call
/// (engine ADR 1365): the adapter's worker answers every call.
struct Warmed {
    worker: Box<dyn Worker>,
    assets: OpenOptions,
}

impl Worker for Warmed {
    fn call(&mut self, request: &[u8]) -> Vec<u8> {
        self.worker.call(request)
    }

    fn warm(&mut self) {
        if let Err(e) = paged_host::warm(&self.assets) {
            eprintln!("the instance's warm-up: {e}");
        }
        self.worker.warm();
    }
}

/// `paged ids serve <InDesign Server's flags>`.
pub fn serve(args: &[String]) -> Result<()> {
    let flags = match flags::parse(args) {
        Ok(Parsed::Help) => {
            print!("{}", flags::usage());
            return Ok(());
        }
        Ok(Parsed::Serve(flags)) => flags,
        Err(message) => {
            eprint!("error: {message}\n\n{}", flags::usage());
            std::process::exit(2);
        }
    };
    // SOAP carries no key, as InDesign Server's does not (engine ADR 1366).
    crate::instance::say_exposure(
        "paged ids serve",
        &flags.bind,
        false,
        flags.isolation == IsolationKind::Thread,
    );
    let root = std::env::current_dir().context("the working directory")?;
    let home = flags
        .home_dir()
        .map(|h| Home::open(&h).with_context(|| format!("the configuration home {}", h.display())))
        .transpose()?;
    let mut assets = OpenOptions::default();
    if let Some(home) = &home {
        // The home's faces are read when a document asks for them (engine
        // ADR 1331).
        assets.font_folders.push(home.fonts());
        // An operator's profile that does not read fails the start, not a
        // call.
        paged_host::profiles::load_profiles(&home.profiles())?;
    }
    let on_startup = flags
        .on_startup
        .iter()
        .map(|p| root.join(p))
        .collect::<Vec<_>>();
    let cfg = IdsInstance {
        root,
        echo: flags.console,
        assets,
        home: home.as_ref().map(|h| h.root().to_path_buf()),
        on_startup,
        settings: ServerSettings {
            port: flags.port,
            admin_port: flags.admin_port,
            configuration: flags.configuration.clone().unwrap_or_default(),
            host_name: flags.host.clone().unwrap_or_default(),
            use_console: flags.console,
            use_error_list: flags.error_list,
            maximum_errors: flags.max_errors.unwrap_or(DEFAULT_MAXIMUM_ERRORS),
            image_preview: false,
        },
        budget: paged_compat_ids_soap::budget(&flags),
    };
    let isolation = match flags.isolation {
        IsolationKind::Thread => Isolation::Thread(Arc::new(move |info: &InstanceInfo| {
            instance_worker(&cfg, info)
        })),
        IsolationKind::Process => Isolation::Process(crate::instance::child_command("ids", &cfg)?),
    };
    let logs = Logs {
        requests: crate::serve::request_log(home.as_ref())?,
        events: crate::serve::event_log(home.as_ref())?,
    };
    let started = paged_compat_ids_soap::start(&flags, isolation, logs)
        .with_context(|| format!("binding {}:{}", flags.bind, flags.port))?;
    let addr = started.soap[0];
    eprintln!("paged ids serve on {addr}: InDesign Server's SOAP interface, WSDL at http://{addr}/service?wsdl");
    eprintln!(
        "{} instance(s) ({}){}",
        flags.instances,
        started.pool.isolation(),
        if started.soap.len() > 1 {
            let ports: Vec<String> = started.soap.iter().map(|a| a.port().to_string()).collect();
            format!(", on ports {}", ports.join(", "))
        } else {
            String::new()
        }
    );
    if let Some(admin) = started.admin {
        eprintln!("admin endpoint on {admin}");
    }
    if let Some(home) = &home {
        eprintln!("configuration home {}", home.root().display());
    }
    for notice in &flags.notices {
        eprintln!("notice: {notice}");
    }
    started.server.join();
    Ok(())
}

/// `paged ids wsdl`.
pub fn print_wsdl(location: &str) -> Result<()> {
    print!("{}", wsdl::wsdl(location));
    Ok(())
}

/// `paged ids converter`: the script that converts InDesign documents to
/// IDML in the customer's InDesign (engine ADR 1332), printed or written
/// to `out`.
pub fn converter(
    out: Option<&std::path::Path>,
    options: &paged_compat_ids_dom::converter::ConverterOptions,
) -> Result<()> {
    let script = paged_compat_ids_dom::converter::script(options);
    match out {
        Some(path) => {
            std::fs::write(path, &script).with_context(|| format!("write {}", path.display()))?;
            eprintln!(
                "wrote {}: run it in InDesign (File > Scripts)",
                path.display()
            );
        }
        None => print!("{script}"),
    }
    Ok(())
}

/// `--arg name=value`.
pub fn name_value(s: &str) -> Result<(String, String), String> {
    s.split_once('=')
        .map(|(n, v)| (n.to_string(), v.to_string()))
        .ok_or_else(|| format!("`{s}` is not NAME=VALUE"))
}

/// A value as a script's `toString` would print it.
fn text(value: &IdsValue) -> String {
    match value {
        IdsValue::Undefined => "undefined".into(),
        IdsValue::Null => "null".into(),
        IdsValue::Bool(b) => b.to_string(),
        IdsValue::Int(n) => n.to_string(),
        IdsValue::Double(x) => x.to_string(),
        IdsValue::String(s) => s.clone(),
        IdsValue::List(items) => items.iter().map(text).collect::<Vec<_>>().join(","),
        IdsValue::Object { specifier, .. } => specifier.clone(),
        IdsValue::Enum { name, .. } => name.clone(),
    }
}

/// The `RunScript` parameters of the script at `script_path`: a file of the
/// sandbox (the working directory, `root`) by its path, any other by its
/// text.
fn parameters(
    root: &Path,
    script_path: &Path,
    args: &[(String, String)],
    lang: Option<&str>,
) -> Result<RunScriptParameters> {
    let file = script_path
        .canonicalize()
        .with_context(|| format!("reading {}", script_path.display()))?;
    let mut params = RunScriptParameters {
        script_language: lang.map(str::to_string),
        script_args: args.to_vec(),
        ..RunScriptParameters::default()
    };
    match file.strip_prefix(root) {
        Ok(inside) => {
            let parts: Vec<String> = inside
                .components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect();
            params.script_file = Some(format!("/{}", parts.join("/")));
        }
        Err(_) => {
            params.script_text = Some(
                std::fs::read_to_string(&file)
                    .with_context(|| format!("reading {}", script_path.display()))?,
            );
            if lang.is_none() && file.extension().is_some_and(|e| e == "idjs") {
                params.script_language = Some("uxpscript".into());
            }
        }
    }
    Ok(params)
}

/// A run's outcome as `--json` prints it.
fn outcome_json(ran: &script::ScriptRun) -> serde_json::Value {
    json!({
        "errorNumber": ran.response.error_number,
        "errorString": ran.response.error_string,
        "scriptResult": ran.response.script_result,
        "error": ran.error,
        "console": ran.console,
        "scriptArgs": ran.script_args,
        "unsupported": ran.unsupported,
    })
}

/// `paged ids run <script> [--then <script>]...`: the scripts as successive
/// `RunScript` calls of one session run them, on one application host, the
/// working directory the scripts' file system.
pub fn run(
    script_path: &Path,
    then: &[std::path::PathBuf],
    args: &[(String, String)],
    lang: Option<&str>,
    json: bool,
    assets: &OpenOptions,
) -> Result<()> {
    let root = std::env::current_dir()
        .and_then(|d| d.canonicalize())
        .context("the working directory")?;
    let mut host = instance_host(&root, false, assets.clone(), Vec::new());
    let mut runs = Vec::with_capacity(1 + then.len());
    let scripts = std::iter::once(script_path).chain(then.iter().map(|p| p.as_path()));
    for (i, path) in scripts.enumerate() {
        let params = parameters(&root, path, if i == 0 { args } else { &[] }, lang)?;
        runs.push(script::run(host.as_mut(), &params, RunBudget::default()));
    }
    if json {
        let mut out = outcome_json(&runs[0]);
        if runs.len() > 1 {
            out["then"] = runs[1..].iter().map(outcome_json).collect();
        }
        println!("{}", serde_json::to_string_pretty(&out)?);
    } else {
        for ran in &runs {
            for line in &ran.console {
                println!("{}", line.text);
            }
            if let Some(value) = &ran.response.script_result {
                println!("{}", text(value));
            }
        }
    }
    if let Some(ran) = runs.iter().find(|r| r.response.error_number != 0) {
        return Err(anyhow!(
            "{} (error {})",
            ran.response
                .error_string
                .as_deref()
                .unwrap_or("the script failed"),
            ran.response.error_number
        ));
    }
    Ok(())
}
