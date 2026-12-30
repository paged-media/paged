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

//! What an object edit's reply says, and what the wire refuses, driven
//! through the dispatch as the browser worker drives it.
//!
//! 1. `mutationApplied.changedIds` names the page items a property write
//!    wrote; it is absent when the engine cannot name them all.
//! 2. `mutationApplied.pageIds` narrows to the item's spread for a paint
//!    write on a plain page item, and is every page otherwise. The pages
//!    left out are checked: their display lists did not change.
//! 3. A mutation carrying a NaN or an infinity in any numeric field is
//!    refused whole with the typed `nonFinite` error.

use std::io::Write;

use paged_canvas_wasm::dispatch::WorkerCore;

fn clock() -> f64 {
    0.0
}

/// Three pages on two spreads: `r1` (a rectangle) and `t1` (a text frame)
/// on the first spread's pages `p1` / `p2`, `r3` on `p3`.
fn idml() -> Vec<u8> {
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        let mut put = |name: &str, body: &str| {
            zip.start_file(name, opts).unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        };
        put("mimetype", "application/vnd.adobe.indesign-idml-package");
        put(
            "META-INF/container.xml",
            r#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>"#,
        );
        put(
            "designmap.xml",
            r#"<?xml version="1.0" encoding="UTF-8"?>
<Document DOMVersion="13.1" Self="d1">
<idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
<idPkg:Spread src="Spreads/Spread_s2.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
<idPkg:Story src="Stories/Story_st1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
</Document>"#,
        );
        put(
            "Spreads/Spread_s1.xml",
            r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Spread Self="s1" PageCount="2">
<Page Self="p1" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>
<Page Self="p2" Name="2" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 612 0"/>
<Rectangle Self="r1" GeometricBounds="100 100 300 300" ItemTransform="1 0 0 1 0 0" FillColor="Color/Black"/>
<TextFrame Self="t1" ParentStory="st1" GeometricBounds="400 100 500 300" ItemTransform="1 0 0 1 0 0"/>
</Spread></idPkg:Spread>"#,
        );
        put(
            "Spreads/Spread_s2.xml",
            r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Spread Self="s2" PageCount="1">
<Page Self="p3" Name="3" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>
<Rectangle Self="r3" GeometricBounds="100 100 300 300" ItemTransform="1 0 0 1 0 0" FillColor="Color/Black"/>
</Spread></idPkg:Spread>"#,
        );
        put(
            "Stories/Story_st1.xml",
            r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Story xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Story Self="st1"><ParagraphStyleRange><CharacterStyleRange><Content>text</Content></CharacterStyleRange></ParagraphStyleRange></Story>
</idPkg:Story>"#,
        );
        zip.finish().unwrap();
    }
    buf
}

fn loaded() -> WorkerCore {
    let mut core = WorkerCore::new();
    let msg = serde_json::json!({
        "seq": 1, "protocol": 0, "kind": "loadDocument",
        "payload": { "bytes": idml() },
    });
    let (reply, _) = core.handle_message(&msg.to_string(), &clock);
    assert!(reply.contains("documentLoaded"), "fixture loads: {reply}");
    assert_eq!(core.model.as_ref().unwrap().page_count(), 3);
    core
}

fn mutate(core: &mut WorkerCore, mutation: serde_json::Value) -> serde_json::Value {
    let msg = serde_json::json!({ "seq": 9, "protocol": 0, "kind": "mutate", "payload": mutation });
    let (reply, _) = core.handle_message(&msg.to_string(), &clock);
    serde_json::from_str(&reply).unwrap()
}

fn applied(core: &mut WorkerCore, mutation: serde_json::Value) -> serde_json::Value {
    let reply = mutate(core, mutation);
    assert_eq!(reply["kind"], "mutationApplied", "{reply}");
    reply["payload"].clone()
}

/// Each page's id and the digest of what it draws.
fn digests(core: &WorkerCore) -> Vec<(String, u64)> {
    core.model
        .as_ref()
        .unwrap()
        .built()
        .pages
        .iter()
        .map(|p| (p.id.0.clone(), p.list.digest()))
        .collect()
}

fn set(kind: &str, id: &str, path: &str, value: serde_json::Value) -> serde_json::Value {
    serde_json::json!({ "op": "setElementProperty", "args": {
        "elementId": { "kind": kind, "id": id }, "path": path, "value": value } })
}

fn opacity(kind: &str, id: &str, v: f64) -> serde_json::Value {
    set(
        kind,
        id,
        "frameOpacity",
        serde_json::json!({ "type": "length", "value": v }),
    )
}

fn ids(v: &[(&str, &str)]) -> serde_json::Value {
    serde_json::Value::Array(
        v.iter()
            .map(|(kind, id)| serde_json::json!({ "kind": kind, "id": id }))
            .collect(),
    )
}

const ALL: [&str; 3] = ["p1", "p2", "p3"];

#[test]
fn a_paint_write_names_its_item_and_its_spreads_pages() {
    let mut core = loaded();
    let before = digests(&core);
    let p = applied(&mut core, opacity("rectangle", "r1", 40.0));
    assert_eq!(p["changedIds"], ids(&[("rectangle", "r1")]));
    // `r1` sits on the spread of p1 and p2; p3 is another spread.
    assert_eq!(p["pageIds"], serde_json::json!(["p1", "p2"]));
    let after = digests(&core);
    assert_ne!(before[0], after[0], "the item's page changed");
    // The page left out draws what it drew.
    assert_eq!(before[2], after[2], "p3 is untouched");

    // The other spread's item names the other spread's page.
    let before = digests(&core);
    let p = applied(&mut core, opacity("rectangle", "r3", 60.0));
    assert_eq!(p["changedIds"], ids(&[("rectangle", "r3")]));
    assert_eq!(p["pageIds"], serde_json::json!(["p3"]));
    let after = digests(&core);
    assert_eq!(before[0], after[0], "p1 is untouched");
    assert_eq!(before[1], after[1], "p2 is untouched");
    assert_ne!(before[2], after[2]);

    // A batch of paint writes across both spreads names both.
    let p = applied(
        &mut core,
        serde_json::json!({ "op": "batch", "args": { "ops": [
            opacity("rectangle", "r1", 70.0),
            opacity("rectangle", "r3", 70.0),
            opacity("rectangle", "r1", 80.0),
        ] } }),
    );
    assert_eq!(
        p["changedIds"],
        ids(&[("rectangle", "r1"), ("rectangle", "r3")])
    );
    assert_eq!(p["pageIds"], serde_json::json!(ALL));
}

#[test]
fn a_write_that_is_not_a_plain_paint_keeps_every_page() {
    let mut core = loaded();
    // A resize can move text and wrap: every page, and the item is named.
    let p = applied(
        &mut core,
        serde_json::json!({ "op": "resizeFrame", "args": {
            "frameId": "r1", "bounds": [100.0, 100.0, 320.0, 320.0] } }),
    );
    assert_eq!(p["changedIds"], ids(&[("rectangle", "r1")]));
    assert_eq!(p["pageIds"], serde_json::json!(ALL));
    // A text frame's paint: the frame is in a story, so every page.
    let p = applied(&mut core, opacity("textFrame", "t1", 50.0));
    assert_eq!(p["changedIds"], ids(&[("textFrame", "t1")]));
    assert_eq!(p["pageIds"], serde_json::json!(ALL));
    // A property that is not paint, on a plain item.
    let p = applied(
        &mut core,
        set(
            "rectangle",
            "r3",
            "itemName",
            serde_json::json!({ "type": "text", "value": "box" }),
        ),
    );
    assert_eq!(p["changedIds"], ids(&[("rectangle", "r3")]));
    assert_eq!(p["pageIds"], serde_json::json!(ALL));
}

#[test]
fn changed_ids_is_absent_when_the_items_cannot_all_be_named() {
    let mut core = loaded();
    // An insert creates an item (`createdId` names it).
    let p = applied(
        &mut core,
        serde_json::json!({ "op": "insertFrame", "args": {
            "pageId": "p1", "bounds": [10.0, 10.0, 50.0, 50.0] } }),
    );
    assert!(p.get("changedIds").is_none(), "{p}");
    assert!(p["createdId"].is_object());
    // A text edit.
    let p = applied(
        &mut core,
        serde_json::json!({ "op": "insertText", "args": {
            "storyId": "st1", "offset": 0, "text": "a" } }),
    );
    assert!(p.get("changedIds").is_none(), "{p}");
    // A batch with a child that is not a property write.
    let p = applied(
        &mut core,
        serde_json::json!({ "op": "batch", "args": { "ops": [
            opacity("rectangle", "r1", 30.0),
            { "op": "insertFrame", "args": { "pageId": "p3", "bounds": [10.0, 10.0, 50.0, 50.0] } },
        ] } }),
    );
    assert!(p.get("changedIds").is_none(), "{p}");
    assert_eq!(p["pageIds"], serde_json::json!(ALL));
    // A removal.
    let p = applied(
        &mut core,
        serde_json::json!({ "op": "deleteFrame", "args": { "frameId": "r3" } }),
    );
    assert!(p.get("changedIds").is_none(), "{p}");
}

/// Every position of a JSON number inside `v`, as a pointer.
fn number_paths(v: &serde_json::Value, at: String, out: &mut Vec<String>) {
    match v {
        serde_json::Value::Number(_) => out.push(at),
        serde_json::Value::Array(items) => {
            for (i, item) in items.iter().enumerate() {
                number_paths(item, format!("{at}/{i}"), out);
            }
        }
        serde_json::Value::Object(map) => {
            for (k, item) in map {
                number_paths(item, format!("{at}/{k}"), out);
            }
        }
        _ => {}
    }
}

#[test]
fn a_non_finite_number_in_any_numeric_field_is_refused_whole() {
    // Representative writes: geometry, a transform, a size, an opacity, a
    // stroke weight, an insert, a line, a path, an app-state write that
    // never becomes an operation, and a batch.
    let length = |v: f64| serde_json::json!({ "type": "length", "value": v });
    let ops = [
        serde_json::json!({ "op": "resizeFrame", "args": {
            "frameId": "r1", "bounds": [100.0, 100.0, 320.0, 320.0] } }),
        serde_json::json!({ "op": "moveFrame", "args": {
            "frameId": "r1", "transform": [1.0, 0.0, 0.0, 1.0, 5.0, 5.0] } }),
        set("rectangle", "r1", "frameOpacity", length(40.0)),
        set("rectangle", "r1", "frameStrokeWeight", length(2.0)),
        set(
            "rectangle",
            "r1",
            "frameBounds",
            serde_json::json!({ "type": "bounds", "value": [100.0, 100.0, 310.0, 310.0] }),
        ),
        serde_json::json!({ "op": "insertFrame", "args": {
            "pageId": "p1", "bounds": [10.0, 10.0, 50.0, 50.0] } }),
        serde_json::json!({ "op": "insertLine", "args": {
            "pageId": "p1", "start": [10.0, 10.0], "end": [50.0, 50.0] } }),
        serde_json::json!({ "op": "setDocumentDefaults", "args": {
            "fillColor": null, "strokeColor": null, "strokeWeight": 1.5 } }),
        serde_json::json!({ "op": "batch", "args": { "ops": [
            set("rectangle", "r3", "frameOpacity", length(40.0)),
            { "op": "resizeFrame", "args": { "frameId": "r3", "bounds": [100.0, 100.0, 320.0, 320.0] } },
        ] } }),
    ];
    let mut refused = 0usize;
    for op in &ops {
        // The op itself is one the engine applies.
        let mut fresh = loaded();
        let ok = mutate(&mut fresh, op.clone());
        assert_eq!(ok["kind"], "mutationApplied", "{op}: {ok}");

        let mut paths = Vec::new();
        number_paths(op, String::new(), &mut paths);
        assert!(!paths.is_empty(), "{op} has numbers to sweep");
        let mut fields = 0usize;
        for path in &paths {
            // 1e39 is a JSON number an `f32` field reads as infinity.
            let mut bad = op.clone();
            *bad.pointer_mut(path).unwrap() = serde_json::json!(1e39);
            let mut core = loaded();
            let before = digests(&core);
            let log = core.model.as_ref().unwrap().applied_log_len();
            let reply = mutate(&mut core, bad.clone());
            assert_eq!(reply["kind"], "mutationFailed", "{bad}: {reply}");
            let error = &reply["payload"]["error"];
            assert_eq!(error["kind"], "nonFinite", "{bad}: {reply}");
            assert!(error["details"]["field"].is_string(), "{reply}");
            // Nothing applied, nothing logged.
            let model = core.model.as_ref().unwrap();
            assert_eq!(model.applied_log_len(), log, "{bad}");
            assert_eq!(digests(&core), before, "{bad}");
            fields += 1;
        }
        refused += fields;
    }
    // 4 + 6 + 1 + 1 + 4 + 4 + 4 + 1 + (1 + 4).
    assert_eq!(refused, 30);
}

#[test]
fn nan_and_both_infinities_are_refused_by_the_model() {
    use paged_canvas::channel::{Mutation, WorkerError};
    let mut core = loaded();
    let model = core.model.as_mut().unwrap();
    let log = model.applied_log_len();
    for bad in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
        let cases = [
            Mutation::ResizeFrame {
                frame_id: "r1".into(),
                bounds: (100.0, bad, 300.0, 300.0),
            },
            Mutation::InsertFrame {
                page_id: paged_canvas::PageId("p1".into()),
                bounds: (10.0, 10.0, 50.0, bad),
            },
            Mutation::SetDocumentDefaults {
                fill_color: None,
                stroke_color: None,
                stroke_weight: Some(bad),
            },
            Mutation::Batch {
                ops: vec![Mutation::Batch {
                    ops: vec![Mutation::MoveFrame {
                        frame_id: "r1".into(),
                        transform: [1.0, 0.0, 0.0, 1.0, bad, 0.0],
                    }],
                    label: None,
                }],
                label: None,
            },
        ];
        for m in cases {
            match model.apply_mutation(&m) {
                Err(WorkerError::NonFinite { .. }) => {}
                other => panic!("{m:?}: expected a nonFinite refusal, got {other:?}"),
            }
        }
    }
    assert_eq!(model.applied_log_len(), log, "nothing was logged");
    // The same writes with finite numbers apply.
    model
        .apply_mutation(&Mutation::ResizeFrame {
            frame_id: "r1".into(),
            bounds: (100.0, 100.0, 300.0, 300.0),
        })
        .expect("a finite resize applies");
}
