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
//! What a cached page scene costs, and the scale its pictures are decoded
//! for: the rules the viewer's and the editor worker's scene caches share.
//!
//! A scene holds its pictures by reference (engine ADR 1311). While it is
//! cached, a picture the decoded-picture store has already dropped stays in
//! memory because of it, so a scene budget that counts the encoded streams
//! alone bounds nothing on a page of photographs. Scenes that share a
//! picture share its pixels: a [`SceneLedger`] counts each picture once.

use std::collections::HashMap;

/// What one scene holds.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SceneSize {
    /// Bytes of its encoded streams.
    pub encoded: usize,
    /// Its pictures: each buffer's id and byte length. A picture drawn
    /// twice may be listed twice; the ledger counts it once.
    pub pictures: Vec<(u64, usize)>,
}

/// The bytes a set of cached scenes holds, each picture counted once.
#[derive(Debug, Default)]
pub struct SceneLedger {
    bytes: usize,
    /// Uses and byte length of every picture, by buffer id.
    pictures: HashMap<u64, (usize, usize)>,
}

impl SceneLedger {
    /// A scene joined the cache.
    pub fn add(&mut self, scene: &SceneSize) {
        self.bytes += scene.encoded;
        for &(id, len) in &scene.pictures {
            let (uses, _) = self.pictures.entry(id).or_insert((0, len));
            if *uses == 0 {
                self.bytes += len;
            }
            *uses += 1;
        }
    }

    /// A scene [`SceneLedger::add`] counted left the cache.
    pub fn remove(&mut self, scene: &SceneSize) {
        self.bytes = self.bytes.saturating_sub(scene.encoded);
        for (id, _) in &scene.pictures {
            let Some((uses, len)) = self.pictures.get_mut(id) else {
                continue;
            };
            *uses -= 1;
            if *uses == 0 {
                self.bytes = self.bytes.saturating_sub(*len);
                self.pictures.remove(id);
            }
        }
    }

    /// Every scene left.
    pub fn clear(&mut self) {
        *self = Self::default();
    }

    /// The bytes held.
    pub fn bytes(&self) -> usize {
        self.bytes
    }
}

/// The power of two at or above `px_per_pt`, the scale a page's pictures
/// are decoded for (engine ADR 1311): the level a draw takes changes once
/// per octave, so the scene does too.
pub fn picture_octave(px_per_pt: f32) -> f32 {
    let s = px_per_pt.clamp(1.0 / 64.0, 64.0);
    s.log2().ceil().exp2()
}

/// What `scene` holds.
#[cfg(feature = "vello-backend")]
pub fn scene_size(scene: &vello::Scene) -> SceneSize {
    use std::mem::size_of_val;
    use vello::low_level::vello_encoding::Patch;
    let e = scene.encoding();
    SceneSize {
        encoded: size_of_val(e.path_tags.as_slice())
            + size_of_val(e.path_data.as_slice())
            + size_of_val(e.draw_tags.as_slice())
            + size_of_val(e.draw_data.as_slice())
            + size_of_val(e.transforms.as_slice())
            + size_of_val(e.styles.as_slice()),
        pictures: e
            .resources
            .patches
            .iter()
            .filter_map(|p| match p {
                Patch::Image { image, .. } => Some((image.data.id(), image.data.data().len())),
                _ => None,
            })
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scene(encoded: usize, pictures: &[(u64, usize)]) -> SceneSize {
        SceneSize {
            encoded,
            pictures: pictures.to_vec(),
        }
    }

    #[test]
    fn a_picture_shared_by_scenes_counts_once_until_the_last_leaves() {
        let mut ledger = SceneLedger::default();
        let a = scene(10, &[(1, 1000), (1, 1000), (2, 500)]);
        let b = scene(20, &[(1, 1000)]);
        ledger.add(&a);
        assert_eq!(ledger.bytes(), 1510);
        ledger.add(&b);
        assert_eq!(ledger.bytes(), 1530);
        ledger.remove(&a);
        assert_eq!(ledger.bytes(), 1020);
        ledger.remove(&b);
        assert_eq!(ledger.bytes(), 0);
    }

    #[cfg(feature = "vello-backend")]
    #[test]
    fn a_scene_reports_the_pictures_it_draws() {
        use std::sync::Arc;
        use vello::peniko::{Blob, ImageAlphaType, ImageBrush, ImageData, ImageFormat};
        let picture = ImageBrush::new(ImageData {
            data: Blob::new(Arc::new(vec![0u8; 4 * 4 * 4])),
            format: ImageFormat::Rgba8,
            alpha_type: ImageAlphaType::Alpha,
            width: 4,
            height: 4,
        });
        let mut s = vello::Scene::new();
        s.draw_image(&picture, vello::kurbo::Affine::IDENTITY);
        s.draw_image(&picture, vello::kurbo::Affine::scale(2.0));
        let size = scene_size(&s);
        assert!(size.encoded > 0);
        let mut ledger = SceneLedger::default();
        ledger.add(&size);
        assert_eq!(ledger.bytes(), size.encoded + 64);
    }
}
