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

//! Structured logs: one JSON line per event of the server's instances
//! (started, a call, a crash, a restart, what a child printed), written to
//! standard error, to one file per instance in a folder (a configuration
//! home's `logs/`), or to a function (tests).

use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

/// Milliseconds since the Unix epoch.
pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// `s` as a JSON string, quotes included.
pub fn json_string(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// One event of an instance.
#[derive(Debug, Clone, PartialEq)]
pub struct Event {
    /// Milliseconds since the Unix epoch.
    pub at_ms: u64,
    /// The pool's name (`paged-engine`, `ids-instance`).
    pub pool: String,
    /// The instance's index in its pool.
    pub instance: usize,
    /// What happened: `started`, `start-failed`, `call`, `panicked`,
    /// `crashed`, `timed-out`, `restarted`, `stopped`, `output`.
    pub what: String,
    /// The child's process id, in process isolation.
    pub pid: Option<u32>,
    /// How often the instance has started (1 for the first start).
    pub generation: u64,
    /// The call's duration, for `call` and the events that end one.
    pub ms: Option<f64>,
    /// Free text: a crash's exit status, a panic's message, a line the
    /// child printed.
    pub detail: Option<String>,
}

impl Event {
    /// The event as one JSON object.
    pub fn to_json(&self) -> String {
        let mut line = format!(
            "{{\"event\":\"instance\",\"at\":{},\"pool\":{},\"instance\":{},\"what\":{},\"generation\":{}",
            self.at_ms,
            json_string(&self.pool),
            self.instance,
            json_string(&self.what),
            self.generation
        );
        if let Some(pid) = self.pid {
            line.push_str(&format!(",\"pid\":{pid}"));
        }
        if let Some(ms) = self.ms {
            line.push_str(&format!(",\"ms\":{ms:.1}"));
        }
        if let Some(detail) = &self.detail {
            line.push_str(&format!(",\"detail\":{}", json_string(detail)));
        }
        line.push('}');
        line
    }
}

type Sink = dyn Fn(&Event) + Send + Sync;

/// Where instance events go. Cloning shares the sinks.
#[derive(Clone, Default)]
pub struct EventLog {
    stderr: bool,
    dir: Option<PathBuf>,
    files: Arc<Mutex<HashMap<(String, usize), File>>>,
    with: Option<Arc<Sink>>,
}

impl EventLog {
    /// Nowhere.
    pub fn off() -> EventLog {
        EventLog::default()
    }

    /// One JSON line per event on standard error.
    pub fn stderr() -> EventLog {
        EventLog {
            stderr: true,
            ..EventLog::default()
        }
    }

    /// Also one file per instance in `dir` (`<pool>-<instance>.log`, lines
    /// appended), made when missing.
    pub fn in_dir(mut self, dir: &Path) -> std::io::Result<EventLog> {
        std::fs::create_dir_all(dir)?;
        self.dir = Some(dir.to_path_buf());
        Ok(self)
    }

    /// Also to `f` (a test collects them).
    pub fn with(mut self, f: Arc<Sink>) -> EventLog {
        self.with = Some(f);
        self
    }

    /// The folder of the per-instance files, if any.
    pub fn dir(&self) -> Option<&Path> {
        self.dir.as_deref()
    }

    /// Record `event`.
    pub fn write(&self, event: &Event) {
        if self.stderr {
            // On standard error, what a child printed reads as it was
            // printed (a script's `-console` lines), and the calls are left
            // to the request log; the files keep every event.
            match (event.what.as_str(), &event.detail) {
                // The first start, every warm-up (one an instance and a
                // spare, engine ADR 1365) and each call are quiet here.
                ("call" | "started" | "warmed", _) => {}
                ("output", Some(line)) => eprintln!("[{}-{}] {line}", event.pool, event.instance),
                _ => eprintln!("{}", event.to_json()),
            }
        }
        if let Some(dir) = &self.dir {
            let mut files = self.files.lock().unwrap_or_else(|p| p.into_inner());
            let key = (event.pool.clone(), event.instance);
            if !files.contains_key(&key) {
                let path = dir.join(format!("{}-{}.log", event.pool, event.instance));
                if let Ok(f) = OpenOptions::new().create(true).append(true).open(path) {
                    files.insert(key.clone(), f);
                }
            }
            if let Some(f) = files.get_mut(&key) {
                let _ = writeln!(f, "{}", event.to_json());
            }
        }
        if let Some(f) = &self.with {
            f(event);
        }
    }
}

impl std::fmt::Debug for EventLog {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("EventLog")
            .field("stderr", &self.stderr)
            .field("dir", &self.dir)
            .field("with", &self.with.is_some())
            .finish()
    }
}

/// A function that takes a line.
pub type LineSink = Arc<dyn Fn(&str) + Send + Sync>;

/// A function that appends each line to `path` (made when missing), and
/// echoes it on standard error with `echo`: a request log kept in a
/// configuration home's `logs/`.
pub fn line_file(path: &Path, echo: bool) -> std::io::Result<LineSink> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let file = Mutex::new(OpenOptions::new().create(true).append(true).open(path)?);
    Ok(Arc::new(move |line: &str| {
        if echo {
            eprintln!("{line}");
        }
        let mut f = file.lock().unwrap_or_else(|p| p.into_inner());
        let _ = writeln!(f, "{line}");
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_event_is_one_json_object_and_reaches_its_instances_file() {
        let e = Event {
            at_ms: 5,
            pool: "ids".into(),
            instance: 1,
            what: "crashed".into(),
            pid: Some(42),
            generation: 2,
            ms: Some(1.25),
            detail: Some("signal 6\n".into()),
        };
        assert_eq!(
            e.to_json(),
            r#"{"event":"instance","at":5,"pool":"ids","instance":1,"what":"crashed","generation":2,"pid":42,"ms":1.2,"detail":"signal 6\n"}"#
        );
        let dir = tempfile::tempdir().unwrap();
        let log = EventLog::off().in_dir(dir.path()).unwrap();
        log.write(&e);
        log.write(&e);
        let text = std::fs::read_to_string(dir.path().join("ids-1.log")).unwrap();
        assert_eq!(text.lines().count(), 2);
    }
}
