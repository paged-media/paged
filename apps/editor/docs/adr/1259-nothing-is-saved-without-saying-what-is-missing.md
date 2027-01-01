# ADR 1259 — Nothing is saved without saying what is missing

- **Status:** Accepted 2026-12-23.
- **Scope:** `apps/canvas/src/app/prepare-document.ts` (the one step), `app/save-paged.ts`,
  `embed/create-editor.ts` (`save()`), `plugins/plugin-will-save.ts`,
  `plugins/plugin-open-documents.ts`; `packages/shell/src/state/unprepared.ts`,
  `chrome/file-dialogs/UnpreparedDialog.tsx`, `state/documents/sessions.ts` (`onLeave`).
  Amends [ADR 1203](1203-save-status-says-what-is-saved-where.md) (the save's steps) and
  [ADR 1250](1250-multi-document-editing.md) (a switch), and extensions ADR 322.

## Context

A module may hold work the document does not have yet: an image being painted, cells just typed.
Before a save it puts that work in (`host.document.onWillSave`). When it could not, the plugin SDK
logged the error, the save went on with the last committed state, and the header said "Saved". Save a
copy and an embedding host's `save()` never asked the modules at all. A switch to another tab closed
the image editor over the work.

## Decision

1. **One step prepares the document** (`prepareDocument`) for File ▸ Save, Save a copy, the host's
   `save()` and a switch.
2. **When work is missing, the person decides.** The dialog gives each module's reason and offers:
   - *Try again.*
   - *Keep editing*: nothing is saved, nothing is lost. It has the focus, and Escape answers it.
   - *Save a copy without it*: the last committed state goes to a copy. It never becomes the
     document's own destination, and the document stays unsaved. For a switch: *Switch without it*.
     An embedding host, which takes the bytes itself, is not offered this one.
3. **With no dialog mounted, the save fails** with the reason. It never succeeds without the work.
4. A module that does not answer within ten seconds counts as one that failed.

## Consequences

- `save()` of the embedding API can reject: with an `AbortError` when the person keeps editing, or
  with the reason when there is no dialog.
- A module that fails every time holds up saving, but not the person: a copy is always possible.
- The save state's `not-prepared` note is gone. There is no save it could belong to.

## Amendment (2026-12-24): a PDF export prepares the document too

A PDF is drawn from the document (engine ADR 108), so the same step runs before it: the client awaits
the hook of `setBeforePdfExport` on every `exportPdfBegin`, whichever door or module sent it. There is no dialog. When
work cannot go in, the export is refused with the module's reason, since a PDF without that work, or
with it in RGB, looks finished. Exporting another open document leaves the one on screen alone: its own
work went in when it left the screen. Like a save, an export can add an undo step for the edit it
committed.

## Amendment (2027-01-01): a module the engine is serving is not stuck

Ten seconds of waiting said "stuck" of a module whose requests stood in line: in a document of 134
pages an edit sets the panels reading, and on a slow machine an export right after it was refused,
with nothing wrong. Decision 4 now reads: a module fails when ten seconds pass in which the engine
answered nothing at all, and after one minute in any case. An export that is refused names the module
in the log, as a save does.
