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
//! What the session's frames show (`paged_sdk::shown`): a page counts as on
//! screen by what it draws, not by its trim, and `load` names the effects
//! the viewer draws without.

use paged_compose::{
    BlendMode, Color, DisplayCommand, LayerEffect, Paint, PathData, PathSegment, Rect, Transform,
};
use paged_renderer::{BuiltDocument, BytesResolver};
use paged_sdk::shown::{differences, on_screen, page_extents};

fn document() -> BuiltDocument {
    let sample = paged_gen::samples::build("fieldwork-issue-04").expect("a sample");
    let bytes = paged_gen::write_idml(&sample).expect("write");
    let document = idml_import::import_idml_doc(&bytes).expect("open");
    paged_sdk::viewer_build(&document, None, &BytesResolver::new())
        .expect("build")
        .built
}

#[test]
fn a_page_shows_while_its_pasteboard_art_does() {
    let mut built = document();
    let page = &mut built.pages[0];
    let (width, height) = (page.width_pt, page.height_pt);
    let mut unit = PathData::default();
    unit.segments.extend([
        PathSegment::MoveTo { x: 0.0, y: 0.0 },
        PathSegment::LineTo { x: 1.0, y: 0.0 },
        PathSegment::LineTo { x: 1.0, y: 1.0 },
        PathSegment::Close,
    ]);
    let path_id = page.list.paths.push_anon(unit);
    // Art beside the page, from 50 to 150 pt right of its trim.
    page.list.push(DisplayCommand::FillPath {
        path_id,
        paint: Paint::Solid(Color::BLACK),
        transform: Transform([100.0, 0.0, 0.0, 100.0, width + 50.0, 10.0]),
    });
    let extent = page_extents(&built)[0];
    assert!(extent.x + extent.w >= width + 150.0, "{extent:?}");

    // Scrolled until the trim is 20 px left of the viewport.
    let (k, viewport) = (1.0, (400.0, 300.0));
    let at = (-width - 20.0, 0.0);
    let trim = Rect {
        x: 0.0,
        y: 0.0,
        w: width,
        h: height,
    };
    assert!(!on_screen(trim, at, k, viewport));
    assert!(on_screen(extent, at, k, viewport), "its art is in view");
    assert!(!on_screen(extent, (-width - 200.0, 0.0), k, viewport));
}

#[test]
fn a_load_names_the_effects_it_draws_without() {
    let mut built = document();
    assert_eq!(differences(&built), Vec::new());
    let layer = |effect| DisplayCommand::PushLayer {
        bounds: Rect {
            x: 0.0,
            y: 0.0,
            w: 10.0,
            h: 10.0,
        },
        effect,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        transform: Transform::IDENTITY,
    };
    for page in [0, 2] {
        built.pages[page].list.push(layer(LayerEffect::Noise {
            amount: 0.2,
            monochromatic: true,
        }));
        built.pages[page]
            .list
            .push(DisplayCommand::PopLayer(Transform::IDENTITY));
    }
    // The blur is drawn, by samples.
    built.pages[1]
        .list
        .push(layer(LayerEffect::GaussianBlur { sigma_pt: 3.0 }));
    let named = differences(&built);
    assert_eq!(named.len(), 2, "{named:?}");
    assert_eq!(named[0].code, "effect_unsupported");
    assert!(
        named[0].message.contains("Add Noise") && named[0].message.contains("page 1, 3"),
        "{named:?}"
    );
    assert_eq!(named[1].code, "approximated");
    assert!(named[1].message.contains("blur"), "{named:?}");
}

/// The GPU lane blends in sixteen modes, knocks overprints out and isolates
/// every group: each is said once, and a document without them says nothing.
#[test]
fn a_load_names_what_the_gpu_lane_approximates() {
    let group = |blend_mode, isolated, knockout| DisplayCommand::BeginBlendGroup {
        bounds: Rect {
            x: 0.0,
            y: 0.0,
            w: 10.0,
            h: 10.0,
        },
        blend_mode,
        opacity: 0.5,
        isolated,
        knockout,
        transform: Transform::IDENTITY,
    };
    let end = || DisplayCommand::EndBlendGroup(Transform::IDENTITY);
    let named = |commands: Vec<DisplayCommand>| {
        let mut built = document();
        for command in commands {
            built.pages[0].list.push(command);
        }
        differences(&built)
            .into_iter()
            .map(|d| (d.code, d.message))
            .collect::<Vec<_>>()
    };
    let (normal, multiply) = (BlendMode::Normal, BlendMode::Multiply);
    // Drawn as they are: a native mode on its own, inside an isolated group.
    assert!(named(vec![group(multiply, true, false), end()]).is_empty());
    assert!(named(vec![
        group(normal, true, false),
        group(multiply, true, false),
        end(),
        end()
    ])
    .is_empty());

    let photoshop = named(vec![group(BlendMode::LinearBurn, true, false), end()]);
    assert_eq!(photoshop.len(), 1, "{photoshop:?}");
    assert!(photoshop[0].1.contains("blend mode"), "{photoshop:?}");

    let see_through = named(vec![
        group(normal, false, false),
        group(multiply, true, false),
        end(),
        end(),
    ]);
    let knockout = named(vec![group(normal, true, true), end()]);
    for found in [see_through, knockout] {
        assert_eq!(found.len(), 1, "{found:?}");
        assert!(found[0].1.contains("transparency group"), "{found:?}");
    }

    let ink = named(vec![DisplayCommand::FillPathOverprint {
        path_id: paged_compose::PathId(0),
        paint: Paint::Solid(Color::BLACK),
        transform: Transform::IDENTITY,
    }]);
    assert_eq!(ink.len(), 1, "{ink:?}");
    assert!(ink[0].1.contains("overprint"), "{ink:?}");
}
