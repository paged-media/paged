# ADR 491 — A stored revision stays while something names it

- **Status:** Accepted 2026-12-23. Amends [ADR 462](462-sessions-persist-in-parts.md).
- **Scope:** `glue/src/revision-history.ts`, `glue/src/session-health.ts`, `glue/src/session-store.ts`.
  Uses engine ADR 1505 (a part an item names is not deleted).

## Context

After each commit, the revisions of the frame older than its last eight were deleted, with the layer
data only they named. Three things were wrong with that:

- A copy of a frame names the revision it was copied with. Nine commits to the original deleted the
  layers of the copy, which nobody had touched.
- A record was named `r<rev>.json`. An undo to revision 1 and another edit wrote revision 2 again,
  over the one a redo, or a copy, still named.
- A record that could not be read counted as naming nothing, so its layer data was deleted.

## Decision

1. **A record is named by its content,** `r<rev>-<hash>.json`, in the session as in the object model,
   through one function. `r<rev>.json` is still read.
2. **A revision an item names stays,** on a page, on a parent page or in a symbol. The scene tree
   answers for the pages; the engine keeps what the tree does not list.
3. **Revisions only undo reaches may take 256 MB** of layer data. Over that the oldest go first, in the
   order the session saw them. Undo to one of those restores the picture and says its layers are gone.
   Keeping all of them would let a long session fill the memory, for a commit can store a whole layer.
4. **One record this version cannot read stops the collection:** what it needs is not known.
5. **On open, every committed picture of the pages is checked.** Missing or unreadable layers stand in
   Problems. The file is not changed.

## Consequences

- A record carries the sizes of its buffers, so the collector weighs the history without reading it.
  Buffers of an older file are read once.
- While everything fits, nothing but the records is read.
- A file can carry more history than before. The next session's commits collect it by the same rule.
