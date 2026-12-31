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

//! Where recipes are kept, in the format of the draw module: a label of the
//! document names each library by its content and holds its text while that
//! has room, so undo and redo carry it. A library the label cannot hold is a
//! part of the container, named by content. The part `<library>.json` is a
//! copy for readers that know only that; it says which state it copies.

use paged_wire::Mutation;
use serde_json::{json, Map, Value};

use crate::model::CanvasModel;

/// The module whose label and folder hold the recipes.
pub(super) const MODULE: &str = "media.paged.draw";

/// The label key, on the document and on an item.
pub(super) const LABEL: &str = "x-paged:media.paged.draw";

/// The most characters of JSON the label may have with a library's text in
/// it. A label holds 64 KiB, and items of other modules share the document.
const INLINE: usize = 48 * 1024;

/// One library.
#[derive(Clone, Copy, Debug)]
pub(super) struct Library {
    pub name: &'static str,
    pub version: u64,
    /// The key its records are under.
    pub list: &'static str,
}

/// The name a library's text gives it.
pub(super) fn content_name(text: &str) -> String {
    let bytes: Vec<u8> = text.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let [a, b] = [paged_pixel::FNV1A_32_OFFSET, 0x9dc5_811c]
        .map(|seed| paged_pixel::fnv1a_32_update(seed, &bytes));
    format!("{a:08x}{b:08x}")
}

/// JSON in ASCII: a label is an XML attribute that is read back byte by byte.
pub(super) fn ascii(value: &Value) -> String {
    let mut out = String::new();
    for unit in value.to_string().encode_utf16() {
        match char::from_u32(u32::from(unit)).filter(char::is_ascii) {
            Some(c) => out.push(c),
            None => out.push_str(&format!("\\u{unit:04x}")),
        }
    }
    out
}

/// The path of a part of the draw module.
pub(in crate::model::vector_ops) fn part(name: &str) -> String {
    format!("{}{MODULE}/{name}", idml_export::PAGED_PREFIX)
}

fn content_part(library: &str, hash: &str) -> String {
    part(&format!("recipes/{library}/{hash}.json"))
}

/// A record of a label or of a library, by its key.
pub(in crate::model::vector_ops) fn at<'a>(value: &'a Value, path: &[&str]) -> Option<&'a Value> {
    path.iter().try_fold(value, |v, key| v.get(key))
}

impl CanvasModel {
    fn recipe_label(&self) -> Value {
        let mut labels = self.scene.designmap.labels.iter();
        labels
            .find(|(key, _)| key == LABEL)
            .and_then(|(_, text)| serde_json::from_str(text).ok())
            .filter(Value::is_object)
            .unwrap_or_else(|| json!({ "v": 1, "data": {} }))
    }

    /// A part as the operations before this one left it.
    pub(in crate::model::vector_ops) fn recipe_part(&self, path: &str) -> Option<String> {
        let pending = self.pending_parts.borrow();
        let written = pending.iter().flatten().rev().find(|(p, _)| p == path);
        let bytes = match written {
            Some((_, bytes)) => bytes.clone(),
            None => self.get_paged_part(path)?,
        };
        let text = String::from_utf8_lossy(&bytes).into_owned();
        (!text.is_empty()).then_some(text)
    }

    /// The text of a library as the document has it now; none when there is
    /// no such library, an error when it is lost.
    pub(super) fn library_text(&self, of: Library) -> Result<Option<String>, String> {
        let label = self.recipe_label();
        let entry = at(&label, &["data", "recipes", of.name]);
        let hash = entry.and_then(|e| e.get("h")).and_then(Value::as_str);
        if let Some(copy) = self.recipe_part(&part(&format!("{}.json", of.name))) {
            let parsed: Option<Value> = serde_json::from_str(&copy).ok();
            let base = parsed.as_ref().and_then(|v| v.get("_base")?.as_str());
            // A copy that says nothing was written by a build without the
            // label, or by hand: it is the newer one.
            if base.is_none() || base == hash {
                return Ok(Some(copy));
            }
        }
        let Some(hash) = hash else {
            let before = part(&format!("recipes/{}/origin.json", of.name));
            return Ok(self.recipe_part(&before));
        };
        let inline = entry.and_then(|e| e.get("inline")?.as_str());
        self.recipe_part(&content_part(of.name, hash))
            .or_else(|| inline.map(str::to_string))
            .map(Some)
            .ok_or_else(|| unreadable(of, "gone"))
    }

    /// A library, without records when the document has none. An error when it
    /// cannot be read: writing over it would lose what it holds.
    pub(super) fn library(&self, of: Library) -> Result<Value, String> {
        let empty = || json!({ "v": of.version, of.list: [] });
        let Some(text) = self.library_text(of)? else {
            return Ok(empty());
        };
        let parsed: Option<Value> = serde_json::from_str(&text).ok();
        let Some(Value::Object(mut library)) = parsed else {
            return Err(unreadable(of, "damaged"));
        };
        library.remove("_base");
        match library.get("v").map(Value::as_u64) {
            Some(None) => return Err(unreadable(of, "damaged")),
            Some(Some(v)) if v > of.version => return Err(unreadable(of, "newer")),
            _ => {}
        }
        library.insert("v".into(), of.version.into());
        if !library.get(of.list).is_some_and(Value::is_array) {
            library.insert(of.list.into(), json!([]));
        }
        Ok(Value::Object(library))
    }

    /// The operation that makes `library` the document's. Its parts are
    /// written when the step has landed.
    pub(super) fn store_library(&self, of: Library, library: &Value) -> Result<Mutation, String> {
        let text = pretty(library);
        let hash = content_name(&text);
        let mut label = self.recipe_label();
        let before: Map<String, Value> = at(&label, &["data", "recipes"])
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        if !before.contains_key(of.name) {
            let was = self.library_text(of)?.unwrap_or_default();
            self.write_later(part(&format!("recipes/{}/origin.json", of.name)), was);
        }

        // The library just written has the first claim on the room.
        let others = before.iter().filter(|(name, _)| *name != of.name);
        let mut full: Vec<(&str, &str, Option<&str>)> = others
            .filter_map(|(name, e)| {
                let inline = e.get("inline").and_then(Value::as_str);
                Some((name.as_str(), e.get("h")?.as_str()?, inline))
            })
            .collect();
        full.sort();
        full.insert(0, (of.name, &hash, Some(&text)));

        let mut entries: Map<String, Value> = full
            .iter()
            .map(|(name, h, _)| (name.to_string(), json!({ "h": h })))
            .collect();
        for (name, h, inline) in &full {
            let Some(inline) = inline else { continue };
            let bare = entries.insert(name.to_string(), json!({ "h": h, "inline": inline }));
            label["data"]["recipes"] = Value::Object(entries.clone());
            if ascii(&label).len() > INLINE {
                entries.extend(bare.map(|bare| (name.to_string(), bare)));
                self.write_later(content_part(name, h), inline.to_string());
            }
        }
        label["data"]["recipes"] = Value::Object(entries);

        let mut copy = library.clone();
        copy["_base"] = hash.into();
        self.write_later(part(&format!("{}.json", of.name)), pretty(&copy));
        Ok(Mutation::SetDocumentMetadata {
            key: LABEL.to_string(),
            value: Some(ascii(&label)),
            caller: Some(MODULE.to_string()),
        })
    }

    pub(in crate::model::vector_ops) fn write_later(&self, path: String, text: String) {
        if let Some(parts) = self.pending_parts.borrow_mut().as_mut() {
            parts.push((path, text.into_bytes()));
        }
    }
}

pub(super) fn pretty(value: &Value) -> String {
    format!("{value:#}\n")
}

fn unreadable(of: Library, why: &str) -> String {
    format!(
        "the recipe library cannot be read ({}.json: {why})",
        of.name
    )
}
