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

//! Engine ADR 1502 — the container parts a copied item names go with the
//! copy, so a paste into another document finds them: the file of a movie
//! or a sound, and the sources a module keeps for its frame.
//!
//! The engine does not know a module's parts, but it reads where the module
//! names them: in the frame's own label (`x-paged:<module>`). A string in
//! that label names a part of the module's folder (`paged/<module>/…`) when
//! it is the part's path, in the folder or in full, or when it is the
//! part's file name without its extension and a content hash. A JSON part
//! so named may name further ones by the same rule (a picture session's
//! record names its buffers). A part nothing names this way is the
//! document's, not the frame's, and stays behind.
//!
//! A paste never replaces a part of the document it lands in. One whose
//! path is there with other bytes goes under a name made of its content,
//! and the copy's label (or its medium) names that one instead.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use paged_scene::snippet::{ItemSnippet, SnippetPart};
use serde_json::Value;

use super::*;

/// The prefix of a module's label key.
const LABEL_PREFIX: &str = "x-paged:";

/// The most bytes of parts one copy carries: a copy is a JSON string that
/// crosses to the clipboard and back. A part over it is named without its
/// bytes.
const PARTS_MAX: usize = 64 << 20;

/// The largest JSON part read for the parts it names.
const NAMING_PART_MAX: usize = 4 << 20;

/// A module's folder in the container, from its label key.
fn folder_of(label_key: &str) -> Option<String> {
    let module = label_key.strip_prefix(LABEL_PREFIX)?;
    (!module.is_empty() && !module.contains('/') && module != "core")
        .then(|| format!("{}{module}/", idml_export::PAGED_PREFIX))
}

/// A part's file name without its extension.
fn stem_of(path: &str) -> &str {
    let name = path.rsplit('/').next().unwrap_or(path);
    name.rsplit_once('.').map_or(name, |(stem, _)| stem)
}

/// Is `name` the kind a module gives by content: a hash in hexadecimal?
fn is_content_hash(name: &str) -> bool {
    name.len() >= 8 && name.bytes().all(|b| b.is_ascii_hexdigit())
}

/// A container path a paste may write: in a folder, without an empty or a
/// relative segment.
fn is_plain_path(path: &str) -> bool {
    path.split('/')
        .all(|s| !s.is_empty() && s != "." && s != "..")
}

/// The parts of one folder, to look names up in.
struct Folder {
    prefix: String,
    paths: BTreeSet<String>,
    by_hash: HashMap<String, Vec<String>>,
}

impl Folder {
    fn new(prefix: String, paths: impl IntoIterator<Item = String>) -> Self {
        let paths: BTreeSet<String> = paths
            .into_iter()
            .filter(|p| p.starts_with(&prefix) && is_plain_path(p))
            .collect();
        let mut by_hash: HashMap<String, Vec<String>> = HashMap::new();
        for path in &paths {
            let stem = stem_of(path);
            if is_content_hash(stem) {
                by_hash
                    .entry(stem.to_string())
                    .or_default()
                    .push(path.clone());
            }
        }
        Folder {
            prefix,
            paths,
            by_hash,
        }
    }

    /// The parts the string `value` names.
    fn named(&self, value: &str) -> Vec<String> {
        if value.is_empty() || value.len() > 1024 {
            return Vec::new();
        }
        let full = if value.starts_with(&self.prefix) {
            value.to_string()
        } else {
            format!("{}{value}", self.prefix)
        };
        if self.paths.contains(&full) {
            return vec![full];
        }
        self.by_hash.get(value).cloned().unwrap_or_default()
    }
}

/// Every string in `value`, its object keys left out.
fn strings<'v>(value: &'v Value, out: &mut Vec<&'v str>) {
    match value {
        Value::String(s) => out.push(s),
        Value::Array(items) => items.iter().for_each(|v| strings(v, out)),
        Value::Object(map) => map.values().for_each(|v| strings(v, out)),
        _ => {}
    }
}

fn each_string(value: &mut Value, change: &mut impl FnMut(&mut String)) {
    match value {
        Value::String(s) => change(s),
        Value::Array(items) => items.iter_mut().for_each(|v| each_string(v, change)),
        Value::Object(map) => map.values_mut().for_each(|v| each_string(v, change)),
        _ => {}
    }
}

/// The container path of the medium of each copied frame that has one in
/// the container.
fn media_paths(snippet: &ItemSnippet) -> impl Iterator<Item = &String> {
    snippet
        .spread
        .rectangles
        .iter()
        .filter_map(|r| match r.media.as_ref().map(|m| &m.source) {
            Some(paged_model::media::MediaSource::Part { path }) => Some(path),
            _ => None,
        })
}

/// The parts the copied items name, by path, read through `held` (the
/// container's paths under a folder) and `read` (a part's bytes).
fn parts_named(
    snippet: &ItemSnippet,
    held: impl Fn(&str) -> Vec<String>,
    read: impl Fn(&str) -> Option<Vec<u8>>,
) -> BTreeMap<String, Vec<u8>> {
    let mut found: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut folders: HashMap<String, Folder> = HashMap::new();
    for labels in snippet.spread.labels.values() {
        for (key, text) in labels {
            let Some(prefix) = folder_of(key) else {
                continue;
            };
            let Ok(label) = serde_json::from_str::<Value>(text) else {
                continue;
            };
            let folder = folders
                .entry(prefix.clone())
                .or_insert_with(|| Folder::new(prefix.clone(), held(&prefix)));
            let mut values = vec![label];
            while let Some(value) = values.pop() {
                let mut named = Vec::new();
                strings(&value, &mut named);
                for path in named.into_iter().flat_map(|s| folder.named(s)) {
                    if found.contains_key(&path) {
                        continue;
                    }
                    let Some(bytes) = read(&path) else {
                        continue;
                    };
                    if path.ends_with(".json") && bytes.len() <= NAMING_PART_MAX {
                        values.extend(serde_json::from_slice::<Value>(&bytes).ok());
                    }
                    found.insert(path, bytes);
                }
            }
        }
    }
    for path in media_paths(snippet) {
        if path.starts_with(paged_model::media::MEDIA_PART_PREFIX) && is_plain_path(path) {
            if let Some(bytes) = read(path) {
                found.insert(path.clone(), bytes);
            }
        }
    }
    found
}

impl CanvasModel {
    /// Engine ADR 1505 — does an item of the document name the part at
    /// `path`: one on a page, on a parent page or in a symbol, by the rule a
    /// copy follows, or as its medium?
    pub(super) fn item_names_part(&self, path: &str) -> bool {
        let stem = stem_of(path);
        let by_hash = is_content_hash(stem);
        self.scene
            .spreads
            .iter()
            .map(|p| &p.spread)
            .chain(self.scene.master_spreads.values().map(|m| &m.spread))
            .chain(self.scene.symbols.iter().map(|s| &s.items))
            .any(|spread| {
                let in_label = spread.labels.values().flatten().any(|(key, text)| {
                    // Most labels name another part: parse only what can match.
                    if !text.contains(stem) {
                        return false;
                    }
                    let Some(prefix) = folder_of(key) else {
                        return false;
                    };
                    let Some(near) = path.strip_prefix(&prefix) else {
                        return false;
                    };
                    let Ok(label) = serde_json::from_str::<Value>(text) else {
                        // An unreadable label may name anything of its module.
                        return true;
                    };
                    let mut named = Vec::new();
                    strings(&label, &mut named);
                    named
                        .into_iter()
                        .any(|s| s == near || s == path || (by_hash && s == stem))
                });
                in_label
                    || spread.rectangles.iter().any(|r| {
                        matches!(
                            r.media.as_ref().map(|m| &m.source),
                            Some(paged_model::media::MediaSource::Part { path: p }) if p == path
                        )
                    })
            })
    }

    /// The parts a copy of `snippet`'s items carries.
    pub(super) fn parts_of_copy(&self, snippet: &ItemSnippet) -> Vec<SnippetPart> {
        let mut room = PARTS_MAX;
        parts_named(
            snippet,
            |prefix| self.list_paged_parts(prefix),
            |path| self.get_paged_part(path),
        )
        .into_iter()
        .map(|(path, bytes)| {
            let fits = bytes.len() <= room;
            if fits {
                room -= bytes.len();
            }
            SnippetPart {
                path,
                bytes: fits.then(|| bytes.into()),
            }
        })
        .collect()
    }

    /// The parts of `snippet` a paste puts into this document, each with
    /// the path it takes here. Only those its own items name: a clipboard
    /// is another page's text as often as ours.
    fn parts_to_paste(&self, snippet: &ItemSnippet) -> Vec<(String, String, Vec<u8>)> {
        let carried: BTreeMap<&str, &bytes::Bytes> = snippet
            .parts
            .iter()
            .filter_map(|p| Some((p.path.as_str(), p.bytes.as_ref()?)))
            .collect();
        parts_named(
            snippet,
            |prefix| {
                carried
                    .keys()
                    .filter(|p| p.starts_with(prefix))
                    .map(|p| p.to_string())
                    .collect()
            },
            |path| carried.get(path).map(|b| b.to_vec()),
        )
        .into_iter()
        .map(|(path, bytes)| {
            let taken = self.get_paged_part(&path).is_some_and(|here| here != bytes);
            let to = if taken {
                by_content(&path, &bytes)
            } else {
                path.clone()
            };
            (path, to, bytes)
        })
        .collect()
    }

    /// Make the copied items name the parts as this document holds them.
    pub(super) fn name_pasted_parts(&self, snippet: &mut ItemSnippet) {
        let moved: Vec<(String, String)> = self
            .parts_to_paste(snippet)
            .into_iter()
            .filter(|(from, to, _)| from != to)
            .map(|(from, to, _)| (from, to))
            .collect();
        if moved.is_empty() {
            return;
        }
        for labels in snippet.spread.labels.values_mut() {
            for (key, text) in labels {
                let Some(prefix) = folder_of(key) else {
                    continue;
                };
                let Ok(mut label) = serde_json::from_str::<Value>(text) else {
                    continue;
                };
                let mut changed = false;
                each_string(&mut label, &mut |s| {
                    for (from, to) in moved.iter().filter(|(f, _)| f.starts_with(&prefix)) {
                        let (near, near_to) = (&from[prefix.len()..], &to[prefix.len()..]);
                        let next = if s == from {
                            to.as_str()
                        } else if s == near {
                            near_to
                        } else if s == stem_of(from) && is_content_hash(s) {
                            stem_of(to)
                        } else {
                            continue;
                        };
                        *s = next.to_string();
                        changed = true;
                        return;
                    }
                });
                if changed {
                    *text = label.to_string();
                }
            }
        }
        for r in &mut snippet.spread.rectangles {
            if let Some(paged_model::media::MediaSource::Part { path }) =
                r.media.as_mut().map(|m| &mut m.source)
            {
                if let Some((_, to)) = moved.iter().find(|(from, _)| from == path) {
                    *path = to.clone();
                }
            }
        }
    }

    /// Put the parts of every paste in `mutation`, which has landed, into
    /// the container. Whether the document carries new faces after it (engine
    /// ADR 1535): text on any page may be set in them.
    pub(super) fn take_pasted_parts(&mut self, mutation: &Mutation) -> bool {
        match mutation {
            Mutation::Batch { ops, .. } => {
                let mut faces = false;
                for op in ops {
                    faces |= self.take_pasted_parts(op);
                }
                faces
            }
            Mutation::PasteElements { snippet, .. } => {
                let Ok(parsed) = paged_mutate::parse_snippet(snippet) else {
                    return false;
                };
                if parsed.parts.is_empty() {
                    return false;
                }
                for (_, to, bytes) in self.parts_to_paste(&parsed) {
                    if self.get_paged_part(&to).is_some() {
                        continue;
                    }
                    if let Err(why) = self.set_paged_part(to, bytes) {
                        tracing::warn!("a pasted item's part was not kept: {why}");
                    }
                }
                self.take_pasted_faces(&parsed)
            }
            _ => false,
        }
    }

    /// Engine ADR 1535 — carry the faces `snippet` came with that the
    /// document has none of its own for. Whether there were any.
    fn take_pasted_faces(&mut self, snippet: &ItemSnippet) -> bool {
        use paged_store::fonts::carried_faces;
        let part = |path: &str| {
            let of = snippet.parts.iter().find(|p| p.path == path)?;
            of.bytes.clone()
        };
        let mut faces = carried_faces(|path| self.get_paged_part(path).map(Into::into));
        let had = faces.len();
        for face in carried_faces(part) {
            let same = |f: &paged_store::fonts::CarriedFace| {
                f.family == face.family && f.style == face.style
            };
            if !faces.iter().any(same) {
                faces.push(face);
            }
        }
        if faces.len() == had {
            return false;
        }
        match self.carry_fonts(&faces) {
            Ok(moved) => !moved.is_empty(),
            Err(why) => {
                tracing::warn!("the faces of the pasted items were not kept: {why:?}");
                false
            }
        }
    }
}

/// `path` under a name its content gives it, in the same folder.
fn by_content(path: &str, bytes: &[u8]) -> String {
    let (folder, name) = path.rsplit_once('/').unwrap_or(("", path));
    let ext = name.rsplit_once('.').map_or("", |(_, ext)| ext);
    let name = paged_store::content_name(bytes);
    if ext.is_empty() {
        format!("{folder}/{name}")
    } else {
        format!("{folder}/{name}.{ext}")
    }
}
