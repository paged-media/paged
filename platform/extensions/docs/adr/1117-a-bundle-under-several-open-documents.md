# ADR 1117 — A bundle under several open documents: the active one, its changes, and a host kept on one

- **Status:** Accepted 2026-12-19. Carries out decision 10 of editor
  [ADR 1250](../../../../apps/editor/docs/adr/1250-multi-document-editing.md) (track MD-1 of
  the editor's `direct-layout-plan.md`).
- **Scope:** `packages/plugin-api/src/open-documents.ts` (new: `activeId`,
  `onDidChangeActive`, `DocumentOpenedEvent.returning`, `forDocument`), `host-document.ts`,
  `host.ts` (`WillSaveEvent.switching`), `editor.ts` (`ActivateReason`); `packages/plugin-sdk/src/open-documents.ts` (new:
  `OpenDocumentsBackend`), `harness-documents.ts` (new: `HeadlessHost.documents`),
  `harness-stores.ts` (the in-memory backends, moved out of `harness.ts`). plugin-sdk and
  plugin-api move to 0.74.3-canary.180, `API_VERSION` to 0.2.624. Additive.

## Context

The editor can hold several documents open. The plugin runtime stays one: a bundle is activated
once, and its doors address the document on screen. That is right for a command and a panel,
which act on what the user sees. It left four gaps:

- A subscription was made on one document's engine client. After a switch a bundle went on
  hearing the first document and never heard the second.
- Nothing said that another document had come on screen, or which. Bundles reset their state on
  `document.onDidOpen`, which fired for a load only. Element ids cannot tell documents apart:
  two copies of one template share every one of them.
- What a bundle still had to write into a document (a debounced workbook, a drawing's records)
  was flushed before a save only. A switch would have lost it, or written it into the next
  document.
- Work that outlasts an await (a trace, a generated picture, a render) began in one document
  and wrote into whichever was on screen when it ended.

## Decision

1. **The doors address the document on screen, from the moment it is.** The SDK's own
   subscriptions (`document.onDidChange`, `selection.onDidChange`, the parent index, the object
   registry) move with it. A retained overlay layer is drawn over the document on screen at
   each `set`, and taken out of every document it was drawn over when it is disposed.
2. **`document.activeId()` and `document.onDidChangeActive`** (`document.active@1`). The id is
   the engine's, one per load. The event says which document is on screen now and which was
   before; null when the last one closed. It fires after the doors have moved and before
   `onDidOpen`, whatever the order the bundle subscribed in.
3. **`document.onDidOpen` fires for a switch too.** Its contract already said "a document became
   the active one". A document that was active before comes with `returning: true`, so work done
   once per document (a migration, a notice) is not done again. A bundle that only resets there
   is correct with several documents without a change. `selection.onDidChange` fires
   after it, with what the document on screen has selected: what a bundle shows about the
   selection is as stale after a switch as after a click.
4. **`document.onWillSave` runs before a switch,** with the document being left still the one the
   doors address, and the switch waits for it as a save does. Closing the document on screen asks
   in the same way first: what a bundle still holds is an edit the question is about. `switching: true` says that no
   file is written. The editor has taken the focus out of the field the user types in by then,
   so a bundle's field that writes on blur needs nothing of its own.
5. **`host.forDocument(id)`** (`document.forDocument@1`) is the bundle's host with its document
   doors kept on one open document, on screen or not. Work that outlasts an await takes it first
   and writes through it. Once that document is closed, a write answers `{ applied: false }` and
   a read rejects. The members that are the editor's (contributions, the shell, the registries
   bundles share) are the bundle's own.
6. **The tool in hand starts over in each document.** Its handler is deactivated (`"switch"`) in the
   one being left, before the save listeners run, and a fresh one is activated in the one that
   comes, with `reason: "document"` (`GestureHandler.onActivate`). A tool that writes when it is
   picked, as the perspective grid makes the grid it edits, writes nothing then: coming on screen
   must not change a document.
7. **A host that holds one document stays honest.** Both flags are false, `activeId()` is null,
   `forDocument` answers null, and `onDidOpen` follows the client's `documentLoaded` broadcast as
   before.
8. **The headless host holds several documents** (`HeadlessHost.documents`: `openBeside`, `show`,
   `close`, `list`), in one engine, so a bundle's tests can play a user who switches.

## Consequences

- A bundle keys what it keeps by `activeId()`, or starts over on `onDidOpen`. The built-ins
  share four helpers for it (`platform/shared/helpers/src`): `perDocument`, `hostHere`,
  `documentStays`, and `holdDocument` for a session that holds one document at a time (the
  workbook, the sources): it stays in its document until its work has ended.
- `appliedSeq` counts per document: an amend remembered for one document names another step in
  the next. It is state like any other.
- What a bundle holds only in memory and drops on `onDidOpen` is read again when the user comes
  back. A bundle for which that is slow, or which holds what no part of the file does, keeps it
  by id.
- `host.objects`, `host.viewport`, `host.diagnostics`, `host.blob` and `host.dataProviders` are not
  kept on a document by `forDocument`: they are about the screen, shared registries, or the bundle's
  own store. A batch of the object registry is carried out in the document it was planned for, or
  refused when another came on screen meanwhile.
- A face a bundle registers is the session's, in every open document. Two documents whose bundle
  parts hold different bytes for one family and style still meet there.
