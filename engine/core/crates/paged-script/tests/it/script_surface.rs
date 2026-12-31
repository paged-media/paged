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

//! Which of the engine's wire ops a `paged.*` script can name.
//!
//! The system has one capability catalog and several surfaces that are
//! meant to be projections of it, and until this file nothing anywhere
//! asserted that a given capability is REACHABLE from a given surface.
//! The catalog proves an op exists; the editor's `capability-matrix`
//! spec proves the wasm wire accepts it; nothing said whether a script
//! could ask for it by name.
//!
//! It could not, for 32 of the 117 when this file was written — the
//! whole of swatch, gradient and colour-group CRUD, six of the seven
//! pathfinder region verbs, both opacity-mask ops, text-on-a-path,
//! hyperlinks, anchored frames, z-order and every layer attribute. That
//! was not hypothetical: the editor's own automation layer carries an
//! `editor.mutate({op, args})` escape hatch whose comment says it exists
//! "for content authoring on engines whose `paged.*` Boa lacks the
//! authoring fns".
//!
//! Thirty-one of those are now named. What remains are the two that mean
//! something only inside a batch: `BindCreated` names an id the next op
//! mints, and `FormatInsertedText` (v93) finishes a paste. The distinction this file exists to keep is between a gap
//! someone can close and a property of the surface — and the list is
//! now entirely the second kind.
//!
//! A script was never BLOCKED on any of them: `paged.batch` deserialises
//! raw wire ops, and `wire_vocabulary.rs` proves every one of the 117
//! tags is accepted there. The gap was between naming a capability and
//! having to know the wire spelling to reach it — which is the
//! difference between a surface and a hole in one.

use std::collections::BTreeSet;

/// Wire ops no `paged.*` function names, each with why.
///
/// **This list may only SHRINK.** Bridging one means deleting its line
/// and lowering `BATCH_ONLY_COUNT` in the same commit. A new entry means
/// an op shipped without a script surface and without a decision.
const BATCH_ONLY: &[(&str, &str)] = &[
    ("BindCreated",
     "legal only as a BATCH CHILD by construction: it names an id the NEXT op in the same batch will mint, so a standalone `paged.bindCreated()` has nothing to bind and could not be given a meaning. The other thirty-one entries this list once held were gaps; this one is the shape of the surface."),
    ("FormatInsertedText",
     "the second half of a paste (engine ADR 1517): its `formatting` is what `ExportText` answered for a caret's or a drag's selection, which a script has none of, and it is refused unless the same text was inserted at the place just before, in the same batch. A script formats what it inserts with `paged.applyStyle` and `paged.set`."),
];

/// Pinned so the list cannot grow quietly.
const BATCH_ONLY_COUNT: usize = 2;

/// The ops the Boa bridge names in its own source. Derived, not listed:
/// the bridge emits `Mutation::X` at the site that implements the fn,
/// so the variant appearing there IS the evidence a fn reaches it.
fn ops_the_bridge_names() -> BTreeSet<String> {
    // The bridge's source: lib.rs, the modules it keeps the path
    // operations, the XML structure (engine ADR 1358) and the labels
    // (engine ADR 1343) in, and the set planner `paged.set` plans through
    // (engine ADR 1319; `paged_merge::set_plan`, re-exported as `plan`).
    let src = [
        include_str!("../../src/lib.rs"),
        include_str!("../../src/path_ops.rs"),
        include_str!("../../src/item_ops.rs"),
        include_str!("../../src/composite_ops.rs"),
        include_str!("../../src/composite_ops/structure.rs"),
        include_str!("../../src/vector_ops.rs"),
        include_str!("../../src/text_ops.rs"),
        include_str!("../../../paged-merge/src/set_plan.rs"),
        include_str!("../../src/xml.rs"),
        include_str!("../../src/labels.rs"),
        include_str!("../../src/provenance.rs"),
        include_str!("../../src/provenance/edits.rs"),
        include_str!("../../src/provenance/panel_gaps.rs"),
        include_str!("../../src/hyperlinks.rs"),
    ]
    .concat();
    let src = src.as_str();
    paged_wire::MUTATION_NAMES
        .iter()
        // The whole name: `Mutation::Set` must not be credited by
        // `Mutation::SetElementProperty` (ADR 132 added an op that is a
        // prefix of four others).
        .filter(|name| {
            let needle = format!("Mutation::{name}");
            src.match_indices(&needle).any(|(i, _)| {
                !src[i + needle.len()..]
                    .chars()
                    .next()
                    .is_some_and(|c| c.is_alphanumeric() || c == '_')
            })
        })
        .map(|name| (*name).to_string())
        .collect()
}

#[test]
fn every_wire_op_is_named_by_a_script_fn_or_says_why_not() {
    let named = ops_the_bridge_names();
    let batch_only: BTreeSet<String> = BATCH_ONLY.iter().map(|(op, _)| op.to_string()).collect();
    let all: BTreeSet<String> = paged_wire::MUTATION_NAMES
        .iter()
        .map(|n| (*n).to_string())
        .collect();

    assert!(
        all.len() > 100,
        "only {} ops in the roster — the population may only grow",
        all.len()
    );

    // An op the bridge does not name and this file does not excuse.
    let unclassified: Vec<&String> = all
        .difference(&named)
        .filter(|op| !batch_only.contains(*op))
        .collect();
    assert!(
        unclassified.is_empty(),
        "these wire ops have no `paged.*` fn and no recorded reason — bridge them \
         or add them to BATCH_ONLY with a sentence saying why: {unclassified:?}"
    );

    // The other direction: an excuse that has outlived its gap. This is
    // the half that rots — a fn gets written and the note stays.
    let stale: Vec<&String> = batch_only.intersection(&named).collect();
    assert!(
        stale.is_empty(),
        "these are listed as batch-only and the bridge now names them — delete the \
         lines and lower BATCH_ONLY_COUNT: {stale:?}"
    );

    // And an excuse for an op that does not exist.
    let phantom: Vec<&String> = batch_only.difference(&all).collect();
    assert!(
        phantom.is_empty(),
        "BATCH_ONLY names ops the engine does not have: {phantom:?}"
    );

    assert_eq!(
        batch_only.len(),
        BATCH_ONLY_COUNT,
        "the batch-only list may only shrink; bridging an op means deleting its \
         line and lowering BATCH_ONLY_COUNT in the same commit"
    );
    assert_eq!(
        named.len() + batch_only.len(),
        all.len(),
        "every op is named or excused, never both, never neither"
    );
}

/// An exemption costs a real sentence. A bare "TODO" tells the next
/// reader nothing about whether the gap is deliberate.
#[test]
fn every_reason_is_a_reason() {
    for (op, reason) in BATCH_ONLY {
        assert!(
            reason.len() >= 80,
            "{op}: say why in a sentence, got {reason:?}"
        );
        assert!(
            !reason.to_ascii_lowercase().contains("todo"),
            "{op}: a TODO is not a reason"
        );
    }
}

/// The bridge's own count, so the headline number in the module doc
/// cannot drift from the code without a failure.
#[test]
fn the_script_surface_reaches_all_operations_but_two() {
    // 144 of 145: v0.71.13 added insertFootnote and deleteFootnote (ADR
    // 163), deleteHyperlink and editHyperlink (ADR 164) and
    // updateTableOfContents (ADR 165); v72 generateIndex (ADR 168),
    // updateCrossReferences (ADR 169), insertNote, editNote, deleteNote and
    // convertNoteToText (ADR 172), and createBookmark, deleteBookmark,
    // renameBookmark and moveBookmark (ADR 173); v73 insertEndnote,
    // deleteEndnote and convertFootnoteToEndnote (ADR 174); v74
    // acceptTrackedChange and rejectTrackedChange (ADR 184), and
    // pasteElements (ADR 193); v76 createXmlTag, deleteXmlTag, tagItem,
    // untagItem, tagRange, untagRange and setXmlAttribute (engine ADR 1002);
    // v76 setStyleBasedOn, setListLevel, restartNumbering (engine ADR 1018)
    // and findReplace (engine ADR 1021); v76 updateFields, insertTextAnchor,
    // deleteTextAnchor, insertCrossReference, insertTableOfContents and
    // insertIndexMarker (engine ADR 1022); v77 placePage (engine ADR 1011);
    // v78 createSymbol, redefineSymbol, placeSymbolInstance,
    // breakSymbolLink and deleteSymbol (engine ADR 1039); v78 recordChange,
    // acceptChange, rejectChange (engine ADR 1040), insertComment,
    // replyComment, resolveComment, deleteComment and editComment (engine
    // ADR 1020); v78 setPageOverrides, overrideMasterItems and
    // insertItemHyperlink (engine ADR 1026), expandAppearance (engine ADR
    // 1042); setContentControlValue, toggleContentControl and
    // chooseContentControlItem (engine ADR 1052); insertCommentThread,
    // setCommentAnchor and setPerson (engine ADR 1055); setTheme,
    // setThemeColor and setThemeFonts (engine ADR 1056);
    // createThemeFromSwatches and setStyleThemeFont (engine ADR 1057);
    // v81 relinkImage (engine ADR 1308); v82 setFacingPages (engine ADR
    // 1312); v91 clearProperty and setTextDefaults (engine ADR 1389); v92
    // replaceFont, setBookmarkDestination, the six article edits,
    // anchorFrame and setStyleExportTag (engine ADR 1394); v93
    // removePicture, fitFrame, setHiddenTextView and duplicateSpread (engine
    // ADR 1397), setTargetEffectProperty, setGuideLocked and moveFrameToPage
    // (engine ADR 1398), applyFieldRemedy (engine ADR 1399),
    // releaseAnchoredFrame (engine ADR 1500) and splitPath (engine ADR 1506);
    // the five operations on a set of items (engine ADR 1528) and the twenty
    // composites (engine ADR 1529); repairConstraint (engine ADR 1533); the
    // ten of a slide deck (engine ADR 1580) and the five of a document's
    // structure (engine ADR 1581); the sixty drawing operations (engine
    // ADRs 1550 to 1561);
    // formatInsertedText (engine ADR 1517) has no fn.
    assert_eq!(ops_the_bridge_names().len(), 321);
    assert_eq!(paged_wire::MUTATION_NAMES.len(), 323);
}

/// The names the bridge actually installs, read out of `install_bridge`
/// itself. Every registration is one `.function(guarded(f),
/// js_string!("name"), n)` call, so the first string literal in each
/// `.function(` chunk IS the name — derived, never a second list.
fn functions_the_bridge_installs() -> BTreeSet<String> {
    let src = include_str!("../../src/lib.rs");
    let start = src
        .find("fn install_bridge")
        .expect("install_bridge moved or was renamed");
    let end = src[start..]
        .find("\n}\n")
        .map(|i| start + i)
        .expect("install_bridge has no end");
    let body = &src[start..end];

    // The two objects are built in order: everything before the `paged`
    // global registration belongs to `paged.`, everything after to
    // `console.`.
    let split = body
        .find("register_global_property(js_string!(\"paged\")")
        .expect("the paged global is registered by name");

    let mut out = BTreeSet::new();
    for (offset, chunk) in body.match_indices(".function(") {
        let rest = &body[offset..];
        let Some(open) = rest.find("js_string!(\"") else {
            continue;
        };
        let after = &rest[open + "js_string!(\"".len()..];
        let Some(close) = after.find('"') else {
            continue;
        };
        let name = &after[..close];
        let prefix = if offset < split { "paged" } else { "console" };
        out.insert(format!("{prefix}.{name}"));
        let _ = chunk;
    }
    // `documents::install_jobs` adds the data, preflight and snippet
    // functions (engine ADRs 1350-1352), `documents::install` the links and
    // fonts functions (engine ADRs 1330, 1331), `xml::install` the XML
    // structure's (engine ADRs 1002, 1358) and `labels::install` the
    // labels' (engine ADR 1343) and `provenance::install` the direct
    // editor's reads and writes (engine ADRs 1389, 1390, 1398), each from its own table:
    // `("name", function, length, …)`.
    let documents = include_str!("../../src/documents.rs");
    let xml = include_str!("../../src/xml.rs");
    let labels = include_str!("../../src/labels.rs");
    let provenance = include_str!("../../src/provenance.rs");
    let lookups = include_str!("../../src/provenance/lookups.rs");
    let edits = include_str!("../../src/provenance/edits.rs");
    let panel_gaps = include_str!("../../src/provenance/panel_gaps.rs");
    let items = include_str!("../../src/item_ops.rs");
    let composites = include_str!("../../src/composite_ops.rs");
    let structure = include_str!("../../src/composite_ops/structure.rs");
    let drawing = include_str!("../../src/vector_ops.rs");
    for (docs, anchor) in [
        (documents, "pub(crate) fn install_jobs("),
        (documents, "pub(crate) fn install("),
        (xml, "pub(crate) fn install("),
        (labels, "pub(super) fn install("),
        (provenance, "pub(crate) fn install("),
        (lookups, "pub(super) fn functions("),
        (edits, "pub(super) fn functions("),
        (panel_gaps, "pub(super) fn functions("),
        (items, "pub(crate) fn functions("),
        (composites, "pub(crate) fn functions("),
        (structure, "pub(crate) fn functions("),
        (drawing, "pub(crate) fn functions("),
    ] {
        let at = docs
            .find(anchor)
            .unwrap_or_else(|| panic!("{anchor} moved or was renamed"));
        let table = &docs[at..at + docs[at..].find("\n}\n").expect("install has no end")];
        // A long entry has its name on the line after its parenthesis.
        for (i, _) in table.match_indices('(') {
            let starts_an_entry = table[..i].ends_with([' ', '\n', '[']);
            let name = table[i + 1..]
                .trim_start()
                .strip_prefix('"')
                .and_then(|rest| rest.split('"').next());
            if let Some(name) = name.filter(|_| starts_an_entry) {
                out.insert(format!("paged.{name}"));
            }
        }
    }
    out
}

/// The catalog is the CONTRACT every generated consumer reads — the docs
/// site's scripting pages, plugin-sdk's vendored copy, the completeness
/// gate's `paged.*` roster. It carried a hand-written list of host
/// functions with nothing comparing it to the bridge, which is a fourth
/// vocabulary of the kind this campaign has been collapsing: the day
/// thirty-one fns were added it would have gone on advertising the old
/// hundred and nine, and every one of those consumers would have been
/// wrong together.
#[test]
fn the_catalog_names_exactly_the_functions_the_bridge_installs() {
    let installed = functions_the_bridge_installs();
    let catalogued: BTreeSet<String> = paged_introspect::api_catalog()
        .host_functions
        .iter()
        .map(|f| f.name.to_string())
        .collect();

    assert!(
        installed.len() > 100,
        "only {} functions extracted from install_bridge — the extractor is broken, \
         not the bridge",
        installed.len()
    );

    let missing: Vec<&String> = installed.difference(&catalogued).collect();
    assert!(
        missing.is_empty(),
        "installed but not in the catalog — a script can call these and no generated \
         consumer knows they exist: {missing:?}"
    );

    let phantom: Vec<&String> = catalogued.difference(&installed).collect();
    assert!(
        phantom.is_empty(),
        "advertised by the catalog and not installed — a documented call that throws: \
         {phantom:?}"
    );
}

/// The catalog PUBLISHES an id grammar — one worked example per address
/// kind, generated from `paged_wire::Address` (ADR 131), which
/// docs.paged.media prints and a plugin author copies. Every example must
/// parse, print back byte-identically, and — where it names an element
/// without needing a document — survive the `ElementId` round trip a
/// caller does when it hands the id back to `paged.set` / `paged.inspect`.
#[test]
fn every_published_id_form_actually_parses() {
    use paged_wire::{Address, ElementId};

    let grammar = paged_introspect::api_catalog().id_grammar;
    assert!(
        grammar.len() >= paged_wire::AddressKind::ALL.len(),
        "the id grammar came back with {} forms — it is generated from the \
         address kinds and must cover all of them",
        grammar.len()
    );
    for form in grammar {
        let parsed = Address::parse(form.example).unwrap_or_else(|e| {
            panic!(
                "the catalog publishes {:?} as an example of {:?}, and the parser \
                 rejects it: {e}",
                form.example, form.form
            )
        });
        assert_eq!(
            parsed.to_string(),
            form.example,
            "{:?} is not canonical",
            form.example
        );
        if let Some(id) = parsed.to_element_id() {
            assert_eq!(
                id.to_address().as_deref().and_then(ElementId::parse),
                Some(id.clone()),
                "{:?} does not round-trip as an element id",
                form.example
            );
        }
    }
}
