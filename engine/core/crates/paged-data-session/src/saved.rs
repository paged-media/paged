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

//! The data session a `.paged` document carries (data ADR 552): the recipe,
//! what only its host knows of it, and the files imported for its sources.
//!
//! The parts are under `paged/media.paged.data/`:
//!
//! - `session.json`, the session as it is now ([`Saved`]);
//! - `sessions/<hash>.json`, each version of it a document label named. The
//!   label (`{ session: <hash>, recipe }`, [`crate::labels`]) is document
//!   content and undoes with it, the parts do not: a document whose label
//!   names another version than the one `session.json` goes on from (its
//!   `base`) has the version the label names, one whose label names none
//!   any more what it had before ([`current`]);
//! - `data/<hash>.<format>`, an imported file over [`INLINE_MAX`], and
//!   `data/<hash>.applied.json`, what a query's records were when the
//!   document was last written from them.
//!
//! The editor and every other host read and write them here.

use std::collections::BTreeMap;

use base64::Engine as _;
use data_core::{BindingId, Locale, RefreshPolicy, Status};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::core::layouts::Catalogue;
use crate::core::{DataSession, DocumentPayload};
use crate::labels::{
    labelled_version, BarcodeHost, ElementRef, HostFacts, ImageHost, VisibilityHost,
};

/// The folder of the parts below.
pub const PREFIX: &str = "paged/media.paged.data/";
/// The session as it is now.
pub const SESSION: &str = "session.json";
/// A file of up to this many bytes is in the session itself.
pub const INLINE_MAX: usize = 64 * 1024;
const VERSION: u32 = 1;

/// Reads a part, by its path under [`PREFIX`].
pub type ReadPart<'a> = dyn Fn(&str) -> Option<Vec<u8>> + 'a;

/// A part to write, by its path under [`PREFIX`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Part {
    pub path: String,
    pub bytes: Vec<u8>,
}

/// What a decision of the user's holds a binding at.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kept {
    Pinned,
    Overridden,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Decision {
    pub binding: String,
    pub status: Kept,
}

/// Where the last lowering put a table: its frame, the story and the table.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableIn {
    pub frame: ElementRef,
    pub story_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub table_id: Option<String>,
}

/// A rule's query and what of a story it styles.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RuleHost {
    pub query: String,
    pub target: Value,
}

/// Where each binding writes, by binding: what its definition does not say.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Targets {
    pub image: BTreeMap<String, ImageHost>,
    pub barcode: BTreeMap<String, BarcodeHost>,
    pub visibility: BTreeMap<String, VisibilityHost>,
    pub rule: BTreeMap<String, RuleHost>,
    /// The item a table or a record flow was last lowered into.
    pub lowered: BTreeMap<String, ElementRef>,
    /// The frame a table dropped on the page stands in (editor ADR 291).
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub table_in: BTreeMap<String, TableIn>,
    /// The record a binding placed by a dropped record shows.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub record: BTreeMap<String, usize>,
    /// The record a look at another one left a binding at, until the next
    /// apply.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub stepped: BTreeMap<String, usize>,
}

/// A part, by the content hash that names it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PartRef {
    pub hash: String,
    pub bytes: usize,
}

/// The file imported for a source: in the session, or a part of its own.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredFile {
    pub source: String,
    /// `csv` (a TSV too: `delimiter` says which), `json`, `parquet`, `xlsx`.
    pub format: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delimiter: Option<String>,
    /// The worksheet read of a workbook.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sheet: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base64: Option<String>,
    #[serde(rename = "ref", default, skip_serializing_if = "Option::is_none")]
    pub part: Option<PartRef>,
}

/// A remote source: how it is fetched, never with a secret (`credentialRef`
/// names one the host keeps).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredRemote {
    pub name: String,
    pub url: String,
    pub format: String,
    #[serde(default)]
    pub params: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credential_ref: Option<String>,
}

/// What a query's records were when the document was last written from them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum StoredValues {
    Part {
        #[serde(rename = "ref")]
        part: PartRef,
    },
    Inline {
        values: Value,
    },
}

/// `session.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    pub v: u32,
    /// The recipe ([`DocumentPayload`]) without its applied values.
    pub engine: Value,
    pub locale: String,
    #[serde(default)]
    pub sync: Vec<Decision>,
    #[serde(default)]
    pub targets: Targets,
    #[serde(default)]
    pub data: Vec<StoredFile>,
    #[serde(default)]
    pub remote: Vec<StoredRemote>,
    /// How each source refreshes; one not named here on request.
    #[serde(default)]
    pub refresh: BTreeMap<String, RefreshPolicy>,
    /// The record the document shows of a query.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub preview: BTreeMap<String, usize>,
    /// The data set last applied.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data_set: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub applied_values: BTreeMap<String, StoredValues>,
    /// The asset columns (data ADR 563), by `<query>.<field>`.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub assets: BTreeMap<String, Value>,
    /// The catalogues (data ADR 560): the recipe's, kept here before it was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub catalogue: Option<Catalogue>,
}

impl Default for Saved {
    fn default() -> Self {
        Saved {
            v: VERSION,
            engine: json!({}),
            locale: "en".into(),
            sync: Vec::new(),
            targets: Targets::default(),
            data: Vec::new(),
            remote: Vec::new(),
            refresh: BTreeMap::new(),
            preview: BTreeMap::new(),
            data_set: None,
            applied_values: BTreeMap::new(),
            assets: BTreeMap::new(),
            catalogue: None,
        }
    }
}

/// The content address of `bytes`: 128 bits of their SHA-256, in hex.
pub fn content_hash(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest[..16].iter().map(|b| format!("{b:02x}")).collect()
}

/// The part a version of the session is.
pub fn version_path(hash: &str) -> String {
    format!("sessions/{hash}.json")
}

/// Keep `bytes` in the session when they are few, else as a part named by
/// their content.
fn store<T>(
    bytes: &[u8],
    extension: &str,
    inline: impl FnOnce() -> T,
    part: impl FnOnce(PartRef) -> T,
) -> (T, Option<Part>) {
    if bytes.len() <= INLINE_MAX {
        return (inline(), None);
    }
    let hash = content_hash(bytes);
    let written = Part {
        path: format!("data/{hash}.{extension}"),
        bytes: bytes.to_vec(),
    };
    let named = PartRef {
        hash,
        bytes: bytes.len(),
    };
    (part(named), Some(written))
}

/// The bytes the part `path` holds, when they are those its name says.
fn load(read: &ReadPart<'_>, hash: &str, extension: &str) -> Option<Vec<u8>> {
    let named = hash.len() >= 32 && hash.bytes().all(|b| b.is_ascii_hexdigit());
    let bytes = named
        .then(|| read(&format!("data/{hash}.{extension}")))
        .flatten()?;
    let digest: String = Sha256::digest(&bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    digest
        .starts_with(&hash.to_ascii_lowercase())
        .then_some(bytes)
}

impl StoredFile {
    /// `bytes`, the file a source was imported from, kept: `self` says what
    /// it is, and answers with where the bytes went.
    pub fn keep(mut self, bytes: &[u8]) -> (Self, Option<Part>) {
        (self.text, self.base64, self.part) = (None, None, None);
        let extension = self.format.clone();
        let inline = match std::str::from_utf8(bytes) {
            Ok(text) if extension == "csv" => (Some(text.to_string()), None, None),
            _ => {
                let coded = base64::engine::general_purpose::STANDARD.encode(bytes);
                (None, Some(coded), None)
            }
        };
        let (at, part) = store(bytes, &extension, || inline, |r| (None, None, Some(r)));
        (self.text, self.base64, self.part) = at;
        (self, part)
    }

    /// The file's bytes, or why the document does not have them.
    pub fn bytes(&self, read: &ReadPart<'_>) -> Result<Vec<u8>, String> {
        if let Some(text) = &self.text {
            return Ok(text.clone().into_bytes());
        }
        if let Some(coded) = &self.base64 {
            return base64::engine::general_purpose::STANDARD
                .decode(coded)
                .map_err(|e| e.to_string());
        }
        let part = self
            .part
            .as_ref()
            .ok_or("the session names neither the data nor its part")?;
        load(read, &part.hash, &self.format).ok_or_else(|| {
            format!(
                "the document has no part data/{}.{} with the bytes its name says",
                part.hash, self.format
            )
        })
    }
}

/// What `session.json` says of the document it is in, after the session.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Standing {
    /// The version the document's label named when the part was written.
    pub base: Option<String>,
    /// Known once the label names one: the version the document had while
    /// it named none, `None` within when it had no session.
    pub unlabelled: Option<Option<String>>,
}

impl Standing {
    /// How a part ends that says it.
    fn tail(&self) -> String {
        let mut tail = String::new();
        if let Some(base) = &self.base {
            tail.push_str(&format!(",\"base\":{}", json!(base)));
        }
        if let Some(before) = &self.unlabelled {
            tail.push_str(&format!(",\"unlabelled\":{}", json!(before)));
        }
        tail.push('}');
        tail
    }

    /// `version` as `session.json` of a document that stands so: a reopen
    /// whose label still names `base` reads this part, which has what
    /// changed since without a write of the document.
    pub fn after(&self, version: &[u8]) -> Vec<u8> {
        let head = version.strip_suffix(b"}").unwrap_or(version);
        [head, self.tail().as_bytes()].concat()
    }
}

/// `session.json` read.
pub struct Decoded {
    pub saved: Saved,
    pub standing: Standing,
    /// The version these bytes are.
    pub hash: String,
}

/// Read a session part, `session.json` or a version of it, or say why it
/// cannot be used.
pub fn decode(bytes: &[u8]) -> Result<Decoded, String> {
    let value: Value = serde_json::from_slice(bytes)
        .map_err(|e| format!("the saved data session is not valid JSON ({e})"))?;
    let Value::Object(mut fields) = value else {
        return Err("the saved data session is empty".into());
    };
    match fields.get("v").and_then(Value::as_f64) {
        Some(v) if v == f64::from(VERSION) => {}
        Some(v) if v > f64::from(VERSION) => {
            return Err(format!(
                "the saved data session is version {v}; this plugin reads version {VERSION} — \
                 update the plugin"
            ))
        }
        _ => return Err("the saved data session has no version".into()),
    }
    let text = |v: Value| v.as_str().map(str::to_string);
    let standing = Standing {
        base: fields.remove("base").and_then(text),
        unlabelled: fields.remove("unlabelled").map(text),
    };
    // The version is the part without what it says of the document.
    let hash = match bytes.strip_suffix(standing.tail().as_bytes()) {
        Some(head) => content_hash(&[head, b"}"].concat()),
        None => content_hash(Value::Object(fields.clone()).to_string().as_bytes()),
    };
    lenient(&mut fields);
    let saved: Saved = serde_json::from_value(Value::Object(fields))
        .map_err(|e| format!("the saved data session does not read ({e})"))?;
    Ok(Decoded {
        saved,
        standing,
        hash,
    })
}

/// Fields an earlier build wrote otherwise, or a hand did: a session is read
/// for what it has.
fn lenient(fields: &mut Map<String, Value>) {
    if !fields.get("engine").is_some_and(Value::is_object) {
        fields.insert("engine".into(), json!({}));
    }
    if !fields
        .get("locale")
        .and_then(Value::as_str)
        .is_some_and(|l| !l.is_empty())
    {
        fields.insert("locale".into(), json!("en"));
    }
    for (key, list) in [
        ("sync", true),
        ("data", true),
        ("remote", true),
        ("targets", false),
        ("assets", false),
        ("appliedValues", false),
    ] {
        let right = |v: &Value| if list { v.is_array() } else { v.is_object() };
        if fields.get(key).is_some_and(|v| !right(v)) {
            fields.remove(key);
        }
    }
    if fields.get("dataSet").is_some_and(|v| !v.is_string()) {
        fields.remove("dataSet");
    }
    let mut kept = |key: &str, keep: &dyn Fn(&Value) -> bool| match fields.get_mut(key) {
        Some(Value::Object(map)) => map.retain(|_, v| keep(v)),
        Some(_) => {
            fields.remove(key);
        }
        None => {}
    };
    kept("refresh", &|v| {
        serde_json::from_value::<RefreshPolicy>(v.clone()).is_ok()
    });
    kept("preview", &|v| v.as_u64().is_some());
    kept("appliedValues", &|v| {
        serde_json::from_value::<StoredValues>(v.clone()).is_ok()
    });
    if let Some(Value::Array(decisions)) = fields.get_mut("sync") {
        decisions.retain(|d| serde_json::from_value::<Decision>(d.clone()).is_ok());
    }
    if let Some(catalogue) = fields.get_mut("catalogue") {
        if !catalogue.is_object() {
            fields.remove("catalogue");
        }
    }
}

/// The session a document has.
pub struct Current {
    pub bytes: Vec<u8>,
    /// Why it is not the one the document names.
    pub note: Option<String>,
}

/// Which session a document has: `session.json`, unless the document's label
/// names another version than the one that goes on from, or none any more
/// (an undo or redo moved the label after the part was written), then that
/// version. `None` for a document without one.
pub fn current(label: Option<&str>, read: &ReadPart<'_>) -> Option<Current> {
    let latest = read(SESSION);
    let as_it_is = |bytes| Current { bytes, note: None };
    let decoded = latest.as_deref().and_then(|b| decode(b).ok());
    let standing = decoded.as_ref().map(|d| d.standing.clone());
    let standing = standing.unwrap_or_default();
    let named = match (label.and_then(labelled_version), standing.unlabelled) {
        (Some(named), _) => named,
        (None, Some(before)) => before?,
        (None, None) => return latest.map(as_it_is),
    };
    if standing.base.as_ref() == Some(&named) {
        return latest.map(as_it_is);
    }
    if let Some(bytes) = read(&version_path(&named)) {
        return Some(as_it_is(bytes));
    }
    if decoded.is_some_and(|d| d.hash == named) {
        return latest.map(as_it_is);
    }
    latest.map(|bytes| Current {
        bytes,
        note: Some(format!(
            "the document names session version {named}, which it does not hold; the last saved \
             session is restored"
        )),
    })
}

/// The data session a saved one is.
pub struct Opened {
    pub data: DataSession,
    /// The queries whose applied values the document names and does not hold.
    pub missing: Vec<String>,
}

impl Saved {
    /// The recipe with the values applied last back in it, and the queries
    /// whose values are missing.
    pub fn recipe(&self, read: &ReadPart<'_>) -> (Map<String, Value>, Vec<String>) {
        let mut recipe = self.engine.as_object().cloned().unwrap_or_default();
        let mut missing = Vec::new();
        let mut values = Map::new();
        for (query, stored) in &self.applied_values {
            let found = match stored {
                StoredValues::Inline { values } => Some(values.clone()),
                StoredValues::Part { part } => load(read, &part.hash, "applied.json")
                    .and_then(|b| serde_json::from_slice(&b).ok()),
            };
            match found {
                Some(v) => {
                    values.insert(query.clone(), v);
                }
                None => missing.push(query.clone()),
            }
        }
        if !values.is_empty() {
            recipe.insert("applied_values".into(), Value::Object(values));
        }
        if let Some(own) = &self.catalogue {
            recipe.insert("catalogue".into(), json!(own));
        }
        (recipe, missing)
    }

    /// The data session this is, evaluating `TODAY()` to `today`. The files
    /// of its sources are the caller's to import.
    pub fn open(&self, read: &ReadPart<'_>, today: i32) -> Result<Opened, String> {
        let (recipe, missing) = self.recipe(read);
        let payload: DocumentPayload = serde_json::from_value(Value::Object(recipe))
            .map_err(|e| format!("the saved recipe does not read ({e})"))?;
        let mut data = DataSession::from_payload(payload, today);
        if let Some(locale) = Locale::from_tag(&self.locale) {
            data.set_locale(locale);
        }
        for d in &self.sync {
            let id = BindingId::from(d.binding.as_str());
            match d.status {
                Kept::Pinned => data.pin(&id),
                Kept::Overridden => data.mark_overridden(&id),
            }
        }
        Ok(Opened { data, missing })
    }

    /// Take the recipe and the user's decisions from `data`; answers the
    /// parts that hold what is too large for the session.
    pub fn record(&mut self, data: &DataSession) -> Vec<Part> {
        let mut parts = Vec::new();
        let Ok(Value::Object(mut recipe)) = serde_json::to_value(data.payload()) else {
            unreachable!("a payload is a JSON object");
        };
        self.applied_values = match recipe.remove("applied_values") {
            Some(Value::Object(values)) => values
                .into_iter()
                .map(|(query, values)| {
                    let bytes = values.to_string().into_bytes();
                    let (stored, part) = store(
                        &bytes,
                        "applied.json",
                        || StoredValues::Inline { values },
                        |part| StoredValues::Part { part },
                    );
                    parts.extend(part);
                    (query, stored)
                })
                .collect(),
            _ => BTreeMap::new(),
        };
        let bindings: Vec<String> = data
            .payload()
            .bindings
            .iter()
            .map(|b| b.id.to_string())
            .collect();
        self.targets.keep_only(&bindings);
        self.sync = data
            .sync_report()
            .into_iter()
            .filter_map(|e| {
                let status = match e.status {
                    Status::Pinned => Kept::Pinned,
                    Status::Overridden => Kept::Overridden,
                    _ => return None,
                };
                Some(Decision {
                    binding: e.binding,
                    status,
                })
            })
            .collect();
        self.catalogue = (!data.catalogue().is_empty()).then(|| data.catalogue().clone());
        self.engine = Value::Object(recipe);
        parts
    }

    /// The version this session is: its bytes, and the hash that names it.
    /// The editor's module writes the same ones (`persist.ts`).
    pub fn version(&self) -> (Vec<u8>, String) {
        let bytes = paged_fmt::js_json::sorted_json(self).into_bytes();
        let hash = content_hash(&bytes);
        (bytes, hash)
    }
}

impl Targets {
    /// The targets as a label plan reads them, over what the labels say:
    /// each whose page item is there. A writer that replaced one put the
    /// label on its successor.
    pub fn facts(&self, mut labels: HostFacts, there: &dyn Fn(&str) -> bool) -> HostFacts {
        fn over<T: Clone>(
            to: &mut BTreeMap<String, T>,
            from: &BTreeMap<String, T>,
            item: impl Fn(&T) -> &str,
            there: &dyn Fn(&str) -> bool,
        ) {
            let known = from.iter().filter(|(_, t)| there(item(t)));
            to.extend(known.map(|(id, t)| (id.clone(), t.clone())));
        }
        over(&mut labels.image, &self.image, |t| &t.element_id, there);
        over(&mut labels.barcode, &self.barcode, |t| &t.element_id, there);
        over(
            &mut labels.visibility,
            &self.visibility,
            |t| &t.element_id,
            there,
        );
        over(&mut labels.lowered, &self.lowered, |t| &t.id, there);
        labels
    }

    /// Take over where `facts` say each binding is.
    pub fn follow(&mut self, facts: &HostFacts) {
        self.image.extend(facts.image.clone());
        self.barcode.extend(facts.barcode.clone());
        self.visibility.extend(facts.visibility.clone());
        self.lowered.extend(facts.lowered.clone());
    }

    /// Forget the bindings that are not of `bindings`.
    fn keep_only(&mut self, bindings: &[String]) {
        fn retain<T>(map: &mut BTreeMap<String, T>, bindings: &[String]) {
            map.retain(|id, _| bindings.contains(id));
        }
        retain(&mut self.image, bindings);
        retain(&mut self.barcode, bindings);
        retain(&mut self.visibility, bindings);
        retain(&mut self.rule, bindings);
        retain(&mut self.lowered, bindings);
        retain(&mut self.table_in, bindings);
        retain(&mut self.record, bindings);
        retain(&mut self.stepped, bindings);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A document's parts, in memory.
    #[derive(Default)]
    struct Parts(BTreeMap<String, Vec<u8>>);

    impl Parts {
        fn write(&mut self, parts: impl IntoIterator<Item = Part>) {
            self.0.extend(parts.into_iter().map(|p| (p.path, p.bytes)));
        }

        fn read(&self) -> impl Fn(&str) -> Option<Vec<u8>> + '_ {
            |path| self.0.get(path).cloned()
        }

        /// Store `saved`, and answer the version it is.
        fn save(&mut self, saved: &Saved) -> String {
            let (bytes, hash) = saved.version();
            let standing = Standing {
                base: Some(hash.clone()),
                unlabelled: None,
            };
            let latest = standing.after(&bytes);
            self.write([
                Part {
                    path: version_path(&hash),
                    bytes,
                },
                Part {
                    path: SESSION.into(),
                    bytes: latest,
                },
            ]);
            hash
        }
    }

    fn label(hash: &str) -> String {
        crate::labels::document_label(Some(hash), None)
    }

    /// A session with one source, one query and a table bound to it.
    fn session() -> Saved {
        Saved {
            engine: json!({
                "sources": [{ "id": "products", "kind": { "kind": "file", "name": "p.csv", "format": "csv" }, "capability": "file-import" }],
                "queries": [{ "id": "q", "sql": "SELECT * FROM products", "shape": { "shape": "recordStream" } }],
                "bindings": [{ "id": "name", "kind": "variable", "target": "n", "query": "q", "expr": "name" }],
            }),
            locale: "de-AT".into(),
            ..Saved::default()
        }
    }

    #[test]
    fn a_small_file_is_in_the_session_and_a_large_one_a_part_of_its_own() {
        let mut parts = Parts::default();
        let csv = StoredFile {
            source: "products".into(),
            format: "csv".into(),
            ..StoredFile::default()
        };
        let (small, part) = csv.clone().keep("a,b\n1,ü\n".as_bytes());
        assert_eq!((small.text.as_deref(), part), (Some("a,b\n1,ü\n"), None));
        let big = vec![b'x'; INLINE_MAX + 1];
        let (large, part) = csv.keep(&big);
        let part = part.expect("a part");
        assert!(large.text.is_none());
        assert_eq!(part.path, format!("data/{}.csv", content_hash(&big)));
        parts.write([part.clone()]);
        assert_eq!(large.bytes(&parts.read()).unwrap(), big);
        // Other bytes under that name are not the file.
        parts.0.insert(part.path, b"other".to_vec());
        assert!(large.bytes(&parts.read()).is_err());

        let workbook = StoredFile {
            source: "w".into(),
            format: "xlsx".into(),
            ..StoredFile::default()
        };
        let (inline, _) = workbook.keep(&[0, 159, 146, 150]);
        assert_eq!(inline.bytes(&parts.read()).unwrap(), [0, 159, 146, 150]);
    }

    #[test]
    fn the_label_says_which_version_counts() {
        let mut parts = Parts::default();
        let mut saved = session();
        let first = parts.save(&saved);
        saved.locale = "fr-FR".into();
        let second = parts.save(&saved);
        let read = parts.read();
        let locale = |l: Option<&str>| {
            let now = current(l, &read).expect("a session");
            (decode(&now.bytes).unwrap().saved.locale, now.note.is_some())
        };
        assert_eq!(locale(Some(&label(&second))), ("fr-FR".into(), false));
        assert_eq!(locale(Some(&label(&first))), ("de-AT".into(), false));
        assert_eq!(locale(None), ("fr-FR".into(), false));
        assert_eq!(
            locale(Some(&label(&"0".repeat(32)))),
            ("fr-FR".into(), true)
        );
        assert!(current(None, &|_| None).is_none());
    }

    #[test]
    fn a_label_that_is_taken_back_leaves_what_was_there_before_it() {
        let mut parts = Parts::default();
        let mut saved = session();
        let before = parts.save(&saved);
        saved.locale = "fr-FR".into();
        let (bytes, now) = saved.version();
        for (unlabelled, expected) in [(Some(before), Some("de-AT")), (None, None)] {
            let standing = Standing {
                base: Some(now.clone()),
                unlabelled: Some(unlabelled),
            };
            parts.write([Part {
                path: SESSION.into(),
                bytes: standing.after(&bytes),
            }]);
            let read = parts.read();
            let locale = |c: Current| decode(&c.bytes).unwrap().saved.locale;
            assert_eq!(current(None, &read).map(locale).as_deref(), expected);
            let labelled = current(Some(&label(&now)), &read);
            assert_eq!(labelled.map(locale).as_deref(), Some("fr-FR"));
        }
    }

    #[test]
    fn a_version_is_named_without_the_label_it_goes_on_from() {
        let (bytes, hash) = session().version();
        let named = Standing {
            base: Some("abc".into()),
            unlabelled: None,
        };
        let first = Standing {
            unlabelled: Some(None),
            ..named.clone()
        };
        for standing in [Standing::default(), named, first] {
            let latest = decode(&standing.after(&bytes)).unwrap();
            assert_eq!((latest.hash, latest.standing), (hash.clone(), standing));
        }
    }

    #[test]
    fn what_was_applied_and_decided_comes_back() {
        let mut parts = Parts::default();
        let Opened { mut data, missing } = session().open(&parts.read(), 0).unwrap();
        assert!(missing.is_empty());
        let mut rows = String::from("name\n");
        for i in 0..20_000 {
            rows.push_str(&format!("Product {i}\n"));
        }
        data.store_import("products", data_store::Format::Csv, rows.as_bytes(), None)
            .unwrap();
        data.refresh_queries();
        data.mark_rows_applied();
        data.pin(&BindingId::from("name"));
        let mut saved = session();
        let written = saved.record(&data);
        assert_eq!(written.len(), 1, "values over the inline size are a part");
        assert!(written[0].path.ends_with(".applied.json"));
        assert_eq!(saved.sync[0].status, Kept::Pinned);
        assert!(saved.engine.get("applied_values").is_none());
        parts.write(written);

        let again = saved.open(&parts.read(), 0).unwrap();
        assert!(again.missing.is_empty());
        assert_eq!(again.data.payload(), data.payload());
        assert_eq!(again.data.sync_report()[0].status, Status::Pinned);
        let without = saved.open(&|_| None, 0).unwrap();
        assert_eq!(without.missing, ["q"]);
    }

    #[test]
    fn an_older_or_damaged_session_reads_for_what_it_has() {
        let old = decode(br#"{"v":1,"engine":{},"targets":{"image":{}},"data":[]}"#).unwrap();
        assert_eq!(old.saved.locale, "en");
        let odd = decode(
            br#"{"v":1,"engine":null,"locale":"","sync":[{"binding":"a","status":"new"}],
                "targets":[],"refresh":{"s":{"policy":"never"},"t":{"policy":"x"}},
                "preview":{"q":-1,"r":2},"dataSet":7}"#,
        )
        .unwrap()
        .saved;
        assert!(odd.sync.is_empty());
        assert_eq!(odd.refresh.keys().collect::<Vec<_>>(), ["s"]);
        assert_eq!(odd.preview.keys().collect::<Vec<_>>(), ["r"]);
        assert_eq!(odd.data_set, None);
        assert!(decode(b"{").is_err());
        assert!(decode(b"{}").is_err());
        assert!(decode(br#"{"v":2}"#).err().unwrap().contains("version 2"));
    }
}
