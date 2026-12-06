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
use paged_host_api::{
    CanvasModel, ConsoleChannel, DocHandle, DocumentHost, DocumentInfo, ExportProfile,
    ExportReport, ExportRequest, FontInfo, HostError, HostInfo, HostState, NewDocument,
    OpenOptions, ProfileKind, SandboxFs, SaveChoice, TestHost, VPath,
};
use serde_json::json;

/// The document host of an instance, its sandbox the directory `root`.
///
/// paged-host's multi-document application host (PM-0022 Phase 1, core
/// track) takes this place when it lands; until then the generic host of
/// `paged-host-api` serves, documents opened with the engine's loader and
/// exported through its own writers. What scripts print is echoed to
/// standard error with `echo`, and kept nowhere else (a server runs for
/// long).
struct InstanceHost {
    inner: TestHost,
    echo: bool,
}

fn instance_host(root: &Path, echo: bool) -> Host {
    Box::new(InstanceHost {
        inner: TestHost::new(root),
        echo,
    })
}

impl DocumentHost for InstanceHost {
    fn documents(&self) -> Vec<DocHandle> {
        self.inner.documents()
    }
    fn open(&mut self, path: &VPath, options: &OpenOptions) -> Result<DocHandle, HostError> {
        self.inner.open(path, options)
    }
    fn create(&mut self, spec: &NewDocument) -> Result<DocHandle, HostError> {
        self.inner.create(spec)
    }
    fn model(&mut self, doc: DocHandle) -> Result<&mut CanvasModel, HostError> {
        self.inner.model(doc)
    }
    fn info(&self, doc: DocHandle) -> Result<DocumentInfo, HostError> {
        self.inner.info(doc)
    }
    fn save(&mut self, doc: DocHandle, to: Option<&VPath>, copy: bool) -> Result<VPath, HostError> {
        self.inner.save(doc, to, copy)
    }
    fn close(&mut self, doc: DocHandle, choice: SaveChoice) -> Result<(), HostError> {
        self.inner.close(doc, choice)
    }
    fn export(
        &mut self,
        doc: DocHandle,
        request: &ExportRequest,
    ) -> Result<ExportReport, HostError> {
        self.inner.export(doc, request)
    }
    fn asset(&mut self, path: &VPath) -> Result<Vec<u8>, HostError> {
        self.inner.asset(path)
    }
    fn export_profiles(&self, kind: ProfileKind) -> Vec<ExportProfile> {
        self.inner.export_profiles(kind)
    }
    fn fonts(&self) -> Vec<FontInfo> {
        self.inner.fonts()
    }
    fn fs(&mut self) -> &mut dyn SandboxFs {
        self.inner.fs()
    }
    fn console(&mut self, _channel: ConsoleChannel, line: &str) {
        if self.echo {
            eprintln!("{line}");
        }
    }
    fn state(&mut self) -> &mut HostState {
        self.inner.state()
    }
    fn host_info(&self) -> HostInfo {
        self.inner.host_info()
    }
    fn now_ms(&self) -> f64 {
        self.inner.now_ms()
    }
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
        move || Ok(instance_host(&root, echo)),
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

/// `paged ids run <script>`: the script as `RunScript` runs it, the working
/// directory the scripts' file system.
pub fn run(
    script_path: &Path,
    args: &[(String, String)],
    lang: Option<&str>,
    json: bool,
) -> Result<()> {
    let root = std::env::current_dir()
        .and_then(|d| d.canonicalize())
        .context("the working directory")?;
    let file = script_path
        .canonicalize()
        .with_context(|| format!("reading {}", script_path.display()))?;
    let mut params = RunScriptParameters {
        script_language: lang.map(str::to_string),
        script_args: args.to_vec(),
        ..RunScriptParameters::default()
    };
    match file.strip_prefix(&root) {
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
    let mut host = instance_host(&root, false);
    let ran = script::run(host.as_mut(), &params, RunBudget::default());
    let failed = ran.response.error_number != 0;
    if json {
        let out = json!({
            "errorNumber": ran.response.error_number,
            "errorString": ran.response.error_string,
            "scriptResult": ran.response.script_result,
            "console": ran.console,
            "scriptArgs": ran.script_args,
            "unsupported": ran.unsupported,
        });
        println!("{}", serde_json::to_string_pretty(&out)?);
    } else {
        for line in &ran.console {
            println!("{}", line.text);
        }
        if let Some(value) = &ran.response.script_result {
            println!("{}", text(value));
        }
    }
    if failed {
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
