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

//! Placed plans as the ops of one `batch` mutation.
//!
//! The swatches and gradients come first, each once and none the document
//! has (the engine refuses a second one of a name, and one refused op takes
//! the whole batch back). Then, frame by frame, the rectangles, paths,
//! pictures and text frames, their masks and their groups. Every op that
//! makes an item is followed by a `bindCreated` that names it, so later ops
//! address it as `$h:<handle>` and nothing is read back in between; a text
//! frame's handle stands for the story it made.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::{
    round3, Anchor, Bounds, FilterOp, Group, InnerShadow, ItemRef, Kind, Mask, MaskPaint, Paint,
    Plan, Shadow, Text,
};

/// The width a text frame has beyond its run, so the run never breaks.
const TEXT_PAD_PT: f64 = 2.0;

/// A run's measure in points; `descender` is negative.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct RunMetrics {
    pub advance: f64,
    pub ascender: f64,
    pub descender: f64,
}

impl RunMetrics {
    /// The measure of a run nobody could measure.
    pub fn estimate(text: &str, size_pt: f64) -> RunMetrics {
        RunMetrics {
            advance: text.encode_utf16().count() as f64 * size_pt * 0.5,
            ascender: size_pt * 0.8,
            descender: -size_pt * 0.2,
        }
    }
}

/// A plan on its page, at its frame's origin. `metrics` has one measure for
/// each of the plan's texts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Placed {
    pub plan: Plan,
    pub page_id: String,
    pub top: f64,
    pub left: f64,
    pub metrics: Vec<RunMetrics>,
}

/// One mutation of the batch, as the engine reads it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "op", content = "args", rename_all = "camelCase")]
pub enum Op {
    CreateSwatch(Value),
    CreateGradient(Value),
    InsertFrame(Value),
    InsertTextFrame(Value),
    InsertText(Value),
    InsertPath(Value),
    BindCreated(Value),
    SetElementProperty(Value),
    #[serde(rename_all = "camelCase")]
    ReplaceImageBytes {
        element_id: String,
        bytes: Vec<u8>,
    },
    CreateGroup(Value),
    ApplyOpacityMask(Value),
}

/// The ops of a bake and what they make.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Batch {
    pub ops: Vec<Op>,
    pub swatch_ids: Vec<String>,
    pub gradient_ids: Vec<String>,
    pub handles: Handles,
}

/// The names the items are bound to, in the order they are made.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Handles {
    pub rects: Vec<String>,
    pub paths: Vec<String>,
    pub texts: Vec<String>,
    pub images: Vec<String>,
    pub groups: Vec<String>,
    pub clips: Vec<String>,
    pub masks: Vec<String>,
}

impl Batch {
    /// How many page items the batch makes that a reader sees: groups,
    /// clipping paths and masks are not counted.
    pub fn items(&self) -> usize {
        let h = &self.handles;
        h.rects.len() + h.paths.len() + h.texts.len() + h.images.len()
    }
}

/// An element a later op of the batch addresses.
struct Element {
    kind: &'static str,
    id: String,
}

impl Element {
    fn new(kind: &'static str, handle: &str) -> Element {
        Element {
            kind,
            id: format!("$h:{handle}"),
        }
    }

    fn json(&self) -> Value {
        json!({ "kind": self.kind, "id": self.id })
    }
}

/// A new name in `list`.
fn name(list: &mut Vec<String>, prefix: char) -> String {
    let handle = format!("{prefix}{}", list.len());
    list.push(handle.clone());
    handle
}

/// The swatch that paints nothing.
const NO_SWATCH: &str = "Swatch/None";

/// One plan's items on its page.
struct Page<'a> {
    batch: &'a mut Batch,
    page_id: &'a str,
    top: f64,
    left: f64,
}

/// The ops of placed plans. `existing` holds the ids of the swatches and
/// gradients the document has.
pub fn batch(placed: &[Placed], existing: &HashSet<String>) -> Batch {
    let mut out = Batch::default();
    let mut seen: HashSet<&str> = existing.iter().map(|s| &**s).collect();
    for s in placed.iter().flat_map(|p| &p.plan.swatches) {
        if !seen.insert(&s.id) {
            continue;
        }
        out.swatch_ids.push(s.id.clone());
        out.ops.push(Op::CreateSwatch(json!({ "spec": {
            "selfId": s.id,
            "name": s.id,
            "space": "RGB",
            "value": [s.r, s.g, s.b],
            "model": "Process",
        } })));
    }
    for g in placed.iter().flat_map(|p| &p.plan.gradients) {
        if !seen.insert(&g.id) {
            continue;
        }
        let stops: Vec<Value> = g
            .stops
            .iter()
            .map(|s| json!({ "stopColor": s.color_id, "locationPct": s.location_pct }))
            .collect();
        out.gradient_ids.push(g.id.clone());
        out.ops.push(Op::CreateGradient(json!({ "spec": {
            "selfId": g.id,
            "name": g.id,
            "kind": g.kind,
            "stops": stops,
        } })));
    }
    for p in placed {
        Page {
            batch: &mut out,
            page_id: &p.page_id,
            top: p.top,
            left: p.left,
        }
        .plan(&p.plan, &p.metrics);
    }
    out
}

impl Page<'_> {
    fn push(&mut self, op: Op) {
        self.batch.ops.push(op);
    }

    fn set(&mut self, element: &Value, path: &str, kind: &str, value: Value) {
        self.push(Op::SetElementProperty(json!({
            "elementId": element,
            "path": path,
            "value": { "type": kind, "value": value },
        })));
    }

    fn length(&mut self, element: &Value, path: &str, value: f64) {
        // JavaScript writes no negative zero.
        self.set(element, path, "length", json!(value + 0.0));
    }

    fn color(&mut self, element: &Value, path: &str, id: &str) {
        self.set(element, path, "colorRef", json!(id));
    }

    fn text(&mut self, element: &Value, path: &str, value: &str) {
        self.set(element, path, "text", json!(value));
    }

    fn bind(&mut self, handle: &str) {
        self.push(Op::BindCreated(json!({ "handle": handle })));
    }

    /// A rectangle frame at a plan's bounds.
    fn frame(&mut self, handle: &str, [t, l, b, r]: Bounds) -> Element {
        let bounds = [t + self.top, l + self.left, b + self.top, r + self.left];
        self.push(Op::InsertFrame(
            json!({ "pageId": self.page_id, "bounds": bounds }),
        ));
        self.bind(handle);
        Element::new("rectangle", handle)
    }

    fn anchors<'b>(&self, anchors: impl IntoIterator<Item = &'b Anchor>) -> Vec<Anchor> {
        let shift = |[x, y]: [f64; 2]| [x + self.left, y + self.top];
        anchors
            .into_iter()
            .map(|a| Anchor {
                anchor: shift(a.anchor),
                left: shift(a.left),
                right: shift(a.right),
            })
            .collect()
    }

    /// A path of `subpaths`. It is inserted with the first of them and takes
    /// the rest as its whole geometry.
    fn path(&mut self, handle: &str, subpaths: &[Vec<Anchor>], open: bool) -> Element {
        let first = self.anchors(subpaths.first().into_iter().flatten());
        self.push(Op::InsertPath(
            json!({ "pageId": self.page_id, "anchors": first, "open": open }),
        ));
        self.bind(handle);
        Element::new("polygon", handle)
    }

    fn whole_path(&mut self, element: &Element, subpaths: &[Vec<Anchor>]) {
        if subpaths.len() < 2 {
            return;
        }
        let starts: Vec<usize> = subpaths
            .iter()
            .scan(0, |at, s| {
                let start = *at;
                *at += s.len();
                Some(start)
            })
            .collect();
        let anchors = self.anchors(subpaths.iter().flatten());
        self.set(
            &element.json(),
            "framePath",
            "framePath",
            json!({ "anchors": anchors, "subpathStarts": starts }),
        );
    }

    fn paint(&mut self, element: &Element, paint: &Paint, opacity: Option<f64>) {
        let el = &element.json();
        // A new path takes the document's default stroke; a fill has none.
        if paint.stroke.is_none() && element.kind == "polygon" {
            self.color(el, "frameStrokeColor", NO_SWATCH);
        }
        if let Some(id) = &paint.fill_color_id {
            self.color(el, "frameFillColor", id);
        }
        if let Some(g) = &paint.gradient {
            self.length(el, "frameGradientFillAngle", round3(g.angle));
            self.length(el, "frameGradientFillLength", round3(g.length));
        }
        if let Some(s) = &paint.stroke {
            self.color(el, "frameStrokeColor", &s.color_id);
            self.length(el, "frameStrokeWeight", s.weight);
        }
        if let Some(o) = opacity {
            self.length(el, "frameOpacity", o);
        }
    }

    fn shadow(&mut self, element: &Element, shadow: Option<&Shadow>) {
        let Some(s) = shadow else {
            return;
        };
        let el = &element.json();
        self.text(el, "frameDropShadowMode", "Drop");
        self.length(el, "frameDropShadowXOffset", round3(s.x_offset));
        self.length(el, "frameDropShadowYOffset", round3(s.y_offset));
        self.length(el, "frameDropShadowSize", round3(s.size));
        self.length(el, "frameDropShadowOpacity", s.opacity_pct);
        self.color(el, "frameDropShadowColor", &s.color_id);
    }

    fn blend(&mut self, element: &Element, blend: Option<&str>) {
        if let Some(b) = blend {
            self.text(&element.json(), "frameBlendMode", b);
        }
    }

    fn inner_shadow(&mut self, element: &Element, shadow: Option<&InnerShadow>) {
        let Some(s) = shadow else {
            return;
        };
        let el = &element.json();
        self.set(el, "frameInnerShadowEnabled", "bool", json!(true));
        // CSS composites an inset shadow normally; InDesign's default is
        // Multiply.
        self.text(el, "frameInnerShadowBlendMode", "Normal");
        self.color(el, "frameInnerShadowColor", &s.color_id);
        self.length(el, "frameInnerShadowOpacity", s.opacity_pct);
        self.length(el, "frameInnerShadowAngle", s.angle);
        self.length(el, "frameInnerShadowDistance", s.distance);
        self.length(el, "frameInnerShadowSize", s.size);
    }

    fn corners(&mut self, element: &Element, radius: f64) {
        let el = &element.json();
        for corner in ["TopLeft", "TopRight", "BottomLeft", "BottomRight"] {
            self.text(el, &format!("frameCornerOption{corner}"), "RoundedCorner");
            self.length(el, &format!("frameCornerRadius{corner}"), radius);
        }
    }

    /// The pixels stand in the document, fitted to the frame.
    fn pixels(&mut self, element: &Element, png: &[u8]) {
        self.push(Op::ReplaceImageBytes {
            element_id: element.id.clone(),
            bytes: png.to_vec(),
        });
    }

    fn plan(&mut self, plan: &Plan, metrics: &[RunMetrics]) {
        let mut made = Made::default();
        for r in &plan.rects {
            let handle = name(&mut self.batch.handles.rects, 'r');
            let el = self.frame(&handle, r.bounds);
            self.paint(&el, &r.paint, r.look.opacity);
            if let Some(radius) = r.corner_radius {
                self.corners(&el, radius);
            }
            self.shadow(&el, r.look.shadow.as_ref());
            self.blend(&el, r.look.blend.as_deref());
            self.inner_shadow(&el, r.look.inner_shadow.as_ref());
            made.rects.push(Some(handle));
        }
        for p in &plan.paths {
            let handle = name(&mut self.batch.handles.paths, 'p');
            let el = self.path(&handle, &p.subpaths, p.open);
            self.whole_path(&el, &p.subpaths);
            self.paint(&el, &p.paint, p.look.opacity);
            self.shadow(&el, p.look.shadow.as_ref());
            self.blend(&el, p.look.blend.as_deref());
            self.inner_shadow(&el, p.look.inner_shadow.as_ref());
            made.paths.push(Some(handle));
        }
        for i in &plan.images {
            let handle = name(&mut self.batch.handles.images, 'i');
            let el = self.frame(&handle, i.bounds);
            self.pixels(&el, &i.png);
            if let Some(o) = i.look.opacity {
                self.length(&el.json(), "frameOpacity", o);
            }
            self.shadow(&el, i.look.shadow.as_ref());
            self.adjustments(&el, &i.adjustments);
            self.blend(&el, i.look.blend.as_deref());
            made.images.push(Some(handle));
        }
        for (i, t) in plan.texts.iter().enumerate() {
            let handle = metrics.get(i).map(|m| self.text_frame(t, m));
            made.texts.push(handle);
        }
        for m in &plan.masks {
            if let Some(target) = made.element(m.target) {
                self.mask(m, &target);
            }
        }
        for g in &plan.groups {
            let handle = self.group(g, &made);
            made.groups.push(handle);
        }
    }

    fn adjustments(&mut self, element: &Element, ops: &[FilterOp]) {
        if !ops.is_empty() {
            self.set(
                &element.json(),
                "frameImageAdjustments",
                "imageAdjustments",
                json!(ops),
            );
        }
    }

    fn text_frame(&mut self, t: &Text, m: &RunMetrics) -> String {
        let handle = name(&mut self.batch.handles.texts, 't');
        let left = t.left + self.left;
        let baseline = t.baseline + self.top;
        // As wide as the run was shaped or as the host measures it.
        let width = m.advance.max(t.advance.unwrap_or(0.0)).max(1.0);
        let bounds = [
            baseline - m.ascender,
            left,
            baseline - m.descender,
            left + width + TEXT_PAD_PT,
        ];
        self.push(Op::InsertTextFrame(
            json!({ "pageId": self.page_id, "bounds": bounds }),
        ));
        self.bind(&handle);
        let story = format!("$h:{handle}");
        self.push(Op::InsertText(
            json!({ "storyId": story, "offset": 0, "text": t.text }),
        ));
        let range = &json!({
            "kind": "storyRange",
            "id": { "story_id": story, "start": 0, "end": t.text.chars().count() },
        });
        self.length(range, "characterFontSize", t.size_pt);
        self.color(range, "characterFillColor", &t.fill_color_id);
        if let Some(family) = &t.family {
            self.text(range, "characterFontFamily", family);
            // A run without a style takes the family's regular face.
            if let Some(style) = t.font_style.as_deref().filter(|s| *s != "Regular") {
                self.text(range, "characterFontStyle", style);
            }
        }
        let el = Element::new("textFrame", &handle);
        if let Some(o) = t.look.opacity {
            self.length(&el.json(), "frameOpacity", o);
        }
        self.shadow(&el, t.look.shadow.as_ref());
        self.blend(&el, t.look.blend.as_deref());
        handle
    }

    fn mask(&mut self, m: &Mask, target: &Element) {
        let handle = name(&mut self.batch.handles.masks, 'm');
        let el = self.frame(&handle, m.bounds);
        let kind = match &m.paint {
            MaskPaint::Gradient {
                gradient_id,
                gradient,
            } => {
                let json = &el.json();
                self.color(json, "frameFillColor", gradient_id);
                self.length(json, "frameGradientFillAngle", round3(gradient.angle));
                self.length(json, "frameGradientFillLength", round3(gradient.length));
                "luminosity"
            }
            MaskPaint::Image { png } => {
                self.pixels(&el, png);
                "alpha"
            }
        };
        self.push(Op::ApplyOpacityMask(json!({
            "targetId": target.json(),
            "maskId": el.json(),
            "maskType": kind,
        })));
    }

    fn group(&mut self, g: &Group, made: &Made) -> Option<String> {
        let mut members: Vec<Value> = g
            .members
            .iter()
            .filter_map(|m| Some(made.element(*m)?.json()))
            .collect();
        if members.is_empty() {
            return None;
        }
        if let Some(clip) = &g.clip {
            // The clip group's top member: geometry only.
            let handle = name(&mut self.batch.handles.clips, 'c');
            let el = self.path(&handle, clip, false);
            self.color(&el.json(), "frameStrokeColor", NO_SWATCH);
            self.whole_path(&el, clip);
            members.push(el.json());
        }
        let handle = name(&mut self.batch.handles.groups, 'g');
        let mut args = json!({ "memberIds": members });
        if g.clip.is_some() {
            args["clip"] = json!(true);
        }
        self.push(Op::CreateGroup(args));
        self.bind(&handle);
        let el = Element::new("group", &handle);
        if let Some(o) = g.look.opacity {
            self.length(&el.json(), "frameOpacity", o);
        }
        self.blend(&el, g.look.blend.as_deref());
        if g.isolate {
            self.set(&el.json(), "groupIsolateBlending", "bool", json!(true));
        }
        Some(handle)
    }
}

/// The names of one plan's items by their place in it; none for one that was
/// not made.
#[derive(Default)]
struct Made {
    rects: Vec<Option<String>>,
    paths: Vec<Option<String>>,
    texts: Vec<Option<String>>,
    images: Vec<Option<String>>,
    groups: Vec<Option<String>>,
}

impl Made {
    fn element(&self, item: ItemRef) -> Option<Element> {
        let (list, kind) = match item.kind {
            Kind::Rect => (&self.rects, "rectangle"),
            Kind::Path => (&self.paths, "polygon"),
            Kind::Text => (&self.texts, "textFrame"),
            Kind::Image => (&self.images, "rectangle"),
            Kind::Group => (&self.groups, "group"),
        };
        Some(Element::new(kind, list.get(item.index)?.as_deref()?))
    }
}
