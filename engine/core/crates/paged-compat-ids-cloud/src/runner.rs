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

//! The script runners the adapter registers with the job API (engine ADR
//! 1364): a job's `script` operation names one of them, and the `paged`
//! binary hands them to its instances (the core names no InDesign).
//!
//! - `ids-extendscript`, `ids-uxp`: a script run as InDesign Server's
//!   `RunScript` runs it (`paged_compat_ids_soap::script::run`), the job's
//!   `args` its script arguments.
//! - `ids-capability`: a custom script bundle's entry point, run with the
//!   capability convention: one script argument `parameters` (a JSON string
//!   of the request's assets, its params, the job's id and the working
//!   folder); the script answers a JSON string with its status, the files
//!   to upload and a data file, which are copied into the job's outputs.

use paged_compat_ids_dom::{IdsValue, RunBudget};
use paged_compat_ids_soap::codec::RunScriptParameters;
use paged_host::App;
use paged_host_api::{DocumentHost as _, VPath};
use paged_jobs::ops::{host_error, ScriptCall, ScriptReply, ScriptRunners};
use paged_jobs::JobError;
use serde_json::{json, Value};

/// The runner of a custom script bundle's entry point.
pub const CAPABILITY: &str = "ids-capability";
/// A script as `RunScript` runs it, ExtendScript or UXP.
pub const EXTENDSCRIPT: &str = "ids-extendscript";
pub const UXP: &str = "ids-uxp";

/// `runners` with the adapter's.
pub fn register(runners: ScriptRunners) -> ScriptRunners {
    runners
        .with(EXTENDSCRIPT, extendscript)
        .with(UXP, uxp)
        .with(CAPABILITY, capability)
}

fn budget(call: &ScriptCall<'_>) -> RunBudget {
    let mut b = RunBudget::default();
    if call.budget_ms.is_some() {
        b.wall_clock_ms = call.budget_ms;
    }
    b
}

fn arg_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn run_as(
    app: &mut App,
    call: &ScriptCall<'_>,
    language: &str,
    args: Vec<(String, String)>,
) -> paged_compat_ids_soap::script::ScriptRun {
    if let Some(doc) = call.document {
        app.activate(Some(doc));
    }
    paged_compat_ids_soap::script::run(
        app,
        &RunScriptParameters {
            script_text: None,
            script_language: Some(language.to_string()),
            script_file: Some(call.script.to_string()),
            script_args: args,
        },
        budget(call),
    )
}

fn value_json(v: &IdsValue) -> Value {
    serde_json::to_value(v).unwrap_or(Value::Null)
}

fn script_error(e: &paged_compat_ids_dom::IdsError, script: &VPath) -> JobError {
    JobError::new("script-error", format!("error {}: {}", e.number, e.message))
        .at(e.file.as_deref().unwrap_or(script.as_str()))
}

fn plain(app: &mut App, call: &ScriptCall<'_>, language: &str) -> ScriptReply {
    let args = call
        .args
        .iter()
        .map(|(k, v)| (k.clone(), arg_text(v)))
        .collect();
    let run = run_as(app, call, language, args);
    let console: Vec<String> = run.console.iter().map(|l| l.text.clone()).collect();
    ScriptReply {
        result: json!({
            "result": run.response.script_result.as_ref().map(value_json),
            "console": console,
            "scriptArgs": run
                .script_args
                .iter()
                .map(|(k, v)| (k.clone(), json!(v)))
                .collect::<serde_json::Map<String, Value>>(),
        }),
        error: run.error.as_ref().map(|e| script_error(e, call.script)),
        warnings: Vec::new(),
    }
}

fn extendscript(app: &mut App, call: &ScriptCall<'_>) -> ScriptReply {
    plain(app, call, "javascript")
}

fn uxp(app: &mut App, call: &ScriptCall<'_>) -> ScriptReply {
    plain(app, call, "uxpscript")
}

fn fail(code: &str, message: impl Into<String>) -> ScriptReply {
    ScriptReply {
        error: Some(JobError::new(code, message)),
        ..ScriptReply::default()
    }
}

/// Copy the working folder's `path` into the job's outputs.
fn keep(app: &mut App, path: &str) -> Result<String, JobError> {
    let rel = crate::map::rel("assetsToBeUploaded.path", path).map_err(|_| {
        JobError::new(
            "script-failure",
            format!("{path:?} is not a path of the working folder"),
        )
    })?;
    let from = VPath::root().join(&rel).map_err(host_error)?;
    let to = VPath::root()
        .join(&format!("{}/{rel}", paged_jobs::ops::OUT))
        .map_err(host_error)?;
    if from != to {
        let bytes = app.fs().read(&from).map_err(|e| host_error(e).at(&rel))?;
        app.fs()
            .write(&to, &bytes)
            .map_err(|e| host_error(e).at(&rel))?;
    }
    Ok(rel)
}

fn capability(app: &mut App, call: &ScriptCall<'_>) -> ScriptReply {
    let language = match call.options.get("language").and_then(Value::as_str) {
        Some("uxp" | "uxpscript") => "uxpscript",
        _ => "javascript",
    };
    let parameters = json!({
        "assets": call.args.get("assets").cloned().unwrap_or(json!([])),
        "params": call.args.get("params").cloned().unwrap_or(json!({})),
        "jobID": call.job,
        // The sandbox's root is the working folder.
        "workingFolder": "/",
    });
    let run = run_as(
        app,
        call,
        language,
        vec![("parameters".into(), parameters.to_string())],
    );
    if let Some(logs) = call.options.get("logs").and_then(Value::as_str) {
        let text: String = run
            .console
            .iter()
            .map(|l| format!("{}\n", l.text))
            .collect();
        if let Ok(to) = VPath::root().join(&format!("{}/{logs}", paged_jobs::ops::OUT)) {
            let _ = app.fs().write(&to, text.as_bytes());
        }
    }
    if let Some(e) = &run.error {
        return ScriptReply {
            error: Some(script_error(e, call.script)),
            ..ScriptReply::default()
        };
    }
    let answer = match &run.response.script_result {
        Some(IdsValue::String(s)) => s.clone(),
        other => {
            return fail(
                "script-failure",
                format!(
                    "the script answered {}, not the JSON string of the capability convention",
                    other.as_ref().map(value_json).unwrap_or(Value::Null)
                ),
            )
        }
    };
    let answer: Value = match serde_json::from_str(&answer) {
        Ok(v) => v,
        Err(e) => {
            return fail(
                "script-failure",
                format!("the script's answer is not JSON: {e}"),
            )
        }
    };
    match answer.get("status").and_then(Value::as_str) {
        Some("SUCCESS") => {}
        Some("FAILURE") => {
            let code = answer.get("errorCode").map(arg_text).unwrap_or_default();
            let text = answer.get("errorString").map(arg_text).unwrap_or_default();
            return fail("script-failure", format!("{code}: {text}"));
        }
        _ => {
            return fail(
                "script-failure",
                "the script's answer has no status SUCCESS or FAILURE",
            )
        }
    }
    // Both spellings are in the documentation.
    let assets = answer
        .get("assetsToBeUploaded")
        .or_else(|| answer.get("assetToBeUploaded"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut kept = Vec::new();
    for a in &assets {
        let Some(path) = a.get("path").and_then(Value::as_str) else {
            return fail("script-failure", "an asset to upload names no path");
        };
        match keep(app, path) {
            Ok(rel) => kept.push(
                json!({ "path": rel, "data": a.get("data").cloned().unwrap_or(Value::Null) }),
            ),
            Err(e) => {
                return ScriptReply {
                    error: Some(e),
                    ..ScriptReply::default()
                }
            }
        }
    }
    let mut data = Value::Null;
    let mut data_file = Value::Null;
    if let Some(url) = answer
        .get("dataURL")
        .and_then(Value::as_str)
        .filter(|u| !u.is_empty())
    {
        match keep(app, url) {
            Ok(rel) => {
                let from = VPath::root().join(&rel).ok();
                if let Some(bytes) = from.and_then(|p| app.fs().read(&p).ok()) {
                    data = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
                }
                data_file = json!(rel);
            }
            Err(e) => {
                return ScriptReply {
                    error: Some(e),
                    ..ScriptReply::default()
                }
            }
        }
    }
    ScriptReply {
        result: json!({ "assets": kept, "data": data, "dataFile": data_file }),
        error: None,
        warnings: Vec::new(),
    }
}
