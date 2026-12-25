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

//! The GPU screen's scene cache is keyed by page AND view (editor ADR
//! 287): a view switch never serves another view's scene, switching back
//! finds the earlier one, and an edit drops every view of the page.

use paged_canvas::ViewMode;
use paged_canvas_wasm::scene_cache::{paged_gpu_bucket, picture_octave, SceneCache, SceneView};

#[test]
#[allow(non_snake_case)]
fn each_view_has_its_own_scene_of_a_page__feat__the_renderer_view_modes() {
    let mut cache: SceneCache<&'static str> = SceneCache::new(8);
    let preview = SceneView::for_page(ViewMode::Preview, false, false, 2.0);
    let outline = SceneView::for_page(ViewMode::Outline, false, false, 2.0);
    assert_ne!(preview, outline);
    cache.insert((1, 0, preview), "preview");
    assert!(
        cache.get((1, 0, outline)).is_none(),
        "Outline must not reuse Preview"
    );
    cache.insert((1, 0, outline), "outline");
    assert_eq!(cache.get((1, 0, preview)), Some(&"preview"));
    assert_eq!(cache.get((1, 0, outline)), Some(&"outline"));
    // An edit of page 0 drops both; page 1 keeps its scene.
    cache.insert((1, 1, preview), "other page");
    cache.invalidate_pages(1, &[0]);
    assert!(!cache.contains((1, 0, preview)) && !cache.contains((1, 0, outline)));
    assert!(cache.contains((1, 1, preview)));
}

#[test]
fn outline_scenes_are_rebuilt_per_zoom_bucket_not_per_frame() {
    // Hairlines are one device pixel at the scale the scene was built
    // for, so the key carries the scale's quarter-octave bucket.
    let a = SceneView::for_page(ViewMode::Outline, false, false, 2.0);
    let b = SceneView::for_page(ViewMode::Outline, false, false, 2.05);
    let c = SceneView::for_page(ViewMode::Outline, false, false, 3.0);
    assert_eq!(a, b, "a small zoom step keeps the scene");
    assert_ne!(a, c, "a larger one rebuilds it");
    assert_eq!(a.scale(), Some(2.0));
    // Preview scenes are vector scenes at any zoom.
    assert_eq!(
        SceneView::for_page(ViewMode::Preview, false, false, 2.0),
        SceneView::for_page(ViewMode::Preview, false, false, 7.0)
    );
}

#[test]
fn overprint_preview_rasterises_only_pages_that_overprint() {
    assert_eq!(
        SceneView::for_page(ViewMode::OverprintPreview, false, false, 2.0),
        SceneView::Knockout,
        "a page with no overprint draws the same in both modes"
    );
    assert!(matches!(
        SceneView::for_page(ViewMode::OverprintPreview, true, false, 2.0),
        SceneView::OverprintRaster(_)
    ));
    // Preview and Pixel Preview draw overprints as knockouts.
    assert_eq!(
        SceneView::for_page(ViewMode::Preview, true, false, 2.0),
        SceneView::Knockout
    );
    assert_eq!(
        SceneView::for_page(ViewMode::PixelPreview, true, false, 2.0),
        SceneView::Knockout
    );
}

#[test]
fn the_bucket_matches_the_rasterizers_and_the_budget_evicts_lru() {
    for s in [0.3f32, 1.0, 1.3, 2.7, 9.9] {
        assert_eq!(
            paged_gpu_bucket(s),
            paged_gpu::view::outline_scale_bucket(s),
            "{s}"
        );
    }
    let mut cache: SceneCache<u32> = SceneCache::new(2);
    cache.insert((1, 0, SceneView::Knockout), 0);
    cache.insert((1, 1, SceneView::Knockout), 1);
    cache.get((1, 0, SceneView::Knockout));
    cache.insert((1, 2, SceneView::Knockout), 2);
    assert!(cache.contains((1, 0, SceneView::Knockout)));
    assert!(
        !cache.contains((1, 1, SceneView::Knockout)),
        "least recent goes"
    );
    cache.set_max_entries(1);
    assert_eq!(cache.len(), 1);
}

#[test]
fn a_page_with_pictures_is_rebuilt_per_octave_of_zoom() {
    // Engine ADR 1311: its pictures are decoded for the octave's scale, so
    // a zoom inside an octave keeps the scene and one past it rebuilds it.
    let at = |k: f32| SceneView::for_page(ViewMode::Preview, false, true, k);
    assert_eq!(at(1.2), at(1.9));
    assert_ne!(at(1.9), at(2.1));
    assert_eq!(at(1.5).scale(), Some(2.0));
    assert_eq!(picture_octave(0.3), 0.5);
    assert_eq!(picture_octave(4.0), 4.0);
    // A page without pictures is one vector scene at any zoom.
    assert_eq!(
        SceneView::for_page(ViewMode::Preview, false, false, 1.2),
        SceneView::for_page(ViewMode::Preview, false, false, 9.0)
    );
    // Outline and Overprint Preview keep their own keys.
    assert!(matches!(
        SceneView::for_page(ViewMode::Outline, false, true, 2.0),
        SceneView::Outline(_)
    ));
}

#[test]
#[allow(non_snake_case)]
fn a_plate_view_is_its_own_scene_keyed_by_its_plates__feat__editor_shell_panels_separations() {
    // Engine ADR 1391 — a plate view never serves the composite's scene,
    // nor another plate view's.
    let a = SceneView::plates(1, false, 2.0);
    assert_ne!(a, SceneView::Knockout);
    assert_ne!(a, SceneView::plates(2, false, 2.0));
    // Without pictures the scale does not matter; with them, the octave does.
    assert_eq!(a, SceneView::plates(1, false, 7.0));
    assert_eq!(a.scale(), None);
    let pictures = SceneView::plates(1, true, 3.0);
    assert_eq!(pictures.scale(), Some(picture_octave(3.0)));
    assert_ne!(pictures, SceneView::plates(1, true, 9.0));
}

#[test]
fn documents_share_the_cache_and_keep_their_scenes_apart() {
    // Engine ADR 1396 — two open copies of one template have the same
    // pages; each document's scenes are its own.
    let view = SceneView::Knockout;
    let mut cache: SceneCache<&str> = SceneCache::new(8);
    cache.insert((1, 0, view), "first copy");
    cache.insert((2, 0, view), "second copy");
    assert_eq!(cache.get((1, 0, view)), Some(&"first copy"));
    assert_eq!(cache.get((2, 0, view)), Some(&"second copy"));
    cache.invalidate_pages(1, &[0]);
    assert!(!cache.contains((1, 0, view)));
    assert!(
        cache.contains((2, 0, view)),
        "the other document keeps page 0"
    );
    cache.insert((1, 1, view), "page 1");
    cache.clear_document(2);
    assert!(!cache.contains((2, 0, view)));
    assert!(cache.contains((1, 1, view)));
}

#[test]
fn the_byte_budget_counts_a_shared_picture_once_and_spares_the_frame() {
    use paged_gpu::scene_size::SceneSize;
    let size = |encoded, id| SceneSize {
        encoded,
        pictures: vec![(id, 600)],
    };
    let key = |page| (1, page, SceneView::Knockout);
    let mut cache: SceneCache<u32> = SceneCache::new(8);
    cache.insert_sized(key(0), 0, size(10, 1));
    cache.insert_sized(key(1), 1, size(10, 1));
    assert_eq!(cache.bytes(), 620);
    // Replaced, not added.
    cache.insert_sized(key(1), 1, size(20, 1));
    assert_eq!(cache.bytes(), 630);
    cache.insert_sized(key(2), 2, size(10, 2));
    cache.trim_bytes(1000, &[key(0), key(2)]);
    assert!(
        !cache.contains(key(1)),
        "the one scene the frame does not show"
    );
    assert_eq!(cache.bytes(), 1220, "the frame's own scenes stay");
    cache.invalidate_pages(1, &[2]);
    assert_eq!(cache.bytes(), 610);
    cache.set_max_entries(1);
    cache.clear_document(1);
    assert_eq!(cache.bytes(), 0);
}

#[test]
fn a_page_extent_is_measured_once_until_the_page_changes() {
    let rect = |w| paged_compose::Rect {
        x: 0.0,
        y: 0.0,
        w,
        h: 1.0,
    };
    let mut cache: SceneCache<u32> = SceneCache::new(8);
    assert_eq!(cache.extent(1, 0, || rect(5.0)).w, 5.0);
    assert_eq!(cache.extent(1, 0, || unreachable!()).w, 5.0);
    cache.invalidate_pages(1, &[0]);
    assert_eq!(cache.extent(1, 0, || rect(7.0)).w, 7.0);
    cache.clear_document(1);
    assert_eq!(cache.extent(1, 0, || rect(9.0)).w, 9.0);
}
