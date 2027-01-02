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

//! Web frames laid out: what they take, read off the document first, then
//! the layout on a thread of its own, since the engine keeps its faces and
//! resources per thread and one document's are not another's.

use std::collections::HashSet;
use std::hash::{Hash, Hasher};
use std::panic::{catch_unwind, AssertUnwindSafe};

use bytes::Bytes;
use paged_canvas::{CanvasModel, FontEntry};
use paged_wire::ElementId;
use web_render::fit::PT_PER_PX;
use web_render::inputs::{families_used, font_format, relative_path, styles_used, CssFace};
use web_render::lint::flow_findings;
use web_render::lower::Lowered;
use web_render::source::Overflow;
use web_render::wire::SceneItem;
use web_render::words::say;
use web_render::{fit, flow, flow_syntax, fonts, resources, template};

use crate::named::{named, PLACED};
use crate::source::{bound_values, kind, part, web_frames, WebFrame};

/// The stack the layout runs on: a page's elements nest deeper than the
/// two megabytes a thread has.
const STACK: usize = 64 << 20;

/// What there is to say of a frame: that it cannot be drawn as its source
/// says and why, or a note.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Problem {
    pub frame: String,
    /// Whether it is a note: nothing is wrong.
    pub note: bool,
    pub message: String,
}

/// A face a frame's text is set in.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Face {
    pub family: String,
    pub style: Option<String>,
    pub bytes: Bytes,
}

impl From<Face> for FontEntry {
    fn from(face: Face) -> FontEntry {
        FontEntry {
            family: face.family,
            style: face.style,
            bytes: face.bytes,
        }
    }
}

/// One flow of a source: the selector of what flows, and its frames with
/// their sizes in CSS px.
#[derive(Debug, Hash)]
struct Flow {
    root: Option<String>,
    frames: Vec<(String, (u32, u32))>,
}

/// One source, ready for the engine.
#[derive(Debug)]
struct Page {
    frame: String,
    html: String,
    overflow: Overflow,
    /// Whether the source is threaded: each flow is laid out over its frames.
    threaded: bool,
    /// Whether this frame's view of a threaded source is asked for, not the
    /// flow, and a frame that grows is left to the host.
    alone: bool,
    flows: Vec<Flow>,
}

/// Everything drawing a document's web frames takes.
#[derive(Debug, Default)]
pub struct Inputs {
    pages: Vec<Page>,
    /// The document's faces the sources name.
    faces: Vec<Face>,
    /// Faces the sources load themselves, by the names a run gives them.
    own_faces: Vec<Face>,
    resources: Vec<(String, Bytes)>,
    problems: Vec<Problem>,
}

/// A frame's content.
#[derive(Debug)]
pub struct DrawnFrame {
    /// The frame it stands in.
    pub frame: String,
    pub content: Lowered,
    /// The height its content takes, in points, where the frame grows with
    /// it.
    pub grown: Option<f64>,
}

/// The web frames of a document, drawn.
#[derive(Debug, Default)]
pub struct Drawn {
    pub frames: Vec<DrawnFrame>,
    /// The faces the text is set in that the document need not have: the
    /// sources' own and the engine's.
    pub faces: Vec<Face>,
    pub problems: Vec<Problem>,
    /// Whether a frame, or a chain of them, has more content than it shows.
    pub overset: bool,
}

impl Inputs {
    /// Read what the web frames of `model` take.
    pub fn read(model: &CanvasModel) -> Inputs {
        let (frames, unreadable) = web_frames(model);
        let mut out = Inputs::of(model, &frames);
        out.problems
            .extend(unreadable.into_iter().map(|frame| Problem {
                frame,
                note: false,
                message: "its HTML cannot be read".into(),
            }));
        out
    }

    /// What the frame `frame` shows by itself: the beginning of its source
    /// where that is threaded.
    pub fn alone(model: &CanvasModel, frame: &WebFrame) -> Inputs {
        let mut out = Inputs::of(model, std::slice::from_ref(frame));
        for page in &mut out.pages {
            page.alone = true;
            page.flows.truncate(1);
        }
        out.problems.retain(|p| !p.note);
        out
    }

    /// [`Inputs::read`] of `frames` alone.
    pub fn of(model: &CanvasModel, frames: &[WebFrame]) -> Inputs {
        let mut out = Inputs::default();
        let (mut asked, mut held) = (HashSet::new(), HashSet::new());
        for frame in frames {
            let page = out.page(model, frame);
            for family in families_used(&page.html) {
                for style in styles_used(&page.html) {
                    if !asked.insert((family.to_lowercase(), style)) {
                        continue;
                    }
                    let face = model.resolve_face(&family, style);
                    if let Some(face) = face.filter(|f| !f.substituted) {
                        out.faces.push(Face {
                            family: family.clone(),
                            style: style.map(str::to_string),
                            bytes: face.bytes,
                        });
                    }
                }
            }
            // What is not there the engine reports.
            let named = named(&page.html, |key| match key.strip_prefix(PLACED) {
                Some(id) => model.placed_asset_bytes(id).map(|(.., b)| b.into()),
                None => part(model, &format!("resources/{key}")).map(Bytes::from),
            });
            for (key, bytes) in named.files {
                if held.insert(key.clone()) {
                    out.resources.push((key, bytes));
                }
            }
            for rule in named.faces {
                out.own_face(&page.frame, &rule);
            }
            out.pages.push(page);
        }
        out
    }

    /// Whether the document has no web frame.
    pub fn is_empty(&self) -> bool {
        self.pages.is_empty() && self.problems.is_empty()
    }

    /// What names this state of the frames: the same key draws the same.
    pub fn key(&self) -> u64 {
        let mut h = std::hash::DefaultHasher::new();
        for p in &self.pages {
            (&p.frame, &p.html, p.overflow, p.threaded, &p.flows).hash(&mut h);
        }
        (&self.faces, &self.own_faces, &self.resources).hash(&mut h);
        h.finish()
    }

    /// The document a source makes the engine lay out, and its frames.
    fn page(&mut self, model: &CanvasModel, frame: &WebFrame) -> Page {
        let raw = frame.id.raw_id().to_string();
        let rendered = template::render(
            &frame.source,
            &bound_values(model, &frame.id, &frame.source),
        );
        let groups = frame.source.flow_groups(&kind(&frame.id), &raw);
        let threaded = frame.source.flow.is_some();
        let notes = threaded.then(|| flow_findings(&rendered.css));
        let said = rendered.diagnostics.into_iter();
        for d in said.chain(notes.into_iter().flatten()) {
            self.problem(&raw, d.severity == "info", d.message);
        }
        let flows = groups.into_iter().map(|g| Flow {
            root: flow_syntax::flow_selector(&rendered.css, &g.name),
            // A frame that is gone is skipped; an undo may bring it back.
            frames: g
                .frames
                .into_iter()
                .filter_map(|(kind, id)| {
                    let address = ElementId::parse(&format!("{kind}:{id}"))?;
                    let found = model.element_geometry(&[address]);
                    let [top, left, bottom, right] = found.first()?.bounds.map(f64::from);
                    Some((
                        id,
                        (fit::frame_px(right - left), fit::frame_px(bottom - top)),
                    ))
                })
                .collect(),
        });
        Page {
            html: frame.source.compose(&rendered.html, &rendered.css),
            frame: raw,
            overflow: frame.source.overflow,
            threaded,
            alone: false,
            flows: flows.collect(),
        }
    }

    fn problem(&mut self, frame: &str, note: bool, message: String) {
        let problem = Problem {
            frame: frame.to_string(),
            note,
            message,
        };
        if !self.problems.contains(&problem) {
            self.problems.push(problem);
        }
    }

    /// The first file of an `@font-face` rule that page text can be set in.
    /// The engine loads it by itself; the page needs it by name.
    fn own_face(&mut self, frame: &str, rule: &CssFace) {
        let mut other = None;
        for src in &rule.srcs {
            let bytes = if src
                .get(..5)
                .is_some_and(|s| s.eq_ignore_ascii_case("data:"))
            {
                resources::decode_data_url(src).map(Bytes::from)
            } else {
                relative_path(src, &rule.base).and_then(|path| {
                    let held = self.resources.iter().find(|(key, _)| *key == path);
                    held.map(|(_, bytes)| bytes.clone())
                })
            };
            let Some(bytes) = bytes else {
                continue;
            };
            match font_format(&bytes) {
                Some("sfnt") => {
                    let own = fonts::own_family(&bytes)
                        .filter(|own| !own.eq_ignore_ascii_case(&rule.family));
                    for family in std::iter::once(rule.family.clone()).chain(own) {
                        let face = Face {
                            family,
                            style: rule.style.clone(),
                            bytes: bytes.clone(),
                        };
                        if !self.own_faces.contains(&face) {
                            self.own_faces.push(face);
                        }
                    }
                    return;
                }
                format => other = other.or(format),
            }
        }
        if let Some(format @ ("woff" | "woff2")) = other {
            let format = format.to_uppercase();
            let of = [("family", rule.family.as_str()), ("format", &format)];
            self.problem(frame, false, say("web.resources.faceFormat", &of));
        }
    }

    /// Lay the frames out.
    pub fn draw(mut self) -> Drawn {
        let problems = std::mem::take(&mut self.problems);
        if self.pages.is_empty() {
            return Drawn {
                problems,
                ..Drawn::default()
            };
        }
        let mut out = self.on_engine(Inputs::lay_out).unwrap_or_default();
        out.problems.splice(0..0, problems);
        out
    }

    /// How many frames as large as its first one the first source takes.
    pub fn pages_needed(self) -> usize {
        let count = |inputs: Inputs| {
            let flow = inputs
                .pages
                .first()
                .and_then(|p| p.flows.first().map(|f| (p, f)));
            let (page, flow) = flow?;
            let (_, size) = flow.frames.first()?;
            Some(flow::pages_needed(&page.html, *size, flow.root.as_deref()))
        };
        self.on_engine(count).flatten().unwrap_or(1)
    }

    /// Run `work` on a layout engine that has the faces and the files; `None`
    /// where the engine fails.
    fn on_engine<T: Send + 'static>(
        self,
        work: impl FnOnce(Inputs) -> T + Send + 'static,
    ) -> Option<T> {
        let engine = std::thread::Builder::new()
            .name("web frames".into())
            .stack_size(STACK)
            .spawn(move || {
                for face in &self.faces {
                    fonts::register_font(&face.bytes, Some(&face.family));
                }
                for (url, bytes) in &self.resources {
                    resources::register_resource(url, bytes);
                }
                work(self)
            });
        engine.ok()?.join().ok()
    }

    fn lay_out(self) -> Drawn {
        let mut out = Drawn::default();
        for page in &self.pages {
            // The engine is young: one page it fails on costs that page.
            if catch_unwind(AssertUnwindSafe(|| page.lay_out(&mut out))).is_err() {
                out.problem(page, "the layout engine failed on its HTML".into());
            }
        }
        out.faces = self.own_faces;
        out.faces.push(Face {
            family: fonts::BUNDLED_FAMILY.into(),
            style: None,
            bytes: Bytes::from_static(fonts::INTER_REGULAR),
        });
        // Only what a run names: a face nobody uses is not the page's.
        let mut named = HashSet::new();
        for frame in &out.frames {
            for item in &frame.content.layer.items {
                if let SceneItem::Text(t) = item {
                    named.extend(t.family.as_deref().map(str::to_lowercase));
                }
            }
        }
        out.faces
            .retain(|f| named.contains(&f.family.to_lowercase()));
        out
    }
}

impl Page {
    fn lay_out(&self, out: &mut Drawn) {
        let mut overset = None;
        if self.threaded && !self.alone {
            for flow in &self.flows {
                let sizes: Vec<(u32, u32)> = flow.frames.iter().map(|(_, size)| *size).collect();
                if sizes.is_empty() {
                    continue;
                }
                let (drawn, more) =
                    flow::render_and_lower_flow(&self.html, &sizes, flow.root.as_deref());
                for ((frame, _), content) in flow.frames.iter().zip(drawn) {
                    out.frames.push(DrawnFrame {
                        frame: frame.clone(),
                        content,
                        grown: None,
                    });
                }
                self.misses(out);
                if more {
                    overset = Some("web.render.flowOverset");
                }
            }
        } else if let Some((frame, (width, height))) =
            self.flows.first().and_then(|f| f.frames.first())
        {
            let fit = fit::render(&self.html, *width, *height, self.overflow);
            self.misses(out);
            let taller = fit.content_height_px.is_some_and(|h| h > height + 1);
            if fit.overset == Some(true) || (taller && !self.alone) {
                overset = Some(match self.overflow {
                    Overflow::Thread if !self.threaded => "web.render.continuesPast",
                    Overflow::Shrink => "web.render.shrinkClipped",
                    _ => "web.render.clipped",
                });
            }
            out.frames.push(DrawnFrame {
                frame: frame.clone(),
                content: fit.lowered,
                grown: fit.content_height_px.map(|h| f64::from(h) * PT_PER_PX),
            });
        }
        if let Some(key) = overset {
            out.overset = true;
            out.problem(self, say(key, &[]));
        }
    }

    /// Say what the last layout asked for and nothing answered.
    fn misses(&self, out: &mut Drawn) {
        for url in resources::take_resource_misses() {
            let key = if url.contains("://") {
                "web.resources.networkResource"
            } else {
                "web.resources.missingResource"
            };
            out.problem(self, say(key, &[("url", &url)]));
        }
    }
}

impl Drawn {
    fn problem(&mut self, page: &Page, message: String) {
        let problem = Problem {
            frame: page.frame.clone(),
            note: false,
            message,
        };
        if !self.problems.contains(&problem) {
            self.problems.push(problem);
        }
    }
}

impl DrawnFrame {
    /// The content as the engine's scene layer.
    pub fn layer(&self) -> paged_compose::SceneLayer {
        // The two types are one by their JSON (`web_render::wire`), which is
        // how a layer gets from the editor to the engine; pixels go straight.
        let item = |item: &SceneItem| match item {
            SceneItem::Image {
                rgba,
                width,
                height,
                x,
                y,
                w,
                h,
            } => Some(paged_compose::SceneItem::Image {
                rgba: rgba.clone().into(),
                width: *width,
                height: *height,
                x: *x,
                y: *y,
                w: *w,
                h: *h,
            }),
            other => serde_json::from_value(serde_json::to_value(other).ok()?).ok(),
        };
        paged_compose::SceneLayer {
            items: self.content.layer.items.iter().filter_map(item).collect(),
        }
    }
}
