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

//! `makeEnvelope` and `expandEnvelope` (engine ADR 1553).

use crate::item_sets::{once, package, refusal};
use paged_canvas::channel::Mutation;
use paged_canvas::{CanvasModel, ElementId};
use paged_mutate::operation::{EffectEntrySpec, EffectKind};
use paged_mutate::{PropertyPath, Value};
use paged_wire::artwork_ops::*;

/// A box of 100 by 50, an oval behind a frame of 200 by 200, and a group.
fn load() -> CanvasModel {
    let spread = r#"<Spread Self="s" PageCount="1"><Page Self="p" GeometricBounds="0 0 600 600"/>
  <Rectangle Self="low" GeometricBounds="100 100 150 200" ItemTransform="1 0 0 1 0 0"/>
  <Oval Self="oval" GeometricBounds="200 100 300 200" ItemTransform="1 0 0 1 0 0"/>
  <Rectangle Self="flipped" GeometricBounds="0 0 50 100" ItemTransform="-1 0 0 1 200 100"/>
  <GraphicLine Self="line" ItemTransform="1 0 0 1 0 0"><Properties><PathGeometry><GeometryPathType PathOpen="true"><PathPointArray><PathPointType Anchor="0 0" LeftDirection="0 0" RightDirection="0 0"/><PathPointType Anchor="50 50" LeftDirection="50 50" RightDirection="50 50"/></PathPointArray></GeometryPathType></PathGeometry></Properties></GraphicLine>
  <Group Self="group" ItemTransform="1 0 0 1 0 0"><Rectangle Self="inner" GeometricBounds="0 0 9 9" ItemTransform="1 0 0 1 0 0"/></Group>
  <Rectangle Self="top" GeometricBounds="300 300 500 500" ItemTransform="1 0 0 1 0 0"/>
</Spread>"#;
    package(&[("Spread", "Spreads/1.xml", spread)])
}

fn rect(id: &str) -> ElementId {
    ElementId::Rectangle(id.into())
}

fn oval() -> ElementId {
    ElementId::Oval("oval".into())
}

fn stack(m: &CanvasModel, id: &ElementId) -> Vec<EffectEntrySpec> {
    let read = m.element_properties(id).expect("an item").entries;
    let entries = read.into_iter().find_map(|e| match e.value {
        Some(Value::EffectStack { entries, .. }) if e.path == PropertyPath::FrameEffectStack => {
            Some(entries)
        }
        _ => None,
    });
    entries.unwrap_or_default()
}

fn kinds(m: &CanvasModel, id: &ElementId) -> Vec<EffectKind> {
    stack(m, id).iter().map(|e| e.kind).collect()
}

fn envelope(items: Vec<ElementId>) -> MakeEnvelope {
    MakeEnvelope {
        items,
        ..MakeEnvelope::default()
    }
}

#[test]
fn a_warp_and_a_mesh_go_on_top_of_the_stack() {
    let mut m = load();
    let both = vec![rect("low"), oval(), ElementId::Group("group".into())];
    once(&mut m, Mutation::MakeEnvelope(envelope(both)));
    for id in [rect("low"), oval()] {
        let [warp] = &stack(&m, &id)[..] else {
            panic!("one entry")
        };
        assert_eq!(warp.style.as_deref(), Some("arc"));
        assert_eq!(warp.bend_pct, Some(50.0));
    }
    let mesh = EnvelopeMesh {
        rows: Some(2),
        columns: Some(90),
    };
    once(
        &mut m,
        Mutation::MakeEnvelope(MakeEnvelope {
            mesh: Some(mesh),
            ..envelope(vec![rect("low")])
        }),
    );
    let entries = stack(&m, &rect("low"));
    assert_eq!(entries[1].kind, EffectKind::Envelope);
    assert_eq!((entries[1].rows, entries[1].columns), (Some(2), Some(50)));
    assert_eq!(entries[1].mesh.as_ref().map(Vec::len), Some(7 * 151));

    let group = envelope(vec![ElementId::Group("group".into())]);
    let why = refusal(&mut m, Mutation::MakeEnvelope(group));
    assert!(why.contains("not a group"), "{why}");
    let two_ways = MakeEnvelope {
        warp: Some(WarpSettings::default()),
        top_object: true,
        ..envelope(vec![rect("low")])
    };
    let why = refusal(&mut m, Mutation::MakeEnvelope(two_ways));
    assert!(why.contains("name one"), "{why}");
}

/// Where the corners of an item's box go, on the page.
fn corners(m: &CanvasModel, id: &str, [x, y, w, h]: [f32; 4], flipped: bool) -> [[f32; 2]; 4] {
    let entries = stack(m, &rect(id));
    let net = entries.last().and_then(|e| e.mesh.clone()).expect("a mesh");
    [0, 3, 12, 15].map(|k| {
        let [u, v] = net[k];
        let u = if flipped { 1.0 - u } else { u };
        [x + u * w, y + v * h].map(|v| v.round())
    })
}

#[test]
fn the_frontmost_outline_bends_the_others_and_goes() {
    let mut m = load();
    let into_top = |items: Vec<ElementId>| {
        Mutation::MakeEnvelope(MakeEnvelope {
            top_object: true,
            ..envelope(items)
        })
    };
    // The two lie in the same place, one of them mirrored.
    once(
        &mut m,
        into_top(vec![rect("flipped"), rect("top"), rect("low")]),
    );
    let there = [
        [300.0, 300.0],
        [500.0, 300.0],
        [300.0, 500.0],
        [500.0, 500.0],
    ];
    let at = [100.0, 100.0, 100.0, 50.0];
    assert_eq!(corners(&m, "low", at, false), there);
    let [a, b, c, d] = corners(&m, "flipped", at, true);
    assert_eq!([b, a, d, c], there, "its left is on the right");
    assert!(m.element_properties(&rect("top")).is_none());

    let line = ElementId::GraphicLine("line".into());
    let why = refusal(&mut m, into_top(vec![rect("low")]));
    assert!(why.contains("in front of it"), "{why}");
    let why = refusal(&mut load(), into_top(vec![oval(), line]));
    assert!(
        why.contains("in front of it") || why.contains("one closed path"),
        "{why}"
    );
}

#[test]
fn expanding_leaves_what_is_over_the_envelope() {
    let mut m = load();
    once(
        &mut m,
        Mutation::MakeEnvelope(envelope(vec![oval(), rect("low")])),
    );
    let mut entries = stack(&m, &oval());
    entries.push(EffectEntrySpec::new(EffectKind::ZigZag));
    entries.push(EffectEntrySpec::new(EffectKind::SoftEdge));
    m.apply_mutation(&Mutation::SetElementProperty {
        element_id: oval(),
        path: PropertyPath::FrameEffectStack,
        value: Value::EffectStack {
            entries,
            prev: None,
        },
    })
    .expect("more effects");
    let items = vec![oval(), rect("low"), rect("top")];
    once(&mut m, Mutation::ExpandEnvelope { items });
    let path = ElementId::Polygon("oval".into());
    assert_eq!(kinds(&m, &path), [EffectKind::ZigZag, EffectKind::SoftEdge]);
    assert!(kinds(&m, &rect("low")).is_empty());
    assert!(m.path_anchors(&rect("low")).expect("a path").anchors.len() >= 4);

    let items = vec![rect("top")];
    let why = refusal(&mut m, Mutation::ExpandEnvelope { items });
    assert!(why.contains("none of the items has an envelope"), "{why}");
}
