# ADR 1396 — Several documents in one worker

- **Status:** Accepted 2026-12-18.
- **Scope:** `paged-canvas-wasm` (the document table of `WorkerCore`, its routing, the session's
  faces and settings across documents; the wasm shell's scene cache, binary doors and
  `activeDocument`), `paged-canvas` (the envelope's `doc`, `OpenMode`, `CloseDocument`,
  `ActivateDocument`, `RequestDocuments`, the per-document font report,
  `replace_font_registry_scoped`), `paged-gpu` (the decoded-picture store's owners). Implements
  decisions 1, 2, 3 and 5 of [editor ADR 1250](../../../../apps/editor/docs/adr/1250-multi-document-editing.md)
  on the engine and its client. Its wire additions belong to protocol 93, before its release.

## Context

Editor ADR 1250 decided that an editor holds its open documents in one worker and one engine
instance: three documents take 564 MB there instead of 1,693 MB with one instance each (the
showcase's faces), a further document starts loading at once, and one picture budget and one GPU
device serve them all. The engine was built for one document: `WorkerCore` held one
`model: Option<CanvasModel>` and one set of export and script sessions, the GPU scene cache was
keyed by page index and view, and every load emptied the per-thread decoded-picture store. Two
open copies of one template have the same page and element ids, so a cache keyed by page alone
would hand one copy's scene to the other.

## Decision

1. **A document table.** `WorkerCore` holds its documents in a table (`dispatch/documents.rs`):
   each open document has a slot with its id, its model (and so its undo history), its export and
   script sessions, its own faces, and a key for the shared caches. One document is *active*. The
   dispatch arms read the document a message addresses as `WorkerCore::model`, `export_sessions`
   and `script_sessions`: before a message the table *mounts* that document there, after it the
   active one again. So between messages the active document is mounted, and every raw method of
   the wasm shell acts on it: the presenter, the gesture and camera buffers, `renderTilePng`,
   `pageCount`, `pageInfo`, `screenExtent`, `pageComposed`, `measureText`, `runResolveJson` and
   `renderPageVelloPng`. A nested dispatch (a write an arm runs through the dispatch again) stays
   on the document its message mounted. A model put on `WorkerCore::model` from outside (a host's
   sandbox copy, a test) joins the table as an open document, active if none is. A cache key is
   minted per process and never reused, a replacing load included, so a replaced document's
   cached scenes and pictures can never be read as its successor's, and two engines in one wasm
   instance (two headless editors) never share one.

2. **The envelope names its document.** `MainToWorker` and `WorkerToMain` gain `doc?: string`.
   - Without `doc` a message addresses the active document, so a host that holds one document
     (the command line, the test kit, the plug-in harness, an editor before it opens a second)
     sends what it always sent.
   - A reply about a document names it: a load's reply the document it opened, a close's the
     one it closed, a session step's the document the session belongs to. A message for a
     document that is not open is refused with `mutationFailed { unknownDocument }`, `doc` naming
     it.
   - What belongs to the session names none and reaches every open document: `hello`,
     `registerColorProfile`, `setHistoryDepth`, `setSnapSettings`, `requestDocuments`, and,
     without `doc`, `registerFont`, `clearFontRegistry`, `setSessionPolicy` and
     `setViewSettings`. With `doc`, the last four are that document's alone.
   - `loadDocument` and `newBlankDocument` gain `open`: `replace` (the default) replaces the
     document named, or the active one, with its history, sessions, own faces and pictures; `add`
     opens the document beside the open ones. An added document becomes active only when none is.
   - `closeDocument { doc }` closes a document without saving (a host that saves does so first)
     and answers `documentClosed { doc, active }`; closing the active document leaves none
     active. `activateDocument { doc }` answers `documentActivated { doc }`. `requestDocuments`
     answers `documents { docs, active }`, each entry `{ docId, pageCount, revision,
     provisional }`, in the order they opened. `cancelLoad` closes the composing document as
     before (ADR 1389), through the same close.
   - The binary doors of the wasm shell (`submitSceneImageDirect`, `submitSceneImageTilesDirect`,
     `writePagedPartDirect`, `readPagedPartDirect`, `placedAssetBytesDirect`,
     `mutateWithBytesDirect`, `amendWithBytesDirect`) take a trailing `doc`;
     `loadDocumentDirect` takes `doc` and `open` and now installs the document as the JSON load
     does, under the session's snap, view, role and history depth (it applied the history depth
     alone). `activeDocument()` answers the active document's id.

3. **A result belongs to the document that started it.** A session's id is unique across
   documents, and its steps go to the document whose session holds it, whichever is active:
   `exportPdfPage`, `exportPdfFinish` and `exportPdfCancel` by the export session,
   `hostObjectsResult` by the script session. A document's close takes its sessions, so a late
   step of one finds nothing to answer for it. The editor's worker sends each `composeNext` for
   the document it composes (the active one first, then the others that are still provisional);
   one for a closed document is refused.

4. **Faces.** A face registered without `doc` is a session face: it seeds every later load and is
   registered in every open document, which re-lays out the text that names it. The reply's
   top-level pages are the active document's, as before; with more than one document open,
   `fontRegistered.documents` (and `fontRegistryCleared.documents`) lists each document's
   re-laid-out pages. A face registered with `doc` is that document's own: no other document lays
   out with it, and its document's replacing load or close drops it. `clearFontRegistry` without
   `doc` removes the session's faces from every document, each keeping its own
   (`CanvasModel::replace_font_registry_scoped`); with `doc` it removes that document's own.
   `requestFontFaceBytes` reads the document's own faces, then the session's. `registerFontDirect`
   is the binary door of `registerFont`: the face as bytes, without the JSON envelope's peak of
   about 30 times its size (ADR 1250's measure).

5. **Caches keyed by document.** The GPU scene cache's key is `(document key, page, view)`; the
   dispatch's `CacheEffect` is the addressed document's, and `WorkerCore::scene_effects` adds
   those of the documents a message touched besides (a session face re-laid them out, a close or
   a replace dropped them). The decoded-picture store (ADR 1311) tags each entry with the key of
   the document that decoded it; a close or a replace evicts that document's entries
   (`image_store::evict_owner`) and leaves the others', where every load used to empty the whole
   store. The picture budget stays one for all documents. The editor worker's CPU tiles are keyed
   by document as well.

## Memory

Measured once (2026-12-18) in one wasm instance of the release build under Bun, with ADR 1250's
documents: the small one (`postcard.paged`, 1 page) loaded first, then the large one
(`showcase.paged`, 134 pages) twice beside it, each loaded whole and its first page drawn
(`requestSnapshot`, 1,600 px). Faces went on the binary door.

| Measure | Default faces (Inter, Inter Italic: 1.8 MB) | The corpus faces and Inter Italic (21 faces, 21.2 MB) |
|---|---|---|
| An empty instance | 7.2 MB | 7.2 MB |
| Faces registered | +1.8 MB, 1 ms | +21.2 MB, 5 ms |
| Small + large + large, shown | 216.9 MB (the documents: +207.9 MB) | 240.3 MB (+211.9 MB) |
| Close a large one, open another, six times | +13.7 MB once, then +0 | +13.7 MB once, then +0 |

Three documents take 217 to 240 MB, inside ADR 1250's estimate (437 and 564 MB, which counted
the JSON envelope's peak for the faces: +36.7 MB and +557 MB there, +1.8 MB and +21.2 MB on the
binary door). The corpus faces were registered under their file names, so the showcase's text
may have shaped with a fallback; the faces' bytes are counted either way. The release wasm is
52,275,372 bytes, 849,803 more than ADR 1250's measure of 51,425,569, which predates protocol
92's lookups (ADRs 1390 to 1394) as well: this ADR's share is at most that, inside the app's
3.9 MB of headroom.

## Parity with the hosts of the command line

The command line and the MCP server hold several documents through `paged-host`'s
`DocumentHost` ([ADR 1319](1319-scripts-share-one-sandbox-and-reach-documents-through-a-generic-host.md)).
Both keep each document's model, history and sessions apart, drop them on close, and open a
document beside the others unless told to replace one. They differ where their hosts differ:

| | The worker (this ADR) | `DocumentHost` |
|---|---|---|
| A document's name | its `docId`, minted by the engine | a numeric `DocHandle` |
| An active document | yes: what a message without `doc`, the screen and the raw methods address | none: every call names its document |
| Engine instances | one `WorkerCore`, documents in its table | one `DocSession` (one `WorkerCore`) per document |
| Close | `closeDocument`, never saves: the editor saves first | `close(doc, SaveChoice)` |
| Faces | the session's, and each document's own | each session's own |

## Consequences

- One worker serves the editor's documents; the editor's half (the shell's `DocumentSession`
  and its tabs) builds on the client's `DocumentClient` (editor ADR 1250, amendment of
  2026-12-18).
- A single-document host sees one change: its replies about the document carry `doc`.
- The CPU tiles and the GPU scenes of a document not on screen stay cached until the budget
  takes them or a change of that document drops them.
- The extension contract mirrors the wire (`plugin-api`'s `wire.d.ts`), so it moves with the
  envelope: plugin-sdk and plugin-api `0.74.3-canary.178`, API `0.2.622`. No door of the
  contract changes.
- Not in this ADR: pasting across documents by reference (ADR 1250, decision 7), and the plug-in
  documents door (ADR 1250's contract question), which no part of this needs.
