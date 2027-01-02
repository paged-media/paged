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

//! What the editor's bundle asks of this crate without laying anything out:
//! the source model, the template pass, the sanitiser, the scans of a
//! source's CSS and the bake planner, by name with JSON arguments. The small
//! `web_source` wasm (built without the layout engine) exports [`answer`],
//! and `@paged-media/web-model` gives each call its type (web ADR 418).

use serde::Serialize;

use crate::bake;
use crate::css_vars;
use crate::flow_syntax;
use crate::import_html::{html_file, source_from_html};
use crate::inputs;
use crate::json::{object, string, Json};
use crate::lint;
use crate::objects;
use crate::sanitize::{refused_attribute, sanitize_html, scan_tag_attributes, TagAttribute};
use crate::sheet::Sheet;
use crate::source::{
    compose_document, content_hash, document_envelope, has_no_legacy_part,
    normalize_document_values, normalize_flow, normalize_overflow, normalize_vars,
    normalize_viewport_width, source_ref, Media, Source, SourceRef, Stored, Vars, FIRST_LAYOUT,
};
use crate::starters;
use crate::template;

/// The answer to `call` as JSON text; `args` is a JSON array. `Err` for a
/// call of another name or arguments that are no such array, which only a
/// bundle of other sources can send.
pub fn answer(call: &str, args: &str) -> Result<String, String> {
    if let Some(planned) = planner(call, args) {
        return planned;
    }
    let args = match Json::parse(args) {
        Some(Json::Arr(args)) => args,
        _ => return Err(format!("{call}: the arguments are no JSON array")),
    };
    let arg = |i: usize| args.get(i).unwrap_or(&Json::Null);
    let text = |i: usize| arg(i).as_str().unwrap_or("");
    let vars = |i: usize| normalize_vars(Some(arg(i))).unwrap_or_default();
    let out = match call {
        "overflow" => string(normalize_overflow(Some(arg(0))).as_str()),
        "viewportWidth" => normalize_viewport_width(Some(arg(0))).map_or(Json::Null, Json::Num),
        "vars" => normalize_vars(Some(arg(0))).map_or(Json::Null, pairs),
        "flow" => flow_json(&with_flow(arg(0))),
        "hash" => string(content_hash(text(0))),
        "envelope" => Source::from_data(arg(0)).map_or(Json::Null, |s| s.envelope()),
        "store" => Source::from_data(arg(0)).map_or(Json::Null, |s| stored(s.store())),
        "partPath" => SourceRef::from_json(arg(0)).map_or(Json::Null, |r| string(r.part_path())),
        "ref" => source_ref(arg(0)).map_or(Json::Null, |r| reference(&r)),
        "noLegacyPart" => Json::Bool(has_no_legacy_part(arg(0))),
        "fromEnvelope" => Source::from_envelope(arg(0)).map_or(Json::Null, |s| s.to_json()),
        "fromPart" => SourceRef::from_json(arg(1))
            .and_then(|r| Source::from_part(text(0), &r))
            .map_or(Json::Null, |s| s.to_json()),
        "flowGroups" => flow_groups(arg(0), text(1), text(2)),
        "compose" => {
            let media = match text(2) {
                "screen" => Media::Screen,
                _ => Media::Print,
            };
            let first = arg(5).as_f64() == Some(1.0);
            let head = format!("{}{}", text(4), if first { FIRST_LAYOUT } else { "" });
            string(compose_document(text(0), text(1), media, text(3), &head))
        }
        "template" => {
            let (output, diagnostics) = template::apply(text(0), &vars(1));
            object([
                ("output", string(output)),
                ("diagnostics", of(&diagnostics)?),
            ])
        }
        "render" => {
            let source = Source::from_data(arg(0)).unwrap_or_default();
            let r = template::render(&source, &vars(1));
            object([
                ("html", string(r.html)),
                ("css", string(r.css)),
                ("diagnostics", of(&r.diagnostics)?),
                ("applied", Json::Bool(r.applied)),
            ])
        }
        "boundNames" => of(&template::bound_names(text(0), text(1)))?,
        "sanitize" => {
            let (html, removed) = sanitize_html(text(0));
            object([("html", string(html)), ("removed", of(&removed)?)])
        }
        "attributes" => attributes(text(0)),
        "refused" => {
            refused_attribute(text(0), text(1), text(2)).map_or(Json::Null, |r| string(r.as_str()))
        }
        "importHtml" => {
            let (source, removed) = source_from_html(text(0));
            object([("source", source.to_json()), ("removed", of(&removed)?)])
        }
        "exportHtml" => string(html_file(text(0), text(1), text(2))),
        "sheet" => {
            let sheet = Sheet::of(text(0));
            let points = |v: &[f32]| {
                let v = v.iter().map(|v| Json::Num(f64::from(*v)));
                Json::Arr(v.collect())
            };
            object([
                ("size", points(&sheet.size)),
                ("margin", Json::Num(f64::from(sheet.margin))),
                ("frame", points(&sheet.frame())),
            ])
        }
        "flows" => of(&flow_syntax::named_flows(text(0), text(1)))?,
        "flowSelector" => flow_syntax::flow_selector(text(0), text(1)).map_or(Json::Null, string),
        "flowFindings" => of(&lint::flow_findings(text(0)))?,
        "htmlFindings" => of(&lint::html_findings(text(0)))?,
        "cssVars" => css_var_rows(text(0))?,
        "isCssVarName" => Json::Bool(css_vars::is_css_var_name(text(0))),
        "cssVarProblem" => css_vars::css_var_problem(text(0)).map_or(Json::Null, string),
        "setCssVar" => match css_vars::set_css_var(text(0), text(1), text(2)) {
            Ok(css) => object([("css", string(css))]),
            Err(why) => object([("refused", string(why))]),
        },
        "starter" => starters::starter().to_json(),
        "templates" => of(&starters::TEMPLATES)?,
        "families" => of(&inputs::families_used(text(0)))?,
        "styles" => of(&inputs::styles_used(text(0)))?,
        "faces" => of(&inputs::font_faces(text(0), text(1)))?,
        "faceStyle" => {
            inputs::face_style(arg(0).as_str(), arg(1).as_str()).map_or(Json::Null, string)
        }
        "resources" => of(&inputs::resource_urls(text(0)))?,
        "relativePath" => inputs::relative_path(text(0), text(1)).map_or(Json::Null, string),
        "isWebFrame" => Json::Bool(objects::is_web_frame(arg(0))),
        "documentValues" => pairs(normalize_document_values(Some(arg(0)))),
        "documentEnvelope" => document_envelope(Some(arg(0)), &vars(1)),
        "thread" => {
            let mut source = with_flow(arg(0));
            let to = objects::Item {
                kind: text(2).to_string(),
                id: text(3).to_string(),
            };
            let changed = objects::with_recipient(&mut source, text(1), &to, text(4));
            changed_flow(changed, &source)
        }
        "unthread" => {
            let mut source = with_flow(arg(0));
            let changed = objects::without_recipient(&mut source, text(1));
            changed_flow(changed, &source)
        }
        _ => {
            return match objects::answer(call, &args) {
                Some(out) => Ok(out.to_string()),
                None => Err(format!("{call}: no such call")),
            }
        }
    };
    Ok(out.to_string())
}

/// The calls of the bake planner, which carry whole layers: read once, as
/// what they are.
fn planner(call: &str, args: &str) -> Option<Result<String, String>> {
    fn read<T: serde::de::DeserializeOwned>(args: &str) -> Result<T, String> {
        serde_json::from_str(args).map_err(|e| e.to_string())
    }
    fn write(v: &impl Serialize) -> Result<String, String> {
        serde_json::to_string(v).map_err(|e| e.to_string())
    }
    Some(match call {
        "bakePlan" => read(args).and_then(|(layer, advances, effects)| {
            let advances: Vec<f32> = advances;
            let effects: Option<_> = effects;
            write(&bake::plan(&layer, &advances, &effects.unwrap_or_default()))
        }),
        "bakeBatch" => read(args).and_then(|(placed, existing)| {
            let placed: Vec<bake::Placed> = placed;
            write(&bake::batch(&placed, &existing))
        }),
        _ => return None,
    })
}

/// A serialisable value as JSON.
fn of(value: &impl Serialize) -> Result<Json, String> {
    let text = serde_json::to_string(value).map_err(|e| e.to_string())?;
    Json::parse(&text).ok_or_else(|| "no JSON".to_string())
}

fn reference(r: &SourceRef) -> Json {
    object([("hash", string(&r.hash)), ("bytes", Json::Num(r.bytes))])
}

fn stored(s: Stored) -> Json {
    match s.part {
        None => object([("kind", string("inline")), ("label", s.label)]),
        Some((r, text)) => object([
            ("kind", string("part")),
            ("label", s.label),
            ("ref", reference(&r)),
            ("partText", string(text)),
        ]),
    }
}

fn pairs(vars: Vars) -> Json {
    Json::Obj(vars.into_iter().map(|(k, v)| (k, string(v))).collect())
}

/// A source with the flow chain `flow` and nothing else.
fn with_flow(flow: &Json) -> Source {
    Source {
        flow: normalize_flow(Some(flow)),
        ..Source::default()
    }
}

fn flow_json(source: &Source) -> Json {
    source.to_json().get("flow").cloned().unwrap_or(Json::Null)
}

/// The chain an edit leaves, where it changed it.
fn changed_flow(changed: bool, source: &Source) -> Json {
    match changed {
        true => object([("flow", flow_json(source))]),
        false => Json::Null,
    }
}

fn flow_groups(source: &Json, kind: &str, id: &str) -> Json {
    let source = with_flow(source.get("flow").unwrap_or(&Json::Null));
    let frame =
        |(kind, id): &(String, String)| object([("kind", string(kind)), ("id", string(id))]);
    let groups = source.flow_groups(kind, id);
    let groups = groups.iter().map(|g| {
        object([
            ("name", string(&g.name)),
            ("frames", Json::Arr(g.frames.iter().map(frame).collect())),
        ])
    });
    Json::Arr(groups.collect())
}

/// The place of each byte of `text` in UTF-16 units, as JavaScript counts
/// them.
fn utf16_places(text: &str) -> impl Fn(usize) -> Json {
    let mut units = vec![0usize; text.len() + 1];
    let mut n = 0;
    for (at, c) in text.char_indices() {
        units[at..at + c.len_utf8()].fill(n);
        n += c.len_utf16();
    }
    units[text.len()] = n;
    move |at| Json::Num(units[at] as f64)
}

/// The custom properties of `css`.
fn css_var_rows(css: &str) -> Result<Json, String> {
    let place = utf16_places(css);
    let rows = css_vars::css_vars(css).into_iter().map(|v| {
        Ok(object([
            ("name", string(v.name)),
            ("value", string(v.value)),
            ("start", place(v.start)),
            ("end", place(v.end)),
            ("important", Json::Bool(v.important)),
            ("context", of(&v.context)?),
        ]))
    });
    Ok(Json::Arr(rows.collect::<Result<_, String>>()?))
}

/// The attributes of `html`.
fn attributes(html: &str) -> Json {
    let place = utf16_places(html);
    let one = |a: &TagAttribute| {
        let (from, to) = match a.value {
            Some((from, to)) => (place(from), place(to)),
            None => (Json::Num(-1.0), Json::Num(-1.0)),
        };
        object([
            ("tag", string(&a.tag)),
            ("name", string(&a.name)),
            ("start", place(a.start)),
            ("end", place(a.end)),
            ("valueStart", from),
            ("valueEnd", to),
            (
                "quote",
                string(a.quote.map(String::from).unwrap_or_default()),
            ),
        ])
    };
    Json::Arr(scan_tag_attributes(html).iter().map(one).collect())
}

/// [`answer`] for JavaScript; what it refuses is thrown.
#[cfg(all(target_arch = "wasm32", not(feature = "blitz")))]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn web_source(call: &str, args: &str) -> Result<String, wasm_bindgen::JsError> {
    answer(call, args).map_err(|e| wasm_bindgen::JsError::new(&e))
}

/// The container a font file's bytes name, from its first ones.
#[cfg(all(target_arch = "wasm32", not(feature = "blitz")))]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn font_format(bytes: &[u8]) -> Option<String> {
    inputs::font_format(bytes).map(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn says(call: &str, args: &str, want: &str) {
        assert_eq!(answer(call, args).as_deref(), Ok(want), "{call} {args}");
    }

    #[test]
    fn a_call_answers_what_the_bundle_reads() {
        says("overflow", r#"["shrink"]"#, r#""shrink""#);
        says("viewportWidth", "[-1]", "null");
        says(
            "vars",
            r#"[{"a":1.5,"b":[],"c":"d"}]"#,
            r#"{"a":"1.5","c":"d"}"#,
        );
        says(
            "flow",
            r#"[{"recipients":[{"kind":"rectangle","id":"u1","flow":"side"},{"id":"u2"}]}]"#,
            r#"{"recipients":[{"kind":"rectangle","id":"u1","flow":"side"}]}"#,
        );
        says(
            "fromEnvelope",
            r#"[{"v":1,"data":{"html":"<p>","css":"","layout":2}}]"#,
            r#"{"html":"<p>","css":"","options":{"media":"print","overflow":"clip"}}"#,
        );
        says(
            "fromEnvelope",
            r#"[{"v":1,"data":{"html":"<p>","css":""}}]"#,
            r#"{"html":"<p>","css":"","options":{"media":"print","overflow":"clip"},"layout":1}"#,
        );
        says("fromEnvelope", "[null]", "null");
        says(
            "flowGroups",
            r#"[{"flow":{"recipients":[{"kind":"rectangle","id":"u2"}]}},"rectangle","u1"]"#,
            r#"[{"name":"","frames":[{"kind":"rectangle","id":"u1"},{"kind":"rectangle","id":"u2"}]}]"#,
        );
        says(
            "attributes",
            r#"["é<a href='x' b>"]"#,
            r#"[{"tag":"a","name":"href","start":4,"end":12,"valueStart":10,"valueEnd":11,"quote":"'"},{"tag":"a","name":"b","start":13,"end":14,"valueStart":-1,"valueEnd":-1,"quote":""}]"#,
        );
        says(
            "refused",
            r#"["a","href","javascript:x"]"#,
            r#""javascript""#,
        );
        says("boundNames", r#"["{{doc.title}}",""]"#, r#"["doc.title"]"#);
        says(
            "sheet",
            r#"["@page { size: 2in 4in }"]"#,
            r#"{"size":[144,288],"margin":36,"frame":[36,36,252,108]}"#,
        );
        says("flowSelector", r#"["p{flow-into:a}","b"]"#, "null");
        assert!(answer("nope", "[]").is_err());
        assert!(answer("hash", "{}").is_err());
    }

    #[test]
    fn a_large_source_is_stored_in_a_part_it_is_read_from() {
        let html = "x".repeat(70_000);
        let source = format!(r#"[{{"html":"{html}","css":""}}]"#);
        let stored = Json::parse(&answer("store", &source).expect("stored")).expect("json");
        assert_eq!(stored.get("kind").and_then(Json::as_str), Some("part"));
        let (text, r) = (stored.get("partText"), stored.get("ref"));
        let args = Json::Arr(vec![text.cloned().expect("text"), r.cloned().expect("ref")]);
        let back = answer("fromPart", &args.to_string()).expect("read");
        assert!(back.contains(&html));
        let label = Json::Arr(vec![stored.get("label").cloned().expect("label")]);
        let named = answer("ref", &label.to_string()).expect("ref");
        assert_eq!(named, r.expect("ref").to_string());
    }
}
