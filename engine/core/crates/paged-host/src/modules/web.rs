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
//! The web module's objects and commands: web frames, the values their
//! templates name and their CSS variables (web ADR 420). What they are and do
//! is `web-render`'s, one answer for the editor and here; what a step of
//! theirs does to the document is `web-file`'s and `crate::web`'s.

mod fields;

use std::sync::LazyLock;

use paged_canvas::channel::{MainToWorkerKind, WorkerToMainKind};
use paged_wire::{ElementId, Mutation, PageId};
use serde_json::{json, Map, Value};
use web_file::objects::{element, hold, set_values, web_frame, Reading};
use web_file::{Inputs, Problem};
use web_render::json::Json;
use web_render::objects::{self, command, plan, Item, Made, Refusal, Step};
use web_render::source::Source;
use web_render::words::say;

use super::fields::FieldKind;
use super::manifest::Manifest;
use super::{failed, refused, Answer, Module, Object, Op, Read};
use crate::DocSession;

static MANIFEST: LazyLock<Manifest> = LazyLock::new(|| {
    let bundle = include_str!(concat!(
        "../../../../../../modules/web/packages/web-bundle/",
        "manifest.json"
    ));
    Manifest::read(bundle, &[])
});

pub(super) struct Web;

/// A frame that grows with its content keeps its height when it is this
/// close to it, in points.
const GROWN: f64 = 0.5;

fn json_of(value: &Value) -> Json {
    serde_json::from_value(value.clone()).unwrap_or(Json::Null)
}

fn value_of(json: &Json) -> Value {
    serde_json::from_str(&json.to_string()).unwrap_or_default()
}

fn refusal(r: Refusal) -> super::HostObjectError {
    refused(r.code, r.reason)
}

/// Run `mutations` as one batch; answers the page item it made last.
fn mutate(doc: &mut DocSession, mutations: Vec<Mutation>) -> Answer<Option<ElementId>> {
    let ops = Mutation::Batch {
        ops: mutations,
        label: None,
    };
    match doc.send(MainToWorkerKind::Mutate(ops)).map_err(failed)? {
        WorkerToMainKind::MutationApplied { created_id, .. } => Ok(created_id),
        WorkerToMainKind::MutationFailed { error } => Err(failed(error)),
        other => Err(failed(format!("the engine answered {other:?}"))),
    }
}

/// The steps that make a frame at `bounds` on the page `page` and have it
/// hold `source`, whose container part is written here.
fn insertion(
    doc: &mut DocSession,
    page: String,
    bounds: [f64; 4],
    source: &Source,
) -> Answer<[Mutation; 2]> {
    let created = ElementId::Rectangle("$created".into());
    let (label, part) = hold(source, created);
    doc.write_web_parts(part).map_err(failed)?;
    let [top, left, bottom, right] = bounds.map(|n| n as f32);
    let insert = Mutation::InsertFrame {
        page_id: PageId(page),
        bounds: (top, left, bottom, right),
    };
    Ok([insert, label])
}

/// Have the page item `item` hold `source`.
fn holding(doc: &mut DocSession, item: &Item, source: &Source) -> Answer<Mutation> {
    let frame = element(item).ok_or_else(|| failed(format!("{} is no frame", item.address())))?;
    let (label, part) = hold(source, frame);
    doc.write_web_parts(part).map_err(failed)?;
    Ok(label)
}

fn messages(problems: Vec<Problem>) -> Vec<String> {
    problems.into_iter().map(|p| p.message).collect()
}

/// Lay the frame `item` out by itself and show it; a frame that grows with
/// its content takes its height.
fn render(doc: &mut DocSession, item: &Item) -> Answer<Value> {
    let model = doc.model().map_err(failed)?;
    let web = web_frame(model, &item.id).ok_or_else(|| failed("its HTML cannot be read"))?;
    let bounds = model.element_geometry(std::slice::from_ref(&web.id));
    let bounds = bounds.first().map(|g| g.bounds).unwrap_or_default();
    let drawn = Inputs::alone(model, &web).draw();
    let mut said = messages(drawn.problems);
    let grown = drawn.frames.first().and_then(|f| f.grown);
    if let Some(height) = grown.filter(|h| (h - f64::from(bounds[2] - bounds[0])).abs() > GROWN) {
        let [top, left, _, right] = bounds;
        let resize = Mutation::ResizeFrame {
            frame_id: item.id.clone(),
            bounds: (top, left, top + height as f32, right),
        };
        if let Err(e) = mutate(doc, vec![resize]) {
            let why = format!("({})", e.reason);
            said.push(say("web.render.growRefused", &[("why", &why)]));
        }
    }
    let rendered = !drawn.frames.is_empty();
    said.extend(show(doc, std::slice::from_ref(&item.id))?);
    Ok(json!({ "rendered": rendered, "submitted": rendered, "diagnostics": said }))
}

/// Lay the flow of `item` out over its frames and show them.
fn render_flow(doc: &mut DocSession, item: &Item) -> Answer<Value> {
    let model = doc.model().map_err(failed)?;
    let web = web_frame(model, &item.id).ok_or_else(|| failed("its HTML cannot be read"))?;
    let drawn = Inputs::of(model, &[web]).draw();
    let frames: Vec<String> = drawn.frames.into_iter().map(|f| f.frame).collect();
    let mut said = messages(drawn.problems);
    let overset = drawn.overset.then(|| said.pop()).flatten();
    said.extend(show(doc, &frames)?);
    let answer = json!({
        "rendered": !frames.is_empty(),
        "submitted": frames.len(),
        "overset": overset.is_some(),
        "diagnostics": said.into_iter().chain(overset).collect::<Vec<_>>(),
    });
    Ok(answer)
}

/// Have the pages show the document's web frames; answers the faces the text
/// in `frames` lacks.
fn show(doc: &mut DocSession, frames: &[String]) -> Answer<Vec<String>> {
    doc.show_web_frames().map_err(failed)?;
    let model = doc.model().map_err(failed)?;
    let mut said = Vec::new();
    for face in frames
        .iter()
        .flat_map(|f| model.scene_layer_font_fallbacks(f))
    {
        let message = say("web.resources.missingFont", &[("face", &face)]);
        if !said.contains(&message) {
            said.push(message);
        }
    }
    Ok(said)
}

/// Make page items of the content of `item` and of its flow.
fn bake(doc: &mut DocSession, item: &Item) -> Answer<Value> {
    let (baked, problems) = match doc.bake_web(&item.id) {
        Ok(done) => done.ok_or_else(|| failed("its HTML cannot be read"))?,
        Err(e) => {
            let why = say("web.bake.refused", &[("reason", &e.to_string())]);
            return Ok(json!({ "baked": false, "created": 0, "diagnostics": [why] }));
        }
    };
    let mut said = messages(problems);
    let total: usize = baked.left_out.values().sum();
    if total > 0 {
        let kinds = baked.left_out.iter().map(|(kind, n)| format!("{kind}:{n}"));
        let detail = format!("({})", kinds.collect::<Vec<_>>().join(", "));
        let of = [
            ("created", baked.items.to_string()),
            ("total", total.to_string()),
            ("detail", detail),
        ];
        let of: Vec<(&str, &str)> = of.iter().map(|(k, v)| (*k, v.as_str())).collect();
        said.push(say("web.bake.deferred", &of));
    }
    Ok(json!({ "baked": baked.items > 0, "created": baked.items, "diagnostics": said }))
}

impl Module for Web {
    fn manifest(&self) -> &'static Manifest {
        &MANIFEST
    }

    fn editor_only(&self) -> &'static [(&'static str, &'static str)] {
        &[("openWebSource", "it opens the editor's Web source panel")]
    }

    fn get(&self, doc: &mut DocSession, object: &Object, path: &str) -> Answer<Read> {
        let reading = Reading(doc.model().map_err(failed)?);
        let held = objects::get(&reading, &object.kind, &object.id, path).map_err(refusal)?;
        Ok(held.map_or(Read::Absent, |json| Read::Value(value_of(&json))))
    }

    fn list(&self, doc: &mut DocSession, kind: &str, within: Option<&str>) -> Answer<Vec<String>> {
        let reading = Reading(doc.model().map_err(failed)?);
        Ok(objects::list(&reading, kind, within))
    }

    fn host_of(&self, _: &mut DocSession, object: &Object) -> Option<String> {
        objects::host_of(&object.kind, &object.id)
    }

    fn write(&self, doc: &mut DocSession, ops: &[Op]) -> Answer<Vec<String>> {
        let ops: Vec<_> = ops.iter().map(web_op).collect();
        let reading = Reading(doc.model().map_err(failed)?);
        let plan = plan(&reading, &ops).map_err(failed)?;
        let mut created = Vec::new();
        for made in plan.frames {
            match made {
                Made::Gone(item) => {
                    let gone = Mutation::DeleteFrame {
                        frame_id: item.id,
                        with_story: false,
                    };
                    mutate(doc, vec![gone])?;
                }
                Made::Frame {
                    page,
                    bounds,
                    source,
                } => {
                    let ops = insertion(doc, page, bounds, &source)?;
                    let id = mutate(doc, ops.into())?.ok_or_else(|| failed(NO_FRAME))?;
                    created.push(objects::address("webFrame", id.raw_id()));
                }
            }
        }
        let mut rest = Vec::new();
        for (item, source) in &plan.sources {
            rest.push(holding(doc, item, source)?);
        }
        if let Some(values) = &plan.values {
            rest.push(set_values(doc.model().map_err(failed)?, values));
        }
        if !rest.is_empty() {
            mutate(doc, rest)?;
        }
        Ok(created)
    }

    fn fields(&self) -> &'static [FieldKind] {
        fields::FIELDS
    }

    fn invoke(&self, doc: &mut DocSession, name: &str, args: Map<String, Value>) -> Answer<Value> {
        let args = json_of(&Value::Object(args));
        let reading = Reading(doc.model().map_err(failed)?);
        let run = command(&reading, name, &args).map_err(refusal)?;
        let mut answer = match run.step {
            Step::Nothing => json!({}),
            Step::Insert {
                page,
                bounds,
                source,
            } => {
                let mut at = [0.0; 4];
                for (at, n) in at.iter_mut().zip(&bounds) {
                    *at = n.as_f64().unwrap_or_default();
                }
                let ops = insertion(doc, page, at, &source)?;
                let id = mutate(doc, ops.into())?.ok_or_else(|| failed(NO_FRAME))?;
                let made = objects::address("webFrame", id.raw_id());
                json!({ "webFrame": made, "frame": id.to_address() })
            }
            Step::Hold { item, source } => {
                let label = holding(doc, &item, &source)?;
                mutate(doc, vec![label])?;
                json!({})
            }
            Step::Render(item) => render(doc, &item)?,
            Step::RenderFlow(item) => render_flow(doc, &item)?,
            Step::Bake { item, .. } => bake(doc, &item)?,
        };
        if let (Some(answer), Value::Object(more)) = (answer.as_object_mut(), value_of(&run.answer))
        {
            answer.extend(more);
        }
        Ok(answer)
    }
}

const NO_FRAME: &str = "the document created no frame";

fn web_op(op: &Op) -> objects::Op {
    use objects::Op as WebOp;
    match op.clone() {
        Op::Set {
            object: Object { kind, id },
            path,
            value,
        } => WebOp::Set {
            kind,
            id,
            path,
            value: json_of(&value),
        },
        Op::Create {
            kind,
            within,
            props,
            ..
        } => WebOp::Create {
            kind,
            within,
            props: props.iter().map(|(k, v)| (k.clone(), json_of(v))).collect(),
        },
        Op::Delete {
            object: Object { kind, id },
        } => WebOp::Delete { kind, id },
    }
}
