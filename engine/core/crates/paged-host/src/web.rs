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

//! The web frames of a document, drawn and baked without an editor (engine
//! ADR 1545, web ADR 418).
//!
//! A web frame is a frame with HTML on its label. Its content is a scene
//! layer, which no file holds: whatever draws pages here, or checks them,
//! has [`DocSession::show_web_frames`] lay the HTML out first, as the editor
//! does for its canvas. That is no edit: nothing to undo, nothing to save.

use paged_canvas::channel::{MainToWorkerKind, WorkerToMainKind};
use paged_canvas::FontEntry;
use paged_store::fonts::CarriedFace;
use paged_wire::ElementId;
use serde_json::{json, Value};
use web_file::{Baked, Drawn, Face, Inputs, Problem};

use crate::error::{Error, Result};
use crate::expect_reply;
use crate::session::{DocSession, Notice};

/// Who the layers are of: the module, as its bundle calls itself.
const OWNER: &str = "media.paged.web";

/// The state of a document's web frames that is on its pages.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Shown {
    key: u64,
    layers: usize,
}

impl DocSession {
    /// Draw the document's web frames in their frames, as they are now.
    /// What cannot be drawn is said as a notice; a document without one, or
    /// whose frames are drawn already, costs a look at its labels.
    pub fn show_web_frames(&mut self) -> Result<()> {
        let model = self.model()?;
        let held = model.scene_layer_ids().len();
        let inputs = Inputs::read(model);
        if inputs.is_empty() && self.web_shown.is_none() {
            return Ok(());
        }
        let key = inputs.key();
        if self.web_shown == Some(Shown { key, layers: held }) {
            return Ok(());
        }
        let drawn = inputs.draw();
        let layers = drawn.frames.iter().map(|f| (f.frame.clone(), f.layer()));
        let layers: Vec<_> = layers.collect();
        self.web_shown = Some(Shown {
            key,
            layers: layers.len(),
        });
        let faces = drawn.faces.into_iter().map(FontEntry::from).collect();
        self.model_mut()?
            .replace_scene_layers_as(OWNER, layers, faces)
            .map_err(|e| Error::engine(format!("draw the web frames: {e:?}")))?;
        self.say_web_problems(drawn.problems);
        Ok(())
    }

    fn say_web_problems(&mut self, problems: Vec<Problem>) {
        for problem in problems.into_iter().filter(|p| !p.note) {
            let Problem { frame, message, .. } = problem;
            self.notice(Notice::WebFrame { frame, message });
        }
    }

    /// The addresses of the document's web frames, in page order.
    pub fn web_frames(&self) -> Result<Vec<String>> {
        let (frames, _) = web_file::web_frames(self.model()?);
        Ok(frames.iter().filter_map(|f| f.id.to_address()).collect())
    }

    /// Put the content of the web frame `frame` on the page as page items,
    /// in one undo step: what the editor's Bake to Document does. The frame
    /// keeps its HTML. Answers `{ items, leftOut }`, the second what has no
    /// counterpart among the items, by kind.
    pub fn bake_web_frame(&mut self, frame: &str) -> Result<Value> {
        let id = crate::link::frame_address(frame)?;
        let (baked, problems) = self
            .bake_web(id.raw_id())?
            .ok_or_else(|| Error::invalid(format!("{frame} holds no HTML")))?;
        self.say_web_problems(problems);
        Ok(json!({ "items": baked.items, "leftOut": baked.left_out }))
    }

    /// [`Self::bake_web_frame`] of the frame with the id `id`: what it made,
    /// and what there is to say of it. None where it holds no HTML.
    pub(crate) fn bake_web(&mut self, id: &str) -> Result<Option<(Baked, Vec<Problem>)>> {
        let model = self.model()?;
        let Some(web) = web_file::objects::web_frame(model, id) else {
            return Ok(None);
        };
        let drawn = Inputs::of(model, &[web]).draw();
        self.carry_faces(&drawn)?;
        let mut baked = web_file::bake(self.model()?, &drawn).map_err(Error::engine)?;
        if let Some(mutation) = baked.mutation.take() {
            let reply = self.send(MainToWorkerKind::Mutate(mutation))?;
            crate::link::applied(reply, "bake the web frame")?;
        }
        Ok(Some((baked, drawn.problems)))
    }

    /// Have the document carry the faces of `drawn` it lacks, which text
    /// made of it names (engine ADR 1535).
    fn carry_faces(&mut self, drawn: &Drawn) -> Result<()> {
        let model = self.model()?;
        let lacks = |f: &&Face| {
            let face = model.resolve_face(&f.family, f.style.as_deref());
            face.is_none_or(|r| r.substituted)
        };
        let lacking: Vec<Face> = drawn.faces.iter().filter(lacks).cloned().collect();
        self.carry_also(lacking)
    }

    /// Set the text an editor's bake made in the faces it kept for it,
    /// where the document carries none of its own.
    pub(crate) fn carry_kept_faces(&mut self) -> Result<()> {
        let carried = self.model()?.carried_fonts();
        let families = carried.iter().map(|f| f.family.clone()).collect();
        let kept = web_file::kept_faces(self.model()?, &families);
        self.carry_also(kept)
    }

    fn carry_also(&mut self, faces: Vec<Face>) -> Result<()> {
        if faces.is_empty() {
            return Ok(());
        }
        let model = self.model_mut()?;
        let held = model.carried_fonts().iter().map(|f| CarriedFace {
            family: f.family.clone(),
            style: f.style.clone(),
            bytes: f.bytes.clone(),
        });
        let more = faces.into_iter().map(|f| CarriedFace {
            family: f.family,
            style: f.style,
            bytes: f.bytes,
        });
        let all: Vec<CarriedFace> = held.chain(more).collect();
        model
            .carry_fonts(&all)
            .map_err(|e| Error::engine(format!("carry the text's faces: {e:?}")))?;
        Ok(())
    }

    /// Put the HTML file `bytes` into the frame `frame`, the files it names
    /// read with `beside`: one undo step. Answers what it lost.
    pub(crate) fn place_html(
        &mut self,
        frame: &ElementId,
        bytes: &[u8],
        beside: web_file::Beside,
    ) -> Result<Vec<String>> {
        let placing = web_file::place(self.model()?, frame, bytes, beside);
        self.write_web_parts(placing.parts)?;
        let reply = self.send(MainToWorkerKind::Mutate(placing.mutation))?;
        crate::link::applied(reply, "place the HTML file")?;
        Ok(placing.lost.into_iter().map(|loss| loss.message).collect())
    }

    /// Write container parts of the module, which a label then points at.
    pub(crate) fn write_web_parts(
        &mut self,
        parts: impl IntoIterator<Item = (String, Vec<u8>)>,
    ) -> Result<()> {
        for (path, bytes) in parts {
            let reply = self.send(MainToWorkerKind::WritePagedPart {
                path: path.clone(),
                bytes: bytes.into(),
                caller: None,
            })?;
            expect_reply!(reply, WorkerToMainKind::PagedPartWritten { .. } => (),
                format!("write {path}"))?;
        }
        Ok(())
    }
}
