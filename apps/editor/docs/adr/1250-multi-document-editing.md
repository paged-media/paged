# ADR 1250 — Several open documents share one worker and one engine instance

- **Status:** Accepted 2026-12-17. Decided by the spike MD-0 of
  [`direct-layout-plan.md`](../direct-layout-plan.md). The engine and client half (decisions 1, 2,
  3 and 5) is implemented (amendment 1, 2026-12-18; engine ADR 1396, protocol 93); MD-1 builds
  the editor half. Until it lands, the editor holds one document as ADR 219 describes.
- **Scope:** how the editor holds several open documents (ADR 1248, DL-D2): the render worker
  (`apps/canvas/src/worker/`), the client (`packages/client`), the engine's wasm worker
  (`engine/core/crates/paged-canvas-wasm`, `WorkerCore`), the shell's per-editor state
  (`packages/shell/src/state/`), the embedding API (`packages/editor`), the plugin documents door,
  the page-item clipboard, the library, Open recent and the recovery journal. Supersedes the
  exclusion of ADR 219, amends ADR 231. The isolation it rests on is pinned by
  `apps/canvas/tests/headless/multi-document.test.ts`.

## Context

The owner decided that one editor holds several documents. Each has its own engine document,
history, save destination, camera and selection, and the document row switches between them (ADR
1248, DL-D2; the brief, §03, "Middle"; stop-release tests R01 and R07). This record decides how.

Today one editor is one render worker, one wasm instance and one engine object, `CanvasWorker`.
Its `WorkerCore` holds `model: Option<CanvasModel>`, and every load replaces that model. The
envelope carries no document. `DocumentHandle.docId` exists, but no message names it. The
native engine already holds several documents per process: `paged-host`'s `DocumentHost`
(engine ADR 1319) keeps a list of open documents, and one font registry serves all of them
(engine ADRs 1318 and 1331). A second engine already runs in the editor: the side engine of
`compare/side-engine.ts` (ADRs 1234 and 1235) is a second worker and wasm instance, made for one
read and then disposed. The headless editor runs every editor's engine object in one shared wasm
instance.

Two architectures were measured:

- **(a)** one worker and one wasm instance hold N engine documents. Fonts, wasm memory, the GPU
  device and the caches are shared. The engine needs a document table and document-addressed
  messages.
- **(b)** one worker and one wasm instance per document. This works today in principle, as the
  side engine shows.

### Measurements

The numbers come from the engine's release wasm of the current engine sources (protocol 90),
booted in Node 24, whose V8 is Chrome's wasm engine. Each document went through the editor's own
load path in the engine: `loadDocumentDirect` with Inter as the fallback face, and the faces
through `registerFont` as the client posts them, a JSON envelope. Then the engine drew a 160 px
thumbnail of every page and the first page at 1600 px, as the navigator and a CPU-drawn screen
do.

Memory is the instance's linear memory, a high-water mark: wasm memory never shrinks. Variant (a)
ran one engine object per document in one instance, as the headless editor does. Faces were
registered once, as the decided design shares them, and, as an upper bound, once per document.
GPU memory was not measured, because Node has no WebGPU.

Documents:

- Small: `apps/canvas/demos/assets/postcard.paged`, 1 page.
- Large: `apps/canvas/showcase/showcase.paged`, 134 pages, 8.3 MB.

Face sets:

- Default: the editor's Inter and Inter Italic.
- Showcase: the 13 faces the showcase is set in (`engine/core/corpus/fonts`) and Inter Italic,
  17.4 MB of font files.

| Measure | (a) one instance, N documents | (b) an instance per document |
|---|---|---|
| App wasm download (budget 150 MB; 146.1 MB on main, 3.9 MB headroom) | 51.2 MB engine, once | the same file, once; no change |
| Compile (lazy) / instantiate / construct | 43 ms / 2–4 ms / < 0.1 ms, once per editor | instantiate and construct per document; the compiled module can be shared |
| An empty instance | 7.2 MB, once | 7.2 MB per document |
| Default faces registered (JSON envelope) | +36.7 MB high-water, 77 ms, once | +36.7 MB and 45–80 ms per document |
| Showcase faces registered (JSON envelope) | +557 MB high-water, 0.9–2.1 s, once | +557 MB and 1.0–1.3 s per further document |
| A large document, loaded and shown | +182 to +212 MB | a 254 MB instance |
| Small + large + large, default faces | 437 MB (439 MB with faces per document) | 552 MB |
| Small + large + large, showcase faces | 564 MB (833 MB with faces per document) | 1,693 MB |
| Waiting before the second document's load starts | none | 45–90 ms (default faces), 1.0–1.3 s (showcase faces) |
| Close a large document, open another | reuses the freed memory: +11.7 MB; five more open/close cycles: +0 | the worker ends and its memory returns to the system |
| Picture budget (engine ADR 1311), CPU tile budget (ADR 1232) | one 256 MiB and one 64 MB budget for all | 256 MiB and 64 MB per document |
| Address space (wasm32 without a declared maximum: 4 GiB) | shared: about 15 showcase-sized documents beside the showcase faces | 4 GiB each |
| GPU | one device, one surface, one presenter | one device and one canvas per document (a canvas transfers its control once) |
| An engine trap | stops every open document | stops one |

Registering faces through the JSON envelope costs about 30 times their size at its peak: the
envelope's flattened, tagged payload is buffered as one generic value per byte before it becomes
bytes. In (a) the peak is reached once and later documents reuse it. In (b) every document pays
it again.

## Decision

1. **One worker, one engine instance, N documents.** An editor keeps one render worker and one
   wasm instance (ADR 202 stands). The engine object holds a table of documents by `docId`. The
   font and colour-profile registries, the snap and view settings, the role, the history depth,
   the GPU presenter, the scene cache, the picture store and the tile cache are shared. Each cache
   is keyed by document as well, because two open copies of one template have the same page and
   element ids. Each document has its own model and undo history, its own export and script
   sessions, and its own decoded pictures, which its close evicts. The decisive numbers are in
   the table above:
   - three documents take 564 MB instead of 1,693 MB with the showcase faces, and 437 MB instead
     of 552 MB with the default faces;
   - a further document starts loading at once instead of 1.0–1.3 s later (showcase faces);
   - one picture budget and one GPU device serve every document;
   - a close frees memory for the next open;
   - the download does not change.

2. **Messages name their document.** The envelope gains `doc` both ways. Without `doc`, a message
   addresses the active document, so a single-document host, the CLI, the test kit and the plugin
   harness keep working unchanged. Every reply and every unsolicited message about a document
   carries its `doc`. The raw wasm methods act on the active document:
   - the presenter, the gesture and camera buffers;
   - `renderTilePng`, `pageCount`, `pageInfo`, `screenExtent`, `pageComposed` and `measureText`.

3. **A result belongs to the document that asked.** Each async result is addressed to the
   document whose session started it, captured when the work starts. This covers a load, a save,
   a check, an export, a preview, a proposal and a host reply. A result never lands on "the active
   document". A late answer for a document that is no longer open is dropped. This is what R05
   and R07 need across documents, and the wire's `doc` enforces it.

4. **The editor keeps a `DocumentSession` per open document.** It holds the state listed in the
   inventory below.
   - Its stores are document-scoped keys, defined like the editor scope's keys (`scoped`) and
     created per document.
   - Its engine access is a `DocumentClient`: a facade over the editor's one `CanvasClient` with
     the same interface. It stamps `doc` on every request, sees only its own document's replies
     and notices, and holds the client's per-document fields. The per-editor fields stay on the
     shared core: the sequence, the pending table, the worker, the fatal state and the bridges.
   - Stores that today are WeakMaps keyed by the engine client become per document unchanged once
     their callers hand them the `DocumentClient`.
   - The active session drives every registry view. Switching writes its camera into the camera
     buffer and activates its document in the engine.

5. **Faces.** A face registered without `doc` is a session face. It seeds every later load and
   reaches every open document. A face registered with `doc` belongs to that document only, so
   one document's faces never reflow another. Its reply lists the re-laid-out pages per document.
   Faces travel as bytes through a binary door, as documents already do. This removes the 30-fold
   peak measured above.

6. **R01 is per document.** A picked file's handle stays pending on its `File` until that file's
   load lands. It is then bound to the session the load created or replaced (`commitOpenedFile`
   takes a session, not the editor).
   - Save writes the active session's destination.
   - The replace or close question's Save writes the document being replaced or closed, to that
     document's own destination.
   - Opening B beside A never touches A's handle.
   - Closing a document drops its handle.
   - An imported source still asks for a `.paged` destination on its first save (ADR 1248).

7. **Pasting between documents is ADR 231's one path.** Copy reads the snippet from the source
   document (`exportElements` with its `doc`). The page-item clipboard holds it, as before. Paste
   writes `pasteElements` to the target document, as one undo step there, and the target's
   definitions win.
   - A snippet carries the items and the resources they name. It does not carry the bytes the
     source document holds for them: a plugin frame's container parts, or the pictures the source
     holds by link. When the source is open in the same engine, the paste names it (`from`), and
     the engine copies those bytes inside the instance.
   - Without an open source (another tab, a closed document), the snippet path stays as it is.
   - Cut across documents is Copy and Delete in the source and Paste in the target: two undo
     steps in two histories, never one step that spans documents.

8. **The embedding API stays single-document unless the host opts in.** The opt-in is the profile
   feature `workspace.multipleDocuments`, off in every preset except the full editor's.
   - With the feature off, nothing changes: there is no document row, every open replaces the
     document after ADR 230's question, and `load`, `save`, `exportPdf` and the field methods act
     on the one document.
   - With it on, `load` keeps its meaning (it replaces the active document). The handle gains
     `open(document) → { id }`, `documents()`, `activate(id)` and `close(id)`. The existing
     methods act on the active document. Events and `HostActions.save` carry the document's id
     as an added field.
   - `src/types.ts` and its conformance test change with `createEditor`, as the package's rule
     says.

9. **Library, Open recent, session continuity and the recovery journal key by document.**
   - **Library.** It stays the editor's. Each session knows its library document.
   - **Open recent.** It marks the documents already open. Opening one that is open (the same
     identity key of ADR 264: the same library document, or the same file by `isSameEntry`)
     activates its tab. A second copy opens only on request.
   - **Session continuity (ADR 1224).** It remembers the open library documents and the active
     one: version 2 of `paged.session.lastDocument`, which reads version 1 as a list of one.
   - **Recovery journal (ADR 1204).** It begins one session per open document, each under its own
     lock and keyed by the document's identity key. After a crash, each orphaned document's newest
     checkpoint is offered and restored as its own tab, "<name> (recovered)". The journal's bounds
     count orphans, never open documents. "Before replace" becomes "before replace or close".

10. **Plugins see the active document.**
    - `host.document` and every door address the active document. A door call keeps the document
      it started on.
    - With the feature on, `host.documents.open` opens beside the open document. Off, it replaces
      it after ADR 219's question.
    - The contract gains the active document's id and a change event (batch C3 of the plan).
    - A bundle that keeps state per document keys it by that id.

11. **The side engine stays for transient reads.** Comparing with a checkpoint or a variant
    (ADRs 1234, 1235) still opens a disposable second instance, whose memory returns to the
    system when it ends. That is the one advantage of (b), and it suits a read that is made and
    thrown away.

### Engine messages (EN-3, protocol 93)

| Message | Purpose |
|---|---|
| `doc?: DocId` on `MainToWorker` and `WorkerToMain` | Addressing both ways. Absent = the active document |
| `LoadDocument`, `NewBlankDocument`, `loadDocumentDirect`: `open?: "replace" \| "add"` | `add` opens beside and answers `DocumentLoaded` with a new `docId`. Absent = `replace`, today's meaning |
| `CloseDocument { doc }` → `DocumentClosed { doc }` | Drops the model, its export and script sessions, its scenes, tiles and pictures |
| `ActivateDocument { doc }` → `DocumentActivated { doc }` | The document the presenter, the gesture and camera buffers and the raw methods address |
| `RequestDocuments` → `Documents { docs, active }` | What the instance holds (page count, revision, provisional), for a restart and for diagnostics |
| `RegisterFont`, `ClearFontRegistry` with or without `doc`; `FontRegistered` per document | Session faces and a document's own faces (decision 5) |
| `registerFontDirect` (a wasm method) | Faces as bytes, without the JSON peak |
| `PasteElements.from?: DocId` | Paste carries the parts and held pictures of an open source (decision 7) |
| `SetSessionPolicy`, `SetViewSettings` with or without `doc` | One document, or every document |

Without changing the wire, the engine must also:

- key the scene cache by document;
- stop one document's load from emptying the picture store and the other documents' export and
  script sessions;
- evict on close.

The engine records the protocol change in a record of its own range when EN-3 builds it. Its
additions must fit the app's wasm headroom (3.9 MB on main).

### Per-document state

The inventory was taken from the editor-scope keys (`scoped(…)`, 104 of them, read through 209
`scope.get` calls outside the tests), the shell's state contexts, the client's core, the instance
guard's client-keyed maps (`scripts/instance-guard-allow.json`) and the engine's `WorkerCore`. 58
kinds of state move to a document. In the table, `state/…` and the paths marked (shell) are under
`packages/shell/src/`, `apps/…` is under `apps/canvas/src/`, `engine/…` is under
`engine/core/crates/`, and other paths are relative to `apps/editor`.

| # | State | Today's owner | Per-document home |
|---|---|---|---|
| 1 | The document model: content, undo history, element selection, gesture sessions | `WorkerCore.model` (`engine/paged-canvas-wasm/src/dispatch.rs`) | the engine's document table |
| 2 | PDF export sessions | `WorkerCore.export_sessions` (same file) | the document's slot |
| 3 | Scripts waiting on the host bridge | `WorkerCore.script_sessions` (same file) | the document's slot |
| 4 | GPU page scenes | `scene_cache`, by page index and view (`engine/paged-canvas-wasm/src/scene_cache.rs`) | one cache, keyed by document, page and view |
| 5 | CPU tiles | `WorkerRenderer.tiles`, by `pageId:width` (`apps/worker/render.ts`) | one cache, keyed by document as well |
| 6 | Decoded pictures | the per-thread store, emptied by every load (`engine/paged-gpu/src/image_store.rs`) | one store and budget; a close evicts its document's pictures |
| 7 | The open document's id, the load in flight | `openDocId`, `loading` (`packages/client/src/client-impl/core.ts`) | `DocumentClient` |
| 8 | Edits since the save (dirty) | `editCount`, `savedAtEdit`, saved listeners (same file) | `DocumentClient` |
| 9 | Undo grouping, history holds, live gestures | `undoGroup`, `historyHolds`, `liveGestures` (same file) | `DocumentClient` |
| 10 | The content selection mirror, the page in view | `lastSelection`, `activePageHint` (same file) | `DocumentClient` |
| 11 | Faces given for the document | `fontRegistry` entries with an owner (same file) | `DocumentClient`, registered with `doc` |
| 12 | The History panel's store | keyed by client (`apps/panels/history-store.ts`) | keyed by `DocumentClient` |
| 13 | Nudge queues | keyed by client (`apps/object-commands.ts`) | keyed by `DocumentClient` |
| 14 | The held typing style | keyed by client (`state/content-selection-context.tsx`) | keyed by `DocumentClient` |
| 15 | Where refused writes are reported | keyed by client (`state/mutate-reported.ts`) | keyed by `DocumentClient` |
| 16 | The artboard selection | keyed by client (`packages/tools/src/artboards/selection.ts`) | keyed by `DocumentClient` |
| 17 | Document handle, load stage, thumbnails ready | `state/document-context.tsx` | `DocumentSession` |
| 18 | Object selection | `state/selection-context.tsx` | `DocumentSession` |
| 19 | Text caret or range, table cells | `state/content-selection-context.tsx`, `state/table-selection-context.tsx` | `DocumentSession` |
| 20 | Camera | `state/camera-context.tsx` and the camera buffer | `DocumentSession`, written to the buffer on activation |
| 21 | Back and Forward | `state/navigation-history.ts` | `DocumentSession` (its location trail) |
| 22 | Current page | `state/current-page.ts` | `DocumentSession` |
| 23 | The edit-context stack | `state/edit-context-store.ts` | `DocumentSession` |
| 24 | A loaded story (R02) | `state/threading-context.tsx` | `DocumentSession`, kept while another document is active |
| 25 | A path being edited | `state/path-edit-session.ts` | `DocumentSession` |
| 26 | Page thumbnails | `state/page-thumbnails.ts` | `DocumentSession` |
| 27 | Frame, Content or Edit level | `state/frame-content.ts` | `DocumentSession` |
| 28 | The write-back handle, an imported source's name (R01) | `state/open-file-handle.ts` | `DocumentSession` |
| 29 | Where the document came from (ADR 264) | `state/document-source.ts`, `apps/document-identity.ts` | `DocumentSession` |
| 30 | The library document | `state/library-document.ts` | `DocumentSession` |
| 31 | The import source | `state/import-source.ts` | `DocumentSession` |
| 32 | Save state (ADR 1203) | `state/save-status.ts` | `DocumentSession` |
| 33 | The recovery session and its checkpoints (ADR 1204) | `state/recovery.ts` | `DocumentSession`, one journal session each |
| 34 | The replace question (ADR 230) | `state/replace-guard.ts` | asked for the document it closes or replaces |
| 35 | Load losses, the opened flag | `state/document-loader.ts` | `DocumentSession` |
| 36 | The place cursor | `state/pending-placement.ts` | `DocumentSession` |
| 37 | An edit context's exit question | `state/context-exit.ts` | `DocumentSession` |
| 38 | Publication issues (ADR 1223) | `state/publication-issues.ts` | `DocumentSession` (check results) |
| 39 | Readiness against the contract (ADR 1236) | `state/publication-readiness.ts` | `DocumentSession` (check results) |
| 40 | Preflight findings | `state/check-results.ts` (shell) | `DocumentSession` (check results) |
| 41 | The last PDF export's results | `state/check-results.ts` (shell) | `DocumentSession` (check results) |
| 42 | Import losses | `apps/panels/compatibility-report-store.ts` | `DocumentSession` |
| 43 | The publication contract and its sign-off (R07) | `apps/contract/source.ts`, `apps/contract/sign-off-state.ts` | `DocumentSession` |
| 44 | Design constraints and their fix preview | `apps/constraints/store.ts` | `DocumentSession` |
| 45 | Find hits | `apps/find/find-state.ts` | `DocumentSession`; the query stays the editor's |
| 46 | Export destinations and image settings | `apps/panels/cockpit/export-targets.ts` | `DocumentSession` |
| 47 | The asset export list | `apps/asset-export/model.ts` | `DocumentSession` |
| 48 | Comment focus and anchors | `state/comment-focus.ts`, `overlays/comment-pins.tsx` (shell) | `DocumentSession` |
| 49 | Preview targets | `state/preview-targets.ts` | `DocumentSession` |
| 50 | Assistant proposals | `ai/proposal-session.ts` (shell) | `DocumentSession`; the conversation stays the editor's |
| 51 | The document's data | `state/data-door.ts` | `DocumentSession` |
| 52 | Layers panel rows open | `apps/panels/layers-panel.tsx` | `DocumentSession` |
| 53 | The Variants panel's view | `apps/panels/variants-panel.tsx` | `DocumentSession` |
| 54 | The style the options panel shows | `apps/panels/style-options-panel.tsx` | `DocumentSession` |
| 55 | The plugin page doors' active page | `apps/plugin-pages.ts` | the active `DocumentSession` |
| 56 | The page navigator | `cockpit/cockpit-navigation.ts` (shell) | the active `DocumentSession` |
| 57 | A sample's credit | `apps/samples/link.ts` | `DocumentSession` |
| 58 | Problems a document raised | `apps/panels/problems-store.ts` | entries tagged with their document; the store stays the editor's |

The rest stays the editor's:

- **Chrome.** The palette, the dialogs and their open flags, the cockpit layout and its
  persistence, the theme, density and contrast, the workspace class.
- **Tools.** The tools and their settings, the paint target, Transform Again's memory.
- **Input and focus.** The Escape arbiter, focus return, the interaction coordinator.
- **The page's clipboard** and its order queue.
- **Engines and services.** The side engine, the ML service, the actions door, the settings
  storage, the binding providers, consent, secrets and the will-save hooks.
- **Preferences.** The document unit (ADR 245), the view toggles.
- **Document lists.** The library panel, Open recent, the replace sequencing (`documentLoads`).
- **The assistant's conversation.**

## Consequences

- **ADR 219.** Its exclusion of multi-document editing is superseded, and its decision 1 holds
  only with `workspace.multipleDocuments` off.
- **ADR 231.** Decision 5 is amended: pasting between open documents is decision 7 here.
- **MD-1.** It builds `DocumentSession` and `DocumentClient`, the document row and close with a
  save question. It moves the inventory's rows. Its tests are the plan's:
  - two documents, both edited;
  - undo stays isolated;
  - saving one never touches the other's handle;
  - switching restores the exact view;
  - a trap brings every open document back from its checkpoint or source;
  - a late result for one document never lands on another.
- **A trap stops every open document.** The engine's restart reopens each from its newest
  checkpoint or its source, in its tab order, with the same active document.
- **The 4 GiB address space is shared.** Before an open, the editor reads the instance's memory.
  Past a threshold below the ceiling (ADR 1232 budgets an editor's page and workers at 3 GB) it
  refuses with the reason and offers to close a document. Memory freed by a close serves the next
  open. It does not return to the system until the worker restarts. The editor restarts it when no
  document is open and the high-water mark is large.
- **One thread runs every document.** A long load or export of one document delays work on
  another. Loads are progressive (engine ADR 1314) and PDF export runs a page per message, so the
  worker yields between steps. The active document's messages go first.
- **The isolation is pinned.** `apps/canvas/tests/headless/multi-document.test.ts` (the headless
  lane) runs two documents in one wasm instance and shows:
  - an edit, a Boa script and an undo stay in their document;
  - replacing one document, which empties the shared picture store, leaves the other's model,
    history and pixels as they were;
  - a copy in one pastes into the other as one undo step there.

  This is also the shape MD-1 can use if EN-3 is late: one engine object per document in one
  instance, routed by the worker. It cannot share faces or the GPU presenter, so it is not the
  target.

## Amendment 1 (2026-12-18): the engine and the client hold several documents

Decisions 1, 2, 3 and 5 are implemented on the engine and its client, as
[engine ADR 1396](../../../../engine/core/docs/adr/1396-several-documents-in-one-worker.md)
records, under protocol 93 and the messages of the table above. Decision 7's `PasteElements.from`
is not part of it.

- **The engine.** `WorkerCore` holds a document table: each document's model and history, its
  export and script sessions, its own faces and a cache key. A message without `doc` addresses
  the active document; the raw methods, the presenter and the gesture buffer act on it. The GPU
  scenes are keyed by document, page and view; the decoded pictures by the document that decoded
  them, and a close or a replacing load evicts that document's alone. A session face reaches every
  open document and its reply lists each one's re-laid-out pages (`documents`); a face given with
  `doc` is that document's.
- **The render worker** follows the engine's active document (`activeDocument()`): the CPU tiles
  are keyed by document, a change of a document not on screen drops its tiles, the composition of
  a progressive load goes on for each provisional document (the active one first), and every
  binary door, the binary load included, carries the request's `doc`. The test kit's engine
  worker and the panels' test worker do the same.
- **The client.** `DocumentClient` (`packages/client/src/document-client.ts`) is a
  `CanvasClient` over the editor's one client: `openDocument(client, bytes, options)` and
  `openBlankDocument(…)` open a document beside the others, `documentClientOf(client, docId)`
  wraps an open one (the one the editor's own client opened), `listDocuments(client)` answers
  what the engine holds and which is active. A document's client names its document on every
  request but the session's (faces without `doc`, colour profiles, history depth, snap and view
  settings, role); `activate()` and `close()` act on it, `docId` and `closed` describe it.
  - What the editor's clients share is one `EditorShared`: the worker, the sequence, the tables
    of requests awaiting a reply (and who sent each), the fatal state and its listeners, the
    host-object answerer, the data bridge, the session's face ledger, the colour profile names
    and the default face providers. Everything else of the client's core is per document: the
    open document's id and revision, the load in flight, the edit count and save point, the undo
    group, the history holds, the live gestures, the typing hold, the selection mirror, the page
    hint, the scope cache, the composition and the subscribers.
  - A reply goes to the client that sent the request and to every client of the document it
    names; a message about no document goes to all of them. Until a document's client is made,
    the editor's own client hears everything and names no document, as before. From then on it
    names the document it opened and hears that one's messages and the session's.
  - `close()` rejects the document's requests still in flight and drops their answers when they
    come (decision 3). A document closed elsewhere closes its client the same way.
  - `registerDocumentFont` sends the face with `doc`, and the engine keeps it for that document:
    the client no longer empties the registry and registers the session's faces again before a
    replacing load. Faces go on the binary door (`registerFontDirect`), session faces too.
- **Measured** (engine ADR 1396, one run, the documents and the two face sets above, faces on
  the binary door): small + large + large shown take 216.9 MB with the default faces and 240.3
  MB with the corpus faces (21 faces), against this ADR's 437 and 564 MB; closing a large
  document and opening another grows memory by 13.7 MB once, then not at all. The release wasm
  is 52.3 MB, at most 0.85 MB more than this ADR's measure, inside the 3.9 MB of headroom.
- **What MD-1 builds on it.** A `DocumentSession` holds its `DocumentClient`; the stores keyed by
  the engine client today take the session's `DocumentClient` unchanged. Switching documents is
  `activate()` and the camera written for that document. The shell subscribes per
  `DocumentClient` (its replies and notices only); `subscribe` on the editor's client keeps the
  session's messages (warnings, fatal state, `attachReady`, the journal). Opening is
  `openDocument`/`openBlankDocument`, closing `close()` after the save question; `listDocuments`
  restores the tabs after a restart. A document's client's `dispose()` closes its document; the
  editor's `dispose()` ends the worker for all of them. The first document the editor's client
  opened is wrapped with `documentClientOf`.
- **Pinned.** The second half of `apps/canvas/tests/headless/multi-document.test.ts` runs one
  engine with several documents: both edited, undo isolated whichever is active, one's export
  never reads the other, a late answer for a closed document dropped, and two copies of one
  template, with the same ids, kept apart. `paged-canvas-wasm`'s `tests/it/documents.rs` pins
  the table itself.


## Amendment 2 (2026-12-19): the editor holds several documents

Decisions 4, 6, 7, 8, 9 and 10 are implemented (track MD-1). `workspace.multipleDocuments` is on in
the full editor and off in every other preset and for a host that names no preset; it takes effect
in the Direct Layout shell only, whose document row has the tabs. The cockpit holds one document, as
before. What the build adds or does otherwise:

**Sessions** (`packages/shell/src/state/documents/`)

- A key is `scoped` (the editor's) or `documentScoped` (one store per open document). The editor's
  own scope answers a document key from the active document at the moment of the call; work that
  crosses an await takes `documentScopeOf(scope)`, or the `DocumentSession`, first.
- The editor's root client is the first document's. Each further one is a `DocumentClient` over it.
  Closing the last document leaves one empty session.
- An open begins a session behind the active one and shows it when its document lands; a load that
  fails takes its tab with it. An open in an empty editor uses the empty session.
- **A switch lets the document it leaves finish first** (row 23 kept an edit context per
  document). The active edit context is left through its own question, the tool in hand starts over,
  the plugins' `onWillSave` runs with `switching`, and then the next document shows. An edit
  context owns tools, panels and keys of the whole workspace; kept open behind another document, its
  modules would have had to run twice.
- **A field is left before its document is.** A switch, or a close, by a key leaves the focus in the
  field the user typed in, and a field that writes on blur says nothing when its view is taken
  away. The switch takes the focus out first, as a click on the tab does, and gives it back to a
  field that is still there (`commitTypedField`).
- An importer and a batch hold the screen while they run: no other document takes it under them. A
  batch opens its files one after another in one tab of its own.
- The components that show a document are mounted again for each (`PerDocument`), overlays, panels
  and the module view included. The canvas element, its surfaces and the worker are not.
- The Find query is the editor's and its hits are the document's. Problems (row 58) is a document's
  store over the editor's: a document's findings go with it, and what is about the editor stays (a
  plugin that did not load is missing in every document).
- The location trail is a document's (row 21), and so is the note a reveal leaves for it
  (`revealing`): one still running when another document is shown says nothing about that one.
- The session's role and the host's withheld permissions (engine ADR 1399) hold in every open
  document and in each opened later; every document's client hears a change of them.
- The sessions load with the editor. To keep its first load within budget, the forms of Transform
  each, Create guides and Batch and the compare view now load when first opened.

**The document row**

- The tabs appear with the second document. They are a tab list with one tab stop: the arrows, Home
  and End move the focus, Enter or Space shows, Delete closes. The keys act on the tab that has
  the focus, however it got it: a screen reader's cursor sets it without an arrow. The cross is for
  the pointer only; the list at the end of the row has every document, and Close, Close others and
  Move for the one on screen. `Cmd/Ctrl+F6` goes round, Window ▸ Documents lists them.
- Two documents of one name are numbered in the order they were opened. A long name loses its
  middle, so its end (a date, a version) stays.
- **The document on screen keeps its name** (amended 2026-12-19). Its tab does not narrow (up to
  220 px, where the middle gives way); the other tabs narrow, then go to the list. In a row of
  720 px or less the breadcrumb goes while there are tabs, for it would say the name twice;
  Publication setup, which that name opens, is in File. With one document open there is no tab,
  and the breadcrumb's page and selection give way to the name instead. A coarse pointer's cross
  and list button are 44 px (ADR 294), which the allocator counts.
- Closing a document with unsaved work shows it first and then asks: the question is about what the
  user sees. Cancel keeps it and its place. What a plugin still holds for the document on screen
  is written first (`onWillSave`): it is an edit the question is about.

**Files and recovery**

- A picked file binds its write-back handle to the session its load landed in (decision 6). A host's
  `load`, a checkpoint and a layout variant replace the document in its own tab.
- Opening what is open shows its tab and offers a second copy. Open recent says which of its rows are
  open and shows them, also when the browser would ask for the file again.
- Session continuity keeps the key `paged.session.lastDocument.v1`; its value gains `open`, the
  list in tab order, and a value without it reads as a list of one.
- The recovery journal has one session per document. The question after a crash is asked once per
  orphan, and each answer opens a tab. The notice that the engine stopped names each open document's
  last copy and last save.
- **A trap does not restart the engine in place.** The page (or the host) starts the editor again,
  as ADR 1204 has it; the journal and the continuity list bring the documents back. Documents that
  were opened from a file and had no unsaved work are in Open recent.

**The clipboard** (decision 7)

- A snippet carries the container parts its items name, instead of the paste naming the open source
  ([engine ADR 1502](../../../../engine/core/docs/adr/1502-a-copied-item-carries-the-container-parts-it-names.md)).
  A copy so holds what was copied when its document changed or closed since, and pasting from
  another window or the command line is the same path. What a module keeps once per document (a
  sheet's workbook, a web frame's linked files) and linked pictures stay behind.
- The page has one system clipboard, and one order of copies and pastes for all its documents
  (`clipboard-order.ts`). A paste that waits for it lands in the document it was asked in, and a cut
  deletes in the one it copied from, whichever is on screen by then.

**Embedding** (decision 8)

- A document's id is its tab's, stable over a `load` into it. `open` and `close` are refused with
  `notPermitted` where the profile holds one document. `close(id, { discard })` closes without the
  question. The `documents` event says what is open. `document` is on the events and on
  `HostActions.save` only where several are allowed, so a host of one document gets what it got.
- A job belongs to the document it was given with: `load` of a job's document replaces that one,
  whichever is on screen.

**Plugins** (decision 10)

- [Extensions ADR 1117](../../../../platform/extensions/docs/adr/1117-a-bundle-under-several-open-documents.md):
  `document.activeId()`, `onDidChangeActive`, `onDidOpen` for a switch too, `onWillSave` before one,
  and `host.forDocument(id)`. A script that still runs in a document not on screen has no plugin
  objects and no plugin data: those are the active document's.

**Not built**

- **The refusal near the memory ceiling.** The only figure the editor can read is the size of the
  linear memory, which never shrinks: after a close it would refuse an open that fits. It needs the
  engine's count of live bytes. Three large documents take about 240 MB of the 4 GB.
- **The worker's restart when no document is open.** The client and its worker live as long as the
  editor. The memory is reused by the next open.

## Amendment 3 (2026-12-19): the tab on screen is part of the page's frame

The shown document's tab has the panels' background and no underline, up to 260 px, with the sign of
a page before its name, and a "+" after the last tab opens New document. Beside tabs the breadcrumb
does not repeat the name, and in a row of 1100 px or less it goes as a whole (this replaces the
720 px of amendment 2): its page and section are on the shelf and in the Pages panel.

## Amendment 4 (2026-12-29): one library document open in two places

Two tabs of the browser, or two editors, may have the same library document open. The library kept
both saves in order, so nothing was lost from the history, but the second save became the newest
version without its author knowing of the first.

- **A document remembers the version it was opened at**, and each save moves that on
  (`library-document.ts`). It is compared per ref: a variant with its own versions, not with main's.
- **The save asks when the library has a newer one** ("Document changed elsewhere"), in the pattern of
  the question about a file changed on disk (ADR 1203): *Keep both* saves this work as a document of its
  own, `Annual-copy`, which the tab then belongs to; *Save anyway* makes it the newest version, over
  the other one, which stays in the history; *Cancel* writes nothing, to the library or to the file,
  and the document stays edited. Keep both loses nothing and has the focus.
- **The comparison is made under the library's lock**, where the version is written: a save that lands
  while the question is open is asked about in its turn.
- **Without a dialog to ask with** (a host that draws its own), the library's part of the save fails
  with its reason and the file is still written.
- File ▸ Close takes in what is still being typed and what a plugin still holds before it asks, as
  the close of a tab does. Where some of it could not go in and the person goes on editing, neither
  closes.

Held by `apps/canvas/test/shell/library-versions.dom.test.tsx`, `documents.dom.test.tsx`,
`plugin-documents.dom.test.tsx` and `packages/repository/test/library.test.ts`.
