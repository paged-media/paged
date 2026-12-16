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

//! PM-0023 D9 — a binding's content as a data engine lowered it, written on
//! the document's model by the engine's own writer for its kind, with no
//! host: how a plug-in writes what its data engine resolved
//! (`doc.dataApply({ lowered })`). `paged data apply` reaches the same
//! writers from the recipe. The kinds move here one by one; a kind not yet
//! here is refused by name.

use data_lower::{LoweredBarcode, LoweredTable};
use paged_canvas::preview::PreviewSnapshot;
use paged_canvas::{CanvasModel, PageId};
use serde_json::{json, Map, Value};

/// Write `lowered` (`{ kind, binding, … }`): the writer's report, or an error
/// and nothing written.
///
/// - `barcode`: `{ binding, barcode, frame?, page?, stamp? }`, the symbol
///   [`crate::barcode::barcode`] draws into frame `frame` (its `Self`), or
///   with no frame at the start of `page`; `stamp` holds the caller's keys
///   for the modules' labels.
/// - `image`: `{ binding, frame, uri, fit? }`, the picture at `uri` (a link
///   the host's resolver serves) [`crate::image::image`] places in the
///   graphic frame `frame` with the IDML fit `fit`.
/// - `table`: `{ binding, table, frame?, tableId?, page?, stamp? }`, the
///   table [`crate::table::table`] places in text frame `frame`, else in the
///   frame an earlier run labelled, else in a fresh frame on `page`;
///   `tableId` names the table an earlier run placed there.
/// - `variable`: `{ binding, variable, key?, story?, offset?, caret?, frame?,
///   page? }`, or several as `variables: [{ binding, variable, key? }]`: the
///   text variables `paged:<key>` (`key` defaults to the binding)
///   [`crate::variable::place`] defines and puts an instance of at offset
///   `offset` or caret point `caret` in `story`, else at the start of text
///   frame `frame`'s story, else in a fresh frame per variable on `page`; a
///   variable's `text` is its value, `hidden` shows its `<key>` token.
/// - `fieldValues`: `{ writes: [{ key, value, story, offset, variable? }] }`,
///   a refresh's changed values [`crate::variable::write_values`] writes
///   into the placeholder fields at `offset` in `story`, or into the text
///   variable `variable`, in one batch: `{ written, skipped }`.
/// - `variableSpans`: `{ spans: [{ binding?, key, value, story, start, end }] }`,
///   the `<<field>>` spans a record dropped on a design replaces, which
///   [`crate::variable::replace_spans`] writes as instances of their
///   variables in one batch: `{ placed }`.
/// - `properties`: `{ applies: [{ binding, property }], hosts? }`, the
///   property bindings (visibility ones as their `elementVisible` property)
///   of one apply as the data engine resolved them, which
///   [`crate::property::write`] writes in one batch; `hosts` maps a binding
///   whose target is the element carrying it in its label to that element's
///   selector: `{ applied, undoSteps, written, skipped, rows }`.
/// - `rule`: `{ result, target }`, a formatting rule the data engine
///   evaluated (`result`: `{ fires, total, apply }`) that
///   [`crate::rule::write`] writes on `target`: `{ kind: "tableColumn",
///   storyId, tableId?, tableIndex?, col, headerRows? }`, `{ kind:
///   "storyRange", storyId, start, end }` or `{ kind: "storyParagraphs",
///   storyId, firstParagraph? }`: `{ outcome, reason?, style, fired, of,
///   applied, targets }`.
/// - `dataSet`: `{ applies, targets, hosts?, fit? }`, a data set's rows as
///   the data engine's `apply_data_set` answers them, with where each lands
///   (`targets`: `{ fields: { variable: { storyId, offset, variable? } },
///   frames: { variable: frame }, elements: { variable: element } }`), which
///   [`crate::data_set::write`] writes in one batch, as the `properties`
///   kind reports.
///
/// - `several`: `{ parts: [lowered, …] }`, the contents of several bindings,
///   each written by its kind's writer in the order given, as one undo
///   step: `{ parts: [report, …] }`. A part that is refused refuses them
///   all and leaves the document as it was.
///
/// With `docLabel: { key, value }` the document label the caller's session
/// names (the editor's `x-paged:<plugin>` label, editor ADR 291) is set after
/// the write, in the same undo step, so that an undo takes both back; a
/// write that changed nothing carries no label. The report's `label` says
/// `written` or `refused` (the write stays).
pub fn write_lowered(model: &mut CanvasModel, lowered: &Value) -> Result<Value, String> {
    with_doc_label(model, lowered.get("docLabel"), |m| write_kind(m, lowered))
}

/// What [`write_lowered`] would leave, read off a copy of the document it
/// writes instead (engine ADR 1382): `{ preview: true, report, overset,
/// oversetBefore, pages, snapshot? }`, `report` the writer's own and
/// `snapshot` (`{ pageId, widthPx, heightPx, png }`, the PNG in base64) the
/// page `page` drawn `width_px` wide, when one is asked for and is there.
/// The document is untouched; a refused write is an error.
pub fn preview_lowered(
    model: &CanvasModel,
    lowered: &Value,
    page: Option<(&str, u32)>,
) -> Result<Value, String> {
    let snapshot = page.map(|(id, width_px)| PreviewSnapshot {
        page_id: PageId(id.to_string()),
        target_width_px: width_px.max(1),
    });
    let mut report = Value::Null;
    let seen = model.preview_write(&[], None, snapshot.as_ref(), |copy| {
        report = write_kind(copy, lowered)?;
        Ok(())
    });
    if let Some(why) = seen.refused {
        return Err(why);
    }
    let mut out = json!({
        "preview": true,
        "report": report,
        "overset": seen.overset,
        "oversetBefore": seen.overset_before,
        "pages": seen.pages,
    });
    if let Some(drawn) = seen.snapshot {
        out["snapshot"] = json!({
            "pageId": drawn.page_id,
            "widthPx": drawn.width_px,
            "heightPx": drawn.height_px,
            "png": drawn.png_base64(),
        });
    }
    Ok(out)
}

/// Run `write` on `model`, then set the document label `label` (`{ key,
/// value }`, the caller's session's) in the same undo step, so that an
/// undo takes both back: `dataApply`'s `lowered.docLabel`, `dataCompose`'s
/// `docLabel`. A write that changed nothing carries no label; the report's
/// `label` says `written` or `refused` (the write stays).
pub fn with_doc_label(
    model: &mut CanvasModel,
    label: Option<&Value>,
    write: impl FnOnce(&mut CanvasModel) -> Result<Value, String>,
) -> Result<Value, String> {
    let mark = model.last_applied_seq();
    let mut report = write(model)?;
    let Some(label) = label.and_then(Value::as_object) else {
        return Ok(report);
    };
    if model.last_applied_seq() == mark {
        return Ok(report);
    }
    let key = label
        .get("key")
        .and_then(Value::as_str)
        .ok_or("the document label names its key")?;
    let set = paged_canvas::channel::Mutation::SetDocumentMetadata {
        key: key.to_string(),
        value: label
            .get("value")
            .and_then(Value::as_str)
            .map(str::to_string),
        caller: None,
    };
    let outcome = match model.apply_mutation(&set) {
        Ok(_) => {
            model.group_undo_runs_since(mark, |_| true);
            "written"
        }
        Err(_) => "refused",
    };
    if let Some(r) = report.as_object_mut() {
        r.insert("label".into(), Value::from(outcome));
    }
    Ok(report)
}

/// The writer of `lowered`'s kind.
fn write_kind(model: &mut CanvasModel, lowered: &Value) -> Result<Value, String> {
    let text = |k: &str| lowered[k].as_str().filter(|s| !s.is_empty());
    match lowered["kind"].as_str() {
        Some("variable") => return variables(model, lowered),
        Some("fieldValues") => return field_values(model, lowered),
        Some("variableSpans") => return variable_spans(model, lowered),
        Some("properties") => return properties(model, lowered),
        Some("rule") => return rule(model, lowered),
        Some("dataSet") => return data_set(model, lowered),
        Some("several") => return several(model, lowered),
        _ => {}
    }
    let binding = text("binding").ok_or("name the binding the content is lowered for")?;
    match lowered["kind"].as_str() {
        Some("barcode") => {
            let symbol: LoweredBarcode = serde_json::from_value(lowered["barcode"].clone())
                .map_err(|e| format!("the lowered barcode: {e}"))?;
            let stamp: Map<String, Value> =
                lowered["stamp"].as_object().cloned().unwrap_or_default();
            crate::barcode::barcode(
                model,
                binding,
                text("frame"),
                text("page"),
                &symbol,
                &stamp,
                false,
            )
        }
        Some("image") => crate::image::image(
            model,
            binding,
            text("frame").ok_or("name the graphic frame the picture goes in")?,
            crate::image::Picture::Link(text("uri").ok_or("name the picture's uri")?),
            text("fit"),
            false,
        ),
        Some("table") => {
            let table: LoweredTable = serde_json::from_value(lowered["table"].clone())
                .map_err(|e| format!("the lowered table: {e}"))?;
            let stamp: Map<String, Value> =
                lowered["stamp"].as_object().cloned().unwrap_or_default();
            crate::table::table(
                model,
                binding,
                &table,
                crate::table::TableAt {
                    frame: text("frame"),
                    table_id: text("tableId"),
                    page: text("page"),
                },
                &stamp,
                false,
            )
        }
        Some(other) => Err(format!(
            "a lowered {other} is written by the module's writer yet, not by the engine"
        )),
        None => Err("name the lowered content's kind".into()),
    }
}

/// The `several` kind: each part by its kind's writer, one undo step.
fn several(model: &mut CanvasModel, lowered: &Value) -> Result<Value, String> {
    let parts = lowered["parts"]
        .as_array()
        .filter(|p| !p.is_empty())
        .ok_or("name the contents to write (parts)")?;
    let mark = model.last_applied_seq();
    let written: Result<Vec<Value>, String> = parts.iter().map(|p| write_kind(model, p)).collect();
    if model.last_applied_seq() != mark {
        model.group_undo_runs_since(mark, |_| true);
        if written.is_err() {
            model.undo();
        }
    }
    Ok(json!({ "parts": written? }))
}

/// The `fieldValues` kind: a refresh's value writes, in one batch.
fn field_values(model: &mut CanvasModel, lowered: &Value) -> Result<Value, String> {
    let list = lowered["writes"]
        .as_array()
        .ok_or("name the field values to write (writes)")?;
    let mut writes = Vec::with_capacity(list.len());
    for w in list {
        let key = w["key"].as_str().ok_or("a field value names its key")?;
        let story = w["story"].as_str().ok_or("a field value names its story")?;
        let offset = w["offset"]
            .as_u64()
            .and_then(|n| u32::try_from(n).ok())
            .ok_or("a field value names its offset")?;
        writes.push(crate::variable::ValueWrite {
            key,
            value: w["value"].as_str(),
            story,
            offset,
            variable: w["variable"].as_str().filter(|s| !s.is_empty()),
        });
    }
    Ok(crate::variable::write_values(model, &writes))
}

/// The `variableSpans` kind: the `<<field>>` spans a record dropped on a
/// design replaces with its variables, in one batch.
fn variable_spans(model: &mut CanvasModel, lowered: &Value) -> Result<Value, String> {
    let list = lowered["spans"]
        .as_array()
        .ok_or("name the spans to replace (spans)")?;
    let num = |w: &Value, k: &str| w[k].as_u64().and_then(|n| u32::try_from(n).ok());
    let mut spans = Vec::with_capacity(list.len());
    for w in list {
        let key = w["key"].as_str().ok_or("a span names its key")?;
        let story = w["story"].as_str().ok_or("a span names its story")?;
        let (Some(start), Some(end)) = (num(w, "start"), num(w, "end")) else {
            return Err(format!("the span of {key} names no range (start, end)"));
        };
        spans.push(crate::variable::Span {
            binding: w["binding"].as_str().unwrap_or(key),
            key,
            value: w["value"].as_str(),
            story,
            start,
            end,
            picture: w["picture"].as_bool().unwrap_or(false),
        });
    }
    crate::variable::replace_spans(model, &spans)
}

/// One property binding's lowering for an apply, as the data engine's
/// `resolve_properties_at` answers it.
#[derive(serde::Deserialize)]
struct PropertyApply {
    binding: String,
    property: data_lower::LoweredProperty,
}

/// The `properties` kind: one apply's property bindings, in one batch.
fn properties(model: &mut CanvasModel, lowered: &Value) -> Result<Value, String> {
    let applies: Vec<PropertyApply> = serde_json::from_value(lowered["applies"].clone())
        .map_err(|e| format!("the lowered properties (applies): {e}"))?;
    if applies.is_empty() {
        return Err("no property to write".into());
    }
    let hosts = lowered["hosts"].as_object();
    let writes: Vec<crate::property::PropertyWrite> = applies
        .iter()
        .map(|a| crate::property::PropertyWrite {
            binding: &a.binding,
            property: &a.property,
            host: hosts
                .and_then(|h| h.get(&a.binding))
                .and_then(Value::as_str),
        })
        .collect();
    Ok(crate::property::write(model, &writes).to_json())
}

/// One row of a data set, as the data engine's `apply_data_set` answers it.
#[derive(serde::Deserialize)]
struct DataSetRow {
    variable: String,
    kind: String,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    href: Option<String>,
    #[serde(default)]
    visible: Option<bool>,
    #[serde(default)]
    property: Option<data_lower::LoweredProperty>,
    applicable: bool,
    #[serde(default)]
    note: Option<String>,
}

/// The `dataSet` kind: a data set's rows, in one batch.
fn data_set(model: &mut CanvasModel, lowered: &Value) -> Result<Value, String> {
    let rows: Vec<DataSetRow> = serde_json::from_value(lowered["applies"].clone())
        .map_err(|e| format!("the data set's rows (applies): {e}"))?;
    if rows.is_empty() {
        return Err("no data set row to apply".into());
    }
    let targets = &lowered["targets"];
    let at = |group: &str, variable: &str| targets[group].get(variable).filter(|v| !v.is_null());
    fn text(v: &Value) -> Option<&str> {
        v.as_str().filter(|s| !s.is_empty())
    }
    let mut list = Vec::with_capacity(rows.len());
    for r in &rows {
        let variable = r.variable.as_str();
        if !r.applicable {
            list.push(crate::data_set::Row::Skipped {
                variable,
                kind: &r.kind,
                reason: r.note.clone().unwrap_or_else(|| "not applicable".into()),
            });
            continue;
        }
        list.push(match (r.kind.as_str(), &r.property) {
            ("text", _) => {
                let field = match at("fields", variable) {
                    Some(f) => {
                        let story =
                            f["storyId"]
                                .as_str()
                                .filter(|s| !s.is_empty())
                                .ok_or_else(|| {
                                    format!("the field of {variable} names no story (storyId)")
                                })?;
                        let offset = f["offset"]
                            .as_u64()
                            .and_then(|n| u32::try_from(n).ok())
                            .ok_or_else(|| format!("the field of {variable} names no offset"))?;
                        Some(crate::data_set::FieldAt {
                            story,
                            offset,
                            variable: text(&f["variable"]),
                        })
                    }
                    None => None,
                };
                crate::data_set::Row::Text {
                    variable,
                    text: r.text.as_deref(),
                    field,
                }
            }
            ("image", _) => crate::data_set::Row::Image {
                variable,
                href: r.href.as_deref(),
                frame: at("frames", variable).and_then(text),
            },
            ("visibility", _) => crate::data_set::Row::Visibility {
                variable,
                visible: r.visible,
                element: at("elements", variable).and_then(text),
            },
            ("property", Some(property)) => crate::data_set::Row::Property {
                variable,
                property,
                host: lowered["hosts"].get(variable).and_then(text),
            },
            ("property", None) => crate::data_set::Row::Skipped {
                variable,
                kind: "property",
                reason: "no property write was captured for it".into(),
            },
            ("graphData", _) => crate::data_set::Row::Skipped {
                variable,
                kind: "graphData",
                reason: "graph-data variables are carried through the library, never applied"
                    .into(),
            },
            (kind, _) => crate::data_set::Row::Skipped {
                variable,
                kind,
                reason: format!("a {kind} row is not one a data set applies"),
            },
        });
    }
    Ok(crate::data_set::write(model, &list, text(&lowered["fit"])).to_json())
}

/// A rule as the data engine's `evaluate_rule` answers it.
#[derive(serde::Deserialize)]
struct EvaluatedRule {
    fires: Vec<usize>,
    total: usize,
    apply: data_core::StyleAction,
}

/// The `rule` kind: an evaluated rule's style on its target, in one batch.
fn rule(model: &mut CanvasModel, lowered: &Value) -> Result<Value, String> {
    let result: EvaluatedRule = serde_json::from_value(lowered["result"].clone())
        .map_err(|e| format!("the evaluated rule (result): {e}"))?;
    let t = &lowered["target"];
    let story = t["storyId"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or("name the rule's story (target.storyId)")?;
    let num = |k: &str| t[k].as_u64().and_then(|n| u32::try_from(n).ok());
    let target = match t["kind"].as_str() {
        Some("storyRange") => match (num("start"), num("end")) {
            (Some(start), Some(end)) => crate::rule::RuleTarget::StoryRange { story, start, end },
            _ => return Err("the rule's story range is incomplete".into()),
        },
        Some("storyParagraphs") => crate::rule::RuleTarget::StoryParagraphs {
            story,
            first: num("firstParagraph").unwrap_or(0),
        },
        Some("tableColumn") => crate::rule::RuleTarget::TableColumn {
            story,
            table: t["tableId"].as_str().filter(|s| !s.is_empty()),
            index: num("tableIndex").unwrap_or(0),
            col: num("col").ok_or("the rule's target names no column")?,
            header: num("headerRows").unwrap_or(0),
        },
        _ => {
            return Err(
                "name the rule's target (tableColumn, storyRange or storyParagraphs)".into(),
            )
        }
    };
    let rule = crate::rule::Rule {
        fires: &result.fires,
        total: result.total,
        apply: &result.apply,
    };
    Ok(crate::rule::write(model, &rule, &target)?.to_json(&rule))
}

/// The `variable` kind: one variable or several, placed in one batch.
fn variables(model: &mut CanvasModel, lowered: &Value) -> Result<Value, String> {
    let text = |v: &Value, k: &str| v[k].as_str().filter(|s| !s.is_empty()).map(str::to_string);
    let entries: Vec<&Value> = match lowered["variables"].as_array() {
        Some(list) => list.iter().collect(),
        None => vec![lowered],
    };
    let mut owned = Vec::with_capacity(entries.len());
    for e in entries {
        let binding = text(e, "binding").ok_or("name the binding the variable is lowered for")?;
        let v = &e["variable"];
        if !v.is_object() {
            return Err(format!("the lowered variable of {binding} is missing"));
        }
        let value = if v["hidden"].as_bool() == Some(true) {
            None
        } else {
            v["text"].as_str().map(str::to_string)
        };
        let key = text(e, "key").unwrap_or_else(|| binding.clone());
        owned.push((binding, key, value));
    }
    let items: Vec<crate::variable::Variable<'_>> = owned
        .iter()
        .map(|(binding, key, value)| crate::variable::Variable {
            binding,
            key,
            value: value.as_deref(),
        })
        .collect();
    let number = |k: &str| lowered[k].as_u64().and_then(|n| u32::try_from(n).ok());
    let name = |k: &str| lowered[k].as_str().filter(|s| !s.is_empty());
    let at = crate::variable::VariableAt {
        story: name("story"),
        offset: number("offset"),
        caret: number("caret"),
        frame: name("frame"),
        page: name("page"),
    };
    crate::variable::place(model, &items, at, false)
}
