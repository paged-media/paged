# @paged-media/client

The programmable Paged SDK. One class, `CanvasClient`, over the
engine's workspace package `@paged-media/canvas-wasm` (on npm:
[`@paged-media/paged`](https://www.npmjs.com/package/@paged-media/paged)): load a document, mutate it, read it back, render it, export it —
across a Web Worker, over the same typed wire the Paged editor itself
speaks.

There is no second engine here and no second vocabulary. This package is
the editor's own client. It is a private workspace package, not on npm
([PM-0008](../../../../docs/adr/PM-0008-npm-packages-and-release.md)): the
public write surface is the engine itself, `@paged-media/paged`.

## Which SDK is which

Paged ships two, and they are different on purpose.

|              | `@paged-media/viewer` | `@paged-media/client` (this one)                       |
| ------------ | --------------------- | ------------------------------------------------------ |
| what it does | shows a document      | **changes** a document                                 |
| engine deps  | renderer-core only    | the full canvas engine                                 |
| writes       | none, structurally    | all 117 mutations                                      |
| runs in      | any page with WebGPU  | a page with cross-origin isolation (SharedArrayBuffer) |

The viewer is read-only by design — "sibling, not a shrunk app" — and
growing it into a write surface would undo that decision. If you want to
display an IDML, use the viewer. If you want to author one, use this.

## Install

Inside this repository, depend on it through the workspace
(`"@paged-media/client": "workspace:*"`); `@paged-media/canvas-wasm` comes the
same way. Outside it, use `@paged-media/paged` from npm (`npm install @paged-media/paged`).

The package constructs a `Worker` and reads a `SharedArrayBuffer`, so the
serving page must be cross-origin isolated (`Cross-Origin-Opener-Policy:
same-origin`, `Cross-Origin-Embedder-Policy: require-corp`). Emitted
imports are extensionless ESM: every consumer of this package is a
browser bundle, and already runs a bundler.

## Use

```ts
import { CanvasClient } from "@paged-media/client";

const client = new CanvasClient({
  workerFactory: () =>
    new Worker(new URL("./canvas.worker.ts", import.meta.url), {
      type: "module",
    }),
});

await client.loadDocument(idmlBytes);

// Read: any of the document's 26 collections, generic over the shape
// you expect back.
const pages = await client.collection<{ selfId: string }>("pages");
const meta = await client.documentMeta();

// Write: one door, every operation. A Mutation is `{ op, args }`.
const reply = await client.mutate({
  op: "insertTextFrame",
  args: { pageId: pages[0].selfId, bounds: [72, 72, 720, 540] },
});
// reply.kind === "mutationApplied" — `minted` carries the ids the
// engine just created, which is how you address what you made.

// Out: IDML, .paged, or PDF. An IDML export answers the package and what
// it could not carry (`lost`, one LossEntry per kind).
const { bytes, lost } = await client.exportIdml();
```

`mutate()` takes the engine's `Mutation` type rather than offering a
method per operation, which is why an operation added to the engine is
reachable from here as soon as the types are re-vendored. The typed
helpers (`setSelection`, `registerFont`, `beginGesture`, …) exist where a
call needs shaping; `send()` reaches anything they do not.

## Gestures hold the document

Since protocol 79 (engine ADR 1300) a gesture (`beginGesture` …
`commitGesture` / `cancelGesture`) holds the document: while it is active
the engine refuses every write, undo, redo and script from another door,
whole, with a `mutationFailed` whose error is `gestureInProgress`.

- A write this client sends while a gesture **it** began is live waits for
  that gesture to settle (at most 30 s), so it lands after the gesture.
- `client.gestureActive` says whether one of its gestures is live;
  `await client.whenGestureIdle({ signal, timeoutMs })` waits for none to be
  (`true` when idle, `false` on timeout or abort) — the door for a script
  runner or an interaction coordinator.
- `gestureInProgressOf(reply)` reads the refusal off a reply;
  `executeScript` throws `GestureInProgressError` when the engine refuses.

## Writes that hold the history

A write can be readable before it is an undo step: an object-model write
changes the plugin's own model at once and commits its step only after the
plugin's parts are written (sheet ADR 534, amendment 2). An undo sent in
between would take back the step before it. `client.holdHistory(work)` runs
such a write while it holds the history: an `undo`, `redo`, `undoTo` or
`redoTo` this client sends meanwhile waits for it to settle (at most 10 s),
so it takes that write back. Without a hold an undo goes at once, in the
order it was sent. `work` must not itself wait for an undo of this client.

`beginGesture(nodes, gesture, anchor, modifiers?)` takes the modifiers held
at the press, and an Alt-drag previews the copy its commit makes (engine
ADR 193, amendment 1). `marqueeHits(pageId, rect, { mode, scope })` takes a
`contain` or `intersect` mode and a `document` or `group` scope, with a
rectangle that may cross pages and start on the pasteboard (engine ADR
1011, amendment 1). Snap lines carry `targetKind` (engine ADR 125,
amendment 2).

## Presses, scopes, coalesced writes and losses (protocol 80)

- **A press in one round trip** (engine ADR 1303).
  `beginGestureAt({ pageId, point, modifiers, select, target, scope,
gesture, cameraScale })` hit-tests the press point (page-local pt), changes
  the selection (`select`: `replace` keeps a selection the press lands in,
  `toggle` adds, `keep` moves the selection whatever was hit), and begins
  the gesture on the selection, anchored at the point. `target` picks what a
  press on a group member takes (`outermost`, `leaf`, `inGroup`). The answer
  is `{ hit, target, selection, selectionChanged, handle, marquee,
outOfScope, refused }`: `marquee` when nothing was hit, `outOfScope` when
  the hit lies outside `scope`, `refused` (a `GestureFailure`) when the
  press took an item but no gesture began (a lock, a copy refused). Moves
  are deltas from the press point, so a drag that starts before the answer
  starts where the pointer went down.
- **The edit scope** (engine ADR 1301). `scopeContains(root, ids)` answers
  whether each id lies in `root`'s subtree: a group's members, a
  container's pasted-in children, a text frame's story and the objects
  anchored in it, recursively. `editScope(root)` answers the whole scope
  with a synchronous `contains(id)`, cached per root until the document
  changes.
- **Coalesced writes** (engine ADR 1304). `mutate(mutation, { coalesce })`
  joins consecutive writes with one key into one undo step (an inspector
  scrub: one key per scrub); `endCoalesce(key?)` ends the run, as a write
  with another key or none, a gesture, an undo or a redo does.
- **Duplicates are all or nothing** (engine ADR 1302). An Alt-drag across
  spreads copies each spread's items onto that spread. A selection that
  cannot be copied whole is refused at the press with
  `GestureFailure` `duplicateRefused { id, reason }`; Alt pressed during the
  drag keeps it a move, and the update (or the `gestureSnapLines`
  notification on the shared-memory path) carries `duplicateRefused`.
- **Losses** (`UXI-FIL-002`). `exportIdml({ linkBase? })` answers
  `{ bytes, lost, links }`: `lost` is one `LossEntry` per kind of thing the
  package does not carry (engine ADR 1097). `loadDocument` answers a
  `DocumentHandle` whose `losses` lists what the opened IDML does not carry
  or show as its source did (engine ADR 1305: `idml.import.<what>` codes —
  frames left out, substituted fonts, missing or undecodable links,
  content drawn from a preview or not at all, clipping paths not applied,
  page numbers from a fallback rule), with the items and pages each stood
  on. Other formats report through their own doors: a PSD's layers through
  `requestPsdLayersPlace` (`PsdPlacePlan.losses`), an SVG through
  `svgImportPlan` (`report.losses`), DOCX, PPTX and PDF through their
  modules' import results.

## Editing aids and proofs (protocol 81)

- **Hidden characters** (engine ADR 1306). `hiddenCharacters(pageIds)`
  answers, per page asked for (the pages in view), per composed line, where
  its invisibles stand: each mark's `kind` (`space`, `nonBreakingSpace`,
  `fixedSpace`, `tab`, `forcedLineBreak`, `discretionaryLineBreak`,
  `anchoredObject`, `paragraphEnd`, the break characters `columnBreak` …
  `evenPageBreak`, `storyEnd`) and its `x` and `width` on the line, with
  the line's `baseline`, text `size` and `turn` (the affine a turned frame
  or a vertical story applies; absent when upright). Draw them over the
  page; they are never in the page's raster.
- **A frame's own baseline grid**. `frameBaselineGrids(pageIds?)` answers
  every text frame that uses a grid of its own, with its box and transform
  (as `elementGeometry`), the first line below the frame's top edge
  (`start`), the `increment` and what it is measured from (`relativeTo`).
- **Proofs and nonprinting items**. `setViewSettings` takes
  `hideNonprinting` (the screen leaves nonprinting items out, as print
  does, and nothing hits them) and `proof` (no page edge, no degraded-asset
  markers). Both rebuild the pages: the `viewSettingsApplied` reply says
  `rebuilt`. Neither changes the document.
- **Facing pages** (engine ADR 1307). `newBlankDocument(width, height,
font?, { pages, facingPages })` makes that many pages, as facing spreads
  when asked: page 1 alone as a right-hand page, then left/right pairs.
- **Relink** (engine ADR 1308). `mutate({ op: "relinkImage", args: {
elementId, uri, bytes? } })` — or `mutateWithBytes` with `bytes: []` and
  the file's bytes — points a picture at a new source in one undo step,
  keeping the frame, its fitting and the picture's size on the page.
- **One screen extent**. The wasm `renderTilePng` draws a page's screen
  extent (its trim grown to its bleed and pasteboard artwork) on a
  transparent ground; `screenExtent(pageId)` says where the tile goes, the
  rect the GPU lane clips to.

## X-Ray and line evidence (protocol 82)

- **Document X-Ray** (engine ADR 1309). `explain(item, { aspect?, selection? })`
  answers why `item` (a page item, or a story range in character offsets) looks
  and behaves as it does, from the model alone: per text property the winning
  level of the style cascade (`character`, `paragraph`, a style with its
  `depth` down the based-on chain, `item`, `default`) and the levels it
  shadows; the layer; the reasons it is locked (`item`, `container`, `layer`,
  `role`) or hidden; its picture's link (status, ppi, fitting, the frames
  sharing the file); its data bindings, template fields, placeholders and
  variables; its thread and overset; its object style, fill and stroke with
  their sources, its effects; and per applied style what editing it changes
  (the styles based on it, the uses, the pages). `unknown` lists what the
  document does not store. `selection` explains the text of a content
  selection (caret units). `aspect: "overview"` answers only what a page is
  coloured by.
- **Line evidence** (engine ADR 1310). `lineEvidence({ story, frame?, range?,
preview? })` answers per composed line the measure, the natural width, the
  breaker's ratio, the word spacing as set (% of the font's space) and the
  letters' spread, why it broke (`wordSpace`, `hyphen`,
  `discretionaryHyphen`, `hardHyphen`, `forcedLineBreak`, `paragraphEnd`,
  `storyEnd`, `emergency`), the hyphenation points the dictionary offered,
  its tightness against the paragraph's word spacing, outliers and the
  baseline grid's shift; each paragraph's composition settings; the overset.
  With `preview` (any write), the evidence of a copy of the document with
  the write applied: the document, its history and its revision are
  untouched, and applying it is an ordinary `mutate`.
- **The dry run** (engine ADR 1310). `preview({ mutation, items?, story? })`
  applies any write — a batch, a Pathfinder Boolean or region verb, a
  property, a text edit — to a copy of the document through the engine's
  whole write path and answers what it would create and remove, the
  geometry and the outlines (`PathAnchorsResult`: anchors and the transform
  onto the page) it would leave for those and the asked `items`, and the
  asked `story`'s line evidence; a refused write answers `applied: false`
  and the engine's reason. Nothing in the document changes.

## Typed changes (editor ADR 1232 amendment)

`mutate(mutation, { typing: true })` is a typed key's insert: the call
resolves with its reply at once, but subscribers hear of the change once the
keys pause (`TYPING_SETTLE_MS`, at least every `TYPING_HOLD_MAX_MS`), as one
`mutationApplied` naming every page the held keys changed (the last step's
`appliedSeq`); any other change of the document lets the held one out first.

## Decoded pictures (engine ADR 1311)

The worker's `perfCounters()` reports the engine's decoded-picture store
(`imageStoreBytes`, `imageStorePeakBytes`, `imageStoreBudget`,
`imageStoreEntries`, `imageStoreDecodes`, `imageStoreHits`,
`imageStoreEvictions`), and every journal drain records it as
`worker.caches`, with the CPU tile bytes and the GPU scene count.

## The first page first (protocol 84)

`loadDocument(bytes, font?, cmyk?, { firstPages: [0] })` (engine ADR 1314)
composes those pages first and answers a `provisional` handle
(`composedPages` names the pages laid out so far; the others are empty and the
worker does not draw them). The worker then composes the rest one step at a
time, the pages in view first, and each step arrives as an unsolicited
`compositionProgress { pageIds, composed, pageCount, done }`; the last step
(`done`) is the whole document's build, which replaces every provisional page
and may add pages (a growing story: `pageStructureChanged`, `pageSizesPt`,
`pageOriginsPt`). A provisional page shows what the pages composed so far can
know: a list continued from another story, a running header, a
cross-reference's page are final only with `done`. `isProvisional()` and
`whenComposed()` say where it stands; `composedHandle(handle)` is the handle as
the composition left it (final, with the final build's page list), however
early the last step arrived: a small document's can come before the caller has
set the handle it was answered. Any edit ends the composition (its rebuild is
the whole document's; the next step answers `done` with every page). Without
`firstPages` a load is built whole, as before.

`cancelLoad()` (protocol 91, engine ADR 1389) closes a document that is still
composing and answers `{ cancelled, docId }`; a final document is left as it is.
Each `compositionProgress` names its `docId`, and the client drops a step of a
document that is no longer open (cancelled, or replaced by another load).

## Revisions and the direct editor's reads (protocol 91)

`documentRevision` is the open document and its revision as the engine last
said them: the load's (`DocumentHandle.revision`), then each change's reply
(`mutationApplied`, `undoApplied`, `redoApplied`, `gestureCommitted`,
`scriptResult` carry `{ docId, revision }`). It only moves forward, an undo
included, so `isCurrent(at)` says whether a result read at `at` still
describes the open document. `editMark` counts replies, as before. A PDF
export holds for the revision it began at (`beginPdfExport` and
`finishPdfExport` answer it), echoes the `job` its begin named, and each
finding names its page item (`item`).

`provenance({ items: [{ address, paths }] })` answers where each asked
property's value comes from, per object and per run of a mixed text range,
keyed by the path that writes it; `styleImpact({ style, change })` answers a
style's uses, the uses that override the changed property and, with a change,
the pages a dry run of it lays out differently. A newer `styleImpact` call
supersedes an older one, which resolves `null`. `preview(...)` answers
`changedPages` and `pageCountDelta` with every dry run.

Protocol 92 (engine ADR 1391) shows separations plates: `setViewSettings`
takes `plates: { plates, mode }` (`cyan` … `black` or a spot swatch's id;
`color` or `gray`), and the canvas then draws those plates as the press
prints them, the Ink Manager's conversion and aliases applied; a snapshot
request takes the same `plates` for a plate raster. `requestInkAt { pageId,
point }`, sent with `send`, answers `inkAt`: the plates' tints at a page point,
their total and `unmeasuredPct`, the share of the point the plates cannot
measure.

## The package of a document (protocol 92)

`packagePlan({ name })` answers the open document's package as `paged package`
writes it (engine ADR 1392): every file by its path in the folder
(`<name>.idml` with its links pointed into `Links/`, `<name>.paged`, the
linked files the document holds, the registered faces their licence lets a
copy take, `Instructions.txt`, `<name> Report.txt`) with its bytes, and the
report. The engine decides the package; the caller writes its files. The
files' bytes travel as one buffer, each file a slice of it.

## Lookups (protocol 92)

`lookup(query)` asks one of the direct editor's lookups (engine ADRs 1390,
1394, 1397); `query.kind` names it and the answer's `kind` says which:
`glyphCoverage` (the characters a face has no glyph for), `numbering` (a
range's list, level and the label the page prints per paragraph), `table`
(rows, columns, header and footer rows, and per cell its span, cell style,
region cell style, overrides, the paragraph and character styles its text
holds and its plain text),
`conditionUsage`, `swatchUsage` (per swatch and gradient its uses by page
items, text, styles and gradient stops), `textFields` (the variables, fields
and placeholders in the text, each at its field address, with every page it
prints on and the text it prints there), `crossReferences`
(each cross-reference's source, destination, page and the text it says now,
and whether an update would change it), `wrapContour` (a page item's text
wrap and the outline it keeps text out of), `exportTags` (the styles'
export tags) and `masterItems` (the master items a page shows: each one's
address, master, bounds on the page and whether the page overrides it). The Direct Layout panels' edits (Replace Font, articles, a
bookmark re-aimed, a link to a text anchor, a frame anchored, a style's
export tag) are mutations, sent with `mutate`; a cell style's insets are
paths `set` writes. So are protocol 93's (engine ADR 1397): `removePicture`,
`fitFrame`, `duplicateSpread` and `setHiddenTextView` (view state: no undo
step, not saved; the `doc` path `hiddenTextShown` reads it).
`pageDeleteConsequences(pageIds)` answers what deleting pages takes with it:
the pages left, the text frames and pictures on them, each thread the
removal breaks and the page its text goes on to, and the bookmarks and
hyperlink destinations on the pages. Both are reads. `StorySummary` carries
`excerpt`, `frames` and `pages`; a find hit its `pageId`, `frameId` and
`skip` (why a change would pass it by).

## Several documents (protocol 93)

One editor, one worker, several documents (editor ADR 1250, engine ADR 1396).
`openDocument(client, bytes, options)` and `openBlankDocument(client, …)`
open a document beside the open ones and answer its `DocumentClient`: a
`CanvasClient` with the same methods that names its document on every
request and hears only its own document's replies and notices (and the
session's). `documentClientOf(client, docId)` wraps a document already open
(the one the editor's own client loaded), `listDocuments(client)` answers
what the engine holds and which document is active. A document's client
`activate()`s its document (the one the screen, the gesture buffer and the
raw methods act on) and `close()`s it without saving: its requests in flight
reject, and late answers are dropped. Faces, colour profiles and the view,
snap, role and history settings are the session's and reach every document;
`registerDocumentFont` gives a face to one document alone. Faces travel as
bytes on the binary door.

## The catalog

`api-catalog.json`, shipped in this package, is the machine-readable
surface: every public member with its signature and summary, plus
`wireKinds` — which of the engine's message kinds this client reaches.
It is **generated** from the source (`scripts/client-api-catalog.mjs` in
the editor repo), so it cannot drift from the code, and a public method
without a doc comment fails the build rather than shipping undocumented.

Read it to answer "can the SDK do X" without reading the source:

```ts
import catalog from "@paged-media/client/api-catalog.json";
catalog.wireKinds.includes("exportPdfBegin"); // true
```

## Versioning

`0.<protocol>.<patch>` — the same scheme as `@paged-media/canvas-wasm`.
The minor is the wire protocol version this client speaks, so a client
and an engine that share a minor are compatible by construction.

## License

AGPL-3.0-only OR the Paged Media Enterprise License (PMEL). See
`LICENSE.md` in the repository root.
