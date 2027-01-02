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

//! What a web frame is made of: its HTML and CSS, its options, its template
//! variables and its flow chain, and where the document keeps them.
//!
//! The source is one JSON envelope under the module's metadata key
//! ([`LABEL_KEY`]) on the frame. One that is too large for a label (the
//! engine caps a value at 64 KiB) stands in a content-addressed container
//! part ([`SourceRef::part_path`]) and the label points at it, so the label,
//! which undo restores, always names the live source. The editor's bundle
//! and the native host read and write it here and nowhere else.

use paged_fmt::json::js_number;

use crate::js;
use crate::json::{in_js_order, object, string, Json};

/// The metadata key a web frame's source stands under.
pub const LABEL_KEY: &str = "x-paged:media.paged.web";
/// The version of the envelope.
const VERSION: f64 = 1.0;
/// The largest envelope kept in the label, in UTF-8 bytes. Under the
/// engine's 64 KiB, so a host that writes the envelope a little differently
/// never meets the cap.
pub const LABEL_INLINE_MAX_BYTES: usize = 60 * 1024;
/// The rules a threaded source is laid out by, written into every envelope.
/// An envelope without the number has the first ones: text beside a block
/// stayed in the frame it began in (ADR 421). It keeps them until its source
/// is written again, so that a page people have does not change by being
/// opened.
const LAYOUT: f64 = 2.0;
/// What a composed document says for a source with the first rules
/// (`flow.rs` asks for it).
pub const FIRST_LAYOUT: &str = "<meta name=\"paged-layout\" content=\"1\">";
/// The widest viewport width an envelope may name.
const MAX_VIEWPORT_WIDTH: f64 = 10000.0;

/// The versions of the engine that lays a web frame out, written into every
/// envelope. They are `engine/core/Cargo.lock`'s (`tests/engine_pin.rs`).
pub const ENGINE_PIN: [(&str, &str); 3] = [
    ("blitz", "0.3.0-alpha.6"),
    ("stylo", "0.18.0"),
    ("anyrender", "0.11.1"),
];

/// The CSS media a frame renders under.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Media {
    #[default]
    Print,
    Screen,
}

impl Media {
    pub fn as_str(self) -> &'static str {
        match self {
            Media::Print => "print",
            Media::Screen => "screen",
        }
    }
}

/// What happens to content taller than its frame.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
pub enum Overflow {
    /// Cut at the frame's edge.
    #[default]
    Clip,
    /// Scaled down until it fits.
    Shrink,
    /// The frame takes the content's height.
    Grow,
    /// Continued in the frames of the flow chain.
    Thread,
}

impl Overflow {
    /// The policy `name` names; anything else clips.
    pub fn from_name(name: &str) -> Overflow {
        match name {
            "shrink" => Overflow::Shrink,
            "grow" => Overflow::Grow,
            "thread" => Overflow::Thread,
            _ => Overflow::Clip,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Overflow::Clip => "clip",
            Overflow::Shrink => "shrink",
            Overflow::Grow => "grow",
            Overflow::Thread => "thread",
        }
    }
}

/// Template variables, in the order they were written.
pub type Vars = Vec<(String, String)>;

/// A page item a flow continues in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Recipient {
    pub kind: String,
    pub id: String,
    /// The named CSS flow it takes; none for the primary one.
    pub flow: Option<String>,
}

/// One flow of a source and the frames it runs through, in order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FlowGroup {
    /// `""` for the primary flow, whose first frame is the web frame.
    pub name: String,
    /// `(kind, id)`.
    pub frames: Vec<(String, String)>,
}

/// A web frame's source.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Source {
    pub html: String,
    pub css: String,
    pub media: Media,
    pub overflow: Overflow,
    /// Kept from older documents; nothing lays out at it.
    pub viewport_width: Option<f64>,
    /// `None`: the template pass is off.
    pub vars: Option<Vars>,
    pub flow: Option<Vec<Recipient>>,
    /// Laid out by the first rules ([`LAYOUT`]).
    pub first_layout: bool,
}

/// Where a source stands that is too large for a label.
#[derive(Debug, Clone, PartialEq)]
pub struct SourceRef {
    /// [`content_hash`] of the part's text.
    pub hash: String,
    /// The text's length in UTF-8 bytes.
    pub bytes: f64,
}

impl SourceRef {
    /// The reference a label's `ref` is; none for anything malformed.
    pub fn from_json(reference: &Json) -> Option<SourceRef> {
        let hash = reference.get("hash")?.as_str()?;
        let hex = |b: u8| b.is_ascii_digit() || (b'a'..=b'f').contains(&b);
        if hash.len() != 16 || !hash.bytes().all(hex) {
            return None;
        }
        let bytes = reference.get("bytes")?.as_f64()?;
        (bytes.is_finite() && bytes >= 0.0).then(|| SourceRef {
            hash: hash.to_string(),
            bytes,
        })
    }

    /// The part's path within the module's parts.
    pub fn part_path(&self) -> String {
        format!("sources/{}.json", self.hash)
    }
}

/// A source as it is stored: the label, and the part it points at, if any.
#[derive(Debug, Clone, PartialEq)]
pub struct Stored {
    pub label: Json,
    /// `(reference, text)`.
    pub part: Option<(SourceRef, String)>,
}

/// A policy from an envelope; anything but a known name clips.
pub fn normalize_overflow(value: Option<&Json>) -> Overflow {
    Overflow::from_name(value.and_then(Json::as_str).unwrap_or(""))
}

/// A viewport width from an envelope; anything but a positive number is
/// none.
pub fn normalize_viewport_width(value: Option<&Json>) -> Option<f64> {
    let w = js::round(value?.as_f64().filter(|v| v.is_finite())?);
    (w >= 1.0).then_some(w.min(MAX_VIEWPORT_WIDTH))
}

/// Template variables from an envelope: strings, and numbers as text.
pub fn normalize_vars(value: Option<&Json>) -> Option<Vars> {
    let Some(Json::Obj(members)) = value else {
        return None;
    };
    Some(
        members
            .iter()
            .filter_map(|(k, v)| match v {
                Json::Str(s) => Some((k.clone(), s.clone())),
                Json::Num(n) if n.is_finite() => Some((k.clone(), js_number(*n))),
                _ => None,
            })
            .collect(),
    )
}

/// Where a document older than its metadata keeps its values.
pub const DOCUMENT_VALUES_PART: &str = "web/document-values.json";

/// The document's own values, which a template names `doc.<key>`: from the
/// module's envelope in the document's metadata, else from the older part.
pub fn document_values(envelope: Option<&str>, part: impl FnOnce() -> Option<Vec<u8>>) -> Vars {
    let values = match envelope.map(Json::parse) {
        Some(envelope) => envelope.and_then(|e| e.get("data")?.get("documentValues").cloned()),
        None => part().and_then(|b| Json::parse(&String::from_utf8_lossy(&b))),
    };
    normalize_document_values(values.as_ref())
}

/// The values of a document from where they are stored: those a template can
/// name.
pub fn normalize_document_values(value: Option<&Json>) -> Vars {
    let mut values = normalize_vars(value).unwrap_or_default();
    values.retain(|(key, _)| crate::template::is_name(key));
    values
}

/// The module's envelope in the document's metadata with `values` as the
/// document's own; what else it holds stays.
pub fn document_envelope(current: Option<&Json>, values: &Vars) -> Json {
    let put = |members: &mut Vec<(String, Json)>, key: &str, value: Json| match members
        .iter_mut()
        .find(|(k, _)| k == key)
    {
        Some((_, held)) => *held = value,
        None => members.push((key.to_string(), value)),
    };
    let members = |value: Option<&Json>| match value {
        Some(Json::Obj(members)) => members.clone(),
        _ => Vec::new(),
    };
    let mut out = members(current);
    let mut data = members(current.and_then(|c| c.get("data")));
    let held = values.iter().map(|(k, v)| (k.clone(), string(v)));
    put(&mut data, "documentValues", Json::Obj(held.collect()));
    put(&mut out, "v", Json::Num(VERSION));
    put(&mut out, "data", Json::Obj(data));
    Json::Obj(out)
}

/// A flow chain from an envelope: each frame once, malformed ones left out.
pub fn normalize_flow(value: Option<&Json>) -> Option<Vec<Recipient>> {
    let Some(Json::Arr(list)) = value.and_then(|v| v.get("recipients")) else {
        return None;
    };
    let text = |v: &Json, key: &str| -> Option<String> {
        v.get(key)
            .and_then(Json::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };
    let mut out: Vec<Recipient> = Vec::new();
    for r in list {
        let (Some(kind), Some(id)) = (text(r, "kind"), text(r, "id")) else {
            continue;
        };
        if out.iter().any(|x| x.id == id) {
            continue;
        }
        let flow = text(r, "flow");
        out.push(Recipient { kind, id, flow });
    }
    (!out.is_empty()).then_some(out)
}

/// A 64-bit hash of `text`'s UTF-16 units as 16 hex digits: what names a
/// part. Not a security hash.
pub fn content_hash(text: &str) -> String {
    let len = text.encode_utf16().count() as u32;
    let mut h1 = 0xdead_beef ^ len;
    let mut h2 = 0x41c6_ce57 ^ len;
    for c in text.encode_utf16() {
        h1 = (h1 ^ u32::from(c)).wrapping_mul(2_654_435_761);
        h2 = (h2 ^ u32::from(c)).wrapping_mul(1_597_334_677);
    }
    let mix = |a: u32, b: u32| {
        (a ^ (a >> 16)).wrapping_mul(2_246_822_507) ^ (b ^ (b >> 13)).wrapping_mul(3_266_489_909)
    };
    h1 = mix(h1, h2);
    h2 = mix(h2, h1);
    format!("{h2:08x}{h1:08x}")
}

/// The part a label points at; none for a label that holds its source.
pub fn source_ref(label: &Json) -> Option<SourceRef> {
    SourceRef::from_json(data(label)?.get("ref")?)
}

/// The `data` of an envelope of this version.
fn data(envelope: &Json) -> Option<&Json> {
    (envelope.get("v")?.as_f64()? == VERSION).then_some(())?;
    envelope.get("data")
}

/// Whether the writer of `label` wrote no part of its own beside it. An
/// older one kept a copy of the source at `<frame>/source.json`.
pub fn has_no_legacy_part(label: &Json) -> bool {
    label.get("data").and_then(|d| d.get("legacyPart")) == Some(&Json::Bool(false))
}

impl Source {
    /// The source an envelope holds. An unknown version or a malformed
    /// payload is not a web frame.
    pub fn from_envelope(envelope: &Json) -> Option<Source> {
        let data = data(envelope)?;
        let written = data.get("layout").and_then(Json::as_f64);
        Some(Source {
            first_layout: written.is_none_or(|by| by < LAYOUT),
            ..Source::from_data(data)?
        })
    }

    /// The source [`Source::to_json`] wrote.
    pub fn from_data(d: &Json) -> Option<Source> {
        let options = d.get("options");
        let option = |key: &str| options.and_then(|o| o.get(key));
        Some(Source {
            html: d.get("html")?.as_str()?.to_string(),
            css: d.get("css")?.as_str()?.to_string(),
            media: match option("media").and_then(Json::as_str) {
                Some("screen") => Media::Screen,
                _ => Media::Print,
            },
            overflow: normalize_overflow(option("overflow")),
            viewport_width: normalize_viewport_width(option("viewportWidth")),
            vars: normalize_vars(d.get("vars")),
            flow: normalize_flow(d.get("flow")),
            first_layout: d.get("layout").and_then(Json::as_f64) == Some(1.0),
        })
    }

    /// The source as JSON, as the editor's bundle holds it.
    pub fn to_json(&self) -> Json {
        let mut options = vec![
            ("media".to_string(), string(self.media.as_str())),
            ("overflow".to_string(), string(self.overflow.as_str())),
        ];
        if let Some(w) = self.viewport_width {
            options.push(("viewportWidth".to_string(), Json::Num(w)));
        }
        let mut out = vec![
            ("html".to_string(), string(&self.html)),
            ("css".to_string(), string(&self.css)),
            ("options".to_string(), Json::Obj(options)),
        ];
        if let Some(vars) = &self.vars {
            let mut members: Vec<(String, Json)> =
                vars.iter().map(|(k, v)| (k.clone(), string(v))).collect();
            in_js_order(&mut members);
            out.push(("vars".to_string(), Json::Obj(members)));
        }
        if let Some(flow) = &self.flow {
            let recipients = flow
                .iter()
                .map(|r| {
                    let mut m = vec![
                        ("kind".to_string(), string(&r.kind)),
                        ("id".to_string(), string(&r.id)),
                    ];
                    if let Some(f) = &r.flow {
                        m.push(("flow".to_string(), string(f)));
                    }
                    Json::Obj(m)
                })
                .collect();
            out.push((
                "flow".to_string(),
                object([("recipients", Json::Arr(recipients))]),
            ));
        }
        if self.first_layout {
            out.push(("layout".to_string(), Json::Num(1.0)));
        }
        Json::Obj(out)
    }

    /// The envelope written for this source, which is laid out by today's
    /// rules from then on.
    pub fn envelope(&self) -> Json {
        let mut data = self.to_json();
        if let Json::Obj(members) = &mut data {
            members.retain(|(key, _)| key != "layout");
            members.push(("layout".to_string(), Json::Num(LAYOUT)));
            members.push(("legacyPart".to_string(), Json::Bool(false)));
        }
        envelope(data)
    }

    /// How this source is stored: in the label, or in a part the label
    /// points at.
    pub fn store(&self) -> Stored {
        let label = self.envelope();
        let text = label.to_string();
        if text.len() <= LABEL_INLINE_MAX_BYTES {
            return Stored { label, part: None };
        }
        let reference = SourceRef {
            hash: content_hash(&text),
            bytes: text.len() as f64,
        };
        let pointer = object([
            (
                "ref",
                object([
                    ("hash", string(&reference.hash)),
                    ("bytes", Json::Num(reference.bytes)),
                ]),
            ),
            ("legacyPart", Json::Bool(false)),
        ]);
        Stored {
            label: envelope(pointer),
            part: Some((reference, text)),
        }
    }

    /// The source in a part's text, `None` when the text is not what the
    /// label points at.
    pub fn from_part(text: &str, reference: &SourceRef) -> Option<Source> {
        (content_hash(text) == reference.hash).then_some(())?;
        Source::from_envelope(&Json::parse(text)?)
    }

    /// The source of the frame `id` whose label is `label`, reading the
    /// module's parts through `part`.
    pub fn load(label: &str, id: &str, part: impl Fn(&str) -> Option<Vec<u8>>) -> Option<Source> {
        let label = Json::parse(label)?;
        let text = |path: &str| part(path).map(|b| String::from_utf8_lossy(&b).into_owned());
        if let Some(reference) = source_ref(&label) {
            return Source::from_part(&text(&reference.part_path())?, &reference);
        }
        let inline = Source::from_envelope(&label);
        if inline.is_some() && has_no_legacy_part(&label) {
            return inline;
        }
        // The older writer's copy wins only where the label cannot have held
        // the source.
        let legacy = text(&format!("{id}/source.json"))
            .filter(|t| inline.is_none() || t.len() > LABEL_INLINE_MAX_BYTES)
            .and_then(|t| Source::from_envelope(&Json::parse(&t)?));
        legacy.or(inline)
    }

    /// The flows of a source whose web frame is `(kind, id)`: the primary
    /// one, then each named one in the order its first frame was threaded.
    pub fn flow_groups(&self, kind: &str, id: &str) -> Vec<FlowGroup> {
        let mut out = vec![FlowGroup {
            name: String::new(),
            frames: vec![(kind.to_string(), id.to_string())],
        }];
        for r in self.flow.iter().flatten() {
            let name = r.flow.as_deref().unwrap_or("");
            let frame = (r.kind.clone(), r.id.clone());
            match out.iter_mut().find(|g| g.name == name) {
                Some(g) => g.frames.push(frame),
                None => out.push(FlowGroup {
                    name: name.to_string(),
                    frames: vec![frame],
                }),
            }
        }
        out
    }

    /// The document the engine lays out for `html` and `css` under this
    /// source's media.
    pub fn compose(&self, html: &str, css: &str) -> String {
        let head = if self.first_layout { FIRST_LAYOUT } else { "" };
        compose_document(html, css, self.media, "", head)
    }
}

/// An envelope around `data`.
fn envelope(data: Json) -> Json {
    object([
        ("v", Json::Num(VERSION)),
        ("data", data),
        (
            "engine",
            object(ENGINE_PIN.map(|(name, version)| (name, string(version)))),
        ),
    ])
}

/// One HTML document of a source: `font_css` stands before its CSS and
/// `head` first in its head (the preview's policy).
pub fn compose_document(html: &str, css: &str, media: Media, font_css: &str, head: &str) -> String {
    format!(
        "<!doctype html><html><head>{head}<meta charset=\"utf-8\"><style>{font_css}{css}</style>\
         </head><body class=\"media-{}\">{html}</body></html>",
        media.as_str()
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn source(html: String) -> Source {
        Source {
            html,
            css: "p { color: red }".into(),
            vars: Some(vec![("b".into(), "1".into()), ("a".into(), "2".into())]),
            ..Source::default()
        }
    }

    #[test]
    fn a_source_comes_back_from_its_label() {
        let s = source("<p>{{b}}</p>".into());
        let stored = s.store();
        assert_eq!(stored.part, None);
        let label = stored.label.to_string();
        assert!(label.starts_with(r#"{"v":1,"data":{"html":"<p>{{b}}</p>","css":"#));
        assert!(label.contains(
            r#""vars":{"b":"1","a":"2"},"layout":2,"legacyPart":false},"engine":{"blitz""#
        ));
        assert_eq!(
            Source::load(&label, "u1", |_| panic!("no part is read")),
            Some(s)
        );
    }

    #[test]
    fn a_source_written_before_keeps_the_first_rules_until_it_is_written_again() {
        let before = r#"{"v":1,"data":{"html":"a","css":"","options":{}}}"#;
        let read = Source::load(before, "u1", |_| None).unwrap();
        assert!(read.first_layout);
        assert!(read.compose("a", "").contains(FIRST_LAYOUT));
        assert_eq!(Source::from_data(&read.to_json()), Some(read.clone()));
        let again = Source::load(&read.store().label.to_string(), "u1", |_| None).unwrap();
        assert!(!again.first_layout);
        assert!(!again.compose("a", "").contains(FIRST_LAYOUT));
    }

    #[test]
    fn a_large_source_stands_in_a_part_the_label_points_at() {
        let s = source("é".repeat(LABEL_INLINE_MAX_BYTES / 2));
        let stored = s.store();
        let (reference, text) = stored.part.expect("a part");
        let label = stored.label.to_string();
        assert!(label.len() < 300);
        let read = |path: &str| (path == reference.part_path()).then(|| text.clone().into_bytes());
        assert_eq!(Source::load(&label, "u1", read), Some(s));
        // A part that is not what the label names is never the source.
        assert_eq!(Source::load(&label, "u1", |_| Some(b"{}".to_vec())), None);
        assert_eq!(Source::load(&label, "u1", |_| None), None);
    }

    #[test]
    fn an_older_writers_part_is_read_where_its_label_was_refused() {
        let large = source("x".repeat(LABEL_INLINE_MAX_BYTES + 1));
        let part = large
            .envelope()
            .to_string()
            .replace(r#","legacyPart":false"#, "");
        let read = |path: &str| (path == "u1/source.json").then(|| part.clone().into_bytes());
        assert_eq!(Source::load("{}", "u1", read), Some(large.clone()));
        let old = source("old".into());
        let label = old.envelope().to_string();
        let marked = label.clone();
        let unmarked = label.replace(r#","legacyPart":false"#, "");
        assert_eq!(Source::load(&unmarked, "u1", read), Some(large));
        assert_eq!(Source::load(&marked, "u1", read), Some(old));
    }
}
