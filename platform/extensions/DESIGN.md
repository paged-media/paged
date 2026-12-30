# The Paged Plugin SDK — API design (v0.2)

**2026-06-06 · status: implemented in this repo · informed by:** the
paged.draw build-out (plugin-draw `BREAKAGE_LOG.md` B-01…B-13), the
paged.web concept (`plugin-web: docs/concept.md` §9.1),
an audit of `editor/apps/canvas` (61 panels, registries, gesture spine,
bundle prototype, cockpit) and `core/` (wasm surface, Operation channel,
Boa, hit-testing), and the brand system (`brand/editor/ui_kits/editor`).

This document is the deliberation; the code in `packages/` is the
contract. When they disagree, fix one of them in the same change.

---

## 1. What the SDK is for

Two first-party plugins define the existential test (companion papers):
**paged.draw** proves the platform hosts a _tool_ (gestures, path
mutations, overlays, panels); **paged.web** proves it hosts a _foreign
document model_ (a new object type, an embedded engine, diagnostics,
assets). The SDK is the narrowest surface that lets both be built out of
repo — everything else is deliberately absent.

The corollary (paper §9, and the strongest lesson from Adobe CEP→UXP):
**nothing enters the surface speculatively.** Every member below maps to
a proven consumer need, cited as `[draw B-NN]` or `[web §9.1.N]`.

## 2. Design tenets

1. **Types from the API, values from the host.** `@paged-media/plugin-api`
   is _type-only_. Every runtime value a bundle touches arrives through
   `BundleHost` at `activate()`. Consequences: bundle module graphs stay
   host-free (unit-testable without React/wasm), and the same bundle
   source runs in-process today and behind an isolate RPC later — the
   host object is the thing that gets proxied, not the bundle.
2. **Facades, not object-graph leakage.** Bundles never see the raw
   registries or the raw `CanvasClient`. Raw registries would let a
   plugin unregister core contributions; the raw client exposes 100+
   methods we'd freeze by accident. The host hands _scoped facades_
   that (a) enforce the namespace rule, (b) track every registration
   for automatic teardown, (c) define the freeze candidate. Prior art:
   VS Code's `vscode.*` + `ExtensionContext.subscriptions` (good);
   Figma's ambient `figma.*` global (bad for multi-plugin isolation —
   we take the handle-passing shape instead).
3. **Disposable by default; deactivation is structural.** Everything a
   bundle registers returns a `Disposable`, and the host _also_ tracks
   it. `dispose()` on the bundle handle must leave the shell exactly as
   found — the platform-honesty smoke test is enforced by construction,
   not convention.
4. **Snapshots + events, never live objects.** State crosses the
   boundary as serializable snapshots; changes arrive via `onDid*`
   subscriptions. This is the RPC-readiness rule: anything that
   couldn't be `structuredClone`d (React elements, class instances with
   methods) is either a declared v0 exception (see §6) or doesn't cross.
5. **Expected failures are results, not throws.** `document.mutate()`
   resolves to `{ applied: true | false }` — mirroring the editor's
   mutate-never-throws convention and keeping undo/validation semantics
   in one place (the engine).
6. **Capability detection over version sniffing.** `host.supports("…")`
   answers "can I?", `apiVersion` ranges answer "may I install?". Both
   exist because they fail differently: supports() degrades gracefully
   at runtime, the manifest range fails loudly at load.
7. **One namespace rule, plus the capability gate (W3.10).** Every
   contributed id is `<manifest.id>.<anything>`, enforced at the facade
   with a thrown error (loud during dogfooding). That same chokepoint
   now also runs the **capability gate**: a door a bundle USES must be
   DECLARED in its manifest (§11). The namespace rule fires FIRST (the
   outer guard); the capability gate is the stricter policy the
   trust-line record (W0.11) promised — advisory → enforced.
8. **Native UI by construction (v0 = convention, v1 = schema —
   LANDED).** Panels are expert-leaf React composed from
   `@paged-media/ui` primitives and the `--pg-*`/`--chrome-*`/
   `--status-*` token layer; icons follow the 24×24/currentColor/
   1.5–1.9-stroke rule. The declarative panel schema stays a _catalog_
   concern [draw B-01] — the SDK adopts it, never invents a rival. W3.1
   landed that adoption: `host.contribute.schemaPanel` +
   `host.bindings`, rendered host-side from the catalog (§12).

## 3. The package layering (unchanged from v0.1, sharpened)

| Package                   | Role                                                                                                                              | Discipline                                                                                |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `@paged-media/plugin-api` | the contract: manifest, lifecycle, `BundleHost`, curated wire/contribution type re-exports                                        | **type-only**, frozen at v1                                                               |
| `@paged-media/plugin-sdk` | the runtime: `createBundleHost` (the in-process host adapter), `loadBundle`, gesture helpers, version negotiation, `defineBundle` | value code; faster-moving; owns `API_VERSION` (the api package can't — it has no runtime) |
| `@paged-media/plugin-cli` | validate/package tooling                                                                                                          | zero-dep ESM                                                                              |

The non-obvious move: **the host adapter lives in `plugin-sdk`, not in
the editor.** `createBundleHost(getEditor, manifest)` is a pure function
over the editor handle — the editor's only job is one `loadBundle()`
call per bundle. This keeps the entire contract implementation in this
repo (reviewable, versioned with the types it implements) and makes the
isolate migration a _second implementation of the same interface_
(`createBundleHostProxy` over RPC), not an editor refactor.

## 4. The `BundleHost` surface, area by area

Each area lists its justification. Reserved areas are typed and
documented but throw `PluginApiNotImplemented` — visible seams, never
fake-interactive (brand honesty rule applied to API design).

### 4.1 `host.manifest`, `host.log`

Own manifest (read-only) and a namespaced logger. The logger is the
seed of the **diagnostics channel** [web §9.1.4] — same sink, levels,
plugin-id prefix; the problems-panel UI consumes it later.

### 4.2 `host.contribute` — the contribution surface

`tool / panel / command / keybinding / overlay`, each `(c) => Disposable`,
each namespace-checked. These wrap the five proven registries
(`ToolContribution` with `gesture()` factories _is_ the tool API — it
carried the whole pen/anchor build [draw D2]).
`editContext` [draw B-02, web §8] and `objectType` [web §9.1.2] — the
last two reserved doors — LANDED (W3.2, 2026-06-07). A bundle registers
an `EditContextContribution` (`{ type, entry, matches?, toolIds?,
panelIds?, onEnter?, onExit? }`) or an `ObjectTypeContribution`
(`{ type, matches, editContextType?, bakedFallback }`). Capability-gated
on the OBJECT arrays `contributes.editContexts[]` /
`contributes.objectTypes[]` (the `type` — a content-type NAME, not a
namespaced id — must be declared; the namespace rule does not apply, the
capability gate is the only gate). The SDK adapter STAMPS the bundle's
own `x-paged:<id>` `metadataKey` so the shell resolves the candidate's
`metadata` from THIS plugin's envelope only. The SHELL owns the edit-
context STACK (Esc pops one level), the breadcrumb, the tool/panel swap,
and the SELECTION-SPACE write-scope (`EditContextRegistry` +
`resolveDoubleClick` router: object types claim a double-click FIRST by
metadata, edit contexts by KIND second, group descent last). True
engine-level subtree isolation is the isolate's job (documented residual,
draw B-02). The headless harness records both
(`editContextsContributed()` / `objectTypesContributed()`).

### 4.3 `host.document` — read broadly, write through one door

- `mutate(m: MutationInput): Promise<MutationOutcome>` — _the_ write
  door. Undo/validation/collab semantics stay engine-owned.
  `MutationInput = Mutation | PendingMutation` (§4.3a) — a WIDENED
  accepted input, which is additive: every `Mutation` still passes.
- `mutateWithBytes(m, bytes, { transfer? })` — the same door, same gates
  and outcome, with the bytes of the first `replaceImageBytes` whose
  `bytes` is `[]` crossing as a `Uint8Array` (protocol 66, ADR 320).
  Without the host seam `PagedEditor.mutateWithBytes` the SDK splices
  `Array.from(bytes)` into that slot and calls `mutate`;
  `document.mutateBinary@1` reports the binary lane.
- reads: `collection(name)`, `meta()`, `pathAnchors(id)`,
  `hitTest(pageId, pt, filter)` [draw: scissors/anchor tools],
  `elementGeometry(ids)`, `tree()`,
  `planarRegions(elementIds, point?)` (§4.3c).
  Since 0.74.3-canary.16 (engine WP2.7, additive) the `spreads` collection
  names each spread's pages (`pageIds`) and its top-level items with the
  page each sits on (`members`, by `elementGeometry`'s centre rule; `null`
  on the pasteboard), and a `pages` row carries its place in the spread
  (`indexInSpread`, with `pageOrigin`), its spine side (`bindingEdge`) and
  its inside / outside margins (`marginInsidePt`, `marginOutsidePt`) beside
  the physical four. Older engines omit the fields.
- `undo()` / `redo()` — shared history, no plugin-local stacks.
- `onDidChange(l)` — typed events for every committed change (every panel
  audit showed this exact subscribe pattern, hand-rolled 20+ times in
  `apps/canvas/src/panels`): `mutationApplied | undoApplied | redoApplied`,
  and since 0.2.55 a canvas gesture's commit (`gestureCommitted`) and a
  script run (`scriptResult`, `pagesUnknown`: the engine names no pages).
  `document-change.ts` is the one definition; the parent index and the core
  object model follow the same set, and the headless client broadcasts
  these replies as the editor's does. Flag `document.onDidChange@2`;
  ADR 327. Since 0.2.58 (engine 0.71.13, core ADR 159) the event follows
  what the reply says, keyed off presence: a gesture that resized one frame
  carries its `reflow`; a script with `writes: 0` only read and is no
  change; a script that wrote reports the reply's `pageIds`. A reply
  without those fields (an older engine) keeps the fallback. Flag
  `document.onDidChange@3`.
- `onDidOpen(l)` [W-22] — a document became the active one (File ▸ Open,
  File ▸ New, a native-document open): the client's `documentLoaded`
  broadcast, narrowed to `{ docId, pageCount, pageIds, pageSizesPt }`.
  Bundles that keep per-document state (paged.web's render cache and
  parts index, paged.sheet's workbook) used to subscribe to the raw
  client message through `host.editor`. Static flag
  `document.onDidOpen@1`: every host posts the message on every load.
  Gated on `document.read`; a document already open at activation is not
  replayed.
  Where the host holds several documents it fires for a switch too, with
  `returning: true` for one that was active before (ADR 1117).
- `activeId()` / `onDidChangeActive(l)` — which document is on screen, and
  each change of it, before `onDidOpen`; null with none open. Flag
  `document.active@1`. `host.forDocument(id)` is the host with its document
  doors kept on one open document (`document.forDocument@1`).
- `getDocumentMetadata()` / `setDocumentMetadata(envelope | null)`
  [W-21] — the element carrier's twin on the DOCUMENT, for state that
  belongs to no frame (paged.web's document-wide values). Same key
  (`x-paged:<manifest id>`), same envelope, same engine gates (namespace,
  caller, 64 KiB); the write is one `setDocumentMetadata` mutation, so it
  is undoable and fires `onDidChange`, and the read answers from
  `DocumentMeta.pluginMetadata` (absent on a pre-v69 engine → `null`).
  Persisted in a `.paged` document; from protocol 70 an `.idml` export
  keeps it as a `Properties/Label` entry on the designmap's `Document`.
  Static flag `document.documentMetadata@1`. A raw `mutate` naming another
  plugin's document (or page) key is refused like a foreign element key.
- Never another plugin's key, on either write door (engine ADR 1343,
  amendment 1): the raw `mutate` checks it (`labels.ts`), and every
  `host.model` run carries the bundle's id to the engine as
  `paged.runAs(<id>)`, which holds the run's writes in the `x-paged:`
  namespace to the bundle's own key whatever a call names as its caller.
  The document's PLAIN labels (any key outside `x-paged:`, the script label
  `Label` among them) a bundle writes through the model under
  `capabilities.document.write`, as a `paged.*` script does.

Capability note: this is the "read-broad / write-scoped" default. v0
enforces namespace only; write-_scoping_ (subtree restriction) attaches
at this same `mutate` chokepoint when edit contexts land.

### 4.3a Protocol-ahead mutation ops (`PendingMutation`)

**Finding, stated plainly:** `mutate` payloads are NOT structurally open
— `Mutation` is a typed, CLOSED, `op`-discriminated union. It is also
GENERATED: `plugin-api/src/wire.d.ts` is vendored verbatim from the
PUBLISHED `@paged-media/canvas-wasm` (stamp: `0.51.0` = protocol 51) and
guarded by `scripts/sync-wire.mjs --check`, a hard CI gate on content
drift OR a stale stamp. So a new engine op cannot simply be typed in:
hand-editing the vendored copy would BREAK the gate, and a vendored file
that no longer matches its source is not a passing check.

Core is at **protocol 57**, unpublished. Eleven ops landed there that
bundles need now, mirrored HAND-WRITTEN in `plugin-api/src/mutations.ts`
— byte-equal to the tsify output the v57 build emits:

| op                    | args                          | consumer                                                                                        |
| --------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------- |
| `closePath`           | `{ elementId, subpath? }`     | paged.draw Wave B — close an open subpath (the inverse of `pathOpenAt`'s scissors cut)          |
| `joinPaths`           | `{ elementId, otherId }`      | paged.draw Wave B — weld two open single-contour paths (InDesign's Join)                        |
| `pasteInto`           | `{ containerId, childId }`    | B-18 nested content — nest a top-level page item in a container frame                           |
| `releaseFrom`         | `{ childId }`                 | B-18 — pop a nested child back to top level                                                     |
| `pathfinderDivide`    | `{ elementIds }`              | B-22 (v57) — paged.draw's `Pathfinder: Divide` command (`commands/pathfinder-region.ts`)        |
| `pathfinderTrim`      | `{ elementIds }`              | B-22 — paged.draw's `Pathfinder: Trim`                                                          |
| `pathfinderMerge`     | `{ elementIds }`              | B-22 — paged.draw's `Pathfinder: Merge`                                                         |
| `pathfinderCrop`      | `{ elementIds }`              | B-22 — paged.draw's `Pathfinder: Crop`                                                          |
| `pathfinderOutline`   | `{ elementIds }`              | B-22 — paged.draw's `Pathfinder: Outline`                                                       |
| `pathfinderMinusBack` | `{ elementIds }`              | B-22 — paged.draw's `Pathfinder: Minus back`                                                    |
| `pathfinderFaces`     | `{ elementIds, faces, mode }` | B-22 — paged.draw's Shape Builder commit (`handlers/shape-builder.ts`), fed by §4.3c's face ids |

The seven v57 ops are the REGION row: where the vendored
`pathfinderBoolean` (Shape Modes) combines paths into one, these resolve
the planar ARRANGEMENT of the inputs — the same arrangement §4.3c reads
— and operate per face. `elementIds` is **top-to-bottom** (index 0
frontmost), the convention `pathfinderBoolean`'s `kept`-is-top already
sets; the order is load-bearing, so a consumer derives it from paint
order rather than guessing. The editor's **Pathfinder panel** is the
downstream surface these light up.

This is the same shape as DOC-03's `StoryContent` (protocol v54), which
ships hand-written in `host.ts` ahead of its vendoring. The union stays
sound throughout: when canvas-wasm 0.57 publishes and `sync-wire.mjs`
runs, `Mutation` ABSORBS these and `PendingMutation` collapses into a
subset of it — it never contradicts the vendored union.

**Honest limits, recorded:**

- A protocol-ahead op is NOT gated by `host.supports()`. The gate is the
  worker's protocol version, which the client handshake already checks
  (`protocolMismatch`); an op a pre-v56 (resp. pre-v57) worker can't
  deserialise comes back as a non-applied `MutationOutcome`, never a
  silent no-op.
- They cannot ride the vendored `batch` op (`args.ops: Mutation[]`)
  until the re-sync — issue separate `mutate` calls.
- The narrow `PagedClient.mutate` handle (editor.ts) is DELIBERATELY not
  widened. Widening a handle demands more of every host than the
  published wire promises; instead the adapter carries one commented
  cast at the single call site (`host-impl.ts`), which disappears on
  re-sync.

### 4.3b `host.nativeDocument` — the whole-native-document door [ADR-022]

The privileged, isolate-safe surface an import/export plugin needs to
speak in terms of the WHOLE Paged-native document, replacing the
`host.editor.client` escape hatch (§4.9) for that job.

- `readModel()` / `readComposition()` — raw bytes of the core-owned
  native parts (`paged/core/model/document.pgm`,
  `…/composition/document.pgd`), or `null` when the document carries no
  such part. Cross-namespace reads — NOT a plugin's own `host.parts`
  subtree (§4.6), which is why they are separately gated.
- `listParts(prefix?)` — the `paged/core/` native part paths present.
- `open(bytes)` — replace the active document by loading a
  native/importable package (the IDML importer produces these bytes from
  a `.idml`, then hands them here). Forwards to `client.loadDocument`.

Capability note: two grants under `capabilities.document` —
`readNative` (the reads) and `openNative` (the whole-document replace),
kept SEPARATE because `open` is far more powerful than reading. Restrict
to first-party / trusted-publisher bundles. Always present: honest `null`
/ `[]` / reject with `supports("document.readNative@1"|"…openNative@1")`
false when the host injects no `nativeDocument` backend. The headless
host (`createHeadlessHost`, and so `paged-node`) injects one over the
engine: the reads through the part wire ops, `open` = direct load + the
`documentLoaded` fan-out (`nativeDocument: false` leaves it out). This is the
core-side door ADR-022 pairs with the IDML adapter leaving the engine —
the plugin imports/exports, the host owns loading.

### 4.3c `host.document.planarRegions` — the region read door [B-22 · K-11]

`planarRegions(elementIds, point?): Promise<PlanarRegionsResult>` — the
level BELOW element hit-testing: the FACES of the planar arrangement the
inputs form (the areas their overlapping outlines divide the plane
into). Core shipped it in protocol v57 as
`RequestPlanarRegions → PlanarRegions`; K-11 is the facade for it.

**Consumer (the promotion rule):** paged.draw's region **Shape Builder**
(`draw-bundle/src/handlers/shape-builder.ts`) — hover query per
pointermove (`point` form), one full enumeration per gesture scope
(`point`-less form), then a single `pathfinderFaces` commit built from
the face ids — and the six **`Pathfinder: <verb>` commands**
(`commands/pathfinder-region.ts`), whose `elementIds` come from the same
arrangement. Both reach the engine today through the marked v0 escape
hatch `host.editor.client.send({ kind: "requestPlanarRegions" })` (§4.9)
— the same precedent `measure.ts` set for `requestNearestPathPoint`,
and the gap this member closes. The editor's **Pathfinder panel** is the
downstream surface. With `point` the engine answers the single face
under it (N point-in-path tests + one region materialisation) instead of
enumerating everything — the reason the argument is on the contract and
not simulated by the consumer.

**Why the door answers a RESULT, not a face array.** The result carries
a REFUSAL channel, and flattening it would be the one dishonesty this
door cannot afford:

- `found: false` + `reason` — the query could not be answered at all:
  no document, an id that doesn't resolve, or more than the kernel's
  `MAX_PLANAR_INPUTS` (1000) inputs / more than 100 000 faces / past the
  work budget (engine ADR 1019). The engine
  REFUSES rather than truncating, and a caller that rendered that as an
  empty face list would tell the user "these paths divide into nothing".
  paged.draw already surfaces `reason` verbatim on a status binding;
  the contract must keep that possible.
- `complete: false` — the listed faces are all REAL but do not tile the
  union (the enumeration missed a sliver). Always `true` for a point
  query: one face is not a tiling claim.
- `inputCount` — what the arrangement was actually built from.

**Coordinates, stated:** faces come back in the RAW path space
`pathAnchors` reports — per-element `itemTransform`s are NOT composed in
(the arrangement runs on the anchors as stored, exactly like
`pathfinderBoolean`). A consumer drawing faces on canvas maps them with
the frontmost input's `itemTransform`. Face **ids are stable for the
same input set**, which is what lets a hovered id ride straight into
`pathfinderFaces` — and only for that set, so a stale face list is
refused by the engine, not silently ignored.

**Capability + flag.** A pure read, gated on `capabilities.document.read`
like every other read door. `supports("document.planarRegions@1")` is
STATIC and means exactly one thing: this SDK's document surface
implements and forwards the door. It does NOT claim the host's engine
carries v57 — the vendored wire is still 0.51, so that answer is
per-call: a host whose engine predates the door (or any channel failure)
comes back as `{ found: false, reason: … }`, never a throw and never a
fake empty face list. Same honesty split as §4.3a's mutations: the
engine-level gate is the worker handshake, not `supports()`. Two casts
in the adapter (request kind out, reply kind in) carry the v57 wire
until `sync-wire.mjs` re-vendors canvas-wasm 0.57 — the same
single-seam discipline as the `mutate` cast.

**Not yet consumed.** paged.draw keeps its escape hatch until this SDK
change publishes as a canary and the bundle repins; the door is built
and tested here first (`test/planar-regions.spec.ts`), which is the
sequencing every promoted member follows.

### 4.3d `host.document.parentOf` — the parentage read door [C-16]

`parentOf(id): Promise<ElementId | null>` — the nearest ANCESTOR that is
itself an addressable element (a group today: the only element kind that
nests page items), `null` when there is none.

**Consumer (the promotion rule):** paged.draw's `selectParentGroup`
command (`draw-bundle/src/commands/select-parent-group.ts`), which climbs
to the containing group on every press. Its module header already records
the gap in its own words — _"there is no per-element
`document.parentOf(id)` read — this command re-reads the WHOLE tree per
invocation, which is O(document) on every press … a targeted parent read
door is the RFI candidate"_. This is that door. The bundle's pure
`parentGroupOf(roots, target)` walk stays exported for its conformance
spec; what changes is that the command stops paying for a full tree walk
per keystroke.

**No core door was needed, and that is the finding.** The
`requestSceneTree` → `sceneTree` reply the `tree()` door already reads
carries the FULL parentage: nodes nest, and every addressable node
carries its `ElementId`. The gap was never "the engine can't tell us" —
it was "the facade offers no per-element question, so every consumer
re-derives the whole answer". So `parentOf` is served ENTIRELY host-side,
by this SDK, over the existing wire query. **No engine change, no
protocol bump, no new wire op** — which also means the flag
`document.parentOf@1` is STATIC in `HOST_FEATURES` (like
`document.tree@1`) rather than per-call like `planarRegions` (§4.3c).

**How it avoids being the same O(document) with extra steps.** The
adapter derives a child→parent index ONCE from a scene-tree read and
holds it, dropping it when the document changes (`mutationApplied` /
`undoApplied` / `redoApplied` / `documentLoaded`, subscribed lazily on
first use so a bundle that never asks pays nothing). The walk therefore
happens once per EDIT rather than once per PRESS, and a burst of presses
costs one query — asserted directly (`test/parent-of.spec.ts`, "costs ONE
scene-tree read across repeated presses").

**Honest ceiling, stated:** a derived read is exactly as fresh as the
thing it derives from. `parentOf` is as fresh as `tree()` and no fresher;
a host that never announces a change would serve a stale index, the same
staleness a consumer's own cached `tree()` would have. A failed scene-tree
read caches an EMPTY index rather than leaving it unset — a broken channel
must not turn into a rebuild storm on every press, which is the cost this
door exists to remove.

**What `null` means (three cases, deliberately merged):** the element is
top-level (its container is a Page/Spread row, which carries no
`ElementId` and is not a selection target — so those rows are
_transparent_: a frame inside a group inside a page answers the GROUP);
the id does not resolve; or the address is structural (`storyRange`,
`table`, `tableCell` — those never nest in groups, and answer without a
read at all). A caller that needs to tell them apart still has `tree()`.
A pure read, gated on `capabilities.document.read` like every other.

### 4.3e `host.render` — page and item images [ADR 323 · ADR 338]

`render.snapshot(pageId, options)` draws a page with the engine's own
renderer (`render.snapshot@1`: a whole page as a PNG, items left out on
request). `render.snapshot@2` adds what a feature that works on PIXELS
needs: `only` (the named items alone, in their stacking order — a story
by its `storyRange` draws its whole thread), `clip` (a page region in pt,
grown to whole pixels and answered as `region`), `dpi`, `format: "rgba"`
(straight-alpha RGBA8 in `rgba`), `background: "transparent"` and `trim`
(crop to what was drawn — the one way to learn what a stroke and its
effects cover). `render.element(id, { dpi, format, background })` is one
item, cropped to it; plugin-sdk's `rasterizeElements(host, ids, { ppi })`
does several and answers the `insertFrame` bounds that put the image
exactly over them.

**Consumer (the promotion rule):** paged.draw's Object ▸ Rasterize…
(`draw-bundle/src/commands/rasterize.ts`), one undo step; paged.image's
type layers and vector smart objects are the next two.

**Honesty across engines.** The fields are additive on protocol 76, so an
engine before them answers a whole-page PNG. The SDK returns `null` where
the reply cannot be what was asked (no `rgba`, no `region`), never the
wrong image, and the flag stays static like @1. The worker's GPU snapshot
path draws only v1 requests; any @2 option is drawn on the CPU rasterizer.

**A story the document does not hold** [ADR 342 · `render.story@1`].
`render.story(pageId, story, { dpi, format, marginPt, trim })` lays out a
`RenderStory` — paragraphs of styled runs, a frame `bounds` (pt), an
optional `firstBaseline` — with the engine's text stack and the document's
fonts, and draws it alone on a transparent ground, cropped to what it
draws: an engine-made copy of the document holds it, the document gets no
item, no id and no undo step. paged.image's type layers are made of it
(their text lives in the image; the engine lays it out). The reply's
`story` flag is what tells it apart from an engine that ignored the field
and drew the page: the door answers `null` then.

### 4.4 `host.selection`, `host.viewport`

`selection.get()/set()/onDidChange` (the post-insert select pattern
every drawing tool needs) and `viewport.camera()/pxToPt(px)` (the
zoom-constant-tolerance idiom from `pencil/scissors/pen` — [draw B-11]
showed every tool re-derives it).

Since protocol 77 (editor ADR 287, Rotate View) the camera snapshot — here
and in `OverlayProps.camera` — carries an optional `rotation` (radians,
clockwise on screen; absent = 0): the screen shows
`scale · R(rotation) · doc + (tx, ty)`. Overlays are drawn under that
transform already and pointer positions reach tools in document space, so
only a contribution placing screen-space HTML needs to read it.

### 4.5 `host.overlay`

`setToolPreview(shape | null)` — the polyline/rect/path preview signal
(the one overlay channel that exists [draw B-07]). Scene layers and
retained plugin overlays are the P2 channel; reserved, not faked. The
same channel takes a LIST through `setToolPreviews` (§4.5a) — that member
is what retires the single-slot trade this one imposes.

**The TEXT primitive (`ToolPreviewText`)** — closes the RFI gap "the
overlay channel carries shapes only, no text primitive". Consumer:
**paged.draw's Measure tool readout** (an on-canvas length/angle HUD was
a binding — impossible with shapes alone); future consumers: the
Dimension tool, crop HUDs, Ruler markers. `{ kind: "text", pageId, x,
y, text, size?, anchor?, background? }` — `kind` is the vocabulary's
first explicit discriminant (older variants discriminate structurally;
new primitives get one). `x`/`y` are in the SAME page-local-pt space as
every other preview variant; the host renders the label at constant
SCREEN size (its page-caption idiom), sanitizes to plain text (control
chars stripped, no markup), and `background: true` adds a small backing
plate for legibility. A pure pass-through in the adapter on the
existing channel — probe `supports("overlay.text@1")` (static, like
`overlay.toolPreview@1`: the renderer ships in the same host release
that bumps this SDK).

### 4.5a `host.overlay.setToolPreviews` — the multi-shape preview [K-9]

`setToolPreviews(shapes | null)` — publish MANY preview shapes at once,
rendered in array order (first = bottom-most). The channel `setToolPreview`
opened is SINGLE-SLOT (one `ToolPreviewShape`, last write wins, one node
rendered), which meant a tool could show geometry **or** a label, never
both.

**Consumers (the promotion rule), both naming the gap in their own code:**

- paged.draw's **Measure** (`draw-bundle/src/handlers/measure.ts`) — its
  header says it outright: _"`overlay.setToolPreview` is a SINGLE-SLOT
  channel … the frozen line is traded for the frozen numbers; that trade
  is named here rather than hidden. A multi-primitive preview channel is
  the follow-up RFI item."_ With this door the measured segment and the
  `"124.60 pt · 53.1°"` readout ride together; the pointer-up SWAP goes
  away.
- paged.draw's region **Shape Builder**
  (`draw-bundle/src/handlers/shape-builder.ts`) — _"Single-slot channel:
  the hovered FACE outline wins … the gesture polyline stands in when the
  pointer is over no face."_ It can highlight ONE face; it cannot shade
  the whole COLLECTED set, which is the interaction's actual feedback.

**Why an array and not a second annotation slot.** A dedicated
annotation/label slot fixes Measure (one geometry + one label) and does
nothing for Shape Builder, which needs N outlines of the SAME kind shaded
simultaneously. The array is the only shape that serves both named
consumers, and it stays in the existing vocabulary — no new primitive,
no second render path, no z-ordering vocabulary to invent.

**Why a new member and not a widened `setToolPreview` parameter.**
Widening the parameter to `shape | shape[] | null` would be smaller on
paper and worse in practice for two reasons. (1) _Silent mis-render_: the
existing renderer discriminates the variants structurally (`"cells" in
p`, `"anchors" in p`, …); an array satisfies none of them and falls
through to the rect branch, so a bundle built against a new SDK on a host
with an older renderer would draw garbage rather than degrade. (2) _A
static flag is then forced_: one member cannot report which arity the
host actually renders. A separate member lets
`supports("overlay.multiPreview@1")` be **DYNAMIC** — present-when-wired,
exactly like `rendering.sceneLayer@1` / `text.measure@1` / `images` —
because the sink is an OPTIONAL member on the editor handle
(`PagedEditor.overlaySignals.setToolPreviews?`). That is the honest
difference from `overlay.text@1`, whose flag is static.

**Additive, in all three directions.** `setToolPreview` is untouched and
every existing caller keeps working, including every one of the editor's
own built-in tool handlers. The handle member is optional, so an older editor
still satisfies `PagedEditor`. And when the sink is absent the door does
NOT throw or no-op: it forwards the FIRST shape through the single slot —
the pre-K-9 behaviour each consumer used to hand-code, now done once in
the adapter.

**One slot, two writers.** `setToolPreviews` REPLACES the slot's content;
`null` _and_ `[]` clear it, so a bundle's teardown path is the same on
either host. It is deliberately not a second overlay layer: that would
resurrect z-ordering between the layers and double the teardown paths for
no consumer's benefit. Shapes may address different pages — each carries
its own `pageId` and the host resolves the page rect per shape. Same
`capabilities.rendering ∋ "overlay"` gate as the single-shape write: one
channel, one gate. The headless harness wires the sink (so the flag is
true and `lastToolPreviews()` records the list), which is what makes
"geometry AND label at once" conformance-assertable without a browser.

### 4.5d `host.overlay.layer` — retained per-bundle layers [W-20]

`layer(id?) → { id, set(shapes), clear(), dispose() }` — overlay shapes
that STAY until the bundle changes them, in the same `ToolPreviewShape`
vocabulary, rendered by the host's preview renderer. §4.5a argued
against a second layer for the TOOL preview, and that still holds: a
tool's in-progress preview is one thing at a time. A bundle's retained
marks are not. paged.web draws an in-frame text caret and an outline
highlight; on the single slot each write erased the other, and any
active tool's preview erased both. `contribute.overlay` can hold them but
needs a React component, which is no answer for a data-only (isolate-
bound) bundle.

- **Order:** layers stack in CREATION order (first = bottom-most) and
  keep their place across `set` / `clear`; all of them draw below the
  tool-preview slot, so a tool's feedback is never hidden by a retained
  mark. The SDK registers the layer with `[]` at creation, which is what
  fixes the place.
- **Identity:** the host key is `<manifest id>/<layer id>`; a bundle
  cannot name another bundle's layer. A live duplicate id throws; ids
  are generated when omitted.
- **Lifetime:** every layer is in the bundle's disposable store, so
  deactivation removes them all.
- **Flag:** `overlay.layers@1` is DYNAMIC — true when the handle has both
  `overlaySignals.setOverlayLayer` and `removeOverlayLayer` (one without
  the other would leak a disposed bundle's shapes). Without them the
  handle is inert: never a throw, and never a fallback onto the
  tool-preview slot, which would erase the active tool's preview.
- Same `capabilities.rendering ∋ "overlay"` gate as `setToolPreview`.

### 4.5e `host.overlay.handles` and `host.transformBox` — handles the host hits [ADR 339]

Two doors that answer the POINTER for a bundle, so its handles behave like
the host's chrome without each bundle re-deriving screen metrics from the
camera (extensions ADR 339; the host tool is editor ADR 295).

- **The primitive.** `ToolPreviewHandle` (`kind: "handle"`, `shape` square /
  round / centre / rotateZone, `sizePx`, `active`) is a marker drawn at a
  constant SCREEN size at a page-local point — in the tool-preview slot and
  in layers. `rotateZone` draws nothing: it is a hit area.
- **Handle sets.** `host.overlay.handles(id?)` → `{ set(space, handles),
clear(), hitTest(pageId, pagePoint), dispose() }`. `space` is
  `{ pageId }` (page-local pt) or `{ element }` (the frame's content space:
  its box top-left, through its item transform, resolved at `set`). Radii are
  screen px (6, a rotate zone 28); earlier handles win an overlap; sets stack
  with the bundle's layers in creation order. Every pointer event of the
  bundle's own tools carries `hitHandle: { set, id }` over a handle, and a
  handle's `cursor` is the tool's cursor there unless the tool's `cursorAt`
  answers.
- **The transform box.** `host.transformBox.open({ pageId, quad, mode?,
reference?, toolId?, onChange?, onCommit, onCancel? })` draws a box (eight
  handles, the reference point; the rotate zones just outside the corners)
  over a quad the bundle owns, takes the pointer and keys of the bundle's
  tools while open (an open box makes the bundle's edit context dirty, so Esc and
  Enter end the box, not the context), and reports `{ matrix, quad, reference, mode, operation }`:
  `matrix` is a row-major 3×3 projective matrix from the box as opened to the
  box now (affine until a distort or perspective drag). Enter commits, Escape
  cancels; a press outside the box beyond the rotate zones reaches the tool;
  opening a second box cancels the first; `toolId` makes one of the bundle's
  tools the active one while the box is open. The modifiers and modes are the
  host Free Transform tool's (`freeTransform`, `constrain`, `freeDistort`,
  `perspective`). The host never touches the content: the bundle applies the
  matrix (paged.image resamples a layer through `geom.warp_projective`).
- **One geometry.** The box's hit order, metrics and drag arms are
  `transform-box.ts`, exported from the SDK root (`hitTestBox`,
  `operationFor`, `dragBox`, `homographyFromQuads`, `quadMap`, …); the host
  tool runs the same code.
- **Routing.** `contribute.tool` wraps each gesture handler the bundle's
  factory makes: the box first, then `hitHandle` stamping. A handler that
  never reads the field sees no change.
- **Flags.** `overlay.handles@1` and `host.transformBox@1` are DYNAMIC: true
  when the host renders overlay layers (the handle primitive ships with this
  SDK's host). Without them both doors still hit, route and report, and draw
  nothing. Gate: `capabilities.rendering ∋ "overlay"`.
- **Host-tool drags (ADR 1103).** `set.onHostDrag({ onStart, onMove, onEnd,
onCancel })` hands a press of the HOST's Selection or Direct Selection tool
  on one of the set's handles to the bundle, for a bundle without a tool of
  its own (slide's adjust handles on the host's selection). The host does
  nothing of its own with that press and writes nothing; the bundle writes
  its change on `onEnd` in one mutation (one undo step). The SDK registers
  one `HostHandleRouter` per bundle through the optional
  `overlaySignals.setHandleRouter`; `overlay.handles.hostDrag@1` is true when
  the editor handle has it. The harness plays the tool
  (`dragWithSelectionTool`).

### 4.5b `host.text` — measurement + the caret read door [S-13 · C-9]

`measureString(family, style, text, sizePt)` (S-13 — real engine-shaper
metrics when the editor wires `PagedEditor.text`, an honest estimate
otherwise; `supports("text.measure@1")` tells a bundle which it got) and
`caret(): TextCaret | null` (C-9). The caret door exists because a
text-inserting plugin had no way to read the user's insertion point —
**paged.data's first-insert placement** landed every freshly-placed
variable field at story start, offset 0 (RFI §6 D-01 residual). The
caret lives in EDITOR state (the text-editing layer), not the engine,
so the editor injects a reader via
`CreateBundleHostOptions.textCaret` (the clipboard/consent injection
shape); no backend → `caret()` is always `null` and
`supports("text.caret@1")` is false. The answered `offset` is in the
engine text-op convention (`ContentSelection` story-local offsets — the
same value `insertText.offset` consumes). Honest v1 gaps, by contract:
a RANGE selection answers its START (where a replace inserts); a
cell-qualified caret (table cell) answers `null` — cell-local offsets
must not leak as story-local. Both are a read door — no capability
gate (like `viewport`).

### 4.5c `host.shell` — panel actions + the two FILE doors [K-5 · K-10]

`openPanel`/`closePanel` (the cockpit owns placement; the SDK adapter
stays a pure function over the editor handle) plus the file pair:
`pickFile(options?) → PickedFile[]` reads bytes IN (K-5 / S-11), and
`saveFile({ suggestedName, bytes, mimeType? }) → boolean` hands bytes
OUT (K-10). Both are BYTE-level by design — no DOM `File` or `Blob` ever
crosses the contract, so a bundle stays isolate-ready — and both answer
an honest "nothing happened" value instead of throwing.

**Consumer (the promotion rule):** **paged.image**. It can compute an
adjusted PSD/PNG/JPEG, but with `pickFile` READ-only the only way out was
the Export Center's exporter registry — a document-level surface — so a
bundle could not offer "Save adjusted copy…" from its own panel. `pickFile`
without `saveFile` is a half-door: a plugin that ingests a file has no way
to give the edited bytes back.

**Shape: the mirror of `PickedFile`, field for field.** `PickedFile` is
`{ name, bytes, mimeType }`; `SaveFileOptions` is `{ suggestedName, bytes,
mimeType? }`. The one rename is deliberate — `suggestedName` says what
the contract can honestly promise: the host may sanitize or de-duplicate
it, and a bundle can never name a _path_ or a location. `mimeType` keeps
the picker's spelling so bytes picked from disk can be handed straight
back after an edit without re-keying the field.

**Why `boolean` and not `void` or a path.** A path would be a lie in a
browser host (there isn't one) and a liability in any host (a plugin that
learns filesystem locations is a new trust surface). `void` would hide the
frequent honest failure. `true` means the host ACCEPTED the bytes and
handed them to its save path; `false` means it did not — no saver wired,
the user declined, or the host refused. **Honest ceiling, stated in the
contract:** a host backed by the browser's anchor-download cannot observe
a user cancel, so `true` there means "delivered to the browser's download
path", not "a file exists on disk"; a File System Access backing can
answer a real `false`. Never a rejection: a refused save is a result, like
a refused mutation — a rejection would land as an unhandled promise in a
click handler.

**The flag is PER-MEMBER, unlike `shell.pickFile@1`.** A wired shell was
previously taken to imply the whole surface, so `shell.openPanel@1` and
`shell.pickFile@1` both flip on the option's presence. `saveFile` joined
the backend after host apps had already adopted the option, so
`supports("shell.saveFile@1")` is keyed on the MEMBER's presence
(`typeof shell.saveFile === "function"`). That forced a small structural
change: the option is now typed `ShellBackend` (the bundle-facing
`ShellSurface` with `saveFile` optional) and the bundle-facing surface
WRAPS it rather than BEING it — so a host app that predates the door
still injects a valid shell, and a missing member surfaces to a bundle as
`false`, never as _"host.shell.saveFile is not a function"_.

**No capability gate, for the same reason `pickFile` has none.** Neither
door reaches document state or another plugin's data; the host's own
dialog — the user choosing a file, or the browser's download — is the
consent step, and the host owns it entirely (name sanitization included).
A `capabilities.shell` tier is the follow-up if the isolate boundary ever
needs to budget these, not something to invent ahead of a consumer.

**Editor backing:** the app's existing anchor-download idiom, extracted
(not re-invented) — `apps/canvas/src/document/shell-file-saver.ts` now owns
blob→download and the Export Center's plugin-exporter delivery calls
straight into it, so plugin bytes leave the app through ONE mechanism.

### 4.6 `host.storage`

Namespaced KV (`paged.plugin.<id>.*`), JSON values. Needed by
paged.web's frame-options defaults and any tool's preferences; trivial
in-process (localStorage), trivially proxyable. Injectable backing for
tests/headless.

### 4.6b `host.network` — the consent door [paged.data D-03]

`requestConsent(origins, purpose) → ConsentResult` + `consentedOrigins()`.
The first plugin needing network is paged.data (external datasets;
`plugin-data: docs/concept.md` §11 — "the largest attack surface in the suite"), so the door is
designed against _its_ threat model, not a generic fetch. Three deliberate
choices: (1) **the manifest is the OUTER bound** — `capabilities.network`
declares a per-origin allow-list (or `"consent"` for author-supplied
sources); consent is the _inner_ gate, so a bundle can never request an
origin it did not declare. (2) **No fetch on open** — a document carrying
queries is treated as carrying code: external origins are inert until the
user reviews the data-source manifest (origins + purpose) and consents,
per-origin and rememberable. (3) **The host does NOT proxy bytes** — a grant
authorizes the _bundle's own_ reach (so the vendored DuckDB-WASM `httpfs`
connector works unchanged — connector breadth is the product); the editor
enforces the boundary with a CSP `connect-src` derived from the granted set.
The host adapter owns the consent _logic_ (allow-list check, the remembered-
grant store in `host.storage`, default-deny); the editor injects the consent
_UI_ via `CreateBundleHostOptions.consent` (a `ConsentBackend`). Absent a
backend the door denies every origin and `supports("network.consent@1")` is
false — the honest no-consent posture, mirroring `host.assets`. Editor
follow-up: the consent-prompt UI + the CSP enforcement. The host-proxied
`host.network.fetch` alternative was rejected (breaks DuckDB `httpfs`, adds a
large chokepoint for no isolation gain over CSP-per-grant). Full RFC:
[`docs/design/network-consent.md`](docs/design/network-consent.md).

### 4.6c `host.dataProviders` — the cross-plugin data-provider registry [D-09]

`register(registration) → handle` (provider side) + `discover(category) /
get(id) / onDidChange(id, listener)` (consumer side). The §7.1 composition: one
plugin PUBLISHES a resolved dataset (paged.data — a governed query result) and
another DISCOVERS + reads it (paged.sheet — a sheet sourced from that query),
**without any inter-plugin contact** (§2.1). They rendezvous only here. Four
deliberate choices: (1) **a SHARED registry, not per-host** — unlike
`host.bindings` (a plugin's own reactive values), this spans plugins, so the
editor creates ONE `createDataProviderRegistry()` and injects the SAME instance
into every plugin host via `CreateBundleHostOptions.dataProviders`; the per-plugin
capability gate lives in the surface (`publish` ∋ category to register, `consume`
to discover/get). (2) **lazy snapshots** — `register` takes a `getSnapshot()`
invoked only on a consumer pull, in the PROVIDER's realm under the provider's own
capability/consent, so a consumer pulling cannot induce a fetch the provider is
not consented to (composes with D-03 without weakening it). (3) **revision
etags** — the provider bumps an opaque `revision` via the handle; consumers
re-pull through `onDidChange`. The data engine's revision is permutation-invariant
(stabilized content hash), so a row reorder is no spurious refresh. (4) **no
identity leak / no control** — discovery is by category; `DataProviderInfo`
carries no backing-plugin identity, and the consumer API has no parameter to hand
the provider a query/source. Absent a wired registry the door is the honest
no-registry posture (discover empty, register a no-op, `supports("dataProviders@1")`
false). The interchange is the Arrow-aligned columnar shape the engine emits
(`ProviderRecordSet` — fields keyed `ty`, not `type`). Editor follow-up: create
the registry once + inject it into every `loadBundle`. Full RFCs:
[`docs/design/data-provider.md`](docs/design/data-provider.md) (contract owner),
`plugin-sheets: docs/design/data-provider-consumer.md` (consumer).

### 4.7 `host.diagnostics`

`set(key, Diagnostic[]) / clear / onDidChange` — per-plugin diagnostic
store with console mirroring [web §9.1.4: parse errors, unsupported-CSS
warnings]. The host-side problems UI is future; the _channel_ must be
in the contract from day 1 or every plugin invents its own.

### 4.8 `host.supports(feature)`

Feature strings of the form `"area.member@major"` (e.g.
`"contribute.tool@1"`, `"document.hitTest@1"`). The implemented set is
exported as `HOST_FEATURES` so tests and docs can't drift from code.

A flag may name a PROPERTY rather than a door when a bundle chooses a
different lowering by it. `"document.fillRule@1"` (engine ADR 1006) says
the vendored wire and catalog carry `frameFillRule` ("NonZero" /
"EvenOdd") on every frame kind with an outline; it rides the ordinary
property doors. The path is additive at protocol 76, so the handshake
does not prove the engine has it: an older engine refuses the write as
an unknown path (an outcome) and reads no row. paged.draw's SVG importer
asks it before choosing between writing the rule and re-winding the
contours for non-zero.

`"document.clipGroups@1"` (engine ADR 1010) says the vendored wire
carries clip groups — `createGroup { memberIds, clip: true }`, whose
top-most member clips the rest and paints nothing, and the `groupClip`
path — that `pasteInto` / `releaseFrom` take a group (a grouped item
stands for its outermost group), and that `tree()` lists a frame's
pasted-in children under it, a clip group's row marked `clip: true`.
Additive at protocol 76 like the fill rule: an older engine makes a plain
group of `clip: true` and refuses a group child. paged.draw's clipped
repeat asks it before choosing a clip group over paste-into.

`"document.imageAdjustments@1"` (engine ADR 1037) says the vendored wire
and catalog carry `frameImageAdjustments`, an image frame's filter stack:
a list of `RasterOp` (`{ op: "exposure", ev }`, `levels`, `curves`,
`hueSaturation`, `recolor`, `duotone`, `blackWhite`, `sharpen`, `blur`,
`posterize`, `threshold`, `invert`, `channelMixer`, `colorReplace`) written
whole as the `imageAdjustments` value, on a rectangle, oval, polygon or
anchored picture. The engine draws and exports the picture through it; IDML
keeps it in a label. Additive at protocol 77: an older engine refuses the
write as an unknown path and reads no row (an op it does not know, added by
ADR 1037's amendments, is refused the same way).

`"document.liveShapes@1"` (engine ADR 1047) says the vendored wire and
catalog carry the live-shape paths: `frameShapeSides` and
`frameShapeStarInset` on a Polygon (a live polygon or star the engine
redraws from its side count and inset, keeping its outer radius) and
`frameShapePieStart` / `frameShapePieEnd` on an Oval (the wedge the oval
draws). Additive at protocol 78: an older engine refuses the writes as
unknown paths. paged.draw's Star tool asks it before it inserts a live
star (the plain polygon, then its points and inset in the same batch)
instead of a plain path.

`"document.media@1"` (extensions ADR 345, amendment 1, engine ADR 1027) is the media
door. A movie or sound frame is a rectangle whose picture is its poster and
whose `frameMedia` (a `MediaItem`: kind, a part or link source, trim, fades,
play on click or automatically, loop, volume, hide while not playing) names
its medium. `host.media.read(id)` answers `{ media, bytes, url }` (the part's
bytes, or the link); `host.media.store(bytes, { mime })` keeps new media in
the engine's shared, write-once folder `paged/core/media/` and answers the
`{ type: "part", path }` source a `frameMedia` write names. The engine never
plays a medium: a presentation surface (ADR 345) plays it in its own media
element over the frame. Additive at protocol 78.

`"document.importSvg@1"` and `"document.exportSvg@1"` (engine ADR 1031,
protocol 77) are SVG in and out through the engine's `paged-svg`.
`importSvg(bytes, { pageId?, origin?, scale?, text?, group? })` asks the
engine for the import's ONE batch (`requestSvgImport`, a read) and applies
it through `document.mutate`, so the write gate, the namespace check and
the single undo step are the ordinary ones; the answer carries the
engine's report of what was approximated or left out. `exportSvg({ pageId?,
elementIds?, text?, minify?, region? })` is a read. Both answer an outcome
on an engine before 77, never a throw. paged.draw's SVG importer and
exporter delegate to them and keep their own TypeScript reader as the
fallback for a host without the flags.

`"document.placePsdLayers@1"` (engine ADR 1099) places a PSD's layers as
frames. `placePsdLayers(bytes, { pageId?, origin?, group? })` asks the
engine for the placement's ONE batch (`requestPsdLayersPlace`, a read) and
applies it through `document.mutate`: each pixel layer a frame with its
pixels, blend mode, opacity, fill opacity (the content opacity) and layer
style, the style as the frame's effect stack in the layer-style convention
(drawn by the engine's layer-style evaluator, `paged-layer-fx`). The answer
carries the frames' count and the losses (an adjustment layer, clipping, a
vector mask, Blend If, …). It answers an outcome on an engine without the
message, never a throw. paged.image's Layer menu offers it for the PSD it
has open.

Free page placement (engine ADR 1011) needs no flag: `placePage { page,
originPt? }` is a new wire op, so protocol 77's handshake proves the engine
has it. It puts a page (an artboard) at `originPt` on the canvas, absent
returns it to the default vertical stack; the page order stays
`movePage`'s. The vendored wire carries where every page sits —
`DocumentHandle.pageOriginsPt`, `pageOriginsPt` beside every `pageSizesPt`,
and the pages collection's `canvasOriginPt` / `canvasPlaced` / `boundsPt` —
and the catalog the `pageCanvasOrigin` page path. An artboard's name is the
page metadata entry `x-paged:paged.artboard` (`{"v":1,"data":{"name"}}`).

`"document.effectStack@1"` (engine ADR 1008) says the vendored wire and
catalog carry the ordered effect stack: `frameEffectStack` and its fill,
stroke and content twins, written whole as `{ type: "effectStack", value:
{ entries } }` (an `EffectEntrySpec` per effect: `kind`, `enabled`, and for
a stack-only effect `blendMode`, `opacityPct` and its parameters), one
write and one undo step per gesture. InDesign's nine effects keep their
parameters on their per-field paths; the stack-only ones (Gaussian blur,
outline stroke, colour and gradient overlays, reflection, soft edge,
noise, colour adjustment) apply to the object target, and a target stack
refuses them. Additive at protocol 76: an older engine refuses the path.
A bundle that would otherwise bake an effect into its pixels (paged.draw's
appearance, paged.image's layer styles placed on a page) asks it first.

The catalog also DESCRIBES the stack's kinds (editor ADR 309, plan C16):
`effectKinds`, one row per kind in the wire's order — `kind`, an English
`title`, the Effect menu `category` (one of `effectCategories`), whether it
is one of `indesign`'s nine, the `targets` that take it, `maxPerStack`,
whether the entry carries its own `blend`, the `params` of a stack-only
kind (each an `EffectEntrySpec` field with a `ValueType`, `range` and
`default`), and for InDesign's kinds the `enablePath` and `fieldPaths`
that hold their parameters. The SDK serves them as `CORE_EFFECT_KINDS`
and `CORE_EFFECT_CATEGORIES` (types `EffectKindDescriptor`,
`EffectParamDescriptor`), so an effects UI lists from core and a kind core
adds needs no change to it. The frame rows `opacityMaskType`
(`luminosity` | `alpha`), `opacityMaskInvert` and `opacityMaskClip`
(Illustrator's Clip: off, what the mask artwork does not paint shows the
item) edit a mask's options, each write one undo step (the release and the
re-apply, the artwork keeping its place); on an item without a mask they
read as a new mask would take them and a write is refused.
`applyOpacityMask` takes an optional `clip` (absent: `true`). A snapshot
whose `only` names a mask item without its target draws the mask artwork
alone (the Transparency panel's thumbnail). All additive: no protocol bump.

`"document.appearance@1"` (engine ADR 1043) says the vendored wire and
catalog carry native appearance: an item's extra fills and strokes, bottom
to top, in order with its own fill and stroke. `frameAppearance` is the
whole list, written as `{ type: "appearance", value: { layers } }` (a
`PaintLayerSpec` per layer: `kind` — `fill`, `stroke`, or the placeholders
`frameFill` / `frameStroke` that place the item's own paint — `enabled`,
`color`, `tint`, the gradient geometry, `opacityPct`, `blendMode`,
`effects` (stack-only `EffectEntrySpec`s) and, for a stroke, `weight`,
`alignment`, `endCap`, `endJoin`, `miterLimit`, `strokeType`, `dash`);
`frameAppearanceLayer` replaces one layer, `{ index, layer }` (one past the
end appends). Each write is one undo step; the empty list is the item as it
always was. `host.objects` reads and writes `frameAppearance` as its list of
layers. IDML gets a group of single-paint items with the source in the
item's `paged:appearance` label (and a loss line); a paged reader restores
it. Additive at protocol 78: an older engine refuses the paths.

`"document.symbols@1"` (engine ADR 1039, protocol 78) is the engine's
symbol: a definition kept once in the document and instances that draw it
(`FrameRef::Instance`, addressed `instance:<id>`). The doors are five wire
ops — `createSymbol { name, elementIds, symbolId?, replace?, nineSlice? }`
(the items become one instance unless `replace: false`; `createdId` is
it), `redefineSymbol { symbolId, elementIds?, name?, nineSlice?, replace? }`
(every instance follows), `placeSymbolInstance { symbolId, pageId, at?,
linear?, nineSlice? }`, `breakSymbolLink { elementId }` and
`deleteSymbol { symbolId }` — each one undo step, and the `symbols`
collection lists the definitions with their instances. An instance's
opacity, blend mode, transform, visibility and lock are the ordinary
element paths; its tint and 9-slice guides are `symbolInstanceTint`
(`[r, g, b, amount]`) and `symbolInstanceNineSlice` (`[left, top, right,
bottom]`), and the symbol it draws is `symbolInstanceSymbol` (a symbol id:
Replace Symbol, keeping the instance's id, transform and overrides; draw
ADR 365). `deleteFrame` removes an instance by its id or address. STATIC:
protocol 78's handshake proves the engine has them.
paged.draw's Symbols panel uses them when the flag is up and keeps its
re-emitted artwork (draw ADR 356) as the fallback for a host without it.

`"document.vectorEffects@1"` (engine ADR 1042, protocol 78) says the
engine draws LIVE VECTOR EFFECTS: entries of the same effect stack
(`frameEffectStack`) of kind `roughen`, `zigZag`, `puckerBloat`, `twist`,
`tweak`, `transformCopies`, `freeDistort`, `warp` (Illustrator's fifteen
styles), `offsetPath`, `outlinePath` (Outline Stroke), `roundCorners`,
`scribble` and `convertToShape`, each with its flat parameters on
`EffectEntrySpec` (the table on the wire type). They change the item's
geometry before anything paints it, in their order among themselves; the
paint and raster entries act on the result. Editing stays on the source
path; hit testing, point snapping and the Pathfinder operations see the
effected outline. A group takes `groupEffectStack` (vector kinds only):
a `pathfinder` entry (`op`: `add`, `subtract` (Minus Front), `intersect`,
`exclude`) draws its members as one outline — Illustrator's compound
shape. `expandAppearance { elementId }` keeps the effected outline for
good (an oval becomes a polygon, a group with a Pathfinder effect one
polygon of its id), one undo step. IDML export writes the outline baked,
reports it, and keeps the source in labels a paged reader restores.
STATIC: the protocol-78 handshake proves the engine has the op and the
paths. paged.draw's effect UI (WP6.3) and the host Effects panel list the
kinds from the schema's `EffectKind`.

`envelope` (draw ADR 367, additive under the same flag) is Illustrator's
Envelope Distort mesh: `rows` × `columns` bicubic Bézier patches over the
item's tight source box, `mesh` their control net — `(3·rows+1) ×
(3·columns+1)` `[x, y]` points, row-major, in the box's unit square (a
flat net, or none, draws the item as drawn; 1 to 50 cells a side). A read
answers the whole net. paged.draw's Object ▸ Envelope distort verbs and
its Envelope Mesh tool write it; `expandAppearance` keeps it like any
vector entry.

`"document.strokeStyles@1"` (engine ADR 1053, protocol 78) says the
engine draws STROKE STYLES: two more vector kinds of `frameEffectStack`
that draw the item's stroke along its path, painted with the stroke's
paint. `widthProfile` (`widthPoints`: `[t, width]`, `t` the arc-length
fraction of each contour, `width` × the stroke weight, eased between
points) is Illustrator's variable-width stroke; `brush` (`brushType`:
`art`, `scatter`, `pattern` or `bristle`; the artwork in the brush frame
as `artNodes` / `artStarts` / `artClosed`, empty for the kind's own;
`scalePct`, `spacingPct`, `scatterPct`, `rotateDeg`,
`rotateVariationDeg`, `sizeMinPct`, `flipAlong`, `flipAcross`,
`tileAspect`, `bristles`, `bristleThicknessPct`, `seed`) draws a brush's
artwork. Both together: the brush is as wide as the profile says. The
item's fill stays on its source outline; a group's stack refuses them.
Expand Appearance keeps a stroke-only item's artwork and refuses one with
a fill; IDML export writes the artwork as a path (beside a fill, as a
polygon `<id>vfx` after the item) and restores it on a paged read.
Introspection lists them with `strokeStyle: true` in the `stroke`
category, which is no Effect menu group. paged.draw's Width tool,
Paintbrush (live result) and Brushes panel write them (draw ADR 366).

`"document.paint2@1"` (engine ADR 1007) is another property flag: the
vendored wire carries a gradient stop's opacity (`opacityPct`) and inline
colour (`color`), the `"Conic"` gradient kind, `frameGradientStrokeMode`
("Within" / "Along" / "Across") and `frameGradientFillStart`. Additive at
protocol 76 like the fill rule; the SVG importer asks it before
lowering an SVG gradient with `stop-opacity` natively.

`"document.meshFill@1"` (engine ADR 1048) is another property flag: the
vendored wire carries `frameFillMesh`, a frame's gradient mesh (grids of
Coons or tensor patches, colour and opacity per mesh point) or freeform
gradient (coloured points with a spread, and lines through them), points
in the frame's inner coordinates, whole-value with an exact inverse.
Additive at protocol 76 like the paint v2 flag; an older engine refuses
the path. IDML carries it only in a label, which a paged import restores.

`"document.patternPaint@1"` (engine ADR 1041) is the pattern swatch:
`SwatchSpec` gains `pattern` (a `PatternSpec` — the tile rectangle, its
items as paths with a swatch or inline colour each, the tile type `Grid` /
`BrickByRow` / `BrickByColumn` / `HexByColumn` / `HexByRow`, the brick
offset, spacing, overlap order and the placement), which `createSwatch` and
`editSwatch` keep under a `Pattern/…` id with exact inverses; a malformed
pattern is refused (`invalidSwatch`). A frame applies it as it applies a
colour, through `frameFillColor` / `frameStrokeColor`, and
`framePatternTransform` (`transform`) moves it for that frame alone. The
`swatches` collection lists it with kind `"pattern"`. Additive at protocol
76; IDML carries it only in the frame's label, which a paged import
restores.

### 4.9 `host.editor` — the marked escape hatch

The raw `PagedEditor`, present in v0 **by design**: gesture handlers
receive it from the spine anyway (`onActivate(paged)`), and pretending
otherwise would push bundles to smuggle it. The rule: _any use of
`host.editor` that isn't reachable through a facade is a
`BREAKAGE_LOG` entry_ — it's the API-gap detector, and it gets removed
at the isolate boundary (the one v0 member that cannot survive RPC).

## 5. What `plugin-sdk` adds on top

- **`loadBundle(getEditor, bundle)`** — manifest sanity check, apiVersion
  negotiation (`satisfiesApiVersion`), host construction, `activate`,
  combined teardown. The editor calls this once per bundle.
- **Gesture kit** [resolves draw B-11]: `beginPageDrag`, `endLocalFor`,
  `pxToPt`, `commitAndSelect` — the page-anchored-drag bookkeeping every
  drawing tool repeats, extracted from `editor/packages/tools/src/
handlers/shared.ts` so bundles can ship complete tools with zero
  editor-internal imports.
- **`DisposableStore`** — the subscriptions idiom.
- **`API_VERSION` + `satisfiesApiVersion`** — caret/exact/`*` ranges
  (deliberately minimal semver; full semver when publishing starts).
- `defineBundle` (inference helper).
- **The gesture test kit** (`fake-editor.ts`, `gesture-driver.ts`,
  `pointer-tape.ts`, `gesture-invariants.ts`; entry point
  `@paged-media/plugin-sdk/gesture-kit`). A recording fake of the
  contract's `PagedEditor`, a gesture DSL in document points whose unit
  backend mounts a tool's handler the way the editor's gesture spine does,
  the pointer-tape format, and the gesture invariants as throwing checks.
  Runner-agnostic and value-only over the contract types, so it costs a
  bundle nothing at runtime; the separate entry point loads none of the
  rest of the SDK (no JSON catalog), for a runner on plain Node ESM. The
  editor's own half (its richer handle, the browser backend, fixtures,
  fuzzer, matrix) stays in the private test kit.
- **`createHeadlessHost`** (resolves [draw B-13]) — the conformance
  harness the paper (§12.4) puts in the SDK tier. NOT a mock: it boots
  the PUBLISHED `@paged-media/canvas-wasm` in Node (`initSync` over the
  `_bg.wasm` bytes — the `--target web` loader's synchronous entry needs
  no fetch; the only Node-hostile import the wasm reaches is
  `globalThis.crypto`, present on Node ≥ 19) and drives the SAME
  `handleMessage` JSON envelope the editor worker drives, so a bundle's
  mutations round-trip through the true parse→apply→inverse engine path
  with real undo/redo. The document/selection/diagnostics/storage doors
  are REAL; the contribution surfaces (tool/panel/command/keybinding/
  overlay, and — since W3.2 — `editContext`/`objectType`) become
  RECORDING no-ops that capture every contribution in an assertable log
  (the harness has no shell stack, so the un-reserved doors take the
  recording-stub path; `editContextsContributed()` /
  `objectTypesContributed()` read them back). That
  pairing — replay against a real engine + an assertable contribution
  log — IS the conformance semantics: a bundle can no longer pass
  against fiction. The protocol is PINNED: the loader reads the vendored
  wire's `Synced from …@<version>` stamp, derives the expected protocol
  (the package minor), and asserts the booted wasm matches — a wasm/wire
  skew fails loudly. Residuals (gesture REPLAY + overlay PREVIEW
  assertions) stay recorded-only, carried in B-13.

### 5.1 React is optional at RUNTIME, not just in the manifest

Two members render: `FALLBACK_WIDGETS.CodeEditor` (§4's `host.widgets`
fallback) and `makeSchemaPanelComponent` (§12.3). Both need
`createElement`; both sit on the barrel's static graph
(`index → host-impl → widgets-fallback / schema-panel`). So the package
has to satisfy two properties AT ONCE, and each has already been broken
once by a fix for the other:

- **No hard React dependency.** A static `import … from "react"` made
  `import { loadBundle }` — the React-free loader path — fail with
  ERR_MODULE_NOT_FOUND wherever React is not installed. That silently
  broke all 22 of plugin-draw's test files against the published canary.
  `peerDependenciesMeta.react.optional` is a manifest claim; this is the
  runtime one.
- **No top-level await in the emitted bundle.** The fix for the above
  was a top-level `await import("react")`. The bundler emits it verbatim, and
  Vite's dep-optimizer compiles pre-bundled dependencies down to its
  ES2020 floor, where top-level await does not exist — so pre-bundling
  the published package fails a consuming dev server outright. The
  editor had to carry an `optimizeDeps.exclude` entry to boot (found in
  ADR-023 phase C).

`src/react-optional.ts` is the ONE place that touches React and holds
the full record. It kicks the dynamic import off at module scope and
does **not** await it: module evaluation stays synchronous, and the
render paths read the resolved value SYNCHRONOUSLY from its cache.
`import()` of an already-instantiated module settles on a microtask
queued at call time — during this module's evaluation, before any
continuation of the code that imported the barrel, and many turns before
React renders a plugin panel; the only code that reads the cache is a
component body, reachable only inside a React host. A render that
somehow beat it gets a NAMED seam saying exactly that (brand-honesty
rule: a visible seam, never fake UI). The module is internal — it is not
re-exported from `index.ts`, because how the two members obtain
`createElement` is not contract surface.

The declaration build (`tsconfig.build.json`) compiles at
`"module": "ES2020"`, Vite's own dep-optimizer floor. TypeScript rejects
a top-level await there (TS1378), so a future one fails `bun run build`
here instead of a consumer's dev server. That is the gate, not the fix —
the fix is the source shape above. Do not raise the module setting
without reading this. (Until TypeScript 7 the gate was tsup's
`--target es2020`; `bun build`, which bundles the JavaScript now, has no
syntax target.)

## 6. RPC-readiness audit (the isolate migration debt, stated)

| Member                                        | Clonable? | Migration note                                                                                                                                                                                                                                                       |
| --------------------------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| manifest, storage, diagnostics, supports, log | yes       | trivial proxy                                                                                                                                                                                                                                                        |
| document._, selection._, viewport.*           | yes       | async already; promises proxy 1:1                                                                                                                                                                                                                                    |
| overlay.setToolPreview                        | yes       | plain data                                                                                                                                                                                                                                                           |
| contribute.command/keybinding                 | yes       | worker-kernel prototype already proved this (`shell/src/bundles/sample-bundle.worker.ts`)                                                                                                                                                                            |
| contribute.tool (`gesture()` factory)         | **no**    | the factory becomes an event subscription: host streams `CanvasPointerEvent`s (already plain data) to the isolate, which runs the same machine and replies with preview/mutation messages — the draw-tools machines were shaped event-in/intent-out for exactly this |
| contribute.panel (React component)            | **no**    | v0 exception (expert-leaf escape hatch, same-realm only)                                                                                                                                                                                                             |
| contribute.schemaPanel (`PanelSchema` data)   | **yes**   | W3.1 — pure data + named bindings; the isolate-ready panel form that RESOLVES the row above (§12)                                                                                                                                                                    |
| host.bindings (publish/get/onDidChange)       | **yes**   | plain JSON; the dynamic half of schema panels (§12.2)                                                                                                                                                                                                                |
| host.editor                                   | **no**    | dies at the boundary, by design (§4.9)                                                                                                                                                                                                                               |

Three knowingly non-clonable members, each with a written exit. That is
the entire isolate debt.

## 7. Versioning & freeze policy

- `plugin-api` 0.x: breaking changes allowed, each one logged in
  consumers' `BREAKAGE_LOG.md`. `1.0` freezes when (a) paged.draw runs
  fully bundle-registered, (b) paged.web W1 ships against it, (c) the
  breakage logs have drained.
- Editor releases declare a supported range; bundles declare
  `apiVersion`; `loadBundle` refuses mismatches loudly. `API_VERSION` is
  `0.<generation>.<revision>`: the revision rises with every contract
  change, the generation with a breaking one, and the contract guard
  refuses a change that leaves it where it was (ADR 304, amendment
  2026-11-28; `docs/reference/api-version.md`).
- Deprecation: a member leaves the surface only at a major, with a
  `@deprecated` release in between. (`host.editor` is born deprecated.)

## 8. Explicitly rejected alternatives

- **Ambient global (`paged.plugin.*`)** — breaks multi-plugin teardown
  and isolate routing; handle-passing costs one parameter.
- **Exposing `ShellRegistries`/`CanvasClient` directly** — freezes 100+
  members by accident; kills the namespace/capability chokepoints.
- **A plugin-side mutation queue with local undo** — two histories is
  how collaborative editing dies; the engine owns history.
- **Inventing a richer panel-binding language in the SDK** — the
  catalog's ceiling is host policy [draw B-01]; the SDK must not fork it.
- **Host adapter inside the editor repo** — would make the contract's
  implementation invisible to this repo's review and version it apart
  from its types.
- **Injecting `createElement` through `BundleHost` (§5.1's other
  candidate)** — architecturally the tenet-1 answer ("values from the
  host"), and it would delete the React import outright. Rejected on
  cost, not on principle: `FALLBACK_WIDGETS` (a const) and
  `makeSchemaPanelComponent` (a 3-arg function) are both PUBLIC exports,
  so it is a breaking signature change to a factory plus a new
  `createBundleHost` option, and the seam and the fallback widget would
  then be dead in every host that hadn't been updated — a silent
  regression that only fires at render, in another repo, for a bug whose
  whole cause is local to this one's build. Revisit if a THIRD renderer
  appears, or at the next major.
- **A build-level answer alone (target, format, or a conditional
  export)** — cannot work. esbuild cannot LOWER top-level await, so
  lowering the target just moves the same error into our own build (that
  is why it makes a good GATE and a bad fix); CJS cannot represent it at
  all; and splitting the React-touching modules behind a
  `@paged-media/plugin-sdk/react` conditional export would relocate the
  top-level await rather than remove it — the first consumer to import
  that subpath hits the identical dep-optimizer failure — while breaking
  the barrel, whose single `.` export is the contract.

## 9. Manifest additions in this change

`contributes.objectTypes` [web §9.1.2] — declared + schema-validated
(reserved at runtime).

`capabilities.wasm` [web §9.1.3, W-07] — ADDED 2026-06-07. The original
v0.2 note deferred it ("a packaging concern with zero contract surface
yet; it earns a member when the W0 spike defines one"). W-07 is that
moment: the lane now has a concrete contract surface — a manifest field,
CLI validation, and a host-side loader door. The full deliberation
(manifest shape, budgets + rationale, the no-ambient-authority trust
line, non-goals) is in `docs/reference/wasm-packaging.md`; §10 below is the
summary.

`capabilities.keybindings: boolean` [W3.10] — ADDED 2026-06-07. The one
new field the capability gate (§11) needed: keybindings have no
contribution id to list under `contributes`, so a boolean is their
declaration. Schema + types + CLI validation gained only this. Every
other gated door maps to an existing field — the contract addition is
minimal and additive.

## 10. The plugin-shipped WASM lane (W-07)

A bundle declares every wasm module it ships under `capabilities.wasm`
(`{ name, path, purpose, maxBytes? }`) — a _capability_, not a
contribution (it registers nothing). `purpose` is a closed vocabulary
(`layout | codec | compute`, like `rendering`) so the host can reason
about a module's role before granting it. The loader
(`plugin-sdk/loadBundleWasm`) enforces **declared-only** access (a name
absent from the manifest never loads), a **host grant** (wasm is opt-in;
no grant = refuse), the **budgets** (100 MB app-wide across editor + all plugins, 3 s
load-time, 256 MiB memory ceiling — `docs/reference/wasm-packaging.md` §3 carries
the rationale), and instantiates with **no ambient authority**: the
module gets only the imports the caller passes — no engine/DOM/network
handle. The wasm is strictly downstream of the bundle's already-gated
JS, so shipping a module grants ZERO new host reach. Non-goals: no native
plugins, no wasm-side direct engine access, no threads/SAB in v1. The
editor-side serving wiring (asset base, grant UX, `instantiateStreaming`)
is the named residual.

## 11. Capability-scope enforcement (W3.10)

The trust-line record (W0.11) made manifest-capability **enforcement** a
hard prerequisite for any third-party loading. W3.10 lands the engine of
it: `createBundleHost` now gates every door against the bundle's manifest
declarations — advisory → **enforced**. The verdict is one of:
contribution + read doors **throw** `PluginCapabilityError`; the write
doors **return a non-applied `MutationOutcome`** (mutate-never-throws,
DESIGN.md §2.5). Same loud-honesty style as the namespace gate, which
still fires FIRST (the outer guard).

**v1 stance (unchanged by this):** in-process, no isolation. This is
HONESTY + accident-prevention, _not_ a security boundary — a bundle
holding the raw `host.editor` handle (§4.9) still bypasses the facade.
The gate makes declaration↔use drift loud so the manifest stays a
truthful description of what the bundle touches; the real boundary is the
isolate (the trust-line's other gates).

### The chokepoint → declaration map

| Door (chokepoint)                                                                                          | Manifest declaration required                           | On violation              |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------- |
| `contribute.tool(id)`                                                                                      | `contributes.tools[]` lists `id`                        | throw                     |
| `contribute.panel(id)`                                                                                     | `contributes.panels[]` lists `id`                       | throw                     |
| `contribute.command(id)`                                                                                   | `contributes.commands[]` lists `id`                     | throw                     |
| `contribute.keybinding`                                                                                    | `capabilities.keybindings: true`                        | throw                     |
| `contribute.overlay(id)`                                                                                   | `capabilities.rendering` ∋ `"overlay"`                  | throw                     |
| `document.mutate` / `setMetadata`                                                                          | `capabilities.document.write`                           | non-applied outcome       |
| `document.undo` / `redo`                                                                                   | `capabilities.document.write`                           | throw                     |
| `document.collection`/`meta`/`pathAnchors`/`elementGeometry`/`tree`/`parentOf`/`getMetadata`/`onDidChange` | `capabilities.document.read`                            | throw                     |
| `document.hitTest`                                                                                         | `document.read` **and** `rendering` ∋ `"hitTest"`       | throw                     |
| `selection.set`                                                                                            | `capabilities.document.write`                           | throw                     |
| `selection.get` / `onDidChange`                                                                            | none (ambient UI state)                                 | —                         |
| `overlay.setToolPreview` / `setToolPreviews`                                                               | `capabilities.rendering` ∋ `"overlay"`                  | throw                     |
| `shell.pickFile` / `saveFile`                                                                              | none (host-owned dialog; §4.5c)                         | —                         |
| `viewport.*`                                                                                               | none (read-only camera snapshot)                        | —                         |
| `storage.*`                                                                                                | none (already per-bundle scoped: `paged.plugin.<id>.*`) | —                         |
| `diagnostics.*`                                                                                            | none (per-bundle keyed store)                           | —                         |
| `loadBundleWasm(name)`                                                                                     | `capabilities.wasm[]` lists `name` + host grant         | throw (§10)               |
| metadata namespace (`x-paged:<id>`)                                                                        | derived; foreign key refused                            | non-applied (always loud) |

**New manifest vocabulary (additive):** `capabilities.keybindings:
boolean` — keybindings carry no id to list under `contributes`, so a
boolean is their declaration (first-party bundles let the host derive
activation shortcuts from the tool registry, B-15, so it stays absent
for them). Every other door maps to an EXISTING field; the schema +
types + CLI gained only this one optional field. Existing valid
manifests stay valid (additive contract).

**`capabilityMode: 'enforce' | 'warn'`** (host option, default
`'enforce'`). `'warn'` logs each violation through `host.log.warn` and
proceeds — the migration escape hatch for a host loading not-yet-adopted
manifests. The namespace gate and the metadata-namespace gate are
UNAFFECTED by the mode — they are always loud.

**Why these and not more.** `viewport`/`storage`/`diagnostics` need no
capability: the camera is a read-only ambient snapshot; storage is
already namespaced per-bundle (no cross-plugin reach); diagnostics is a
per-bundle keyed store. Reading `selection` is ambient UI state every
bundle may observe; _changing_ it is a document-level action, so
`selection.set` rides `document.write`. Over-declaring (a capability
listed but unused — e.g. paged.web declares `rendering: ["hitTest"]` it
does not exercise in the source lane) is allowed: the gate catches USE
without declaration, never the reverse.

## 12. The declarative panel-schema mechanism (W3.1 — closes draw B-01)

§2.8 deferred the declarative panel schema as a _catalog_ concern, to be
adopted "when the catalog grows it, not invent a rival." It has now
grown (the editor's curated primitive leaves + `CompositionRenderer`
ship live), so this section lands the SDK's adoption — the v1 mechanism
that closes plugin-draw **B-01**.

**The B-01 problem, restated.** The concept paper's panels used a
`visibleWhen`/`enabledWhen` CONDITIONAL BINDING LANGUAGE
(`strokeType == "dashed"`). That was _rejected by design_: the editor
catalog's binding ceiling is `literal | selectionProperty` (+ coerce) —
no expression language, and the SDK must not fork one (§8 rejected
"inventing a richer panel-binding language"). B-01 recorded the
resolution DIRECTION — "derived bound values from plugin state + expert
leaves, not conditionals." W3.1 makes that direction a contract.

### 12.1 The shape

A bundle registers a `SchemaPanelContribution` through a new
`host.contribute.schemaPanel` door (gated identically to
`contribute.panel`: namespace rule first, then the capability gate —
the id must be in `contributes.panels[]`). The contribution carries a
`PanelSchema` — **pure data**, sections → rows → widgets:

- a ROW names a catalog **widget id** from the EXISTING vocabulary
  (`paged.input.numeric-scrub`, `paged.input.color-swatch`,
  `paged.input.toggle-group`, `paged.readout`, …), supplies static
  `props`, and optionally a `value` binding — a `WidgetValueBinding`
  that is the §11.5 ceiling UNCHANGED (`literal | selectionProperty` +
  `coerce`);
- a ROW or SECTION's `visible` / `enabled` is a `SchemaGate`:
  `boolean | { bind: string; negate?: boolean }`. The `{bind}` form
  names a value the plugin PUBLISHES (next section); the host LOOKS IT
  UP. `negate` is the only transform (a NOT) — publishing both `x` and
  `!x` is wasteful; anything richer is computed by the plugin.

No React crosses the boundary. A schema panel is `structuredClone`-able
data — it is the **panel/overlay isolate exit** the trust line needs:
DESIGN.md §6 lists the panel React `component` as the one knowingly
non-clonable contribution member; a schema panel removes it. Expert-leaf
React (`contribute.panel`) stays the escape hatch for genuinely custom
UI — **same-realm only**, by definition.

### 12.2 The bindings door (the dynamic half)

`host.bindings` is a new `BundleHost` member — a per-bundle, in-memory,
JSON-only `publish(name, value) / get / delete / onDidChange` store. The
plugin computes a gate's boolean in ITS OWN realm (from tool state,
selection, a document read — anything) and PUBLISHES the result under a
name; schema rows reference it via `{ bind: name }`. The host stores it
and re-renders any schema row that reads it. **There is no expression to
evaluate** — the binding ceiling stays intact, and conditional
visibility comes from a derived bound value, exactly as B-01 recorded.

The door is plain data, so it proxies across the isolate unchanged: the
bundle posts `{ name, value }`, the host re-renders.

### 12.3 Who renders

The host adapter (`createBundleHost`) synthesizes the registry
`PanelContribution` from a `SchemaPanelContribution`; its `component`
delegates to a host-injected `SchemaPanelRenderer`
(`createBundleHost({ schemaPanelRenderer })` — the same injection shape
as `widgets` / `shell`). The editor injects a renderer that walks the
schema through the catalog's `CompositionRenderer` (mapping each row's
`WidgetValueBinding` 1:1 onto a catalog `Binding`) and subscribes to the
bundle's `bindings` so gates react live. When NO renderer is injected
(headless hosts, an editor that hasn't wired the catalog),
`contribute.schemaPanel` registers a visible SEAM panel ("schema panel
needs a host renderer") — never a throw, never fake UI. The headless
harness records every schema panel VERBATIM (a `schemaPanel` recorded
contribution carrying the schema) so conformance asserts the schema, the
gates, and the binding refs without a UI.

`resolveGate(gate, lookup)` is the shared host-side evaluation (exported
from the SDK; the editor mirrors it) — absent→true, literal→itself,
`{bind}`→`Boolean(lookup(bind))` (a missing name reads `false`, a
visible seam), `negate`→inverse. It is a LOOKUP, not a DSL.

### 12.4 Honest limits (recorded, not hidden)

- **No lists, no custom canvases.** The row widget set is the curated
  catalog primitive leaves (numeric / length / color / toggle / select /
  readout / section). There is NO list primitive — layer/style lists
  stay expert-leaf React (the catalog calls them expert-leaf territory),
  and a custom on-canvas widget is an expert leaf. paged.draw's
  `layers.panel.json` prototype therefore CANNOT adopt the schema yet;
  its note records why.
  **→ SUPERSEDED IN PART by §12.6 (schema v1.1):** the catalog grew a
  `paged.list` leaf, so lists are now IN the schema. The custom-canvas
  half of this limit stands unchanged.
- **The binding evaluation is a host-side LOOKUP keyed by name, NOT an
  expression language.** `{bind:"x"}` reads value `x`; it cannot say
  `x && !y` or `strokeType == "dashed"`. The plugin publishes the
  already-combined boolean. This is the whole point — the catalog
  binding ceiling stays.
- **`value` bindings resolve only against the SELECTION (or a literal).**
  A widget cannot bind its displayed VALUE to a published `bindings`
  value in v1 — only `visible`/`enabled` can. That keeps every WRITE on
  the typed property door (the apply-an-entity ceiling). A value-from-
  bindings widen is a possible v2, not v1.
- **The renderer is in-process React (the §6 non-clonable exit).** Across
  the isolate the host renders schema-side from the cloned schema + a
  bindings RPC channel — a SECOND `SchemaPanelRenderer` implementation,
  not a contract change.

### 12.5 Additivity

Wholly additive: new `host.contribute.schemaPanel` + `host.bindings`
members, new `PanelSchema` / `SchemaPanelContribution` /
`WidgetValueBinding` / `BindingRef` / `SchemaGate` types, the
`schemaPanelRenderer` host option. No existing member changed; no new
manifest field (a schema panel is a panel — `contributes.panels[]`).
The catalog binding ceiling is UNCHANGED — that is the point.

### 12.6 Schema v1.1 — the list / collection tier (B-01 lists + G3 applyEntity)

§12.4 recorded "no lists" as a v1 honest limit, with a REASON, not a
refusal: the curated primitive leaves had no list, and §2.8's rule is
"adopt the schema when the catalog grows it, not invent a rival." The
catalog has now grown one — the editor implemented the `paged.list` leaf
plus the collection/apply-entity plumbing in
`packages/shell/src/catalog/schema-panel-types.ts` (+ `leaves.tsx`,
`use-collection.ts`). This section is the contract's adoption of it.

**Consumers.** (1) The editor's own **schema-list demo panel**, which is
what proved the leaf renders a live collection and commits an
apply-entity write. (2) The **B-01 RFI row**
(the internal gap register), whose
closure note explicitly parked layer/style lists as expert-leaf React —
this is the half that un-parks. (3) FIRST BUNDLE CONSUMER, upcoming:
**paged.draw's appearance + layers panels** — `layers.panel.json` is the
prototype §12.4 named as unable to adopt the schema; with `list` it can,
which retires an expert-leaf React panel from the draw bundle and moves
it onto the clonable, isolate-ready path.

**The shape** (mirrored EXACTLY from the editor — the members are
structurally identical, which is what keeps the injection-seam assert
honest):

- `PanelSchemaRow.list?: SchemaListSpec` — additive, optional, present
  iff the row's `widget` is the list leaf. A v1 schema never sets it and
  renders unchanged.
- `SchemaListSpec { items, labelField, secondaryField?, idField?,
selectionBinding?, actions? }` — `labelField`/`secondaryField`/
  `idField` are dot-paths into a row object (`idField` defaults to
  `selfId`, the summary-shape convention every document collection
  uses); `selectionBinding` names a published binding that receives the
  clicked row's id.
- `WidgetCollectionBinding = { kind: "documentCollection"; collection }
| { kind: "binding"; bind }` — the two live-collection lanes: a named
  ENGINE collection (the `host.document.collection(name)` lane), or an
  ARRAY the plugin publishes through `host.bindings.publish(name, rows)`
  (§12.2's door, now carrying rows instead of a boolean).
- `SchemaListAction { label, action, enabled? }` and
  `SchemaRowAction = { kind: "command"; command } | { kind:
"applyEntity"; scope?, path, valueType? }` — a row action either
  dispatches a registered command with the row id as payload, or applies
  the row's entity id (style / swatch self-id) to the selection through
  the SAME `setElementProperty` channel the scalar widgets commit on.
  `valueType` picks the wire payload (`text` for applied-style paths,
  `colorRef` for swatch/gradient paths).

**The binding ceiling is untouched — that is still the point.** A list
does not EVALUATE anything: rows come from a named collection or a
published array (a lookup, not a query), and an action writes exactly
ONE typed `PropertyPath` (a write, not an expression). `selectionBinding`
feeds §12.2 rather than forking it — the clicked id becomes a published
value other rows/sections gate on, which is the same
derived-bound-value discipline B-01's closure prescribed. No
`visibleWhen`/`enabledWhen` DSL enters here either.

**Additivity + the seam.** Every member above is new and optional; no
existing member changed, no manifest field, no new host door, no
capability. The editor holds the assert: `apps/canvas/src/main.tsx`
(`_AssertSchemaRenderer`) requires the injected `HostSchemaPanelRenderer`
to satisfy plugin-api's `SchemaPanelRenderer`, which (props being
contravariant) requires the CONTRACT's `SchemaPanelRendererProps` to be
assignable to the shell's — i.e. **contract `PanelSchema` ⊆ editor
`PanelSchema`**. Mirroring the shapes verbatim keeps that true; a drift
on either side fails the EDITOR's typecheck at the injection seam, never
a plugin author's build.

One asymmetry is EXPECTED and worth naming, because it looks like drift
and isn't: the shell's shapes are NOT assignable back to the contract's,
by exactly one member. `SchemaRowAction.applyEntity.path` is a
`PropertyPath`, and the shell reads that union from the editor's
protocol-56 client while the contract reads it from the vendored
protocol-51 wire — so the shell's union has one extra literal
(`"closePath"`, §4.3a's path-topology op). The editor mirror's own header
states the rule this satisfies: it must be a structural SUPERSET. The
required direction holds; the reverse closes on the next
`sync-wire.mjs`.

**Still honest about what is NOT here.** Custom on-canvas widgets remain
expert-leaf React (§12.4's other half). A list is a flat row list — no
tree, no drag-reorder, no inline rename; a layers panel that needs
reordering still reaches for `mutate` (`layerMove`) behind a row action,
not for a schema affordance that does not exist.

### 12.7 The object-model property row (ADR 329)

A panel row may name an OBJECT PROPERTY instead of a widget:
`{ field: "property", address, path, kind? }`. The host renders it with
its one schema-driven `PropertyField` over `host.objects`: the widget comes
from the path's schema row, a commit is one `batch` (one undo step), and
the field carries "Bind to data…" and the bound badge. A plugin declares
fields, never widgets, so its rows reach the same UI, binding and
automation surfaces as core's.

- **`address`** is a lookup, never an expression (§12's ceiling holds):
  `"selection"` (scoped to `kind` = the objects of that kind hosted by each
  selected object), a selector (re-resolved on change; also the durable
  "Bind to data…" target), `{ bind }` (an address or list the plugin
  publishes through `host.bindings`), or `{ addresses }`.
- **The row union.** `PanelSchemaRow = PanelSchemaWidgetRow |
PanelSchemaPropertyRow`; each side declares the other's discriminating
  members as `undefined`, so existing `row.widget` reads still compile.
- **React panels** get the same field through the OPTIONAL
  `host.widgets.PropertyField` (and `PropertyFrame`, the field chrome
  around a control the bundle keeps). Optional because a host without an
  object-model UI has nothing honest to fall back to; the flag is
  `widgets.propertyField@1`.
- **Validation.** `validatePanelSchema(schema, { schemaOf, pluginId })`
  (plugin-sdk) returns every problem as data: the address form, a kind of
  another plugin, a path that is not a row of its kind. Bundles hold their
  declarations to it in unit tests.
- **Picking one object.** `publishObjectList(host, { rows, select,
selector })` publishes `{ selfId, name }` rows for a `list` row (items
  `{ kind: "binding" }`, `selectionBinding: select`) and keeps `select`
  valid, so the property rows below it address `{ bind: select }`: a
  layer list over the selected image frame, then that layer's opacity.

### 12.8 List and struct values on a property row (0.2.45)

Draw's appearance stacks, a gradient's stops and an anchor point are ONE
path whose value is a `list` (of structs) or a `struct`. The property row
types them, and the host's `PropertyField` edits them item by item:

- **Row presentation.** `PanelSchemaPropertyRow.items`
  (`PropertyListPresentation`: `fields` shown per struct item, `itemLabel`,
  `add` / `remove` / `reorder` toggles, `reversed` for stacks listed
  top-first, `newItem`) on a list-typed path; `fields` (`PropertySubField`
  or a bare name) on a struct-typed path. `PropertyFieldProps` carries the
  same two members for React panels.
- **Edits are ObjectOps, not new ops.** `ListEdit` (`add` / `remove` /
  `move` / `itemSet` with an optional struct `field`) and `StructEdit`
  (`fieldSet`) are lowered by `planValueEdit` / `editValue` (plugin-sdk) to
  plain `set` ops: read the target's current value, apply, set the whole
  new value — or `set path[i].field` when the kind types only its items'
  fields (`path[].field` rows, no `path` row; `add`/`remove`/`move` are
  then `unknownPath`). One batch, one undo step, the registry's usual
  validation, and every planner still receives only `set` / `create` /
  `delete`. Each target of a multi-selection is edited from its own value.
  Indices are VALUE indices whatever the display order.
- **New items** default from the item type (`defaultValueOf`: struct field
  defaults, the first enum member, 0, "", false, [], `Color/Black`) unless
  the row's `newItem` or the edit's `item` says otherwise; `maxItems` stops
  `add`.
- **Validation.** `validatePanelSchema` reports `items` on a non-list,
  `fields` on a non-struct, unknown (non-`open`) field names, an
  `itemLabel` that is not an item field, and a `newItem` that fails the
  item type.
- **Host promise.** `supports("widgets.propertyField.values@1")` — the host
  sets `propertyFieldValues: true` alongside `widgets.PropertyField` when
  its field renders list/struct values. Without it a bundle keeps its own
  control (inside `PropertyFrame`) for those paths.

## 13. The capability-gated asset store (W-06 — `host.assets`)

paged.web's W1 font-parity pass (plugin-web BREAKAGE_LOG W-01·W1) proved
that the `fonts` collection door crosses font family **NAMES** but the
preview cannot inject real `@font-face` because **no door serves font
face BYTES**. The preview substitutes-and-badges; closing the bytes gap
is **W-06**. This section lands the door it needs.

### 13.1 The shape — a READ-ONLY, capability-gated asset accessor

`host.assets` is a new `BundleHost` member — a per-bundle facade over a
host-injected `assetSource` (the same injection shape as `widgets` /
`diagnosticsSink` / `schemaPanelRenderer`: a value the host app passes at
`loadBundle` time; absent → the door answers `null` and
`supports("assets.fonts@1")` is false). **v1 scope is exactly one
read:**

```ts
interface AssetSurface {
  getFontFace(family: string, style?: string): Promise<FontFaceAsset | null>;
}
interface FontFaceAsset {
  bytes: Uint8Array; // the face's raw OpenType/TrueType bytes
  format: "truetype" | "opentype" | "woff" | "woff2";
  postscriptName?: string; // when the host knows it
  family: string; // the family the bytes resolve (host-canonical)
  style?: string; // the style the bytes resolve, when style-specific
}
```

`getFontFace` serves **DOCUMENT-registered face bytes only** — the bytes
the engine already holds for a face the _document_ loads/embeds (the same
faces the `fonts` collection NAMES). It is **not** an arbitrary
filesystem or network reader: a bundle cannot ask for `/etc/passwd` or
`https://evil/x.ttf`; it can only ask "give me the bytes for a family the
document already uses," and the host answers from what the document
already has (or `null`). `null` is the honest, frequent answer (a family
the host has no bytes for — including every family in v1 of the editor
adapter; see §13.4).

### 13.2 Capability gate — `capabilities.assets: ["fonts"]`

A new **additive** manifest field. `capabilities.assets` is a closed
array vocabulary (like `rendering`): v1 has exactly one member,
`"fonts"`. The capability gate (§11) refuses `host.assets.getFontFace`
unless the bundle declares `capabilities.assets` ∋ `"fonts"` — a
contribution/read door, so the verdict is **throw** in `'enforce'`, **log

- proceed** in `'warn'` (the same enforce/warn split every other read
  door takes). plugin-cli `validate` enforces the vocabulary
  (unknown member rejected) and the array shape; the schema + types + CLI
  gain only this one optional field. Existing valid manifests stay valid.

`"images"` is **OPEN since core v42 (2026-06-12, C-5 / I-04)** — the
former v2 reservation is honored: the engine serves a placed image's
ORIGINAL bytes through the `requestPlacedAssetBytes` wire query, so the
door gained `getPlacedImage(elementId)` and validation now accepts the
declaration. Unlike `getFontFace` (which routes through the editor's
injected byte source and stays conditional — §13.4), the image read is
engine-served: no injection, `supports("assets.images@1")` is
unconditional at the pinned canvas-wasm, and `found:false`/channel
failure answer `null` (the honest no-bytes mode). No size clamp —
document-scale originals (PSDs) are the use case, and the engine only
serves what the document already holds. URL-import bytes remain future
work on the same door shape.

### 13.3 Budgets + trust line

- **Per-face size cap** — `ASSET_BUDGETS.maxFontFaceBytes = 8 MiB`,
  consistent with the wasm lane's per-artifact ceiling (§10). The host
  facade refuses (returns `null` + a `log.warn`) a face whose bytes
  exceed the cap, so a bundle can never be handed an unbounded buffer.
  Per-face, not per-bundle: a bundle pulls faces lazily, one family at a
  time, and never accumulates a host-held cache it could exhaust.
- **READ-ONLY door** — there is NO `setFontFace`/`registerAsset`. Bundles
  never WRITE assets. The engine's host→worker `registerFont` (document
  font ingestion) is NOT exposed: a plugin cannot inject faces into the
  document. The door only READS what the document already embeds/loads.
  The one exception (protocol 69, §13.6): `registerFont` puts a face in a
  SCENE-ONLY table that bundle scene-layer text reads and the document
  never does. Document-scope ingestion opened in 0.2.55 for one case only
  (§13.7, ADR 328): a face the document holds NONE for, so it can never
  replace how text that already resolves is drawn.
- **Offline-forever = no network on the bundle's behalf.** The bytes come
  from what the document ALREADY has (its embedded/loaded faces). The
  host MUST NOT fetch a font from the network to satisfy a
  `getFontFace` — that would make a "render offline forever" document
  silently depend on a live URL. If the host has no bytes, it returns
  `null`. (A future image lane obeys the same rule: bytes baked at edit
  time, served from the package, never re-fetched at render.)
- **No ambient authority** — like the wasm loader (§10), the asset door
  grants ZERO new host reach: it is a pure read of document-owned bytes,
  in-process today, a serializable `{family, style} → bytes|null` RPC
  across the isolate tomorrow (`Uint8Array` clones 1:1).

### 13.4 The editor adapter, honestly (the bytes-reachability verdict)

Tracing the editor (`apps/canvas`): document fonts are referenced by
**name** (IDML `Fonts/Font_*.xml` carries no bytes). The only font bytes
the **main thread** ever holds is the single default-shaping font
(`/fonts/Inter.ttf`, fetched in `shell/.../document-loader.ts` and passed
as `loadDocument(bytes, fontBytes)` — the engine's _fallback_ font, NOT a
named per-family registration). The corpus family→file map
(`fonts.sh` → `client.registerFont`) lives ONLY in the Playwright
fidelity driver (`tests/fidelity/`), never the app. Once `registerFont`
ingests bytes they live **worker-side / wasm-side** in the engine's
`BytesResolver`; `fontRegistered` replies `{family}` only — there is **no
read-back door** that returns a registered face's bytes.

So **document face bytes by family are NOT reachable on the editor main
thread** in v1. The editor therefore injects an `assetSource` whose
`getFontFace` returns `null` for every family — the HONEST door, not a
fake (serving Inter-as-Helvetica would be a lie; serving the default font
under an arbitrary family name would mislead the preview into showing the
wrong face as "the document's"). The door is real, gated, and budgeted;
it simply has no bytes to serve until the engine exposes them.

**The precise core/client follow-up that would make the door serve real
bytes:** a worker→main read on the engine's font registry —
`client.fontFaceBytes(family, style?) → Uint8Array | null`, backed by a
new `requestFontFaceBytes` wire message the worker answers from the
engine `BytesResolver` (the same store `registerFont` fills). That is a
core change (a new `MainToWorker`/`WorkerToMain` pair + a `BytesResolver`
accessor); when it lands, the editor adapter's `getFontFace` calls it
instead of returning `null`, and nothing else in the door/gate/budget
changes. Tracked as the W-06 residual in plugin-web's BREAKAGE_LOG.

### 13.5 Additivity

Wholly additive: a new `host.assets` member + `AssetSurface` /
`FontFaceAsset` / `AssetKind` types, a new `assetSource`
`CreateBundleHostOptions` field (+ `BundleAssetProvider` shape), the
`ASSET_BUDGETS` export, and one optional manifest field
`capabilities.assets`. No existing member changed. The capability gate,
the namespace rule, and every other door are untouched.

### 13.6 The one write — scene-layer faces (W-15)

`registerFont(bytes, family, style?) → Promise<Disposable>` is the
single write on the asset door, and it does not breach §13.3's line: the
face goes into the engine's SCENE-LAYER face table (`registerFont` with
`scope: "sceneLayer"`, protocol 69), which only scene-layer text reads.
Document layout, the Fonts panel's `isMissing`, preflight and
substitution tracing never see it — a bundle shipping Inter cannot make
a document's missing Inter look present. Gate: `capabilities.assets` ∋
`"fonts"` (throw in 'enforce'); budget: `ASSET_BUDGETS.maxFontFaceBytes`
(rejects). The host backs it with two optional `BundleAssetProvider`
members, `registerFont` and `clearSceneFonts`; with both,
`supports("assets.registerFont@1")` is true, without them the call warns
and resolves an inert `Disposable`.

Disposal: the engine can only empty the scene table as a whole, so the
SDK keeps the live faces per provider (one provider serves every bundle
in the editor) and drops one by clearing and registering the rest again,
in order, on one queue. A bundle's teardown disposes its faces.

### 13.7 A face for the document where it has none (ADR 328)

`registerDocumentFont(bytes, family, style?) → Promise<DocumentFontOutcome>`
gives the DOCUMENT registry a face (`registerFont` with `scope:
"document"`), for a bundle that writes native text in a face the
document lacks — paged.web's bake names the face each run was shaped in.
The text it wrote is then laid out and drawn in that face, and the Fonts
collection is right to call the family present. §13.6's rule still holds
where it applies: a face that does not draw the document's text never
clears its missing flag.

- **Fill, never replace.** The SDK asks the engine (`requestFontFaceBytes`)
  first; a face held for the family in that style (any face of the family
  for a style-less call) answers `held` and nothing is sent.
- **Gates.** `capabilities.assets` ∋ `"fonts"` (throw in 'enforce') and
  `capabilities.document.write` (a refusal: it changes layout).
- **Refused before sending:** over `maxFontFaceBytes`, WOFF/WOFF2 (the
  canvas reads neither), bytes without a TrueType/OpenType magic, an
  empty family.
- **Outcome, never a throw:** `registered` (+ the pages laid out again),
  `held`, `refused` (+ reason).
- Calls for one face at the same time queue per engine client, so it is
  registered once. Engine-served like `getPlacedImage`; the flag
  `assets.documentFont@1` is static.
- No disposal and no undo; the face is not written into a saved file (a
  document names its fonts). The engine keeps it for the session — unless
  the host's client scopes it (ADR 330, `assets.documentFont@2`): then the
  face belongs to the document open when it was given and is dropped
  before the next document loads (File ▸ Open, File ▸ New, a plugin's
  open, the same file again), so no later document lays out with it. The
  engine has one document registry per session and empties it only whole,
  so the client keeps every face it registered with its owner (a document,
  or the session) and rebuilds the registry without the outgoing
  document's faces before posting the load; a failed load gives them back.
  A bundle gives its faces again from `document.onDidOpen`, after the
  open; with no document open the call is refused.

## 14. The capability-gated clipboard (K-6 / S-14 — `host.clipboard`)

The sheets-mode grid's range copy/paste (cells + values) had nowhere to
land (RFI §6 K-6). `host.clipboard` is the door: a read/write surface over
the SYSTEM clipboard with a rich `{ text?, tabular?, svg? }` payload. The
manifest already declared a `clipboard` enum (`none | vector | full`) ahead
of any surface; this change gives it teeth.

### 14.1 The payload — TSV is the floor, a cell grid is the ceiling

`TabularClipboard = { rows: string[][] }` is the canonical interchange — a
RECTANGULAR grid of cell DISPLAY strings (already number-formatted; the
consumer owns re-parsing on paste). `ClipboardPayload` carries a `text`
half and/or a `tabular` half: a grid copy carries BOTH (the grid AND a TSV
`text` fallback so a paste into a plain editor still lands something), a
text-only copy carries just `text`. On read the host fills whichever halves
it can recover (`tabular` is reconstructed from TSV `text` when the
platform offers no richer form). Plain strings ⇒ the door proxies across
the future isolate boundary unchanged.

### 14.2 The capability mapping (the honest reading of the existing enum)

- `"full"` — BOTH `text` and `tabular`. The rich grid interchange; what
  paged.sheet declares.
- `"vector"` — `text` ONLY. A vector plugin copies a textual/SVG
  representation, not a cell grid; a `tabular` half it WRITES is dropped
  (the surface strips it + logs once), a `tabular` half it READS is never
  surfaced (read returns the `text` half).
- `"none"` / absent — the door is DENIED: `read` throws (enforce) /
  warns+proceeds-text-only (warn), `write` likewise. This is the manifest
  default, so a bundle that never declares clipboard cannot touch the
  system clipboard by accident.

The warn-mode proceed treats an undeclared/`"none"` grant as the narrower
`"vector"` tier — a warn-migration host never silently leaks a cell grid.

### 14.3 The gate vs. the no-backend door (two different failures)

Two distinct failure modes, kept apart on purpose (matching `host.assets`):
the CAPABILITY gate (an undeclared manifest) THROWS in 'enforce' (a
manifest bug, surfaced loudly), while a missing BACKEND is the graceful
honest answer — `read` → `null`, `write` → no-op, `supports("clipboard@1")`
false. A platform refusal (no user gesture, permission denied) is also
graceful: a denied read answers `null`, a refused write is swallowed
(logged, not thrown) — the honest browser posture.

### 14.4 The editor backend (lossless paste OUT of the editor)

The editor injects a `ClipboardBackend` over `navigator.clipboard`. On
`write` it lays down BOTH `text/plain` (TSV) AND `text/html` (a real
`<table>`) via `navigator.clipboard.write([new ClipboardItem({...})])`, so a
paste into Excel/Sheets/Word lands a real grid, not a tab-soup line. On
`read` it pulls `text/plain` and parses the TSV back into `{ rows }`. It is
behind a feature check (`ClipboardItem` availability) with an honest
fallback to `writeText`/`readText`.

### 14.5 Additivity

Wholly additive: a new `host.clipboard` member + `ClipboardSurface` /
`ClipboardPayload` / `TabularClipboard` types, a new `clipboard`
`CreateBundleHostOptions` field (+ `ClipboardBackend` shape), the
`clipboard@1` feature flag, and a doc comment on the EXISTING
`capabilities.clipboard` manifest field (the enum itself is unchanged). No
existing member changed; the gate / namespace rule / every other door are
untouched.

### 14.6 The svg half (extensions ADR 341 — `clipboard.svg@1`)

`ClipboardPayload.svg` is an SVG document (UTF-8 text), the platform's
vector interchange. On write the host puts it on the clipboard as
`image/svg+xml` where the platform takes that type; on read it fills `svg`
from plain text that IS an SVG document (Illustrator writes its source
there; the browser's `image/svg+xml` is sanitised and loses `<style>`),
else from the `image/svg+xml` flavour, and an SVG text is never read as a
TSV grid. `"vector"` and `"full"` both carry it. A backend declares the
half with `ClipboardBackend.svg: true`; without it the door strips `svg`
both ways and `supports("clipboard.svg@1")` is false. The editor's backend
and the harness's `inMemoryClipboard` declare it. What browsers can and
cannot reach (no PDF anywhere) is recorded in editor ADR 289.

## 15. The capability-gated worker door (K-3 / S-07 / I-02 — `host.workers`)

The K-3 design note
([`docs/design/worker-capability.md`](docs/design/worker-capability.md)) is
the deliberation record; this section is the contract summary. The
deferral (Wave 3b, no-speculative-surface) lifts because two real
consumers exist: paged.image's decode pool and (until data ADR 561
removed it) paged.data's DuckDB worker. A bundle never touches `new Worker()` directly — the SDK owns the
primitive, the manifest gates it, the host budgets + tears it down (the
same posture as every other door).

### 15.1 The shape — host-spawned, bundle-owned workers

`host.workers.spawn({ module, name? })` resolves a DECLARED, bundle-
relative `module` path (like the wasm artifacts — never an arbitrary URL)
and hands back a `BundleWorker`: `post(msg, transfer?)` /
`onMessage(handler): Disposable` for structured-clone messaging,
`allocateShared(bytes): SharedArrayBuffer | null` for zero-copy hand-off,
and `terminate()`. `concurrency()` reports the granted count cap so a
bundle sizes its pool rather than guessing.

### 15.2 Capability gate + budgets

`capabilities.workers: { max, sharedMemory?, maxSharedBytes? }` (closed
vocabulary, CLI + schema validated). The grant is `min(declared.max,
hardwareConcurrency, 8)`; `sharedMemory` gates `allocateShared`, which
also requires `crossOriginIsolated` (the editor's COOP/COEP) and stays
under the per-bundle shared-memory ceiling (256 MiB default, a manifest
`maxSharedBytes` may only tighten). The SAB accountant is live across
every worker a bundle spawns and reclaims a worker's budget on terminate.

### 15.3 The gate vs. the no-backend door

The CAPABILITY gate (an undeclared `capabilities.workers`) makes `spawn`
REJECT in 'enforce' (a manifest bug, surfaced loudly); a missing BACKEND
is the graceful honest answer — `spawn` rejects with "no worker backend
wired", `concurrency()` is 0, `supports("workers@1")` false. The editor
injects a `WorkerBackend` that resolves the module through the bundle's
own asset base and constructs an ES-module `Worker`.

### 15.4 Trust line (v1, in-process)

Same posture as the wasm lane: the worker gets NO ambient authority — no
engine/DOM/network handle, only the bundle's already-gated JS talks to
it; the SAB is a separate bundle-owned allocation. Honesty +
accident-prevention, not a security boundary (the isolate migration is
the real boundary — K-3's worker becomes the isolate's worker then).

### 15.5 Additivity

Wholly additive: a new `host.workers` member + `WorkersSurface` /
`BundleWorker` / `SpawnWorkerOptions` types, a new `workers`
`CreateBundleHostOptions` field (+ `WorkerBackend` / `SpawnedWorker`
shapes + `WORKER_BUDGETS`), the `workers@1` feature flag, and a new
`capabilities.workers` manifest field (schema + CLI). No existing member
changed; the gate / namespace rule / every other door are untouched.

## 16. The host credential store (D-11 — `host.secrets`)

The frozen RFC
([`docs/design/credential-store.md`](docs/design/credential-store.md)) is the
deliberation record; this section is the contract summary. The deferral
lifts because a real consumer exists: paged.data's authenticated
DB-attach / remote sources need a credential the document MUST NOT carry.
A bundle never touches a secret store directly — the host owns it; the
plugin holds only references.

### 16.1 The shape — reference-only, no `get`

`host.secrets` has exactly three doors:
`set(ref, secret): Promise<void>` (the RFC's "via host UI only" — the
editor backing PROMPTS), `exists(ref): Promise<boolean>`, and
`forget(ref): Promise<void>`. There is **deliberately NO `get`**. A plugin
maps a source to a `credentialRef` STRING (e.g. `keychain:source-4`) and
holds only that string; secret bytes never enter the plugin realm. When a
source resolves, the plugin passes the ref to the host attach/fetch door
and the **HOST** injects the connection string / Authorization header on
its side of the wire — the injection point pairs with the D-03 consent
door (a consented origin + a `credentialRef` resolve host-side). The
no-`get` absence IS the contract; a trust-line test asserts the surface
has no `get` member (`secrets.spec.ts`).

### 16.2 Capability gate + the no-backend door

`capabilities.secrets: { sources: true }` (closed vocabulary, CLI + schema
validated) is the prerequisite. The CAPABILITY gate (an undeclared
`secrets`) makes every door REJECT in 'enforce' (a manifest bug, surfaced
loudly); a missing BACKEND is the graceful honest answer — `set`/`forget`
reject (`exists` answers `false`), and `supports("secrets@1")` is false.
The editor injects a `SecretStoreBackend` that owns the storage tier and
the user prompt; a headless host injects an in-memory ref store
(`inMemorySecretStore`) that holds refs but never retains the value
(upholding no-`get` end to end).

### 16.3 Editor backing tiers (honestly tiered)

The editor's reference `SecretStoreBackend` is WebCrypto-wrapped IndexedDB
when a user passphrase is set (a passphrase-wrapped AES-GCM key, namespaced
`paged:<plugin-id>:<ref>`), with a SESSION-ONLY in-memory fallback when no
passphrase/backing is configured (refs die with the tab — the RFC's honest
degradation; documents stay inert until re-entered). The WebCrypto tier is
the WEAKER tier (no OS keychain on the pure-web path — the RFC names the OS
keychain as the strong tier behind a future shell); the consent affordance
says so.

### 16.4 Additivity

Wholly additive: a new `host.secrets` member + `SecretsSurface` /
`SecretMaterial` types, a new `secrets` `CreateBundleHostOptions` field (+
the `SecretStoreBackend` shape), the `secrets@1` feature flag, and a new
`capabilities.secrets` manifest field (schema + CLI). No existing member
changed; the gate / namespace rule / every other door are untouched.

## 17. The realm-local GPU declaration (I-07 / C-1 Stage B — `capabilities.gpu`)

ADR-018 (`core: docs/adr/018-stage-b-gpu-texture-defer-record-only.md`)
is the deliberation record; this section is the contract summary. This is the
BUILDABLE, HONEST half of C-1 Stage B — and ONLY that half. It blesses, within
the capability contract, the WebGPU usage paged.image's Engine-B already does
in the bundle's OWN JS realm (I-07). It does NOT build the zero-copy
host-composited texture, which stays deferred record-only.

### 17.1 The shape — declare-only, no device handed

`capabilities.gpu: { realm: "bundle" }` (closed vocabulary, CLI + schema
validated). It is DECLARE-ONLY, exactly like the wasm artifacts: it hands the
bundle NOTHING. There is **no `host.gpu` surface, no `requestGpuDevice`, no
device/adapter/texture member** anywhere on `BundleHost`. The bundle already
has `navigator.gpu` in its own realm and drives WebGPU there itself; the
capability simply LEGITIMIZES that usage so the host can surface "this plugin
uses the GPU" to the user, and `supports("gpu@1")` reflects the declaration.

### 17.2 Why declaration-driven, not backend-driven

UNLIKE every other feature flag (`workers@1`, `secrets@1`, … which mean "a real
host backend is wired"), `supports("gpu@1")` reflects the MANIFEST DECLARATION
— because there is no device door to wire. The flag is true iff the bundle
declared `gpu: { realm: "bundle" }`. This mirrors how the wasm lane is
declare-only: presence of the artifact in the manifest is the whole contract.

### 17.3 The reserved `realm: "shared"` (and why it is rejected today)

The TS type's `realm` union is `"bundle" | "shared"` to RESERVE the shape, but
validation accepts ONLY `"bundle"`; `"shared"` is REJECTED (mirroring how
`assets ∋ "images"` was rejected until C-5's real read existed). `realm:
"shared"` would declare the future host-device-sharing path — a host-blessed
`GPUDevice` + a `SceneItem::Texture` zero-copy composite. That path is blocked
on TWO confirmed walls (ADR-018): (1) Vello has no external-texture import
(`peniko::ImageData` is bytes-only and Vello uploads into its own CPU-fed
atlas); (2) WebGPU can't transfer a `GPUDevice` across the
render-worker/main-thread realm boundary. Until BOTH lift, a `requestGpuDevice`
surface would be a fake — so the reserved value validates to an error with that
pointer, and the honest absence of any device member is the trust line (a test
asserts no `gpu`/`requestGpuDevice`/device-shaped member exists, mirroring
D-11's no-`get` keystone).

### 17.4 Additivity

Wholly additive: a new `capabilities.gpu` manifest field (`GpuCapability` type

- schema + CLI) and the declaration-driven `gpu@1` feature flag. No new
  `BundleHost` member, no `CreateBundleHostOptions` field, no SDK surface — the
  deliberate absence IS the design. The gate / namespace rule / every other door
  are untouched. The zero-copy composite + shared device remain deferred
  record-only (ADR-018); this section adds NONE of `SceneItem::Texture`,
  `requestGpuDevice`, or a host GPU backend.

## 18. Binding providers (ADR-023 phase A — `contribute.bindingProvider`)

ADR-023 (`editor: docs/adr/023-shared-panels-binding-providers.md`,
ACCEPTED 2026-08-04) is the deliberation record; this section is the contract
it lands. It is **phase A only** — the provider CONTRACT + the host adapter.
Phase B (the editor's tree/drag/rename widget tier), phase C (the one
host-owned Layers panel) and phase D (the plugin migration) are elsewhere.

**The problem, measured.** The platform's only two ways to put a panel on
screen — `contributeSchemaPanel` and `contributePanel` — both MINT A NEW
PANEL. There is no way for a plugin to serve the values a HOST panel binds
to, so "write another Layers panel" is the correct local decision every time:
Layers exists three times (editor `paged.layers`, plugin-draw
`layers-panel.tsx`, plugin-image `LayersSection`), Stroke / Fill / Effects /
Outline twice each. The fix is the inversion: **the host owns the panel; while
an edit context is active, the owning plugin resolves the values that panel
binds to** — reads and writes both.

### 18.1 Designed against THREE consumers, not one

One consumer only proves you built something shaped like its only caller.
ADR-023 named Layers; two more were added deliberately because they are
different SHAPES:

| Consumer                  | Shape                                                                        | Addressing                 | Core backing                                                       |
| ------------------------- | ---------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------ |
| **Layers**                | element COLLECTION — ordering, visibility, lock                              | row identity               | `LayerSummary`, the `layers` collection, `layerSet*` / `layerMove` |
| **Character / Paragraph** | SCALAR paths over a RANGE; value may be MIXED                                | story id + character range | the 37 `character*` / `paragraph*` PropertyPaths                   |
| **Swatches / colour**     | DOCUMENT-SCOPED resource collection the panel EDITS, plus apply-to-selection | document-level             | `swatches` / `gradients` / `colorGroups` / `inks`; `create         | edit | delete Swatch | Gradient | ColorGroup`; the colour-bearing paths |

Colour is the most universal (every plugin touches it) and the only one with a
LIVE consumer already working around the seam's absence: **plugin-sheets mints
real document swatches through the raw ops today**, because no shared panel
exists to drive them from. Its write path is therefore first-class here, not a
footnote.

### 18.2 The shape — ONE provider kind, THREE lanes

`host.contribute.bindingProvider(contextType, provider)` →
`BindingProviderHandle` (`invalidate()` + `dispose()`).

- `readProperty` / `writeProperty` — one typed `PropertyPath` at a
  `BindingTarget`. Serves a Layers row's visible/locked, a Character path over
  a range, and applying a colour to the selection.
- `readCollection` — the rows of a named `CollectionName`. Serves the Layers
  list and the swatch/gradient list. **Takes no target**: document-scoped by
  construction.
  The `links` collection (image ADR 482) is served with `ProvidedLinkRow`s:
  core's `LinkSummary` fields for a file the provider's content links or
  embeds (paged.image's smart objects), plus `actions` — the provider's
  commands for Relink / Update / Embed, which the host Links panel runs with
  `{ link: hostSelfId }`. Core has no relink operation to intercept, so the
  row names the verbs; the panel lists provider rows after the document's own
  links and enables a button only when the row offers its action.
- `applyMutation` — first refusal on a `MutationInput` the host panel would
  otherwise send straight to core. Serves the STRUCTURAL edits that are not
  property writes: `layerMove` / `layerInsert` / `layerRemove`,
  `createSwatch` / `editSwatch` / `deleteSwatch`. **It introduces no new verb
  vocabulary** — the host panel speaks core's ops and the provider intercepts
  the ones it can honour, which is "no branching on plugin identity" applied
  to writes.

ONE provider kind with three OPTIONAL lanes, not a "property provider" and a
"collection provider". The reason is lifetime, not taste: the same content-type
owner answers all three questions about the SAME active selection, so two
registrations would give them two independent lifetimes and two precedence
stacks to be reconciled by convention. Separation of SHAPE without separation
of LIFETIME.

`BindingTarget` has exactly three variants, one per addressing need:
`{selection, scope}` (the panel's ambient case; the provider resolves it in its
OWN realm, so the host never has to name a thing it cannot address),
`{element, id}` (core's `ElementId`, which ALREADY models both element kinds
and the RANGE kinds — `storyRange` carries `{story_id, start, end}` — so
range-scoped addressing is admitted by core's own type rather than a parallel
one), and `{row, collection, id}` (a row the provider itself handed out, in the
provider's own vocabulary).

### 18.3 Four read answers, and why none of them collapse

`BindingRead` is `value | mixed | absent | decline`.

- `mixed` mirrors core's OWN convention: `PropertyEntry.value` is
  `Value | null`, and the wire's comment says `None` = "mixed / indeterminate —
  a `StoryRange` whose `CharacterRun`s carry conflicting values". A Character
  panel over a multi-format selection must show "mixed", never a winner.
- `absent` vs `decline` is the pair most easily conflated and the most
  expensive to conflate. `absent` = "I own this target, the path does not apply
  to it" → the panel blanks the row and does NOT consult core. `decline` = "not
  mine" → resolution continues down the stack, then to core. Collapse them and
  a raster text layer with no leading concept shows the CORE text frame's
  leading.

Writes answer `applied` (carrying a `MutationOutcome` — the SAME type
`host.document.mutate` answers, so the host panel has ONE code path for the
provider write and the core fall-through) or `decline`. A refused write (a
locked layer) is `{applied:false, error}`, not a decline: the provider owned it
and said no.

**The undo rule the type states and cannot enforce:** a provider's write MUST
land through a door that participates in undo — `host.document.mutate` (the
document stack) or its active context's OWN op-log when that context owns undo
(ADR-012 Tier 1). Either way Cmd-Z works. A provider mutating outside both IS
the side channel this contract exists to prevent; the contract cannot police a
callback in the plugin's realm, so it is stated as a requirement on the
implementer, honestly.

### 18.4 Lifetime is BORROWED from the edit context

A provider is consulted only while the edit context named at registration is
ACTIVE. It borrows `contributeEditContext`'s activation rather than inventing a
parallel notion of "who is active", because the shell's context stack ALREADY
is that notion. Concretely the SDK adapter **wraps the context's own
`onEnter`/`onExit`**, so activation is DERIVED from the shell's stack and
cannot drift from it — no second signal, no new editor API, and the bundle's
own hooks still run first-class (the wrap is additive; `onExit` runs the
bundle's hook BEFORE deactivating so its teardown can still resolve through its
own provider).

Consequence, stated rather than discovered: **a provider is never consulted
while its context is inactive — including for the document-scoped lanes.** A
plugin's colour vocabulary shows in the host Swatches panel while you are
inside that plugin's frame and not after you leave it. That is exactly the
retargeting ADR-023 set out to copy (there is ONE Character panel, and it
retargets), applied consistently. A plugin needing its resources visible
document-wide keeps its own panel. Worked through for the live consumer:
plugin-sheets mints its swatches from inside its K-1 modal cell session, and
the swatches it minted are real document swatches that core's own `swatches`
collection carries afterwards — so the context-scoped lifetime costs it
nothing.

### 18.5 Precedence, and fall-through as a typed refusal

Resolution walks the active stack **innermost-first**. That is the whole
precedence model: contexts nest (the shell pushes, Esc pops one level), so the
innermost active context is by construction the one that owns the selection. A
`decline` continues down the stack. A path the provider did NOT declare is
never offered to it at all — the declaration IS the gate.

The registry answers a claim or a typed `resolved:false` / `handled:false`
refusal, and **the HOST does the fall-through to core**. The registry holds no
editor handle and must not: keeping the two separable is what lets the isolate
implementation be an RPC proxy of exactly this shape. The split is the lesson
`document.planarRegions` records — a refusal that looks like an empty result is
a bug generator; here `resolved:false` is structurally unmistakable for
"claimed, and the value is empty".

**One row-scoped exception, and it is load-bearing.** For a
`{kind:"row", collection}` target, only providers owning that collection are
consulted, and an owned-but-undeclared path answers `absent`, NOT `decline` —
because a row a provider handed out does not exist in core, so falling through
would show the core selection's value for a row core has never heard of.

### 18.6 The vocabulary rule: core-modelled values ONLY

ADR-023 left open "whether a provider may serve paths core does not model … and
inventing synthetic paths is its own decision". **DECIDED: no.** A provider
addresses core's vocabulary and nothing else — `PropertyPath`,
`CollectionName`, `Value`, `MutationInput["op"]`. In order of weight:

1. A synthetic path is IDENTITY-SHAPED by construction: only its minter knows
   it exists, so a host panel binding to one must know which plugin is active —
   the exact anti-pattern ADR-023's Consequences section names.
2. The shared vocabulary IS the interoperability contract. It is what makes a
   DOCX run, a sheet cell and a raster text layer interchangeable behind one
   Character panel. Widen it per plugin and you have three panels again,
   wearing one panel's clothes.
3. It is enforceable at the TYPE level today at zero runtime cost — those are
   closed unions in the vendored wire — and doubly so: a declared path must
   exist AND its value must be expressible as a core `Value`.
4. The escape is the one every other gap here takes: add the path to core (an
   RFI row + a protocol bump), or keep the surface on a plugin-owned
   `contributePanel`, which ADR-023 explicitly PRESERVES for surfaces with no
   host counterpart.

Applied to the case that forced the question: paged.image works in raster
RGB/CMYK pixel values and paged.web in CSS colours, neither of which has a
`SwatchSpec` behind it. **Those do not become swatch providers** — they keep
their own colour panels, and may serve only the core-modelled half they can
honestly express as a `Value`, declining the rest. The ruling deliberately does
not touch the case that already works: plugin-sheets mints real `SwatchSpec`
swatches, so core-modelled colour is first-class through `readCollection` +
`applyMutation`.

A collection provider's rows MUST likewise carry CORE's row shape for that
collection (`LayerSummary` for `"layers"`, …) — that is the same rule applied
to collections, and it is what lets one host list render provider rows and core
rows with one renderer. Where a provider's model has no counterpart for a
field, the honest way to suppress the control is to leave that PATH out of
`provides.paths`, which the row-scoped `absent` rule turns into a blanked
control rather than a lie.

### 18.7 Gates — three, all loud, and no new manifest field

1. **Capability**, borrowed whole from the edit context:
   `contributes.editContexts[]` must declare the type →
   `PluginCapabilityError`. There is deliberately **no separate manifest field
   and no separate capability**: the authority a provider exercises IS the
   authority the active context already holds over the selection it owns, so a
   second declaration would be ceremony, not a gate. (Precedent:
   `EditContextContribution.toolIds` swaps the whole tool rail and is not
   separately declared either.) It also leaves `manifest.schema.json` and the
   hand-mirroring CLI untouched.
2. **Ordering**: the context must already be registered by THIS bundle. A
   provider on an unregistered type could never activate; accepting it would be
   the fake-interactive failure the platform refuses.
3. **Declaration shape**: a lane declared without its callback, a repeated
   entry, or an empty `provides` is refused — each would make the provider
   silently unreachable.

Feature flags follow the `contribute.schemaPanel@1` + `schemaPanel.renderer@1`
precedent exactly: **`contribute.bindingProvider@1`** is STATIC (this SDK has
the door), **`bindings.provider@1`** is DYNAMIC (a shared registry is wired, so
something will actually consult the provider). With no registry the door warns
and returns an inert handle — never a throw, never a silent success.

### 18.8 The registry — shared, host-injected, isolate-shaped

`createBindingProviderRegistry()` (plugin-sdk) is the same injection shape as
`createDataProviderRegistry` and for the same reason: resolution is
CROSS-BUNDLE, so the editor builds ONE and passes the SAME instance to every
`createBundleHost` call. It keeps the active context stack (written by the
adapter from the shell's hooks) and the registered providers, and exposes the
host-side `activeProviders / readProperty / writeProperty / readCollection /
applyMutation / onDidChange`. The headless harness default-injects one, so the
seam is exercisable in conformance suites without an editor.

`invalidate()` exists because the host's usual refresh signal
(`document.onDidChange`) fires on ENGINE mutations, and a provider's state
frequently changes without one — a raster layer toggled inside plugin-image's
own wasm layer graph moves no engine page. Without it the host panel goes
quietly stale. Coarse by design ("re-read", not a per-path diff): panels are
small, and a diff protocol here would be a second damage-tracking system on the
wrong side of the wire.

Every request and every answer is plain, `structuredClone`-able data,
deliberately, so the seam proxies across the isolate unchanged. The provider's
four callbacks are the non-clonable part; across the isolate they become RPC
stubs the host calls by (plugin, contextType) — a SECOND registry
implementation, not a contract change (§6).

### 18.9 Additivity

Wholly additive: a new `host.contribute.bindingProvider` member, the
`binding-provider.ts` types, a `bindingProviders` host option, the
`createBindingProviderRegistry` export, and the two feature flags. No existing
member changed; **no manifest field, no capability, no wire change, no
`PropertyPath`/`CollectionName` addition**. The one behavioural change to an
existing door is internal and additive: `contribute.editContext` wraps
`onEnter`/`onExit` when a registry is injected, and the bundle's own hooks run
unchanged.

### 18.10 Named gaps — what phases B/C will hit

Recorded here rather than left for phase C to discover:

- **`LayerSummary` is FLAT.** It carries `selfId / name / visible / locked /
printable / z` and has no `children`, `parentId` or `depth`; the only nested
  wire shape is `SceneTreeNode`, which is not layer-scoped. ADR-023 phase B
  asks the editor for **tree rows**, and phase C for a Layers panel with
  nesting — but there is no core row shape for a tree to render. That is CORE
  work (a parentage field on `LayerSummary`, or a different read), not contract
  work, and this seam neither creates nor blocks it: a provider serving nested
  rows today would have to invent a row shape, which the vocabulary rule
  forbids.
- **Row identity is a string here; plugin-image keys its layers by numeric
  index.** `BindingTarget.row.id` is deliberately opaque to the host, so the
  provider maps it back — but a provider whose rows are index-keyed must mint
  STABLE ids (plugin-image already carries a stable numeric `id` alongside
  `index`), because an index-derived row id goes stale on every reorder.
- **The three shipped Layers surfaces implement three different subsets** —
  the editor has no opacity/blend, plugin-draw no drag-drop, plugin-image no
  `printable` and no engine ids. `provides.paths` + the row-scoped `absent`
  rule is how a host panel learns what it may offer; phase C must actually READ
  `activeProviders()` and disable rather than assume.
- **Structural ops are core's op vocabulary, which means a provider must be
  able to express its verb as one.** `layerMove`'s absolute `newIndex` and
  plugin-image's `(from, to)` reorder are reconcilable; a verb with no core op
  at all (plugin-image's "duplicate layer") has no lane and stays a plugin
  command. That is the vocabulary rule biting where it should.

### 18.11 `provides.writablePaths` — the read/write split (added by the phase-C/D Character/Paragraph consumer, 2026-08-05)

The property-WRITE lane was the one lane the first two proof consumers never
exercised, and that is not a coincidence — it is what §18.1's "three shapes"
was for. **Layers** and **Swatches** both write STRUCTURALLY, through
`applyMutation`, whose availability is DECLARED in `provides.ops`. So a host
panel can ask "may this control work?" synchronously and disable it, which is
exactly what the Swatches slice's `useCollectionOpOffered` does. The property
lane had no such declaration: `writeProperty` is an optional _callback_, and a
callback's absence does not reach `activeProviders()`.

That left a contradiction inside §18.3/§18.5. The op lane's rule is _an
undeclared op must not reach core — the panel is showing somebody else's rows_.
The path lane's rule said the opposite: that an absent `writeProperty` lets
writes **fall through to core**. Fall-through there is the WRITE-side form of
the `absent` lie: the panel is showing a sheet cell's font size and the commit
lands on whatever core text the caret last touched.

Both halves are now fixed, and both are additive:

- **`BindingProviderScope.writablePaths`** optionally NARROWS `paths` to the
  subset that accepts writes. **Omitted means all of them**, so no existing
  provider changes behaviour. `[]` is the honest read-only declaration.
- **A claimed read is never re-aimed at core on write.** `writeProperty`'s
  doc comment is corrected; the host drops a refused write for a path a
  provider claimed, rather than sending it to the engine.
- Gate 3 grew two checks: a `writablePaths` member outside `paths` is a loud
  registration error (it would never be asked about — the silent-loss shape
  the dupe check exists for), and a NON-empty narrowing without
  `writeProperty()` is too. An EMPTY one needs no callback, because "I read
  these and write none" is precisely what it declares.

Forced by a real bundle, per the no-speculative-surface rule: **paged.sheet**
as the Character/Paragraph provider reads a cell's font face/size out of the
workbook and can write NONE of it — all spreadsheet semantics live in Rust and
the engine has no cell-style write API — so it declares
`writablePaths: []` and the host renders those controls read-only instead of
fake-interactive.

### 18.12 `panelIds` vs. a retargeting panel — the docking rule, and why NO contract member was added (2026-08-05)

The defect ADR-023's _Still open_ names first: **`EditContextContribution.panelIds`
fights a shared panel.** `panelIds` lets a context raise its OWN panels on
enter. It was written when every panel belonged to exactly one owner, so
"raise mine" and "keep the shared one visible" could not conflict. §18 makes
them conflict: entering `paged.draw`'s `vectorGraphic` raises draw's Stroke
panel into the editor's right dock, that dock renders ONE panel at a time, and
the shared Layers panel is therefore **off screen at the precise instant it
retargets** — the one instant this whole seam exists to produce. Not
theoretical: it is what the Layers slice's first run failed on.

**The obvious fix is a sibling field, and it is refused.** `servesPanelIds:
["paged.layers"]` beside `panelIds`, three reasons in order of weight:

1. **It is a HOST LAYOUT fact, not a plugin fact.** Whether raising one panel
   displaces another depends on the host's dock topology. In a multi-pane
   shell both are visible and the question never arises. A plugin cannot know
   that and must not have to.
2. **It puts HOST PANEL IDS in plugin code.** `provides` is the declaration
   §18.6 spent four arguments making identity-free; a plugin naming
   `paged.layers` re-introduces exactly that coupling one layer up, in the
   same contract, for the same panel.
3. **It can DRIFT from `provides`, and both directions lie.** Declare a panel
   you do not serve and it stays on screen showing CORE rows while the user is
   inside your frame — the §18.3 `absent` lie in docking form. Omit one you do
   serve and the defect is simply unfixed.

**So the contract gains nothing.** The answer is a set intersection over
vocabulary that already exists on both sides, computed by the host:

- the PROVIDER half is `BindingProviderScope` — `provides.collections` /
  `provides.paths`, which a provider must already declare correctly or nothing
  about it works;
- the PANEL half is what a MOUNTED host panel actually asks the seam about,
  reported by the seam hooks themselves rather than declared per panel (the
  editor's `catalog/panel-binding-surface.tsx`). A `PanelContribution.serves`
  field would have been a second copy of what `useProvidedCollection("layers")`
  already says, and the copy rots the first time a panel grows a binding. This
  is the precedent ADR-023's own outcome praises — _"put in the PLATFORM, not
  the panel, so every schema list inherits it"_ — applied to the docking rule.

The rule: **on enter, OPEN each declared panel; withhold the RAISE when the
panel on screen is one the entering context's providers serve.** Everything
else is unchanged, and that matters — the withholding is targeted, not a
blanket "never steal focus", or the panel-set swap would be dead. Proven both
ways in the editor's `layers-retarget` spec: with Layers on screen the raise is
withheld and the panel retargets in place; with Character on screen (which draw
answers nothing for) the same entry raises Stroke exactly as before.

**The authority is purely NEGATIVE.** "This context serves that panel" can only
ever withhold a displacement. It never opens, raises or closes a host panel, so
a wrong declaration cannot be used to take over the user's dock — the worst it
can do is fail to raise the plugin's own panel, which is visible and harmless.
A context that wants a shared panel SUMMONED must still ask the user's shell
door; borrowing the provider declaration for that would be a positive authority
nobody granted.

**An unmounted shared panel is not a failure mode.** The three doors that could
have been asked to do something here — closed, behind another tab, in a dock
group that is collapsed — all resolve to _nothing happens, safely_, because
resolution through this seam is PULL-BASED at mount and not a push to a
subscriber. There is no listener to leak, no stale render to correct, and no
error to swallow: the panel resolves through `activeProviders()` the instant it
mounts, so it shows the provider's rows on the next activation. `invalidate()`
and `onDidChange` wake only MOUNTED panels, which is exactly right. The editor
asserts this directly (`AC-NO-DISPLACE-2`) rather than leaving it as a claim.

**What this does NOT close.** The tab STRIP is chrome that outlives the panel
it names, so a tab reading "Layers" while a provider is active carries no hint
that its content has retargeted; the "provided by" affordance lives INSIDE the
panel and is therefore invisible until you open it. That is a legitimate
residual (a provenance mark on the tab), not part of this rule.

### 18.13 The workspace and readout lanes (extensions ADR 340, 2026-10-27)

Two more optional lanes, for host CHROME rather than panel values, both
borrowing the provider's lifetime like the others:

- **Workspace** (`provides.workspace`, `readWorkspace`, `editGuide`,
  optional `workspaceView`). The active context names the frame the host
  rulers measure in: a page, an origin on it, page pt per base unit (an
  image pixel), the extent, the ruler unit and base units per physical
  point, plus its own guides and whether they show and are locked. The
  host draws those guides and drives them with its one guide machinery
  (drag out of a ruler, move, drop on a ruler to delete, Escape), sending
  each result to `editGuide`; the host grid covers the workspace in its
  units; `workspaceView` hands the provider the host's grid and snap state
  so the context's own tools snap to the lines the host draws.
- **Readouts** (`provides.readouts: ["info"]`, `readReadouts`). Labelled
  rows the Info panel shows while the context is active (a raster image's
  pixel colour under the cursor, its selection and Ruler measurements).

Neither is a `PropertyPath`: rulers, guides and a readout are not
document values and nothing is written to core, so the vocabulary rule
(§18.6) is not widened. The host asks one question per lane whose answer
has the same shape for every content type. Both are probed as dynamic
flags, `bindings.workspace@1` and `bindings.readouts@1`, true when a
shared registry is wired.

## 19. One entry gesture for canvas content (K-13 — `entry: "doubleClick"`)

**Rule: any plugin that exposes content to the canvas is entered by
double-clicking its frame.** `EditContextContribution.entry` is a
one-member union so the compiler enforces it.

This is a PRODUCT rule, and it outranks the convenience of matching a
plugin's internal state exactly. A user learns "double-click to go
inside" once, and it has to hold for a vector group, a spreadsheet, a
web frame, a Word document and a raster image alike. The moment one
bundle enters some other way, "how do I get into this thing" becomes
plugin-specific trivia — a cost paid by every user of every plugin, to
save one plugin author some wiring.

### Why `"command"` was removed rather than implemented

`entry` used to accept `"doubleClick" | "command"`, with the second
documented as "programmatic / menu-driven". Nothing implemented it, on
either side:

- `EditContextRegistry` is `register`-only;
- `BundleHost` has no context-enter member anywhere in `host-impl.ts`;
- the shell's `enter` is a React hook inside `useEditContextStack`,
  which no bundle can reach;
- the editor's only wired entry path is
  `tryEnterEditContext(hit: DoubleClickHit)`.

So a plugin could declare a command-entry context, pass manifest
validation, register it successfully — and it was dead on arrival. That
is the same shape as the `absent` lie ADR-023 exists to prevent, one
layer up: a declaration the platform accepts and then silently never
honours.

An audit at removal found **5 of 5 content plugins already on
`"doubleClick"`** (draw `vectorGraphic`, web `webFrame`, sheets `sheet`,
doc `wordDocument`, image `rasterImage`) and **zero users of
`"command"`**. `plugin-publish` and `plugin-data` declare no edit
contexts at all, correctly — foreign-format I/O and a data provider have
no canvas editing mode to enter. Removing the member therefore broke
nothing and moved the rule from review-time to compile-time.

Kept as a one-member union rather than deleted outright: the field is
where a second gesture would be declared if one is ever genuinely
warranted, and an author reading it should see that the choice was
MADE, not that it was never considered. `plugin-cli`'s hand-mirrored
`ENTRIES` set was narrowed in the same change — the CLI and the schema
change together, per this repo's rules.

### What this costs, stated rather than hidden

A plugin whose natural activation window is not "the user is inside this
frame" has to live with the frame boundary anyway. paged.image is the
worked example: its binding providers would ideally activate on "I hold
this raster frame", which the plugin knows from its own ingest and not
from a gesture. It takes double-click entry regardless, and scopes
provider answers by DECLINING when its own state says there is nothing
to serve — which the binding contract already models properly.

### The entering point [W-19]

A double-click is also a POINT. `EnteredEditContext` carries it on a
pointer entry: `pageId`, `pagePoint` (page-local pt) and `contentPoint`
(frame-content pt, the same mapping `ContentPointerEvent` uses), so a
context that edits by pointer places its caret or picks its cell where
the user double-clicked instead of asking for a second click. The
Type-tool click on plugin-owned content is a pointer entry too;
`host.shell.enterEditContext` is not, and passes none. The shell fills
the fields; the SDK passes the context through untouched (including
through the binding-provider wrapping of `onEnter`) and advertises
`editContext.enterPoint@1` only when the host says it delivers them
(`CreateBundleHostOptions.editContextEnterPoint`).

## 20. Plugin-built documents and the batched measure (D-26 / D-27 — `host.documents`, `host.text.measureStrings`)

paged.data's merge writer found two missing doors. "Merge to new document"
needs a SECOND document, and no door could produce one (D-26). Overset is
decided by measuring every distinct word, and `measureString` measured one
word per host call: 133 of the 148 host calls of a 57-record merge (D-27).

### 20.1 `host.documents` — replace, do not multiply

```ts
interface DocumentsSurface {
  exportPaged(): Promise<Uint8Array>;
  open(
    bytes: Uint8Array,
    options?: { name?: string },
  ): Promise<OpenDocumentResult>;
}
type OpenDocumentResult =
  { opened: true; pageIds: string[] } | { opened: false; reason: "declined" };
```

The editor holds ONE document at a time; there are no tabs and no
document handles. The smallest door that makes "a second document" possible
is therefore "replace the active one with bytes the plugin built", plus the
serializer that lets the plugin start from a copy of the template:

1. `const template = await host.documents.exportPaged()` — the same `.paged`
   container File > Save writes;
2. `await host.documents.open(template, { name: "Catalog (merged)" })`;
3. merge into the opened copy with the ordinary `host.document.mutate`.

A handle-based multi-document API (create, mutate document B while A stays
on screen) was rejected for now: the engine worker owns exactly one model,
so every door would need a document id on the wire. Rejected too: a
plugin-settable "dirty" flag. The engine's dirty flag means "edits since
load"; an opened copy starts clean with an empty undo history, and the
merge's own mutations are what mark it edited. Setting dirty with no edit
behind it has no wire op and would be a lie the save path cannot honour.

**Why not `nativeDocument.open`.** That door is an importer's: it runs
after the user chose File > Open and confirmed discarding their edits
there. `documents.open` is reached from a plugin's own command, so the
HOST asks first: when the active document has unsaved edits the backend
shows a keep/discard prompt naming the requesting plugin, and a "keep"
answers `{ opened: false, reason: "declined" }`. Declining is an ordinary
outcome, not an error; a load failure rejects. The requester identity
comes from the bundle's manifest, never from the call's arguments.

**What the opener must expect.** A successful open broadcasts
`documentLoaded` like any open, so every bundle, the caller included, sees
a document switch. The copy carries the template's `paged/<plugin-id>/`
parts: a bundle that restores per-document state from its parts restores
the template's state into the copy, and must finish that restore before it
mutates (paged.data: await `whenRestored()` after `open`).

**Gates.** `capabilities.documents: { export?: boolean; open?: boolean }`
(schema + CLI validated, closed vocabulary). `export` is separate because
`exportPaged` reads the WHOLE container, other plugins' parts included.
Both doors throw `PluginCapabilityError` undeclared in 'enforce'. With no
backend both reject and `supports("documents.exportPaged@1")` /
`supports("documents.open@1")` are false. The headless host wires a
backend (`exportPaged` through the engine, `open` = direct load + the
`documentLoaded` fan-out) and takes `confirmReplace` as the stand-in for
the prompt (default: discard).

### 20.2 `host.text.measureStrings` — one call, same answers

```ts
measureStrings(family: string, style: string | null,
  texts: readonly string[], sizePt: number): Promise<TextMetrics[]>;
```

One face and size, many strings, one `TextMetrics` per input in order.
Every entry equals what `measureString` answers for that string, so a
bundle can switch freely. The editor backs it with
`PagedEditor.text.measureMany`, which crosses to the worker once; the
worker loops the engine shaper there. The engine already serves one
string per call (`CanvasWorker.measureText`), so the batch needs no new
wire kind or protocol. `supports("text.measureStrings@1")` means "one
round-trip"; without it the door fans out to `measureString` (or the
estimate) and still answers. The headless host keeps the estimate by
default (existing suites pinned it); `createHeadlessHost({ engineShaper:
true })` backs both doors with the engine shaper.

### 20.3 Additivity

Wholly additive: `host.documents` + `DocumentsSurface` /
`OpenDocumentOptions` / `OpenDocumentResult`, `TextSurface.measureStrings`,
the optional `PagedEditor.text.measureMany`, `CreateBundleHostOptions.documents`
(+ `DocumentsBackend`), `capabilities.documents`, four feature flags, and
the harness options `engineShaper` / `confirmReplace` +
`openedDocuments()`. No existing member changed.

## 21. The object model (ADR 329 — `contribute.objectModel`, `host.objects`)

**Status:** contract, registry and core seam published since
0.2.45-canary.0 (the core seam speaks protocol 71, §21.9); every
first-party bundle contributes a model. Records: core ADR 131 (addresses)
and ADR 132 (schemas, `Set`); [ADR 329](docs/adr/329-plugins-contribute-a-typed-object-model.md)
(this contract) and [ADR 324](docs/adr/324-node-cli-over-the-headless-host.md)
(the Node CLI that injects it). The proposal for this contract was numbered
323, and the code still cites it as "ADR 323"; that number belongs to page
navigation (ADR 329 records the history). The versions 0.2.43 and 0.2.44
named below were development versions: the published 0.2.43-canary.0
carries page navigation and no object model, and 0.2.44 was never published.

**The problem.** A data binding, a Boa script, a CLI and a panel field all
need to name an object and set one of its properties the same way. Core
had four addressing schemes and 45 dedicated property ops; plugin state
(image layers, sheet cells, draw recipes) was reachable only through each
plugin's own panels; commands took `payload: unknown`.

### 21.1 The shape

- `host.contribute.objectModel({ kinds, commands })` → `ObjectModelHandle`
  (a `Disposable` plus `changed(addresses?)` for state the engine does
  not see). A kind is `{ kind, title, schema: PropertySchema[], content?,
hostOf, list, get, set?, batch? }`; addresses are
  `plugin:<manifest.id>/<kind>/<id>`. A typed command is `{ id, title,
args: ValueType, result?, handler(ctx: { objects }, args) }`.
- `host.objects` — `query / get / getAll / set / batch / schema / kinds /
commands / invoke / onDidChange` over core AND every plugin. Reads
  answer `ObjectValue` (`value | mixed | absent | refused`), writes
  `ObjectWriteResult { applied, undoSteps, code?, reason? }` — expected
  failures are results (tenet 5); only `invoke` rejects, because a command
  returns arbitrary data.
- The value types and schema rows are ADR 132's verbatim (`ValueType` with
  `kind`, `PropertySchema` rows with `path`, `access`, `range`, …), so a
  plugin row and a core catalog row render through one `PropertyField`.

### 21.2 Addresses are a TS MIRROR, and a session handle

`parseAddress` / `formatAddress` / `parseSelector` (plugin-sdk
`object-address.ts`) mirror core's `paged_wire::Address` grammar: canonical
`textFrame:<id>` … `storyRange:<id>@a..b`, `page:#n`, `cell:<t>/<r>,<c>`,
`style:<family>/<rest>`, `textVariable:<id>`, `plugin:…`, `$h:`; aliases
(`story:<id>@a..b`, `rect`, `textvariable`, …) parse and are never emitted.
Escaping follows core's protocol-71 rule exactly: a plain id runs to the
end of the address verbatim (`story:Story/u1`, `layer:Layer/u0`), and `%`
escapes ONLY the delimiter that would end an id — the `@` of a story id in
`storyRange:` / `field:`, the `/` of a table id in `cell:` and of the
plugin id and kind in `plugin:`, the `>` of a master scope — and `%`
itself there. fast-check pins `parse(format(a)) = a` and
`format(parse(s)) = s`, and the spec runs core's corpus: every
`idGrammar` example of the vendored catalog parses and formats back
byte-identically.

An address is a SESSION handle: InDesign renumbers every `Self` on save.
Nothing in this contract persists one. A plugin object's labels live on
the core element `hostOf` names (a page item or story — hosts whose
`x-paged:` labels survive InDesign), under the plugin's own
`x-paged:<id>` key, never `Label`; the registry escapes non-ASCII label
values as `\uXXXX`. Persisted binding targets (ADR 558/559) are
selectors over names and labels.

### 21.3 Routing, and one undo step per batch

`createObjectRegistry({ core })` is shared and host-injected like the
data- and binding-provider registries (`CreateBundleHostOptions.objects`;
the harness and the CLI build one). `plugin:` addresses go to the kind's
owner; everything else to `CoreObjects`. A batch is validated against the
schema (never coerced — `coerceValue` is the explicit door a text surface
calls first), PLANNED in full, and only then applied: core ops become
mutations, plugin `batch`/`set` answer an `ObjectWrite` — `mutations`,
`state` (content-addressed parts + a label hash on the host element, the
label-hash pattern), `both`, or `rejected`. Parts are written first
(content-addressed, so harmless if the commit then fails), and every
mutation plus every label goes to the engine as ONE `batch` — one undo
step, which reverts the label, which is how a plugin's state comes back
on undo with no plugin-side history. A refusal anywhere applies nothing.

### 21.4 The core seam below protocol 71 (the interim table)

Since 0.2.44 this is the FALLBACK (`core-objects-v70.ts`), used while the
engine reports protocol < 71 (§21.9). `core-objects-v70.ts` maps each core kind through one table onto the v69 wire:
frame and story-range paths → `setElementProperty` /
`requestElementProperties`; story `content` → `deleteRange`+`insertText`;
layers → `layerSet*`; `pageBounds` / `appliedMaster` → `resizePage` /
`applyMasterToPage`; doc defaults → `setDocumentDefaults`
(read-modify-write); swatch `space`/`value` → `editSwatch`; styles →
`setStyleProperty`; core `delete` of items/pages/layers → `deleteFrame` /
`deletePage` / `layerRemove`. Tables, cells, fields, gradients, items on
masters and core `create` answer `unmapped`: the wire has no form for them.
Core selectors are evaluated here over the scene tree and the collections
(containment doc → spread → page → items; `label.<key>` reads an item's
`x-paged:` labels from the same tree read). The schema rows come from
`core-schema.ts`, a `Record<PropertyPath, …>` (a new wire path fails
typecheck until classified) whose wire variants were read off the
published engine; the rows it could not probe are marked `inferred`.
Where the vendored catalog types a path, this seam serves the catalog's
type, range and default (the wire variant is the same on the older
engine), so only `tableRowCount` / `tableColumnCount` stay `inferred`.
Tables and cells read and write through `TableCell` / `Table` ids once a
table's story is known (`CoreObjects.noteTableStory`, moved here from the
editor's object-model shim).

### 21.5 Gates

- **Runtime:** `contribute.objectModel` requires every kind in
  `contributes.objectModel.kinds[]` and every typed command in
  `.commands[]` (namespaced); a kind with no rows, a non-`ValueType` row
  or a repeated path is refused; an INLINE manifest schema must name the
  same paths as the runtime rows. `host.objects` reads need
  `document.read`, writes `document.write` (refused as `denied`).
- **plugin-cli `validate`:** the same rules on the manifest, with schema /
  args files resolved bundle-relative; a typed command without `args`
  fails.
- **Untyped commands** are migration debt in a shrink-only baseline,
  `packages/plugin-cli/untyped-commands.baseline.json` (draw 107, image 39,
  sheet 24, data 9, web 7, doc 1 at 2026-10-06; after the first plugin
  wave: draw 10, image 0, sheet 8 — image keeps an EMPTY entry, so any new
  untyped command fails), shipped with the CLI so
  each plugin repo's `validate` fails a NEW untyped command;
  `scripts/assert-untyped-shrinks.mjs` (contract guard) fails a commit
  that grows it.
- **Flags:** `contribute.objectModel@1` and `objects@1` are static (core
  addresses always route; without an injected registry a private one
  serves core + the bundle's own kinds); `objects.shared@1` means a shared
  registry is wired.

### 21.6 Divergences from the proposal as written, and why

- `ObjectValue` gains `{ kind: "refused", code, reason }`: an unknown
  address or path is not `absent` ("does not apply to this object").
- `ObjectWriteResult` gains `code`, `index` and `outcome` (minted ids).
- `ObjectQuery` gains `predicates` (the parsed step), so a kind can apply
  them itself; the registry post-filters regardless.
- `contribute.objectModel` returns `ObjectModelHandle` (a `Disposable`
  with `changed`), and `host.objects` gains `commands()`.
- A kind without `batch` takes one `set` per batch (several independent
  `set` plans would each start from the same state and lose updates).
- The contribution gains a PLUGIN-level `batch` (§21.8).
- A PLUGIN command's `invoke` cannot share a batch with writes (it runs
  arbitrary code; it cannot join an undo step). A typed CORE command can
  (§21.12).

### 21.7 Additivity

Wholly additive: new members `contribute.objectModel` and `host.objects`,
new types, a new manifest field, a new host option, new runtime exports.
The harness also gains `objects` and `dataProviders` (shared, injected
into every bundle host) and now hosts SEVERAL bundles at once — `host`
is the last loaded one's; the old "one bundle per headless host" throw is
gone. 0.2.44 re-vendors the protocol-71 wire and catalog (additive: `set`,
the text-variable ops, new `Value` variants, `propertySchemas`) and adds
`ObjectWriteResult.created`, `ValueType` struct `shape` / `open` and the
`textVariable` address — all additive. One behaviour change: the address
formatter no longer percent-escapes a plain id (`story:Story/u1`, not
`story:Story%2Fu1`), because core's grammar reads the id verbatim.

### 21.8 Fix-ups from the first consumers (0.2.43-canary.0)

The image, sheet, draw, publish and slide branches found these; each has a
spec in `object-model-fixups.spec.ts` (real engine, canvas-wasm 0.70.0).

- **Plugin-level `batch(ops)`** on `ObjectModelContribution`: every
  `set`/`create`/`delete` op of a batch that targets ANY kind of the
  plugin, in batch order, in ONE call. Kinds that share state (image layers
  - adjustments, sheet sheets + cells, draw libraries) need it: planned per
    kind, each plan starts from the same state and the later write drops the
    earlier one. Without it the registry still plans per kind, and two
    per-kind `state` writes on one host with the same key are REFUSED
    (`failed`, "conflicting state writes") instead of losing an update.
    Writes with DISTINCT sub-keys on one host merge.
- **Labels follow core's rule: one label per plugin per host.** Core takes
  exactly `x-paged:<pluginId>` (caller-checked) with the envelope
  `{v: int >= 1, data: {…}}`, ≤ 64 KiB. A `state` write's `labelKey` is
  that key (then `labelValue` is the whole envelope, validated before
  anything applies) or a SUB-KEY `x-paged:<pluginId>.<sub>` (`[A-Za-z0-9_-]+`):
  the registry reads the current envelope, sets `data[<sub>]` (JSON-parsed
  when `labelValue` is JSON text) and writes ONE merged label. Any other
  key is `denied`. Metadata mutations a plugin RETURNS
  (`setPluginMetadata` / `setDocumentMetadata` / `setPageMetadata`, also
  inside a `batch`) get the same key and envelope check, and the caller is
  filled in (a foreign caller is `denied`).
- **Label hosts:** a page item, a story (range), a PAGE (`page:<id>`,
  `page:#n`; protocol 70 `setPageMetadata`) or the DOCUMENT (`doc`;
  `setDocumentMetadata`). The core seam gains a read-only `labels` row
  (key → envelope JSON) on `frame`, `page` and `doc`, and page nodes carry
  `label.<key>` attributes, so `page[label.x-paged:paged.slide^={]`
  selects. On a pre-70 engine a page-hosted write answers `unmapped`.
- **Struct fields** may be `optional: true` or carry a `default`
  (`StructField`); the default must fit the field's type (checked at
  registration). `invoke` (and a struct-typed `set`) fills defaults before
  the handler runs; optional fields stay absent.
- **Heavy rows:** `PropertySchema.heavy`; `getAll(address)` skips heavy
  rows and `content` (core's story `content` is heavy) unless
  `getAll(address, { content: true })`.
- **Indexed paths:** a row path may end a segment with `[]`
  (`points[]`, `points[].smooth`); its type is ONE item's. A concrete path
  (`points[3]`, `cells[B4]`) resolves to the exact row first, then to its
  indexed form (`rowPathOf`, `findRow`). Row paths are checked against one
  grammar (`ROW_PATH`, mirrored in plugin-cli); `getAll` skips indexed
  rows.
- **`hostOf` may be async.**
- **Plugin steps in selectors:** a plugin step may be scoped by core steps
  AND by plugin steps. An item or story scope, or a plugin object, reaches
  `list` as `within`; a CONTAINER scope (`doc`, `page:`, `spread:`,
  `master:`) never does: the registry lists unscoped and keeps the objects
  whose `hostOf` is the container or an item inside it. So
  `page:#2 > plugin:media.paged.image/layer` works without the plugin
  knowing pages. A core step AFTER a plugin step still selects nothing.
  Layers (`layer:`) are not containers in the scene tree, so a layer scope
  matches only objects hosted on the layer itself.
- **Core seam rows typed by meaning, not wire variant** (audit against
  core's `PropertyPath` doc comments): `frameStrokeMiterLimit` is a plain
  number (a multiple of the stroke width, 1–500); inner-shadow / inner-glow /
  feather / directional-feather chokes, outer-glow spread and bevel depth
  are percentages; bevel altitude is degrees; the four `cellInset*` rows
  are lengths on the `length` wire (they were `text`). Percent rows carry
  0–100 (opacity, tint, noise, choke, spread).

### 21.9 The core seam on protocol 71 (ADR 131 / 132)

`createCoreObjects(getEditor, { protocol? })` feature-detects the engine:
an explicit `protocol` (the headless harness passes its engine's), else
ONE `requestQuery { selector: "doc" }` probe — every engine reply carries
`protocol`, and an engine that predates the message still answers it (a
salvaged `mutationFailed`), so the probe never hangs. At >= 71
(`core-objects-v71.ts`):

- **Reads** are `RequestGet { address, path }`; **writes** are
  `Mutation::Set { address, path, value: { type: <row.wire>, value } }`
  — core resolves each path (virtual or not) to the ONE op that writes
  it, so undo is that op's; **queries** are `RequestQuery { selector }`,
  evaluated by core (the SDK's `style:<family>` kind word becomes `style`
  plus a prefix filter; a selector core's grammar refuses — an SDK-only
  predicate key such as `page[index=1]` — falls back to the SDK's own
  evaluation). The hand mapping (`setElementProperty`, `layerSet*`,
  `resizePage`, `setDocumentDefaults` read-modify-write, `editSwatch`
  read-modify-write, `setStyleProperty`) is gone at 71.
- **Rows** are the vendored catalog's `propertySchemas`, normalised
  (`core-schema.ts` `coreSchema71`): enums keep their members, `count`
  numbers are integers, `degrees` is `deg`, a struct is `{ kind:
"struct", fields: {}, shape, open: true }` (the plugin-api `ValueType`
  gains the additive `shape` / `open`; core validates the fields), a list
  carries its item type; indexed core paths (`labels[key]`,
  `rows[i].height`) are `[]` rows; rows the catalog lists under a Boa
  alias are listed under the wire path the registry canonicalises to;
  style rows are per family (`style:paragraph` …). Nothing is inferred
  except the wire paths core's catalog gives no row
  (`CORE_ROWLESS_PATHS`: `tableRowCount`, `tableColumnCount`, and since
  engine 0.71.13 `tableHeaderRowCount`, `tableFooterRowCount`; the thread
  links became rows in core 15f51e3, §21.13), which `RequestGet` cannot read
  either: they stay on the old element read (a table's story is found
  through core's query), with a `summary` that says so.
- **SDK rows on top of core's**: story `content` and its counts, the
  `labels` map, page `index`, doc `pageCount` / `documentName` / `dirty`,
  swatch `swatchKind`, style `name` / `basedOn`, spread and master
  `label` / `pageCount` — served by the old seam, which the new one wraps.
  A `story:<id>` address takes character and paragraph paths (rewritten
  to the whole range); a swatch NAME resolves to its self id.
- **Creates and deletes.** `ObjectOp` `create` of a CORE kind plans the
  create op, then its remaining props as ordinary `Set`s on the new object,
  all in the one batch: `swatch` (`Color/<name>`), `gradient`,
  `colorGroup`, `style:<family>` (`<Family>Style/<name>`), `textVariable`
  (`dTextVariablen<name>`), `layer` (minted: only `name` / `position`),
  `page`, `textFrame` / `rectangle` / `oval` (`within` a page,
  `frameBounds`). Known ids are addressed directly; minted objects get a
  `bindCreated` handle (the op's `handle`, else a generated one), so a
  later op of the same batch may address `$h:<handle>`. The create's own
  props are validated against the kind's rows like sets. The result's new
  `created` lists the new addresses in op order. `delete` maps every kind
  with a wire delete (`core-ops.ts`; `textVariable` needs 71). A data
  binding that mints a swatch and applies it is therefore ONE undo step.
- **Engine refusals at commit** map to codes by their text
  (`codeOfEngineError`: `names nothing` → `unknownAddress`, `not one of`
  → `invalidValue`, …) instead of a bare `failed`.
- Below 71 every one of these answers as in §21.4, and a core create is
  `unmapped`. The object-model specs run on both engines (protocol-aware
  where the answer differs).

### 21.10 `created[]` for plugin creates (0.2.45)

`ObjectWriteResult.created` named core creates only, so a plugin `create`
(and `paged-node create plugin:…`) answered no address. A plugin's write now
reports `ObjectWrite.created`: one address per `create` op its planner
received, in the order received. The registry splices them into the result
at the ops' batch positions (core and plugin creates interleave in op
order). An engine-minted object is written with a placeholder — `$h:<handle>`
(the `bindCreated` handle of its insert) or `$created` (the batch's
`createdId`) — resolved after the commit. A plugin that reports nothing
answers `""` per create; a list of the wrong length, or an entry that is
not an address, is refused (`failed`) before anything applies.

### 21.11 The final protocol-71 engine (core f048938): `committed`, unstored rows

- **The script bridge reports its own writes.** Core now folds only a
  script session's OWN undo records into the script's step. The host's
  answer to `RequestHostObjects` therefore sends
  `HostObjectsResult.committed`: the `appliedSeq` of every engine write it
  made answering that round (`answerHostObjectsRound`; the registry's
  commit carries the seq as the new optional `MutationOutcome.appliedSeq`).
  A write anyone else makes while the script waits is not listed and stays
  its own undo step. Writes a typed command makes inside `invoke` are not
  tracked (the bridge's calls are get / batch / query / schema).
- **Rows core accepts but does not store** are marked honestly in the
  seam (`CORE_UNSTORED_ROWS`): `cell` `cellFillTint` reads null and the
  engine drops the write, so the SDK lists it `readOnly`, not bindable,
  and refuses a set (`readOnly`). The entry goes when core models the
  per-cell tint or flips the catalog row itself. Gone in 0.2.58: engine
  0.71.11 stores the per-cell tint, and the seam is empty.

### 21.12 Typed core commands (`core.<op>`, 0.2.45)

Core's content and structure ops (insert text, tables and their rows /
columns / spans, fields, hyperlinks, anchored frames, place / replace
image, duplicate / move / insert pages, groups, z-order, layers, paths,
pathfinder, styles, swatches, sections, guides …) were reachable from
`host.objects` and the Node CLI only as raw wire (`host.document.mutate`).
They are now TYPED COMMANDS beside the plugins' own:

- **Generated, not hand-listed.** `scripts/gen-core-commands.mjs` reads the
  engine's JSON Schema of the wire
  (`engine/core/crates/paged-wire/schema/mutation.schema.json`, engine
  ADR 187; until 2026-10-18 it parsed the vendored `wire.d.ts` with the
  TypeScript compiler API) and writes `core-commands.generated.ts`: one row
  per `Mutation` arm, its args as a `ValueType` struct (`string` → `text`,
  integer / number → `number`, `boolean` → `bool`, a numeric tuple of 2 / 4
  / 6 → `point` / `bounds` / `transform`, any other array → `list`, a string
  enum → `enum`, a named struct → an open struct with `shape`, `ElementId` →
  `ref` to `item`, any other union (`FieldKind`, `ZOrderTarget`, `Value`) →
  an OPAQUE struct core validates; not required → optional; an `Option` the
  TypeScript declares `X | null` without `?` → optional, sent as null). Id
  positions (`storyId`, `tableId`, `page`, `frameId`, …) are `ref`s whose
  `to` names the ADR 131 kind. `--check` and a spec fail when the file
  drifts from the schema; the engine's tests fail when the schema drifts
  from the Rust types or from what tsify declares in `wire.d.ts`.
  The same run writes the table the native host reads
  (`engine/core/crates/paged-host/src/modules/core-commands.json`, engine
  ADR 1539), so `core.<op>` is one list, with one reading of its arguments,
  in the editor, in a native script and in `paged invoke`. What no schema
  says, the operations that are no commands and what a command creates, is
  data in `scripts/core-command-table.json`.
- **The guard.** `object-model-commands.spec.ts` fails a catalog
  `operations` entry that is neither a command nor in
  `CORE_COMMAND_EXCLUSIONS` with a reason. Excluded (8): `batch` (that is
  `host.objects.batch`), `bindCreated` (a command's `handle`), `set`
  (`host.objects.set`), `setElementProperty` (superseded by Set),
  `setPluginMetadata` / `setPageMetadata` / `setDocumentMetadata` (labels
  go through the registry's caller-checked label-hash pattern), `onMaster`
  (wraps a raw Mutation). 127 ops are commands (engine 0.71.13 added
  insertFootnote, deleteFootnote, editHyperlink, deleteHyperlink and
  updateTableOfContents).
- **Addresses in, addresses out.** An id position takes the raw wire id OR
  an address (`story:u1`, `table:<id>`, `page:#2`, `rectangle:u12`,
  `frame:u12`, `$h:<name>`); an `ElementId` position takes an address and
  gets the wire's `{kind, id}`. Nested struct fields stay wire-shaped.
  Args are validated (an unknown argument is `invalidValue`), never
  coerced. The result is `{ created, undoSteps }`: `created[]` names what
  the command made — minted elements (`minted[]`, attributed by the
  command's handle; `duplicateElements` gets one per source), new pages /
  layers (diffed around the commit), and named creates whose id is in the
  args (style / swatch / gradient / colorGroup / numberingList `selfId`,
  `createMaster`, `createTextVariable`). `CORE_COMMAND_CREATES` is that
  table (the Rust side is paged-canvas `created_element_id`); pathfinder
  and the other ops answer `[]`.
- **One batch, composable.** `objects.invoke("core.<op>", args)` runs
  `batch([{ op: "invoke", … }])`. In a batch a core command plans to its
  mutation (plus `bindCreated` when it creates), so it shares the ONE
  engine batch — one undo step — with sets, creates, deletes and plugin
  writes; a creating command's `handle` arg binds what it made for the
  batch's later ops (`cell:$h:t/0,1`, `$h:p`, `pageId: "$h:p"`). The
  write result gains `commands[]` (`{ index, command, created }` per core
  command). A PLUGIN command still cannot share a batch (it runs arbitrary
  code). §21.6's "invoke cannot share a batch" now reads: a plugin's.
- **Gates.** A bundle's `invoke` of a core command needs
  `document.write` (refused `denied`); a plugin cannot register a
  `core.`-prefixed command. `commands()` lists core's first (owner
  `"core"`, static: the vendored wire's).
- **Surfaces.** Node CLI: `paged-node commands [doc] [--owner core|<id>]` and
  `paged-node invoke <doc> <commandId> [args.json|{json}]` (with `--plugins`;
  without, it is `paged invoke`, ADR 1119); `paged-node batch` takes `invoke` ops. Boa: every op is already a
  native `paged.*` fn, and a script's `invoke` and `commands` calls reach
  the host through the bridge: `answerHostObjectsRound` answers `invoke`
  (one batch) and `commands`, and maps a script batch's
  `{ op: "invoke", id, args }` to the SDK op (`script-bridge.ts`).

### 21.13 The closure rows (core 15f51e3): `asset`, `clearOp`, indexed points

Core made the last bindable gaps catalog rows on frames: `imageBytes`
(new value type `asset`), `nextTextFrame` / `previousTextFrame` (ref to a
`textFrame`), `opacityMask` (ref to a `pageItem`) and
`points[i].anchor` / `.left` / `.right` (`[x, y]`) and
`points[i].curveType` (`Corner` | `Smooth`). The SDK side:

- **`asset`.** plugin-api `ValueType` `{ kind: "asset"; shape? }`
  (additive). `validateValue` accepts a `data:<mime>;base64,` URI, bare
  base64, or bytes (`Uint8Array` / `ArrayBuffer`), and refuses empty
  content (`null` clears) and non-base64 text before the engine;
  `applyDefaults` encodes bytes to the `data:` URI core reads back
  (`assetFromBytes`, MIME by magic, the same table as core). Encoding is
  lossless, so the rule that a value is never coerced silently holds.
- **`virtual.clearOp`** (optional) names the op a `null` write resolves
  to when clearing is a different op (`unlinkFrames`,
  `releaseOpacityMask`). Core reads such a cleared row (and a cleared
  asset) as `""`; `host.objects.get` answers `null`, the value that
  cleared it. Refs read back as the bare self id, like every core ref row.
- **Indexed rows** need nothing new: `points[3].anchor` finds the
  `points[].anchor` row and the concrete path goes to core. Core reads
  `curveType` as `Corner` only while both handles sit on the anchor, so
  moving a handle reads `Smooth`.
- `CORE_ROWLESS_PATHS` shrinks to `tableRowCount` / `tableColumnCount`
  (engine 0.71.13 adds the read-only band counts `tableHeaderRowCount` /
  `tableFooterRowCount` beside them, core ADR 159).

## 22. The Node CLI (ADR 324 — `@paged-media/cli`, bin `paged-node`)

**Status:** 0.1.0-canary.0 in `packages/cli`, in `publish.yml`'s loop
beside the contract packages, and not on npm yet: a first publish cannot
go through trusted publishing, and the loop stops earlier, at the first
publish of `@paged-media/ai`. Record: [ADR 324](docs/adr/324-node-cli-over-the-headless-host.md).

- **Since 2026-12-29 the native `paged` does what both can do**
  ([ADR 1119](docs/adr/1119-the-native-paged-does-paged-nodes-work.md)): the
  verbs it has run there unless a plug-in is asked for, it writes every PDF,
  IDML, package and preflight report, and a verb writes only with `-o`. What
  follows describes the JavaScript host.
- **A host, not a client.** `openSession` boots `createHeadlessHost` on the
  published canvas-wasm (protocol read off the booted wasm), loads its own
  driver bundle (`media.paged.cli`, broad document capabilities) and then
  the bundles asked for (`--plugins <a,b>`, or `auto`: the first-party
  `@paged-media/*` bundles resolvable from the cwd plus any dependency with a
  `"paged"` manifest entry). The build bundles plugin-sdk in, so the bin runs
  on plain Node ≥ 22; the engine and every bundle stay run-time resolved.
- **Verbs** come from ONE table (`src/verbs.ts`) that also generates
  `--help` and feeds a cli_surface spec (every `host.objects` member is
  reached by a verb): get, set, query, schema, batch, commands, invoke,
  run, export, apply, merge, plugins, describe (`commands` / `invoke`:
  §21.12). JSON on stdout (engine logs go to stderr),
  exits 0 / 1 (refused write, failed check) / 2 (usage, IO).
- **Values are text until a schema row types them** (`coerceValue` →
  `validateValue`); a failure names the path and the expected type. No
  row: the text passes unconverted (or `--json`), and the owner decides.
- **`run` is a JS module** with `paged` = `host.objects` + typed commands
  (+ undo/redo/save/export) — not Boa. Boa stays in core (the Rust
  `paged script`). A Boa script reaches plugin objects through core's
  protocol-71 host bridge (§21.11, ADR 329); the headless host answers it
  (`HeadlessHost.runScript`), and `paged-node ai` runs its scripts that way.
- **Export door:** `HeadlessHost.exportDocument("paged"|"idml"|"pdf")` (new,
  harness.ts) drives the engine's exportPaged / exportIdml / exportPdf loop;
  plugin formats go through `contribute.exporter` contributions. The CLI takes
  the `.paged` from it and hands that to the native `paged export`, with the
  options given, for a PDF or an IDML (ADR 1119).
- **Engine range:** the session pins the handshake to the canvas-wasm it
  FINDS (protocol >= 70), not to the vendored wire stamp, because the core
  seam is protocol-aware (§21.9): on 71 core addresses go straight to
  `Set` / `RequestGet` / `RequestQuery`; on 70 the interim table serves.
- **`create <doc> <kind> [props.json|{json}]`** (`--within`, `--handle`)
  and **`delete <doc> <addr|selector>`** are one-op / one-batch
  `host.objects.batch` calls: ONE undo step, `created[]` printed. Core
  creates (swatch, gradient, colorGroup, `style:<family>`, textVariable,
  layer, page, textFrame / rectangle / oval) need protocol 71; on 70 they
  answer `unmapped` (exit 1). Plugin kinds create the same way.
- **Indexed paths** (`rows[0].height`) are typed by their indexed row
  (`rows[].height`) before the text is coerced.
- **`get <addr>` without a path** is `getAll`: heavy rows and `content` are
  skipped unless `--content` (§21.8).
- **apply / merge** run on TODAY's paged.data session (`sessionFor(host)`,
  canary.10): the bundle's engine wasm, its query store inside it (data ADR
  561), behind a narrow `fetch(file:.wasm)` shim (`src/node-shims.ts`). `apply` carries an
  INTERIM `property` binding (field → typed property, one
  `host.objects.batch`); expressions wait for Binding::Property (Wave 5).
- **The bin is `paged-node` (2026-10-16).** Core's Rust CLI installs a
  `paged` too, and one `PATH` holding both would run whichever comes first.
  The Node command takes the new name (`BIN` in `src/errors.ts` spells it
  for the help, usage and error lines); the Rust binary keeps `paged`, and
  the `paged-core` rename once recorded here for core is withdrawn. ADR 324,
  amendment of 2026-10-16.

## 23. The module door (ADR 326 — `host.modules`, `modules@1`)

Wasm modules are hosted like shared libraries (editor ADR 220):
`https://modules.paged.media/<package>/<version>/<path in package>`,
immutable per version, brotli, cached a year, shared across sites. The
door lets a bundle resolve its DECLARED `capabilities.wasm` artifacts
through the host instead of a bundle-relative URL, with Subresource
Integrity. The deliberation and the bundle-side recipe are in
[`docs/reference/wasm-packaging.md`](docs/reference/wasm-packaging.md) §7.

- **Shape.** `host.modules.resolve(name)` → `{ url, integrity, artifact } |
null`; `url(name)`, `fetch(name)` (with `{ integrity }`). `null` is the
  ordinary "load your own copy". Always present (ADR 305).
- **Gate.** The name must be declared in `capabilities.wasm`; the backend
  receives the manifest's artifact, never a bundle-typed path. Undeclared →
  `PluginCapabilityError` in `enforce`, logged + `null` in `warn`.
- **Backend.** `CreateBundleHostOptions.modules: ModulesBackend`
  (`url(pluginId, artifact) → { url, integrity? } | null`). Present →
  `supports("modules@1")`. A backend that throws or answers a non-absolute
  URL is logged and answered `null`.
- **Integrity rule.** `WasmArtifact.integrity` (schema + CLI validated,
  `sha256|384|512-<base64>`) wins over the host's; a host digest of the
  same algorithm that differs is refused. `paged-plugin integrity` stamps
  it at build time; `validate` fails a stale stamp.
- **Fallback is the bundle's job, made one call:** `resolveWasm` /
  `resolveWasmUrl` / `fetchWasm` (plugin-sdk) take the old bundle-relative
  URL and use it whenever the host path yields nothing. A bundle whose peer
  floor predates them inlines the probe (`supports("modules@1")` + the
  member's presence).
- **Uploading** is `paged-plugin modules-upload <bundle-dir>` in the
  plugin's publish workflow, after `npm publish`. Without
  `CLOUDFLARE_API_TOKEN` it uploads nothing, and exits 1 when an artifact
  is not hosted (it exited 0 until 2026-11-28, which made a publish that
  hosted nothing look like one that did).
- **Not in this door:** `loadBundleWasm`'s `assetSource` does not consult
  it; the editor's same-origin 302s (ADR 220) remain the path for bundles
  that do not adopt it; lazy loading of bundle JavaScript is separate.
- **Additivity.** A new `host.modules` member + `ModulesSurface` /
  `HostedModule` types, an optional `WasmArtifact.integrity`, a `modules`
  host option (+ `ModulesBackend` / `ModuleLocation`), the `modules@1`
  flag, three helpers, two CLI commands. `loadBundle` ignores unknown
  options, so an editor can pass `modules` to an older SDK harmlessly.

## 24. Frame surfaces (ADR 334 — `contribute.frameSurface`, `shell.exitEditContext`)

A bundle's live DOM editing surface for one of its edit contexts, mounted by the host exactly
over the frame's content box while the context is active on it (editor ADR 281).

- **Shape.** `contribute.frameSurface({ contextType, render })`; the component gets
  `FrameSurfaceProps`: `elementId`, `widthPt` / `heightPt` (its own CSS size), `pxPerPt`,
  `presentation` (`"frame"` | `"fullscreen"`), `frameBoxPt` (the frame's content box in either
  presentation), `toContentPt(clientX, clientY)`,
  `requestPresentation(p)` and `exit({ commit })`.
- **Bar.** An optional `bar` component the host shows as a floating, upright, unscaled card
  attached above the frame (below when there is no room), with the same props.
- **Coordinates.** One CSS pixel inside the surface is one point of frame content; the host's
  transform carries camera, page origin, ItemTransform and the content-box origin.
- **Gate.** `contextType` must be declared in `contributes.editContexts[]` and registered by the
  same bundle first (the surface borrows the context, like a binding provider, §18). No
  separate capability.
- **Input.** Events inside the surface are its own; the canvas does not run tools on them and
  key ownership yields to it. A wheel it does not stop goes on to the canvas (pan or zoom).
- **Leaving.** `exit` and `host.shell.exitEditContext({ commit })` end the bundle's own active
  context (`onCommit` or `onCancel`, then `onExit`); never another bundle's.
- **Probes.** `contribute.frameSurface@1` (door, static), `editContext.frameSurface@1` (the host
  mounts surfaces), `editContext.frameSurface.fullscreen@1` (full-screen presentation),
  `shell.exitEditContext@1`.
- **Isolate.** React in the host realm, like panels (§6). The isolate form is a transferred
  `OffscreenCanvas`, a plain-data input stream and the host's input-method proxy.
- **Document styles (ADR 336).** A surface draws with the document's styles through
  `host.document.styleProperties(collection, styleId)` (resolved through `BasedOn`) and
  `host.document.swatchDisplay(ids)` (display colours after colour management, CMYK, gamut);
  probes `document.styleProperties@1`, `document.swatchDisplay@1`.

## 25. The data and actions doors (ADRs 343, 344 — `data@1`, `actions@1`; PM-0015)

**Why two doors, not one.** Data is the document's state that one module owns (paged.data's
sources, queries, store and bindings); actions are stateless steps any module may offer. So
`host.data` has a SERVE side, one service per editor, while `host.actions` is a registry with
no owner. Both are cross-bundle, so each has a shared backend the editor builds once and
injects (`createDataRegistry`, `createActionRegistry`), as `dataProviders` has. The per-bundle
capability gates (`capabilities.data.{serve, read, write, bind}`, `capabilities.actions.{register,
run}`) live in the surfaces (`doors-data-actions.ts`).

**The record shape is the provider shape.** `records` and `query` answer a `ProviderRecordSet`,
so a `dataProviders@1` consumer reads `data@1` with the same code, and paged.sheet's
range-as-dataset and sheet-from-dataset paths carry over.

**The host routes, the service decides.** The host checks the role and whether a service is
live; whatever the service leaves out (`write` on a read-only one) is refused with that reason.
The SQL guard is the service's (paged.data runs its own; the engine's CLI the same rules in Rust,
core ADR 1014), never the host's.

**Actions are cached by content, not by call.** `hash(input) . hash(chain)` over canonical forms
(bytes as they are, JSON with sorted keys), each step's parameters merged over its defaults. A
chain's kinds are checked before anything runs. The cache is the registry's (256 entries, LRU),
so two bundles running the same chain share the result; `actionKey` lets a caller keep its own
(an asset column's bytes).

**Tests.** The harness injects both backends; `fakeDataService` serves in-memory tables and
answers `SELECT * FROM <table>` only, refusing other SQL rather than imitating it.

## 26. The editing doors (ADR 348 — control bar, scoped keys, status bar, `host.text` selection)

A content type whose content is native text (paged.doc: a Word document lowered to engine
stories) needs the editor's own text editing plus the chrome and keys of the application it
stands in for. Four doors, shipped together:

- **C1 `contribute.controlBarGroup({ id, title?, scope: { editContext }, order?, render })`.**
  A segment of the host's control bar while the context is active: in the frame context's
  segment, or (for a document context, below) in place of the host's text and document
  controls. Selected page items keep the host's object controls. The component gets
  `{ editContext }`.
- **C2 the keybinding `scope: { editContext }`.** The binding exists only while its context is
  active and then outranks every host binding on the key (guarded, unguarded or
  precedence-ranked) AND the canvas text input: `useTextEditing` asks the registry
  (`claims(event)`) before it acts, so Tab can be a list level and Cmd+B bold. It never takes a
  key from a panel's field or an input-method composition. Reserved, refused at registration:
  Cmd+S, Cmd+P, Cmd+\ and Cmd+Shift+P (`RESERVED_HOST_KEYS`). Keys the browser keeps (Cmd+1–9,
  Cmd+T, Cmd+N, Cmd+W, Cmd+Q, Cmd+M, Cmd+H) never reach a page; a bundle offers those actions
  elsewhere. Combos name the space bar `space`.
- **C3 `contribute.statusItem({ id, scope, align?, order?, render })`.** A readout in a status
  bar under the canvas, which exists only while an item applies.
- **C4 `host.text` selection doors.** `selection()` (content offsets, null in a table cell —
  the C-9 gap), `onDidChangeSelection`, `properties(paths)` (the EFFECTIVE values through the
  style cascade, `{ value }` | `"mixed"` | `null`; a collapsed caret reads the character before
  it), `format(writes)` and `applyStyle(scope, styleId)`: one batch of `setElementProperty` on
  the selection's story range, one undo step. Paragraph paths cover the touched paragraphs; a
  character path covers the selection, the word around a collapsed caret (refused between
  words), or with `extent: "paragraphs"` the touched paragraphs whole (line spacing as
  `characterLeading`). The SDK converts the selection's content offsets (UTF-8 bytes, one
  synthetic `\n` per paragraph) to the character offsets a story range counts; passing one as
  the other formats the wrong text from the second paragraph on.
- **C4 amendment 1: find and replace** (ADR 348 amendment 1, engine ADR 1021).
  `find(spec)` → `{ hits, error? }` over `RequestFindText` (hits in caret AND character
  offsets, context, paragraph; Word's `^p` `^t` `^l` `^m` `^?` `^#` `^$` `^^`; literal, Word
  wildcards or ECMAScript regex; match case, whole word, paragraph / character style filter);
  `replace(spec)` → `{ applied, replaced, error? }`, one `findReplace` = one undo step for
  Replace All, nothing sent when nothing matches; `characterRange()` the selection in story
  characters (for `setListLevel` / `restartNumbering`). The dialog and results panel are the
  host's (editor ADR 303); a bundle's scoped keys name `paged.edit.find` / `.replace` /
  `.goTo`. `shell.openPanel(id, { target })` points a panel at an ADR 131 address first.
- **The document context, `host.shell.setDocumentContext(type | null)`.** A Word document
  opened as the whole document has no frame to enter, yet is Word content on every page. A
  bundle declares that the open document is one of its registered context types; the scoped
  contributions follow `editContext ?? documentContext` (`contextScopeActive`). It changes
  nothing else (tool rail, panels, selection). The host drops it on every document load and on
  the bundle's disposal; the bundle sets it again for a document it recognises.
- **Gates.** Every scope names an edit context declared in `contributes.editContexts[]` and
  registered by the same bundle first (borrowed, like a frame surface §24); ids are namespaced;
  keybindings still need `capabilities.keybindings`. No new manifest field.
- **Probes.** Static doors: `contribute.controlBarGroup@1`, `contribute.statusItem@1`,
  `contribute.keybinding.scope@1`. Host backing: `controlBar.groups@1`, `statusBar.items@1`,
  `text.selection@1`, `text.format@1`, `shell.documentContext@1`; `text.find@1` (static).
- **Harness.** `createHeadlessHost` records groups and status items
  (`controlBarGroupsContributed()`, `statusItemsContributed()`), plays the caret
  (`setTextSelection`) and reports the document context (`documentContext()`, dropped on load);
  `shell` passes a shell backend through (to record `openPanel` and its target).
- **Isolate.** The groups and status items are React in the host realm, like panels (§6).
- **Amendment 2 (2026-12-17), Direct Layout C1: controls and groups that yield.**
  `contribute.control({ id, label, icon?, contexts[], group, property | command, type,
unitPolicy?, availability?, minWidth?, priority?, expandedSurface?, aliases?, render? })` and
  `contribute.controlGroup({ id, label, contexts[], order?, priority?, collapse?, detail?,
compact? })`. The host allocates them in a stable order, draws groups compact first, then
  moves whole groups into More by priority, and keeps per-context pins and order (editor ADR
  1254). Contexts are the host's `paged.layout.*` or the bundle's own edit contexts. A C1 group
  takes the same layout fields and is laid out as one `custom` control (the adapter), its
  component told `compact`. `ToolOptionField.when / readout / preset`, `ToolContribution.family /
subsection / hint` and `GestureHandler.hints(state)` ride in the same batch. Probes
  `contribute.control@1`, `contribute.controlGroup@1`, `controlBar.controls@1`; the harness
  records `controlsContributed()` and `controlGroupsContributed()`.

## 27. Presentations, module views and page layers (ADRs 345, 346 — `shell.present@1`, `shell.views@1`, `render.layers@1`)

A bundle's full-screen surface (a slide show), a second window for an audience, a work surface in
place of the canvas (a slide sorter), and a page as composable layers.

- **Presentation.** `contribute.presentation({ id, title?, render(el, ctx) })`, declared in
  `contributes.presentations[]`. `host.shell.present({ id, target, options })` shows it on
  `"screen"` (the editor's window, browser full screen where allowed), `"window"` (a window of
  its own) or `"secondary"` (a `"console"` in the editor's window and an `"audience"` window);
  a refused window falls back to the console on `"screen"` and says so. `render` is DOM (a
  surface can live in another window) and answers a cleanup; `ctx` carries `role`, `target`,
  `options`, the surface's `window`, `exit()` and `channel` (a BroadcastChannel per presentation,
  one end per surface). `exitPresent`, `presentation()`, `onDidChangePresentation`. Only one's
  own; call `present` from a user gesture.
- **Keys.** Each surface root is a key-owning container (`role="dialog"`, focused): the editor's
  bindings leave plain keys alone, chords reach it only if the surface lets them bubble.
- **Module view.** `contribute.view({ id, title, render })` (React, `ViewProps`: `id`,
  `close()`), declared in `contributes.views[]`; `host.shell.showView(id | null)`,
  `activeView()`, `onDidChangeView`. Shown in the canvas's place; the canvas stays mounted.
- **Layers.** `host.render.layers(pageId, { items?, hideItems?, scale?, format?, marginPt? })`:
  the background without `items`/`hideItems` and each item alone, cropped, every layer with its
  page `region`, at one scale; `"bitmap"` (decoded `ImageBitmap`s, the default in a browser),
  `"png"` or `"rgba"`. Built on `render.snapshot` / `render.element`; never the canvas's markers.
  `paragraphs` (C4, ADR 346 amendment): text frames whose paragraphs come back as layers of their
  own (`RenderedLayers.paragraphs`, each with its `paragraph` index), cut along the engine's line
  geometry.
- **Probes.** `contribute.presentation@1`, `contribute.view@1`, `render.layers@1`,
  `render.layers.paragraphs@1` (static);
  `shell.present@1`, `shell.present.secondary@1`, `shell.views@1` (the editor's registries). The
  harness wires a presenter and a view registry that keep state and draw nothing.
- **Isolate.** A presentation's DOM surface becomes a transferred `OffscreenCanvas` and a
  plain-data input stream; the channel is already message-passing.

## 28. Named undo steps and the History panel (engine ADR 1030, editor ADR 285 — `document.undoLog@1`)

Every step of the document's undo timeline has a name, and a bundle can read the timeline,
move along it, and name the steps it makes (protocol 77).

- **Naming a step.** `document.mutate(m, { label })`, `mutateWithBytes(m, bytes, { label })`
  and `host.objects.set(…, { label })` / `host.objects.batch(ops, { label })` name the one undo
  step the write makes, in the caller's words ("Add caption"). The host sends the write as it
  always did and names its step right after (the engine's `labelStep`), so a write that loses
  a race to another keeps the default name. With `{ amend, label }` the amended step is
  renamed; without `label` it keeps its name. A blank label keeps the engine's default, which
  is derived from the op ("Insert text frame", "Change fill", "Move", "Multiple changes"; a
  gesture by its kind).
- **Reading the timeline.** `document.undoLog({ limit })` answers `UndoLog`: `undo` (oldest
  first, the last is what an undo reverts) and `redo` (next redo first), each
  `UndoLogStep { appliedSeq, label, key }`, plus `undoLen`, `redoLen` and the engine's
  `depth`. `key` is the derivation key of a default (`moveFrame`, `set:frame.fillColor`,
  `gesture:rotate`), `null` for a caller's label: a host translates the keys it knows. A read
  (`capabilities.document.read`).
- **Moving along it.** `document.undoTo(appliedSeq)` / `redoTo(appliedSeq)` move down to /
  up to and including that step in one engine round trip; `false` when the step is not on
  that log (nothing moved). Write doors (`capabilities.document.write`), like `undo` /
  `redo`.
- **An edit context's own history.** `EditContextContribution.historySteps?()` returns the
  context's own list (`EditContextHistory { undo, redo, step(delta) }`, oldest first, next
  redo first) while it is active, and `onDidChangeHistory?(listener)` (returns the
  unsubscribe) says when it changed. The host's History panel lists it instead of the
  document's timeline; a click calls `step(-n)` to undo `n` steps or `step(n)` to redo.
  `supports("editContext.historySteps@1")` is true when the host's panel reads it (the
  `editContextHistorySteps` host option).
- **Probes.** `document.undoLog@1` (static: the worker handshake refuses an engine older than
  the pinned protocol), `editContext.historySteps@1` (dynamic).
- **Not in this door.** Snapshot restore (`restoreTo`, one new undo step) and the history
  depth are the editor's (editor ADR 285); a bundle that needs them asks.
- **Additivity.** Three `DocumentSurface` members, `label` on `MutateOptions` and `MutateWithBytesOptions`, the
  `UndoLog` / `UndoLogStep` / `EditContextHistory` types, two optional edit-context members,
  one host option and two flags. An older host ignores `label` and lacks the three doors.

## 29. Sub-contexts: headers, footers and notes edited in place (ADR 349 — `shell.subContext@1`)

A Word header lives on a master (engine ADR 1022) and is shown on every page; the user edits it
on the page they see it on (editor ADR 301). C6 is the door.

- **Provider.** `contribute.subContextProvider({ editContext, resolve(hit) })`: while
  `editContext` is active, or is the document context (§26), every page double-click is offered
  to `resolve` FIRST, with `SubContextHit { editContext, pageId, pagePoint }` (page-local
  points). It answers a `SubContextSpec` to enter, or `null` to leave the double-click to the
  host. Providers of one context are asked in registration order; one that throws answers
  nothing. The context must be declared and registered by the same bundle (§26's gate).
- **The spec.** `SubContextSpec`: `kind` (`"header"`, `"footer"` or `"note"`), `pageId`,
  `storyId`, `bounds` (`[top, left, bottom, right]`, page-local), and optionally `masterId`,
  `frameId`, `label`, `commands`, `offset`. `storyId` is what the text edits address;
  `commands` are the bundle's command ids shown on the bar; `offset` (UTF-8 bytes) is where
  the caret starts, else the story's end.
- **Shell.** `host.shell.enterSubContext(spec)` (replaces the one shown), `exitSubContext()`
  (only one's own), `subContext()` (any bundle's, `SubContextState` = spec + `pluginId`),
  `onDidChangeSubContext(handler)` (null: left). A bundle's disposal leaves its sub-context.
- **The host's part.** The caret goes into the story, its geometry is pinned to `pageId`, the
  rest is veiled, a bar shows the label, the commands and Close. Escape, the caret leaving the
  story, Close or a new document leave it.
- **Probes.** `contribute.subContextProvider@1` (static); `shell.subContext@1` (the editor's
  `subContexts` registry). The harness wires one and plays the double-click:
  `doubleClickPage(pageId, pagePoint, editContext?)`, `subContext()`, `exitSubContext()`.
- **Additivity.** One `ContributeSurface` member, four `ShellSurface` members, six types and an
  optional `ShellRegistries.subContexts`. An older host warns and answers false / null.

## 30. The markup margin band (ADR 349 amendment 1 — `shell.marginBand@1`, `text.contentRange@1`)

A document under review shows its balloons beside the page, level with their text (editor
ADR 300). C5 is the door; the bundle owns what a balloon says, the host where it stands.

- **Contribution.** `contribute.marginBand({ id, scope: { editContext }, title?, width?,
order?, items(), onDidChange(listener), render })`. The band applies while its context is
  the active scope context (§26). `width` is the balloons' width in screen pixels (default
  240); bands are columns in `order`, the first nearest the page.
- **Items.** `MarginBandItem { id, anchor, kind?, color? }`; `anchor` is `{ storyId, start,
end }` in CONTENT offsets (an empty range anchors at a point); `kind` is free text the host
  writes on the balloon (`data-margin-kind`, its accessible label); `color` is a CSS colour
  for the edge and the leader line. `items()` is read on registration and after every
  `onDidChange`; a throwing `items()` shows nothing.
- **Render.** `render` gets `MarginBalloonProps { item, editContext, active }` per item and is
  React in the host realm (§6). Pointer and key events stop at the balloon, so a field in it is
  the balloon's.
- **The host's part.** Anchor geometry from the engine's selection geometry, re-read on every
  text-moving push; stacking in text order with measured heights; screen-constant size;
  leader lines; `active` while the caret or selection touches the anchor.
- **`host.text.contentRange(range)`.** Characters → content offsets for one range (the
  engine's collections count characters, the caret and anchors content offsets);
  `charToContent(paragraphTexts, at)` is the same conversion as an export.
- **Probes.** `contribute.marginBand@1`, `text.contentRange@1` (static); `shell.marginBand@1`
  (the editor's registry). The harness records bands (`marginBandsContributed()`).
- **Additivity.** One `ContributeSurface` member, one `TextSurface` member, five types and an
  optional `ShellRegistries.marginBands`. An older host warns and registers nothing.

## 31. The ML doors (ADR 1100 — `ml.<capability>@1`; editor ADR 290)

**Seven doors, one surface.** `host.ml.segment | matting | inpaint | superres | landmarks |
generate | edit`, each feature-flagged on its own (`ml.generate@1`, …), because a machine often
has some capabilities and not others: a matting model installed and no local generative host, or
the reverse. Images are RGBA and masks one byte per pixel: a bundle never sees a tensor, a model
layout or a normalisation.

**Live flags, not static ones.** Unlike most doors, whose flag says the backend is wired, an
`ml.*@1` flag says a provider can answer NOW (installed and healthy). `supports()` asks the
shared backend (`options.ml.supports(capability)`) at call time; `host.ml.onDidChange` tells a
bundle to ask again. A bundle that offers Generative Fill shows it when the flag is true and,
when it is false, says "local image model not running" rather than hiding it.

**Providers, not models, are the unit.** The registry (`doors-ml.ts`) knows providers with a
tier, capabilities and a status; it does not know ONNX, GGUF or HTTP. The editor's Tier-A
providers run a worker, its Tier-B provider is `mlHostProvider` over `createMlHostClient`, and a
test registers `fakeMlProvider`. Routing prefers Tier A for analysis and Tier B for generation;
`options.tier` overrides. Every answer is stamped with `provider`, `tier` and `model` by the
registry, so a provider cannot misreport the route.

**Checks before routing.** `checkMlRequest` is the one validator (the surface, the typed commands
and `paged-node ml` call it), so a malformed request fails the same way with or without a model.

**Tier B over HTTP, one client.** The local host is a separate native process
(`apps/ml-host`); the editor reaches it through its own origin (`/api/ml`, editor ADR 290) and
`paged-node` directly. Both use the SDK's client: jobs are submitted, followed as server-sent
events (progress, then a terminal event) and fetched as PNG; aborting cancels the job on the host
before the caller hears of it.

**Additivity.** New capabilities are new doors (`ml.<name>@1`), a changed request shape is `@2`.
The capability vocabulary is gated like the others (`capability-vocabulary.spec.ts`).

## 32. The comments door (ADR 1101 — `comments@1`, `contribute.commentAnchor@1`)

**One typed way to the document's threads.** `host.comments` lists threads (`list`, `get`),
starts them on an `item`, `page`, `region` or `cell` anchor, replies, edits, resolves and
deletes, and says when the comments changed. It is built over the document door, so there is no
new engine operation and no new capability: reads need `document.read`, writes
`document.write` and answer `{ ok: false, reason }` when refused. The flag `comments@1` is static.

**The module says where its address points.** A `cell` anchor is opaque to the host.
`contribute.commentAnchor` lets sheet answer a rectangle inside its frame and a label for
`B7`, slide the shape for `shape:12`. The shared registry is the dynamic
`contribute.commentAnchor@1`; the host that reads it pins the thread there. The editor has not
wired the registry yet.

## 33. The workbook door (ADR 1102 — `workbooks@1`, `contribute.workbookEditor@1`)

**One spreadsheet UI.** A bundle that keeps a workbook of its own (a chart's data in paged.slide)
does not draw a grid of its own: it opens the bytes in the editor another bundle offers
(`host.workbooks.open({ xlsx, name, ranges })`), mounts the session's `Surface` in its own UI, and
takes `xlsx()` back when the user is done. paged.sheet offers its grid and engine through
`contribute.workbookEditor`, one detached workbook session per open.

**The consumer keeps the bytes.** Nothing the door does reaches the document; the consumer writes
the bytes it got, in its own undo step. While nothing changed `xlsx()` answers the request's own
bytes, so a chart that was only looked at stays byte-identical. Both flags are dynamic (a shared
registry is wired); `available()` says whether an editor is registered now.

## 34. paged's object model for plug-ins (ADR 1112 — `host.model`, `model@1`)

**The engine's model, not a copy of it.** `paged.*` scripts hold paged's object model (engine
ADR 1322): documents, references, collections, every item, properties, units. A plug-in gets the
same model as `host.model`, and every call of it is one `paged.*` script run through the
host-object loop every host already drives (`runScriptWithObjects`). The script turns the
reference into the engine's object again (`paged.object(json)`, the inverse of an object's
`toJSON`), performs the member exactly as a script would and prints the answer as JSON with every
object in it as a reference. The SDK writes the call and reads the answer; units, origin,
reference rows, collection sources, the every-item batch, refusals and undo are the engine's.
The alternative, an interpreter of the model in TypeScript over `host.objects`, would have been a
second implementation of every member, with a mapping of every `paged.*` function a method calls
onto a plug-in door.

**Generated, so it grows with the catalog.** `scripts/gen-object-model.mjs` turns the engine's
`object-model.json` into the contract's types (`model.generated.ts`: each kind's rows as read and
as written, its collections and its typed methods) and the runtime's table
(`model-table.generated.ts`: which member is a collection, which method writes, the address
kinds). `--check` runs in CI; a spec holds the runtime to every member the description lists.

**Async everywhere.** A member a script reads as a property (`isValid`, `length`, `properties`) is
a property whose value is a Promise. Rows are read with `get` and written with `set`: an assignment
cannot be awaited. A predicate passed to `where` runs in the plug-in's realm on what the engine
listed; the call after it acts on the accepted items.

**Gates.** Reads need `document.read`, writes and writing methods `document.write` (the catalog
says which of a method's functions read), the lifecycle `documents.open` / `.export`. A run reaches
`plugin:` addresses through the plug-in's own gated `host.objects`.

**Costs.** A call is a script run (a few milliseconds headlessly): work over many objects goes
through `everyItem()` and `properties`, which are one run and one undo step.

## 35. The publication door (ADR 1114)

`host.publication.signOff(request?)` asks the host to sign the open document's publication off.
The SDK owns the gate (`capabilities.publication.signOff`) and the requester, from the manifest;
the host's `PublicationBackend` asks the person, signs through the engine's rule (engine ADR 1388)
and makes the release. A plug-in suggests (`release`, `note`, `dataErrors`) and never names who
signs. `supports("publication.signOff@1")` is false where there is no one to ask, and the call
rejects.

## 36. Writes made while a document opens (editor ADR 1203, amendment 3 — `document.opening@1`)

`host.document.whileOpening(writes)` runs a module's migration of what an older version saved as
part of opening the document. The editor counts every reply that can change a document as an edit,
so before this a file a module migrated read "Unsaved changes" as it opened. The SDK
(`document-opening.ts`) counts the writes the bundle's host lands while one of its scopes runs;
scopes of several bundles on one client share the count. When the last ends, the client's save
point moves (`PagedClient.markSaved`) only if the document read as its file when the first began
and its edit mark (`PagedClient.editMark`) moved by exactly the counted writes, so an edit of the
user's in the meantime still reads as one. The steps stay in the undo history. Both client members
are optional: a headless host has no save state, and the writes are plain writes there. The door
is static (always present); a module calls it through the host kept on its document.
