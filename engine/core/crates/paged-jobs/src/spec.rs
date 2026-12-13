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

//! A job as a client submits it, and as the job API reports it (engine ADR
//! 1360).

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// What a client submits: an operation, the files it reads (placed in the
/// job's working folder), its parameters, and where its outputs go.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct JobSpec {
    /// One of [`crate::ops::OPERATIONS`].
    pub operation: String,
    #[serde(default)]
    pub inputs: Vec<Input>,
    /// The operation's parameters (an object); the documents and files they
    /// name are paths in the working folder.
    #[serde(default = "empty_object")]
    pub params: Value,
    /// Outputs sent somewhere when the job ends; every output the operation
    /// writes is also served by paged at a signed URL.
    #[serde(default)]
    pub outputs: Vec<Output>,
    /// Anything the client wants back with the job's status, kept as sent.
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub meta: Value,
    /// The client's name for this request (engine ADR 1360, amendment of
    /// 2026-12-13): sent again with the same request, it answers the job
    /// the first made instead of starting another; with a different
    /// request, it is refused. Known as long as that job is kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
}

impl JobSpec {
    /// SHA-256 (hex) of the request without its id, its objects' keys in
    /// order: two requests that say the same thing have one digest.
    pub fn digest(&self) -> String {
        fn canonical(v: &Value) -> Value {
            match v {
                Value::Object(m) => {
                    let mut keys: Vec<&String> = m.keys().collect();
                    keys.sort();
                    Value::Object(
                        keys.into_iter()
                            .map(|k| (k.clone(), canonical(&m[k])))
                            .collect(),
                    )
                }
                Value::Array(a) => Value::Array(a.iter().map(canonical).collect()),
                v => v.clone(),
            }
        }
        let request = JobSpec {
            request_id: None,
            ..self.clone()
        };
        let value = canonical(&serde_json::to_value(&request).unwrap_or_default());
        let digest = ring::digest::digest(&ring::digest::SHA256, value.to_string().as_bytes());
        digest.as_ref().iter().map(|b| format!("{b:02x}")).collect()
    }
}

fn empty_object() -> Value {
    Value::Object(Default::default())
}

/// One input: where it lands in the working folder, and where it comes
/// from (exactly one of `url`, `data`, `local`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Input {
    /// A relative path of plain names (`template.idml`, `fonts/A.otf`).
    pub path: String,
    /// Fetched under the server's fetch policy.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// The bytes, as base64.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<String>,
    /// A file of one of the server's mounts (`/assets/logo.png`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local: Option<String>,
}

/// Where one output goes: uploaded to `url` (a presigned PUT URL) or
/// written to `local` (a writable mount).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Output {
    /// The output's path in the job's output folder (`template.pdf`).
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local: Option<String>,
    /// The upload's `content-type`; by default the one the name says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_type: Option<String>,
}

/// Where a job is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum JobState {
    /// Waiting for an instance.
    Queued,
    /// Fetching its inputs, running, or sending its outputs.
    Running,
    Succeeded,
    Failed,
    Cancelled,
}

impl JobState {
    /// Whether the job has ended.
    pub fn is_final(self) -> bool {
        matches!(
            self,
            JobState::Succeeded | JobState::Failed | JobState::Cancelled
        )
    }

    pub fn as_str(self) -> &'static str {
        match self {
            JobState::Queued => "queued",
            JobState::Running => "running",
            JobState::Succeeded => "succeeded",
            JobState::Failed => "failed",
            JobState::Cancelled => "cancelled",
        }
    }
}

/// What a running job is doing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    /// Placing its inputs in the working folder.
    Fetch,
    /// The operation, on an instance.
    Run,
    /// Sending its outputs.
    Upload,
}

/// How far a running job is: its phase, and the steps of the phase done.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub phase: Phase,
    pub done: usize,
    pub total: usize,
}

/// Why a job (or a part of it) failed: a code of paged's
/// (`invalid-params`, `not-found`, …; `docs/automation/jobs.md` lists
/// them), the message, and the input or output it concerns.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobError {
    pub code: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

impl JobError {
    pub fn new(code: &str, message: impl Into<String>) -> JobError {
        JobError {
            code: code.to_string(),
            message: message.into(),
            path: None,
        }
    }

    pub fn at(mut self, path: &str) -> JobError {
        self.path = Some(path.to_string());
        self
    }
}

impl std::fmt::Display for JobError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match &self.path {
            Some(p) => write!(f, "{p}: {}", self.message),
            None => f.write_str(&self.message),
        }
    }
}

/// One file a job wrote, as its status lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputFile {
    /// Its path in the job's output folder.
    pub path: String,
    pub size: u64,
    /// SHA-256, hex.
    pub sha256: String,
    /// Where paged serves it (a signed, expiring URL); `None` once the
    /// job's folder is gone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// Where it was sent, when an output named it: `{origin}` of the upload
    /// URL (its query, which carries the client's credentials, is not
    /// repeated) or the local path.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sent_to: Option<String>,
}

/// A job as the API reports it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobStatus {
    pub id: String,
    pub operation: String,
    pub state: JobState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub progress: Option<Progress>,
    /// RFC 3339, UTC.
    pub submitted_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<String>,
    /// The operation's report (what the command line's `--json` prints).
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub result: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<JobError>,
    /// What went wrong without failing the job (an output not produced, a
    /// notice of the engine's).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<JobError>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub outputs: Vec<OutputFile>,
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub meta: Value,
    /// The request's id, as sent, and its digest ([`JobSpec::digest`]): the
    /// receipt a client keeps.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_digest: Option<String>,
}

/// Whether `path` is a relative path of plain names: no `..`, nothing
/// absolute, no empty segment or backslash.
pub fn plain_relative(path: &str) -> bool {
    !path.is_empty()
        && !path.contains('\0')
        && path.split('/').all(|s| {
            !s.is_empty() && s != "." && s != ".." && !s.contains('\\') && !s.contains(':')
        })
}

/// RFC 3339 in UTC, to the millisecond, of `ms` since the Unix epoch.
pub fn rfc3339(ms: u64) -> String {
    let secs = ms / 1000;
    let (days, rem) = (secs / 86_400, secs % 86_400);
    // Howard Hinnant's civil_from_days.
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60,
        ms % 1000
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_spec_reads_and_writes_back() {
        let text = r#"{"operation":"export",
            "inputs":[{"path":"t.idml","url":"https://cdn.example/t.idml"},
                      {"path":"data.csv","data":"YSxiCg=="}],
            "params":{"document":"t.idml","format":"pdf"},
            "outputs":[{"path":"t.pdf","url":"https://bucket.example/t.pdf?sig=1"}],
            "meta":{"ticket":7}}"#;
        let spec: JobSpec = serde_json::from_str(text).unwrap();
        assert_eq!(spec.inputs.len(), 2);
        let back: JobSpec = serde_json::from_value(serde_json::to_value(&spec).unwrap()).unwrap();
        assert_eq!(back, spec);
        let minimal: JobSpec = serde_json::from_str(r#"{"operation":"info"}"#).unwrap();
        assert_eq!(minimal.params, serde_json::json!({}));
        assert!(serde_json::from_str::<JobSpec>(r#"{"operation":"x","extra":1}"#).is_err());
    }

    #[test]
    fn paths_are_relative_and_plain() {
        assert!(plain_relative("a.idml"));
        assert!(plain_relative("fonts/A.otf"));
        for bad in [
            "", "/a", "a/../b", "..", "a//b", "./a", "a\\b", "C:/a", "a/",
        ] {
            assert!(!plain_relative(bad), "{bad}");
        }
    }

    #[test]
    fn times_are_rfc3339_utc() {
        assert_eq!(rfc3339(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(rfc3339(951_782_400_123), "2000-02-29T00:00:00.123Z");
        assert_eq!(rfc3339(1_796_731_199_000), "2026-12-08T11:59:59.000Z");
    }
}
