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

//! Paths traced from a placed picture (engine ADR 1560). The frame of the
//! picture keeps how it was traced; every path carries a link to it and what
//! it looked like when it was made, so an edit by hand can be told.

use paged_mutate::{PropertyPath, Value};
use paged_pixel::fnv1a_32;
use paged_trace::{budget, preset, preset_of, trace_shown, Shown, TraceOptions};
use paged_vector_ops::compound::oriented_for_holes;
use paged_vector_ops::path::{rings, scale_of, Node, Table};
use paged_wire::trace_ops::{
    ImageTrace, SetTraceLive, ShownPicture, TraceImage, TracePlan, TracePreset, TraceSettings,
    TracedPicture, TracedShape,
};
use paged_wire::Mutation;
use serde_json::{json, Map, Value as Json};

use super::super::{deleted, set, wide, Draft, Ops, P};
use super::links::{relabelled, relinked, stamped};
use super::{at, item_ref, Piece};
use crate::element_selection::ElementId;
use crate::model::CanvasModel;

/// What the frame of a traced picture keeps.
const RECORD: &str = "imageTrace";
/// The link of a traced path to that frame.
const MADE: &str = "tracedRegion";
/// The setting that is not the tracer's: how many pixels are read.
const PIXELS: &str = "maxTracePixels";

type Record = Map<String, Json>;

/// A picture as it is in the document now.
struct Source {
    piece: Piece,
    uri: String,
    bytes: Vec<u8>,
    shown: Shown,
    /// Names the bytes.
    print: String,
    /// Names what the frame shows of them.
    crop: String,
}

impl Source {
    fn of(&self) -> String {
        format!("{}/{}", self.print, self.crop)
    }

    /// Whether `record` was made from something else.
    fn differs(&self, record: &Record) -> bool {
        let other = |key: &str, now: &str| {
            let was = record.get(key).and_then(Json::as_str);
            was.is_some_and(|was| was != now)
        };
        other("print", &self.print) || other("crop", &self.crop)
    }
}

/// What was changed by hand since a trace was made.
#[derive(Default)]
struct Edits {
    edited: u32,
    removed: u32,
    unknown: u32,
    group: bool,
}

impl Edits {
    /// Why the paths are not replaced without being asked to.
    fn refusal(&self) -> Option<&'static str> {
        if self.edited > 0 || self.removed > 0 || self.group {
            Some("the traced artwork was edited by hand; replace it with replaceEdited, or trace a copy")
        } else if self.unknown > 0 {
            Some(
                "the artwork was traced before edits were kept and may have been edited; replace \
                 it with replaceEdited, or trace a copy",
            )
        } else {
            None
        }
    }
}

/// Encoded bytes by their length and a sample of at most 64 KiB.
fn print_of(bytes: &[u8]) -> String {
    let step = (bytes.len() / 65536).max(1);
    let sample: Vec<u8> = bytes.iter().step_by(step).copied().collect();
    format!("{}:{:x}", bytes.len(), fnv1a_32(&sample))
}

fn base36(mut v: u32) -> String {
    let mut out = Vec::new();
    loop {
        out.push(char::from_digit(v % 36, 36).unwrap_or('0'));
        v /= 36;
        if v == 0 {
            return out.into_iter().rev().collect();
        }
    }
}

/// The shape of a path on its page: how many points it has, its box to a
/// tenth of a point, and every point to half a point.
fn shape_key(on_page: &Table) -> String {
    let nodes = &on_page.nodes;
    if nodes.is_empty() {
        return "0".into();
    }
    let kept = |v: f64| f64::from(v as f32);
    // -0 is written as 0.
    let tenth = |v: f64| format!("{:.1}", (kept(v) * 10.0 + 0.5).floor() / 10.0 + 0.0);
    let half = |v: f64| (kept(v) * 2.0 + 0.5).floor() as i64;
    let (mut low, mut high) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2]);
    for n in nodes {
        for axis in 0..2 {
            low[axis] = low[axis].min(n.anchor[axis]);
            high[axis] = high[axis].max(n.anchor[axis]);
        }
    }
    let points = nodes.iter().flat_map(|n| [n.anchor, n.left, n.right]);
    let all: Vec<String> = points
        .map(|[x, y]| format!("{},{}", half(x), half(y)))
        .collect();
    let around = [low[1], low[0], high[1], high[0]].map(tenth).join(",");
    let hash = base36(fnv1a_32(all.join(";").as_bytes()));
    format!("{}:{around}:{hash}", nodes.len())
}

/// `on_page` as the document has it once it is on a page at `origin`.
fn as_kept(on_page: &Table, origin: P) -> Table {
    let kept = |[x, y]: P| {
        let axis = |v: f64, o: f64| f64::from(v as f32 + o as f32) - o;
        [axis(x, origin[0]), axis(y, origin[1])]
    };
    let nodes = on_page.nodes.iter().map(|n| Node {
        anchor: kept(n.anchor),
        left: kept(n.left),
        right: kept(n.right),
    });
    Table {
        nodes: nodes.collect(),
        starts: on_page.starts.clone(),
        open: on_page.open.clone(),
    }
}

/// The path of `shape`, in the space its points are in.
fn table_of(shape: &TracedShape) -> Option<Table> {
    let mut out = Table {
        nodes: Vec::new(),
        starts: Vec::new(),
        open: Vec::new(),
    };
    for contour in &shape.contours {
        let points = contour.as_chunks::<6>().0.iter().map(|p| Node {
            anchor: wide([p[0], p[1]]),
            left: wide([p[2], p[3]]),
            right: wide([p[4], p[5]]),
        });
        out.starts.push(out.nodes.len());
        out.open.push(shape.open);
        out.nodes.extend(points);
    }
    (out.nodes.len() > 1).then_some(out)
}

/// The settings in full, as a record keeps them.
fn kept_settings(options: &TraceOptions, pixels: u32) -> Json {
    let mut all = serde_json::to_value(options).unwrap_or_default();
    all[PIXELS] = pixels.into();
    all
}

fn preset_named(name: &str) -> Option<TracePreset> {
    serde_json::from_value(name.into()).ok()
}

/// What `given` makes of the settings a picture was traced with before.
fn settled(
    before: Option<&Record>,
    given: Option<&TraceSettings>,
) -> Result<(TraceOptions, u32), String> {
    let name = given.and_then(|g| g.preset).map(serde_json::to_value);
    let name = name.and_then(Result::ok);
    let named = name.as_ref().and_then(|n| preset(n.as_str()?));
    let was = before.and_then(|r| r.get("options"));
    let mut all = kept_settings(&named.unwrap_or_default(), budget(None));
    if let (None, Some(was), Some(all)) =
        (named, was.and_then(Json::as_object), all.as_object_mut())
    {
        all.extend(was.clone());
    }
    let given = super::given(given);
    let given = given.into_iter().filter(|(name, _)| name != "preset");
    if let Some(all) = all.as_object_mut() {
        all.extend(given);
    }
    let pixels = all[PIXELS].as_u64().map(|v| v.min(u32::MAX.into()) as u32);
    let options: TraceOptions =
        serde_json::from_value(all).map_err(|e| format!("a setting cannot be read: {e}"))?;
    Ok((options.sanitized(), budget(pixels)))
}

fn as_settings(options: &TraceOptions, pixels: u32) -> TraceSettings {
    serde_json::from_value(kept_settings(options, pixels)).unwrap_or_default()
}

fn whole(v: Option<&Json>) -> Option<u32> {
    let v = v?.as_f64()?;
    (v >= 0.0).then_some(v as u32)
}

fn size(record: &Record, key: &str) -> [u32; 2] {
    let of = record.get(key).and_then(Json::as_array);
    let at = |i: usize| whole(of.and_then(|v| v.get(i))).unwrap_or(0);
    [at(0), at(1)]
}

/// Properties that are compared with the trace themselves, or are no part of
/// how an item looks.
const NOT_LOOK: [&str; 10] = [
    "frameBounds",
    "frameTransform",
    "framePath",
    "frameScaleX",
    "frameScaleY",
    "frameFillColor",
    "frameStrokeColor",
    "frameStrokeWeight",
    "frameShapeSides",
    "itemLayer",
];

/// What an untouched path answers where that is not nothing.
fn is_plain(path: &str, value: &Json) -> bool {
    let plain = match path {
        "frameFillRule" => json!("NonZero"),
        "frameGradientStrokeMode" => json!("Within"),
        "frameDropShadowKnockedOut" => json!(true),
        "frameDropShadowMode" => json!("Drop"),
        _ => return false,
    };
    *value == plain
}

fn is_blank(value: &Json) -> bool {
    match value {
        Json::Null => true,
        Json::Bool(on) => !on,
        Json::Number(n) => n.as_f64() == Some(0.0),
        Json::String(text) => text.is_empty(),
        Json::Array(all) => all.iter().all(is_blank),
        Json::Object(all) => all.values().all(is_blank),
    }
}

impl CanvasModel {
    fn trace_record(&self, frame: &ElementId) -> Option<Record> {
        let label = self.recipe_links(frame);
        at(&label, &["data", RECORD])?.as_object().cloned()
    }

    /// The frame of the picture `id` is, or was traced from: itself, the one
    /// its link names, or the one a path in a group names.
    fn traced_from(&self, id: &ElementId) -> Option<ElementId> {
        if self.trace_record(id).is_some() {
            return Some(id.clone());
        }
        let named = |id: &ElementId| {
            let label = self.recipe_links(id);
            serde_json::from_value(at(&label, &["data", MADE, "of"])?.clone()).ok()
        };
        match id {
            ElementId::Group(_) => self.leaves_of(id).iter().find_map(named),
            _ => named(id),
        }
    }

    /// The paths of the trace `record` keeps, with their links.
    fn trace_regions(&self, frame: &ElementId, record: &Record) -> Vec<(ElementId, Json)> {
        let same = |link: &Json| {
            let of = at(link, &["of", "id"]).and_then(Json::as_str);
            of == Some(frame.raw_id())
                && link.get("gen").and_then(Json::as_str)
                    == record.get("generation").and_then(Json::as_str)
        };
        let labelled = self.labelled().into_iter();
        let mut out: Vec<(ElementId, Json)> = labelled
            .filter_map(|(id, label)| {
                let link = at(&label, &["data", MADE])?.clone();
                same(&link).then_some((id, link))
            })
            .collect();
        // An older record lists the paths itself.
        let listed = record.get("regions").and_then(Json::as_array);
        for id in listed.into_iter().flatten().filter_map(Json::as_str) {
            let id = ElementId::Polygon(id.to_string());
            let there = self.named_slots(std::slice::from_ref(&id), None).is_ok();
            if there && !out.iter().any(|(known, _)| *known == id) {
                out.push((id, Json::Null));
            }
        }
        out
    }

    /// The group that holds `regions` and nothing else.
    fn trace_group(&self, regions: &[(ElementId, Json)]) -> Option<ElementId> {
        let group = self.group_of(&regions.first()?.0)?;
        let own = |id: &ElementId| regions.iter().any(|(r, _)| r == id);
        self.leaves_of(&group).iter().all(own).then_some(group)
    }

    fn look_entries(&self, id: &ElementId) -> Vec<(String, Json)> {
        let entries = self.element_properties(id).map(|p| p.entries);
        let read = entries.into_iter().flatten().filter_map(|e| {
            let path = serde_json::to_value(e.path).ok()?;
            let value = e.value.and_then(|v| serde_json::to_value(v).ok());
            let value = value.and_then(|v| v.get("value").cloned());
            Some((path.as_str()?.to_string(), value.unwrap_or_default()))
        });
        read.collect()
    }

    /// Whether an item looks like more than a plain fill and stroke.
    fn has_own_look(entries: &[(String, Json)]) -> bool {
        entries.iter().any(|(path, value)| {
            if path == "elementVisible" {
                return *value == Json::Bool(false);
            }
            let is_look = path.starts_with("frame")
                || path.starts_with("group")
                || path == "appliedObjectStyle";
            is_look
                && !NOT_LOOK.contains(&path.as_str())
                && !is_blank(value)
                && !is_plain(path, value)
        })
    }

    /// Whether a path is what its link says it was; none when that says
    /// nothing.
    fn is_as_traced(&self, id: &ElementId, link: &Json) -> Option<bool> {
        let text = |key: &str| link.get(key).and_then(Json::as_str);
        let (shape, paint, color) = (text("shape")?, text("paint")?, text("color")?);
        let entries = self.look_entries(id);
        let value = |name: &str| {
            let found = entries.iter().find(|(path, _)| path == name);
            found.map_or(&Json::Null, |(_, v)| v)
        };
        let (fill, stroke) = (value("frameFillColor"), value("frameStrokeColor"));
        let weight = link.get("weight").and_then(Json::as_f64);
        let (painted, bare) = match weight {
            Some(_) => (stroke, fill),
            None => (fill, stroke),
        };
        let same_weight = weight.is_none_or(|w| {
            let now = value("frameStrokeWeight").as_f64().unwrap_or(0.0);
            (now - w).abs() <= 1e-3
        });
        let now = self
            .shown(paint)
            .map(|(rgb, ..)| super::super::recolor::hex(rgb));
        let same_color = now.is_some_and(|now| now.eq_ignore_ascii_case(color));
        let on_page = self.drawn(id).and_then(|d| {
            let origin = self.element_geometry(std::slice::from_ref(id)).pop()?;
            let [x, y] = wide(origin.page_origin.unwrap_or_default());
            Some(d.on_spread().map(&[1.0, 0.0, 0.0, 1.0, -x, -y]))
        });
        Some(
            on_page.is_some_and(|t| shape_key(&t) == shape)
                && painted.as_str() == Some(paint)
                && bare.is_null()
                && same_weight
                && same_color
                && !Self::has_own_look(&entries),
        )
    }

    fn trace_edits(
        &self,
        record: &Record,
        regions: &[(ElementId, Json)],
        group: Option<&ElementId>,
    ) -> Edits {
        let made = whole(record.get("count")).unwrap_or(0);
        let mut out = Edits {
            removed: made.saturating_sub(regions.len() as u32),
            group: group.is_some_and(|g| Self::has_own_look(&self.look_entries(g))),
            ..Edits::default()
        };
        for (id, link) in regions {
            match self.is_as_traced(id, link) {
                None => out.unknown += 1,
                Some(false) => out.edited += 1,
                Some(true) => {}
            }
        }
        out
    }

    /// The picture in `frame`.
    fn trace_source(&self, op: &str, frame: &ElementId) -> Result<Source, String> {
        let raw = frame.raw_id();
        let kind = matches!(
            frame,
            ElementId::Rectangle(_) | ElementId::Oval(_) | ElementId::Polygon(_)
        );
        let picture = kind.then(|| self.picture_file(raw)).flatten();
        let (uri, bytes) =
            picture.ok_or_else(|| format!("{op}: {raw}: it has no picture that can be read"))?;
        let size = self.placed_asset_bytes(raw).map(|(_, w, h, _)| (w, h));
        let size = size.or_else(|| self.picture_pixel_size(raw));
        let (w, h) = size.filter(|(w, h)| w * h > 0).ok_or_else(|| {
            format!("{op}: {raw}: its picture is of a kind that cannot be traced")
        })?;
        let piece = self.piece(op, frame)?;
        let place = self
            .image_transform_of(raw)
            .flatten()
            .map(|m| m.map(f64::from));
        let place = place.filter(|[a, b, c, d, ..]| a * d - b * c != 0.0);
        let outline = self.drawn(frame).map(|d| d.table);
        let turned = place.is_some_and(|m| m[1] != 0.0 || m[2] != 0.0);
        let is_box = |t: &Table| {
            let sides = t.bounds().is_some_and(|b| {
                t.nodes.iter().all(|n| {
                    let near = |a: f64, b: f64| (a - b).abs() < 1e-3;
                    let [x, y] = n.anchor;
                    (near(x, b[1]) || near(x, b[3]))
                        && (near(y, b[0]) || near(y, b[2]))
                        && [n.left, n.right]
                            .iter()
                            .all(|h| near(h[0], x) && near(h[1], y))
                })
            });
            t.nodes.len() == 4 && sides
        };
        let outline = outline.filter(|t| turned || !is_box(t));
        let shown = Shown {
            size: [w, h],
            frame: piece.own,
            place,
            outline: outline.as_ref().map(rings).unwrap_or_default(),
        };
        let print = print_of(&bytes);
        let crop = serde_json::to_vec(&shown).unwrap_or_default();
        Ok(Source {
            piece,
            uri,
            bytes,
            shown,
            print,
            crop: format!("{:08x}", fnv1a_32(&crop)),
        })
    }

    fn traced_here(
        &self,
        source: &Source,
        options: &TraceOptions,
        pixels: u32,
    ) -> Result<TracedPicture, String> {
        let side = source.shown.side(pixels).ok_or(NOTHING_SHOWN)?;
        let [w, h] = source.shown.size;
        let smaller = (side < w.max(h)).then_some(side);
        let read = crate::decode_image_rgba8(&source.bytes, smaller, None);
        let (rw, rh, data) = read.ok_or("its picture cannot be read")?;
        let found = trace_shown(&data, [rw, rh], &source.shown, *options)?;
        let shapes = found.shapes.into_iter().map(|s| TracedShape {
            color: s.color,
            contours: s.contours,
            width: s.width,
            open: s.open,
        });
        Ok(TracedPicture {
            of: source.of(),
            size: found.size,
            scale: found.scale,
            truncated: found.truncated as u32,
            shapes: shapes.collect(),
        })
    }

    pub(super) fn trace_image(&self, t: &TraceImage) -> Ops {
        let op = "traceImage";
        let say = |why: String| format!("{op}: {why}");
        let frame = self.traced_from(&t.item).unwrap_or_else(|| t.item.clone());
        let before = self.trace_record(&frame);
        let (options, pixels) = settled(before.as_ref(), t.settings.as_ref()).map_err(say)?;
        let old = before.as_ref().filter(|_| !t.copy);
        let regions = old.map(|r| self.trace_regions(&frame, r));
        let regions = regions.unwrap_or_default();
        let group = self.trace_group(&regions);
        if let Some(record) = old.filter(|_| !t.replace_edited) {
            let edits = self.trace_edits(record, &regions, group.as_ref());
            if let Some(why) = edits.refusal() {
                return Err(say(why.into()));
            }
        }
        let source = self.trace_source(op, &frame)?;
        let here;
        let found = match &t.traced {
            Some(given) if given.of != source.of() => {
                return Err(say(
                    "the picture changed while it was being traced; trace it again".into(),
                ));
            }
            Some(given) => given,
            None => {
                here = self.traced_here(&source, &options, pixels).map_err(say)?;
                &here
            }
        };

        let (page, origin) = self.page_for(op, source.piece.spread, source.piece.page.as_ref())?;
        let generation = self.next_generation(&frame, before.as_ref());
        let of = item_ref(&frame);
        let mut draft = Draft::new("trace");
        let mut made = Vec::new();
        for shape in &found.shapes {
            let Some(own) = table_of(shape) else { continue };
            let table = own.map(&source.piece.to_spread);
            let table = match shape.width {
                None => oriented_for_holes(&table),
                Some(_) => table,
            };
            let id = draft.insert(&page, origin, &table);
            let ink = draft.rgb(self, shape.color.map(f64::from));
            let [r, g, b] = shape.color;
            let on_page = table.map(&[1.0, 0.0, 0.0, 1.0, -origin[0], -origin[1]]);
            let mut link = json!({
                "of": of,
                "gen": generation,
                "shape": shape_key(&as_kept(&on_page, origin)),
                "paint": ink,
                "color": format!("#{r:02x}{g:02x}{b:02x}"),
            });
            match shape.width {
                None => draft.paint(&id, Some(ink), None),
                Some(width) => {
                    let weight = width * scale_of(&source.piece.to_spread) as f32;
                    draft.paint(&id, None, Some(ink));
                    let property = PropertyPath::FrameStrokeWeight;
                    draft
                        .ops
                        .push(set(&id, property, Value::Length(Some(weight))));
                    link["weight"] = weight.into();
                }
            }
            let bare = json!({ "v": 1, "data": {} });
            draft.ops.push(stamped(&id, &bare, MADE, Some(link)));
            made.push(id);
        }
        if made.is_empty() {
            return Err(say(
                "nothing was found in the picture with these settings".into()
            ));
        }
        if let Some(ElementId::Group(group_id)) = group {
            draft.ops.push(Mutation::DissolveGroup { group_id });
        }
        draft.ops.extend(regions.iter().map(|(id, _)| deleted(id)));

        let live = t.live.or_else(|| before.as_ref()?.get("live")?.as_bool());
        let live = live.unwrap_or(false);
        let record = json!({
            "uri": source.uri,
            "source": source.shown.size,
            "traced": found.size,
            "scale": found.scale,
            "options": kept_settings(&options, pixels),
            "truncated": found.truncated,
            "preset": preset_of(&options),
            "live": live,
            "oneShot": !live,
            "generation": generation,
            "count": made.len(),
            "print": source.print,
            "crop": source.crop,
        });
        draft
            .ops
            .push(stamped(&frame, &source.piece.label, RECORD, Some(record)));
        draft.group(made);
        Ok(draft.ops)
    }

    /// A name no trace of the picture has.
    fn next_generation(&self, frame: &ElementId, record: Option<&Record>) -> String {
        let of_frame = |label: &Json| {
            let link = at(label, &["data", MADE])?;
            let of = at(link, &["of", "id"])?.as_str()?;
            let gen = link.get("gen")?.as_str()?;
            (of == frame.raw_id()).then(|| gen.to_string())
        };
        let labelled = self.labelled();
        let mut taken: Vec<String> = labelled.iter().filter_map(|(_, l)| of_frame(l)).collect();
        let last = record.and_then(|r| r.get("generation")?.as_str());
        taken.extend(last.map(str::to_string));
        let free = |n: &u32| !taken.contains(&format!("g{n}"));
        format!("g{}", (1..).find(free).unwrap_or(0))
    }

    pub(super) fn set_trace_live(&self, s: &SetTraceLive) -> Ops {
        let op = "setTraceLive";
        let frame = self.traced_from(&s.item);
        let traced = frame.and_then(|f| Some((self.trace_record(&f)?, f)));
        let (mut record, frame) =
            traced.ok_or_else(|| format!("{op}: {}: it was not traced", s.item.raw_id()))?;
        if record.get("live").and_then(Json::as_bool) == Some(s.live) {
            return Ok(Vec::new());
        }
        record.insert("live".into(), s.live.into());
        record.insert("oneShot".into(), (!s.live).into());
        let label = self.recipe_links(&frame);
        let label = relinked(&label, RECORD, Some(Json::Object(record)));
        Ok(vec![relabelled(&frame, label.as_ref())])
    }

    /// What `traceImage` would do, without the tracing.
    pub(crate) fn trace_plan(
        &self,
        item: Option<&ElementId>,
        settings: Option<&TraceSettings>,
    ) -> TracePlan {
        let op = "traceImage";
        let frame = item.map(|id| self.traced_from(id).unwrap_or_else(|| id.clone()));
        let before = frame.as_ref().and_then(|f| self.trace_record(f));
        let refused = |why: String| TracePlan {
            refusal: Some(why),
            item: frame.clone(),
            ..TracePlan::default()
        };
        let (options, pixels) = match settled(before.as_ref(), settings) {
            Ok(settled) => settled,
            Err(why) => return refused(format!("{op}: {why}")),
        };
        let plan = TracePlan {
            settings: as_settings(&options, pixels),
            preset: preset_of(&options).and_then(preset_named),
            item: frame.clone(),
            ..TracePlan::default()
        };
        let Some(frame) = &frame else { return plan };
        let source = self.trace_source(op, frame).and_then(|source| {
            let side = source.shown.side(pixels);
            let side = side.ok_or_else(|| format!("{op}: {NOTHING_SHOWN}"))?;
            Ok((source, side))
        });
        match source {
            Err(why) => TracePlan {
                refusal: Some(why),
                ..plan
            },
            Ok((source, side)) => TracePlan {
                of: Some(source.of()),
                side: Some(side),
                shown: Some(ShownPicture {
                    size: source.shown.size,
                    frame: source.shown.frame,
                    place: source.shown.place,
                    outline: source.shown.outline,
                }),
                ..plan
            },
        }
    }

    /// The traced pictures `items` are or came from; without items all. With
    /// `changed` only those that follow their picture and are behind it.
    pub(crate) fn image_traces(&self, items: &[ElementId], changed: bool) -> Vec<ImageTrace> {
        let mut frames: Vec<ElementId> = match items {
            [] => {
                let all = self.labelled().into_iter();
                let traced = all.filter(|(_, l)| at(l, &["data", RECORD]).is_some());
                traced.map(|(id, _)| id).collect()
            }
            _ => items.iter().filter_map(|id| self.traced_from(id)).collect(),
        };
        let mut seen: Vec<ElementId> = Vec::new();
        frames.retain(|id| {
            let new = !seen.contains(id);
            seen.push(id.clone());
            new
        });
        let read = frames.iter().filter_map(|f| self.image_trace(f, changed));
        read.collect()
    }

    fn image_trace(&self, frame: &ElementId, behind: bool) -> Option<ImageTrace> {
        let record = self.trace_record(frame)?;
        let live = record.get("live").and_then(Json::as_bool) == Some(true);
        if behind && !live {
            return None;
        }
        let source = self.trace_source("", frame).ok();
        let changed = source.as_ref().is_some_and(|s| s.differs(&record));
        if behind && !changed {
            return None;
        }
        let regions = self.trace_regions(frame, &record);
        let group = self.trace_group(&regions);
        let edits = self.trace_edits(&record, &regions, group.as_ref());
        let (options, pixels) = settled(Some(&record), None).ok()?;
        let text = |key: &str| record.get(key).and_then(Json::as_str);
        Some(ImageTrace {
            item: frame.clone(),
            uri: text("uri").unwrap_or_default().to_string(),
            settings: as_settings(&options, pixels),
            preset: preset_of(&options).and_then(preset_named),
            live,
            changed,
            of: source.map(|s| s.of()),
            source: size(&record, "source"),
            size: size(&record, "traced"),
            scale: record.get("scale").and_then(Json::as_f64).unwrap_or(1.0),
            truncated: whole(record.get("truncated")).unwrap_or(0),
            made: whole(record.get("count")),
            regions: regions.into_iter().map(|(id, _)| id).collect(),
            group,
            edited: edits.edited,
            removed: edits.removed,
            unknown: edits.unknown,
            group_edited: edits.group,
        })
    }
}

const NOTHING_SHOWN: &str = "the frame shows nothing of its picture";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_shape_is_named_as_the_module_named_it() {
        let node = |x: f64, y: f64| Node {
            anchor: [x, y],
            left: [x, y],
            right: [x + 1.0, y - 0.26],
        };
        let table = Table::of_run(vec![node(10.0, 20.0), node(30.05, -0.01)], false);
        assert_eq!(shape_key(&table), "2:0.0,10.0,20.0,30.0:vdbx2k");
        let nothing = Table::of_run(Vec::new(), false);
        assert_eq!(shape_key(&nothing), "0");
    }

    #[test]
    fn a_shape_read_back_from_a_page_has_the_key_it_was_given() {
        let at = |i: i32| {
            let (x, y) = (f64::from(i) * 0.7310001, f64::from(i * i % 97) * 1.12345);
            Node {
                anchor: [x, y],
                left: [x - 0.3, y],
                right: [x + 0.3, y],
            }
        };
        let table = Table::of_run((0..400).map(at).collect(), false);
        let origin = [612.283, -31.18];
        let kept = as_kept(&table, origin);
        assert_eq!(shape_key(&kept), shape_key(&as_kept(&kept, origin)));
    }

    #[test]
    fn bytes_are_named_as_the_module_named_them() {
        assert_eq!(print_of(b""), "0:811c9dc5");
        assert_eq!(print_of(b"a"), "1:e40c292c");
        let long: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
        assert_eq!(print_of(&long), "200000:a1272058");
    }

    #[test]
    fn settings_start_from_a_preset_or_from_the_trace_before() {
        let given = |v: Json| serde_json::from_value::<TraceSettings>(v).unwrap();
        let settings = given(json!({ "preset": "colors6", "filterSpeckle": 9 }));
        let (options, pixels) = settled(None, Some(&settings)).unwrap();
        assert_eq!((options.max_colors, options.filter_speckle), (6, 9));
        assert_eq!(pixels, budget(None));
        let mut before = Record::new();
        before.insert("options".into(), kept_settings(&options, 5000));
        let again = given(json!({ "stacked": true }));
        let (again, pixels) = settled(Some(&before), Some(&again)).unwrap();
        assert_eq!((again.max_colors, again.stacked, pixels), (6, true, 5000));
        let (reset, _) =
            settled(Some(&before), Some(&given(json!({ "preset": "default" })))).unwrap();
        assert_eq!(reset, TraceOptions::default());
        let wrong = given(json!({ "bwThreshold": 300 }));
        assert!(settled(None, Some(&wrong)).is_err());
    }
}
