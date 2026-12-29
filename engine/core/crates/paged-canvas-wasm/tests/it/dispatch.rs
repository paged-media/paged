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

//! Native end-to-end coverage of the worker dispatch envelope (audit
//! B11). The wasm-bindgen surface in `paged-canvas-wasm` used to be the
//! ONLY home of the parse → dispatch → serialise message handling, and
//! it compiled solely under `target_arch = "wasm32"` — invisible to
//! `cargo test`. The dispatch is now extracted into
//! `paged_canvas_wasm::dispatch::WorkerCore`, which is target-agnostic,
//! so these tests drive the exact same envelope the browser worker does:
//! a JSON `MainToWorker` string in, a JSON `WorkerToMain` string out.
//!
//! Every case below asserts on the *wire* (the serialised reply) rather
//! than internal state, because the wire is the contract the editor
//! client correlates against. The `rebuild_ms` clock is stubbed so the
//! tests stay deterministic.

use std::io::Write;

use paged_canvas_wasm::dispatch::{CacheEffect, WorkerCore};

/// Deterministic clock: every call returns the same instant, so
/// `rebuild_ms` is always 0.0 and replies are byte-stable.
pub(crate) fn frozen_clock() -> f64 {
    0.0
}

/// Run one message through the full envelope and parse the reply back
/// into a `serde_json::Value` so cases can assert on wire fields.
pub(crate) fn roundtrip(core: &mut WorkerCore, msg: &serde_json::Value) -> serde_json::Value {
    let input = serde_json::to_string(msg).unwrap();
    let (reply, _effect) = core.handle_message(&input, &frozen_clock);
    serde_json::from_str(&reply).expect("reply must be valid JSON")
}

/// Same as `roundtrip` but also returns the GPU cache effect so the
/// scene-cache-scoping cases can assert on it.
pub(crate) fn roundtrip_with_effect(
    core: &mut WorkerCore,
    msg: &serde_json::Value,
) -> (serde_json::Value, CacheEffect) {
    let input = serde_json::to_string(msg).unwrap();
    let (reply, effect) = core.handle_message(&input, &frozen_clock);
    (serde_json::from_str(&reply).unwrap(), effect)
}

/// A one-page, one-story IDML so mutate / caret / word-bounds /
/// export-idml have real content to operate on. Story `story1` carries
/// "Hello world" in frame `tf1` on page `p1`.
pub(crate) fn small_idml() -> Vec<u8> {
    small_idml_in(None)
}

/// `small_idml()` with its run asking for `font` (`AppliedFont`).
pub(crate) fn small_idml_in(font: Option<&str>) -> Vec<u8> {
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);

        zip.start_file("mimetype", opts).unwrap();
        zip.write_all(b"application/vnd.adobe.indesign-idml-package")
            .unwrap();
        zip.start_file("META-INF/container.xml", opts).unwrap();
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>"#,
        )
        .unwrap();
        zip.start_file("designmap.xml", opts).unwrap();
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
<Document DOMVersion="13.1" Self="d1">
<idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
<idPkg:Story src="Stories/Story_story1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
</Document>"#,
        )
        .unwrap();
        zip.start_file("Spreads/Spread_s1.xml", opts).unwrap();
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Spread Self="s1" PageCount="1">
<Page Self="p1" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>
<TextFrame Self="tf1" ParentStory="story1" GeometricBounds="100 100 400 400" ItemTransform="1 0 0 1 0 0"/>
</Spread></idPkg:Spread>"#,
        )
        .unwrap();
        zip.start_file("Stories/Story_story1.xml", opts).unwrap();
        let applied_font = font
            .map(|f| format!(r#" AppliedFont="{f}""#))
            .unwrap_or_default();
        zip.write_all(
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Story xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Story Self="story1">
<ParagraphStyleRange>
<CharacterStyleRange{applied_font}><Content>Hello world</Content></CharacterStyleRange>
</ParagraphStyleRange>
</Story></idPkg:Story>"#
            )
            .as_bytes(),
        )
        .unwrap();
        zip.finish().unwrap();
    }
    buf
}

/// Build a `loadDocument` message carrying `small_idml()`.
fn load_msg(seq: u64) -> serde_json::Value {
    let bytes: Vec<u8> = small_idml();
    serde_json::json!({
        "seq": seq,
        "protocol": protocol(),
        "kind": "loadDocument",
        "payload": { "bytes": bytes }
    })
}

/// The protocol version the dispatch stamps on every reply. Read it off
/// a `Hello`/`Ready` round-trip so the test never hardcodes a stale
/// number (it rides whatever `PROTOCOL_VERSION` the build carries).
pub(crate) fn protocol() -> u64 {
    let mut core = WorkerCore::new();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 0, "protocol": 0, "kind": "hello" }),
    );
    reply["protocol"].as_u64().unwrap()
}

/// Load `small_idml()` into a fresh core and return it ready for the
/// content-bearing cases. Asserts the load succeeded.
pub(crate) fn loaded_core() -> WorkerCore {
    let mut core = WorkerCore::new();
    let reply = roundtrip(&mut core, &load_msg(1));
    assert_eq!(
        reply["kind"], "documentLoaded",
        "fixture must load: {reply}"
    );
    core
}

// ---------------------------------------------------------------------
// 1. Handshake
// ---------------------------------------------------------------------

#[test]
fn hello_replies_ready_with_protocol_echo() {
    let mut core = WorkerCore::new();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 0, "protocol": 0, "kind": "hello" }),
    );
    assert_eq!(reply["kind"], "ready");
    // Ready carries the protocol both in the envelope and the payload.
    let p = protocol();
    assert_eq!(reply["protocol"].as_u64().unwrap(), p);
    assert_eq!(reply["payload"]["protocol"].as_u64().unwrap(), p);
    // The seq is echoed back so the client can correlate.
    assert_eq!(reply["seq"].as_u64().unwrap(), 0);
}

// ---------------------------------------------------------------------
// 2. Load
// ---------------------------------------------------------------------

#[test]
fn load_document_replies_document_loaded_with_handle() {
    let mut core = WorkerCore::new();
    let reply = roundtrip(&mut core, &load_msg(7));
    assert_eq!(reply["kind"], "documentLoaded");
    assert_eq!(reply["seq"].as_u64().unwrap(), 7);
    // Handle carries the one page + its Letter dimensions.
    let handle = &reply["payload"];
    assert_eq!(handle["pageCount"].as_u64().unwrap(), 1);
    assert_eq!(handle["pageIds"][0].as_str().unwrap(), "p1");
    let (w, h) = (
        handle["pageSizesPt"][0][0].as_f64().unwrap(),
        handle["pageSizesPt"][0][1].as_f64().unwrap(),
    );
    assert!((w - 612.0).abs() < 0.1, "width {w}");
    assert!((h - 792.0).abs() < 0.1, "height {h}");
}

#[test]
fn new_blank_document_replies_document_loaded_with_one_letter_page() {
    let mut core = WorkerCore::new();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 4,
            "protocol": protocol(),
            "kind": "newBlankDocument",
            "payload": { "widthPt": 612.0, "heightPt": 792.0 }
        }),
    );
    // Same wire contract as loadDocument — the editor correlates on it.
    assert_eq!(reply["kind"], "documentLoaded", "blank must load: {reply}");
    assert_eq!(reply["seq"].as_u64().unwrap(), 4);
    let handle = &reply["payload"];
    assert_eq!(handle["pageCount"].as_u64().unwrap(), 1);
    let (w, h) = (
        handle["pageSizesPt"][0][0].as_f64().unwrap(),
        handle["pageSizesPt"][0][1].as_f64().unwrap(),
    );
    assert!((w - 612.0).abs() < 0.1, "blank width {w}");
    assert!((h - 792.0).abs() < 0.1, "blank height {h}");
}

#[test]
fn new_blank_document_clears_the_gpu_scene_cache() {
    // Mirrors load: installing a new document must drop the previous
    // model's per-page Vello scene cache.
    let mut core = loaded_core();
    let (reply, effect) = roundtrip_with_effect(
        &mut core,
        &serde_json::json!({
            "seq": 9,
            "protocol": protocol(),
            "kind": "newBlankDocument",
            "payload": { "widthPt": 595.28, "heightPt": 841.89 }
        }),
    );
    assert_eq!(reply["kind"], "documentLoaded");
    assert!(matches!(effect, CacheEffect::ClearAll));
}

#[test]
fn load_document_clears_the_gpu_scene_cache() {
    let mut core = WorkerCore::new();
    let (_reply, effect) = roundtrip_with_effect(&mut core, &load_msg(1));
    assert_eq!(effect, CacheEffect::ClearAll);
}

#[test]
fn load_document_with_garbage_bytes_replies_load_failed() {
    let mut core = WorkerCore::new();
    let msg = serde_json::json!({
        "seq": 2,
        "protocol": protocol(),
        "kind": "loadDocument",
        "payload": { "bytes": [0u8, 1, 2, 3, 4] }
    });
    let reply = roundtrip(&mut core, &msg);
    assert_eq!(reply["kind"], "loadFailed");
    assert!(reply["payload"]["error"].is_object());
}

#[test]
fn load_stats_report_one_page_one_story() {
    // `setSelection` with no document errors; after a load it returns
    // a Stats reply we can probe for the structural counts.
    let mut core = loaded_core();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 3,
            "protocol": protocol(),
            "kind": "setSelection",
            "payload": { "selection": null }
        }),
    );
    assert_eq!(reply["kind"], "stats");
    assert_eq!(reply["payload"]["pages"].as_u64().unwrap(), 1);
    assert_eq!(reply["payload"]["stories"].as_u64().unwrap(), 1);
}

// ---------------------------------------------------------------------
// 3. Mutate (happy + malformed)
// ---------------------------------------------------------------------

#[test]
fn mutate_insert_text_replies_mutation_applied() {
    let mut core = loaded_core();
    let msg = serde_json::json!({
        "seq": 10,
        "protocol": protocol(),
        "kind": "mutate",
        "payload": {
            "op": "insertText",
            "args": { "storyId": "story1", "offset": 5, "text": "," }
        }
    });
    let (reply, effect) = roundtrip_with_effect(&mut core, &msg);
    assert_eq!(reply["kind"], "mutationApplied", "{reply}");
    assert_eq!(reply["payload"]["clientSeq"].as_u64().unwrap(), 10);
    // rebuild_ms is the frozen-clock delta: exactly 0.
    assert_eq!(
        reply["payload"]["cacheStats"]["rebuildMs"]
            .as_f64()
            .unwrap(),
        0.0
    );
    // A content edit to story1 invalidates the GPU scene cache. The
    // dispatch scopes it to the story's pages when the post-rebuild
    // story→pages map resolves them, and falls back to a full clear
    // when the story has no on-page frames (the documented behaviour).
    // Either way it MUST NOT be a no-op — the edited page can't keep a
    // stale cached scene.
    assert_ne!(
        effect,
        CacheEffect::None,
        "an applied edit must dirty the cache"
    );
}

#[test]
fn mutate_with_no_document_replies_mutation_failed_no_document() {
    let mut core = WorkerCore::new();
    let msg = serde_json::json!({
        "seq": 11,
        "protocol": protocol(),
        "kind": "mutate",
        "payload": {
            "op": "insertText",
            "args": { "storyId": "story1", "offset": 0, "text": "x" }
        }
    });
    let reply = roundtrip(&mut core, &msg);
    assert_eq!(reply["kind"], "mutationFailed");
    assert_eq!(reply["payload"]["error"]["kind"], "noDocument");
}

#[test]
fn malformed_message_with_seq_salvages_as_mutation_failed() {
    // The seq-salvage wire-robustness behaviour: a message the dispatch
    // can't parse but that carries a `seq` must still produce a
    // seq-bearing MutationFailed so the client's pending promise
    // RESOLVES instead of hanging forever.
    let mut core = WorkerCore::new();
    let bad = r#"{ "seq": 42, "kind": "totallyBogusKind" }"#;
    let (reply, effect) = core.handle_message(bad, &frozen_clock);
    let v: serde_json::Value = serde_json::from_str(&reply).unwrap();
    assert_eq!(v["seq"].as_u64().unwrap(), 42);
    assert_eq!(v["kind"], "mutationFailed");
    assert_eq!(v["payload"]["error"]["kind"], "notImplemented");
    assert!(v["payload"]["error"]["details"]["what"]
        .as_str()
        .unwrap()
        .contains("malformed message"));
    assert_eq!(effect, CacheEffect::None);
}

#[test]
fn malformed_message_without_seq_salvages_as_warning() {
    // No seq to salvage → there is no pending promise to resolve, so
    // the worker emits an unsolicited protocol Warning instead.
    let mut core = WorkerCore::new();
    let bad = "this is not json at all";
    let (reply, _effect) = core.handle_message(bad, &frozen_clock);
    let v: serde_json::Value = serde_json::from_str(&reply).unwrap();
    assert!(v["seq"].is_null());
    assert_eq!(v["kind"], "warning");
    assert_eq!(v["payload"]["kind"], "protocol");
}

// ---------------------------------------------------------------------
// 4. Read queries (word bounds, caret nav)
// ---------------------------------------------------------------------

#[test]
fn request_word_bounds_returns_span_for_loaded_story() {
    let mut core = loaded_core();
    // Offset 0 falls inside "Hello" → the word span starts at 0.
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 20,
            "protocol": protocol(),
            "kind": "requestWordBounds",
            "payload": { "storyId": "story1", "offset": 0 }
        }),
    );
    assert_eq!(reply["kind"], "wordBoundsResult");
    let bounds = &reply["payload"]["bounds"];
    assert!(bounds.is_object(), "expected a word span, got {bounds}");
    assert_eq!(bounds["start"].as_u64().unwrap(), 0);
    assert!(bounds["end"].as_u64().unwrap() >= 5, "Hello is 5 bytes");
}

#[test]
fn request_word_bounds_with_no_document_fails_cleanly() {
    let mut core = WorkerCore::new();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 21,
            "protocol": protocol(),
            "kind": "requestWordBounds",
            "payload": { "storyId": "story1", "offset": 0 }
        }),
    );
    assert_eq!(reply["kind"], "mutationFailed");
    assert_eq!(reply["payload"]["error"]["kind"], "noDocument");
}

#[test]
fn request_caret_nav_replies_caret_nav_result() {
    let mut core = loaded_core();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 22,
            "protocol": protocol(),
            "kind": "requestCaretNav",
            "payload": { "storyId": "story1", "offset": 0, "direction": "down" }
        }),
    );
    assert_eq!(reply["kind"], "caretNavResult");
    // Single-line story → no line below; offset comes back null. The
    // contract is that the reply SHAPE is well-formed, which is what we
    // assert (the field exists and is null, not missing).
    assert!(reply["payload"].get("offset").is_some());
}

// ---------------------------------------------------------------------
// 4b. Paragraph bounds (W1.23 — caret triple-click wire)
// ---------------------------------------------------------------------

/// A two-page-irrelevant, single-frame IDML whose story `story1`
/// carries THREE paragraphs ("Alpha", "Beta", "Gamma") so the
/// paragraph-bounds dispatch can be exercised across the synthetic
/// inter-paragraph `\n` separators. Reconstructed story text is
/// "Alpha\nBeta\nGamma": "Alpha" = [0,5), `\n` at 5, "Beta" = [6,10),
/// `\n` at 10, "Gamma" = [11,16).
fn multi_para_idml() -> Vec<u8> {
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zip.start_file("mimetype", opts).unwrap();
        zip.write_all(b"application/vnd.adobe.indesign-idml-package")
            .unwrap();
        zip.start_file("META-INF/container.xml", opts).unwrap();
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>"#,
        )
        .unwrap();
        zip.start_file("designmap.xml", opts).unwrap();
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
<Document DOMVersion="13.1" Self="d1">
<idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
<idPkg:Story src="Stories/Story_story1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
</Document>"#,
        )
        .unwrap();
        zip.start_file("Spreads/Spread_s1.xml", opts).unwrap();
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Spread Self="s1" PageCount="1">
<Page Self="p1" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>
<TextFrame Self="tf1" ParentStory="story1" GeometricBounds="100 100 400 400" ItemTransform="1 0 0 1 0 0"/>
</Spread></idPkg:Spread>"#,
        )
        .unwrap();
        zip.start_file("Stories/Story_story1.xml", opts).unwrap();
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Story xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Story Self="story1">
<ParagraphStyleRange><CharacterStyleRange><Content>Alpha</Content></CharacterStyleRange></ParagraphStyleRange>
<ParagraphStyleRange><CharacterStyleRange><Content>Beta</Content></CharacterStyleRange></ParagraphStyleRange>
<ParagraphStyleRange><CharacterStyleRange><Content>Gamma</Content></CharacterStyleRange></ParagraphStyleRange>
</Story></idPkg:Story>"#,
        )
        .unwrap();
        zip.finish().unwrap();
    }
    buf
}

/// Load `multi_para_idml()` and assert the load succeeded.
fn multi_para_core() -> WorkerCore {
    let mut core = WorkerCore::new();
    let bytes: Vec<u8> = multi_para_idml();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 1,
            "protocol": protocol(),
            "kind": "loadDocument",
            "payload": { "bytes": bytes }
        }),
    );
    assert_eq!(
        reply["kind"], "documentLoaded",
        "fixture must load: {reply}"
    );
    core
}

/// Round-trip a `requestParagraphBounds` and return `(start, end)`.
fn para_bounds(core: &mut WorkerCore, offset: u64) -> (u64, u64) {
    let reply = roundtrip(
        core,
        &serde_json::json!({
            "seq": 40 + offset,
            "protocol": protocol(),
            "kind": "requestParagraphBounds",
            "payload": { "storyId": "story1", "offset": offset }
        }),
    );
    assert_eq!(reply["kind"], "paragraphBoundsResult", "{reply}");
    let b = &reply["payload"]["bounds"];
    assert!(b.is_object(), "expected a paragraph span, got {b}");
    (b["start"].as_u64().unwrap(), b["end"].as_u64().unwrap())
}

#[test]
fn request_paragraph_bounds_middle_of_first_paragraph() {
    let mut core = multi_para_core();
    // Offset 2 is inside "Alpha" → [0, 5).
    assert_eq!(para_bounds(&mut core, 2), (0, 5));
}

#[test]
fn request_paragraph_bounds_at_paragraph_leading_edge() {
    let mut core = multi_para_core();
    // Offset 6 is "Beta"'s first byte → [6, 10).
    assert_eq!(para_bounds(&mut core, 6), (6, 10));
}

#[test]
fn request_paragraph_bounds_on_separator_resolves_to_preceding() {
    let mut core = multi_para_core();
    // Offset 5 lands on the first synthetic `\n`; it resolves to the
    // paragraph that ENDS there ("Alpha", [0, 5)).
    assert_eq!(para_bounds(&mut core, 5), (0, 5));
}

#[test]
fn request_paragraph_bounds_middle_paragraph() {
    let mut core = multi_para_core();
    // Offset 8 is inside "Beta" → [6, 10).
    assert_eq!(para_bounds(&mut core, 8), (6, 10));
}

#[test]
fn request_paragraph_bounds_last_paragraph() {
    let mut core = multi_para_core();
    // Offset 13 is inside "Gamma" → [11, 16).
    assert_eq!(para_bounds(&mut core, 13), (11, 16));
}

#[test]
fn request_paragraph_bounds_past_end_clamps_to_final_paragraph() {
    let mut core = multi_para_core();
    // Far past the story end clamps to "Gamma" → [11, 16).
    assert_eq!(para_bounds(&mut core, 9999), (11, 16));
}

#[test]
fn request_paragraph_bounds_with_no_document_fails_cleanly() {
    let mut core = WorkerCore::new();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 60,
            "protocol": protocol(),
            "kind": "requestParagraphBounds",
            "payload": { "storyId": "story1", "offset": 0 }
        }),
    );
    assert_eq!(reply["kind"], "mutationFailed");
    assert_eq!(reply["payload"]["error"]["kind"], "noDocument");
}

// ---------------------------------------------------------------------
// 5. Page request + unknown page
// ---------------------------------------------------------------------

#[test]
fn request_page_known_replies_display_list_ready() {
    let mut core = loaded_core();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 30,
            "protocol": protocol(),
            "kind": "requestPage",
            "payload": { "pageId": "p1", "lod": "live" }
        }),
    );
    assert_eq!(reply["kind"], "displayListReady");
    assert_eq!(reply["payload"]["pageId"].as_str().unwrap(), "p1");
}

#[test]
fn request_page_unknown_replies_unknown_page() {
    let mut core = loaded_core();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 31,
            "protocol": protocol(),
            "kind": "requestPage",
            "payload": { "pageId": "does-not-exist", "lod": "live" }
        }),
    );
    assert_eq!(reply["kind"], "mutationFailed");
    assert_eq!(reply["payload"]["error"]["kind"], "unknownPage");
    assert_eq!(
        reply["payload"]["error"]["details"]["pageId"]
            .as_str()
            .unwrap(),
        "does-not-exist"
    );
}

// ---------------------------------------------------------------------
// 6. Export IDML
// ---------------------------------------------------------------------

#[test]
fn export_idml_with_document_replies_idml_exported() {
    let mut core = loaded_core();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 40,
            "protocol": protocol(),
            "kind": "exportIdml",
            "payload": {}
        }),
    );
    assert_eq!(reply["kind"], "idmlExported", "{}", reply["kind"]);
    let bytes = reply["payload"]["idmlBytes"].as_array().unwrap();
    assert!(!bytes.is_empty(), "exported IDML must carry bytes");
    // The re-serialised package is a ZIP: first two bytes are 'P','K'.
    assert_eq!(bytes[0].as_u64().unwrap(), b'P' as u64);
    assert_eq!(bytes[1].as_u64().unwrap(), b'K' as u64);
}

#[test]
fn export_idml_without_document_replies_failed() {
    let mut core = WorkerCore::new();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 41,
            "protocol": protocol(),
            "kind": "exportIdml",
            "payload": {}
        }),
    );
    assert_eq!(reply["kind"], "exportIdmlFailed");
    assert!(reply["payload"]["error"]
        .as_str()
        .unwrap()
        .contains("no document"));
}

// ---------------------------------------------------------------------
// 7. Protocol-version sentinel (v35) + unknown kind
// ---------------------------------------------------------------------

#[test]
fn every_reply_stamps_the_current_protocol_version() {
    // Version-agnostic (was a hardcoded-42 sentinel that silently went
    // stale across the v43/v44 bumps): every reply must carry the
    // build's `PROTOCOL_VERSION` so the client can detect a stale
    // worker. We assert the reply stamps `protocol()` itself rather than
    // a literal, so the pin tracks the constant automatically; the
    // channel crate's `protocol_version_is_vNN` test guards the literal.
    let p = protocol();
    let mut core = loaded_core();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 50,
            "protocol": p,
            "kind": "requestDocumentMeta"
        }),
    );
    assert_eq!(reply["protocol"].as_u64().unwrap(), p);
    assert_eq!(reply["kind"], "documentMetaReply");
}

#[test]
fn unknown_kind_is_handled_as_malformed_not_panic() {
    // An unrecognised `kind` doesn't match any `MainToWorkerKind`
    // variant, so serde rejects it — the dispatch must salvage it as a
    // failure reply rather than panic or hang. With a seq present that
    // is a seq-bearing MutationFailed (covered above); here we confirm
    // the dispatch never panics on a structurally-valid-but-unknown kind.
    let mut core = WorkerCore::new();
    let bad = r#"{ "seq": 99, "protocol": 34, "kind": "noSuchKind", "payload": {} }"#;
    let (reply, effect) = core.handle_message(bad, &frozen_clock);
    let v: serde_json::Value = serde_json::from_str(&reply).unwrap();
    assert_eq!(v["seq"].as_u64().unwrap(), 99);
    assert_eq!(v["kind"], "mutationFailed");
    assert_eq!(effect, CacheEffect::None);
}

// ---------------------------------------------------------------------
// 8. Undo / redo round-trip (cache-scoping + page-structure flags)
// ---------------------------------------------------------------------

#[test]
fn undo_after_insert_replies_undo_applied() {
    let mut core = loaded_core();
    // Apply an edit so there is something to undo.
    let _ = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 60,
            "protocol": protocol(),
            "kind": "mutate",
            "payload": {
                "op": "insertText",
                "args": { "storyId": "story1", "offset": 5, "text": "," }
            }
        }),
    );
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 61,
            "protocol": protocol(),
            "kind": "undo"
        }),
    );
    assert_eq!(reply["kind"], "undoApplied", "{reply}");
    // A content-only undo doesn't change the page list.
    assert!(!reply["payload"]["pageStructureChanged"].as_bool().unwrap());
}

#[test]
fn undo_with_empty_log_replies_mutation_failed() {
    let mut core = loaded_core();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 62,
            "protocol": protocol(),
            "kind": "undo"
        }),
    );
    assert_eq!(reply["kind"], "mutationFailed");
    assert_eq!(reply["payload"]["error"]["kind"], "notImplemented");
}

#[test]
fn redo_with_empty_log_replies_mutation_failed() {
    let mut core = loaded_core();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 63,
            "protocol": protocol(),
            "kind": "redo"
        }),
    );
    assert_eq!(reply["kind"], "mutationFailed");
}

// ---------------------------------------------------------------------
// 9. Font registry (state that survives across loads)
// ---------------------------------------------------------------------

#[test]
fn register_then_clear_font_registry_round_trips() {
    let mut core = WorkerCore::new();
    let reg = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 70,
            "protocol": protocol(),
            "kind": "registerFont",
            "payload": { "family": "Inter", "bytes": [1u8, 2, 3] }
        }),
    );
    assert_eq!(reg["kind"], "fontRegistered");
    assert_eq!(reg["payload"]["family"].as_str().unwrap(), "Inter");
    assert_eq!(core.font_registry.len(), 1);

    let cleared = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 71,
            "protocol": protocol(),
            "kind": "clearFontRegistry"
        }),
    );
    assert_eq!(cleared["kind"], "fontRegistryCleared");
    assert!(core.font_registry.is_empty());
}

/// A font registered while a document is open reaches that document: the
/// run asking for it re-lays out before the reply, and the GPU scene cache
/// is dropped. It used to be accepted and ignored until the next load.
#[test]
fn register_font_reaches_the_open_document() {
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
    let loaded = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 1,
            "protocol": protocol(),
            "kind": "loadDocument",
            "payload": { "bytes": small_idml_in(Some("Lora")), "font": inter }
        }),
    );
    assert_eq!(loaded["kind"], "documentLoaded", "{loaded}");
    let advances = |core: &WorkerCore| -> Vec<u32> {
        core.model
            .as_ref()
            .expect("a document")
            .built()
            .story_layout("story1")
            .iter()
            .flat_map(|l| l.clusters.iter().map(|c| c.x_pt.to_bits()))
            .collect()
    };
    let fallback = advances(&core);
    assert!(!fallback.is_empty(), "the story is laid out");

    let (reg, effect) = roundtrip_with_effect(
        &mut core,
        &serde_json::json!({
            "seq": 2,
            "protocol": protocol(),
            "kind": "registerFont",
            "payload": { "family": "Lora", "bytes": lora }
        }),
    );
    assert_eq!(reg["kind"], "fontRegistered");
    // v65 — the reply names the page the relayout changed, and only that
    // page's GPU scene is re-encoded.
    let page = core.model.as_ref().unwrap().built().pages[0].id.0.clone();
    assert_eq!(
        reg["payload"]["pageIds"],
        serde_json::json!([page]),
        "{reg}"
    );
    assert_eq!(reg["payload"]["pageStructureChanged"], false);
    assert!(
        matches!(effect, CacheEffect::InvalidatePages(ref p) if p == &[0]),
        "only the changed page's scene is dropped"
    );
    assert_ne!(advances(&core), fallback, "the run lays out in Lora now");

    // A face nothing asks for changes nothing and reports no page.
    let (unused, effect) = roundtrip_with_effect(
        &mut core,
        &serde_json::json!({
            "seq": 9,
            "protocol": protocol(),
            "kind": "registerFont",
            "payload": { "family": "Nobody Uses This", "bytes": std::fs::read(fonts.join("Lora.ttf")).unwrap() }
        }),
    );
    assert_eq!(
        unused["payload"]["pageIds"],
        serde_json::json!([]),
        "{unused}"
    );
    assert!(matches!(effect, CacheEffect::None));

    let (cleared, effect) = roundtrip_with_effect(
        &mut core,
        &serde_json::json!({ "seq": 3, "protocol": protocol(), "kind": "clearFontRegistry" }),
    );
    assert_eq!(cleared["kind"], "fontRegistryCleared");
    assert_eq!(
        cleared["payload"]["pageIds"],
        serde_json::json!([page]),
        "{cleared}"
    );
    assert!(matches!(effect, CacheEffect::InvalidatePages(ref p) if p == &[0]));
    assert_eq!(advances(&core), fallback, "back to the fallback face");
}

/// v43 (W-06) — register a real TTF, then read its face bytes back over
/// the wire. The reply must carry the bytes EXACTLY as registered plus
/// the sniffed format and the face's PostScript name; an unknown family
/// comes back `found:false` with empty payload fields. Works with no
/// document loaded — the registry is worker state, not model state.
#[test]
fn request_font_face_bytes_round_trips_registered_face() {
    let font_path =
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf");
    let font = std::fs::read(&font_path).unwrap_or_else(|e| {
        panic!(
            "{}: {e} — committed at engine/core/corpus/fonts; a partial checkout?",
            font_path.display()
        )
    });
    let mut core = WorkerCore::new();
    let reg = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 72,
            "protocol": protocol(),
            "kind": "registerFont",
            "payload": { "family": "Inter", "style": "Regular", "bytes": font }
        }),
    );
    assert_eq!(reg["kind"], "fontRegistered");

    // Style-agnostic query (style omitted) hits the family's face.
    let hit = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 73,
            "protocol": protocol(),
            "kind": "requestFontFaceBytes",
            "payload": { "family": "Inter" }
        }),
    );
    assert_eq!(hit["kind"], "fontFaceBytes");
    assert_eq!(hit["payload"]["found"], true);
    assert_eq!(hit["payload"]["family"], "Inter");
    assert_eq!(hit["payload"]["style"], "Regular");
    assert_eq!(hit["payload"]["format"], "truetype");
    assert!(hit["payload"]["postscriptName"]
        .as_str()
        .unwrap()
        .starts_with("Inter"));
    assert_eq!(
        hit["payload"]["bytes"].as_array().unwrap().len(),
        font.len(),
        "bytes serve at their registered length"
    );

    let miss = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 74,
            "protocol": protocol(),
            "kind": "requestFontFaceBytes",
            "payload": { "family": "Nope", "style": "Bold" }
        }),
    );
    assert_eq!(miss["kind"], "fontFaceBytes");
    assert_eq!(miss["payload"]["found"], false);
    assert_eq!(miss["payload"]["family"], "Nope");
    assert_eq!(miss["payload"]["format"], "");
    assert!(miss["payload"]["postscriptName"].is_null());
    assert!(miss["payload"]["bytes"].as_array().unwrap().is_empty());
}

// ---------------------------------------------------------------------
// 10. Stateless query with no document degrades gracefully
// ---------------------------------------------------------------------

#[test]
fn request_layers_with_no_document_returns_empty() {
    let mut core = WorkerCore::new();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 80,
            "protocol": protocol(),
            "kind": "requestLayers"
        }),
    );
    assert_eq!(reply["kind"], "layers");
    assert!(reply["payload"]["items"].as_array().unwrap().is_empty());
}

#[test]
fn read_only_query_produces_no_cache_effect() {
    let mut core = loaded_core();
    let (_reply, effect) = roundtrip_with_effect(
        &mut core,
        &serde_json::json!({
            "seq": 81,
            "protocol": protocol(),
            "kind": "requestPage",
            "payload": { "pageId": "p1", "lod": "live" }
        }),
    );
    assert_eq!(effect, CacheEffect::None);
}

// ---------------------------------------------------------------------
// 11. v38 (Wave 2) — frame-chain read, measureText RPC, resize reflow
// ---------------------------------------------------------------------

#[test]
fn v38_request_frame_chain_returns_links() {
    let mut core = loaded_core();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 90,
            "protocol": protocol(),
            "kind": "requestFrameChain",
            "payload": { "storyId": "story1" }
        }),
    );
    assert_eq!(reply["kind"], "frameChainResult", "{reply}");
    let links = reply["payload"]["links"].as_array().unwrap();
    assert_eq!(links.len(), 1, "story1 hosts the single frame tf1");
    assert_eq!(links[0]["frameId"].as_str().unwrap(), "tf1");
    assert!(links[0]["next"].is_null(), "single frame ⇒ no next");
    assert!(!links[0]["overflow"].as_bool().unwrap());
}

#[test]
fn v38_request_frame_chain_with_no_document_is_empty() {
    let mut core = WorkerCore::new();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 91,
            "protocol": protocol(),
            "kind": "requestFrameChain",
            "payload": { "storyId": "story1" }
        }),
    );
    assert_eq!(reply["kind"], "frameChainResult");
    assert!(reply["payload"]["links"].as_array().unwrap().is_empty());
}

#[test]
fn v38_request_measure_text_round_trips_metrics() {
    let mut core = loaded_core();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 92,
            "protocol": protocol(),
            "kind": "requestMeasureText",
            "payload": { "family": "Inter", "text": "Hi", "sizePt": 12.0 }
        }),
    );
    assert_eq!(reply["kind"], "measureTextResult", "{reply}");
    // The fixture registers no font; measure_text falls back to None ⇒
    // the dispatch reports zero metrics rather than failing. The wire
    // shape (the three numeric fields) is the contract under test.
    assert!(reply["payload"]["advance"].is_number());
    assert!(reply["payload"]["ascender"].is_number());
    assert!(reply["payload"]["descender"].is_number());
}

#[test]
fn v38_resize_frame_reply_carries_reflow_but_move_does_not() {
    let mut core = loaded_core();
    // ResizeFrame tf1 → MutationApplied carries the reflow content box.
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 93,
            "protocol": protocol(),
            "kind": "mutate",
            "payload": {
                "op": "resizeFrame",
                "args": { "frameId": "tf1", "bounds": [100.0, 100.0, 500.0, 450.0] }
            }
        }),
    );
    assert_eq!(reply["kind"], "mutationApplied", "{reply}");
    let reflow = &reply["payload"]["reflow"];
    assert!(!reflow.is_null(), "ResizeFrame must carry reflow: {reply}");
    assert_eq!(reflow["frameId"].as_str().unwrap(), "tf1");
    let cb = reflow["contentBox"].as_array().unwrap();
    assert_eq!(cb[0].as_f64().unwrap(), 100.0);
    assert_eq!(cb[2].as_f64().unwrap(), 500.0);

    // MoveFrame tf1 → no reflow (display geometry only; §8.5).
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 94,
            "protocol": protocol(),
            "kind": "mutate",
            "payload": {
                "op": "moveFrame",
                "args": { "frameId": "tf1", "transform": [1.0, 0.0, 0.0, 1.0, 20.0, -5.0] }
            }
        }),
    );
    assert_eq!(reply["kind"], "mutationApplied", "{reply}");
    assert!(
        reply["payload"]["reflow"].is_null(),
        "MoveFrame must NOT re-paginate: {reply}"
    );
}

#[test]
fn a_mutation_reply_names_the_pages_it_created() {
    let mut core = loaded_core();
    let mutate = |core: &mut WorkerCore, seq: u64, op: serde_json::Value| {
        roundtrip(
            core,
            &serde_json::json!({
                "seq": seq, "protocol": protocol(), "kind": "mutate", "payload": op
            }),
        )
    };
    // Two inserts in one batch: the first lands last, the second right
    // after p1. The reply names them in the order they were made.
    let reply = mutate(
        &mut core,
        95,
        serde_json::json!({ "op": "batch", "args": { "ops": [
            { "op": "insertPage", "args": { "afterPageId": "p1", "masterId": null } },
            { "op": "insertPage", "args": { "afterPageId": "p1", "masterId": null } },
        ] } }),
    );
    assert_eq!(reply["kind"], "mutationApplied", "{reply}");
    let created: Vec<&str> = reply["payload"]["createdPages"]
        .as_array()
        .unwrap_or_else(|| panic!("createdPages on the reply: {reply}"))
        .iter()
        .map(|p| p.as_str().unwrap())
        .collect();
    assert_eq!(created.len(), 2, "{reply}");
    let pages: Vec<&str> = reply["payload"]["pageIds"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p.as_str().unwrap())
        .collect();
    assert_eq!(
        pages,
        ["p1", created[1], created[0]],
        "each insert went right after p1, so the second comes first"
    );
    assert_eq!(reply["payload"]["pageStructureChanged"], true);

    // A mutation that creates no page leaves the field off the wire.
    let reply = mutate(
        &mut core,
        96,
        serde_json::json!({
            "op": "resizeFrame",
            "args": { "frameId": "tf1", "bounds": [100.0, 100.0, 420.0, 420.0] }
        }),
    );
    assert_eq!(reply["kind"], "mutationApplied", "{reply}");
    assert!(
        reply["payload"].get("createdPages").is_none(),
        "absent when nothing was created: {reply}"
    );
}

// ---------------------------------------------------------------------
// C-1 Stage B — pixel layer (the streaming sibling of submitSceneLayer)
// ---------------------------------------------------------------------

#[test]
fn submit_pixel_layer_acks_and_clears_the_gpu_scene_cache() {
    // v50 — the streaming sibling of submitSceneLayer. A pixel layer of
    // RGBA8 tiles lowers to image scene items and replies on the SAME
    // `sceneLayerApplied` ack with the same ClearAll cache effect.
    let mut core = loaded_core();
    let (reply, effect) = roundtrip_with_effect(
        &mut core,
        &serde_json::json!({
            "seq": 70,
            "protocol": protocol(),
            "kind": "submitPixelLayer",
            "payload": {
                "elementId": "tf1",
                "layer": {
                    "tiles": [
                        {
                            "rgba": vec![255u8; 2 * 2 * 4],
                            "width": 2,
                            "height": 2,
                            "x": 0.0,
                            "y": 0.0,
                            "w": 10.0,
                            "h": 10.0
                        }
                    ]
                }
            }
        }),
    );
    assert_eq!(reply["kind"], "sceneLayerApplied", "{reply}");
    assert_eq!(reply["seq"].as_u64().unwrap(), 70);
    assert_eq!(reply["payload"]["elementId"].as_str().unwrap(), "tf1");
    assert!(
        reply["payload"]["applied"].as_bool().unwrap(),
        "pixel layer applied on a loaded doc: {reply}"
    );
    assert!(matches!(effect, CacheEffect::ClearAll));
}

#[test]
fn clear_pixel_layer_acks_after_a_submit() {
    let mut core = loaded_core();
    // Submit first so there's something to clear (ClearAll on success).
    roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 71,
            "protocol": protocol(),
            "kind": "submitPixelLayer",
            "payload": {
                "elementId": "tf1",
                "layer": { "tiles": [
                    { "rgba": vec![255u8; 2 * 2 * 4], "width": 2, "height": 2,
                      "x": 0.0, "y": 0.0, "w": 10.0, "h": 10.0 }
                ] }
            }
        }),
    );
    let (reply, effect) = roundtrip_with_effect(
        &mut core,
        &serde_json::json!({
            "seq": 72,
            "protocol": protocol(),
            "kind": "clearPixelLayer",
            "payload": { "elementId": "tf1" }
        }),
    );
    assert_eq!(reply["kind"], "sceneLayerApplied", "{reply}");
    assert_eq!(reply["payload"]["elementId"].as_str().unwrap(), "tf1");
    assert!(reply["payload"]["applied"].as_bool().unwrap(), "{reply}");
    assert!(matches!(effect, CacheEffect::ClearAll));
}

#[test]
fn submit_pixel_layer_with_no_document_replies_not_applied() {
    // Mirrors submitSceneLayer's no-document behaviour: ack with
    // applied:false, no cache effect.
    let mut core = WorkerCore::new();
    let (reply, effect) = roundtrip_with_effect(
        &mut core,
        &serde_json::json!({
            "seq": 73,
            "protocol": protocol(),
            "kind": "submitPixelLayer",
            "payload": { "elementId": "tf1", "layer": { "tiles": [] } }
        }),
    );
    assert_eq!(reply["kind"], "sceneLayerApplied", "{reply}");
    assert!(
        !reply["payload"]["applied"].as_bool().unwrap(),
        "no document ⇒ not applied: {reply}"
    );
    assert_eq!(effect, CacheEffect::None);
}

// ---------------------------------------------------------------------
// B-22 (v57) — the planar-region read door
// ---------------------------------------------------------------------

#[test]
fn request_planar_regions_resolves_the_frames_own_face() {
    // The fixture's single text frame is a primitive (bounds-only)
    // frame; the arrangement falls back to its bounds rectangle, so one
    // input resolves to exactly one face covered by input 0.
    let mut core = loaded_core();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 80,
            "protocol": protocol(),
            "kind": "requestPlanarRegions",
            "payload": { "elementIds": [{ "kind": "textFrame", "id": "tf1" }] }
        }),
    );
    assert_eq!(reply["kind"], "planarRegions", "{reply}");
    let result = &reply["payload"]["result"];
    assert!(result["found"].as_bool().unwrap(), "{reply}");
    assert!(result["complete"].as_bool().unwrap(), "{reply}");
    assert_eq!(result["inputCount"].as_u64().unwrap(), 1);
    let faces = result["faces"].as_array().unwrap();
    assert_eq!(faces.len(), 1, "{reply}");
    assert_eq!(faces[0]["id"].as_str().unwrap(), "0#0");
    assert_eq!(faces[0]["signature"].as_array().unwrap().len(), 1);
    assert_eq!(faces[0]["anchors"].as_array().unwrap().len(), 4);
}

#[test]
fn request_planar_regions_point_query_answers_hit_and_miss() {
    let mut core = loaded_core();
    let query = |core: &mut WorkerCore, seq: u64, point: [f32; 2]| {
        roundtrip(
            core,
            &serde_json::json!({
                "seq": seq,
                "protocol": protocol(),
                "kind": "requestPlanarRegions",
                "payload": {
                    "elementIds": [{ "kind": "textFrame", "id": "tf1" }],
                    "point": point
                }
            }),
        )
    };
    // Inside the frame's box.
    let hit = query(&mut core, 81, [200.0, 200.0]);
    let faces = hit["payload"]["result"]["faces"].as_array().unwrap();
    assert_eq!(faces.len(), 1, "{hit}");
    // Outside it: answered, with no face.
    let miss = query(&mut core, 82, [10.0, 10.0]);
    assert!(miss["payload"]["result"]["found"].as_bool().unwrap());
    assert!(miss["payload"]["result"]["faces"]
        .as_array()
        .unwrap()
        .is_empty());
}

#[test]
fn request_planar_regions_with_no_document_fails_cleanly() {
    // An honest `found: false` with a reason — never an empty face list
    // that would read as "these paths divide into nothing".
    let mut core = WorkerCore::new();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 83,
            "protocol": protocol(),
            "kind": "requestPlanarRegions",
            "payload": { "elementIds": [{ "kind": "textFrame", "id": "tf1" }] }
        }),
    );
    assert_eq!(reply["kind"], "planarRegions", "{reply}");
    let result = &reply["payload"]["result"];
    assert!(!result["found"].as_bool().unwrap(), "{reply}");
    assert!(result["reason"].is_string(), "{reply}");
    assert!(result["faces"].as_array().unwrap().is_empty());
}

// ── C-34 (v62) — the caller gate, asserted AT THE WIRE ───────────────
//
// The engine methods have their own unit tests; these exist because the
// wire is the contract the editor and every plugin actually speak, and
// because the gate shipped one commit EARLIER as engine-only — reachable
// by nothing, while the commit message read as though the hole were
// closed. A door that cannot be opened proves nothing, so the proof
// belongs here.

#[test]
fn c34_write_paged_part_confines_a_named_caller_to_its_own_subtree() {
    let mut core = WorkerCore::new();
    roundtrip(&mut core, &load_msg(1));

    // Its OWN subtree — accepted.
    let ok = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 2, "protocol": protocol(), "kind": "writePagedPart",
            "payload": {
                "path": "paged/media.paged.sheet/o1/spec.json",
                "bytes": [123, 125],
                "caller": "media.paged.sheet",
            },
        }),
    );
    assert_eq!(ok["kind"], "pagedPartWritten");

    // ANOTHER plugin's subtree — refused, and the refusal names what it
    // protected rather than failing anonymously.
    let refused = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 3, "protocol": protocol(), "kind": "writePagedPart",
            "payload": {
                "path": "paged/media.paged.image/o1/pixels.bin",
                "bytes": [1],
                "caller": "media.paged.sheet",
            },
        }),
    );
    assert_eq!(refused["kind"], "pagedPartFailed");
    assert!(
        refused["payload"]["error"]
            .as_str()
            .unwrap_or_default()
            .contains("media.paged.image"),
        "the refusal names the subtree it protected, got {:?}",
        refused["payload"]["error"]
    );

    // OMITTED caller — the prior behaviour, exactly. This is what makes
    // the v62 bump additive: every pre-v62 sender keeps working, and a
    // test that only proved the refusal would not have shown it.
    let legacy = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 4, "protocol": protocol(), "kind": "writePagedPart",
            "payload": {
                "path": "paged/media.paged.image/o1/pixels.bin",
                "bytes": [1],
            },
        }),
    );
    assert_eq!(legacy["kind"], "pagedPartWritten");
}

#[test]
fn c34_submit_scene_layer_gives_a_frame_one_owner() {
    let mut core = WorkerCore::new();
    roundtrip(&mut core, &load_msg(1));
    let layer = serde_json::json!({ "items": [] });

    let claim = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 2, "protocol": protocol(), "kind": "submitSceneLayer",
            "payload": { "elementId": "u1", "layer": layer, "caller": "media.paged.sheet" },
        }),
    );
    assert_eq!(claim["kind"], "sceneLayerApplied");
    assert_eq!(claim["payload"]["applied"], true);

    // A FOREIGN plugin may not replace it: a frame's in-frame render
    // belongs to one content type.
    let foreign = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 3, "protocol": protocol(), "kind": "submitSceneLayer",
            "payload": { "elementId": "u1", "layer": layer, "caller": "media.paged.image" },
        }),
    );
    assert_eq!(
        foreign["payload"]["applied"], false,
        "a foreign submitter must not replace the owner's render"
    );

    // Clearing releases the claim, so the frame is not locked forever to
    // whoever happened to draw on it first.
    roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 4, "protocol": protocol(), "kind": "clearSceneLayer",
            "payload": { "elementId": "u1" },
        }),
    );
    let after = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 5, "protocol": protocol(), "kind": "submitSceneLayer",
            "payload": { "elementId": "u1", "layer": layer, "caller": "media.paged.image" },
        }),
    );
    assert_eq!(after["payload"]["applied"], true);
}

// ---------------------------------------------------------------------
// 6b. Export IDML with a link base (additive field, no bump)
// ---------------------------------------------------------------------

#[test]
fn export_idml_with_a_link_base_replies_links() {
    let mut core = loaded_core();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 42,
            "protocol": protocol(),
            "kind": "exportIdml",
            "payload": { "linkBase": "/Users/me/Book/Links" }
        }),
    );
    assert_eq!(reply["kind"], "idmlExported", "{}", reply["kind"]);
    assert!(!reply["payload"]["idmlBytes"].as_array().unwrap().is_empty());
    // The fixture places no image, so the list is present and empty;
    // `lost` is the measured ledger (also empty for this fixture).
    assert_eq!(reply["payload"]["links"], serde_json::json!([]));
    assert_eq!(reply["payload"]["lost"], serde_json::json!([]));
}

// ---------------------------------------------------------------------
// 7. The script budget travels on the wire (v63)
// ---------------------------------------------------------------------

/// Run one `executeScript` with an explicit budget payload, against a
/// clock that advances a millisecond per read so wall-clock cases have
/// a clock that actually moves.
fn execute_script(
    core: &mut WorkerCore,
    source: &str,
    budget: serde_json::Value,
) -> serde_json::Value {
    let ticks = std::cell::Cell::new(0.0_f64);
    let clock = move || {
        ticks.set(ticks.get() + 1.0);
        ticks.get()
    };
    let mut payload = serde_json::json!({ "source": source });
    if !budget.is_null() {
        payload["budget"] = budget;
    }
    let input = serde_json::to_string(&serde_json::json!({
        "seq": 900, "protocol": protocol(), "kind": "executeScript",
        "payload": payload,
    }))
    .unwrap();
    let (reply, _effect) = core.handle_message(&input, &clock);
    serde_json::from_str(&reply).expect("reply must be valid JSON")
}

/// A loop of `n` steps — cheap, and the only guard that trips
/// deterministically regardless of how fast the machine is.
fn counting_script(n: u64) -> String {
    format!("let n = 0; for (let i = 0; i < {n}; i++) {{ n = n + 1; }} console.log('n', n);")
}

/// A loop of `n` steps that CROSSES THE BRIDGE each time. The
/// wall-clock deadline is checked at host-call boundaries by design
/// (`ScriptBudget::wall_clock_ms`), so a pure-JS loop never samples the
/// clock and no wall-clock case can be written with one. Paired with
/// the millisecond-per-read stub clock, `n` is also the elapsed time.
fn bridging_script(n: u64) -> String {
    format!(
        "for (let i = 0; i < {n}; i++) {{ paged.documentMeta(); }} console.log('crossed', {n});"
    )
}

/// No budget on the message means the ENGINE's own ceilings, which is
/// what every host had before v63 and what the editor still sends. A
/// hundred thousand steps is far under the 10 000 000 default.
#[test]
fn an_absent_budget_means_the_engines_own() {
    let mut core = loaded_core();
    let reply = execute_script(
        &mut core,
        &counting_script(100_000),
        serde_json::Value::Null,
    );
    assert_eq!(reply["kind"], "scriptResult", "{reply}");
    assert_eq!(
        reply["payload"]["error"],
        serde_json::Value::Null,
        "{reply}"
    );
    assert_eq!(reply["payload"]["output"][0], "[log] n 100000");
    assert!(
        reply["payload"].get("budgetKind").is_none(),
        "an ordinary result carries no budgetKind: {reply}"
    );
}

/// The proof the parameter is not decorative: the same script that
/// passes under the engine's default (above) must FAIL under a ceiling
/// the caller tightened. If the budget were dropped on the way through
/// the dispatcher, this script would succeed and say nothing.
#[test]
fn a_tighter_ceiling_on_the_wire_actually_bites() {
    let mut core = loaded_core();
    let reply = execute_script(
        &mut core,
        &counting_script(100_000),
        serde_json::json!({ "loopIterations": 1_000 }),
    );
    assert_eq!(reply["payload"]["budgetKind"], "iterations", "{reply}");
    assert!(
        reply["payload"]["error"].as_str().unwrap().contains("loop"),
        "the error must name the guard: {reply}"
    );
}

/// The other direction, and the reason `paged script` exists: a ceiling
/// the caller RAISED must also travel, or the CLI's minute silently
/// becomes the editor's two seconds.
#[test]
fn a_raised_ceiling_on_the_wire_also_travels() {
    let mut core = loaded_core();
    // One clock read per bridge crossing, 1 ms each: 3 000 crossings
    // overrun the engine's 2 000 ms default and stay well inside the
    // caller's 60 000.
    let script = bridging_script(3_000);
    let tight = execute_script(&mut core, &script, serde_json::Value::Null);
    assert_eq!(tight["payload"]["budgetKind"], "wallClock", "{tight}");

    let raised = execute_script(
        &mut core,
        &script,
        serde_json::json!({ "wallClockMs": 60_000 }),
    );
    assert_eq!(
        raised["payload"]["error"],
        serde_json::Value::Null,
        "{raised}"
    );
}

/// `wallClockMs: 0` is "no deadline", not "a deadline of zero" — the
/// spelling `paged script --timeout none` travels as. A zero read
/// literally would abort every script on its first clock read.
#[test]
fn a_zero_wall_clock_disables_the_deadline_rather_than_failing_instantly() {
    let mut core = loaded_core();
    let reply = execute_script(
        &mut core,
        &bridging_script(3_000),
        serde_json::json!({ "wallClockMs": 0 }),
    );
    assert_eq!(
        reply["payload"]["error"],
        serde_json::Value::Null,
        "{reply}"
    );
    assert_eq!(reply["payload"]["output"][0], "[log] crossed 3000");
}

/// A budget that names one field leaves the others tracking the
/// engine, so a host tuning its wall clock does not silently inherit
/// whatever the loop ceiling was on the day it was written.
#[test]
fn a_partial_budget_only_overrides_what_it_names() {
    let mut core = loaded_core();
    let reply = execute_script(
        &mut core,
        &counting_script(100_000),
        serde_json::json!({ "wallClockMs": 0 }),
    );
    // Loop ceiling untouched → the engine's 10 000 000 still applies,
    // so 100 000 steps pass.
    assert_eq!(
        reply["payload"]["error"],
        serde_json::Value::Null,
        "{reply}"
    );
}

/// v65 — `requestStyleProperties` answers a style definition's settable
/// properties in the setter's shapes: a value written through
/// `setStyleProperty` comes back as the same JSON, an unknown style is
/// `result: null`, and nothing is answered without a document.
#[test]
fn request_style_properties_reads_back_what_set_style_property_wrote() {
    let mut empty = WorkerCore::new();
    let none = roundtrip(
        &mut empty,
        &serde_json::json!({
            "seq": 1, "protocol": protocol(), "kind": "requestStyleProperties",
            "payload": { "collection": "paragraph", "styleId": "ParagraphStyle/x" }
        }),
    );
    assert_eq!(none["kind"], "mutationFailed", "{none}");

    let mut core = loaded_core();
    let created = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 2, "protocol": protocol(), "kind": "mutate",
            "payload": { "op": "createParagraphStyle",
                         "args": { "selfId": "ParagraphStyle/s", "name": "S" } }
        }),
    );
    assert_eq!(created["kind"], "mutationApplied", "{created}");
    let composer = serde_json::json!({ "type": "text", "value": "HL Single" });
    let set = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 3, "protocol": protocol(), "kind": "mutate",
            "payload": { "op": "setStyleProperty",
                         "args": { "collection": "paragraph", "styleId": "ParagraphStyle/s",
                                   "path": "paragraphComposer", "value": composer } }
        }),
    );
    assert_eq!(set["kind"], "mutationApplied", "{set}");

    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 4, "protocol": protocol(), "kind": "requestStyleProperties",
            "payload": { "collection": "paragraph", "styleId": "ParagraphStyle/s" }
        }),
    );
    assert_eq!(reply["kind"], "styleProperties", "{reply}");
    let result = &reply["payload"]["result"];
    assert_eq!(result["styleId"], "ParagraphStyle/s");
    assert_eq!(result["name"], "S");
    let entries = result["entries"].as_array().expect("entries");
    let entry = entries
        .iter()
        .find(|e| e["path"] == "paragraphComposer")
        .expect("the composer is read");
    assert_eq!(entry["value"], composer, "{entry}");
    assert!(entries.len() > 30, "every settable paragraph-style path");

    let unknown = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 5, "protocol": protocol(), "kind": "requestStyleProperties",
            "payload": { "collection": "paragraph", "styleId": "ParagraphStyle/none" }
        }),
    );
    assert_eq!(unknown["kind"], "styleProperties");
    assert!(unknown["payload"]["result"].is_null(), "{unknown}");
}

// ---------------------------------------------------------------------
// C-1 — a vector scene-layer submit re-encodes only the frame's page
// ---------------------------------------------------------------------

/// Two spreads of one page each: `tf1` on page 0, `tf2` on page 1.
fn two_page_core() -> WorkerCore {
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zip.start_file("mimetype", opts).unwrap();
        zip.write_all(b"application/vnd.adobe.indesign-idml-package")
            .unwrap();
        zip.start_file("designmap.xml", opts).unwrap();
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
<Document DOMVersion="13.1" Self="d1">
<idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
<idPkg:Spread src="Spreads/Spread_s2.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
</Document>"#,
        )
        .unwrap();
        for (spread, page, frame) in [("s1", "p1", "tf1"), ("s2", "p2", "tf2")] {
            zip.start_file(format!("Spreads/Spread_{spread}.xml"), opts)
                .unwrap();
            zip.write_all(
                format!(
                    r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Spread Self="{spread}" PageCount="1">
<Page Self="{page}" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>
<Rectangle Self="{frame}" GeometricBounds="100 100 400 400" ItemTransform="1 0 0 1 0 0"/>
</Spread></idPkg:Spread>"#
                )
                .as_bytes(),
            )
            .unwrap();
        }
        zip.finish().unwrap();
    }
    let mut core = WorkerCore::new();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 1, "protocol": protocol(), "kind": "loadDocument",
            "payload": { "bytes": buf }
        }),
    );
    assert_eq!(reply["kind"], "documentLoaded", "fixture loads: {reply}");
    core
}

fn square(rgb: f32) -> serde_json::Value {
    serde_json::json!({ "items": [ { "kind": "fillPath",
        "path": [ { "op": "moveTo", "x": 0.0, "y": 0.0 },
                  { "op": "lineTo", "x": 50.0, "y": 0.0 },
                  { "op": "lineTo", "x": 50.0, "y": 50.0 },
                  { "op": "close" } ],
        "paint": { "r": rgb, "g": 0.0, "b": 0.0, "a": 1.0 } } ] })
}

fn submit(core: &mut WorkerCore, frame: &str, layer: serde_json::Value) -> CacheEffect {
    let (reply, effect) = roundtrip_with_effect(
        core,
        &serde_json::json!({ "seq": 80, "protocol": protocol(), "kind": "submitSceneLayer",
            "payload": { "elementId": frame, "layer": layer } }),
    );
    assert_eq!(reply["kind"], "sceneLayerApplied", "{reply}");
    assert!(reply["payload"]["applied"].as_bool().unwrap(), "{reply}");
    effect
}

fn clear(core: &mut WorkerCore, frame: &str) -> CacheEffect {
    let (reply, effect) = roundtrip_with_effect(
        core,
        &serde_json::json!({ "seq": 81, "protocol": protocol(), "kind": "clearSceneLayer",
            "payload": { "elementId": frame } }),
    );
    assert!(reply["payload"]["applied"].as_bool().unwrap(), "{reply}");
    effect
}

#[test]
fn a_scene_layer_submit_invalidates_only_its_frames_page() {
    let mut core = two_page_core();
    // The ClearAll this used to answer dropped page 2's cached scene too,
    // so a sheet edit on page 1 re-encoded every page of the document.
    assert_eq!(
        submit(&mut core, "tf1", square(1.0)),
        CacheEffect::InvalidatePages(vec![0]),
        "a submit on page 1 leaves page 2's cache intact",
    );
    assert_eq!(
        submit(&mut core, "tf2", square(1.0)),
        CacheEffect::InvalidatePages(vec![1]),
    );
    assert_eq!(
        submit(&mut core, "tf1", square(0.5)),
        CacheEffect::InvalidatePages(vec![0]),
        "a replace re-encodes the same page",
    );
    // An emptied layer still re-encodes the page that showed the old one.
    assert_eq!(
        submit(&mut core, "tf1", serde_json::json!({ "items": [] })),
        CacheEffect::InvalidatePages(vec![0]),
    );
    assert_eq!(
        clear(&mut core, "tf2"),
        CacheEffect::InvalidatePages(vec![1])
    );
    // Nothing drawn before or after: nothing to re-encode.
    assert_eq!(clear(&mut core, "tf2"), CacheEffect::None);
    assert_eq!(
        submit(&mut core, "no-such-frame", square(1.0)),
        CacheEffect::None
    );
}

// ---------------------------------------------------------------------
// Element geometry names a text frame's story — even an EMPTY frame's
// ---------------------------------------------------------------------

#[test]
fn element_geometry_names_an_empty_text_frames_story() {
    let mut core = loaded_core();
    let applied = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 90, "protocol": protocol(), "kind": "mutate",
            "payload": { "op": "insertTextFrame",
                "args": { "pageId": "p1", "bounds": [20.0, 20.0, 120.0, 220.0] } } }),
    );
    assert_eq!(applied["kind"], "mutationApplied", "{applied}");
    let frame = applied["payload"]["createdId"].clone();
    // hitTest answers storyId: null for this frame (nothing laid out);
    // the geometry door is where its story is read.
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 91, "protocol": protocol(),
            "kind": "requestElementGeometry",
            "payload": { "ids": [frame, { "kind": "textFrame", "id": "tf1" },
                                 { "kind": "rectangle", "id": "nope" }] } }),
    );
    let items = reply["payload"]["items"].as_array().expect("items");
    let fresh = items[0]["storyId"].as_str().expect("the minted story");
    assert!(fresh.starts_with("Story/"), "{reply}");
    assert_eq!(items[1]["storyId"], "story1", "an authored frame too");
    assert_eq!(items.len(), 2, "an unknown id answers nothing");
}

// ---------------------------------------------------------------------
// v67 — snapping over the wire (RFI C-68)
// ---------------------------------------------------------------------

fn snap_query(seq: u64, x: f32, y: f32) -> serde_json::Value {
    serde_json::json!({
        "seq": seq,
        "protocol": protocol(),
        "kind": "requestSnapPoint",
        "payload": { "query": { "pageId": "p1", "point": [x, y], "cameraScale": 1.0 } }
    })
}

#[test]
fn request_snap_point_lands_on_a_text_frames_corner() {
    let mut core = loaded_core();
    let reply = roundtrip(&mut core, &snap_query(2, 102.0, 98.0));
    assert_eq!(reply["kind"], "snapPoint", "{reply}");
    let r = &reply["payload"]["result"];
    assert_eq!(r["snapped"], true);
    assert_eq!(r["point"], serde_json::json!([100.0, 100.0]));
    assert_eq!(r["pointTarget"]["source"], "corner");
    assert_eq!(
        r["pointTarget"]["element"],
        serde_json::json!({ "kind": "textFrame", "id": "tf1" })
    );
}

#[test]
fn snap_settings_survive_a_load_and_switch_snapping_off() {
    let mut core = WorkerCore::new();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 1,
            "protocol": protocol(),
            "kind": "setSnapSettings",
            "payload": { "settings": { "enabled": false } }
        }),
    );
    assert_eq!(reply["kind"], "snapSettingsApplied", "{reply}");
    // Unnamed fields take their defaults.
    assert_eq!(reply["payload"]["settings"]["tolerancePx"], 4.0);
    let loaded = roundtrip(&mut core, &load_msg(2));
    assert_eq!(loaded["kind"], "documentLoaded");
    let r = roundtrip(&mut core, &snap_query(3, 102.0, 98.0));
    assert_eq!(r["payload"]["result"]["snapped"], false);
    assert_eq!(
        r["payload"]["result"]["point"],
        serde_json::json!([102.0, 98.0])
    );
}

/// v77 (editor ADR 287) — the view settings are session state: they
/// survive a load, reach the model, and change no build.
#[test]
#[allow(non_snake_case)]
fn view_settings_survive_a_load_and_rebuild_nothing__feat__the_renderer_view_modes() {
    let mut core = WorkerCore::new();
    let (reply, effect) = roundtrip_with_effect(
        &mut core,
        &serde_json::json!({
            "seq": 1,
            "protocol": protocol(),
            "kind": "setViewSettings",
            "payload": { "settings": { "mode": "outline" } }
        }),
    );
    assert_eq!(reply["kind"], "viewSettingsApplied", "{reply}");
    assert_eq!(reply["payload"]["settings"]["mode"], "outline");
    assert!(matches!(effect, CacheEffect::None));
    let loaded = roundtrip(&mut core, &load_msg(2));
    assert_eq!(loaded["kind"], "documentLoaded");
    let model = core.model.as_ref().expect("loaded");
    assert_eq!(model.view_settings().mode, paged_canvas::ViewMode::Outline);
    let generation = model.built().pages[0].layout_generation;
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 3,
            "protocol": protocol(),
            "kind": "setViewSettings",
            "payload": { "settings": {} }
        }),
    );
    assert_eq!(reply["payload"]["settings"]["mode"], "preview");
    let model = core.model.as_ref().expect("loaded");
    assert_eq!(model.view_settings().mode, paged_canvas::ViewMode::Preview);
    assert_eq!(model.built().pages[0].layout_generation, generation);
}

/// v81 (engine ADR 1306) — the proof flags are build options: setting one
/// rebuilds the pages and drops every cached scene (the page edge is in
/// them too), setting it again does neither, and a load keeps them.
#[test]
fn view_settings_proof_flags_rebuild_and_clear_the_scene_cache() {
    let mut core = loaded_core();
    let set = |seq: u64| {
        serde_json::json!({
            "seq": seq,
            "protocol": protocol(),
            "kind": "setViewSettings",
            "payload": { "settings": {
                "mode": "preview", "hideNonprinting": true, "proof": true
            } }
        })
    };
    let (reply, effect) = roundtrip_with_effect(&mut core, &set(2));
    assert_eq!(reply["kind"], "viewSettingsApplied", "{reply}");
    assert_eq!(reply["payload"]["rebuilt"], true);
    assert_eq!(reply["payload"]["settings"]["proof"], true);
    assert_eq!(reply["payload"]["settings"]["hideNonprinting"], true);
    assert!(matches!(effect, CacheEffect::ClearAll));
    let (reply, effect) = roundtrip_with_effect(&mut core, &set(3));
    assert!(reply["payload"].get("rebuilt").is_none(), "{reply}");
    assert!(matches!(effect, CacheEffect::None));
    let loaded = roundtrip(&mut core, &load_msg(4));
    assert_eq!(loaded["kind"], "documentLoaded");
    let model = core.model.as_ref().expect("loaded");
    assert!(model.view_settings().proof && model.view_settings().hide_nonprinting);
    assert!(!model.live_build_has_markers());
}

/// v81 (engine ADR 1306) — the hidden characters of the pages asked for
/// and the frames' own baseline grids, over the wire; no document, no
/// answer.
#[test]
fn hidden_characters_and_frame_grids_answer_over_the_wire() {
    let inter = std::fs::read(
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf"),
    )
    .expect("Inter.ttf is committed at engine/core/corpus/fonts");
    let mut core = WorkerCore::new();
    let loaded = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 1,
            "protocol": protocol(),
            "kind": "loadDocument",
            "payload": { "bytes": small_idml_in(Some("Inter")), "font": inter }
        }),
    );
    assert_eq!(loaded["kind"], "documentLoaded", "{loaded}");
    let r = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 2,
            "protocol": protocol(),
            "kind": "requestHiddenCharacters",
            "payload": { "pageIds": ["p1", "nope"] }
        }),
    );
    assert_eq!(r["kind"], "hiddenCharacters", "{r}");
    let pages = r["payload"]["pages"].as_array().expect("pages");
    assert_eq!(pages.len(), 1, "an unknown page is left out: {r}");
    assert_eq!(pages[0]["pageId"], "p1");
    let kinds: Vec<String> = pages[0]["lines"]
        .as_array()
        .expect("lines")
        .iter()
        .flat_map(|l| l["marks"].as_array().cloned().unwrap_or_default())
        .map(|m| m["kind"].as_str().unwrap_or("").to_string())
        .collect();
    assert_eq!(kinds, ["space", "storyEnd"], "\"Hello world\": {r}");
    assert!(r["payload"]["revision"].is_u64());

    let r = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 3,
            "protocol": protocol(),
            "kind": "requestFrameBaselineGrids",
            "payload": {}
        }),
    );
    assert_eq!(r["kind"], "frameBaselineGrids", "{r}");
    assert_eq!(r["payload"]["grids"], serde_json::json!([]));

    let mut empty = WorkerCore::new();
    let r = roundtrip(
        &mut empty,
        &serde_json::json!({
            "seq": 4,
            "protocol": protocol(),
            "kind": "requestHiddenCharacters",
            "payload": { "pageIds": ["p1"] }
        }),
    );
    assert_eq!(r["kind"], "mutationFailed", "{r}");
}

/// v81 (engine ADR 1307) — a new document of facing pages, over the wire:
/// the pages asked for, page 1 a right-hand page, then facing pairs.
#[test]
fn new_blank_document_lays_out_facing_spreads() {
    let mut core = WorkerCore::new();
    let r = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 1,
            "protocol": protocol(),
            "kind": "newBlankDocument",
            "payload": { "widthPt": 400.0, "heightPt": 600.0, "pages": 4, "facingPages": true }
        }),
    );
    assert_eq!(r["kind"], "documentLoaded", "{r}");
    assert_eq!(r["payload"]["pageCount"], 4);
    let pages = core.model.as_ref().expect("a document").pages();
    let edges: Vec<_> = pages
        .iter()
        .map(|p| serde_json::to_value(p.binding_edge).unwrap())
        .collect();
    assert_eq!(edges, ["left", "right", "left", "right"]);
    assert_eq!(pages[1].spread_id, pages[2].spread_id);
}

#[test]
fn request_snap_point_without_a_document_answers_the_point() {
    let mut core = WorkerCore::new();
    let r = roundtrip(&mut core, &snap_query(1, 10.0, 20.0));
    assert_eq!(r["kind"], "snapPoint");
    assert_eq!(r["payload"]["result"]["snapped"], false);
}

// ---------------------------------------------------------------------
// v71 — the script host bridge on the wire (ADR 323)
// ---------------------------------------------------------------------

/// `executeScript { hostObjects: true }` touching a `plugin:` address
/// replies `requestHostObjects`; the host's `hostObjectsResult` resumes the
/// SAME session and the reply is the `scriptResult`. A stale session id is
/// answered, not hung.
#[test]
fn a_script_suspends_on_the_host_and_resumes_on_its_answers() {
    let mut core = WorkerCore::new();
    let p = protocol();
    let loaded = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 1, "protocol": p, "kind": "newBlankDocument",
            "payload": { "widthPt": 612.0, "heightPt": 792.0 } }),
    );
    assert_eq!(loaded["kind"], "documentLoaded");
    let source = "const v = await paged.get('plugin:paged.test/thing/1', 'name'); console.log(JSON.parse(v));";
    let req = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 2, "protocol": p, "kind": "executeScript",
            "payload": { "source": source, "hostObjects": true } }),
    );
    assert_eq!(req["kind"], "requestHostObjects", "{req}");
    assert_eq!(req["seq"], 2);
    let session = req["payload"]["session"].clone();
    assert_eq!(
        req["payload"]["calls"],
        serde_json::json!([{ "op": "get", "address": "plugin:paged.test/thing/1", "path": "name" }])
    );
    let stale = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 3, "protocol": p, "kind": "hostObjectsResult",
            "payload": { "session": 999, "answers": [] } }),
    );
    assert_eq!(stale["kind"], "scriptResult");
    assert!(stale["payload"]["error"].as_str().unwrap().contains("999"));
    // Another script runs while the first waits (the editor's thread-line
    // overlay reads `paged.stories()` on every document change — and the
    // host's own commit for the waiting script IS one): both survive.
    let other = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 4, "protocol": p, "kind": "executeScript",
            "payload": { "source": "1 + 1", "hostObjects": true } }),
    );
    assert_eq!(other["payload"]["output"], serde_json::json!(["2"]));
    let session2 = session;
    let done = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 5, "protocol": p, "kind": "hostObjectsResult",
            "payload": { "session": session2, "answers": [{ "value": { "kind": "value", "value": "Alpha" } }] } }),
    );
    assert_eq!(done["kind"], "scriptResult", "{done}");
    assert_eq!(done["payload"]["error"], serde_json::Value::Null);
    assert_eq!(
        done["payload"]["output"],
        serde_json::json!(["[log] Alpha"])
    );
    // Without `hostObjects` the same script fails with noHost, never suspends.
    let no_host = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 6, "protocol": p, "kind": "executeScript",
            "payload": { "source": source } }),
    );
    assert_eq!(no_host["kind"], "scriptResult");
    assert!(no_host["payload"]["error"]
        .as_str()
        .unwrap()
        .contains("noHost"));
}

// ---------------------------------------------------------------------
// The script result carries the document's counts (v0.71.5)
// ---------------------------------------------------------------------

/// A script writes without the `MutationApplied` / selection round trip
/// that refreshes a host's counters, so the reply itself carries them:
/// the editor's Publication health and the AI Assistant's overset
/// diagnosis read `Stats`, and went stale after every script.
#[test]
fn script_result_carries_the_document_stats_after_the_script() {
    let mut core = loaded_core();
    let before = execute_script(&mut core, "console.log(1)", serde_json::Value::Null);
    assert_eq!(before["kind"], "scriptResult", "{before}");
    let frames_before = before["payload"]["stats"]["frames"]
        .as_u64()
        .expect("stats on the reply");

    let after = execute_script(
        &mut core,
        "const p = JSON.parse(paged.pages())[0].selfId; if (!paged.insertTextFrame(p, [10, 10, 60, 200])) throw new Error('insert');",
        serde_json::Value::Null,
    );
    assert_eq!(
        after["payload"]["error"],
        serde_json::Value::Null,
        "{after}"
    );
    let frames_after = after["payload"]["stats"]["frames"]
        .as_u64()
        .expect("stats on the reply");
    assert_eq!(
        frames_after,
        frames_before + 1,
        "the counts are taken AFTER the script"
    );
    assert!(
        after["payload"]["stats"]["overset_stories"].is_u64(),
        "overset is counted too"
    );
}

/// With no document there is nothing to count: the field is absent.
#[test]
fn script_result_without_a_document_has_no_stats() {
    let mut core = WorkerCore::new();
    let reply = execute_script(&mut core, "console.log(1)", serde_json::Value::Null);
    assert_eq!(reply["kind"], "scriptResult", "{reply}");
    assert!(reply["payload"].get("stats").is_none(), "{reply}");
}

/// ADR 205 — `requestSnapshot` draws the page as the exports do unless it
/// asks for the canvas's markers: a message without `markers` (every
/// client before it existed) gets the clean page, `markers: true` the one
/// the canvas shows, pink substituted-font highlight included.
#[test]
fn a_snapshot_request_draws_without_the_canvas_markers_by_default() {
    let inter = std::fs::read(
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf"),
    )
    .expect("Inter.ttf is committed at engine/core/corpus/fonts");
    let mut core = WorkerCore::new();
    let loaded = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 1,
            "protocol": protocol(),
            "kind": "loadDocument",
            "payload": { "bytes": small_idml_in(Some("Ghost Family")), "font": inter }
        }),
    );
    assert_eq!(loaded["kind"], "documentLoaded", "{loaded}");
    assert!(core.model.as_ref().unwrap().live_build_has_markers());
    let mut snap = |seq: u64, markers: Option<bool>| {
        let mut payload = serde_json::json!({ "pageId": "p1", "targetWidthPx": 300 });
        if let Some(m) = markers {
            payload["markers"] = serde_json::json!(m);
        }
        let reply = roundtrip(
            &mut core,
            &serde_json::json!({
                "seq": seq,
                "protocol": protocol(),
                "kind": "requestSnapshot",
                "payload": payload
            }),
        );
        assert_eq!(reply["kind"], "snapshotReady", "{reply}");
        reply["payload"]["pngBytes"].clone()
    };
    let default = snap(2, None);
    let clean = snap(3, Some(false));
    let marked = snap(4, Some(true));
    assert_eq!(default, clean, "no `markers` reads as false");
    assert_ne!(
        clean, marked,
        "`markers: true` draws the canvas's highlight"
    );
}

/// v75 (engine ADR 1001) — the session's role survives a document load,
/// like the snap settings, and a field write that does not fit is refused
/// before anything applies.
#[test]
fn the_session_policy_survives_a_load_and_unfit_field_values_are_refused() {
    let mut core = WorkerCore::new();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 1,
            "protocol": protocol(),
            "kind": "setSessionPolicy",
            "payload": { "policy": { "role": "filler" } }
        }),
    );
    assert_eq!(reply["kind"], "sessionPolicyApplied", "{reply}");
    assert_eq!(reply["payload"]["policy"]["role"], "filler");
    let loaded = roundtrip(&mut core, &load_msg(2));
    assert_eq!(loaded["kind"], "documentLoaded");
    assert_eq!(
        core.model.as_ref().expect("model").session_policy().role,
        paged_template::Role::Filler,
        "the loaded document runs in the session's role"
    );
    let refused = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 3,
            "protocol": protocol(),
            "kind": "setTemplateFields",
            "payload": { "values": [{ "name": "nobody", "value": { "kind": "text", "text": "x" } }] }
        }),
    );
    assert_eq!(refused["kind"], "templateFieldsRefused", "{refused}");
    assert_eq!(refused["payload"]["problems"][0]["name"], "nobody");
}

// ---------------------------------------------------------------------
// v77 (engine ADR 1030) — named undo steps over the wire
// ---------------------------------------------------------------------

fn type_at(core: &mut WorkerCore, seq: u64, text: &str, label: Option<&str>) -> u64 {
    let reply = roundtrip(
        core,
        &serde_json::json!({
            "seq": seq, "protocol": protocol(), "kind": "mutate",
            "payload": {
                "op": "insertText",
                "args": { "storyId": "story1", "offset": 0, "text": text }
            }
        }),
    );
    assert_eq!(reply["kind"], "mutationApplied", "{reply}");
    let applied = reply["payload"]["appliedSeq"].as_u64().unwrap();
    if let Some(label) = label {
        let named = roundtrip(
            core,
            &serde_json::json!({
                "seq": seq + 1000, "protocol": protocol(), "kind": "labelStep",
                "payload": { "appliedSeq": applied, "label": label }
            }),
        );
        assert_eq!(named["kind"], "stepLabeled", "{named}");
        assert_eq!(named["payload"]["labeled"], true);
    }
    applied
}

fn undo_log(core: &mut WorkerCore, limit: Option<u32>) -> serde_json::Value {
    let payload = match limit {
        Some(l) => serde_json::json!({ "limit": l }),
        None => serde_json::json!({}),
    };
    let reply = roundtrip(
        core,
        &serde_json::json!({
            "seq": 900, "protocol": protocol(), "kind": "requestUndoLog", "payload": payload
        }),
    );
    assert_eq!(reply["kind"], "undoLog", "{reply}");
    reply["payload"].clone()
}

#[test]
#[allow(non_snake_case)] // `__feat__` links the cockpit feature
fn the_undo_log_reads_named_steps__feat__plugin_platform_undo_log_labels() {
    let mut core = loaded_core();
    type_at(&mut core, 1, "a", None);
    type_at(&mut core, 2, "b", Some("Add a word"));
    let log = undo_log(&mut core, None);
    assert_eq!(log["undo"][0]["label"], "Typing");
    assert_eq!(log["undo"][0]["key"], "insertText");
    assert_eq!(log["undo"][1]["label"], "Add a word");
    assert!(log["undo"][1]["key"].is_null());
    assert_eq!(log["undoLen"], 2);
    assert_eq!(log["depth"], 10_000);
    let cut = undo_log(&mut core, Some(1));
    assert_eq!(cut["undo"].as_array().unwrap().len(), 1);
    assert_eq!(cut["undo"][0]["label"], "Add a word");
    // A step that is no longer the top keeps its name.
    let first = log["undo"][0]["appliedSeq"].as_u64().unwrap();
    let late = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 50, "protocol": protocol(), "kind": "labelStep",
            "payload": { "appliedSeq": first, "label": "Too late" }
        }),
    );
    assert_eq!(late["payload"]["labeled"], false);
    assert_eq!(undo_log(&mut core, None)["undo"][0]["label"], "Typing");
}

#[test]
#[allow(non_snake_case)] // `__feat__` links the cockpit feature
fn undo_to_and_redo_to_step_in_one_round_trip__feat__plugin_platform_undo_log_labels() {
    let mut core = loaded_core();
    let _s1 = type_at(&mut core, 1, "a", None);
    let s2 = type_at(&mut core, 2, "b", None);
    let s3 = type_at(&mut core, 3, "c", None);
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 10, "protocol": protocol(), "kind": "undoTo",
            "payload": { "appliedSeq": s2 }
        }),
    );
    assert_eq!(reply["kind"], "undoApplied", "{reply}");
    assert_eq!(reply["payload"]["steps"], 2);
    assert_eq!(reply["payload"]["undoneSeq"], s2);
    let log = undo_log(&mut core, None);
    assert_eq!(log["undoLen"], 1);
    assert_eq!(log["redo"][0]["appliedSeq"], s2, "next redo first");
    assert_eq!(log["redo"][1]["appliedSeq"], s3);

    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 11, "protocol": protocol(), "kind": "redoTo",
            "payload": { "appliedSeq": s3 }
        }),
    );
    assert_eq!(reply["kind"], "redoApplied", "{reply}");
    assert_eq!(reply["payload"]["steps"], 2);
    assert_eq!(undo_log(&mut core, None)["undoLen"], 3);

    // A seq off the log is refused.
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 12, "protocol": protocol(), "kind": "redoTo",
            "payload": { "appliedSeq": s3 }
        }),
    );
    assert_eq!(reply["kind"], "mutationFailed");
    // A plain undo carries no `steps`.
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 13, "protocol": protocol(), "kind": "undo" }),
    );
    assert!(reply["payload"].get("steps").is_none(), "{reply}");
}

/// v93 (engine ADR 1030, amendment) — the caller's own last step, taken back
/// for good: an undo that leaves no redo.
#[test]
fn a_withdrawn_step_leaves_no_redo() {
    let mut core = loaded_core();
    let s1 = type_at(&mut core, 1, "a", None);
    let s2 = type_at(&mut core, 2, "b", None);
    let mut withdraw = |seq: u64, step: u64| {
        roundtrip(
            &mut core,
            &serde_json::json!({
                "seq": seq, "protocol": protocol(), "kind": "withdrawStep",
                "payload": { "appliedSeq": step }
            }),
        )
    };
    let older = withdraw(3, s1);
    assert_eq!(older["payload"]["error"]["kind"], "notAmendable", "{older}");
    let reply = withdraw(4, s2);
    assert_eq!(reply["kind"], "undoApplied", "{reply}");
    assert_eq!(reply["payload"]["undoneSeq"], s2);
    let log = undo_log(&mut core, None);
    assert_eq!((&log["undoLen"], &log["redoLen"]), (&1.into(), &0.into()));
}

/// A write that joined the step since (a plugin's rebuild) goes with it: the
/// step is known by every number it had.
#[test]
fn a_withdrawn_step_takes_what_joined_it() {
    let mut core = loaded_core();
    let step = type_at(&mut core, 1, "a", None);
    let joined = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 2, "protocol": protocol(), "kind": "amendMutation",
            "payload": {
                "appliedSeq": step,
                "mutation": {
                    "op": "insertText",
                    "args": { "storyId": "story1", "offset": 0, "text": "b" }
                }
            }
        }),
    );
    assert_eq!(joined["kind"], "mutationApplied", "{joined}");
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 3, "protocol": protocol(), "kind": "withdrawStep",
            "payload": { "appliedSeq": step }
        }),
    );
    assert_eq!(reply["kind"], "undoApplied", "{reply}");
    let log = undo_log(&mut core, None);
    assert_eq!((&log["undoLen"], &log["redoLen"]), (&0.into(), &0.into()));
}

/// v93 (engine ADR 1030, amendment) — how a document was made is no step:
/// what is there when its history starts stays through every undo.
#[test]
fn a_history_started_has_no_steps_and_changes_nothing() {
    let mut core = loaded_core();
    type_at(&mut core, 1, "a", None);
    let made = type_at(&mut core, 2, "b", None);
    let started = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 3, "protocol": protocol(), "kind": "startHistory" }),
    );
    assert_eq!(started["kind"], "undoLog", "{started}");
    assert_eq!(started["payload"]["undoLen"], 0);
    let undo = serde_json::json!({ "seq": 4, "protocol": protocol(), "kind": "undo" });
    assert_eq!(roundtrip(&mut core, &undo)["kind"], "mutationFailed");
    // The step is gone: nothing joins it, nothing takes it back.
    let withdraw = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 5, "protocol": protocol(), "kind": "withdrawStep",
            "payload": { "appliedSeq": made }
        }),
    );
    assert_eq!(withdraw["kind"], "mutationFailed");
    // An edit from here on is the first step.
    type_at(&mut core, 6, "c", None);
    let log = undo_log(&mut core, None);
    assert_eq!((&log["undoLen"], &log["evicted"]), (&1.into(), &0.into()));
}

#[test]
#[allow(non_snake_case)] // `__feat__` links the cockpit feature
fn the_history_depth_survives_a_load__feat__plugin_platform_undo_log_labels() {
    let mut core = loaded_core();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 1, "protocol": protocol(), "kind": "setHistoryDepth",
            "payload": { "depth": 2 }
        }),
    );
    assert_eq!(reply["kind"], "historyDepthApplied");
    assert_eq!(reply["payload"]["depth"], 2);
    for (i, t) in ["a", "b", "c"].iter().enumerate() {
        type_at(&mut core, 2 + i as u64, t, None);
    }
    assert_eq!(undo_log(&mut core, None)["undoLen"], 2);
    let reload = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 20, "protocol": protocol(), "kind": "loadDocument",
            "payload": { "bytes": small_idml() }
        }),
    );
    assert_eq!(reload["kind"], "documentLoaded", "{reload}");
    assert_eq!(undo_log(&mut core, None)["depth"], 2);
}

// ---------------------------------------------------------------------
// SVG import limits (paged_svg::limits)
// ---------------------------------------------------------------------

/// A pathological SVG (nesting far past the depth limit, a `<use>` chain
/// that multiplies past the node limit) is answered with a plan that
/// carries the reason, and the worker goes on answering: the next,
/// ordinary import plans and its batch applies.
#[test]
fn a_pathological_svg_import_is_refused_and_the_worker_goes_on() {
    let mut core = loaded_core();
    let deep = format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">{}{}</svg>"#,
        "<g>".repeat(50_000),
        "</g>".repeat(50_000)
    );
    let mut defs = String::from(r#"<rect id="l0" width="1" height="1"/>"#);
    for i in 1..=24 {
        defs.push_str(&format!(
            r##"<g id="l{i}"><use href="#l{p}"/><use href="#l{p}"/></g>"##,
            p = i - 1
        ));
    }
    let bomb = format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><defs>{defs}</defs><use href="#l24"/></svg>"##
    );
    let plan_msg = |seq: u64, svg: &str| {
        serde_json::json!({
            "seq": seq,
            "protocol": protocol(),
            "kind": "requestSvgImport",
            "payload": {
                "pageId": "p1",
                "bytes": svg.as_bytes(),
                "options": { "origin": [0.0, 0.0] },
            }
        })
    };
    for (seq, svg, why) in [(2, &deep, "nest"), (3, &bomb, "XML nodes")] {
        let reply = roundtrip(&mut core, &plan_msg(seq, svg));
        assert_eq!(reply["kind"], "svgImportPlanned", "{reply}");
        assert!(reply["payload"]["mutation"].is_null());
        let e = reply["payload"]["error"].as_str().expect("an error");
        assert!(e.contains(why), "{e}");
    }
    let ok = r##"<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><path d="M0 0h10v10z" fill="#123456"/></svg>"##;
    let reply = roundtrip(&mut core, &plan_msg(4, ok));
    assert_eq!(reply["kind"], "svgImportPlanned", "{reply}");
    assert!(reply["payload"]["error"].is_null(), "{reply}");
    let mutation = reply["payload"]["mutation"].clone();
    assert!(!mutation.is_null());
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 5,
            "protocol": protocol(),
            "kind": "mutate",
            "payload": mutation,
        }),
    );
    assert_eq!(reply["kind"], "mutationApplied", "{reply}");
}

// ---------------------------------------------------------------------
// v79 (engine ADR 1300) — a gesture holds the document on the wire
// ---------------------------------------------------------------------

fn begin_on_tf1(core: &mut WorkerCore, seq: u64) -> serde_json::Value {
    let p = protocol();
    let begun = roundtrip(
        core,
        &serde_json::json!({ "seq": seq, "protocol": p, "kind": "beginGesture",
            "payload": { "nodes": [{ "kind": "textFrame", "id": "tf1" }],
                "gesture": { "kind": "translate" }, "anchor": null, "cameraScale": 1.0,
                "modifiers": { "shift": false, "alt": false } } }),
    );
    assert_eq!(begun["kind"], "gestureBegun", "{begun}");
    begun["payload"]["handle"].clone()
}

fn assert_held(reply: &serde_json::Value, handle: &serde_json::Value) {
    assert_eq!(reply["kind"], "mutationFailed", "{reply}");
    assert_eq!(
        reply["payload"]["error"]["kind"], "gestureInProgress",
        "{reply}"
    );
    assert_eq!(
        &reply["payload"]["error"]["details"]["handle"], handle,
        "{reply}"
    );
}

/// While a gesture is active, a mutation, an amend, an undo, a redo and a
/// script are each refused whole with the typed `gestureInProgress`; the
/// gesture's own update and commit pass, and the writes pass after it.
#[test]
fn uxi_t60_the_wire_refuses_writes_history_and_scripts_during_a_gesture() {
    let mut core = loaded_core();
    let p = protocol();
    let insert = serde_json::json!({ "op": "insertText", "args": { "storyId": "story1", "offset": 0, "text": "X" } });
    let applied = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 2, "protocol": p, "kind": "mutate", "payload": insert }),
    );
    assert_eq!(applied["kind"], "mutationApplied", "{applied}");
    let step = applied["payload"]["appliedSeq"].clone();
    let handle = begin_on_tf1(&mut core, 3);
    let updated = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 4, "protocol": p, "kind": "updateGesture",
            "payload": { "handle": handle, "delta": [12.0, 0.0],
                "modifiers": { "shift": false, "alt": false }, "cameraScale": 2.0 } }),
    );
    assert_eq!(updated["kind"], "gestureUpdated", "{updated}");
    for (seq, kind, payload) in [
        (5, "mutate", insert.clone()),
        (
            6,
            "amendMutation",
            serde_json::json!({ "appliedSeq": step, "mutation": insert }),
        ),
        (7, "undo", serde_json::Value::Null),
        (8, "redo", serde_json::Value::Null),
        (9, "undoTo", serde_json::json!({ "appliedSeq": step })),
        (10, "restoreTo", serde_json::json!({ "appliedSeq": 0 })),
        (
            11,
            "executeScript",
            serde_json::json!({ "source": "paged.pages()" }),
        ),
    ] {
        let mut msg = serde_json::json!({ "seq": seq, "protocol": p, "kind": kind });
        if !payload.is_null() {
            msg["payload"] = payload;
        }
        assert_held(&roundtrip(&mut core, &msg), &handle);
    }
    let committed = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 12, "protocol": p, "kind": "commitGesture",
            "payload": { "handle": handle } }),
    );
    assert_eq!(committed["kind"], "gestureCommitted", "{committed}");
    let after = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 13, "protocol": p, "kind": "mutate", "payload": insert }),
    );
    assert_eq!(after["kind"], "mutationApplied", "{after}");
    let script = execute_script(&mut core, "console.log(1)", serde_json::Value::Null);
    assert_eq!(script["kind"], "scriptResult", "{script}");
}

/// A script suspended on the host is not resumed inside a gesture: its
/// `hostObjectsResult` is refused, the session kept, and the same answers
/// resume it once the gesture is cancelled.
#[test]
fn uxi_t60_a_suspended_script_resumes_only_after_the_gesture() {
    let mut core = loaded_core();
    let p = protocol();
    let source = "const v = await paged.get('plugin:paged.test/thing/1', 'name'); console.log(JSON.parse(v));";
    let req = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 2, "protocol": p, "kind": "executeScript",
            "payload": { "source": source, "hostObjects": true } }),
    );
    assert_eq!(req["kind"], "requestHostObjects", "{req}");
    let session = req["payload"]["session"].clone();
    let handle = begin_on_tf1(&mut core, 3);
    let answers = serde_json::json!([{ "value": { "kind": "value", "value": "Alpha" } }]);
    let held = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 4, "protocol": p, "kind": "hostObjectsResult",
            "payload": { "session": session, "answers": answers } }),
    );
    assert_held(&held, &handle);
    let cancelled = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 5, "protocol": p, "kind": "cancelGesture",
            "payload": { "handle": handle } }),
    );
    assert_eq!(cancelled["kind"], "gestureCancelled", "{cancelled}");
    let done = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 6, "protocol": p, "kind": "hostObjectsResult",
            "payload": { "session": session, "answers": answers } }),
    );
    assert_eq!(done["kind"], "scriptResult", "{done}");
    assert_eq!(
        done["payload"]["output"],
        serde_json::json!(["[log] Alpha"])
    );
}

// ---------------------------------------------------------------------
// Protocol 80 — the scope, the press, coalesced writes (engine ADRs
// 1301, 1303, 1304)
// ---------------------------------------------------------------------

fn send(
    core: &mut WorkerCore,
    seq: u64,
    kind: &str,
    payload: serde_json::Value,
) -> serde_json::Value {
    let mut msg = serde_json::json!({ "seq": seq, "protocol": protocol(), "kind": kind });
    if !payload.is_null() {
        msg["payload"] = payload;
    }
    roundtrip(core, &msg)
}

fn tf1_left(core: &mut WorkerCore, seq: u64) -> f64 {
    let geo = send(
        core,
        seq,
        "requestElementGeometry",
        serde_json::json!({ "ids": [{ "kind": "textFrame", "id": "tf1" }] }),
    );
    let item = &geo["payload"]["items"][0];
    item["bounds"][1].as_f64().expect("bounds") + item["itemTransform"][4].as_f64().unwrap_or(0.0)
}

fn undo_len(core: &mut WorkerCore, seq: u64) -> u64 {
    let log = send(core, seq, "requestUndoLog", serde_json::json!({}));
    log["payload"]["undoLen"].as_u64().expect("undoLen")
}

fn move_tf1(x: f64) -> serde_json::Value {
    serde_json::json!({ "op": "moveFrame", "args": { "frameId": "tf1", "transform": [1, 0, 0, 1, x, 0] } })
}

/// `UXI-T44` over the wire: the scope answers per id, lists its members
/// and stories when asked, and names the revision it holds for.
#[test]
fn uxi_t44_the_wire_answers_the_scope_of_a_text_frame() {
    let mut core = loaded_core();
    let reply = send(
        &mut core,
        2,
        "requestScopeContains",
        serde_json::json!({
            "root": { "kind": "textFrame", "id": "tf1" },
            "ids": [
                { "kind": "textFrame", "id": "tf1" },
                { "kind": "storyRange", "id": { "story_id": "story1", "start": 0, "end": 5 } },
                { "kind": "rectangle", "id": "elsewhere" }
            ],
            "members": true
        }),
    );
    assert_eq!(reply["kind"], "scopeContains", "{reply}");
    assert_eq!(reply["payload"]["found"], true);
    assert_eq!(
        reply["payload"]["contains"],
        serde_json::json!([true, true, false])
    );
    assert_eq!(reply["payload"]["stories"], serde_json::json!(["story1"]));
    let revision = reply["payload"]["revision"].as_u64().expect("revision");
    let edit = send(&mut core, 3, "mutate", move_tf1(5.0));
    assert_eq!(edit["kind"], "mutationApplied", "{edit}");
    let again = send(
        &mut core,
        4,
        "requestScopeContains",
        serde_json::json!({ "root": { "kind": "textFrame", "id": "tf1" } }),
    );
    assert!(
        again["payload"]["revision"].as_u64().unwrap() > revision,
        "{again}"
    );
    assert!(again["payload"]["members"].is_null(), "not asked: {again}");
}

/// `UXI-T58` over the wire: one `beginGestureAt` hits, selects and begins;
/// the drag moves from the press point; the commit is one step.
#[test]
fn uxi_t58_the_wire_begins_a_gesture_at_a_press() {
    let mut core = loaded_core();
    let steps = undo_len(&mut core, 2);
    let begun = send(
        &mut core,
        3,
        "beginGestureAt",
        serde_json::json!({ "pageId": "p1", "point": [150.0, 150.0],
            "modifiers": { "shift": false, "alt": false }, "select": "replace",
            "target": { "kind": "outermost" }, "cameraScale": 1.0 }),
    );
    assert_eq!(begun["kind"], "gestureBegunAt", "{begun}");
    let payload = &begun["payload"];
    assert_eq!(
        payload["hit"]["element"],
        serde_json::json!({ "kind": "textFrame", "id": "tf1" })
    );
    assert_eq!(
        payload["selection"],
        serde_json::json!([{ "kind": "textFrame", "id": "tf1" }])
    );
    assert_eq!(payload["marquee"], false);
    assert!(payload["refused"].is_null(), "{begun}");
    let handle = payload["handle"].clone();
    assert!(handle.is_number(), "{begun}");
    let up = send(
        &mut core,
        4,
        "updateGesture",
        serde_json::json!({ "handle": handle, "delta": [25.0, 0.0],
            "modifiers": { "shift": false, "alt": false, "disableSnap": true } }),
    );
    assert_eq!(up["kind"], "gestureUpdated", "{up}");
    let done = send(
        &mut core,
        5,
        "commitGesture",
        serde_json::json!({ "handle": handle }),
    );
    assert_eq!(done["kind"], "gestureCommitted", "{done}");
    assert_eq!(tf1_left(&mut core, 6), 125.0);
    assert_eq!(undo_len(&mut core, 7), steps + 1);
    // A press on nothing: a marquee, no gesture.
    let empty = send(
        &mut core,
        8,
        "beginGestureAt",
        serde_json::json!({ "pageId": "p1", "point": [20.0, 20.0] }),
    );
    assert_eq!(empty["payload"]["marquee"], true, "{empty}");
    assert!(empty["payload"]["handle"].is_null(), "{empty}");
}

/// The history table (`UXI-MUT-*`): an inspector scrub is one undo step
/// however many previews it wrote; one undo returns to the state before
/// the first write, one redo to the state after the last.
#[test]
fn coalesced_writes_with_one_key_are_one_undo_step() {
    let mut core = loaded_core();
    let steps = undo_len(&mut core, 2);
    for (i, x) in [10.0, 20.0, 30.0].into_iter().enumerate() {
        let r = send(
            &mut core,
            3 + i as u64,
            "mutateCoalesced",
            serde_json::json!({ "coalesce": "scrub:x", "mutation": move_tf1(x) }),
        );
        assert_eq!(r["kind"], "mutationApplied", "{r}");
    }
    assert_eq!(tf1_left(&mut core, 10), 130.0);
    assert_eq!(undo_len(&mut core, 11), steps + 1, "one step");
    let ended = send(&mut core, 12, "endCoalesce", serde_json::json!({}));
    assert_eq!(ended["kind"], "coalesceEnded", "{ended}");
    assert!(ended["payload"]["appliedSeq"].is_number(), "{ended}");
    let undone = send(&mut core, 13, "undo", serde_json::Value::Null);
    assert_eq!(undone["kind"], "undoApplied", "{undone}");
    assert_eq!(tf1_left(&mut core, 14), 100.0, "before the first");
    let redone = send(&mut core, 15, "redo", serde_json::Value::Null);
    assert_eq!(redone["kind"], "redoApplied", "{redone}");
    assert_eq!(tf1_left(&mut core, 16), 130.0, "after the last");
}

/// A run ends at another key, at a write with no key, at an undo and at
/// `endCoalesce`; a refused write of the run keeps it.
#[test]
fn a_run_of_coalesced_writes_ends_where_the_history_says() {
    let mut core = loaded_core();
    let base = undo_len(&mut core, 2);
    let keyed = |core: &mut WorkerCore, seq: u64, key: &str, x: f64| {
        let r = send(
            core,
            seq,
            "mutateCoalesced",
            serde_json::json!({ "coalesce": key, "mutation": move_tf1(x) }),
        );
        assert_eq!(r["kind"], "mutationApplied", "{r}");
    };
    keyed(&mut core, 3, "a", 1.0);
    keyed(&mut core, 4, "a", 2.0);
    assert_eq!(undo_len(&mut core, 5), base + 1);
    keyed(&mut core, 6, "b", 3.0);
    assert_eq!(undo_len(&mut core, 7), base + 2, "another key: a new step");
    let plain = send(&mut core, 8, "mutate", move_tf1(4.0));
    assert_eq!(plain["kind"], "mutationApplied", "{plain}");
    keyed(&mut core, 9, "b", 5.0);
    assert_eq!(
        undo_len(&mut core, 10),
        base + 4,
        "after a plain write: a new step"
    );
    // A refused write of the run keeps it.
    let refused = send(
        &mut core,
        11,
        "mutateCoalesced",
        serde_json::json!({ "coalesce": "b",
            "mutation": { "op": "moveFrame", "args": { "frameId": "nope", "transform": [1, 0, 0, 1, 0, 0] } } }),
    );
    assert_eq!(refused["kind"], "mutationFailed", "{refused}");
    keyed(&mut core, 12, "b", 6.0);
    assert_eq!(undo_len(&mut core, 13), base + 4, "the run stood");
    send(
        &mut core,
        14,
        "endCoalesce",
        serde_json::json!({ "coalesce": "b" }),
    );
    keyed(&mut core, 15, "b", 7.0);
    assert_eq!(undo_len(&mut core, 16), base + 5, "ended: a new step");
    let undone = send(&mut core, 17, "undo", serde_json::Value::Null);
    assert_eq!(undone["kind"], "undoApplied", "{undone}");
    keyed(&mut core, 18, "b", 8.0);
    assert_eq!(
        undo_len(&mut core, 19),
        base + 5,
        "after an undo: a new step"
    );
}

/// Engine ADR 1305 — a loaded document's handle carries the import's losses
/// (none for a document that shows all it names).
#[test]
fn document_loaded_carries_the_import_losses() {
    let mut core = WorkerCore::new();
    let reply = roundtrip(&mut core, &load_msg(1));
    assert_eq!(reply["kind"], "documentLoaded", "{reply}");
    // No font registered: the run's face is substituted, and said so.
    let losses = reply["payload"]["losses"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    assert!(
        losses
            .iter()
            .all(|l| l["code"].as_str().unwrap_or("").starts_with("idml.import.")),
        "{reply}"
    );
}

/// Engine ADR 1309 over the wire: `requestExplain` answers `explained` for
/// a page item and for the editor's caret, and is a read.
#[test]
fn the_wire_explains_an_item_and_the_text_at_a_caret() {
    let mut core = loaded_core();
    let steps = undo_len(&mut core, 2);
    let reply = send(
        &mut core,
        3,
        "requestExplain",
        serde_json::json!({ "item": { "kind": "textFrame", "id": "tf1" } }),
    );
    assert_eq!(reply["kind"], "explained", "{reply}");
    let x = &reply["payload"];
    assert_eq!(x["found"], true, "{x}");
    assert_eq!(x["kind"], "textFrame");
    assert_eq!(x["flow"]["frames"][0], "tf1", "{x}");
    assert!(x["text"]["paragraphStyle"]["chain"].is_array(), "{x}");
    assert!(x["text"]["properties"]
        .as_array()
        .unwrap()
        .iter()
        .any(|p| p["property"] == "pointSize"));
    let caret = send(
        &mut core,
        4,
        "requestExplain",
        serde_json::json!({
            "item": { "kind": "textFrame", "id": "tf1" },
            "aspect": "overview",
            "selection": { "storyId": "story1", "start": 2, "end": 2, "affinity": false }
        }),
    );
    assert_eq!(caret["kind"], "explained", "{caret}");
    assert_eq!(caret["payload"]["text"]["offset"], 1, "{caret}");
    assert_eq!(undo_len(&mut core, 5), steps, "a read");
}

/// Engine ADR 1310 over the wire: `requestLineEvidence` answers the lines
/// of a story, and a preview leaves the document as it was.
#[test]
fn the_wire_answers_line_evidence_and_a_preview_changes_nothing() {
    let mut core = loaded_core();
    let steps = undo_len(&mut core, 2);
    let reply = send(
        &mut core,
        3,
        "requestLineEvidence",
        serde_json::json!({ "story": "story1" }),
    );
    assert_eq!(reply["kind"], "lineEvidence", "{reply}");
    assert_eq!(reply["payload"]["found"], true, "{reply}");
    // The fixture registers no face, so its text sets no lines here; the
    // engine tests read the lines themselves (`typography_evidence.rs`).
    assert!(reply["payload"]["lines"].is_array(), "{reply}");
    let preview = send(
        &mut core,
        4,
        "requestLineEvidence",
        serde_json::json!({
            "story": "story1",
            "preview": {
                "op": "setElementProperty",
                "args": {
                    "elementId": { "kind": "storyRange", "id": { "story_id": "story1", "start": 0, "end": 5 } },
                    "path": "characterTracking",
                    "value": { "type": "length", "value": -40.0 }
                }
            }
        }),
    );
    assert_eq!(preview["kind"], "lineEvidence", "{preview}");
    assert_eq!(preview["payload"]["preview"], true, "{preview}");
    assert_eq!(undo_len(&mut core, 5), steps, "a preview is not a step");
    let again = send(
        &mut core,
        6,
        "requestLineEvidence",
        serde_json::json!({ "story": "story1" }),
    );
    assert_eq!(
        again["payload"], reply["payload"],
        "the document is unchanged"
    );
}

/// Engine ADR 1310 over the wire: `requestPreview` dry-runs any write and
/// answers the geometry it would leave; the document does not move.
#[test]
fn the_wire_previews_a_write_without_making_it() {
    let mut core = loaded_core();
    let steps = undo_len(&mut core, 2);
    let geometry = |core: &mut WorkerCore, seq| {
        let g = send(
            core,
            seq,
            "requestElementGeometry",
            serde_json::json!({ "ids": [{ "kind": "textFrame", "id": "tf1" }] }),
        );
        g["payload"]["items"][0]["itemTransform"].clone()
    };
    let before = geometry(&mut core, 3);
    let reply = send(
        &mut core,
        4,
        "requestPreview",
        serde_json::json!({
            "mutation": move_tf1(40.0),
            "items": [{ "kind": "textFrame", "id": "tf1" }]
        }),
    );
    assert_eq!(reply["kind"], "previewed", "{reply}");
    let p = &reply["payload"];
    assert_eq!(p["applied"], true, "{p}");
    assert_eq!(p["geometry"][0]["itemTransform"][4], 40.0, "{p}");
    assert_eq!(undo_len(&mut core, 5), steps, "a dry run is not a step");
    assert_eq!(geometry(&mut core, 6), before, "the document did not move");
}

// ---------------------------------------------------------------------
// v84 (engine ADR 1314) — progressive composition over the wire
// ---------------------------------------------------------------------

/// Two spreads of one page each, a story on each: `p1` holds `story1`,
/// `p2` holds `story2`.
fn two_spread_idml() -> Vec<u8> {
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
<idPkg:Story src="Stories/Story_story1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
<idPkg:Story src="Stories/Story_story2.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
</Document>"#,
        );
        for (s, p, tf, story) in [("s1", "p1", "tf1", "story1"), ("s2", "p2", "tf2", "story2")] {
            put(
                &format!("Spreads/Spread_{s}.xml"),
                &format!(
                    r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Spread Self="{s}" PageCount="1">
<Page Self="{p}" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>
<TextFrame Self="{tf}" ParentStory="{story}" GeometricBounds="100 100 400 400" ItemTransform="1 0 0 1 0 0"/>
</Spread></idPkg:Spread>"#
                ),
            );
            put(
                &format!("Stories/Story_{story}.xml"),
                &format!(
                    r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Story xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Story Self="{story}"><ParagraphStyleRange><CharacterStyleRange><Content>Text of {story}</Content></CharacterStyleRange></ParagraphStyleRange></Story></idPkg:Story>"#
                ),
            );
        }
        zip.finish().unwrap();
    }
    buf
}

#[test]
fn a_progressive_load_answers_provisional_and_compose_next_makes_it_final() {
    let mut core = WorkerCore::new();
    let bytes = two_spread_idml();
    let loaded = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 1, "protocol": protocol(), "kind": "loadDocument",
            "payload": { "bytes": bytes, "firstPages": [0] }
        }),
    );
    assert_eq!(loaded["kind"], "documentLoaded", "{loaded}");
    assert_eq!(loaded["payload"]["provisional"], true);
    assert_eq!(loaded["payload"]["pageCount"], 2);
    assert_eq!(
        loaded["payload"]["composedPages"],
        serde_json::json!(["p1"])
    );
    // The page in view first: page 2, provisionally.
    let (step, effect) = roundtrip_with_effect(
        &mut core,
        &serde_json::json!({
            "seq": 2, "protocol": protocol(), "kind": "composeNext",
            "payload": { "priority": [1] }
        }),
    );
    assert_eq!(step["kind"], "compositionProgress", "{step}");
    assert_eq!(step["payload"]["pageIds"], serde_json::json!(["p2"]));
    assert_eq!(step["payload"]["composed"], 2);
    assert_eq!(step["payload"]["done"], false);
    assert!(matches!(effect, CacheEffect::InvalidatePages(ref p) if p == &vec![1]));
    // Nothing left in view: the whole document's build, final.
    let (last, effect) = roundtrip_with_effect(
        &mut core,
        &serde_json::json!({
            "seq": 3, "protocol": protocol(), "kind": "composeNext",
            "payload": { "priority": [] }
        }),
    );
    assert_eq!(last["payload"]["done"], true, "{last}");
    assert_eq!(last["payload"]["composed"], 2);
    assert_eq!(last["payload"]["pageCount"], 2);
    assert!(matches!(effect, CacheEffect::ClearAll));
    // A final document answers done at once, with every page, and drops
    // no cached scene.
    let (again, effect) = roundtrip_with_effect(
        &mut core,
        &serde_json::json!({
            "seq": 4, "protocol": protocol(), "kind": "composeNext",
            "payload": { "priority": [0] }
        }),
    );
    assert_eq!(again["payload"]["done"], true);
    assert_eq!(again["payload"]["pageIds"], last["payload"]["pageIds"]);
    assert_eq!(again["payload"]["pageStructureChanged"], false);
    assert!(matches!(effect, CacheEffect::None));
}

#[test]
fn a_load_without_first_pages_is_final() {
    let mut core = WorkerCore::new();
    let loaded = roundtrip(&mut core, &load_msg(1));
    assert_eq!(loaded["kind"], "documentLoaded");
    assert!(loaded["payload"].get("provisional").is_none());
}

// ---------------------------------------------------------------------
// Protocol 91 (engine ADR 1389) — revisions, provenance, cancel
// ---------------------------------------------------------------------

#[test]
fn edit_replies_carry_the_document_and_a_rising_revision() {
    let mut core = loaded_core();
    let insert = |seq: u64, text: &str| {
        serde_json::json!({
            "seq": seq, "protocol": protocol(), "kind": "mutate",
            "payload": { "op": "insertText", "args": { "storyId": "story1", "offset": 5, "text": text } }
        })
    };
    let first = roundtrip(&mut core, &insert(10, ","));
    assert_eq!(first["kind"], "mutationApplied", "{first}");
    assert_eq!(first["payload"]["docId"], "doc-1");
    let r1 = first["payload"]["revision"].as_u64().expect("a revision");
    let second = roundtrip(&mut core, &insert(11, "!"));
    let r2 = second["payload"]["revision"].as_u64().unwrap();
    assert!(r2 > r1, "{r1} then {r2}");
    // An undo is a change too: the revision moves on, never back.
    let undo = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 12, "protocol": protocol(), "kind": "undo" }),
    );
    assert_eq!(undo["kind"], "undoApplied", "{undo}");
    assert!(undo["payload"]["revision"].as_u64().unwrap() > r2);
    assert_eq!(undo["payload"]["docId"], "doc-1");
    // A script's reply says where it left the document.
    let script = execute_script(
        &mut core,
        "paged.insertText('story1', 0, 'A');",
        serde_json::Value::Null,
    );
    assert_eq!(script["kind"], "scriptResult", "{script}");
    assert_eq!(script["payload"]["docId"], "doc-1");
    assert!(script["payload"]["revision"].as_u64().unwrap() > r2);
}

/// Engine ADR 1399 — a host withholds `document.export`: the worker
/// refuses the PDF, IDML and SVG exports with the session's reason, and
/// saving the document stays open.
#[test]
fn a_session_without_document_export_is_refused_every_export_but_save() {
    let mut core = loaded_core();
    let reply = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 1, "protocol": protocol(), "kind": "setSessionPolicy",
            "payload": { "policy": { "role": "filler", "overrides": [["document.export", "deny"]] } }
        }),
    );
    assert_eq!(reply["kind"], "sessionPolicyApplied", "{reply}");
    let pdf = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 2, "protocol": protocol(), "kind": "exportPdfBegin",
            "payload": { "options": {} }
        }),
    );
    assert_eq!(pdf["kind"], "exportPdfFailed", "{pdf}");
    assert!(pdf["payload"]["error"]
        .as_str()
        .unwrap()
        .contains("document.export"));
    let idml = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 3, "protocol": protocol(), "kind": "exportIdml", "payload": {} }),
    );
    assert_eq!(idml["kind"], "exportIdmlFailed", "{idml}");
    let svg = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 4, "protocol": protocol(), "kind": "exportSvg",
            "payload": { "pageId": "p1" }
        }),
    );
    assert_eq!(svg["kind"], "exportSvgFailed", "{svg}");
    let saved = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 5, "protocol": protocol(), "kind": "exportPaged", "payload": {} }),
    );
    assert_ne!(saved["kind"], "exportPagedFailed", "{saved}");
    // The default filler may export.
    roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 6, "protocol": protocol(), "kind": "setSessionPolicy",
            "payload": { "policy": { "role": "filler" } }
        }),
    );
    let idml = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 7, "protocol": protocol(), "kind": "exportIdml", "payload": {} }),
    );
    assert_eq!(idml["kind"], "idmlExported", "{}", idml["kind"]);
}

#[test]
fn a_pdf_export_holds_for_the_revision_it_began_at_and_echoes_its_job() {
    let mut core = loaded_core();
    let begun = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 20, "protocol": protocol(), "kind": "exportPdfBegin",
            "payload": { "options": {}, "job": { "kind": "pdf", "standard": "pdfx4", "pageFrom": 1 } }
        }),
    );
    assert_eq!(begun["kind"], "exportPdfBegun", "{begun}");
    let session = begun["payload"]["session"].clone();
    let revision = begun["payload"]["revision"].as_u64().unwrap();
    assert_eq!(begun["payload"]["docId"], "doc-1");
    let edit = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 21, "protocol": protocol(), "kind": "mutate",
            "payload": { "op": "insertText", "args": { "storyId": "story1", "offset": 0, "text": "X" } }
        }),
    );
    assert!(edit["payload"]["revision"].as_u64().unwrap() > revision);
    for _ in 0..begun["payload"]["pageCount"].as_u64().unwrap() {
        roundtrip(
            &mut core,
            &serde_json::json!({ "seq": 22, "protocol": protocol(), "kind": "exportPdfPage", "payload": { "session": session } }),
        );
    }
    let done = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 23, "protocol": protocol(), "kind": "exportPdfFinish", "payload": { "session": session } }),
    );
    assert_eq!(done["kind"], "pdfExported");
    assert_eq!(done["payload"]["revision"].as_u64().unwrap(), revision);
    assert_eq!(
        done["payload"]["job"],
        serde_json::json!({ "kind": "pdf", "standard": "pdfx4", "pageFrom": 1 })
    );
}

#[test]
fn provenance_and_style_impact_answer_over_the_wire() {
    let mut core = loaded_core();
    let p = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 30, "protocol": protocol(), "kind": "requestProvenance",
            "payload": { "items": [ { "address": "storyRange:story1@0..5", "paths": ["characterFontSize"] } ] }
        }),
    );
    assert_eq!(p["kind"], "provenance", "{p}");
    assert_eq!(p["payload"]["docId"], "doc-1");
    let item = &p["payload"]["items"][0];
    assert_eq!(item["found"], true, "{item}");
    assert_eq!(item["facts"][0]["path"], "characterFontSize");
    let s = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 31, "protocol": protocol(), "kind": "requestStyleImpact",
            "payload": { "style": "style:paragraph/ParagraphStyle/$ID/NormalParagraphStyle", "ticket": 3 }
        }),
    );
    assert_eq!(s["kind"], "styleImpact", "{s}");
    assert_eq!(s["payload"]["ticket"], 3);
    assert_eq!(s["payload"]["docId"], "doc-1");
}

#[test]
fn cancel_load_closes_a_composing_document_and_leaves_a_final_one() {
    let mut core = WorkerCore::new();
    let loaded = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 1, "protocol": protocol(), "kind": "loadDocument",
            "payload": { "bytes": two_spread_idml(), "firstPages": [0] }
        }),
    );
    assert_eq!(loaded["payload"]["provisional"], true, "{loaded}");
    let step = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 2, "protocol": protocol(), "kind": "composeNext", "payload": { "priority": [1] } }),
    );
    assert_eq!(
        step["payload"]["docId"], loaded["payload"]["docId"],
        "{step}"
    );
    let (cancelled, effect) = roundtrip_with_effect(
        &mut core,
        &serde_json::json!({ "seq": 3, "protocol": protocol(), "kind": "cancelLoad" }),
    );
    assert_eq!(cancelled["kind"], "loadCancelled", "{cancelled}");
    assert_eq!(cancelled["payload"]["cancelled"], true);
    assert_eq!(cancelled["payload"]["docId"], "doc-1");
    assert!(matches!(effect, CacheEffect::ClearAll));
    // Nothing is left to compose: the host's loop stops on the refusal.
    let after = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 4, "protocol": protocol(), "kind": "composeNext", "payload": { "priority": [] } }),
    );
    assert_eq!(after["kind"], "mutationFailed", "{after}");
    // A final document is not a load in progress.
    let mut core = loaded_core();
    let kept = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 5, "protocol": protocol(), "kind": "cancelLoad" }),
    );
    assert_eq!(kept["payload"]["cancelled"], false, "{kept}");
    let still = roundtrip(
        &mut core,
        &serde_json::json!({ "seq": 6, "protocol": protocol(), "kind": "requestDocumentMeta" }),
    );
    assert_eq!(still["payload"]["meta"]["pageCount"], 1, "{still}");
}

#[test]
#[allow(non_snake_case)]
fn the_plate_view_and_the_ink_at_a_point_ride_the_wire__feat__editor_shell_panels_separations() {
    let mut core = loaded_core();
    // v92 (engine ADR 1391) — the view settings carry the plates and echo them.
    let applied = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 40, "protocol": protocol(), "kind": "setViewSettings",
            "payload": { "settings": { "mode": "preview", "plates": { "plates": ["magenta"], "mode": "gray" } } }
        }),
    );
    assert_eq!(applied["kind"], "viewSettingsApplied", "{applied}");
    assert_eq!(
        applied["payload"]["settings"]["plates"],
        serde_json::json!({ "plates": ["magenta"], "mode": "gray" })
    );
    // The inks at a point of a page: the plates it prints, none inked here.
    let at = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 41, "protocol": protocol(), "kind": "requestInkAt",
            "payload": { "pageId": "p1", "point": [50.0, 50.0] }
        }),
    );
    assert_eq!(at["kind"], "inkAt", "{at}");
    assert_eq!(at["payload"]["pageId"], "p1");
    assert_eq!(at["payload"]["totalPct"], 0.0);
    let none = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 42, "protocol": protocol(), "kind": "requestInkAt",
            "payload": { "pageId": "nope", "point": [0.0, 0.0] }
        }),
    );
    assert_eq!(none["kind"], "inkAt", "{none}");
    assert!(none["payload"].is_null(), "{none}");
    // A plate raster: the snapshot takes the same plates.
    let snap = roundtrip(
        &mut core,
        &serde_json::json!({
            "seq": 43, "protocol": protocol(), "kind": "requestSnapshot",
            "payload": { "pageId": "p1", "targetWidthPx": 0, "dpi": 9.0, "format": "rgba",
                         "plates": { "plates": ["cyan"] } }
        }),
    );
    assert_eq!(snap["kind"], "snapshotReady", "{}", snap["kind"]);
    let rgba = snap["payload"]["rgba"].as_array().expect("rgba");
    // The page's corner, outside its one text frame, is paper on the plate.
    assert!(
        rgba[..4].iter().all(|v| v.as_u64() == Some(255)),
        "paper is white on a plate"
    );
}
