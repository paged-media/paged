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

//! The document table of `WorkerCore` (editor ADR 1250, engine ADR 1396):
//! several documents in one worker, each with its own model, history,
//! sessions, faces and cache key; messages without `doc` address the active
//! one, as a host that holds one document has always sent them.

use paged_canvas_wasm::dispatch::{CacheEffect, WorkerCore};
use serde_json::{json, Value};

use super::dispatch::{protocol, roundtrip, roundtrip_with_effect, small_idml, small_idml_in};

/// One message, `doc` given or not.
fn send(core: &mut WorkerCore, seq: u64, doc: Option<&str>, kind: &str, payload: Value) -> Value {
    let mut msg = json!({ "seq": seq, "protocol": protocol(), "kind": kind });
    if !payload.is_null() {
        msg["payload"] = payload;
    }
    if let Some(doc) = doc {
        msg["doc"] = json!(doc);
    }
    roundtrip(core, &msg)
}

/// Open `bytes`: in place of the active document, or beside the open ones.
fn open(core: &mut WorkerCore, seq: u64, bytes: Vec<u8>, add: bool) -> String {
    let mut payload = json!({ "bytes": bytes });
    if add {
        payload["open"] = json!("add");
    }
    let reply = send(core, seq, None, "loadDocument", payload);
    assert_eq!(reply["kind"], "documentLoaded", "{reply}");
    assert_eq!(
        reply["doc"], reply["payload"]["docId"],
        "a load names its document"
    );
    reply["doc"].as_str().unwrap().to_string()
}

fn insert(core: &mut WorkerCore, seq: u64, doc: Option<&str>, text: &str) -> Value {
    send(
        core,
        seq,
        doc,
        "mutate",
        json!({ "op": "insertText", "args": { "storyId": "story1", "offset": 0, "text": text } }),
    )
}

/// Document `doc`'s story text.
fn text(core: &mut WorkerCore, doc: &str) -> String {
    let reply = send(
        core,
        900,
        Some(doc),
        "requestStoryContent",
        json!({ "storyId": "story1" }),
    );
    assert_eq!(reply["doc"], doc, "{reply}");
    reply.to_string()
}

fn documents(core: &mut WorkerCore) -> Value {
    let reply = send(core, 901, None, "requestDocuments", Value::Null);
    assert_eq!(reply["kind"], "documents", "{reply}");
    assert!(
        reply.get("doc").is_none(),
        "a session reply names no document"
    );
    reply["payload"].clone()
}

#[test]
fn a_second_document_opens_beside_the_first_and_doc_less_messages_reach_the_active_one() {
    let mut core = WorkerCore::new();
    let a = open(&mut core, 1, small_idml(), false);
    let b = open(&mut core, 2, small_idml(), true);
    assert_ne!(a, b);
    let listed = documents(&mut core);
    assert_eq!(
        listed["active"],
        json!(a),
        "an added document does not take over: {listed}"
    );
    let ids: Vec<&str> = listed["docs"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d["docId"].as_str().unwrap())
        .collect();
    assert_eq!(ids, [a.as_str(), b.as_str()]);
    assert_eq!(core.document_count(), 2);

    let edit = insert(&mut core, 3, None, "A");
    assert_eq!(edit["kind"], "mutationApplied", "{edit}");
    assert_eq!(edit["doc"], json!(a), "without `doc`: the active document");
    assert!(text(&mut core, &a).contains("AHello"));
    assert!(!text(&mut core, &b).contains("AHello"));

    let activated = send(&mut core, 4, None, "activateDocument", json!({ "doc": b }));
    assert_eq!(activated["kind"], "documentActivated", "{activated}");
    assert_eq!(core.active_document(), Some(b.as_str()));
    let edit = insert(&mut core, 5, None, "B");
    assert_eq!(edit["doc"], json!(b));
    assert!(text(&mut core, &b).contains("BHello"));
    assert!(!text(&mut core, &a).contains("BHello"));
}

#[test]
fn each_document_undoes_its_own_steps() {
    let mut core = WorkerCore::new();
    let a = open(&mut core, 1, small_idml(), false);
    let b = open(&mut core, 2, small_idml(), true);
    insert(&mut core, 3, Some(&a), "A");
    insert(&mut core, 4, Some(&b), "B");
    insert(&mut core, 5, Some(&b), "C");

    let undone = send(&mut core, 6, Some(&a), "undo", Value::Null);
    assert_eq!(undone["kind"], "undoApplied", "{undone}");
    assert_eq!(undone["doc"], json!(a));
    assert!(!text(&mut core, &a).contains("AHello"));
    assert!(
        text(&mut core, &b).contains("CBHello"),
        "B keeps both steps"
    );

    // A has nothing left to undo; B's steps are not A's.
    let nothing = send(&mut core, 7, Some(&a), "undo", Value::Null);
    assert_ne!(nothing["kind"], "undoApplied", "{nothing}");
    assert!(text(&mut core, &b).contains("CBHello"));
    send(&mut core, 8, Some(&b), "undo", Value::Null);
    assert!(text(&mut core, &b).contains("BHello") && !text(&mut core, &b).contains("CB"));
}

#[test]
fn two_copies_of_one_template_keep_their_same_ids_apart() {
    let mut core = WorkerCore::new();
    let first = open(&mut core, 1, small_idml(), false);
    let second = open(&mut core, 2, small_idml(), true);
    let pages = |core: &mut WorkerCore, doc: &str| {
        core.with_document(Some(doc), |c| {
            c.model.as_ref().unwrap().built().pages[0].id.0.clone()
        })
        .unwrap()
    };
    assert_eq!(
        pages(&mut core, &first),
        pages(&mut core, &second),
        "one template, one set of ids"
    );

    let (edit, _) = roundtrip_with_effect(
        &mut core,
        &json!({ "seq": 3, "protocol": protocol(), "doc": second, "kind": "mutate",
                 "payload": { "op": "insertText", "args": { "storyId": "story1", "offset": 0, "text": "2" } } }),
    );
    assert_eq!(edit["doc"], json!(second));
    // The scene cache effect is the second copy's alone: the first copy's
    // page 0, the same id, keeps its scene.
    let effects = core.scene_effects(CacheEffect::InvalidatePages(vec![0]));
    let second_key = core.document_key(&second).unwrap();
    assert_eq!(
        effects,
        vec![(second_key, CacheEffect::InvalidatePages(vec![0]))]
    );
    assert_ne!(core.document_key(&first), Some(second_key));
    assert!(!text(&mut core, &first).contains("2Hello"));
    assert!(text(&mut core, &second).contains("2Hello"));
}

#[test]
fn an_export_session_belongs_to_the_document_that_began_it() {
    let mut core = WorkerCore::new();
    let a = open(&mut core, 1, small_idml(), false);
    let b = open(&mut core, 2, small_idml(), true);
    let begun = send(
        &mut core,
        3,
        Some(&b),
        "exportPdfBegin",
        json!({ "options": {} }),
    );
    assert_eq!(begun["kind"], "exportPdfBegun", "{begun}");
    assert_eq!(begun["payload"]["docId"], json!(b));
    let session = begun["payload"]["session"].clone();
    // A, the active document, is edited meanwhile; the session's steps,
    // sent without `doc`, still reach B's session.
    insert(&mut core, 4, None, "A");
    let page = send(
        &mut core,
        5,
        None,
        "exportPdfPage",
        json!({ "session": session }),
    );
    assert_eq!(page["doc"], json!(b), "{page}");
    let done = send(
        &mut core,
        6,
        None,
        "exportPdfFinish",
        json!({ "session": session }),
    );
    assert_eq!(done["doc"], json!(b), "{done}");
    assert_eq!(done["payload"]["docId"], json!(b), "{done}");
    let _ = a;
}

#[test]
fn a_closed_document_takes_its_sessions_and_a_late_step_finds_nothing() {
    let mut core = WorkerCore::new();
    let a = open(&mut core, 1, small_idml(), false);
    let b = open(&mut core, 2, small_idml(), true);
    let begun = send(
        &mut core,
        3,
        Some(&b),
        "exportPdfBegin",
        json!({ "options": {} }),
    );
    let session = begun["payload"]["session"].clone();

    let closed = send(&mut core, 4, None, "closeDocument", json!({ "doc": b }));
    assert_eq!(closed["kind"], "documentClosed", "{closed}");
    assert_eq!(closed["doc"], json!(b));
    assert_eq!(closed["payload"]["active"], json!(a), "A stays active");
    assert_eq!(core.document_count(), 1);
    // The step of B's session, late, is not A's to answer.
    let late = send(
        &mut core,
        5,
        None,
        "exportPdfPage",
        json!({ "session": session }),
    );
    assert_ne!(late["kind"], "exportPdfPageDone", "{late}");
    assert_ne!(late["doc"], json!(b), "{late}");
    // A message naming B is refused.
    let refused = insert(&mut core, 6, Some(&b), "B");
    assert_eq!(refused["kind"], "mutationFailed", "{refused}");
    assert_eq!(
        refused["payload"]["error"]["kind"], "unknownDocument",
        "{refused}"
    );
    assert_eq!(refused["doc"], json!(b));

    // Closing the active document leaves none active.
    let closed = send(&mut core, 7, None, "closeDocument", json!({ "doc": a }));
    assert!(closed["payload"]["active"].is_null(), "{closed}");
    assert_eq!(core.active_document(), None);
    let none = insert(&mut core, 8, None, "A");
    assert_eq!(none["payload"]["error"]["kind"], "noDocument", "{none}");
}

#[test]
fn closing_and_replacing_drop_the_documents_scenes() {
    let mut core = WorkerCore::new();
    let a = open(&mut core, 1, small_idml(), false);
    let a_key = core.document_key(&a).unwrap();
    let a2 = open(&mut core, 2, small_idml(), false);
    let a2_key = core.document_key(&a2).unwrap();
    assert_eq!(core.document_count(), 1, "a load without `open` replaces");
    assert_ne!(a_key, a2_key, "a replacing document gets a key of its own");
    let effects = core.scene_effects(CacheEffect::ClearAll);
    assert!(
        effects.contains(&(a_key, CacheEffect::ClearAll)),
        "{effects:?}"
    );
    assert!(
        effects.contains(&(a2_key, CacheEffect::ClearAll)),
        "{effects:?}"
    );

    let b = open(&mut core, 3, small_idml(), true);
    let b_key = core.document_key(&b).unwrap();
    core.scene_effects(CacheEffect::None);
    send(&mut core, 4, None, "closeDocument", json!({ "doc": b }));
    let effects = core.scene_effects(CacheEffect::None);
    assert_eq!(effects, vec![(b_key, CacheEffect::ClearAll)]);
}

#[test]
fn a_document_face_is_that_documents_and_a_session_face_reaches_every_document() {
    let fonts = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts");
    let (Ok(inter), Ok(lora)) = (
        std::fs::read(fonts.join("Inter.ttf")),
        std::fs::read(fonts.join("Lora.ttf")),
    ) else {
        panic!(
            "Inter.ttf / Lora.ttf are committed at engine/core/corpus/fonts; a partial checkout?"
        );
    };
    let mut core = WorkerCore::new();
    let load = |core: &mut WorkerCore, seq: u64, add: bool| {
        let mut payload = json!({ "bytes": small_idml_in(Some("Lora")), "font": inter });
        if add {
            payload["open"] = json!("add");
        }
        let reply = send(core, seq, None, "loadDocument", payload);
        reply["doc"].as_str().unwrap().to_string()
    };
    let a = load(&mut core, 1, false);
    let b = load(&mut core, 2, true);
    let advances = |core: &mut WorkerCore, doc: &str| -> Vec<u32> {
        core.with_document(Some(doc), |c| {
            c.model
                .as_ref()
                .unwrap()
                .built()
                .story_layout("story1")
                .iter()
                .flat_map(|l| l.clusters.iter().map(|c| c.x_pt.to_bits()))
                .collect()
        })
        .unwrap()
    };
    let fallback = advances(&mut core, &a);
    assert_eq!(fallback, advances(&mut core, &b));

    // B's own face lays out B alone.
    let reg = send(
        &mut core,
        3,
        Some(&b),
        "registerFont",
        json!({ "family": "Lora", "bytes": lora }),
    );
    assert_eq!(reg["kind"], "fontRegistered", "{reg}");
    assert_eq!(reg["doc"], json!(b));
    assert_eq!(
        advances(&mut core, &a),
        fallback,
        "A does not lay out with B's face"
    );
    assert_ne!(advances(&mut core, &b), fallback);
    let face = |core: &mut WorkerCore, doc: &str| {
        send(
            core,
            4,
            Some(doc),
            "requestFontFaceBytes",
            json!({ "family": "Lora" }),
        )["payload"]["found"]
            .clone()
    };
    assert_eq!(face(&mut core, &b), json!(true));
    assert_eq!(face(&mut core, &a), json!(false));

    // A session face reaches every open document; the reply names the
    // pages it re-laid out in each.
    let reg = send(
        &mut core,
        5,
        None,
        "registerFont",
        json!({ "family": "Lora", "bytes": lora }),
    );
    assert!(reg.get("doc").is_none(), "{reg}");
    assert_ne!(
        advances(&mut core, &a),
        fallback,
        "A lays out with the session face"
    );
    let relaid: Vec<&str> = reg["payload"]["documents"]
        .as_array()
        .map(|d| d.iter().map(|e| e["docId"].as_str().unwrap()).collect())
        .unwrap_or_default();
    assert!(relaid.contains(&a.as_str()), "{reg}");

    // Clearing the session's faces keeps B's own.
    send(&mut core, 6, None, "clearFontRegistry", Value::Null);
    assert_eq!(advances(&mut core, &a), fallback);
    assert_ne!(advances(&mut core, &b), fallback, "B keeps its own face");
}

#[test]
fn an_unknown_document_is_refused_and_a_binary_door_names_its_document() {
    let mut core = WorkerCore::new();
    let a = open(&mut core, 1, small_idml(), false);
    let refused = send(
        &mut core,
        2,
        Some("doc-404"),
        "requestDocumentMeta",
        Value::Null,
    );
    assert_eq!(
        refused["payload"]["error"]["kind"], "unknownDocument",
        "{refused}"
    );
    assert_eq!(refused["seq"], 2);

    // The binary load opens beside, and a door for the other document
    // answers for it.
    let (reply, _) = core.load_document_bytes(
        3,
        &small_idml(),
        (None, None),
        None,
        None,
        paged_canvas::channel::OpenMode::Add,
    );
    let b = reply.doc.clone().expect("the load names its document");
    assert_ne!(b, a);
    assert_eq!(core.active_document(), Some(a.as_str()));
    let read = core.with_document(Some(&b), |c| {
        c.model.as_ref().map(|m| m.doc_id().to_string())
    });
    assert_eq!(read, Ok(Some(b.clone())));
    assert_eq!(
        core.with_document(Some("doc-404"), |_| ()),
        Err("doc-404".to_string())
    );
}
