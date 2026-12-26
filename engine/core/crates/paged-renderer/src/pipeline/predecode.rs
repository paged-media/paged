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

//! The pictures of a document's first build, decoded side by side before
//! the pages are drawn. Drawing meets them one after another, and decoding
//! took a third of the time a document with photographs opens in. What is
//! decoded here lands in the build's cache, where drawing finds it; a
//! picture that does not decode is left to the drawing, which reports it.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicUsize, Ordering};

use bytes::Bytes;
use paged_color::cms::Rendering;
use paged_compose::DecodedImage;
use paged_scene::Document;

use super::image_decode::{decode_image_bytes_with, is_eps, is_svg_magic, DECODE_MAX_RASTER_PX};
use super::images::{image_rendering, inline_image_cache_key, rendering_key};
use super::PipelineOptions;

/// The most threads that decode, and so the most decoders' scratch memory
/// held at once.
const MAX_THREADS: usize = 8;

struct Wanted {
    key: String,
    bytes: Bytes,
    rendering: Rendering,
}

/// Decode the embedded pictures the visible frames of `document` show into
/// `cache`, unless an earlier build filled it. In a browser a picture is
/// decoded when it is drawn, so there is nothing to do ahead.
pub(super) fn decode_ahead(
    document: &Document,
    options: &PipelineOptions,
    visible: impl Fn(Option<&str>) -> bool,
    cache: &mut HashMap<String, DecodedImage>,
) {
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get().min(MAX_THREADS));
    if cfg!(target_arch = "wasm32") || threads < 2 || !cache.is_empty() {
        return;
    }
    let wanted = wanted(document, options, visible);
    if wanted.len() < 2 {
        return;
    }
    let next = AtomicUsize::new(0);
    let work = || {
        let mut done = Vec::new();
        while let Some(w) = wanted.get(next.fetch_add(1, Ordering::Relaxed)) {
            let decoded = decode_image_bytes_with(&w.bytes, DECODE_MAX_RASTER_PX, w.rendering);
            done.extend(decoded.map(|d| (w, d)));
        }
        done
    };
    let decoded: Vec<(&Wanted, DecodedImage)> = std::thread::scope(|scope| {
        let jobs: Vec<_> = (0..threads.min(wanted.len()))
            .map(|_| scope.spawn(work))
            .collect();
        // A thread that failed leaves its pictures to the drawing.
        jobs.into_iter()
            .filter_map(|job| job.join().ok())
            .flatten()
            .collect()
    });
    paged_compose::perf::count(|c| c.pipeline_image_decodes += decoded.len() as u64);
    for (w, mut image) in decoded {
        if image.encoded == w.bytes {
            image.encoded = w.bytes.clone();
        }
        cache.insert(w.key.clone(), image);
    }
}

fn wanted(
    document: &Document,
    options: &PipelineOptions,
    visible: impl Fn(Option<&str>) -> bool,
) -> Vec<Wanted> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for parsed in &document.spreads {
        let spread = &parsed.spread;
        let mut add = |id: &Option<String>, layer: &Option<String>, bytes: &Option<Bytes>| {
            // A frame without an id is not a document's.
            let (Some(id), Some(bytes)) = (id.as_deref(), bytes) else {
                return;
            };
            // These draw from their vectors.
            let vector = is_svg_magic(bytes) || is_eps(bytes) || bytes.starts_with(b"%PDF");
            if vector || !visible(layer.as_deref()) {
                return;
            }
            let rendering = image_rendering(options, spread.image_metadata.get(id));
            let base = inline_image_cache_key(Some(id), bytes);
            let key = rendering_key(&base, rendering).into_owned();
            if seen.insert(key.clone()) {
                out.push(Wanted {
                    key,
                    bytes: bytes.clone(),
                    rendering,
                });
            }
        };
        for f in spread.rectangles.iter().filter(|f| f.visible) {
            add(&f.self_id, &f.item_layer, &f.image_bytes);
        }
        for f in spread.ovals.iter().filter(|f| f.visible) {
            add(&f.self_id, &f.item_layer, &f.image_bytes);
        }
        for f in spread.polygons.iter().filter(|f| f.visible) {
            add(&f.self_id, &f.item_layer, &f.image_bytes);
        }
    }
    out
}
