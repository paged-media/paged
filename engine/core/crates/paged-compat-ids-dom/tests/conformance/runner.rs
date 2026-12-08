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

//! Runners: what runs a case in paged and observes it. Every runner
//! answers the same [`Observation`], in the shape InDesign's recording has,
//! so the comparison does not know which surface ran the script. The first
//! is [`AdapterRunner`] (`paged_compat_ids_dom::run` on the application
//! host, `paged-host`'s `App`, as `paged ids serve` gives an instance);
//! the CLI's `paged ids run`, the SOAP service and `paged serve` join as
//! further runners of the same trait.

use std::path::{Path, PathBuf};

use paged_compat_ids_dom::{run, IdsError, IdsValue, Language, Origin, RunBudget, RunRequest};
use paged_host_api::VPath;
use serde_json::{json, Value};

use super::case::{files, Case, Kind, WORK};

/// The sandbox folder a runner gives the job (`{work}` in a case).
pub const SANDBOX_WORK: &str = "/ids-work";

/// A file a run left: its path in the job's folder and its bytes.
#[derive(Debug, Clone)]
pub struct Exported {
    pub path: String,
    pub bytes: Vec<u8>,
}

/// What a run did, as the recording shapes it: the completion value as
/// run-script.sh writes it, its type, the console as text, the error
/// (`number`, `message`, `line`, `fileName`), the state dump and the files
/// the run made or changed. Strings name the job's folder `{work}`.
#[derive(Debug, Clone)]
pub struct Observation {
    pub result: Value,
    pub result_type: String,
    pub console: String,
    pub error: Option<Value>,
    pub state: Option<Value>,
    pub exports: Vec<Exported>,
    /// The error fields the surface carries; `None`: all of them.
    pub error_fields: Option<Vec<&'static str>>,
}

/// Something that runs a case in paged.
pub trait Runner {
    /// The runner's name in the ratchet.
    fn name(&self) -> &'static str;
    /// Run `case` (its script, then `dump_state`) and observe it.
    fn run(&mut self, case: &Case, dump_state: &Path) -> Result<Observation, String>;
}

/// `value` with the job's folder written `{work}`.
pub fn normalize(value: Value, work: &str) -> Value {
    match value {
        Value::String(s) => Value::String(s.replace(work, WORK)),
        Value::Array(items) => {
            Value::Array(items.into_iter().map(|v| normalize(v, work)).collect())
        }
        Value::Object(map) => Value::Object(
            map.into_iter()
                .map(|(k, v)| (k, normalize(v, work)))
                .collect(),
        ),
        other => other,
    }
}

/// A completion value as run-script.sh writes it (`value()` in its shim).
pub fn shim_value(v: &IdsValue) -> Value {
    match v {
        IdsValue::Undefined | IdsValue::Null => Value::Null,
        IdsValue::Bool(b) => json!(b),
        IdsValue::Int(i) => json!(i),
        IdsValue::Double(d) if d.is_finite() => json!(d),
        IdsValue::Double(d) => json!(d.to_string()),
        IdsValue::String(s) => json!(s),
        IdsValue::List(items) => Value::Array(items.iter().map(shim_value).collect()),
        IdsValue::Object { specifier, .. } => json!(specifier),
        IdsValue::Enum { name, .. } => json!(name.rsplit('.').next().unwrap_or(name)),
    }
}

/// A completion value's type as run-script.sh writes it (`typeName()`).
pub fn shim_type(v: &IdsValue) -> String {
    match v {
        IdsValue::Undefined => "undefined",
        IdsValue::Null => "null",
        IdsValue::Bool(_) => "boolean",
        IdsValue::Int(_) | IdsValue::Double(_) => "number",
        IdsValue::String(_) => "string",
        IdsValue::List(_) => "Array",
        IdsValue::Object { class, .. } => class,
        IdsValue::Enum { .. } => "Enumerator",
    }
    .to_string()
}

/// A run's error as run-script.sh writes it.
pub fn shim_error(e: &IdsError) -> Value {
    json!({
        "number": e.number,
        "message": e.message,
        "line": e.line,
        "fileName": e.file,
    })
}

/// The adapter on paged's application host: a fresh host per case, the
/// job's folder at `/ids-work` of its sandbox, fonts from `corpus/fonts`.
/// The host every server instance is, so a case replays the package, the
/// data merge, the links and fonts read from disk (engine ADR 1333) and
/// every other host function a production run reaches.
pub struct AdapterRunner {
    /// `engine/core/corpus/fonts`.
    pub fonts: PathBuf,
}

impl AdapterRunner {
    fn host(&self, case: &Case, root: &Path) -> paged_host::App {
        let paths: Vec<PathBuf> = case
            .config
            .fonts
            .iter()
            .map(|f| {
                if f.contains('/') {
                    case.dir.join(f)
                } else {
                    self.fonts.join(f)
                }
            })
            .collect();
        paged_host::App::new(paged_host::AppOptions {
            mounts: vec![paged_host::Mount {
                at: VPath::root(),
                dir: root.to_path_buf(),
                writable: true,
            }],
            assets: paged_host::OpenOptions {
                fonts: paths,
                ..paged_host::OpenOptions::default()
            },
            notices: paged_host::NoticeSink::Keep,
            console: paged_host::ConsoleSink::Keep,
            profiles: Vec::new(),
        })
    }
}

pub fn request(
    source: String,
    origin: Origin,
    args: Vec<(String, String)>,
    kind: Kind,
) -> RunRequest {
    RunRequest {
        language: match kind {
            Kind::Extendscript => Language::ExtendScript,
            Kind::Uxp => Language::Uxp,
        },
        source,
        origin,
        args,
        budget: RunBudget::default(),
    }
}

impl Runner for AdapterRunner {
    fn name(&self) -> &'static str {
        "adapter"
    }

    fn run(&mut self, case: &Case, dump_state: &Path) -> Result<Observation, String> {
        let root = tempfile::tempdir().map_err(|e| e.to_string())?;
        let work = root.path().join(SANDBOX_WORK.trim_start_matches('/'));
        case.layout(&work)?;
        let before: Vec<(String, Vec<u8>)> = files(&work, None)
            .into_iter()
            .map(|f| {
                let bytes = std::fs::read(work.join(&f)).unwrap_or_default();
                (f, bytes)
            })
            .collect();
        let mut host = self.host(case, root.path());
        let script = VPath::parse(&format!("{SANDBOX_WORK}/{}", case.config.script))
            .map_err(|e| e.to_string())?;
        let out = run(
            &mut host,
            request(
                String::new(),
                Origin::File(script),
                case.args(SANDBOX_WORK),
                case.config.kind,
            ),
        );
        let dump_source = std::fs::read_to_string(dump_state).map_err(|e| e.to_string())?;
        let dump = run(
            &mut host,
            request(dump_source, Origin::Text, Vec::new(), Kind::Extendscript),
        );
        let state = match (&dump.result, &dump.error) {
            (IdsValue::String(text), None) => {
                serde_json::from_str(text).map_err(|e| format!("the state dump: {e}"))?
            }
            (_, Some(e)) => json!({ "error": e.number }),
            (other, None) => json!({ "error": format!("the dump answered {other:?}") }),
        };
        let console: String = out
            .console
            .iter()
            .map(|l| format!("{}\n", l.text))
            .collect();
        let mut exports = Vec::new();
        for f in files(&work, None) {
            let bytes = std::fs::read(work.join(&f)).map_err(|e| e.to_string())?;
            if before.iter().any(|(p, b)| *p == f && *b == bytes) {
                continue;
            }
            exports.push(Exported { path: f, bytes });
        }
        Ok(Observation {
            result: normalize(shim_value(&out.result), SANDBOX_WORK),
            result_type: shim_type(&out.result),
            console: console.replace(SANDBOX_WORK, WORK),
            error: out
                .error
                .as_ref()
                .map(|e| normalize(shim_error(e), SANDBOX_WORK)),
            state: Some(normalize(state, SANDBOX_WORK)),
            exports,
            error_fields: None,
        })
    }
}
