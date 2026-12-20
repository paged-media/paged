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

//! C-1 — the model side of the plugin scene-layer channel: `set_scene_layer`
//! / `clear_scene_layer` mutate the registry and rebuild the document so the
//! next snapshot reflects the change. The registry is ephemeral (not part of
//! the document). The compose-time splice itself is tested in paged-compose +
//! paged-renderer; this proves the model wiring + rebuild integration.

use paged_canvas::{CanvasModel, CanvasOptions};
use paged_compose::{PixelLayer, PixelTile, SceneItem, SceneLayer, ScenePaint, ScenePathSeg};

fn doc_bytes() -> Vec<u8> {
    paged_gen::write_idml(&paged_gen::samples::text::build()).unwrap()
}

fn a_layer() -> SceneLayer {
    SceneLayer {
        items: vec![SceneItem::FillPath {
            path: vec![
                ScenePathSeg::MoveTo { x: 0.0, y: 0.0 },
                ScenePathSeg::LineTo { x: 5.0, y: 0.0 },
                ScenePathSeg::LineTo { x: 5.0, y: 5.0 },
                ScenePathSeg::Close,
            ],
            paint: ScenePaint {
                r: 0.0,
                g: 0.0,
                b: 0.0,
                a: 1.0,
            },
        }],
    }
}

#[test]
fn set_then_clear_scene_layer_round_trips_through_a_rebuild() {
    let mut m = CanvasModel::load("d", &doc_bytes(), CanvasOptions::default()).unwrap();
    assert!(m.scene_layer_ids().is_empty(), "no layers at load");

    // Submit a layer — registry updates and the document rebuilds (the new
    // PipelineOptions.scene_layers path runs without error).
    m.set_scene_layer("media.paged.sheet.grid.f1".to_string(), a_layer())
        .expect("set + rebuild");
    assert_eq!(m.scene_layer_ids(), vec!["media.paged.sheet.grid.f1"]);

    // Replace is idempotent on the id set.
    m.set_scene_layer("media.paged.sheet.grid.f1".to_string(), a_layer())
        .expect("replace + rebuild");
    assert_eq!(m.scene_layer_ids().len(), 1);

    // Clear removes it and rebuilds back to native content.
    m.clear_scene_layer("media.paged.sheet.grid.f1")
        .expect("clear + rebuild");
    assert!(m.scene_layer_ids().is_empty(), "layer cleared");

    // Clearing an absent id is a no-op (no rebuild, no error).
    m.clear_scene_layer("nope")
        .expect("clear absent is a no-op");
}

/// Engine ADR 108 — an image through the scene-image door is the frame's
/// picture until another layer or a clear takes its place.
#[test]
fn the_scene_image_door_makes_the_layer_the_frames_picture() {
    let mut m = CanvasModel::load("d", &doc_bytes(), CanvasOptions::default()).unwrap();
    let f = "f1".to_string();
    let image = || bytes::Bytes::from(vec![0u8; 2 * 2 * 4]);
    m.set_scene_image_as(None, f.clone(), image(), 2, 2, (0.0, 0.0, 10.0, 10.0))
        .expect("image door");
    assert_eq!(m.scene_picture_ids(), vec!["f1"]);
    m.set_scene_layer(f.clone(), a_layer())
        .expect("a layer of its own");
    assert!(m.scene_picture_ids().is_empty());
    m.set_scene_image_as(None, f.clone(), image(), 2, 2, (0.0, 0.0, 10.0, 10.0))
        .expect("image door again");
    m.clear_scene_layer("f1").expect("clear");
    assert!(m.scene_picture_ids().is_empty());
}

fn a_pixel_layer() -> PixelLayer {
    PixelLayer {
        tiles: vec![PixelTile {
            rgba: vec![255u8; 2 * 2 * 4].into(),
            width: 2,
            height: 2,
            x: 0.0,
            y: 0.0,
            w: 10.0,
            h: 10.0,
        }],
    }
}

#[test]
fn set_then_clear_pixel_layer_round_trips_through_a_rebuild() {
    // C-1 Stage B — a pixel layer lowers into the SAME scene-layer registry
    // (`into_scene_layer`), so it shows up in `scene_layer_ids` exactly like
    // a vector scene layer and clears through the same path.
    let mut m = CanvasModel::load("d", &doc_bytes(), CanvasOptions::default()).unwrap();
    assert!(m.scene_layer_ids().is_empty(), "no layers at load");

    m.set_pixel_layer("media.paged.image.f1".to_string(), a_pixel_layer())
        .expect("set pixel + rebuild");
    assert_eq!(m.scene_layer_ids(), vec!["media.paged.image.f1"]);

    // Replace is idempotent on the id set (the streaming per-drag case:
    // re-submitting the same frame's tiles).
    m.set_pixel_layer("media.paged.image.f1".to_string(), a_pixel_layer())
        .expect("replace pixel + rebuild");
    assert_eq!(m.scene_layer_ids().len(), 1);

    // Clear removes it and rebuilds back to native content.
    m.clear_pixel_layer("media.paged.image.f1")
        .expect("clear pixel + rebuild");
    assert!(m.scene_layer_ids().is_empty(), "pixel layer cleared");

    // Clearing an absent id is a no-op.
    m.clear_pixel_layer("nope")
        .expect("clear absent is a no-op");
}

// ---------------------------------------------------------------------------
// v68 — scene-layer text in its own face, through the model the worker drives.
// ---------------------------------------------------------------------------

fn corpus_font(name: &str) -> Vec<u8> {
    let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../corpus/fonts")
        .join(name);
    std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

fn text_layer(family: &str, style: Option<&str>) -> SceneLayer {
    SceneLayer {
        items: vec![SceneItem::Text(paged_compose::SceneTextItem {
            x: 4.0,
            y: 20.0,
            text: "Faces".to_string(),
            size: 18.0,
            paint: ScenePaint {
                r: 0.0,
                g: 0.0,
                b: 0.0,
                a: 1.0,
            },
            family: Some(family.to_string()),
            style: style.map(str::to_string),
            weight: None,
            italic: None,
        })],
    }
}

fn first_text_frame_id(m: &CanvasModel) -> String {
    m.scene()
        .spreads
        .iter()
        .flat_map(|s| s.spread.text_frames.iter())
        .find_map(|f| f.self_id.clone())
        .expect("the text sample has a text frame")
}

#[test]
fn scene_text_family_resolves_through_the_registered_fonts_and_reports_misses() {
    let mut m = CanvasModel::load(
        "d",
        &doc_bytes(),
        CanvasOptions {
            fonts: vec![corpus_font("Inter.ttf")],
            ..CanvasOptions::default()
        },
    )
    .unwrap();
    let frame = first_text_frame_id(&m);

    // Submitted before the host registered the face: drawn in the default
    // font, and the miss is reported for that frame.
    m.set_scene_layer(frame.clone(), text_layer("Lora", Some("Bold")))
        .unwrap();
    assert_eq!(
        m.scene_layer_font_fallbacks(&frame),
        vec!["Lora Bold".to_string()]
    );

    // The host registers the family (the usual async font load): the next
    // build resolves it and the report clears — no resubmit needed.
    m.register_font(paged_canvas::FontEntry {
        family: "Lora".into(),
        style: None,
        bytes: corpus_font("Lora.ttf").into(),
    })
    .unwrap();
    assert!(
        m.scene_layer_font_fallbacks(&frame).is_empty(),
        "a registered family is drawn in its own face"
    );

    // A family nobody registered stays reported, per frame.
    m.set_scene_layer(frame.clone(), text_layer("Nobody Sans", None))
        .unwrap();
    assert_eq!(
        m.scene_layer_font_fallbacks(&frame),
        vec!["Nobody Sans".to_string()]
    );
    assert!(m.scene_layer_font_fallbacks("some-other-frame").is_empty());

    // Clearing the registry takes the face away again: the frame rebuilds
    // and reports the fallback, and the clear says which frame it touched.
    m.set_scene_layer(frame.clone(), text_layer("Lora", None))
        .unwrap();
    assert!(m.scene_layer_font_fallbacks(&frame).is_empty());
    let touched = m.clear_font_registry().unwrap();
    assert!(
        touched.contains(&frame),
        "the frame is reported: {touched:?}"
    );
    assert_eq!(
        m.scene_layer_font_fallbacks(&frame),
        vec!["Lora".to_string()]
    );
}

#[test]
fn scene_layer_applied_carries_font_fallbacks_additively() {
    use paged_canvas::channel::WorkerToMainKind;
    let reply = WorkerToMainKind::SceneLayerApplied {
        element_id: "f".into(),
        applied: true,
        page_ids: None,
        font_fallbacks: Some(vec!["Lora Bold".into()]),
    };
    let json = serde_json::to_value(&reply).unwrap();
    assert_eq!(json["payload"]["fontFallbacks"][0], "Lora Bold");
    // An older worker's reply (no field) still decodes.
    let old: WorkerToMainKind = serde_json::from_str(
        r#"{"kind":"sceneLayerApplied","payload":{"elementId":"f","applied":true}}"#,
    )
    .unwrap();
    match old {
        WorkerToMainKind::SceneLayerApplied { font_fallbacks, .. } => {
            assert!(font_fallbacks.is_none())
        }
        other => panic!("unexpected {other:?}"),
    }
}
