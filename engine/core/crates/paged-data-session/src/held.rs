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

//! A document's data, open: its session with the files it was imported from,
//! and what its host keeps of it. The module's objects ([`objects`]: sources,
//! queries, bindings, data sets and variables) and the commands that need no
//! page ([`commands`]) act on it, the same on every surface.

use data_core::{BindingId, RefreshPolicy};
use data_store::Format;
use serde_json::{json, Map, Value};

use crate::core::snapshot::QueryResultRef;
use crate::core::DataSession;
use crate::labels::HostFacts;
use crate::saved::{Part, ReadPart, Saved, StoredFile};

mod commands;
mod define;
mod objects;

pub use commands::{is_command, need_text};
pub use define::{Aim, Found, Hosts, PropertySpec};
pub use objects::{Op, Read};

/// Why something was not done.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refusal {
    /// `invalidValue`, `unknownAddress`, `failed`.
    pub code: &'static str,
    pub reason: String,
}

impl Refusal {
    pub fn invalid(reason: impl Into<String>) -> Self {
        Refusal {
            code: "invalidValue",
            reason: reason.into(),
        }
    }

    pub fn unknown(reason: impl Into<String>) -> Self {
        Refusal {
            code: "unknownAddress",
            reason: reason.into(),
        }
    }
}

pub type Answer<T> = Result<T, Refusal>;

/// A document's data between two calls.
pub struct Held {
    pub data: DataSession,
    pub saved: Saved,
    /// Written with the session: files too large for it.
    pub parts: Vec<Part>,
    /// Where each binding is, as far as the labels do not say yet.
    pub facts: HostFacts,
    /// The records in use (data ADR 572).
    pub used: Option<QueryResultRef>,
}

/// How a query or import went that is not as asked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Trouble {
    pub at: String,
    pub why: String,
}

impl Held {
    pub fn new(data: DataSession, saved: Saved, facts: HostFacts) -> Self {
        Held {
            data,
            saved,
            parts: Vec::new(),
            facts,
            used: None,
        }
    }

    /// The recipe as JSON.
    pub fn payload(&self) -> Map<String, Value> {
        match serde_json::to_value(self.data.payload()) {
            Ok(Value::Object(payload)) => payload,
            _ => unreachable!("a payload is a JSON object"),
        }
    }

    /// The definition of a binding (`{ id, kind, … }`).
    pub fn definition(&self, id: &str) -> Option<Value> {
        let payload = self.data.payload();
        let def = payload.bindings.iter().find(|b| b.id.as_str() == id)?;
        serde_json::to_value(def).ok()
    }

    /// Import the files the document has of its sources, but those of
    /// `except`; what could not be read, and why.
    pub fn import_stored(&mut self, read: &ReadPart<'_>, except: &[String]) -> Vec<Trouble> {
        let mut troubles = Vec::new();
        for file in &self.saved.data {
            if except.contains(&file.source) {
                continue;
            }
            let imported = file.bytes(read).and_then(|bytes| {
                let format = Format::parse(&file.format)
                    .ok_or_else(|| format!("{:?} is no file format", file.format))?;
                self.data
                    .store_import(&file.source, format, &bytes, file.sheet.as_deref())
                    .map_err(|e| e.to_string())
            });
            if let Err(why) = imported {
                let at = file.source.clone();
                troubles.push(Trouble { at, why });
            }
        }
        troubles
    }

    /// Run the transforms and every query again over the sources there are;
    /// what did not run, and why.
    pub fn refresh(&mut self) -> Vec<Trouble> {
        let mut troubles: Vec<Trouble> = Vec::new();
        for q in self.data.refresh_queries() {
            if let Err(why) = q.outcome {
                troubles.push(Trouble {
                    at: q.query.to_string(),
                    why,
                });
            }
        }
        troubles
    }

    /// The sources the recipe names whose data is not here.
    pub fn missing_sources(&self) -> Vec<String> {
        let payload = self.data.payload();
        let stored = |id: &str| self.saved.data.iter().any(|f| f.source == id);
        let ids = payload.sources.iter().map(|s| s.id.to_string());
        ids.filter(|id| !stored(id)).collect()
    }

    /// How many records each query has, by its id.
    pub fn record_counts(&self) -> Value {
        let payload = self.data.payload();
        let counts = payload.queries.iter().map(|q| {
            let n = self.data.query_record_count(&q.id);
            (q.id.to_string(), json!(n))
        });
        Value::Object(counts.collect())
    }

    /// Keep `file` as the one the source it names was imported from.
    pub fn store_file(&mut self, file: StoredFile, bytes: &[u8]) {
        let (file, part) = file.keep(bytes);
        self.parts.extend(part);
        match self.saved.data.iter_mut().find(|f| f.source == file.source) {
            Some(held) => *held = file,
            None => self.saved.data.push(file),
        }
    }

    /// Take the binding away, with everything kept of it.
    pub fn remove_binding(&mut self, id: &str) -> bool {
        let facts = &mut self.facts;
        facts.host_oids.remove(id);
        facts.host_elements.remove(id);
        facts.visibility.remove(id);
        facts.image.remove(id);
        facts.barcode.remove(id);
        facts.lowered.remove(id);
        facts.story_hosted.remove(id);
        self.data.remove_binding(&BindingId::from(id))
    }

    fn policy(&self, source: &str) -> RefreshPolicy {
        self.saved.refresh.get(source).copied().unwrap_or_default()
    }

    /// The query a call means that names none: the document's first.
    pub fn query_or_first(&self, given: Option<&str>) -> Option<String> {
        given
            .filter(|q| !q.is_empty())
            .map(str::to_string)
            .or_else(|| {
                let payload = self.data.payload();
                payload.queries.first().map(|q| q.id.to_string())
            })
    }
}
