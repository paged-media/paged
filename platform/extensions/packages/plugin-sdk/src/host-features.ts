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

// The features `host.supports()` answers, moved out of host-impl.ts, which
// re-exports them.

/** The implemented feature set — `host.supports()` answers from this,
 *  so docs/tests can't drift from code. Form: `"area.member@major"`. */
export const HOST_FEATURES: readonly string[] = [
  "contribute.tool@1",
  "contribute.panel@1",
  "contribute.schemaPanel@1",
  "bindings@1",
  "contribute.command@1",
  "contribute.keybinding@1",
  "contribute.overlay@1",
  "contribute.editContext@1",
  "contribute.objectType@1",
  // ADR-023 phase A — the binding-provider DOOR exists in this SDK (a
  // bundle may call `host.contribute.bindingProvider` without a
  // TypeError). STATIC, and it deliberately does NOT claim that anything
  // will consult the provider — that is the separate, DYNAMIC
  // `bindings.provider@1`, which is true only when the host wired a
  // shared registry. Same static-door / dynamic-backing split as
  // `contribute.schemaPanel@1` + `schemaPanel.renderer@1`.
  "contribute.bindingProvider@1",
  // Extensions ADR 334 — the frame-surface DOOR (static); whether a host
  // will mount it is the dynamic `editContext.frameSurface@1`.
  "contribute.frameSurface@1",
  // Extensions ADR 345 — the presentation and module-view DOORS (static);
  // a host that shows them is the dynamic `shell.present@1` /
  // `shell.views@1`.
  "contribute.presentation@1",
  "contribute.view@1",
  // Extensions ADR 349 (C6) — the sub-context provider DOOR (static); a
  // host that enters sub-contexts is the dynamic `shell.subContext@1`.
  "contribute.subContextProvider@1",
  // Extensions ADR 348 — the control-bar group and status-item DOORS
  // (static); a host that renders them is the dynamic
  // `controlBar.groups@1` / `statusBar.items@1`. The keybinding `scope`
  // is static: the SDK checks it, the host ranks it (`keybinding.scope@1`
  // when the host's registry reads it).
  "contribute.controlBarGroup@1",
  "contribute.statusItem@1",
  // Extensions ADR 348 amendment 2 (Direct Layout C1) — the control and
  // control-group DOORS (static); a host that allocates them is the
  // dynamic `controlBar.controls@1`.
  "contribute.control@1",
  "contribute.controlGroup@1",
  // Extensions ADR 349 amendment 1 (C5) — the margin-band DOOR (static);
  // a host that shows bands is the dynamic `shell.marginBand@1`. The
  // character-to-content conversion is the SDK's own.
  "contribute.marginBand@1",
  "text.contentRange@1",
  "contribute.keybinding.scope@1",
  // ADR 323 — the object model: the contribution door and `host.objects`
  // (core addresses always route; a private registry serves core + this
  // bundle's own kinds when the host injects no shared one).
  "contribute.objectModel@1",
  "contribute.objectModel.templateFields@1",
  "objects@1",
  // Extensions ADR 1112 — `host.model`, answered by the engine's own model
  // through the host-object loop every host drives. STATIC like objects@1.
  "model@1",
  "contribute.importer@1",
  "contribute.exporter@1",
  // Editor ADR 1266 — a module's own document in an application.
  "contribute.documentKind@1",
  "document.mutate@1",
  // Engine ADR 1004 — `mutate(…, { amend })` joins the undo step a change
  // committed, and `onDidChange` events carry that step's `appliedSeq`.
  // STATIC: the worker handshake refuses an engine older than the pinned
  // protocol (76), which answers `amendMutation`.
  "document.mutate.amend@1",
  // Engine ADR 1004 amendment — `mutateWithBytes(…, { amend })` too, and a
  // script run's change carries the one step it ended in (`appliedSeq` on
  // a `scriptResult`), so a write it provoked joins the script's step.
  // STATIC like @1: the same pinned protocol answers both.
  "document.mutate.amend@2",
  "document.undo@1",
  // Editor ADR 1203, amendment 3 — `host.document.whileOpening`: writes made
  // as part of opening a document leave it reading as its file. STATIC: the
  // door is always there; on a client without a save point the writes are
  // plain writes.
  "document.opening@1",
  // Engine ADR 1030 (protocol 77) — the named undo timeline: `undoLog`,
  // `undoTo` / `redoTo` (several steps, one round trip), and `label` on
  // `mutate` and `host.objects.set/batch`. STATIC: the worker handshake
  // refuses an engine older than the pinned protocol, which answers them.
  "document.undoLog@1",
  // Engine ADR 1039 (protocol 78) — symbols: `createSymbol`,
  // `redefineSymbol`, `placeSymbolInstance`, `breakSymbolLink` and
  // `deleteSymbol`, the `symbols` collection and `instance:<id>` items.
  // STATIC: the worker handshake refuses an engine older than the pinned
  // protocol, which applies them.
  "document.symbols@1",
  "document.collection@1",
  // Extensions ADR 1101 — the comments door is built over the document door,
  // so it exists wherever that does (STATIC). The resolver contribution is
  // the dynamic `contribute.commentAnchor@1`.
  "comments@1",
  "document.frameChain@1",
  "document.dryRun@1",
  // Engine ADRs 1389 (protocol 91) and 1391 (92) — provenance by path, a
  // style's impact, the inks at a point. STATIC: the worker handshake
  // refuses an engine older than the pinned protocol, which answers them.
  "document.provenance@1",
  "document.styleImpact@1",
  // Engine ADR 1390 (protocol 92) — the lookups and a page removal's
  // consequences. STATIC, as above.
  "document.lookup@1",
  "document.pageDeleteConsequences@1",
  "document.inkAt@1",
  "document.meta@1",
  "document.pathAnchors@1",
  "document.hitTest@1",
  "document.elementGeometry@1",
  "document.elementProperties@1",
  // Extensions ADR 336 — style properties and swatch display colours.
  "document.styleProperties@1",
  "document.swatchDisplay@1",
  "document.placeholders@1",
  "document.tree@1",
  // C-16 — the per-element parentage read. STATIC like `document.tree@1`
  // and for the same reason: it is served ENTIRELY by this SDK from the
  // scene tree the existing `requestSceneTree` wire query already
  // returns, so there is no engine version to gate on (no core door was
  // needed — DESIGN.md §4.3d).
  "document.parentOf@1",
  "document.onDidChange@1",
  // ADR 327 — `onDidChange` reports EVERY committed change: a canvas
  // gesture's commit (`gestureCommitted`) and a script run (`scriptResult`,
  // `pagesUnknown`) as well as mutations, undos and redos. STATIC: the
  // editor's client hands every reply to its subscribers, and the headless
  // harness does the same for these.
  "document.onDidChange@2",
  // Core ADR 159 — the event follows what the reply says: a gesture that
  // resized one frame carries its `reflow`, a script that only read is no
  // change (`writes: 0`), and a script's `pageIds` come from the reply.
  // STATIC like @2: the flag says this SDK reads the fields; an engine older
  // than 0.71.13 does not send them, and the event then falls back to @2's
  // (no gesture reflow; every script a change with `pagesUnknown`).
  "document.onDidChange@3",
  // W-22 — the document-opened event. STATIC: it is the client's
  // `documentLoaded` broadcast filtered, and every host posts that on
  // every load (File ▸ Open, File ▸ New, a native-document open).
  "document.onDidOpen@1",
  "document.getMetadata@1",
  "document.setMetadata@1",
  // Protocol 69 — the document-scoped label. Static like the snap door:
  // the flag says this SDK forwards the two calls; an engine older than 69
  // answers `null` on read (no `pluginMetadata` in its DocumentMeta) and
  // `applied: false` on write (it does not know the op).
  "document.documentMetadata@1",
  "selection@1",
  "viewport@1",
  "overlay.toolPreview@1",
  "storage@1",
  "diagnostics@1",
  // The overlay TEXT primitive (RFI "overlay carries shapes only" —
  // consumer: paged.draw's Measure readout). A pure pass-through on the
  // same tool-preview channel; the renderer that knows the variant ships
  // in the same host release that bumps this SDK, so the flag is static
  // like the channel's own `overlay.toolPreview@1`. The headless harness
  // records the shape verbatim.
  "overlay.text@1",
  // ADR 348 amendment 6 — a fill inside a closed preview path (the face a
  // click acts on, what a gesture merges or removes, the paint it
  // applies). Static for `overlay.text@1`'s reason: a field on the same
  // tool-preview channel, drawn by the renderer of the same host release.
  "overlay.fill@1",
  // ADR 328 — the document-face door. STATIC like `assets.images@1`: the
  // engine's document registry answers it (protocol 70's `scope`), no
  // injected source is involved, and the worker handshake refuses an engine
  // older than the pin. Fill-only; a refusal comes back as an outcome.
  "assets.documentFont@1",
  // C-5 / I-04 (core v42): the placed-image bytes read is engine-served
  // through the wire (no injected source), so it is unconditionally
  // implemented at the pinned canvas-wasm — unlike assets.fonts@1, which
  // stays conditional on the editor's injected byte source.
  "assets.images@1",
  // .paged container parts door (file-format.md) — the engine (canvas-wasm
  // v51) is the writer, so it is live whenever a bundle runs (the worker
  // handshake guarantees a v51-protocol worker).
  "storage.parts@1",
  // Protocol 66 — `host.parts.delete`. Static for the same reason as @1:
  // the pinned engine (the worker handshake refuses an older one) answers
  // `deletePagedPart`, and the binary lane is an optimisation the SDK
  // falls back from, not a different contract.
  "storage.parts@2",
  // B-22 (protocol v57) — the planar-region read door. STATIC, and the
  // flag means exactly one thing: this SDK's document surface IMPLEMENTS
  // `planarRegions` and forwards it (retiring the `host.editor.client`
  // escape hatch). It does NOT claim the host's engine carries v57 — the
  // vendored wire is still 0.51, so that answer is per-call: a pre-v57
  // engine (or any host that doesn't answer the query) comes back as
  // `{ found: false, reason }`, never a fake empty face list. Same
  // honesty split as the protocol-ahead mutations (mutations.ts): the
  // engine-level gate is the worker handshake, not `supports()`.
  "document.planarRegions@1",
  // v67 (RFI C-68) — the engine's point snapper. Static like the region
  // door: the flag says this SDK forwards `snapPoint`; an engine older
  // than v67 answers the point unsnapped, never a throw.
  "document.snapPoint@1",
  // v70 — page images from the engine's renderer (`requestSnapshot` with
  // `hideItems`). Static like the snapper: the flag says this SDK
  // forwards the query; an engine that refuses answers null.
  "render.snapshot@1",
  // Extensions ADR 338 — `only` / `clip` / `trim` / raw RGBA / a
  // transparent ground, and `render.element`. Static for the same reason:
  // the fields are additive on protocol 76, so an engine without them
  // draws the whole page as a PNG — and the SDK answers null wherever
  // the reply cannot honour the request (no `region`, no `rgba`).
  "render.snapshot@2",
  // Extensions ADR 346 — a page as layers (background + items), built on
  // the snapshot doors above; static for the same reason.
  "render.layers@1",
  // Extensions ADR 346 amendment C4 (slide ADR 714) — `paragraphs`: a text
  // frame's paragraphs as layers of their own, cut from the frame's image
  // along its line geometry (`requestSelectionGeometry`). Static: built on
  // doors every engine at this protocol answers.
  "render.layers.paragraphs@1",
  // Extensions ADR 342 — a story the document does not hold, laid out and
  // drawn by the engine (`requestSnapshot.story`, additive on protocol
  // 76). Static: an engine without the field draws the page instead, and
  // its reply lacks `story`, so the door answers null — never the page.
  "render.story@1",
  // DOC-03 structured whole-story read (canvas-wasm v54). Static for the same
  // reason as storage.parts@1: the pinned engine is the server, and the worker
  // handshake refuses a protocol older than the pin — so a running bundle is
  // always talking to an engine that answers RequestStoryContent.
  "document.readStory@1",
  // Engine ADR 1006 — the fill rule is a native frame property:
  // `frameFillRule` ("NonZero" / "EvenOdd") reads and writes through the
  // ordinary property doors (`elementProperties`, `setElementProperty`,
  // `host.objects`) on every frame kind with an outline. STATIC: the flag
  // says this SDK's vendored wire and catalog carry the path. It is an
  // additive path at protocol 76, so the worker handshake does not prove
  // the engine has it: an engine before ADR 1006 refuses the write as an
  // unknown path (an outcome, never a throw) and reads no row. A bundle
  // that would otherwise say even-odd with winding (paged.draw's SVG
  // importer) asks this flag first.
  "document.fillRule@1",
  // Engine ADR 1010 — clip groups and groups pasted into a frame. The
  // vendored wire carries `createGroup { memberIds, clip: true }` (the
  // top-most member clips the rest and paints nothing), the `groupClip`
  // path, and `pasteInto` / `releaseFrom` taking a group (a grouped item
  // stands for its outermost group); `tree()` lists a frame's pasted-in
  // children under it and marks a clip group's row `clip: true`. STATIC,
  // like `document.fillRule@1`: every change is additive at protocol 76,
  // so the handshake does not prove the engine has it — an older engine
  // ignores `clip` (a plain group) and refuses a group child. paged.draw's
  // clipped repeat asks it before choosing a clip group over paste-into.
  "document.clipGroups@1",
  // Engine ADR 1047 — live shapes. The vendored wire and catalog carry
  // `frameShapeSides` / `frameShapeStarInset` (a live polygon or star on
  // a Polygon) and `frameShapePieStart` / `frameShapePieEnd` (a pie on an
  // Oval), through the ordinary property doors. STATIC, like
  // `document.fillRule@1`: the paths are additive at protocol 78, so the
  // handshake does not prove the engine has them — an older engine
  // refuses the write as an unknown path. paged.draw's Star tool asks it
  // before it makes a live star (a polygon, then its points and inset)
  // rather than a plain path.
  "document.liveShapes@1",
  // Engine ADR 1031 (protocol v77) — SVG in and out through paged-svg.
  // STATIC: the flag says this SDK forwards both doors. The worker
  // handshake pins the protocol, and an engine without the messages
  // answers an outcome (`applied: false` / `svg: null` with the reason),
  // never a throw. paged.draw delegates its SVG importer and exporter here
  // and keeps its own TypeScript reader for a host without the flags.
  "document.importSvg@1",
  "document.exportSvg@1",
  // Engine ADR 1099 (protocol v78 rider) — "Place PSD layers as frames":
  // the engine plans, the plan's batch goes through `mutate`. STATIC like
  // the SVG doors: an engine without the message answers an outcome
  // (`applied: false` with the reason), never a throw. paged.image's
  // Layer menu offers it for the PSD it has open.
  "document.placePsdLayers@1",
  // Engine ADR 1008 — the ordered effect stack. The vendored wire and
  // catalog carry `frameEffectStack` (and the fill / stroke / content
  // twins): the whole stack as `{ type: "effectStack", value: { entries } }`,
  // one write and one undo step per gesture, with the stack-only effects
  // (Gaussian blur, outline stroke, colour and gradient overlays,
  // reflection, soft edge, noise, colour adjustment) on the object target.
  // STATIC like the fill rule: additive at protocol 76, so an older engine
  // refuses the path (an outcome) and reads no row. A bundle that would
  // otherwise bake an effect into pixels asks this flag first.
  "document.effectStack@1",
  // Engine ADR 1042 (protocol 78) — live vector effects: the vector kinds
  // on `frameEffectStack`, `groupEffectStack` (a group's Pathfinder
  // effect) and the `expandAppearance` op. STATIC: the worker handshake
  // pins protocol 78, which applies them.
  "document.vectorEffects@1",
  // Engine ADR 1053 (protocol 78) — stroke styles: the `widthProfile` and
  // `brush` kinds on `frameEffectStack` draw the item's stroke as a
  // variable-width band or a brush's artwork along the path. STATIC: the
  // protocol-78 handshake of an engine that carries the two kinds.
  "document.strokeStyles@1",
  // Engine ADR 1043 — native appearance: several fills and strokes on one
  // page item. The vendored wire and catalog carry `frameAppearance` (the
  // whole layer list, `{ type: "appearance", value: { layers } }`, one
  // write and one undo step per gesture) and `frameAppearanceLayer` (one
  // layer by index, `{ type: "appearanceLayer", value: { index, layer } }`).
  // STATIC like the effect stack: additive at protocol 78, so an older
  // engine refuses the paths (an outcome) and reads no row. paged.draw
  // asks it before it moves an appearance off its metadata stack.
  "document.appearance@1",
  // Engine ADR 1037 — an image frame's filter stack: `frameImageAdjustments`
  // (a list of `RasterOp`: exposure, levels, curves, hue/saturation,
  // recolor, duotone, black & white, sharpen, blur, posterize, threshold,
  // invert, channel mixer, colour replace) reads and writes through the
  // ordinary property doors on a rectangle, oval, polygon or anchored
  // picture. STATIC, like `document.fillRule@1`: the
  // path and its `imageAdjustments` value are additive at protocol 77, so
  // an older engine refuses the write as an unknown path (an outcome) and
  // reads no row. A bundle that would otherwise bake a picture fix into
  // the pixels (paged.slide's DrawingML picture effects) asks it first.
  "document.imageAdjustments@1",
  // Extensions ADR 345, amendment 1 (C6) — the media door over engine ADR 1027's movie
  // and sound frames: `host.media.read` (a frame's medium, its bytes or
  // URL) and `host.media.store` (keep media bytes in the document).
  // STATIC: `frameMedia` is additive at protocol 78, so an older engine
  // reads no row (`read` answers null) and refuses the write.
  "document.media@1",
  // Engine ADR 1007 — paint model v2. The vendored wire carries a gradient
  // stop's `opacityPct` and inline `color` (`createGradient` /
  // `editGradient`), the `"Conic"` kind, `frameGradientStrokeMode`
  // ("Within" / "Along" / "Across") and `frameGradientFillStart`; the
  // `gradientDetail` read answers them. STATIC, like `document.fillRule@1`:
  // all additive at protocol 76, so the handshake does not prove the engine
  // has it — an older engine drops the stop fields (an opaque, swatch-only
  // ramp) and refuses the paths. paged.draw's SVG importer asks it before
  // writing a gradient with inline, translucent stops.
  "document.paint2@1",
  // Engine ADR 1048 — gradient meshes and freeform gradients. The vendored
  // wire carries `frameFillMesh` (`Value` `fillMesh`: a `MeshFillSpec`, a
  // grid of Coons/tensor patches or freeform points and lines, points in
  // the frame's inner coordinates; `null` clears it back to the swatch).
  // STATIC, like `document.paint2@1`: additive at protocol 76, so an older
  // engine refuses the path.
  "document.meshFill@1",
  // Engine ADR 1041 — pattern swatches. `createSwatch` / `editSwatch` take
  // `SwatchSpec.pattern` (a `PatternSpec`: tile, items, tile type,
  // spacing, overlap, placement) and keep it under a `Pattern/…` id; a
  // frame shows it by naming the id in `frameFillColor` /
  // `frameStrokeColor`; `framePatternTransform` moves it per frame; the
  // `swatches` collection lists it with kind `"pattern"`. STATIC, like
  // `document.meshFill@1`: additive at protocol 76, so an older engine
  // refuses the field and the path. paged.draw's Pattern Options ask it
  // before saving a pattern swatch.
  "document.patternPaint@1",
  // The PDF export door (`host.documents.exportPdf`): the engine's export
  // session (begin, one page per call, finish) over the editor's client,
  // one loop for every host (`doors-pdf-export.ts`). STATIC: the session
  // messages are the engine's since protocol 51; gated on
  // `capabilities.documents.export`.
  "documents.exportPdf@1",
];
