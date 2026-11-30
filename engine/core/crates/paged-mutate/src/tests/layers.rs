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

//! Unit tests — layers.

use super::*;

// ---- Track M — layer toggle ops ------------------------------------

fn document_with_one_layer(self_id: &str) -> Document {
    let spread = Spread {
        self_id: Some("Spread/u_main".to_string()),
        ..Default::default()
    };
    let mut designmap = DesignMap::default();
    designmap.layers.push(paged_model::Layer {
        self_id: self_id.to_string(),
        name: Some("Body".to_string()),
        visible: true,
        locked: false,
        printable: true,
        parent_id: None,
    });
    Document {
        designmap,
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

fn layer_op(self_id: &str, path: PropertyPath, value: bool) -> Operation {
    Operation::SetProperty {
        node: NodeId::Layer(self_id.to_string()),
        path,
        value: Value::Bool(value),
    }
}

fn layer_of(project: &Project) -> &paged_model::Layer {
    &project.document().designmap.layers[0]
}

#[test]
fn layer_visible_toggles_and_round_trips() {
    let mut project = Project::new(document_with_one_layer("ua"));
    assert!(layer_of(&project).visible);
    let applied = project
        .apply(layer_op("ua", PropertyPath::LayerVisible, false))
        .expect("toggle off");
    assert!(!layer_of(&project).visible);
    // Inverse restores visibility.
    crate::apply(project.document_mut(), &applied.inverse).unwrap();
    assert!(layer_of(&project).visible);
}

#[test]
fn layer_locked_and_printable_toggle_and_round_trip() {
    let mut project = Project::new(document_with_one_layer("ua"));
    let lock = project
        .apply(layer_op("ua", PropertyPath::LayerLocked, true))
        .expect("lock");
    assert!(layer_of(&project).locked);
    let unprintable = project
        .apply(layer_op("ua", PropertyPath::LayerPrintable, false))
        .expect("non-printable");
    assert!(!layer_of(&project).printable);
    crate::apply(project.document_mut(), &unprintable.inverse).unwrap();
    crate::apply(project.document_mut(), &lock.inverse).unwrap();
    assert!(!layer_of(&project).locked);
    assert!(layer_of(&project).printable);
}

#[test]
fn layer_toggle_with_missing_id_returns_not_found() {
    let mut project = Project::new(document_with_one_layer("ua"));
    let err = project
        .apply(layer_op("u_missing", PropertyPath::LayerVisible, false))
        .unwrap_err();
    assert!(matches!(err, OperationError::NodeNotFound(_)));
}

#[test]
fn layer_name_round_trips() {
    let mut project = Project::new(document_with_one_layer("ua"));
    let applied = project
        .apply(Operation::SetProperty {
            node: NodeId::Layer("ua".to_string()),
            path: PropertyPath::LayerName,
            value: Value::Text("Sketch".to_string()),
        })
        .expect("rename");
    assert_eq!(layer_of(&project).name.as_deref(), Some("Sketch"));
    crate::apply(project.document_mut(), &applied.inverse).unwrap();
    assert_eq!(layer_of(&project).name.as_deref(), Some("Body"));
}

#[test]
fn move_layer_reorders_and_inverts() {
    let mut project = {
        let doc = document_with_one_layer("ua");
        let mut p = Project::new(doc);
        p.document_mut().designmap.layers.push(paged_model::Layer {
            self_id: "ub".to_string(),
            name: Some("Guides".to_string()),
            visible: true,
            locked: false,
            printable: true,
            parent_id: None,
        });
        p
    };
    // Move "ub" to index 0 (becomes the backmost layer — cycle-8
    // convention: designmap[0] paints first / sits furthest back).
    let applied = project
        .apply(Operation::MoveLayer {
            layer_id: "ub".to_string(),
            new_index: 0,
        })
        .expect("move");
    let ids: Vec<_> = project
        .document()
        .designmap
        .layers
        .iter()
        .map(|l| l.self_id.clone())
        .collect();
    assert_eq!(ids, vec!["ub".to_string(), "ua".to_string()]);
    // Undo restores original order.
    crate::apply(project.document_mut(), &applied.inverse).unwrap();
    let ids: Vec<_> = project
        .document()
        .designmap
        .layers
        .iter()
        .map(|l| l.self_id.clone())
        .collect();
    assert_eq!(ids, vec!["ua".to_string(), "ub".to_string()]);
}

#[test]
fn insert_layer_appends_and_inverts() {
    let mut project = Project::new(document_with_one_layer("ua"));
    let applied = project
        .apply(Operation::InsertLayer {
            position: 1,
            name: "New".to_string(),
            self_id: None,
            restore: None,
        })
        .expect("insert");
    let layers = &project.document().designmap.layers;
    assert_eq!(layers.len(), 2);
    assert_eq!(layers[1].name.as_deref(), Some("New"));
    // Inverse removes it.
    crate::apply(project.document_mut(), &applied.inverse).unwrap();
    assert_eq!(project.document().designmap.layers.len(), 1);
}

#[test]
fn remove_layer_inverts_via_batch_restoring_flags() {
    let mut project = Project::new(document_with_one_layer("ua"));
    // Toggle every flag before removal so the inverse exercises
    // the flag-restore branch.
    project.document_mut().designmap.layers[0].locked = true;
    project.document_mut().designmap.layers[0].printable = false;
    let applied = project
        .apply(Operation::RemoveLayer {
            layer_id: "ua".to_string(),
        })
        .expect("remove");
    assert!(project.document().designmap.layers.is_empty());
    // Inverse restores the layer with its flags.
    crate::apply(project.document_mut(), &applied.inverse).unwrap();
    let layer = &project.document().designmap.layers[0];
    assert_eq!(layer.self_id, "ua");
    assert!(layer.locked);
    assert!(!layer.printable);
    assert_eq!(layer.name.as_deref(), Some("Body"));
}

/// Removing a layer moves its child layers up to its own parent, so
/// none is left under a layer the document does not hold; undo puts
/// the layer back under its parent and the children back under it.
#[test]
fn remove_layer_reparents_its_children_and_undo_restores_them() {
    let mut doc = document_with_one_layer("top");
    doc.designmap.layers.push(layer("mid", Some("top")));
    doc.designmap.layers.push(layer("leaf-a", Some("mid")));
    doc.designmap.layers.push(layer("leaf-b", Some("mid")));
    doc.designmap.layers.push(layer("other", None));
    let before = serde_json::to_string(&doc.designmap.layers).unwrap();
    let parents = |d: &Document| -> Vec<(String, Option<String>)> {
        d.designmap
            .layers
            .iter()
            .map(|l| (l.self_id.clone(), l.parent_id.clone()))
            .collect()
    };
    let remove = Operation::RemoveLayer {
        layer_id: "mid".to_string(),
    };
    let applied = crate::apply(&mut doc, &remove).expect("remove");
    assert_eq!(
        parents(&doc),
        vec![
            ("top".to_string(), None),
            ("leaf-a".to_string(), Some("top".to_string())),
            ("leaf-b".to_string(), Some("top".to_string())),
            ("other".to_string(), None),
        ],
        "the children hang under the removed layer's parent"
    );
    let removed = serde_json::to_string(&doc.designmap.layers).unwrap();
    let undone = crate::apply(&mut doc, &applied.inverse).expect("undo");
    assert_eq!(
        serde_json::to_string(&doc.designmap.layers).unwrap(),
        before,
        "undo restores the layer, its parent and its children"
    );
    // Redo by the inverse's inverse, and by the op again.
    crate::apply(&mut doc, &undone.inverse).expect("redo");
    assert_eq!(
        serde_json::to_string(&doc.designmap.layers).unwrap(),
        removed
    );
    crate::apply(&mut doc, &applied.inverse).expect("undo again");
    assert_eq!(
        serde_json::to_string(&doc.designmap.layers).unwrap(),
        before
    );

    // A top-level layer with children: they become top-level.
    let applied = crate::apply(
        &mut doc,
        &Operation::RemoveLayer {
            layer_id: "top".to_string(),
        },
    )
    .expect("remove top");
    assert_eq!(parents(&doc)[0], ("mid".to_string(), None));
    crate::apply(&mut doc, &applied.inverse).expect("undo");
    assert_eq!(
        serde_json::to_string(&doc.designmap.layers).unwrap(),
        before
    );
}

/// Removing a layer deletes its items, with an id and without (no op can
/// name one without; it is taken by its place and captured whole), and
/// keeps the items on no layer; undo puts every item back exactly.
#[test]
fn remove_layer_deletes_its_items_and_undo_restores_them() {
    {
        let mut doc = document_with_one_layer("ua");
        let bounds = Bounds {
            top: 0.0,
            left: 0.0,
            bottom: 10.0,
            right: 10.0,
        };
        let mut named = crate::apply::new_rectangle("r1".to_string(), bounds, None);
        named.item_layer = Some("ua".to_string());
        let mut unnamed = crate::apply::new_rectangle("gone".to_string(), bounds, None);
        unnamed.self_id = None;
        unnamed.item_layer = Some("ua".to_string());
        // One that is on no layer, before the unnamed one: indices count.
        let mut free = crate::apply::new_rectangle("gone".to_string(), bounds, None);
        free.self_id = None;
        doc.spreads[0].spread.rectangles = vec![free, named, unnamed];
        doc.spreads[0].spread.frames_in_order = vec![
            FrameRef::Rectangle(2),
            FrameRef::Rectangle(0),
            FrameRef::Rectangle(1),
        ];
        let before = serde_json::to_string(&(&doc.spreads, &doc.designmap.layers)).unwrap();

        let applied = crate::apply(
            &mut doc,
            &Operation::RemoveLayer {
                layer_id: "ua".to_string(),
            },
        )
        .expect("remove");
        let spread = &doc.spreads[0].spread;
        assert_eq!(
            spread.rectangles.len(),
            1,
            "the two items on the layer go, with an id or without"
        );
        assert!(spread.rectangles[0].item_layer.is_none());
        assert_eq!(spread.frames_in_order, vec![FrameRef::Rectangle(0)]);
        let removed = serde_json::to_string(&(&doc.spreads, &doc.designmap.layers)).unwrap();
        let undone = crate::apply(&mut doc, &applied.inverse).expect("undo");
        assert_eq!(
            serde_json::to_string(&(&doc.spreads, &doc.designmap.layers)).unwrap(),
            before,
            "undo puts every item back where it was"
        );
        crate::apply(&mut doc, &undone.inverse).expect("redo by the inverse");
        assert_eq!(
            serde_json::to_string(&(&doc.spreads, &doc.designmap.layers)).unwrap(),
            removed
        );
        crate::apply(&mut doc, &applied.inverse).expect("undo again");
        crate::apply(&mut doc, &applied.op).expect("redo by the op");
        assert_eq!(
            serde_json::to_string(&(&doc.spreads, &doc.designmap.layers)).unwrap(),
            removed
        );
    }
    // A removal with nothing special to restore keeps the plain insert.
    let mut plain = document_with_one_layer("ua");
    let applied = crate::apply(
        &mut plain,
        &Operation::RemoveLayer {
            layer_id: "ua".to_string(),
        },
    )
    .expect("remove");
    let Operation::Batch { ops } = &applied.inverse else {
        panic!("a batch inverse");
    };
    assert!(matches!(
        &ops[0],
        Operation::InsertLayer { restore: None, .. }
    ));
}

/// C-35 — LOCK IS A POINTER GUARD, NOT A MUTATION GUARD.
///
/// Pinned deliberately, because the behaviour is easy to mistake for
/// a bug and easy to "fix" into a real one. `locked` is enforced at
/// HIT-TEST (`paged-canvas/src/hit.rs`), so a user cannot click or
/// drag a locked layer's items — and it is enforced NOWHERE in
/// `apply/`, so a dispatched mutation lands normally.
///
/// Refusing every mutation on a locked layer is NOT obviously right:
/// `SetLayerLocked` must work on a locked layer or nothing could be
/// unlocked, and InDesign lets you delete a locked layer from its
/// own panel. Which ops a lock should block is a product question.
///
/// What this test buys is that the answer stops being accidental:
/// anyone tightening it has to change this test on purpose, and
/// anyone relying on lock as a SCOPE or SAFETY mechanism can read
/// here that it is not one.
#[test]
fn a_locked_layer_still_takes_dispatched_mutations() {
    let mut project = Project::new(document_with_one_layer("ua"));
    project.document_mut().designmap.layers[0].locked = true;

    // Renaming a LOCKED layer applies — the lock never reaches here.
    project
        .apply(Operation::SetProperty {
            node: NodeId::Layer("ua".to_string()),
            path: PropertyPath::LayerName,
            value: Value::Text("Renamed while locked".to_string()),
        })
        .expect("a locked layer still accepts a name write");
    assert_eq!(
        layer_of(&project).name.as_deref(),
        Some("Renamed while locked"),
    );

    // And UNLOCKING works, which is why a blanket refusal would be
    // wrong rather than merely strict — it would make the lock
    // permanent.
    project
        .apply(layer_op("ua", PropertyPath::LayerLocked, false))
        .expect("a locked layer must accept a lock write");
    assert!(!layer_of(&project).locked);
}
