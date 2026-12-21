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

//! The crate's unit tests, by topic. The fixtures more than one topic uses
//! are here.

use super::*;
use std::cell::Cell;
use std::collections::HashMap;

use crate::operation::PathAnchorSpec;
use crate::path_math::smooth_handles_from_neighbours;
use paged_model::{
    Bounds, DesignMap, FrameRef, Graphic, PathAnchor, Polygon, Spread, StyleSheet,
    TextFrame as ParsedTextFrame,
};
use paged_scene::{ParsedSpread, ParsedStory};

mod anchored_hyperlink;
mod basics;
mod character;
mod clone_group;
mod collections;
mod effects;
mod frame_props;
mod frame_scope;
mod insert_remove;
mod layers;
mod otf_features;
mod paragraph;
mod path_topology;
mod tables;
mod w05;

fn empty_text_frame(self_id: &str, bounds: Bounds) -> ParsedTextFrame {
    ParsedTextFrame {
        self_id: Some(self_id.to_string()),
        parent_story: None,
        bounds,
        item_transform: None,
        fill_color: None,
        fill_tint: None,
        stroke_color: None,
        stroke_weight: None,
        stroke_type: None,
        stroke_gap_color: None,
        stroke_gap_tint: None,
        stroke_dash: Vec::new(),
        stroke_alignment: None,
        drop_shadow: None,
        stroke_drop_shadow: None,
        fill_transparency: None,
        stroke_transparency: None,
        content_transparency: None,
        fill_drop_shadow: None,
        content_drop_shadow: None,
        next_text_frame: None,
        vertical_justification: None,
        first_baseline_offset: None,
        minimum_first_baseline_offset: None,
        inset_spacing: None,
        auto_sizing: None,
        auto_sizing_reference_point: None,
        minimum_width_for_auto_sizing: None,
        minimum_height_for_auto_sizing: None,
        use_minimum_height_for_auto_sizing: None,
        column_count: None,
        column_gutter: None,
        column_balance: None,
        baseline_frame_grid: None,
        applied_object_style: None,
        text_wrap: None,
        ignore_wrap: None,
        column_rule: None,
        footnotes: Default::default(),
        item_layer: None,
        is_anchored: false,
        opacity: None,
        blend_mode: None,
        anchors: Vec::new(),
        subpath_starts: Vec::new(),
        subpath_open: Vec::new(),
        fill_rule: paged_model::FillRule::NonZero,
        gradient_stroke_mode: paged_model::StrokeGradientMode::Within,
        fill_mesh: None,
        pattern_transform: None,
        effects: None,
        effect_stack: Vec::new(),
        appearance: Vec::new(),
        gradient_fill_angle: None,
        gradient_fill_length: None,
        gradient_fill_start: None,
        gradient_stroke_angle: None,
        gradient_stroke_length: None,
        applied_toc_style: None,
        overprint_fill: false,
        overprint_stroke: false,
        nonprinting: false,
        visible: true,
        locked: false,
        corner_radius: None,
        corner_option: None,
        corners: Default::default(),
        text_warp: None,
        shrink_to_fit: None,
        preset_text: None,
    }
}

fn document_with_one_textframe(self_id: &str) -> Document {
    let mut spread = Spread {
        self_id: Some("Spread/u_main".to_string()),
        ..Default::default()
    };
    spread.text_frames.push(empty_text_frame(
        self_id,
        Bounds {
            top: 0.0,
            left: 0.0,
            bottom: 100.0,
            right: 200.0,
        },
    ));

    Document {
        designmap: DesignMap::default(),
        palette: Graphic::default(),
        spreads: vec![ParsedSpread {
            src: "Spreads/syn.xml".to_string(),
            spread,
        }],
        stories: Vec::new(),
        master_spreads: HashMap::new(),
        frame_for_story: HashMap::new(),
        text_frame_index: HashMap::new(),
        styles: StyleSheet::default(),
        anchors: Vec::new(),
        symbols: Vec::new(),
        comment_threads: Vec::new(),
        people: Vec::new(),
        theme: None,
    }
}

fn set_fill_op(self_id: &str, color: Option<&str>) -> Operation {
    Operation::SetProperty {
        node: NodeId::TextFrame(self_id.to_string()),
        path: PropertyPath::FrameFillColor,
        value: Value::ColorRef(color.map(String::from)),
    }
}

/// Build a fresh Polygon fixture with the given anchors +
/// subpath_starts (subpath_open mirrors length). Other fields
/// default to "none" — these tests only exercise the anchor
/// table.
fn polygon_with_anchors(
    self_id: &str,
    anchors: Vec<PathAnchor>,
    subpath_starts: Vec<usize>,
) -> Polygon {
    let open_flags = vec![false; subpath_starts.len().max(1)];
    Polygon {
        anchors,
        subpath_starts,
        subpath_open: open_flags,
        ..Polygon::new(
            self_id,
            Bounds {
                top: 0.0,
                left: 0.0,
                bottom: 100.0,
                right: 100.0,
            },
        )
    }
}

fn layer(self_id: &str, parent: Option<&str>) -> paged_model::Layer {
    paged_model::Layer {
        self_id: self_id.to_string(),
        name: Some(self_id.to_string()),
        visible: true,
        locked: false,
        printable: true,
        parent_id: parent.map(str::to_string),
    }
}

/// Builds a Document with one parsed story containing three
/// `CharacterRun`s split across two paragraphs:
///   paragraph 0: runs ["Hello ", "world"]  (offsets 0..6, 6..11)
///   paragraph 1: runs ["!"]                (offset 11..12)
/// Used to exercise the character-property apply arm + the
/// whole-run-only constraint.
fn document_with_one_story(story_id: &str) -> Document {
    use paged_model::{CharacterRun, Paragraph, Story};

    let mk_run = |text: &str| CharacterRun {
        text: text.to_string(),
        point_size: Some(10.0),
        leading: Some(12.0),
        tracking: Some(0.0),
        fill_color: Some("Color/Black".to_string()),
        ..CharacterRun::default()
    };

    let mut para1 = Paragraph::default();
    para1.runs.push(mk_run("Hello "));
    para1.runs.push(mk_run("world"));
    let mut para2 = Paragraph::default();
    para2.runs.push(mk_run("!"));

    let story = Story {
        paragraphs: vec![para1, para2],
        optical_margin_alignment: false,
        optical_margin_size: 0.0,
        story_direction: None,
        applied_toc_style: None,
        grow: None,
        ..Story::default()
    };

    Document {
        designmap: DesignMap::default(),
        palette: Graphic::default(),
        spreads: Vec::new(),
        stories: vec![ParsedStory {
            src: format!("Stories/Story_{story_id}.xml"),
            self_id: story_id.to_string(),
            story,
        }],
        master_spreads: HashMap::new(),
        frame_for_story: HashMap::new(),
        text_frame_index: HashMap::new(),
        styles: StyleSheet::default(),
        anchors: Vec::new(),
        symbols: Vec::new(),
        comment_threads: Vec::new(),
        people: Vec::new(),
        theme: None,
    }
}

/// Place a host text frame for `story_id` on the document (on a spread
/// of its own when it has none) so the character-property apply emits a
/// non-default InvalidationHint (the hint is keyed off the frame that
/// hosts the story, `Document::frame_for`). Returns nothing — mutates the
/// doc in place.
fn register_host_frame(project: &mut Project, story_id: &str, frame_self_id: &str) {
    let mut frame =
        crate::apply::new_text_frame(frame_self_id.to_string(), paged_model::Bounds::ZERO, None);
    frame.parent_story = Some(story_id.to_string());
    let doc = project.document_mut();
    if doc.spreads.is_empty() {
        doc.spreads.push(ParsedSpread {
            src: "Spreads/host.xml".to_string(),
            spread: Spread::default(),
        });
    }
    doc.spreads[0].spread.text_frames.push(frame);
    doc.rebuild_indexes();
}

fn document_with_one_rectangle(self_id: &str) -> Document {
    let mut doc = document_with_one_textframe("TextFrame/unused");
    doc.spreads[0].spread.text_frames.clear();
    doc.spreads[0]
        .spread
        .rectangles
        .push(crate::apply::new_rectangle(
            self_id.to_string(),
            Bounds {
                top: 0.0,
                left: 0.0,
                bottom: 100.0,
                right: 200.0,
            },
            None,
        ));
    doc
}

fn set_op(node: NodeId, path: PropertyPath, value: Value) -> Operation {
    Operation::SetProperty { node, path, value }
}

/// Apply, assert the value landed via `check`, then apply the
/// inverse and assert the document matches its pre-apply snapshot.
fn assert_round_trips(project: &mut Project, op: Operation, check: impl Fn(&Document)) {
    let before = format!("{:?}", project.document().spreads);
    let applied = project.apply(op).expect("apply");
    check(project.document());
    crate::apply(project.document_mut(), &applied.inverse).expect("invert");
    let after = format!("{:?}", project.document().spreads);
    assert_eq!(before, after, "inverse did not restore the document");
}

fn p_line<'a>(p: &'a Project, id: &str) -> Option<&'a paged_model::GraphicLine> {
    p.document()
        .spreads
        .iter()
        .flat_map(|s| s.spread.graphic_lines.iter())
        .find(|l| l.self_id.as_deref() == Some(id))
}
