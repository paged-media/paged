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

//! Engine ADR 1393 — `imageContentRotationAngle`: a picture's turn as a
//! path, as `frameRotationAngle` is a frame's. The write turns the picture
//! about the centre of the frame's box and keeps its scale and mirroring;
//! undo restores the matrix exactly; a locked frame refuses it.

use paged_model::{Bounds, FrameRef, Rectangle, Spread};
use paged_mutate::operation::decompose_transform;
use paged_mutate::{apply, NodeId, Operation, OperationError, PropertyPath, Value};
use paged_scene::{Document, ParsedSpread};

fn document(content: Option<[f32; 6]>) -> Document {
    let mut spread = Spread {
        self_id: Some("s1".into()),
        ..Default::default()
    };
    let mut r = Rectangle::new(
        "pic",
        Bounds {
            top: 100.0,
            left: 100.0,
            bottom: 300.0,
            right: 200.0,
        },
    );
    r.image_link = Some("file:///photo.jpg".into());
    r.image_item_transform = content;
    spread.rectangles.push(r);
    spread.frames_in_order = vec![FrameRef::Rectangle(0)];
    let mut doc = Document {
        spreads: vec![ParsedSpread {
            src: "Spreads/Spread_s1.xml".into(),
            spread,
        }],
        ..Default::default()
    };
    doc.rebuild_indexes();
    doc
}

fn turn(angle: f32) -> Operation {
    Operation::SetProperty {
        node: NodeId::Rectangle("pic".into()),
        path: PropertyPath::ImageContentRotationAngle,
        value: Value::Length(Some(angle)),
    }
}

fn content(doc: &Document) -> Option<[f32; 6]> {
    doc.spreads[0].spread.rectangles[0].image_item_transform
}

#[test]
fn a_mirrored_picture_keeps_its_mirror_and_scale() {
    // Mirrored across its vertical axis, at 40 %.
    let start = [-0.4, 0.0, 0.0, 0.4, 180.0, 110.0];
    let mut doc = document(Some(start));
    let applied = apply(&mut doc, &turn(12.5)).expect("turn");
    let d = decompose_transform(content(&doc));
    let s = decompose_transform(Some(start));
    assert_eq!((d.flip_h, d.flip_v), (s.flip_h, s.flip_v));
    assert!((d.scale_x - 0.4).abs() < 1e-4 && (d.scale_y - 0.4).abs() < 1e-4);
    assert!(
        (d.angle_deg - 12.5).abs() < 1e-3,
        "the turn reads back: {}",
        d.angle_deg
    );
    // Asked again, nothing moves.
    let once = content(&doc);
    apply(&mut doc, &turn(12.5)).expect("again");
    let twice = content(&doc).unwrap();
    for (a, b) in once.unwrap().iter().zip(twice) {
        assert!((a - b).abs() < 1e-4);
    }
    apply(&mut doc, &applied.inverse).expect("undo");
    assert_eq!(content(&doc), Some([-0.4, 0.0, 0.0, 0.4, 180.0, 110.0]));
}

#[test]
fn a_picture_without_a_transform_or_in_a_locked_frame_is_not_turned() {
    let mut doc = document(None);
    assert!(matches!(
        apply(&mut doc, &turn(10.0)),
        Err(OperationError::InvalidValue { .. })
    ));
    assert_eq!(content(&doc), None);

    let mut doc = document(Some([1.0, 0.0, 0.0, 1.0, 100.0, 100.0]));
    doc.spreads[0].spread.rectangles[0].locked = true;
    assert!(matches!(
        apply(&mut doc, &turn(10.0)),
        Err(OperationError::Locked { .. })
    ));
    // A text frame has no picture to turn.
    assert!(matches!(
        apply(
            &mut doc,
            &Operation::SetProperty {
                node: NodeId::TextFrame("nope".into()),
                path: PropertyPath::ImageContentRotationAngle,
                value: Value::Length(Some(1.0)),
            }
        ),
        Err(OperationError::UnsupportedProperty { .. })
    ));
}
