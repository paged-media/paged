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

use std::path::Path;

use anyhow::{anyhow, Context as _, Result};
use paged_compat_ids_dom::{IdsValue, RunBudget};
use paged_compat_ids_soap::codec::RunScriptParameters;
use paged_compat_ids_soap::flags::{self, Parsed};
use paged_compat_ids_soap::{script, wsdl, Host};
use paged_host::{App, AppOptions, ConsoleSink, Mount, NoticeSink, OpenOptions};
use paged_host_api::VPath;
use serde_json::json;

/// The document host of an instance: paged's application host (engine ADR
/// 1323), its sandbox the directory `root` (read-write, at `/`), the
/// documents opened, saved and exported through the functions the command
/// line's commands use. What scripts print through the host is echoed to
/// standard error with `echo` and kept nowhere (a server runs for long).
fn instance_host(root: &Path, echo: bool, assets: OpenOptions) -> Host {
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
    }))
}

/// `paged ids serve <InDesign Server's flags>`.
pub fn serve(args: &[String]) -> Result<()> {
    let flags = match flags::parse(args) {
        Ok(Parsed::Help) => {
            print!("{}", flags::USAGE);
            return Ok(());
        }
        Ok(Parsed::Serve(flags)) => flags,
        Err(message) => {
            eprint!("error: {message}\n\n{}", flags::USAGE);
            std::process::exit(2);
        }
    };
    let root = std::env::current_dir().context("the working directory")?;
    let echo = flags.console;
    let server = paged_compat_ids_soap::start(
        &flags,
        move || Ok(instance_host(&root, echo, OpenOptions::default())),
        paged_serve::Log::Stderr,
    )
    .with_context(|| format!("binding {}:{}", flags.bind, flags.port))?;
    let addr = server.local_addrs()[0];
    eprintln!("paged ids serve on {addr}: InDesign Server's SOAP interface, WSDL at http://{addr}/service?wsdl");
    if let Some(name) = &flags.configuration {
        eprintln!(
            "configuration {name:?} accepted; named configurations come with the full flag table"
        );
    }
    server.join();
    Ok(())
}

/// `paged ids wsdl`.
pub fn print_wsdl(location: &str) -> Result<()> {
    print!("{}", wsdl::wsdl(location));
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
    let mut host = instance_host(&root, false, assets.clone());
    let mut runs = Vec::with_capacity(1 + then.len());
    for (i, path) in std::iter::once(script_path)
        .chain(then.iter().map(|p| p.as_path()))
        .enumerate()
    {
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
