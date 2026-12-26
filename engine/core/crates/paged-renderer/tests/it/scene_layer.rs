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

//! C-1 — the plugin scene-layer splice, end-to-end through the real
//! pipeline (CPU lane; no GPU, no corpus). Proves the `PipelineOptions
//! ::scene_layers` registry threads through `build_document`, matches a
//! frame by its `Self` id, and lowers the layer's commands into that
//! frame's display list.

use std::collections::HashMap;
use std::path::PathBuf;

use paged_compose::{
    DisplayCommand, SceneItem, SceneLayer, ScenePaint, ScenePathSeg, SceneTextItem,
};
use paged_renderer::{pipeline, Document, PipelineOptions};

fn total_commands(built: &pipeline::BuiltDocument) -> usize {
    built.pages.iter().map(|p| p.list.commands.len()).sum()
}

fn one_fill_layer() -> SceneLayer {
    SceneLayer {
        items: vec![SceneItem::FillPath {
            path: vec![
                ScenePathSeg::MoveTo { x: 0.0, y: 0.0 },
                ScenePathSeg::LineTo { x: 10.0, y: 0.0 },
                ScenePathSeg::LineTo { x: 10.0, y: 10.0 },
                ScenePathSeg::Close,
            ],
            paint: ScenePaint {
                r: 1.0,
                g: 0.0,
                b: 0.0,
                a: 1.0,
            },
        }],
    }
}

fn sample_doc() -> Document {
    let idml = paged_gen::write_idml(&paged_gen::samples::text::build()).unwrap();
    idml_import::import_idml_doc(&idml).unwrap()
}

fn first_text_frame_id(doc: &Document) -> String {
    doc.spreads
        .iter()
        .flat_map(|s| s.spread.text_frames.iter())
        .find_map(|f| f.self_id.clone())
        .expect("the text sample has a text frame with a Self id")
}

#[test]
fn scene_layer_splices_into_a_frame_by_self_id() {
    let doc = sample_doc();
    let id = first_text_frame_id(&doc);

    // Baseline: no registry.
    let base = pipeline::build_document(&doc, &PipelineOptions::default()).unwrap();
    let base_n = total_commands(&base);

    // With a one-fill layer bound to the frame's id.
    let mut reg = HashMap::new();
    reg.insert(id.clone(), one_fill_layer());
    let opts = PipelineOptions {
        scene_layers: Some(&reg),
        ..PipelineOptions::default()
    };
    let withed = pipeline::build_document(&doc, &opts).unwrap();

    // PushClip + FillPath + PopClip = exactly +3 commands.
    assert_eq!(
        total_commands(&withed),
        base_n + 3,
        "a one-fill scene layer splices PushClip+FillPath+PopClip into the frame"
    );

    // The spliced commands are present somewhere in the document.
    let has_clip = withed.pages.iter().any(|p| {
        p.list
            .commands
            .iter()
            .any(|c| matches!(c, DisplayCommand::PushClip { .. }))
    });
    assert!(
        has_clip,
        "the layer brackets its content in a content-box clip"
    );
}

#[test]
fn unmatched_id_splices_nothing() {
    let doc = sample_doc();
    let base_n =
        total_commands(&pipeline::build_document(&doc, &PipelineOptions::default()).unwrap());

    let mut reg = HashMap::new();
    reg.insert(
        "media.paged.sheet.no-such-frame".to_string(),
        one_fill_layer(),
    );
    let opts = PipelineOptions {
        scene_layers: Some(&reg),
        ..PipelineOptions::default()
    };
    let built = pipeline::build_document(&doc, &opts).unwrap();
    assert_eq!(
        total_commands(&built),
        base_n,
        "a registry whose ids match no frame leaves the render untouched"
    );
}

fn fill_count(built: &pipeline::BuiltDocument) -> usize {
    built
        .pages
        .iter()
        .map(|p| {
            p.list
                .commands
                .iter()
                .filter(|c| matches!(c, DisplayCommand::FillPath { .. }))
                .count()
        })
        .sum()
}

#[test]
fn text_item_emits_glyph_fills_with_a_font() {
    // Corpus-optional (mirrors the other render tests): skip if the test
    // font isn't in this checkout.
    let font_path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf");
    let font = std::fs::read(&font_path).unwrap_or_else(|e| {
        panic!(
            "{}: {e} — committed at engine/core/corpus/fonts; a partial checkout?",
            font_path.display()
        )
    });
    let doc = sample_doc();
    let id = first_text_frame_id(&doc);

    // Baseline: same default font, no scene layer.
    let base = pipeline::build_document(
        &doc,
        &PipelineOptions {
            font: Some(&font),
            ..PipelineOptions::default()
        },
    )
    .unwrap();

    // A text run "42" → two glyph FillPaths, inside the content-box clip.
    let mut reg = HashMap::new();
    reg.insert(
        id.clone(),
        SceneLayer {
            items: vec![SceneItem::Text(SceneTextItem {
                x: 5.0,
                y: 12.0,
                text: "42".to_string(),
                size: 12.0,
                paint: ScenePaint {
                    r: 0.0,
                    g: 0.0,
                    b: 0.0,
                    a: 1.0,
                },
                family: None,
                style: None,
                weight: None,
                italic: None,
            })],
        },
    );
    let withed = pipeline::build_document(
        &doc,
        &PipelineOptions {
            font: Some(&font),
            scene_layers: Some(&reg),
            ..PipelineOptions::default()
        },
    )
    .unwrap();

    // The two glyphs of "42" added two FillPaths over the baseline.
    assert_eq!(
        fill_count(&withed),
        fill_count(&base) + 2,
        "a two-glyph text run emits two glyph fills"
    );
    // ...bracketed by a content-box clip.
    assert!(withed.pages.iter().any(|p| p
        .list
        .commands
        .iter()
        .any(|c| matches!(c, DisplayCommand::PushClip { .. }))));
}

#[test]
fn empty_registry_is_identical_to_no_registry() {
    let doc = sample_doc();
    let base = pipeline::build_document(&doc, &PipelineOptions::default()).unwrap();
    let empty: HashMap<String, SceneLayer> = HashMap::new();
    let opts = PipelineOptions {
        scene_layers: Some(&empty),
        ..PipelineOptions::default()
    };
    let with_empty = pipeline::build_document(&doc, &opts).unwrap();
    assert_eq!(
        total_commands(&base),
        total_commands(&with_empty),
        "an empty registry is the no-plugin path"
    );
}

/// A one-tile provider: the whole level-0 image as a single opaque tile.
struct OneTile {
    revision: u64,
}
impl paged_renderer::resource_provider::ImageResourceProvider for OneTile {
    fn tile(
        &self,
        _image_id: &str,
        level: u8,
        x: u32,
        y: u32,
    ) -> Option<paged_renderer::resource_provider::ProviderTile> {
        if level != 0 || x != 0 || y != 0 {
            return None;
        }
        Some(paged_renderer::resource_provider::ProviderTile {
            rgba: vec![255u8; 8 * 8 * 4].into(),
            width: 8,
            height: 8,
            dest: [0, 0],
        })
    }
    fn revision(&self, _image_id: &str) -> u64 {
        self.revision
    }
}

/// C-1 over C-6 — a frame carrying BOTH a plugin scene layer and a claimed
/// tile provider paints the tiles FIRST and the plugin's layer OVER them.
///
/// The two channels are not peers. C-6 tiles are the frame's OWN image
/// content — the claim's own doc comment says releasing one "restores the
/// native whole-image fallback lane" — while a C-1 layer is the plugin's
/// render of that frame, spliced in "right after the frame's own content".
/// Emitting the tiles last inverted that, and because a display list is
/// painted in order the tiles covered the layer completely.
///
/// It was not theoretical: paged.image claims tiles for every frame it
/// ingests and composites its adjustments as a Stage-A scene layer, so
/// Apply changed the page by exactly 0 px — the whole "adjust an image,
/// see the adjustment" loop was invisible. Measured in the editor on the
/// showcase's raster page before this fix; 25,760 px of a red cover layer
/// on a bare frame, 318 px of the same layer on a tiled one.
#[test]
fn a_scene_layer_paints_over_the_frames_claimed_tiles() {
    let doc = sample_doc();
    let id = first_text_frame_id(&doc);

    let mut layers = HashMap::new();
    layers.insert(id.clone(), one_fill_layer());

    let provider = OneTile { revision: 1 };
    let mut providers = HashMap::new();
    providers.insert(
        id.clone(),
        pipeline::ResourceProviderEntry {
            image_id: "x-paged-image:probe",
            pyramid: paged_renderer::resource_provider::ResourcePyramid {
                base_width: 8,
                base_height: 8,
                levels: 1,
                tile_size: 8,
            },
            provider: &provider,
        },
    );

    let built = pipeline::build_document(
        &doc,
        &PipelineOptions {
            scene_layers: Some(&layers),
            resource_providers: Some(&providers),
            ..PipelineOptions::default()
        },
    )
    .unwrap();

    // Find the page carrying both, and the index of each contribution.
    let mut checked = false;
    for page in &built.pages {
        let tile_at = page
            .list
            .commands
            .iter()
            .position(|c| matches!(c, DisplayCommand::Image { .. }));
        // The scene layer's fill is the LAST FillPath on the page: the
        // frame's own fills are emitted before either plugin channel.
        let layer_at = page
            .list
            .commands
            .iter()
            .rposition(|c| matches!(c, DisplayCommand::FillPath { .. }));
        let (Some(tile_at), Some(layer_at)) = (tile_at, layer_at) else {
            continue;
        };
        assert!(
            tile_at < layer_at,
            "the C-6 tiles must paint BEFORE the C-1 scene layer \
             (tiles at {tile_at}, layer at {layer_at}) — emitted after, \
             they cover the plugin's in-frame render completely"
        );
        checked = true;
    }
    assert!(
        checked,
        "no page carried both a claimed tile and a scene-layer fill — the \
         test proved nothing"
    );
}

/// A module that shows a frame's whole picture replaces the placed one:
/// what it erased, masked or hid is a hole to the frame's fill, not the
/// picture as it was. All of the picture is every tile of the level, or an
/// image in the scene layer; without either the placed picture stays.
#[test]
fn a_claimed_picture_replaces_the_placed_one_once_it_is_all_there() {
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
        4,
        4,
        image::Rgba([0, 200, 0, 255]),
    ))
    .write_to(&mut png, image::ImageFormat::Png)
    .unwrap();
    let mut doc = sample_doc();
    let mut rect = paged_model::Rectangle::new(
        "pic",
        paged_model::Bounds {
            top: 20.0,
            left: 20.0,
            bottom: 60.0,
            right: 60.0,
        },
    );
    rect.has_image_element = true;
    rect.image_bytes = Some(png.into_inner().into());
    let spread = &mut doc.spreads[0].spread;
    spread
        .frames_in_order
        .push(paged_model::FrameRef::Rectangle(spread.rectangles.len()));
    spread.rectangles.push(rect);

    // The widths, px, of the pictures a build draws.
    let drawn_as = |claimed: bool, levels: (u32, u32), layer: bool, picture: bool| -> Vec<u32> {
        let provider = OneTile { revision: 1 };
        let mut providers = HashMap::new();
        if claimed {
            providers.insert(
                "pic".to_string(),
                pipeline::ResourceProviderEntry {
                    image_id: "x-paged-image:pic",
                    pyramid: paged_renderer::resource_provider::ResourcePyramid {
                        base_width: levels.0,
                        base_height: levels.1,
                        levels: 1,
                        tile_size: 8,
                    },
                    provider: &provider,
                },
            );
        }
        let mut layers = HashMap::new();
        if layer {
            layers.insert(
                "pic".to_string(),
                SceneLayer {
                    items: vec![SceneItem::Image {
                        rgba: vec![0u8; 2 * 2 * 4].into(),
                        width: 2,
                        height: 2,
                        x: 0.0,
                        y: 0.0,
                        w: 40.0,
                        h: 40.0,
                    }],
                },
            );
        }
        let pictures: std::collections::HashSet<String> =
            picture.then(|| "pic".to_string()).into_iter().collect();
        let built = pipeline::build_document(
            &doc,
            &PipelineOptions {
                scene_layers: Some(&layers),
                resource_providers: Some(&providers),
                scene_pictures: Some(&pictures),
                ..PipelineOptions::default()
            },
        )
        .unwrap();
        let page = &built.pages[0];
        page.list
            .commands
            .iter()
            .filter_map(|c| match c {
                DisplayCommand::Image { image_id, .. } => {
                    page.list.images.get(image_id.0 as usize).map(|i| i.width)
                }
                _ => None,
            })
            .collect()
    };
    let drawn = |claimed, levels, layer| drawn_as(claimed, levels, layer, false);
    const PLACED: u32 = 4;
    const TILE: u32 = 8;
    const LAYER: u32 = 2;
    assert_eq!(drawn(false, (8, 8), false), [PLACED]);
    // Every tile is there: the tile is the picture.
    assert_eq!(drawn(true, (8, 8), false), [TILE]);
    // One of two tiles: the placed picture holds the place under it.
    assert_eq!(drawn(true, (16, 8), false), [PLACED, TILE]);
    // The module's own image, transparent here, is the picture.
    assert_eq!(drawn(true, (8, 8), true), [LAYER]);
    assert_eq!(drawn(true, (16, 8), true), [LAYER]);
    // A layer on a frame nobody claimed lies over its picture, as before.
    assert_eq!(drawn(false, (8, 8), true), [PLACED, LAYER]);
    // Unless the layer is the frame's picture (the scene-image door).
    assert_eq!(drawn_as(false, (8, 8), true, true), [LAYER]);
    // Marked, but with no image in it: the placed picture stays.
    assert_eq!(drawn_as(false, (8, 8), false, true), [PLACED]);
}

// ---------------------------------------------------------------------------
// v68 — scene-layer text in its own face.
//
// Before v68 every `SceneItem::Text` run shaped in the document default font
// whatever `family` it named. These tests compare whole builds pairwise, so
// they assert the PAIR (what the run asked for vs what was drawn), not either
// half: an unresolved family must draw exactly what no family draws, and a
// resolved one must draw something else.
// ---------------------------------------------------------------------------

fn corpus_font(name: &str) -> Vec<u8> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../corpus/fonts")
        .join(name);
    std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

fn text_layer(family: Option<&str>, style: Option<&str>, weight: Option<f32>) -> SceneLayer {
    SceneLayer {
        items: vec![SceneItem::Text(SceneTextItem {
            x: 5.0,
            y: 30.0,
            text: "Hamburgefonstiv".to_string(),
            size: 24.0,
            paint: ScenePaint {
                r: 0.0,
                g: 0.0,
                b: 0.0,
                a: 1.0,
            },
            family: family.map(str::to_string),
            style: style.map(str::to_string),
            weight,
            italic: None,
        })],
    }
}

/// Build the sample with `layer` on its first text frame, the document
/// default font = Inter, and Lora registered with the resolver.
fn build_with_text_layer(layer: SceneLayer) -> (pipeline::BuiltDocument, String) {
    let doc = sample_doc();
    let id = first_text_frame_id(&doc);
    let inter = corpus_font("Inter.ttf");
    let mut resolver = paged_renderer::BytesResolver::new();
    resolver.add_font("Lora", None, corpus_font("Lora.ttf"));
    let mut reg = HashMap::new();
    reg.insert(id.clone(), layer);
    let built = pipeline::build_document(
        &doc,
        &PipelineOptions {
            font: Some(&inter),
            assets: Some(&resolver),
            scene_layers: Some(&reg),
            ..PipelineOptions::default()
        },
    )
    .unwrap();
    (built, id)
}

fn digest(built: &pipeline::BuiltDocument) -> Vec<u64> {
    built.pages.iter().map(|p| p.list.digest()).collect()
}

#[test]
fn scene_text_run_shapes_in_the_family_it_names() {
    let (default_face, id) = build_with_text_layer(text_layer(None, None, None));
    let (lora, _) = build_with_text_layer(text_layer(Some("Lora"), None, None));
    assert_ne!(
        digest(&default_face),
        digest(&lora),
        "a run naming a registered family must not draw in the default face"
    );
    assert!(
        lora.diagnostics.scene_font_fallbacks(&id).is_empty(),
        "a resolved family is not a fallback"
    );
}

#[test]
fn scene_text_unresolved_family_falls_back_to_the_default_face_and_says_so() {
    let (default_face, id) = build_with_text_layer(text_layer(None, None, None));
    let (missing, _) = build_with_text_layer(text_layer(Some("No Such Face"), Some("Bold"), None));
    // The fallback draws in the default face at the run's weight; the
    // default face is variable, so compare against the default at Bold.
    let (default_bold, _) = build_with_text_layer(text_layer(None, None, Some(700.0)));
    assert_eq!(
        digest(&missing),
        digest(&default_bold),
        "an unresolvable family draws exactly what the default face draws"
    );
    assert_ne!(digest(&default_face), digest(&default_bold));
    assert_eq!(
        missing.diagnostics.scene_font_fallbacks(&id),
        vec!["No Such Face Bold".to_string()],
        "the fallback is reported once, with the face that was asked for"
    );
    let d = missing
        .diagnostics
        .items
        .iter()
        .find(|d| d.frame_id.as_deref() == Some(id.as_str()))
        .expect("a frame-scoped diagnostic");
    assert_eq!(
        d.code,
        paged_renderer::DiagnosticCode::FontSubstituted,
        "reported with the code document runs use"
    );
}

#[test]
fn scene_text_weight_drives_the_variable_axis() {
    let (regular, _) = build_with_text_layer(text_layer(Some("Lora"), None, None));
    let (bold_by_name, _) = build_with_text_layer(text_layer(Some("Lora"), Some("Bold"), None));
    let (bold_by_weight, _) = build_with_text_layer(text_layer(Some("Lora"), None, Some(700.0)));
    assert_ne!(
        digest(&regular),
        digest(&bold_by_name),
        "Bold sets wght 700 on the variable face"
    );
    assert_eq!(
        digest(&bold_by_name),
        digest(&bold_by_weight),
        "style \"Bold\" and weight 700 name the same face"
    );
}

#[test]
fn scene_text_effective_style_names_faces_like_a_type_menu() {
    let mut t = match text_layer(None, None, Some(700.0)).items.remove(0) {
        SceneItem::Text(t) => t,
        _ => unreachable!(),
    };
    assert_eq!(t.effective_style().as_deref(), Some("Bold"));
    t.italic = Some(true);
    assert_eq!(t.effective_style().as_deref(), Some("Bold Italic"));
    t.weight = None;
    assert_eq!(t.effective_style().as_deref(), Some("Italic"));
    t.style = Some("Light".into());
    assert_eq!(t.effective_style().as_deref(), Some("Light"), "style wins");
    t.style = None;
    t.italic = None;
    assert_eq!(t.effective_style(), None);
}
