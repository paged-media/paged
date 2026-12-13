# ADR 569 — Preview record is a read; Place this record commits

- **Status:** Accepted 2026-12-13. Reserved by
  [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md).
  Amends [ADR 566](566-the-variable-data-workflow-is-legible.md) (the scrubber) and editor
  [ADR 291](../../../../apps/editor/docs/adr/291-the-data-panel.md) (amendment 2026-10-25: a
  stepped record is placed and saved).
- **Scope:** `data-bundle/src/candidates.ts` (`pictureAt`, `newlyOversetAt`, `pngDataUrl`),
  `src/panels/bindings-panel.tsx` (`showRecord`, `stepTo`), `src/panels/data-workflow.tsx`
  (`RecordScrubber`'s picture and Place this record), the engine's dry run with a snapshot
  (engine ADR 1382, amendment) and `host.document.dryRun` (extensions ADR 1113).

## Context

ADR 566 made the record scrubber write each record into the document: stepping through records
changed the content, the undo history, the document revision and, for a co-editor, the shared
document, and a stepped record was saved (editor ADR 291, amendment 2026-10-25). Looking at a
record and placing it were one gesture, so a user could not look at a record without changing
the document, and a check that stepped through records (the overflow finder) did the same.

## Decision

1. **Stepping is a read.** The scrubber, the record field, Next and Previous and an outlier
   row show the record on a copy of the document: the session builds the field writes the
   record makes as one batch and asks the engine's dry run for the page the user is on, drawn
   (`host.document.dryRun` with a `snapshot`). The panel shows the picture, and how many
   stories the record would newly leave overset. The document, its undo history, its revision
   and its labels are untouched.
2. **Place this record commits.** A button writes the record shown into the document's fields,
   as stepping did before: one record placed, kept by the session (`targets.stepped`) and
   saved.
3. A host that cannot try a write on a copy says so in the panel; nothing falls back to
   writing.

## Consequences

- Preview and the overflow check (ADR 566, amendment) share one path: a record's writes tried
  on a copy.
- The picture is of the page in view; a record whose fields are on another page shows that
  page once the user goes there. A canvas-wide Preview mode (the page itself drawn from the
  copy) is the data workspace's (ADR 571, editor ADR 1245).
