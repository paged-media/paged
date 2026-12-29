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

//! PM-0023 D9 — the one variable writer. A variable binding's value is a
//! custom text variable `paged:<key>` (data ADR 559; InDesign keeps it on
//! save), and the binding is placed as an instance of it in a story. The
//! editor (variables a data engine lowered, handed over through
//! `doc.dataApply`) and `paged data apply` (a variable the recipe resolved)
//! both call it.
//!
//! [`place`] defines each variable — or sets the contents of the one already
//! defined — and inserts an instance where the caller says: at a point in a
//! story (the user's caret, sent in the caret's unit), at the start of a text
//! frame's story, or in a fresh frame on a page, one frame per variable. All
//! of them in one batch, one undo step. [`update`] sets the contents of the
//! variable already defined, which every instance shows.

use paged_canvas::channel::Mutation;
use paged_canvas::element_selection::ElementId;
use paged_canvas::{CanvasModel, PageId};
use paged_mutate::{FieldKind, Value as MutateValue};
use paged_wire::Address;
use serde_json::{json, Value};

/// The prefix of the names of the text variables data bindings own.
pub const NAME_PREFIX: &str = "paged:";
/// The `Self` the engine gives a text variable it creates, before its name
/// (`dTextVariablen<name>`, InDesign's own spelling).
const SELF_PREFIX: &str = "dTextVariablen";
/// A fresh frame for a variable: 160 × 60 pt at the start of the page's
/// content, as the module placed it.
const FRESH: (f32, f32, f32, f32) = (36.0, 36.0, 96.0, 196.0);

/// One variable to place: the binding, the variable's key (its name is
/// `paged:<key>`) and its value (`None` shows the `<key>` token).
#[derive(Debug, Clone, Copy)]
pub struct Variable<'a> {
    pub binding: &'a str,
    pub key: &'a str,
    pub value: Option<&'a str>,
}

/// Where the instances go, best first: a point in `story`, the start of text
/// frame `frame`'s story, fresh frames on `page`.
#[derive(Debug, Clone, Copy, Default)]
pub struct VariableAt<'a> {
    /// The story the instances go in.
    pub story: Option<&'a str>,
    /// The character offset in `story` (0 when not given).
    pub offset: Option<u32>,
    /// The point in `story` in the caret's unit (UTF-8 bytes plus one `\n`
    /// per paragraph boundary), which the engine converts; it replaces
    /// `offset`.
    pub caret: Option<u32>,
    /// A text frame (`Self` or address) whose story takes the instances at
    /// its start.
    pub frame: Option<&'a str>,
    /// The page a fresh frame per variable goes on.
    pub page: Option<&'a str>,
}

/// The contents a variable shows for `value`: the value, or `<key>` for one
/// that did not resolve.
pub fn contents(key: &str, value: Option<&str>) -> String {
    value.map_or_else(|| format!("<{key}>"), str::to_string)
}

/// The text variable named `paged:<key>`, by its address, if the document
/// defines it (an InDesign save may have given it another `Self`).
fn defined(model: &CanvasModel, key: &str) -> Option<Address> {
    model
        .query(&format!("textVariable[name=\"{NAME_PREFIX}{key}\"]"))
        .ok()?
        .into_iter()
        .next()
}

fn id_of(address: &Address) -> String {
    let s = address.to_string();
    s.strip_prefix("textVariable:").unwrap_or(&s).to_string()
}

/// The story of text frame `raw` (`Self` or `textFrame:<id>`).
fn story_of(model: &CanvasModel, raw: &str) -> Result<String, String> {
    let id = match raw.split_once(':') {
        Some(("textFrame", id)) => id,
        Some((kind, _)) => return Err(format!("{raw} is a {kind}, not a text frame")),
        None => raw,
    };
    model
        .scene()
        .spreads
        .iter()
        .flat_map(|p| &p.spread.text_frames)
        .find(|f| f.self_id.as_deref() == Some(id))
        .ok_or_else(|| format!("no text frame {raw} in the document"))?
        .parent_story
        .clone()
        .ok_or_else(|| format!("the text frame {raw} has no story"))
}

fn set_contents(address: Address, text: String) -> Mutation {
    Mutation::Set {
        address,
        path: "textVariableContents".into(),
        value: MutateValue::Text(text),
    }
}

/// Place `items` where `at` says, as one undo step: the report (`placed`:
/// each binding's story, offset, variable and whether it was created), or
/// an error and nothing written. A preview places them in a copy of the
/// document and reports what it would do.
pub fn place(
    model: &mut CanvasModel,
    items: &[Variable<'_>],
    at: VariableAt<'_>,
    preview: bool,
) -> Result<Value, String> {
    if items.is_empty() {
        return Err("no variable to place".into());
    }
    if preview {
        let mut copy = model
            .sandbox()
            .map_err(|e| format!("copy the document: {e:?}"))?;
        let mut report = write(&mut copy, items, at)?;
        report["preview"] = json!(true);
        return Ok(report);
    }
    write(model, items, at)
}

fn write(
    model: &mut CanvasModel,
    items: &[Variable<'_>],
    at: VariableAt<'_>,
) -> Result<Value, String> {
    let story = match (at.story, at.frame, at.page) {
        (Some(s), ..) => Some(s.to_string()),
        (None, Some(f), _) => Some(story_of(model, f)?),
        (None, None, Some(_)) => None,
        (None, None, None) => {
            return Err("name a story, a text frame or a page for the variable".into())
        }
    };
    let page = at.page.filter(|_| story.is_none());
    let offset = if at.story.is_some() {
        at.offset.unwrap_or(0)
    } else {
        0
    };
    let caret = at.caret.filter(|_| at.story.is_some());

    let mut ops = Vec::new();
    let mut seen: Vec<&str> = Vec::new();
    let mut rows = Vec::new();
    for (i, v) in items.iter().enumerate() {
        let target = match (&story, page) {
            (Some(s), _) => s.clone(),
            (None, Some(p)) => {
                ops.push(Mutation::InsertTextFrame {
                    page_id: PageId(p.to_string()),
                    bounds: FRESH,
                });
                ops.push(Mutation::BindCreated {
                    handle: format!("v{i}"),
                });
                format!("$h:v{i}")
            }
            (None, None) => unreachable!("a story or a page is named above"),
        };
        let text = contents(v.key, v.value);
        let (variable_id, created) = match defined(model, v.key) {
            Some(address) => {
                let id = id_of(&address);
                if !seen.contains(&v.key) {
                    ops.push(set_contents(address, text));
                }
                (id, false)
            }
            None => {
                let created = !seen.contains(&v.key);
                if created {
                    ops.push(Mutation::CreateTextVariable {
                        name: format!("{NAME_PREFIX}{}", v.key),
                        contents: Some(text),
                        text_before: None,
                        text_after: None,
                    });
                }
                (format!("{SELF_PREFIX}{NAME_PREFIX}{}", v.key), created)
            }
        };
        seen.push(v.key);
        ops.push(Mutation::InsertField {
            story_id: target.clone(),
            offset,
            field: FieldKind::TextVariable {
                variable_id: variable_id.clone(),
            },
            content_offset: caret,
        });
        rows.push((v, target, variable_id, created));
    }

    let minted = model
        .apply_mutation(&Mutation::Batch { ops, label: None })
        .map_err(|e| format!("the variable batch was refused: {e}"))?
        .minted;
    let placed: Vec<Value> = rows
        .into_iter()
        .enumerate()
        .map(|(i, (v, target, variable, created))| {
            let fresh = minted
                .iter()
                .find(|m| m.handle.as_deref() == Some(&format!("v{i}")));
            let frame = fresh.and_then(|m| match &m.element {
                ElementId::TextFrame(id) => Some(format!("textFrame:{id}")),
                _ => None,
            });
            let story = fresh.and_then(|m| m.story_id.clone()).unwrap_or(target);
            json!({
                "binding": v.binding,
                "key": v.key,
                "story": story,
                "offset": caret.unwrap_or(offset),
                "variable": variable,
                "created": created,
                "frame": frame,
            })
        })
        .collect();
    Ok(json!({
        "placed": placed,
        "at": if at.story.is_some() { "story" } else if at.frame.is_some() { "frame" } else { "page" },
        "page": page,
    }))
}

/// One `<<field>>` span of a story a record dropped on a design replaces
/// (editor ADR 291): `[start, end)` in `story` becomes an instance of the
/// variable `paged:<key>` showing `value`.
#[derive(Debug, Clone, Copy)]
pub struct Span<'a> {
    pub binding: &'a str,
    pub key: &'a str,
    pub value: Option<&'a str>,
    pub story: &'a str,
    pub start: u32,
    pub end: u32,
    /// A `<<@field>>`: an empty inline frame takes its place, for the
    /// binding's picture to be placed in.
    pub picture: bool,
}

/// Replace every span with its variable (a picture's with an inline frame
/// as high as its type), as one undo step: each variable
/// defined once (or its contents set when the document defines it), the
/// spans written back to front per story so that no replacement moves an
/// offset a later one uses. The report (`placed`: each binding's story,
/// offset, variable and whether it was created, or the `frame` made for its
/// picture), or an error and nothing written.
pub fn replace_spans(model: &mut CanvasModel, spans: &[Span<'_>]) -> Result<Value, String> {
    if spans.is_empty() {
        return Err("no span to replace".into());
    }
    if let Some(s) = spans.iter().find(|s| s.end < s.start) {
        return Err(format!(
            "the span of {} in {} ends before it starts",
            s.key, s.story
        ));
    }
    let mut ordered: Vec<&Span> = spans.iter().collect();
    ordered.sort_by(|a, b| a.story.cmp(b.story).then(b.start.cmp(&a.start)));
    let mut ops = Vec::with_capacity(ordered.len() * 3);
    let mut ids: Vec<(&str, String)> = Vec::new();
    let mut rows = Vec::with_capacity(ordered.len());
    for s in ordered {
        if s.picture {
            let at = crate::inline_picture::stand(model, s.story, s.start as usize)
                .ok_or_else(|| format!("{} has no place in {}", s.key, s.story))?;
            let side = crate::inline_picture::type_size(model, s.story, s.start, s.end);
            ops.push(Mutation::DeleteRange {
                story_id: s.story.to_string(),
                start: s.start,
                end: s.end,
                cell: None,
            });
            ops.extend(crate::inline_picture::insert(
                s.story,
                at,
                [side, side],
                &format!("pic{}", rows.len()),
                None,
            ));
            rows.push(json!({
                "binding": s.binding,
                "key": s.key,
                "story": s.story,
                "offset": s.start,
                "frame": format!("pic{}", rows.len()),
            }));
            continue;
        }
        let mut created = false;
        let id = match ids.iter().find(|(k, _)| *k == s.key) {
            Some((_, id)) => id.clone(),
            None => {
                let text = contents(s.key, s.value);
                let (id, fresh) = match defined(model, s.key) {
                    Some(address) => {
                        let id = id_of(&address);
                        ops.push(set_contents(address, text));
                        (id, false)
                    }
                    None => {
                        ops.push(Mutation::CreateTextVariable {
                            name: format!("{NAME_PREFIX}{}", s.key),
                            contents: Some(text),
                            text_before: None,
                            text_after: None,
                        });
                        (format!("{SELF_PREFIX}{NAME_PREFIX}{}", s.key), true)
                    }
                };
                created = fresh;
                ids.push((s.key, id.clone()));
                id
            }
        };
        ops.push(Mutation::DeleteRange {
            story_id: s.story.to_string(),
            start: s.start,
            end: s.end,
            cell: None,
        });
        ops.push(Mutation::InsertField {
            story_id: s.story.to_string(),
            offset: s.start,
            field: FieldKind::TextVariable {
                variable_id: id.clone(),
            },
            content_offset: None,
        });
        rows.push(json!({
            "binding": s.binding,
            "key": s.key,
            "story": s.story,
            "offset": s.start,
            "variable": id,
            "created": created,
        }));
    }
    let made = model
        .apply_mutation(&Mutation::Batch { ops, label: None })
        .map_err(|e| format!("the fields were not placed: {e}"))?
        .minted;
    for row in &mut rows {
        let Some(handle) = row["frame"].as_str() else {
            continue;
        };
        let id = made
            .iter()
            .find(|m| m.handle.as_deref() == Some(handle))
            .map(|m| m.element.raw_id().to_string())
            .ok_or("the picture's frame was not made")?;
        row["frame"] = json!(id);
    }
    Ok(json!({ "placed": rows }))
}

/// Set the contents of the variable `paged:<key>` the document defines:
/// the addresses written (every instance shows the new contents), none when
/// the document defines no such variable, or an error and nothing written.
pub fn update(
    model: &mut CanvasModel,
    key: &str,
    value: Option<&str>,
) -> Result<Vec<String>, String> {
    let Some(address) = defined(model, key) else {
        return Ok(Vec::new());
    };
    let written = address.to_string();
    model
        .apply_mutation(&set_contents(address, contents(key, value)))
        .map_err(|e| format!("{written}: {e}"))?;
    Ok(vec![written])
}

/// One value write of a refresh: the binding's `key` and its new `value`,
/// into the placeholder field at `offset` in `story`, or — for one of our
/// text variables, seen by the module as a field — into the definition
/// `variable` (its `Self`), which every instance shows.
#[derive(Debug, Clone, Copy)]
pub struct ValueWrite<'a> {
    pub key: &'a str,
    pub value: Option<&'a str>,
    pub story: &'a str,
    pub offset: u32,
    pub variable: Option<&'a str>,
}

/// The index of the child a refused batch names: `Mutation::Batch child 3
/// (setFieldValue): … — batch rolled back`, or, for a batch the apply layer
/// runs as one operation, `batch failed at index 3: …`.
pub(crate) fn failed_child(error: &str) -> Option<usize> {
    ["Batch child ", "batch failed at index "]
        .iter()
        .find_map(|marker| {
            let rest = &error[error.find(marker)? + marker.len()..];
            rest.split(|c: char| !c.is_ascii_digit())
                .next()?
                .parse()
                .ok()
        })
}

/// The one mutation that writes `w`: a `Set` of the text variable's contents
/// when it names one, else a `setFieldValue` at its placeholder field.
pub fn value_op(w: &ValueWrite<'_>) -> Result<Mutation, String> {
    match w.variable {
        Some(id) => Address::parse(&format!("textVariable:{id}"))
            .map(|a| set_contents(a, contents(w.key, w.value)))
            .map_err(|e| format!("textVariable:{id}: {e}")),
        None => Ok(Mutation::SetFieldValue {
            story_id: w.story.to_string(),
            offset: w.offset,
            value: w.value.map(str::to_string),
        }),
    }
}

/// Write `writes` (the refresh's changed values) as ONE batch, one undo
/// step: the placeholder fields back to front per story, so a write moves no
/// offset a later one uses, and each text variable's contents once. A write
/// the engine refuses is dropped and the rest written, so one bad field
/// cannot lose the others. The report: `written`, and `skipped` with each
/// refused write and why.
pub fn write_values(model: &mut CanvasModel, writes: &[ValueWrite<'_>]) -> Value {
    // Back to front per story; stories in the order they first appear.
    let mut stories: Vec<&str> = Vec::new();
    for w in writes {
        if !stories.contains(&w.story) {
            stories.push(w.story);
        }
    }
    let mut pending: Vec<ValueWrite<'_>> = Vec::with_capacity(writes.len());
    for s in stories {
        let mut list: Vec<ValueWrite<'_>> =
            writes.iter().filter(|w| w.story == s).copied().collect();
        list.sort_by_key(|w| std::cmp::Reverse(w.offset));
        pending.extend(list);
    }
    let op = value_op;
    let mut skipped = Vec::new();
    let skip = |w: &ValueWrite<'_>, why: String| json!({ "key": w.key, "story": w.story, "offset": w.offset, "error": why });
    let mut ops = Vec::with_capacity(pending.len());
    let mut kept = Vec::with_capacity(pending.len());
    for w in pending {
        match op(&w) {
            Ok(m) => {
                ops.push(m);
                kept.push(w);
            }
            Err(e) => skipped.push(skip(&w, e)),
        }
    }
    while !ops.is_empty() {
        let out = if ops.len() == 1 {
            model.apply_mutation(&ops[0])
        } else {
            model.apply_mutation(&Mutation::Batch {
                ops: ops.clone(),
                label: None,
            })
        };
        let error = match out {
            Ok(_) => break,
            Err(e) => e.to_string(),
        };
        match failed_child(&error).filter(|&i| ops.len() > 1 && i < ops.len()) {
            Some(i) => {
                ops.remove(i);
                let w = kept.remove(i);
                skipped.push(skip(&w, error));
            }
            None => {
                for w in kept.drain(..) {
                    skipped.push(skip(&w, error.clone()));
                }
                ops.clear();
            }
        }
    }
    json!({ "written": kept.len(), "skipped": skipped })
}
