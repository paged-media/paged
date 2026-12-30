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

//! A frame's image as the object model holds it: the layers its stored
//! revision has, or its picture opened flat. A frame never changes; a write
//! makes the next one, with what the document has to store for it (image
//! ADRs 462 and 497).

use std::collections::BTreeMap;
use std::sync::Arc;

use image_gpu::GpuContext;
use paged_action::sha256_hex;

use super::edit::{Edit, ObjectOp};
use super::filter::GivenSelection;
use super::record::{self, Marker, Record};
use super::source::Blobs;
use crate::layers::LayerStack;

/// A stored revision, its parts read and checked.
pub struct StoredRevision {
    pub record: Record,
    pub manifest: Arc<[u8]>,
    /// In slot order.
    pub buffers: Vec<Arc<[u8]>>,
}

impl StoredRevision {
    /// Read the revision `record` names, each buffer by the hash it is named
    /// with.
    pub fn read<'p>(
        path: &str,
        part: impl Fn(&str) -> Option<&'p [u8]>,
    ) -> Result<StoredRevision, String> {
        let raw = part(path).ok_or_else(|| format!("the stored session {path} is missing"))?;
        let record = Record::read(path, raw)?;
        let read = |sha: &String| record::checked(sha, part(&record::blob_path(sha)));
        Ok(StoredRevision {
            manifest: read(&record.manifest)?,
            buffers: record.buffers.iter().map(read).collect::<Result<_, _>>()?,
            record,
        })
    }
}

/// One frame's image.
pub struct Frame {
    pub(super) id: String,
    pub(super) stack: LayerStack,
    pub(super) marker: Option<Marker>,
    /// The hash of the picture the frame shows.
    placed: String,
    /// Its resolution, kept by every picture made of it.
    ppi: Option<f32>,
    pub(super) sources: BTreeMap<String, String>,
    /// The buffers its revision is stored in, with their hashes: what a
    /// write shares with it is neither hashed nor stored again.
    stored: Vec<(Arc<[u8]>, String)>,
}

/// What a write leaves: the next frame, and what the document stores for it
/// in one undo step.
pub struct Plan {
    pub frame: Frame,
    /// New parts (the buffers this frame's revision did not have, then the
    /// record).
    pub parts: Vec<(String, Arc<[u8]>)>,
    /// The picture the frame shows now.
    pub picture: Vec<u8>,
    /// The value of the frame's label ([`record::LABEL_KEY`]).
    pub label: String,
    /// The canvas operations in it, by name, in order: what a selection
    /// kept for the frame follows ([`super::Selection::after`]).
    pub canvas: Vec<String>,
    /// The layer each creation made, or was made on, in order.
    pub created: Vec<u32>,
}

/// The layers of a picture that has none stored: one, at the picture's own
/// depth, in its own colour space.
fn open_flat(picture: &[u8]) -> Result<LayerStack, String> {
    let img = crate::ingest::decode_rgba8(picture).map_err(super::why)?;
    let mut stack =
        LayerStack::from_image_px(img.width, img.height, img.rgba).map_err(super::why)?;
    if let Ok(Some(inks)) = crate::flat_inks::flat_inks(picture) {
        stack.adopt_flat_inks(&inks);
    } else if picture.starts_with(b"8BPS") {
        let mode = image_psd::PsdFile::parse(picture)
            .ok()
            .and_then(|f| crate::color_mode::DocMode::of_psd(&f));
        if let Some(mode) = mode.filter(|m| m.rgb_profile().is_some()) {
            stack.adopt_mode(mode);
        }
    }
    Ok(stack)
}

impl Frame {
    /// Open frame `id`, which shows `picture`, whose SHA-256 is `placed`.
    /// `marker` is its label's, and `stored` reads the revision it names when
    /// that revision composed this picture. A picture changed since, or a
    /// revision that cannot be read, opens flat.
    pub fn open(
        id: &str,
        picture: &[u8],
        placed: String,
        marker: Option<Marker>,
        stored: impl FnOnce(&str) -> Result<StoredRevision, String>,
    ) -> Result<Frame, String> {
        let kept = marker
            .as_ref()
            .and_then(|m| m.record_of(&placed))
            .and_then(|path| stored(path).ok());
        let mut frame = Frame {
            id: id.to_string(),
            stack: match &kept {
                Some(s) => LayerStack::import(&s.manifest, &s.buffers).map_err(super::why)?,
                None => open_flat(picture)?,
            },
            marker,
            placed,
            ppi: crate::readouts::read_ppi(picture),
            sources: BTreeMap::new(),
            stored: Vec::new(),
        };
        if let Some(s) = kept {
            frame.stack.rerender_smart(&s.record.pending_render);
            frame.sources = s.record.sources;
            frame.stored = s.buffers.into_iter().zip(s.record.buffers).collect();
        }
        Ok(frame)
    }

    /// The hash of the picture the frame shows.
    pub fn placed(&self) -> &str {
        &self.placed
    }

    /// The bytes of the layers it keeps in memory.
    pub fn weight(&self) -> usize {
        self.stack.weight()
    }

    /// The part its revision is stored in, when the frame shows it.
    pub fn record(&self) -> Option<&str> {
        self.marker.as_ref()?.record_of(&self.placed)
    }

    /// Carry out `ops` on a copy, in order, and compose its picture. The
    /// reason when one of them cannot be done, or the result cannot be
    /// composed here: nothing is written then.
    pub async fn plan(
        &self,
        ctx: Option<&GpuContext>,
        ops: &[ObjectOp],
        blobs: Blobs<'_>,
        selection: GivenSelection<'_>,
    ) -> Result<Plan, String> {
        let mut edit = Edit {
            ctx,
            frame: &self.id,
            stack: self.stack.fork(),
            sources: self.sources.clone(),
            canvas: Vec::new(),
            created: Vec::new(),
        };
        for op in ops {
            edit.apply(op, blobs, selection).await?;
        }
        let Edit {
            mut stack,
            sources,
            canvas,
            created,
            ..
        } = edit;
        if let Some(why) = stack.smart_pending().first() {
            let name = &stack.layers()[*why].name;
            return Err(format!(
                "the smart object \"{name}\" has smart filters, which run in the editor"
            ));
        }
        if ctx.is_none() {
            if let Some(why) = stack.needs_a_device() {
                return Err(format!("{NEEDS_A_DEVICE}: it has {why}"));
            }
        }
        stack.refresh_fills(ctx).await.map_err(super::why)?;
        let picture = crate::output::frame_picture(&stack, ctx, self.ppi)
            .await
            .map_err(super::why)?;
        // Its steps are the document's.
        stack.clear_history();
        let plan = self.store(stack, sources, picture)?;
        Ok(Plan {
            canvas,
            created,
            ..plan
        })
    }

    /// Name and store what a write made.
    fn store(
        &self,
        stack: LayerStack,
        sources: BTreeMap<String, String>,
        picture: Vec<u8>,
    ) -> Result<Plan, String> {
        let (manifest, buffers) = stack.export();
        let manifest: Arc<[u8]> = manifest.into();
        let mut parts = Vec::new();
        let manifest_sha = sha256_hex(&manifest);
        let mut sizes = vec![manifest.len() as u64];
        parts.push((record::blob_path(&manifest_sha), manifest));
        let mut stored: Vec<(Arc<[u8]>, String)> = Vec::with_capacity(buffers.len());
        for buffer in buffers {
            sizes.push(buffer.len() as u64);
            let same = |(b, _): &&(Arc<[u8]>, String)| Arc::ptr_eq(b, &buffer);
            let known = self.stored.iter().chain(&stored).find(same);
            let sha = match known.map(|(_, sha)| sha.clone()) {
                Some(sha) => sha,
                None => {
                    let sha = sha256_hex(&buffer);
                    parts.push((record::blob_path(&sha), Arc::clone(&buffer)));
                    sha
                }
            };
            stored.push((buffer, sha));
        }
        let baked = sha256_hex(&picture);
        let record = Record {
            v: 1,
            width: stack.width(),
            height: stack.height(),
            manifest: manifest_sha,
            buffers: stored.iter().map(|(_, sha)| sha.clone()).collect(),
            sizes,
            baked: baked.clone(),
            sources: sources.clone(),
            pending_render: Vec::new(),
        };
        let rev = self.marker.as_ref().map_or(0, |m| m.rev) + 1;
        let kept = record::store(&self.id, rev, &record);
        parts.push((kept.path, kept.record.into()));
        Ok(Plan {
            parts,
            picture,
            label: kept.marker.write(),
            canvas: Vec::new(),
            created: Vec::new(),
            frame: Frame {
                id: self.id.clone(),
                stack,
                marker: Some(kept.marker),
                placed: baked,
                ppi: self.ppi,
                sources,
                stored,
            },
        })
    }
}

/// How a refusal begins that a device would lift.
pub const NEEDS_A_DEVICE: &str = "this image cannot be composed without a GPU";
