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

//! Which of the engine's 62 message kinds this CLI can reach.
//!
//! The second column of the capability × surface matrix, after
//! `paged-script`'s. The CLI began at **11 of 62** kinds and one
//! `Mutate` of its own. That number was a survey finding; here it is a
//! gate, with a sentence on every kind it does not send.
//!
//! The distinction the reasons are for: "a command line has no pointer"
//! is a property of the surface and will never change, while "a
//! diagnostic read with no subcommand yet" is work someone can do. Both
//! were the same silence before this file — a kind the CLI never named,
//! for reasons nobody had written down. Twenty-one of the second kind
//! are now closed (`paged read`, `paged parts`, and `ExecuteScript`,
//! whose budget became a wire parameter at v63 instead of a reason to
//! reach past the dispatcher), taking this to **32 of 62** (33 of 63 with v65's
//! `paged read style-properties`, 34 of 64 with v66's `paged read
//! text-outlines`, 35 of 65 with v66's `paged parts delete`, 37 of 67 with v67's `paged
//! read snap-point`, whose `--grid` sends `SetSnapSettings` first, 38 of 68
//! with the object model's `paged query` → `RequestQuery`, 39 of 69 with
//! v71's `paged get` → `RequestGet`, 39 of 70 once v71's script host
//! bridge added `HostObjectsResult`, which only a host with an object
//! registry sends; 40 of 71 with ADR 193's `paged read snippet` →
//! `ExportElements`; 42 of 73 with `paged template`, which sends
//! `SetSessionPolicy` and `SetTemplateFields`; 42 of 75 with v76's two
//! template-ingest kinds, which the Node CLI sends; 42 of 76 with ADR
//! 1004's `AmendMutation`, which only a live session sends; 42 of 77 with
//! ADR 1021's `RequestFindText`, the editor's results list; 42 of 83 with
//! v77's six undo-timeline kinds, engine ADR 1030, which only a live session sends; 42 of 85
//! with v77's two SVG kinds, engine ADR 1031, which the CLI has no subcommand for yet; 42 of 86
//! with v77's `SetViewSettings`, which only a live canvas has a use for); 43
//! of 86 once `paged place` and `paged script` import SVG through
//! `RequestSvgImport`; 44 of 87 with engine ADR 1099's
//! `RequestPsdLayersPlace`, which `paged place --layers` sends; 44 of 91
//! with v80's press, edit scope and coalesced writes (engine ADRs 1301,
//! 1303, 1304), which only a live canvas has a use for; 44 of 93 with
//! v81's hidden characters and frame baseline grids (engine ADR 1306),
//! editing aids a screen draws; 44 of 96 with v82's X-Ray, line evidence
//! and dry run (engine ADRs 1309, 1310), the editor's inspectors and
//! previews; 44 of 97 with v84's `ComposeNext` (engine ADR 1314), the steps
//! of a progressive load in a live canvas; 47 of 100 with v91's provenance,
//! style impact and `CancelLoad` (engine ADR 1389), `paged read provenance`,
//! `paged read style-impact` and `paged read explain` closing three, the
//! cancel of a load the CLI never makes progressive excused; 51 of 104 with
//! v92's `RequestPackagePlan` (engine ADR 1392), which `paged package` sends,
//! its lookups and page-delete consequences (engine ADR 1390), `paged read
//! lookup` and `paged read page-delete-consequences`, and `RequestInkAt`
//! (engine ADR 1391), `paged read ink-at`; 51 of 107 with v93's
//! documents of one worker (engine ADR 1396): close, activate and list,
//! which the CLI's `DocumentHost` does with a session per document; 51 of
//! 110 with v93's `ExportText` (engine ADR 1517), the copy of what a caret
//! selected, and the step withdrawn and the history started of engine ADR
//! 1030; what remains is almost entirely the first kind.
//!
//! **What this gate cannot see.** It counts message KINDS, and
//! `Mutate` has been one of them since the colour-profile activation in
//! the host's open (`paged-host`). So a subcommand that reaches a
//! mutation the CLI could not express before — `paged place` and
//! `ReplaceImageBytes`, added
//! 2026-09-11 — moves nothing here. The second axis (which of the 117
//! mutation ops each surface can send) is the capability matrix's, not
//! this file's; a reader who wants "can the CLI place an image" must
//! ask there.
//!
//! **Why there is no `paged wire <json>`.** It would reach every
//! remaining kind at a stroke, and it would be a second general door:
//! `paged session` already speaks the whole protocol, one message per
//! line, from the same `WorkerCore::dispatch`. A typed subcommand earns
//! its place by being the ergonomic form of a question worth asking; a
//! raw-JSON escape hatch beside a raw-JSON session is duplication, and
//! it would also not move this gate, which counts the kinds the CLI's
//! own source NAMES.
//!
//! `paged invoke <doc> <op> [args]` (v71) is not that door. It sends one
//! kind (`Mutate`) and moves nothing here; what it closes is the SECOND
//! axis: every operation in the catalog is a verb (`paged ops` lists
//! them), where before this 86 of them were reachable only from a
//! script. The op must be one the catalog lists, and its arguments are
//! checked by the op's own type. `every_catalog_op_is_a_cli_verb` below
//! holds that axis total.
//!
//! The population is the deserializer's, not a list kept here: serde
//! names every `kind` it accepts in its "unknown variant" message, so a
//! kind added to the engine appears here on the next run whether or not
//! anyone remembered this file.

use std::collections::BTreeSet;

/// Message kinds the CLI does not send, each with why.
///
/// **This list may only SHRINK.** Reaching one means deleting its line
/// and lowering `UNREACHED_COUNT` in the same commit.
const UNREACHED: &[(&str, &str)] = &[
    ("BeginGesture",
     "interaction: a command line has no pointer and no caret, and these answer a live canvas's questions about where one is"),
    ("UpdateGesture",
     "interaction: a command line has no pointer and no caret, and these answer a live canvas's questions about where one is"),
    ("CommitGesture",
     "interaction: a command line has no pointer and no caret, and these answer a live canvas's questions about where one is"),
    ("CancelGesture",
     "interaction: a command line has no pointer and no caret, and these answer a live canvas's questions about where one is"),
    ("HitTest",
     "interaction: a command line has no pointer and no caret, and these answer a live canvas's questions about where one is"),
    ("SetSelection",
     "interaction: a command line has no pointer and no caret, and these answer a live canvas's questions about where one is"),
    ("SetElementSelection",
     "interaction: a command line has no pointer and no caret, and these answer a live canvas's questions about where one is"),
    ("RequestMarqueeHits",
     "interaction: a command line has no pointer and no caret, and these answer a live canvas's questions about where one is"),
    ("RequestSelectionGeometry",
     "interaction: a command line has no pointer and no caret, and these answer a live canvas's questions about where one is"),
    ("RequestCaretGeometry",
     "interaction: a command line has no pointer and no caret, and these answer a live canvas's questions about where one is"),
    ("RequestCaretNav",
     "interaction: a command line has no pointer and no caret, and these answer a live canvas's questions about where one is"),
    ("RequestLineBounds",
     "interaction: a command line has no pointer and no caret, and these answer a live canvas's questions about where one is"),
    ("ExportText",
     "interaction: a copy of the text a caret or a drag selected; `paged read story-content` reads a story whole"),
    ("RequestWordBounds",
     "interaction: a command line has no pointer and no caret, and these answer a live canvas's questions about where one is"),
    ("RequestParagraphBounds",
     "interaction: a command line has no pointer and no caret, and these answer a live canvas's questions about where one is"),
    ("RequestNearestPathPoint",
     "interaction: a command line has no pointer and no caret, and these answer a live canvas's questions about where one is"),
    ("RequestDocumentMeta",
     "answered through a different door: `paged inspect` and the NDJSON `inspect` read these off `Session::model`, which is the sanctioned path for a pure read with no state to consume"),
    ("RequestSceneTree",
     "answered through a different door: `paged inspect` and the NDJSON `inspect` read these off `Session::model`, which is the sanctioned path for a pure read with no state to consume"),
    ("RequestPage",
     "answered through a different door: `paged inspect` and the NDJSON `inspect` read these off `Session::model`, which is the sanctioned path for a pure read with no state to consume"),
    ("Undo",
     "reachable inside a script through `paged.undo` / `paged.redo`; there is no CLI verb, because a subcommand is one process and has nothing to undo across invocations"),
    ("Redo",
     "reachable inside a script through `paged.undo` / `paged.redo`; there is no CLI verb, because a subcommand is one process and has nothing to undo across invocations"),
    ("SubmitSceneLayer",
     "plugin-host lanes: scene layers, pixel layers and image resources are submitted by a bundle, and the CLI has no bundle host to submit them"),
    ("ClearSceneLayer",
     "plugin-host lanes: scene layers, pixel layers and image resources are submitted by a bundle, and the CLI has no bundle host to submit them"),
    ("SubmitPixelLayer",
     "plugin-host lanes: scene layers, pixel layers and image resources are submitted by a bundle, and the CLI has no bundle host to submit them"),
    ("ClearPixelLayer",
     "plugin-host lanes: scene layers, pixel layers and image resources are submitted by a bundle, and the CLI has no bundle host to submit them"),
    ("ClaimImageResource",
     "plugin-host lanes: scene layers, pixel layers and image resources are submitted by a bundle, and the CLI has no bundle host to submit them"),
    ("ReleaseImageResource",
     "plugin-host lanes: scene layers, pixel layers and image resources are submitted by a bundle, and the CLI has no bundle host to submit them"),
    ("SubmitResourceTiles",
     "plugin-host lanes: scene layers, pixel layers and image resources are submitted by a bundle, and the CLI has no bundle host to submit them"),
    ("Hello",
     "the worker shell's handshake; the NDJSON session emits its own ready line carrying the same protocol number, so there is no second one to send"),
    ("ExportPdfCancel",
     "only an interactive export dialog cancels a PDF mid-run; a subcommand either finishes or exits"),
    ("ClearFontRegistry",
     "no CLI verb: every subcommand builds a fresh `Session`, so a new process IS the reset this kind performs"),
    ("HostObjectsResult",
     "the answer half of the ADR 323 script host bridge: only a host with an object registry (the editor, the SDK's headless host, the Node CLI) can answer for plugin objects; the Rust CLI sends `executeScript` without `hostObjects`, so its scripts never suspend and a `plugin:` address throws noHost"),
    ("RequestDerivedTemplateFields",
     "the Node CLI's `paged-node template ingest` sends these through the same worker core; the Rust CLI's `paged template` has no ingest yet"),
    ("OpenAsTemplate",
     "the Node CLI's `paged-node template ingest` sends these through the same worker core; the Rust CLI's `paged template` has no ingest yet"),
    ("AmendMutation",
     "a follow-up write joins the undo step of the edit that provoked it (engine ADR 1004): a module's reaction inside a live session; a subcommand is one write and exits, so no later write has an edit to join"),
    ("RequestFindText",
     "the Find & Replace results list (engine ADR 1021) is the editor's and scripts' (`paged.find`); the Rust CLI has no find verb yet, and replacing goes through `findReplace`, which `paged invoke` already reaches"),
    ("LabelStep",
     "the History panel's timeline (engine ADR 1030): it names, reads and moves through a live session's undo steps; a subcommand is one write and exits, so it has no timeline to read or move"),
    ("RequestUndoLog",
     "the History panel's timeline (engine ADR 1030): it names, reads and moves through a live session's undo steps; a subcommand is one write and exits, so it has no timeline to read or move"),
    ("UndoTo",
     "the History panel's timeline (engine ADR 1030): it names, reads and moves through a live session's undo steps; a subcommand is one write and exits, so it has no timeline to read or move"),
    ("RedoTo",
     "the History panel's timeline (engine ADR 1030): it names, reads and moves through a live session's undo steps; a subcommand is one write and exits, so it has no timeline to read or move"),
    ("WithdrawStep",
     "taking back the half of an action that was refused part way (engine ADR 1030) needs a live session with a step to take back; a subcommand is one write, refused whole, and exits"),
    ("StartHistory",
     "the maker of a document empties its undo list (engine ADR 1030): the application API's `create_document` does; a document a subcommand makes is a file, which holds no undo list"),
    ("RestoreTo",
     "the History panel's timeline (engine ADR 1030): it names, reads and moves through a live session's undo steps; a subcommand is one write and exits, so it has no timeline to read or move"),
    ("SetHistoryDepth",
     "the History panel's timeline (engine ADR 1030): it names, reads and moves through a live session's undo steps; a subcommand is one write and exits, so it has no timeline to read or move"),
    ("ExportSvg",
     "the SVG door's write half (engine ADR 1031): `document.exportSvg@1` of a live session and the editor's File menu; the CLI has no `paged export svg` subcommand yet, so it never writes a page as SVG (its import half is `paged place`'s)"),
    ("BeginGestureAt",
     "interaction: a command line has no pointer and no caret, and these answer a live canvas's questions about where one is"),
    ("RequestScopeContains",
     "interaction: the edit scope (engine ADR 1301) guards what a press inside an entered edit context may select on a live canvas; a subcommand selects nothing, and addresses its items by id"),
    ("MutateCoalesced",
     "a run of writes that is one undo step (engine ADR 1304) is an inspector scrub in a live session; a subcommand is one write and exits, so no later write has a run to join"),
    ("EndCoalesce",
     "a run of writes that is one undo step (engine ADR 1304) is an inspector scrub in a live session; a subcommand is one write and exits, so no later write has a run to join"),
    ("RequestLineEvidence",
     "the Typography Debugger's line evidence and its preview (engine ADR 1310) serve the editor's panel and canvas view; the CLI has no subcommand that reports a story's composed lines yet"),
    ("RequestPreview",
     "the dry run of a write (engine ADR 1310) shows a live canvas's user what a button would do before it is pressed; a subcommand makes the write or does not, and has no one to show a preview to"),
    ("SetViewSettings",
     "the screen's view mode (editor ADR 287) changes only how a live canvas draws: every render the CLI makes is an export, a snapshot or a separation, which draw the document as built and never see a view"),
    ("RequestHiddenCharacters",
     "an editing aid (engine ADR 1306): where a live canvas draws the marks of its text's invisibles over the pages in view; the CLI draws no screen, and its renders are exports, which never carry them"),
    ("RequestFrameBaselineGrids",
     "an editing aid (engine ADR 1306): the frames' own baseline grids a live canvas draws over its pages; the CLI draws no screen, and `paged describe` already reads a frame's text frame options"),
    ("ComposeNext",
     "a step of a progressive load (engine ADR 1314): a live canvas composes the pages in view first and the rest after; the CLI loads a document whole (no `firstPages`), so it is never provisional"),
    ("CancelLoad",
     "cancelling a progressive load (engine ADR 1389) stops a live canvas composing a document its user gave up on; the CLI loads a document whole (no `firstPages`), so no load of it is ever in progress to cancel"),
    ("CloseDocument",
     "closing one of the documents a live editor's worker holds (engine ADR 1396); the CLI holds each document in a session of its own (`paged-host`'s `DocumentHost`, ADR 1319) and closes it by ending that session"),
    ("ActivateDocument",
     "the active document of a worker that holds several (engine ADR 1396) is the one a live canvas shows and its pointer moves; the CLI names its document on every call and has no screen to show one on"),
    ("RequestDocuments",
     "the documents a worker holds (engine ADR 1396) restore a live editor's tabs after a restart; the CLI's `DocumentHost` keeps its own table of open documents, a session each, and never asks a worker for one"),
];

/// Pinned so the list cannot grow quietly.
const UNREACHED_COUNT: usize = 59;

/// Every `kind` the wire accepts, read out of serde's own error rather
/// than kept as a list here — the same trick `wire_vocabulary.rs` uses
/// for the op tags, and for the same reason: a roster maintained beside
/// the thing it describes is a roster that drifts from it.
fn every_kind() -> BTreeSet<String> {
    let err = serde_json::from_str::<paged_canvas::channel::MainToWorkerKind>(
        r#"{"kind":"__not_a_kind__"}"#,
    )
    .expect_err("an unknown kind must not deserialize")
    .to_string();
    let list = err
        .split_once("expected one of ")
        .expect("serde names the kinds it expects")
        .1;
    let mut out = BTreeSet::new();
    let mut rest = list;
    while let Some(open) = rest.find('`') {
        let after = &rest[open + 1..];
        let Some(close) = after.find('`') else { break };
        out.insert(after[..close].to_string());
        rest = &after[close + 1..];
    }
    out
}

/// PascalCase → the camelCase tag serde writes, so the source scan and
/// the deserializer's vocabulary can be compared at all.
fn tag(name: &str) -> String {
    let mut c = name.chars();
    match c.next() {
        Some(f) => f.to_lowercase().collect::<String>() + c.as_str(),
        None => String::new(),
    }
}

/// The kinds this crate sends, derived from its own source and the
/// application host's it drives documents through (`paged-host`, engine
/// ADR 1317): a `MainToWorkerKind::X` in either `src/` is the evidence
/// that some subcommand can ask for X.
fn kinds_the_cli_sends() -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let files = [root.join("src"), root.join("../paged-host/src")]
        .into_iter()
        .flat_map(|dir| std::fs::read_dir(dir).expect("read src/"));
    for entry in files {
        let path = entry.expect("dir entry").path();
        if path.extension().and_then(|e| e.to_str()) != Some("rs") {
            continue;
        }
        let src = std::fs::read_to_string(&path).expect("read source");
        for (idx, _) in src.match_indices("MainToWorkerKind::") {
            let rest = &src[idx + "MainToWorkerKind::".len()..];
            let name: String = rest.chars().take_while(|c| c.is_alphanumeric()).collect();
            if !name.is_empty() {
                out.insert(tag(&name));
            }
        }
    }
    out
}

#[test]
fn every_message_kind_is_reached_or_says_why_not() {
    let all = every_kind();
    let sent = kinds_the_cli_sends();
    let excused: BTreeSet<String> = UNREACHED.iter().map(|(k, _)| tag(k)).collect();

    assert!(
        all.len() > 50,
        "only {} kinds parsed out of serde's message — the reader lost its footing",
        all.len()
    );
    assert!(
        !sent.is_empty(),
        "the source scan found no `MainToWorkerKind::` at all, which cannot be right"
    );

    let phantom: Vec<&String> = sent.difference(&all).collect();
    assert!(
        phantom.is_empty(),
        "the CLI names kinds the wire does not accept: {phantom:?}"
    );

    let unclassified: Vec<&String> = all
        .difference(&sent)
        .filter(|k| !excused.contains(*k))
        .collect();
    assert!(
        unclassified.is_empty(),
        "these message kinds are unreachable from the CLI with no recorded reason — \
         add a subcommand, or add them to UNREACHED with a sentence: {unclassified:?}"
    );

    // The half that rots: a reason kept after the gap was closed.
    let stale: Vec<&String> = excused.intersection(&sent).collect();
    assert!(
        stale.is_empty(),
        "these are excused and the CLI now sends them — delete the lines and lower \
         UNREACHED_COUNT: {stale:?}"
    );

    let unknown: Vec<&String> = excused.difference(&all).collect();
    assert!(
        unknown.is_empty(),
        "UNREACHED names kinds the wire does not have: {unknown:?}"
    );

    assert_eq!(
        excused.len(),
        UNREACHED_COUNT,
        "the unreached list may only shrink"
    );
    assert_eq!(
        sent.len() + excused.len(),
        all.len(),
        "every kind is reached or excused, never both, never neither"
    );
}

#[test]
fn every_reason_is_a_reason() {
    for (kind, reason) in UNREACHED {
        assert!(
            reason.len() >= 80,
            "{kind}: say why in a sentence, got {reason:?}"
        );
        assert!(
            !reason.to_ascii_lowercase().contains("todo"),
            "{kind}: a TODO is not a reason"
        );
    }
}

/// The headline in the module doc, pinned against the code.
#[test]
fn the_cli_reaches_51_of_110() {
    assert_eq!(kinds_the_cli_sends().len(), 51);
    assert_eq!(every_kind().len(), 110);
}

/// The second axis, started (ADR 132): the CLI's own source names
/// `Mutation::Set`, so ANY property of any object the catalog's
/// `propertySchemas` lists is one subcommand away (`paged set` / `paged
/// get`) — instead of one verb per op. Per-op counting for the other
/// 127 is the capability matrix's (cockpit), not this file's.
#[test]
fn the_cli_sends_the_generic_set() {
    let src = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/object.rs"),
    )
    .expect("read src/object.rs");
    assert!(
        src.contains("Mutation::Set {"),
        "`paged set` must send `Mutation::Set`, the one door to every property"
    );
}

/// The second axis, closed (v71): every catalog operation is a CLI verb
/// through `paged invoke`, or excused in `paged_cli::invoke::NOT_INVOKABLE`
/// with a sentence. The vocabulary is the catalog's, so an op added to
/// the engine is a verb (and a `possibleValues` entry in `cli.json`)
/// without touching the CLI.
#[test]
fn every_catalog_op_is_a_cli_verb() {
    let ops = paged_introspect::catalog::api_catalog().operations;
    let verbs = paged_cli::invoke::invokable();
    let missing: Vec<&String> = ops
        .iter()
        .filter(|op| {
            !verbs.contains(&op.as_str()) && paged_cli::invoke::not_invokable(op).is_none()
        })
        .collect();
    assert!(
        missing.is_empty(),
        "ops with no CLI verb and no reason: {missing:?}"
    );
    // The generated reference lists the same vocabulary.
    let surface = paged_cli::cli::surface();
    let invoke = surface["commands"]
        .as_array()
        .and_then(|c| c.iter().find(|c| c["name"] == "invoke"))
        .expect("`invoke` is a command");
    let listed = invoke["args"]
        .as_array()
        .and_then(|a| a.iter().find(|a| a["name"] == "op"))
        .and_then(|a| a["possibleValues"].as_array())
        .map(Vec::len)
        .unwrap_or(0);
    assert_eq!(listed, verbs.len(), "cli.json lists every invokable op");
    assert_eq!(verbs.len() + 1, ops.len(), "only bindCreated is excused");
}
