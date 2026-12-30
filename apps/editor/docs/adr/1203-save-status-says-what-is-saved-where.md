# ADR 1203 — The save status says what is saved where

- **Status:** Accepted 2026-11-13.
- **Scope:** `packages/repository/src/save-state.ts` (new: the machine, pure),
  `packages/shell/src/state/save-status.ts` and `save-state-controller.tsx` (new: one store per
  editor, fed by the shell), `packages/shell/src/chrome/SaveStatus.tsx` (new: the header's
  label and popover), `chrome/Header.tsx` (the document chip), `state/open-file-handle.ts`
  (`writeBackToOpenFile`), `state/replace-guard.ts` (`documentSaver`),
  `apps/canvas/src/app/save-paged.ts` (new: File ▸ Save, moved out of `mount.tsx`, reporting
  each step). Builds the decision D-10 of [ADR 1201](1201-interaction-decisions.md) and
  `UXI-INV-010`, `UXI-FIL-003` and `UXI-MUT-009` of the interaction specification
  ([ADR 1200](1200-the-interaction-contract-is-adopted.md)); task DF1 of
  [`interaction-plan.md`](../../../../docs/archive/editor/interaction-plan.md). Closes UX audit F-07.

## Context

The document chip carried one dot. It showed the engine's status string whenever that string
did not contain "ready", and after an open the string reads "imported Annual.idml" or "loaded 4
pages", so the dot stayed amber, the colour of unsaved work, for the whole session (F-07). Once
the engine was ready the dot was the dirty flag: dirty or not. A save gave no feedback.

The save itself has several steps with different guarantees (`savePagedFile`, A5 and ADR 180):
a commit in the browser's local library, then a write back to the file the document was opened
from, else a download; or, in an embedding host, the host's `save` action alone. The write back
can fail (a declined permission prompt, a moved or locked file) after the library commit has
landed. The code fell back to a download and cleared the dirty flag either way, so "no unsaved
edits" was all the user saw, whether the file was written or not.

## Decision

1. **One machine says what persistence is true, per editor.** `save-state.ts` reduces events to
   a state: `new` (nothing saved in this session: a blank document, or a file opened and not
   edited), `editing`, `saving`, `saved-local` (the bytes are on this device: the library and/or
   a download, and the document has no target of its own), `syncing` (on this device, being
   written to the target), `synced` (the target holds them: the file it was opened from, the
   host, a server), `not-synced` (on this device, the target did not take them), `failed`
   (nothing was persisted), `read-only` (the session's role is `viewer`) and `recovered` (see the
   recovery journal's record). The kind is a function of the facts, in a fixed order: read-only;
   a running save; a failure (it outranks later edits until a save stores something); dirty;
   the last save's destinations; a restored, unsaved origin. A recovery checkpoint is never a
   save (`UXI-MUT-009`). The store lives in the editor's scope; nothing is module state.
2. **The save reports each step** (`save-paged.ts`): started; each destination it stored the
   bytes in; the target it starts writing to; the target's refusal with a code
   (`permission-denied`, `file-missing`, `write-failed`, `host-refused`, `export-failed`) and
   the platform's words for a details view; notes that are no failure (the library did not keep
   the save; a plugin did not finish preparing); finished or failed. `writeBackToOpenFile` says
   whether there was a file to write to and why it did not take the bytes, where
   `writeToOpenFile` said only true or false.
3. **D-10: a local save whose target failed reads "Saved locally · Not synced", with Retry.** It
   never reads "Saved". Retry runs the save again (the one `setDocumentSaver` registered, the
   replace question's Save), which commits nothing new to the library when nothing changed and
   writes the file again.
4. **The header says it in words.** `SaveStatus`, after the menus, shows a dot and the label
   ("No changes", "Not saved yet", "Unsaved changes", "Saving…", "Saved locally",
   "Downloaded", "Saved locally · Syncing…", "Saved", "Saved locally · Not synced", "Couldn't
   save", "Read-only", "Recovered · Not saved"); its popover says where (the library, the file by
   name, the download by name, the host, the server), when, why a step failed, and offers Retry.
   `data-save-state` carries the state for tests and scripts. Below 1400 px of editor width, and
   on a phone-width fill layout, the dot shows alone and the label is the button's name and
   tooltip. After the menus, not beside the name: the menus stay the first tab stop and keep
   their place, so deep submenus keep their room. The chip keeps the name and shows a dot only
   while the engine is busy (a status ending in "…") or failed; a settled status is no longer
   read as unsaved work.

## Consequences

- F-07 closes: the chip no longer reads every settled engine message as an edit, and a save
  says where it went.
- Track WS's header slot (WS6) mounts `SaveStatus` where it moves the header's items; the
  component and `data-save-state` stay as they are.
- A push to paged.server from the Library panel is not reported yet; the machine has the
  `remote` destination for it.
- Tests: `packages/repository/test/save-state.test.ts`, `apps/canvas/test/unit/app/save-paged.test.ts`,
  `packages/shell/test/chrome/save-status.dom.test.tsx`, and `UXI-T67` in
  `apps/canvas/tests/e2e/uxi-documents.spec.ts` (a write back that fails after the local commit
  reads not synced and never synced; Retry reaches synced).

## Amendment (2026-11-13): the Library panel's push

[ADR 1224](1224-session-continuity.md), decision 4: a push of the open document to paged.server is
the save's remote step (syncing, then synced with the repository among the destinations, or saved
locally · not synced with the server's words). The consequence above ("not reported yet") no longer
holds.

## Amendment 2 (2026-11-14): an edit made while the document loads is not the file

The canvas is editable from a load's geometry stage ([ADR 1208](1208-docks-are-resizable-and-the-workspace-adapts.md),
progressive loading), while the load's tail (the other pages composed and pictured, engine ADR
1314) runs on. An importer's open (an IDML file through paged.publish, a Word file through
paged.doc) resolves only after that tail, and the open then marks what it opened as saved (UX audit
F-08), so an edit the user made at the first paint or while the other pages were prepared was
marked saved with it: the document read clean, the save status said nothing was unsaved and
replacing or closing it asked nothing.

The loader now records, when the tail ends, whether the engine reports the document edited since
it landed (`editedWhileLoading`, `state/document-loader.ts`; no save point exists then, so the
engine's flag counts only edits since the load). When it does, the open marks nothing
(`state/commands/file-commands.ts`) and the document stays edited; when it does not, the open marks
it saved as before, the importer's own writes after its open (paged.doc's pour) included. Edits
stay possible throughout the load. A load whose document cannot answer is taken as edited.

Tests: `apps/canvas/test/shell/open-edit-while-loading.dom.test.tsx` (the shell over the real
engine, an importer opening through the editor's native-document door: an edit at the first paint
and one while the pages are prepared leave the document edited; no edit, or the importer's own
write after its open, reads clean) and `apps/canvas/tests/e2e/uxi-documents.spec.ts` (an edit at
the first paint reads edited after the load, with its undo step).

## Amendment (2026-12-17): the file Save writes to is bound when the load lands; an imported source is never written

Amended 2026-12-17 by Direct Layout track PP (R01 and A5), see
[ADR 1248](1248-direct-layout-decisions.md).

- **The destination is committed by the load, not by the picker** (R01). File ▸ Open… and Open
  recent hand the picked handle over with the file (`pendWriteBackHandle`,
  `state/open-file-handle.ts`); the loader commits it beside the document's source once the load
  landed (`commitOpenedFile`, `state/document-loader.ts`). Until then the open document keeps its
  own file: a cancelled picker, the input fallback, a replace question answered Cancel, a load
  that failed or that another superseded change nothing, and the question's Save writes the open
  document to its own file, never into the one picked to replace it. Every landed load commits, so
  a document from no handle (New, a drop, the input fallback, the library, a recovered copy) saves
  to no file.
- **Only a `.paged` is written back** (A5). `writesBackTo` no longer accepts an `.idml`: a `.paged`
  container is a valid IDML package, but not the IDML the user opened. A document opened from any
  other file (an IDML package, a PDF, a Word file) is an imported source. Its first save asks for
  a `.paged` destination (`showSaveFilePicker`, `pickPagedDestination`), before any step above,
  and every later save writes there. A cancelled question saves nothing and reports nothing;
  where the platform cannot ask (no save picker, automation), the save downloads a `.paged` as one
  with no destination does. An embedding host's save is never asked about.

Tests: `apps/canvas/test/shell/write-back-destination.dom.test.tsx` (the shell over the real engine
and the app's save: Cancel, a failed load, Save in the question, a cancelled picker and the input
fallback leave A the destination and B's handle unwritten; an opened IDML's first save asks, its
file is never written) and `packages/shell/test/stores/module-stores.test.ts`.

## Amendment (2026-12-17): Save a working copy; a failed file write is a stated conflict, never a download

Amended 2026-12-17 by Direct Layout track DG (13.11, 13.12), see
[ADR 1248](1248-direct-layout-decisions.md).

- **Save a working copy** (13.11). An imported document's first save, and File ▸ Save a copy…
  (`paged.file.saveCopy`), ask in one dialog (`chrome/file-dialogs/SaveWorkingCopyDialog.tsx`,
  `askWorkingCopy`) where the `.paged` goes: a file chosen through the platform's save picker, the
  browser library alone, or, where the platform cannot ask, a download named as one ("Download
  copy"). The chosen file becomes the destination only once a write to it succeeded
  (`writeToChosenFile` commits after the write); a copy becomes it only when asked. A cancelled
  picker keeps the dialog open with "No location was chosen. Nothing was saved."; Cancel reports
  the save as cancelled. This replaces the previous amendment's "a cancelled question saves
  nothing and reports nothing".
- **A failed file write is a conflict** (13.12). When the file does not take a save (permission
  declined, the file gone, a write error, or the file changed on disk since the editor read or
  wrote it, checked against its last-modified time and size), the save no longer downloads and no
  longer marks the document saved: it stays dirty, the save state is `not-synced` with the library
  revision kept, and `not-synced` now outranks `editing` until a save reaches the file. Couldn't
  update file (`chrome/file-dialogs/FileConflictDialog.tsx`) sets the library revision, the file's
  last written revision and any download request side by side, with Save a copy (focused), Retry
  access (asks for permission again) or, for a file changed on disk, Replace file. The failure
  stays in Activity (operation feedback, kind `conflict`) until a save reaches the file.
- **A download is a request.** The status reads "Download started" and "Download requested:
  {name}. The browser was asked; no file was written by the editor."

Tests: `apps/canvas/test/shell/save-dialogs.dom.test.tsx` (DL-13.11, DL-13.12, the library as a
destination, Save a copy, a file changed on disk),
`apps/canvas/test/shell/write-back-destination.dom.test.tsx`,
`apps/canvas/test/unit/app/save-paged.test.ts` and `packages/repository/test/save-state.test.ts`.

## Amendment 3 (2026-12-21): a module's migration on open is part of opening

A module that brings what an older version saved up to date when a document opens (Draw moves
metadata appearance stacks and v0 symbols onto the engine, draw ADR 367) wrote through the
ordinary write doors, so a file read "Unsaved changes" the moment it opened, before the user did
anything (the sample publications did). As with an importer's build (amendment 2), the document
such a migration produces is the file the user opened.

- The contract has `host.document.whileOpening(writes)` (`supports("document.opening@1")`,
  plugin-sdk `document-opening.ts`). The writes a bundle's host lands while one of its scopes runs
  (mutations, amends, writes with bytes, part writes and deletes) are counted; scopes of several
  bundles on one document share the count. When the last scope ends, the document is marked saved
  (`CanvasClient.markSaved`) only if it read as its file when the first began and the edit mark
  moved by exactly the counted writes. An edit of the user's in the meantime, or another bundle's
  write outside a scope, leaves it reading edited: the flag still errs on the side of asking.
- The migration's steps stay in the undo history; undoing one is an edit.
- A data source refreshed on open (data's `onOpen` policy) is not a migration: the document took
  in newer data, and it reads edited.

Tests: `platform/extensions/packages/plugin-sdk/test/document-opening.spec.ts`,
`apps/canvas/test/shell/draw-migration-on-open.dom.test.tsx` (a legacy Draw file opened in the
editor reads as its file) and Draw's `test/headless/appearance-native-commands.spec.ts`.

## Amendment 4 (2026-12-24): the first save of every document asks where it goes

A new document, a file that was dropped or came without a handle, and a recovered copy went to
the browser library and the downloads folder on their first save, unasked, as `document.paged`.
Only an imported source was asked about.

- **The question.** The first save of any document with no destination asks through Save a working
  copy, as an imported source's does. Cancelled, it stores nothing and says so. `saveTargetOf`
  answers `ask` for all of them (`source` is null when nothing was imported); the menu's label
  (`saveLabel`), the replace question and the save read that one answer.
- **Who is not asked.** A document with a file handle; one an embedding host stores
  (`SaveDoors.hostStores`); one opened from the browser library, which is its destination: a save
  commits there and no longer downloads a copy beside it. When that library does not take the
  save, the save still falls back to a download, so the work is never kept nowhere (ADR 225).
- **A browser with no save picker** (Firefox) offers the library or a download. A download answered
  once holds for the document's later saves in that session, imported ones included: Save does not
  open a dialog every time.
- **The name** is the document's title, as the document chip says it (`documentTitleOf`): its own
  name, its file's, or "Untitled document". Exports, packages and prints use the same one.
- **Keys.** Cmd/Ctrl+Shift+S is Save a copy…. The IDML export has no key. The Direct Layout brief's
  Ctrl+Shift+S for Export IDML copy… (08.01) is not followed: in every other application the
  chord saves a copy.

Tests: `apps/canvas/test/unit/app/save-paged.test.ts`,
`apps/canvas/test/unit/commands/save-label.test.ts`.

## Amendment 5 (2026-12-30): the words always show, and who fills in is not asked

The save status shows its label at every width; its dot stands alone only beside the tabs of
several documents, below 1100 px. A filler's or a viewer's session is not asked where a document
goes (amendment 4): its save goes to the host's `save` action, else it is a download. See
[ADR 274](274-the-editor-profile-is-runtime-data.md), amendment of 2026-12-30.
