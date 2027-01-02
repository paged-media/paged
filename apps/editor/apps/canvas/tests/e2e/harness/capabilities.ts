/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// E2E op suite — the CHECKED-IN capability table: engine support
// for every wire Mutation op, as established EMPIRICALLY by the
// probe in capability-matrix.spec.ts. The spec asserts the current
// engine classification matches this table — support changing in
// EITHER direction fails CI with instructions to update the table
// (and add/upgrade the real domain test).
//
// Statuses:
//   supported   — op applies, model changes, undo restores
//   unsupported — op rejected (the note carries the error kind)
//
// Seeded from the capture run on 2026-06-05 (E2E_CAPS=capture);
// re-captured 2026-06-06 against protocol v28 (the W0/W1 wave:
// applyStyle/insertField/linkFrames/unlinkFrames went live, plus
// insertTextFrame/insertOval, guide CRUD, masters/sections ops and
// conditional-text ops), then again 2026-06-06 against protocol v30
// (W3.A2: the 6 table ops — setRowHeight/setColumnWidth/insertTableRow
// /deleteTableRow/insertTableColumn/deleteTableColumn, probed against
// the tables fixture's first cell — plus the 3 kernel path ops
// outlineStroke/offsetPath/simplifyPath), then 2026-06-07 against
// protocol v34 (createGroup/dissolveGroup, setPluginMetadata), then
// again 2026-06-07 against protocol v35 (W2.11 tables v2: the
// header/footer row ops insertHeaderRow/removeHeaderRow/insertFooterRow
// /removeFooterRow + setCellSpan, probed against the tables fixture's
// first cell), then 2026-06-07 (W2.10: the W1.22 NumberingList CRUD ops
// createNumberingList/editNumberingList/deleteNumberingList — the
// Bullets & Numbering list-definition surface — probed on the `text`
// fixture). Update via the same run when core lands new ops.
//
// 2026-08-09: RE-CAPTURED at protocol v61 (engine `canvas-wasm@0.61.1`).
// Every op listed below still classifies as recorded — the probe passed
// unchanged. But the recapture surfaced something the probe structurally
// cannot: this table had drifted TWENTY-ONE protocol versions without a
// red run, because the probe validates the ops the table LISTS and
// nothing iterates the engine's own set. The header above said "v40"
// while core was at 61; the table carried 94 ops, the engine declares
// 117.
//
// The 23 it had never heard of include `insertHyperlink` and
// `insertAnchoredFrame` — doors the plugin-doc campaign built and
// shipped — plus the seven `pathfinder*` region verbs, both opacity-mask
// ops, and text-on-a-path. They are now named in KNOWN_UNCLASSIFIED in
// capability-matrix.spec.ts, guarded by AC-E2E-CAPS-COVER as a
// shrink-only ratchet: a NEW engine op fails immediately, and an entry
// that gets classified must leave the list.
//
// Why they are not classified here: a probe needs real args, and a probe
// built on guessed args reports "unsupported" when the guess is wrong
// rather than when the engine lacks the op. This table is where
// paged-media/state's completeness-check.mjs gets its wire-op list, so
// false evidence here propagates straight into the capability registry —
// worse than the gap it would paper over.
//
// 2026-06-12: re-captured at protocol v40, closing the v36–v40 gap the
// audit flagged (02 E5'). Added `setGroupTransform` — the group-transform
// write that landed beside createGroup/dissolveGroup — and probed it
// against the 0.40.0 engine (transforms a scratch group built from two
// frames, modeled on the dissolveGroup probe). NOTE: the audit also named
// `insertTable`; the 0.40.0 wire union had NO standalone insertTable
// Mutation (table creation rode a NodeSpec through an insert op, and the
// engine rejected a bare `insertTable`, probe-verified) — HISTORY as of
// the v62 re-capture below: the CURRENT wire ships `insertTable` as a
// standalone story-addressed op (the showcase's 11-tables page builds on
// it), and it is classified in the table.
// The path-segment discriminants moveTo/lineTo/cubicTo/close are
// `ScenePathSeg` kinds (the C-1 scene-layer payload), NOT Mutation ops,
// so they are correctly absent. The table's op universe == the published
// Mutation union, which `state/scripts/completeness-check.mjs` derives
// its wire-op set from (CAPS_FILE).
//
// 2026-08-26: the 94→117 drift CLOSED at protocol v62. All 23 ops the
// AC-E2E-CAPS-COVER ratchet named in KNOWN_UNCLASSIFIED got real-args
// probes (shapes sourced from the generated .d.ts, core's wire tests —
// opacity_mask_and_text_path / planar_regions / reorder / place_image /
// placeholder / batch_composition — and the shipping consumers in
// plugin-draw / plugin-doc / the showcase) and are classified below;
// KNOWN_UNCLASSIFIED is empty.
//
// 2026-10-05: the pin moved 0.64 → 0.66 in one step (protocol 65 and
// 66). AC-E2E-CAPS-COVER named the two new Mutation ops,
// `duplicateElements` (v65) and `deleteTable` (v66); both got real-args
// probes and classify `supported` on canvas-wasm 0.66.0. (v66's
// `deletePagedPart` is a worker message beside write/read/listPagedParts,
// not a Mutation op, so it is correctly absent here.)
//
// 2026-10-06: the pin moved to canvas-wasm 0.70.0 (protocol 70).
// AC-E2E-CAPS-COVER named seven new Mutation ops — movePage,
// setPageMetadata, setDocumentMetadata, createMaster, deleteMaster,
// renameMaster, onMaster. All got real-args probes (shapes from the .d.ts
// and core's master_crud / on_master / page_metadata tests) and classify
// `supported`; none has an editor UI yet, which each note says.
//
// 2026-10-11: the pin moved to canvas-wasm 0.71.1 (protocol 71).
// AC-E2E-CAPS-COVER named three new Mutation ops — set,
// createTextVariable, deleteTextVariable — each probed with real args.
//
// 2026-10-23: protocol 76 (engine ADR 1002) named seven new Mutation ops —
// createXmlTag, deleteXmlTag, tagItem, untagItem, tagRange, untagRange,
// setXmlAttribute — each probed with real args on the `text` fixture as the
// template's author (tagging is an author's write).
//
// 2026-10-25: protocol 77 (engine ADR 1011) named one new Mutation op —
// placePage — probed with real args on the geometry fixture.
//
// 2026-10-17: the pin moved to canvas-wasm 0.71.13 (additive on protocol
// 71). AC-E2E-CAPS-COVER named five new Mutation ops from core's v73 wire
// (ADRs 163–165): insertFootnote, deleteFootnote, deleteHyperlink,
// editHyperlink, updateTableOfContents. Each got a real-args probe: the
// footnote and hyperlink ops on the `text` fixture (the delete / edit
// probes make their own scratch note or link and read its id off the
// footnotes / hyperlinks collection), the TOC update on sample.idml's TOC
// story. None has an editor UI of its own yet.
//
// 2026-10-17: the pin moved to canvas-wasm 0.72.0 (protocol 72).
// AC-E2E-CAPS-COVER named ten new Mutation ops (core ADRs 168, 169, 172,
// 173): generateIndex, updateCrossReferences, insertNote, editNote,
// deleteNote, convertNoteToText, createBookmark, renameBookmark,
// moveBookmark, deleteBookmark. Each got a real-args probe: Generate
// Index and the note ops on the `text` fixture (the edit / delete /
// convert probes make their own scratch note and read its `id` off the
// notes collection — a note has no InDesign Self), cross-references and
// the bookmark ops on the `navigation` fixture (its cross-reference
// source and its two bookmarks). None has an editor UI of its own yet.

// 2026-12-18: protocol 93 (engine ADR 1398). AC-E2E-CAPS-COVER named three
// new Mutation ops: setTargetEffectProperty, setGuideLocked and
// moveFrameToPage. Each got a real-args probe on the geometry fixture: an
// effect field on a scratch frame's stroke, a scratch guide locked, a
// scratch frame moved onto a scratch page of another spread.
// 2026-12-18: engine ADR 1399. applyFieldRemedy puts a remedy the
// template's author approved in force on one of a field's targets; its
// probe makes the `text` fixture's first frame a field that approves two
// lines, then applies them to it.

// 2026-12-19: protocol 93 (engine ADR 1397). AC-E2E-CAPS-COVER named four
// new Mutation ops: removePicture and fitFrame (probed on a scratch frame
// given PNG bytes), setHiddenTextView (view state, as setProofSetup) and
// duplicateSpread (the first page's spread).
// 2026-12-19: engine ADR 1500. AC-E2E-CAPS-COVER named
// releaseAnchoredFrame; its probe anchors a scratch rectangle custom in the
// `text` fixture's first story and releases it.

// 2026-12-18: protocol 92 (engine ADR 1394). AC-E2E-CAPS-COVER named ten
// new Mutation ops: replaceFont, setBookmarkDestination, the six article
// ops, anchorFrame and setStyleExportTag. Each got a real-args probe: the
// bookmark one on the `navigation` fixture, the rest on the `text` fixture
// (the article probes make their own scratch article and read its id off
// the articles collection; anchorFrame anchors a scratch rectangle).

// 2026-10-19: the workspace engine is at protocol 74. AC-E2E-CAPS-COVER
// named two new Mutation ops (core ADR 184): acceptTrackedChange and
// rejectTrackedChange. No generated fixture carries a tracked change and
// no op makes one, so their probes run on a copy of the `text` fixture
// repackaged with one tracked deletion, and address it by the place the
// trackedChanges collection lists. No editor UI issues either op yet.

// 2026-10-25: the Word model (engine ADRs 1018, 1021) named four new
// Mutation ops — setStyleBasedOn, setListLevel, restartNumbering and
// findReplace. Each got a real-args probe: a scratch paragraph style
// re-parented, a list level and a numbering restart on the first story's
// first character, and a find and replace of a word the probe types first.

// 2026-10-28: Word's document structure (engine ADR 1022) named six new
// Mutation ops — insertTextAnchor, deleteTextAnchor, insertIndexMarker,
// insertCrossReference, insertTableOfContents and updateFields. Each got a
// real-args probe on the first story; deleteTextAnchor learns the id the
// next mint takes from a scratch bookmark it undoes.

// 2026-10-30: symbols (engine ADR 1039) named five new Mutation ops —
// createSymbol, redefineSymbol, placeSymbolInstance, breakSymbolLink and
// deleteSymbol. Each got a real-args probe on a scratch frame made a symbol.
// 2026-10-30: live vector effects (engine ADR 1042) named expandAppearance,
// probed on a scratch frame carrying a zig zag.

export type CapabilityStatus = "supported" | "unsupported";

export interface Capability {
  op: string;
  status: CapabilityStatus;
  note?: string;
}

export const CAPABILITIES: Capability[] = [
  // ── text ops ──────────────────────────────────────────────────────
  { op: "insertText", status: "supported" },
  { op: "deleteRange", status: "supported" },
  {
    op: "formatInsertedText",
    status: "supported",
    note: "proto 93, ADR 1517; {storyId, offset, formatting, cell?}; probed with the first story's first character copied onto itself",
  },
  { op: "applyStyle", status: "supported" },
  { op: "insertField", status: "supported" },
  // ── frame / page structure ────────────────────────────────────────
  {
    op: "moveFrame",
    status: "supported",
    note: "live as of the v35 wasm bump (was a notImplemented stub); frame moves also ride the translate gesture, proven in proving.spec AC-E2E-PROVE-2",
  },
  { op: "resizeFrame", status: "supported" },
  { op: "linkFrames", status: "supported" },
  { op: "unlinkFrames", status: "supported" },
  { op: "insertPage", status: "supported" },
  { op: "deletePage", status: "supported" },
  { op: "resizePage", status: "supported" },
  {
    op: "setFacingPages",
    status: "supported",
    note: "proto 83, engine ADR 1312; {facing}; every page laid out again as facing spreads or single pages, one undo step",
  },
  { op: "duplicatePage", status: "supported" },
  { op: "insertFrame", status: "supported" },
  { op: "insertTextFrame", status: "supported" },
  { op: "deleteFrame", status: "supported" },
  { op: "insertLine", status: "supported" },
  { op: "insertPath", status: "supported" },
  { op: "insertOval", status: "supported" },
  // ── guides / masters / sections (v28) ─────────────────────────────
  { op: "insertGuide", status: "supported" },
  { op: "moveGuide", status: "supported" },
  { op: "deleteGuide", status: "supported" },
  { op: "applyMasterToPage", status: "supported" },
  { op: "insertSection", status: "supported" },
  { op: "editSection", status: "supported" },
  { op: "deleteSection", status: "supported" },
  // ── conditional text (v28) ────────────────────────────────────────
  { op: "setConditionVisible", status: "supported" },
  { op: "activateConditionSet", status: "supported" },
  // ── document settings ─────────────────────────────────────────────
  { op: "setDocumentDefaults", status: "supported" },
  { op: "setColorSettings", status: "supported" },
  { op: "setProofSetup", status: "supported" },
  { op: "importSwatchLibrary", status: "supported" },
  { op: "setInkSetting", status: "supported" },
  { op: "setUseStandardLabForSpots", status: "supported" },
  // ── path topology ─────────────────────────────────────────────────
  { op: "pathPointInsert", status: "supported" },
  { op: "pathPointRemove", status: "supported" },
  { op: "pathOpenAt", status: "supported" },
  { op: "pathPointCurveType", status: "supported" },
  { op: "pathPointSet", status: "supported" },
  { op: "batch", status: "supported" },
  // ── kernel path ops (v30) ─────────────────────────────────────────
  { op: "outlineStroke", status: "supported" },
  { op: "offsetPath", status: "supported" },
  { op: "simplifyPath", status: "supported" },
  // ── group ops (v32) ───────────────────────────────────────────────
  { op: "createGroup", status: "supported" },
  { op: "dissolveGroup", status: "supported" },
  // ── group transform (v40 re-capture) ──────────────────────────────
  { op: "setGroupTransform", status: "supported" },
  // ── plugin-metadata carrier (v33; v34 adds the batch $created
  //    sentinel — probed through the batch op) ──────────────────────
  { op: "setPluginMetadata", status: "supported" },
  // ── table ops (v30) ───────────────────────────────────────────────
  { op: "setRowHeight", status: "supported" },
  { op: "setColumnWidth", status: "supported" },
  { op: "insertTableRow", status: "supported" },
  { op: "deleteTableRow", status: "supported" },
  { op: "insertTableColumn", status: "supported" },
  { op: "deleteTableColumn", status: "supported" },
  // ── table ops (v35: header/footer rows + cell span) ───────────────
  { op: "insertHeaderRow", status: "supported" },
  { op: "removeHeaderRow", status: "supported" },
  { op: "insertFooterRow", status: "supported" },
  { op: "removeFooterRow", status: "supported" },
  { op: "setCellSpan", status: "supported" },
  // ── layers ────────────────────────────────────────────────────────
  { op: "layerSetVisible", status: "supported" },
  { op: "layerSetLocked", status: "supported" },
  { op: "layerSetPrintable", status: "supported" },
  { op: "layerSetName", status: "supported" },
  { op: "layerMove", status: "supported" },
  { op: "layerInsert", status: "supported" },
  { op: "layerRemove", status: "supported" },
  // ── properties / boolean ──────────────────────────────────────────
  { op: "setElementProperty", status: "supported" },
  { op: "pathfinderBoolean", status: "supported" },
  // ── colour resources ──────────────────────────────────────────────
  { op: "createSwatch", status: "supported" },
  { op: "editSwatch", status: "supported" },
  { op: "deleteSwatch", status: "supported" },
  { op: "createGradient", status: "supported" },
  { op: "editGradient", status: "supported" },
  { op: "deleteGradient", status: "supported" },
  { op: "createColorGroup", status: "supported" },
  { op: "editColorGroup", status: "supported" },
  { op: "deleteColorGroup", status: "supported" },
  // ── numbering lists (W1.22 — the Bullets & Numbering list-definition surface) ──
  { op: "createNumberingList", status: "supported" },
  { op: "editNumberingList", status: "supported" },
  { op: "deleteNumberingList", status: "supported" },
  // ── styles ────────────────────────────────────────────────────────
  { op: "createParagraphStyle", status: "supported" },
  { op: "renameParagraphStyle", status: "supported" },
  { op: "deleteParagraphStyle", status: "supported" },
  { op: "createCharacterStyle", status: "supported" },
  { op: "renameCharacterStyle", status: "supported" },
  { op: "deleteCharacterStyle", status: "supported" },
  { op: "createObjectStyle", status: "supported" },
  { op: "renameObjectStyle", status: "supported" },
  { op: "deleteObjectStyle", status: "supported" },
  { op: "createCellStyle", status: "supported" },
  { op: "renameCellStyle", status: "supported" },
  { op: "deleteCellStyle", status: "supported" },
  { op: "createTableStyle", status: "supported" },
  { op: "renameTableStyle", status: "supported" },
  { op: "deleteTableStyle", status: "supported" },
  { op: "setStyleProperty", status: "supported" },
  // ── the v62 re-capture (2026-08-26): the 23 formerly-unclassified ──
  // story-addressed doors
  {
    op: "insertTable",
    status: "supported",
    note: "standalone story-addressed door (v37+); mints a STRUCTURED ElementId::Table ({story_id, table_id})",
  },
  {
    op: "insertAnchoredFrame",
    status: "supported",
    note: "proto 52, the plugin-doc inline-image door; imageUri optional",
  },
  {
    op: "insertHyperlink",
    status: "supported",
    note: "proto 53, plugin-doc; contiguous char offsets",
  },
  {
    op: "setFieldValue",
    status: "supported",
    note: "v43 D-01; re-resolves a placeholder field at its enumerated offset (the probe inserts one first)",
  },
  // path topology (v57 join/close)
  { op: "closePath", status: "supported", note: "requires an OPEN subpath" },
  {
    op: "joinPaths",
    status: "supported",
    note: "welds otherId INTO elementId; both must be open paths",
  },
  {
    op: "splitPath",
    status: "supported",
    note: "the path keeps the first piece, every other piece is a complete copy right above it; pieces are in the path's own space",
  },
  // planar region verbs (v57, B-22)
  { op: "pathfinderDivide", status: "supported" },
  { op: "pathfinderTrim", status: "supported" },
  { op: "pathfinderMerge", status: "supported" },
  { op: "pathfinderCrop", status: "supported" },
  { op: "pathfinderOutline", status: "supported" },
  { op: "pathfinderMinusBack", status: "supported" },
  {
    op: "pathfinderFaces",
    status: "supported",
    note: "faces are engine-minted ids — read them via requestPlanarRegions, never guess the format",
  },
  // nesting + z-order
  { op: "pasteInto", status: "supported" },
  { op: "releaseFrom", status: "supported" },
  {
    op: "reorderElement",
    status: "supported",
    note: "ZOrderTarget verb or {index}",
  },
  // opacity mask + text-on-a-path (v58: C-28 / C-29)
  {
    op: "applyOpacityMask",
    status: "supported",
    note: "lossless only via .paged — .idml export reports the mask as a named loss",
  },
  { op: "releaseOpacityMask", status: "supported" },
  {
    op: "attachTextToPath",
    status: "supported",
    note: "requires a story flowing into NO frame (a story belongs to exactly one flow)",
  },
  { op: "detachTextFromPath", status: "supported" },
  // image content (v43 D-14 / v50 C-1)
  {
    op: "placeImage",
    status: "supported",
    note: "elementId is the BARE self id; an unreachable uri still applies (link only)",
  },
  {
    op: "replaceImageBytes",
    status: "supported",
    note: "bare self id + decoded-on-apply image bytes",
  },
  {
    op: "relinkImage",
    status: "supported",
    note: "proto 81, engine ADR 1308; {elementId, uri, bytes?}; bare self id; probed on a frame with a placed picture",
  },
  // batch handle binding (v34)
  {
    op: "bindCreated",
    status: "supported",
    note: "only meaningful inside a batch — binds the batch's most recent createdId for $h:<handle> refs; probed as insert→bind→write",
  },
  // flow grow rule (v64, plugin-doc ADR 026/029)
  {
    op: "setFlowGrowRule",
    status: "supported",
    note: "proto 64; generated pages after the story's last frame while it oversets (InDesign Smart Text Reflow); UI = the Stories inspector's Smart text reflow, layout proof in e2e/paragraph-flow-ops.spec.ts AC-E2E-FLOW-smartReflow",
  },
  // whole-element duplicate (v65, core d22bc31 — paged.draw's Reflect ▸ Copy)
  {
    op: "duplicateElements",
    status: "supported",
    note: "proto 65; a whole clone of each element directly above its source, moved by `offset`; probed on a scratch frame",
  },
  // the page-item clipboard (Edit ▸ Cut / Copy / Paste / Paste in place)
  {
    op: "pasteElements",
    status: "supported",
    note: "a page-item snippet (the worker's exportElements answer for Copy) placed on a page, centred on `center` or in place when null; Edit ▸ Paste issues it; probed by exporting and pasting a scratch frame",
  },
  // whole-table removal (v66, core f3bfefe + de297f5 — the sheet campaign)
  {
    op: "deleteTable",
    status: "supported",
    note: "proto 66; {storyId, tableId}; the removal is captured whole so one undo restores every cell; probed on a table the probe mints with insertTable",
  },
  // the presentation batch (v70, core f6a8c56 — ADR 129/130): page order,
  // page/document plugin labels, master CRUD + master item edits. All seven
  // are WIRE-ONLY in the editor today: no panel, menu or gesture issues them
  // (the Pages panel has no drag-reorder, there is no masters editor).
  // Domain proof lives in core (master_crud.rs, on_master.rs,
  // page_metadata.rs); here they are probed on the geometry fixture.
  {
    op: "movePage",
    status: "supported",
    note: "proto 70; moves a page's single-page spread after `after` (null = to the front); wire-only, no editor UI",
  },
  {
    op: "placePage",
    status: "supported",
    note: "proto 77 (engine ADR 1011); puts a page (an artboard) at originPt on the canvas, absent = its default stacked slot; the Artboard tool and the Artboards panel issue it",
  },
  {
    op: "setPageMetadata",
    status: "supported",
    note: "proto 70; a page's plugin label, read back on the pages collection's pluginMetadata; travels with movePage/duplicatePage; plugin-sdk gates the key namespace; no editor UI",
  },
  {
    op: "setDocumentMetadata",
    status: "supported",
    note: "proto 70; the document-scoped plugin label — reached via the plugin host door host.document.setDocumentMetadata (journey plugin-doors-69), no editor UI of its own",
  },
  {
    op: "createMaster",
    status: "supported",
    note: "proto 70; a one-page master of widthPt×heightPt, or a fresh-id copy of duplicateOf; master id is the bare MasterSpread self id; wire-only, no editor UI",
  },
  {
    op: "deleteMaster",
    status: "supported",
    note: "proto 70; refused while any page applies the master; undo restores it exactly; probed on a scratch master; wire-only, no editor UI",
  },
  {
    op: "renameMaster",
    status: "supported",
    note: "proto 70; sets the master's Name (the masterPages collection's label); probed on a scratch master; wire-only, no editor UI",
  },
  // the object model (v71, core v0.71 — ADR 131/132): the typed Set every
  // object-model field writes through, and authored text variables (the
  // Text Variables panel).
  {
    op: "set",
    status: "supported",
    note: "proto 71; {address, path, value} — ADR 132's typed Set over the address grammar; the editor's object-model PropertyFields write through it (host.objects)",
  },
  // Protocol 91 (engine ADR 1389, Direct Layout EN-1).
  {
    op: "clearProperty",
    status: "supported",
    note: "proto 91; {address, path}: removes a local value on a range, object or style so the inherited one applies; one undo step; refuses a path that holds no clearable value",
  },
  {
    op: "setTextDefaults",
    status: "supported",
    note: "proto 91; {paragraphStyle?, characterStyle?, fontFamily?, fontStyle?, pointSize?}: what the next new story is set in, a document label that survives IDML export; undoable",
  },
  {
    op: "createTextVariable",
    status: "supported",
    note: "proto 71; a custom text variable {name, contents?, textBefore?, textAfter?}; id dTextVariablen<name>; Text Variables panel ▸ New",
  },
  {
    op: "deleteTextVariable",
    status: "supported",
    note: "proto 71; {variableId}; probed on a scratch variable; Text Variables panel ▸ Delete",
  },
  {
    op: "createXmlTag",
    status: "supported",
    note: "proto 76 (engine ADR 1002); {name, color?}; a tag definition",
  },
  {
    op: "deleteXmlTag",
    status: "supported",
    note: "proto 76; {name}; probed on a scratch tag",
  },
  {
    op: "tagItem",
    status: "supported",
    note: "proto 76; {item, tag, selfId?}; a template-author write (the probe takes the author role); Template panel ▸ Make field",
  },
  {
    op: "untagItem",
    status: "supported",
    note: "proto 76; {item}; probed on an item the probe tags first",
  },
  {
    op: "tagRange",
    status: "supported",
    note: "proto 76; {storyId, start, end, tag, selfId?}; story characters; an untagged story is tagged Story first",
  },
  {
    op: "untagRange",
    status: "supported",
    note: "proto 76; {element}; probed on a range the probe tags first",
  },
  {
    op: "setXmlAttribute",
    status: "supported",
    note: "proto 76; {element, name, value?}; element by id or by the item it tags; Template panel ▸ Make field mirrors label/maxLength/required",
  },
  {
    op: "onMaster",
    status: "supported",
    note: "proto 70; wraps a page-item/style/property mutation to apply to a master's spread (page/spread-list ops are refused inside); probed as an insertGuide on a scratch master; wire-only, no editor UI",
  },
  // footnotes, hyperlink edits and the TOC over the wire (v73, core
  // 0.71.13 — ADRs 163–165). No editor UI issues any of them (the
  // Hyperlinks panel lists links read-only); reached via paged.* scripts,
  // the wire and the generic core-command picker.
  {
    op: "insertFootnote",
    status: "supported",
    note: "0.71.13, ADR 163; {storyId, offset, paragraph?, text}; the model mints the note id (footnotes collection); no editor UI",
  },
  {
    op: "deleteFootnote",
    status: "supported",
    note: "0.71.13, ADR 163; {storyId, footnoteId} — the note's Self id off the footnotes collection; probed on a scratch note; no editor UI",
  },
  {
    op: "deleteHyperlink",
    status: "supported",
    note: "0.71.13, ADR 164; {hyperlinkId} — the Hyperlink's Self id off the hyperlinks collection; probed on a scratch link; the Hyperlinks panel is read-only",
  },
  {
    op: "editHyperlink",
    status: "supported",
    note: "0.71.13, ADR 164; {hyperlinkId, name?, url?, page?}; probed renaming and re-pointing a scratch link; the Hyperlinks panel is read-only",
  },
  {
    op: "updateTableOfContents",
    status: "supported",
    note: "0.71.13, ADR 165; {storyId} of a story or frame that names a TOC style (refused otherwise); probed on sample.idml's TOC story u28e69; no editor UI",
  },
  // generated text, editorial notes and bookmarks (protocol 72, core
  // 0.72.0 — ADRs 168, 169, 172, 173). No editor UI issues any of them yet.
  {
    op: "generateIndex",
    status: "supported",
    note: "proto 72, ADR 168; {storyId} — the index replaces the story's text; probed on the text fixture's first story; no editor UI",
  },
  {
    op: "updateCrossReferences",
    status: "supported",
    note: "proto 72, ADR 169; {sourceId?} — every source without one; probed on the navigation fixture; the Cross-References panel is read-only",
  },
  {
    op: "insertNote",
    status: "supported",
    note: "proto 72, ADR 172; {storyId, offset, paragraph?, text, user?, date?}; the model mints the note id (notes collection, rows carry `id`); no editor UI",
  },
  {
    op: "editNote",
    status: "supported",
    note: "proto 72, ADR 172; {noteId, text, date?}; probed on a scratch note; no editor UI",
  },
  {
    op: "deleteNote",
    status: "supported",
    note: "proto 72, ADR 172; {noteId}; probed on a scratch note; no editor UI",
  },
  {
    op: "convertNoteToText",
    status: "supported",
    note: "proto 72, ADR 172; {noteId}; probed on a scratch note; no editor UI",
  },
  {
    op: "createBookmark",
    status: "supported",
    note: "proto 72, ADR 173; {name, page? | destination?, parent?, index?}; probed to the navigation fixture's first page; the Bookmarks panel is read-only",
  },
  {
    op: "renameBookmark",
    status: "supported",
    note: "proto 72, ADR 173; {bookmarkId, name}; probed on the navigation fixture's first bookmark; the Bookmarks panel is read-only",
  },
  {
    op: "moveBookmark",
    status: "supported",
    note: "proto 72, ADR 173; {bookmarkId, parent?, index?}; probed moving the navigation fixture's first bookmark to the end; the Bookmarks panel is read-only",
  },
  {
    op: "deleteBookmark",
    status: "supported",
    note: "proto 72, ADR 173; {bookmarkId}; probed on the navigation fixture's first bookmark; the Bookmarks panel is read-only",
  },
  // endnotes (protocol 73, core 0.73.0 — ADR 174). No editor UI issues
  // any of them yet.
  {
    op: "insertEndnote",
    status: "supported",
    note: "proto 73, ADR 174; {storyId, offset, paragraph?, text}; the first endnote also makes the endnote story on a new page; endnotes collection rows carry `id`; no editor UI",
  },
  {
    op: "deleteEndnote",
    status: "supported",
    note: "proto 73, ADR 174; {endnoteId}; probed on a scratch endnote; no editor UI",
  },
  {
    op: "convertFootnoteToEndnote",
    status: "supported",
    note: "proto 73, ADR 174; {storyId, footnoteId}; the footnote's removal and an endnote of its text, one undo step; probed on a scratch footnote; no editor UI",
  },
  // tracked changes (protocol 74, core ADR 184). No editor UI issues
  // either of them yet.
  {
    op: "acceptTrackedChange",
    status: "supported",
    note: "proto 74, ADR 184; {storyId, offset} of a tracked deletion's place, as the trackedChanges collection lists it; the text stays deleted, one undo step; probed on a copy of the text fixture with one deletion; no editor UI",
  },
  {
    op: "rejectTrackedChange",
    status: "supported",
    note: "proto 74, ADR 184; {storyId, offset} of a tracked deletion's place; its text comes back where the place stood, one undo step; probed on a copy of the text fixture with one deletion; no editor UI",
  },
  // the Word model (protocol 76, engine ADRs 1018, 1021).
  {
    op: "setStyleBasedOn",
    status: "supported",
    note: "proto 76, ADR 1018; {collection, styleId, basedOn?}; probed re-parenting a scratch paragraph style",
  },
  {
    op: "setListLevel",
    status: "supported",
    note: "proto 76, ADR 1018; {storyId, start, end, level? | delta?}; probed on the first story's first character",
  },
  {
    op: "restartNumbering",
    status: "supported",
    note: "proto 76, ADR 1018; {storyId, start, end, startAt?, continueNumbering?}; probed on the first story's first character",
  },
  {
    op: "findReplace",
    status: "supported",
    note: "proto 76, ADR 1021; {spec, replace, replaceAll?, paragraphStyle?, characterStyle?}; probed on a word typed into the first story",
  },
  // Word's document structure (protocol 77, engine ADR 1022).
  {
    op: "insertTextAnchor",
    status: "supported",
    note: "proto 77, ADR 1022; {storyId, offset, contentOffset?, name}; a Word bookmark; probed at the first story's start",
  },
  {
    op: "deleteTextAnchor",
    status: "supported",
    note: "proto 77, ADR 1022; {anchorId}; probed on an anchor the probe inserts",
  },
  {
    op: "insertIndexMarker",
    status: "supported",
    note: "proto 77, ADR 1022; {storyId, offset, contentOffset?, topic, sortOrder?}; probed at the first story's start",
  },
  {
    op: "insertCrossReference",
    status: "supported",
    note: "proto 77, ADR 1022; {storyId, offset, contentOffset?, target, referTo, hyperlink?}; probed referring to the story's first paragraph",
  },
  {
    op: "insertTableOfContents",
    status: "supported",
    note: "proto 77, ADR 1022; {storyId, offset, contentOffset?, levels, title?, tocStyleName?, pageNumbers?, leader?, tabPosition?}; probed with one scratch paragraph style",
  },
  {
    op: "updateFields",
    status: "supported",
    note: "proto 77, ADR 1022; {storyId?, offset?, now?}; probed on a DATE field the probe inserts",
  },
  // Symbols (protocol 78, engine ADR 1039).
  {
    op: "createSymbol",
    status: "supported",
    note: "proto 78, ADR 1039; {name, elementIds, symbolId?, replace?, nineSlice?}; probed on a scratch frame",
  },
  {
    op: "redefineSymbol",
    status: "supported",
    note: "proto 78, ADR 1039; {symbolId, elementIds, name?, nineSlice?, replace?}; probed renaming a scratch symbol",
  },
  {
    op: "placeSymbolInstance",
    status: "supported",
    note: "proto 78, ADR 1039; {symbolId, pageId, at?, linear?, nineSlice?}; probed placing a scratch symbol",
  },
  {
    op: "breakSymbolLink",
    status: "supported",
    note: "proto 78, ADR 1039; {elementId}; probed on an instance of a scratch symbol",
  },
  {
    op: "deleteSymbol",
    status: "supported",
    note: "proto 78, ADR 1039; {symbolId}; probed on a scratch symbol",
  },
  // Review: comments and recorded changes (protocol 78, doc ADR 613).
  {
    op: "insertComment",
    status: "supported",
    note: "proto 78, doc ADR 613; {storyId, start, end, cell?, comment}; probed on the text fixture's first story",
  },
  {
    op: "replyComment",
    status: "supported",
    note: "proto 78, doc ADR 613; {parentId, comment}; probed on a scratch comment",
  },
  {
    op: "editComment",
    status: "supported",
    note: "proto 78, doc ADR 613; {commentId, text, date?}; probed on a scratch comment",
  },
  {
    op: "resolveComment",
    status: "supported",
    note: "proto 78, doc ADR 613; {commentId, resolved}; probed on a scratch comment",
  },
  {
    op: "deleteComment",
    status: "supported",
    note: "proto 78, doc ADR 613; {commentId}; probed on a scratch comment",
  },
  {
    op: "insertCommentThread",
    status: "supported",
    note: "proto 78, engine ADR 1055; {anchor, threadKind?, comment}; probed with a page anchor",
  },
  {
    op: "setCommentAnchor",
    status: "supported",
    note: "proto 78, engine ADR 1055; {threadId, anchor}; probed on a scratch thread",
  },
  {
    op: "setPerson",
    status: "supported",
    note: "proto 78, engine ADR 1055; {person}; the document's people list",
  },
  {
    op: "setTheme",
    status: "supported",
    note: "proto 78, engine ADR 1056; {theme}; creates the document's theme when it has none",
  },
  {
    op: "setThemeColor",
    status: "supported",
    note: "proto 78, engine ADR 1056; {slot, value}; refuses without a theme, so probed after a setTheme",
  },
  {
    op: "setThemeFonts",
    status: "supported",
    note: "proto 78, engine ADR 1056; {which, fonts}; refuses without a theme, so probed after a setTheme",
  },
  {
    op: "createThemeFromSwatches",
    status: "supported",
    note: "proto 78, engine ADR 1057; {name?, slots: [{slot, swatch}], relink?}; refuses when the document has a theme; probed on a scratch RGB swatch",
  },
  {
    op: "setStyleThemeFont",
    status: "supported",
    note: "proto 78, engine ADR 1057; {collection, styleId, which?}; refuses without a theme to follow, so probed after a setTheme on a scratch paragraph style",
  },
  {
    op: "recordChange",
    status: "supported",
    note: "proto 78, doc ADR 613; {storyId, start, end, cell?, paragraph?, change}; probed on the text fixture's first story",
  },
  {
    op: "acceptChange",
    status: "supported",
    note: "proto 78, doc ADR 613; {storyId?, id?, author?}; probed on a scratch recorded change",
  },
  {
    op: "rejectChange",
    status: "supported",
    note: "proto 78, doc ADR 613; {storyId?, id?, author?}; probed on a scratch recorded change",
  },
  // Masters based on masters, override lists, item hyperlinks (protocol 78, engine ADR 1026).
  {
    op: "insertItemHyperlink",
    status: "supported",
    note: "proto 78, ADR 1026; {item, url?, page?, name?}; probed on a scratch frame",
  },
  {
    op: "overrideMasterItems",
    status: "supported",
    note: "proto 78, ADR 1026; {page, items, emptyText?}; probed on the masters fixture's first page and its master's rectangle",
  },
  {
    op: "setPageOverrides",
    status: "supported",
    note: "proto 78, ADR 1026; {page, overrides}; probed on the masters fixture's first page and its master's rectangle",
  },
  // Content controls (protocol 78, engine ADR 1052). Controls come from a Word
  // import; no IDML fixture holds one, so the probe addresses a control that
  // does not exist and the engine refuses it.
  {
    op: "setContentControlValue",
    status: "unsupported",
    note: "proto 78, ADR 1052; {storyId, controlId, value}; probed on an absent control (the IDML fixtures hold none)",
  },
  {
    op: "toggleContentControl",
    status: "unsupported",
    note: "proto 78, ADR 1052; {storyId, controlId}; probed on an absent control (the IDML fixtures hold none)",
  },
  {
    op: "chooseContentControlItem",
    status: "unsupported",
    note: "proto 78, ADR 1052; {storyId, controlId, index}; probed on an absent control (the IDML fixtures hold none)",
  },
  {
    op: "expandAppearance",
    status: "supported",
    note: "proto 78, engine ADR 1042; {elementId}; probed on a scratch frame with a zig zag",
  },
  // Protocol 92, engine ADR 1394 (the panels' edits): ten Mutation ops.
  {
    op: "replaceFont",
    status: "supported",
    note: "proto 92, ADR 1394; {family, style?, withFamily, withStyle?}; probed on the text fixture's first font, onto Inter",
  },
  {
    op: "setBookmarkDestination",
    status: "supported",
    note: "proto 92, ADR 1394; {bookmarkId, page?, destination?}; probed on the navigation fixture's first bookmark",
  },
  {
    op: "createArticle",
    status: "supported",
    note: "proto 92, ADR 1394; {name, members?, index?}; probed with the text fixture's first frame",
  },
  {
    op: "renameArticle",
    status: "supported",
    note: "proto 92, ADR 1394; {articleId, name}; probed on a scratch article",
  },
  {
    op: "deleteArticle",
    status: "supported",
    note: "proto 92, ADR 1394; {articleId}; probed on a scratch article",
  },
  {
    op: "addArticleMember",
    status: "supported",
    note: "proto 92, ADR 1394; {articleId, item, index?}; probed on a scratch article with the text fixture's last frame",
  },
  {
    op: "removeArticleMember",
    status: "supported",
    note: "proto 92, ADR 1394; {articleId, item}; probed on a scratch article's member",
  },
  {
    op: "moveArticleMember",
    status: "supported",
    note: "proto 92, ADR 1394; {articleId, item, index}; probed on a scratch article of two members",
  },
  {
    op: "anchorFrame",
    status: "supported",
    note: "proto 92, ADR 1394; {frameId, storyId, offset, …}; probed with a scratch rectangle into the first story",
  },
  {
    op: "setStyleExportTag",
    status: "supported",
    note: "proto 92, ADR 1394; {styleId, exportType: PDF|EPUB, tag?, class?}; probed on a scratch character style",
  },
  // Protocol 93, engine ADR 1397 (the Direct Layout editor's core gaps).
  {
    op: "removePicture",
    status: "supported",
    note: "proto 93, ADR 1397; {elementId}; probed on a scratch frame given PNG bytes",
  },
  {
    op: "fitFrame",
    status: "supported",
    note: "proto 93, ADR 1397; {elementId, fit}; probed on a scratch frame given PNG bytes, Proportionally",
  },
  {
    op: "setHiddenTextView",
    status: "supported",
    note: "proto 93, ADR 1397; {show?}; view state, no undo step",
  },
  {
    op: "duplicateSpread",
    status: "supported",
    note: "proto 93, ADR 1397; {spread}; probed on the first page's spread",
  },
  // Protocol 93, engine ADR 1398 (the last panels' edits): three Mutation ops.
  {
    op: "setTargetEffectProperty",
    status: "supported",
    note: "proto 93, ADR 1398; {elementId, target: fill|stroke|content, path, value}; probed with a drop shadow on a scratch frame's stroke",
  },
  {
    op: "setGuideLocked",
    status: "supported",
    note: "proto 93, ADR 1398; {guideId, locked}; probed on a scratch guide",
  },
  {
    op: "moveFrameToPage",
    status: "supported",
    note: "proto 93, ADR 1398; {frameId, pageId, transform}; probed with a scratch frame onto a scratch page of another spread",
  },
  {
    op: "applyFieldRemedy",
    status: "supported",
    note: "engine ADR 1399; {field, frameId, remedy?}; probed on the text fixture's first frame made a field that approves two lines",
  },
  {
    op: "releaseAnchoredFrame",
    status: "supported",
    note: "ADR 1500; {frameId}; probed by anchoring a scratch rectangle custom in the first story, then releasing it",
  },
  // ── composite operations (engine ADRs 1528, 1529, 1530 and 1533) ─
  {
    op: "alignItems",
    status: "supported",
    note: "ADR 1528; {items, align, to?, key?, spacing?}; aligned, distributed or spaced as one step",
  },
  {
    op: "transformItems",
    status: "supported",
    note: "ADR 1528; {items, change, about?}",
  },
  {
    op: "resizeItems",
    status: "supported",
    note: "ADR 1528; {items, width?, height?, anchor?}",
  },
  { op: "arrangeItems", status: "supported", note: "ADR 1528; {items, to}" },
  {
    op: "deleteItems",
    status: "supported",
    note: "ADR 1528; {items}; page items and groups in one step",
  },
  {
    op: "mergeCells",
    status: "supported",
    note: "ADR 1529; {tableId, row, col, rows, columns, keep}",
  },
  { op: "distributeColumns", status: "supported", note: "ADR 1529; {tableId}" },
  {
    op: "createCellStyleFrom",
    status: "supported",
    note: "ADR 1529; {cell, name, applyTo?}",
  },
  {
    op: "clearOverrides",
    status: "supported",
    note: "ADR 1529; {address}; probed on a larger start of the first story",
  },
  {
    op: "createGuides",
    status: "supported",
    note: "ADR 1529; {page, rows, rowGutter, columns, columnGutter, fit}",
  },
  {
    op: "moveSwatchesToGroup",
    status: "supported",
    note: "ADR 1529; {swatches, newGroup}; probed with a scratch swatch",
  },
  {
    op: "replaceMaster",
    status: "supported",
    note: "ADR 1529; {master, with, delete}; probed with two scratch masters",
  },
  {
    op: "makeClippingMask",
    status: "supported",
    note: "ADR 1529; {items}; the topmost clips",
  },
  { op: "releaseClippingMask", status: "supported", note: "ADR 1529; {items}" },
  {
    op: "insertPolygon",
    status: "supported",
    note: "ADR 1529; {pageId, bounds, sides, starInset}",
  },
  {
    op: "editAnchors",
    status: "supported",
    note: "ADR 1529; {item, anchors, edit}",
  },
  {
    op: "cutPathAt",
    status: "supported",
    note: "ADR 1529; {item, point, page, tolerance}",
  },
  {
    op: "reversePath",
    status: "supported",
    note: "ADR 1550; {items}",
  },
  {
    op: "averageEndpoints",
    status: "supported",
    note: "ADR 1550; {items}; one open path, or two",
  },
  {
    op: "makeCompoundPath",
    status: "supported",
    note: "ADR 1550; {items}; the first keeps its look",
  },
  {
    op: "releaseCompoundPath",
    status: "supported",
    note: "ADR 1550; {items}",
  },
  {
    op: "convertToPath",
    status: "supported",
    note: "ADR 1550; {items}",
  },
  {
    op: "createOutlines",
    status: "supported",
    note: "ADR 1550; {items}; text frames",
  },
  {
    op: "cutPathsAlong",
    status: "supported",
    note: "ADR 1550; {page, line, items}",
  },
  {
    op: "erasePathsAlong",
    status: "supported",
    note: "ADR 1550; {page, line, width, items}",
  },
  {
    op: "joinPathsAlong",
    status: "supported",
    note: "ADR 1550; {page, line, tolerance, items}",
  },
  {
    op: "buildShapes",
    status: "supported",
    note: "ADR 1550; {items, line, regions, remove}",
  },
  {
    op: "reshapePath",
    status: "supported",
    note: "ADR 1550; {item, point, to, radius, tolerance}",
  },
  {
    op: "makeRepeat",
    status: "supported",
    note: "ADR 1551; {items, settings, name}",
  },
  {
    op: "makePattern",
    status: "supported",
    note: "ADR 1551; {items, settings, name}",
  },
  {
    op: "makeBlend",
    status: "supported",
    note: "ADR 1551; {items, spine, settings, name}",
  },
  {
    op: "putObjectsOnPath",
    status: "supported",
    note: "ADR 1551; {items, path, settings, name}",
  },
  {
    op: "updateRecipe",
    status: "supported",
    note: "ADR 1551; {recipe, repeat | pattern | blend | onPath, path, unset, name, settingsOnly}",
  },
  {
    op: "updateRecipes",
    status: "supported",
    note: "ADR 1551; {recipes, of}",
  },
  {
    op: "releaseRecipe",
    status: "supported",
    note: "ADR 1551; {recipe, keepArtwork}",
  },
  {
    op: "savePatternSwatch",
    status: "supported",
    note: "ADR 1551; {recipe, settings, name, release}",
  },
  {
    op: "makeLivePaint",
    status: "supported",
    note: "ADR 1552; {items, settings, name}",
  },
  {
    op: "paintLivePaint",
    status: "supported",
    note: "ADR 1552; {recipe, faces, edges, page, point, part, fill, stroke, weight, clear}",
  },
  {
    op: "closeLivePaintGap",
    status: "supported",
    note: "ADR 1552; {recipe, gaps}",
  },
  {
    op: "makeEnvelope",
    status: "supported",
    note: "ADR 1553; {items, warp | mesh | topObject}",
  },
  {
    op: "expandEnvelope",
    status: "supported",
    note: "ADR 1553; {items}",
  },
  {
    op: "setPerspectiveGrid",
    status: "supported",
    note: "ADR 1554; {page, kind, visible, locked, activePlane, handle, to}; no undo step",
  },
  {
    op: "putOnPerspective",
    status: "supported",
    note: "ADR 1554; {items, plane, from, to}",
  },
  {
    op: "moveOnPerspective",
    status: "supported",
    note: "ADR 1554; {items, from, to}",
  },
  {
    op: "drawOnPerspective",
    status: "supported",
    note: "ADR 1554; {page, shape, from, to, plane}",
  },
  {
    op: "releaseFromPerspective",
    status: "supported",
    note: "ADR 1554; {items}",
  },
  {
    op: "insertArc",
    status: "supported",
    note: "ADR 1555; {page, center, radii, start, sweep, closed}",
  },
  {
    op: "insertSpiral",
    status: "supported",
    note: "ADR 1555; {page, center, radius, decay, turns, segments}",
  },
  {
    op: "insertRectGrid",
    status: "supported",
    note: "ADR 1555; {page, bounds, rows, columns}",
  },
  {
    op: "insertPolarGrid",
    status: "supported",
    note: "ADR 1555; {page, center, radius, rings, spokes}",
  },
  {
    op: "insertFlare",
    status: "supported",
    note: "ADR 1555; {page, center, end, radius, halo, rays, rayLength, rings, ringRadius}",
  },
  {
    op: "paintStroke",
    status: "supported",
    note: "ADR 1555; {page, anchors, pressures, nib, live, fill, uniteWith}",
  },
  {
    op: "eraseStroke",
    status: "supported",
    note: "ADR 1555; {page, anchors, size, items}",
  },
  {
    op: "liquifyPaths",
    status: "supported",
    note: "ADR 1556; {page, kind, line, strengths, items, settings}",
  },
  {
    op: "puppetWarp",
    status: "supported",
    note: "ADR 1556; {items, pins, autoPins, mode, rest}",
  },
  {
    op: "replaceSymbol",
    status: "supported",
    note: "ADR 1557; {items, symbol, resetTransform}",
  },
  {
    op: "spraySymbol",
    status: "supported",
    note: "ADR 1557; {page, symbol, line, settings}",
  },
  {
    op: "brushSymbols",
    status: "supported",
    note: "ADR 1557; {page, brush, line, items, diameter, intensity, reverse, color}",
  },
  {
    op: "recolorArtwork",
    status: "supported",
    note: "ADR 1558; {items, settings}",
  },
  {
    op: "replaceWithPicture",
    status: "supported",
    note: "ADR 1558; {page, items, bounds, uri, keep}",
  },
  {
    op: "saveGraphicStyle",
    status: "supported",
    note: "ADR 1559; {from, look, name, items}",
  },
  {
    op: "applyGraphicStyle",
    status: "supported",
    note: "ADR 1559; {style, items}",
  },
  {
    op: "redefineGraphicStyle",
    status: "supported",
    note: "ADR 1559; {style, from, look}",
  },
  {
    op: "breakGraphicStyleLink",
    status: "supported",
    note: "ADR 1559; {items}",
  },
  {
    op: "renameGraphicStyle",
    status: "supported",
    note: "ADR 1559; {style, name}",
  },
  {
    op: "deleteGraphicStyle",
    status: "supported",
    note: "ADR 1559; {style}",
  },
  {
    op: "mergeGraphicStyles",
    status: "supported",
    note: "ADR 1559; {styles, name}",
  },
  {
    op: "importGraphicStyles",
    status: "supported",
    note: "ADR 1559; {json}",
  },
  {
    op: "setAppearance",
    status: "supported",
    note: "ADR 1559; {items, fills, strokes}",
  },
  {
    op: "convertAppearances",
    status: "supported",
    note: "ADR 1559; {items}",
  },
  {
    op: "traceImage",
    status: "supported",
    note: "ADR 1560; {item, settings, live, copy, replaceEdited, traced}",
  },
  {
    op: "setTraceLive",
    status: "supported",
    note: "ADR 1560; {item, live}",
  },
  {
    op: "convertSymbols",
    status: "supported",
    note: "ADR 1560; {}",
  },
  {
    op: "applyBrush",
    status: "supported",
    note: "ADR 1561; {items, brush, settings}",
  },
  {
    op: "removeBrush",
    status: "supported",
    note: "ADR 1561; {items}",
  },
  {
    op: "applyWidthProfile",
    status: "supported",
    note: "ADR 1561; {items, profile, points}",
  },
  {
    op: "saveBrush",
    status: "supported",
    note: "ADR 1561; {from, type, name}",
  },
  {
    op: "arrangeArtboards",
    status: "supported",
    note: "ADR 1529; {columns, spacing}",
  },
  { op: "resizeArtboard", status: "supported", note: "ADR 1529; {page, rect}" },
  {
    op: "nameArtboard",
    status: "supported",
    note: "draw ADR 385; {page, name}",
  },
  {
    op: "addArtboard",
    status: "supported",
    note: "draw ADR 385; {after, size, at, name}",
  },
  {
    op: "orderArtboard",
    status: "supported",
    note: "draw ADR 385; {page, after}",
  },
  {
    op: "setTemplateField",
    status: "supported",
    note: "ADR 1529; {item, policy}; the author role",
  },
  {
    op: "makeAlternates",
    status: "supported",
    note: "ADR 1529; {items, field}; the author role",
  },
  {
    op: "insertBarcode",
    status: "supported",
    note: "ADR 1529; {pageId, symbology, data, center}; the author role",
  },
  { op: "redefineStyle", status: "supported", note: "ADR 1530; {text, style}" },
  {
    op: "createParagraphStyleFrom",
    status: "supported",
    note: "ADR 1530; {text, name, apply?}",
  },
  {
    op: "formatText",
    status: "supported",
    note: "ADR 1530; {storyId, start, end, writes}",
  },
  {
    op: "repairConstraint",
    status: "supported",
    note: "ADR 1533; {constraintId}; probed with three frames kept in line",
  },
  // A slide deck (engine ADR 1580): probed on the masters fixture with slide
  // labels on its first page and that page's master.
  {
    op: "insertSlide",
    status: "supported",
    note: "ADR 1580; {afterPageId, layout}",
  },
  { op: "deleteSlides", status: "supported", note: "ADR 1580; {slides}" },
  {
    op: "setSlideLayout",
    status: "supported",
    note: "ADR 1580; {slides, layout}",
  },
  { op: "resetSlides", status: "supported", note: "ADR 1580; {slides}" },
  {
    op: "setSlideSection",
    status: "supported",
    note: "ADR 1580; {slide, name}",
  },
  {
    op: "insertPlaceholder",
    status: "supported",
    note: "ADR 1580; {layout, role}",
  },
  { op: "deletePlaceholder", status: "supported", note: "ADR 1580; {item}" },
  {
    op: "setPlaceholderStyle",
    status: "supported",
    note: "ADR 1580; {item, writes}",
  },
  { op: "applySlideTheme", status: "supported", note: "ADR 1580; {theme}" },
  {
    op: "setSmartArtText",
    status: "supported",
    note: "ADR 1580; {item, point, text}; probed on a text frame labelled as a diagram",
  },
  // A document's structure (engine ADR 1581), on the text fixture.
  {
    op: "insertBreak",
    status: "supported",
    note: "ADR 1581; {storyId, offset, kind}",
  },
  {
    op: "setPageSetup",
    status: "supported",
    note: "ADR 1581; {page, size, margins}",
  },
  {
    op: "setSectionHeaders",
    status: "supported",
    note: "ADR 1581; {storyId, differentFirstPage}; probed on a story that grows on a new master",
  },
  {
    op: "insertMedia",
    status: "supported",
    note: "ADR 1581; {pageId, media}",
  },
  { op: "replaceItem", status: "supported", note: "ADR 1581; {item, snippet}" },
];

export function expectedStatus(op: string): Capability | undefined {
  return CAPABILITIES.find((c) => c.op === op);
}
