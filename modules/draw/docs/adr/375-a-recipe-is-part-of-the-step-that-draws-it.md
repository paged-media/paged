# ADR 375 — A recipe is part of the step that draws it

- **Status:** Accepted 2026-12-23. Amends ADR 355 (recipes sit outside undo).
- **Scope:** `packages/draw-bundle/src/step-host.ts`, `recipe-store.ts`, `recipe-health.ts`,
  `link-index.ts` (`aroundLabelWrite`), and the commands of graphic styles, live paint, patterns,
  repeats, blends and objects on a path. Uses engine ADR 1004 (`amend`).

## Context

A recipe (the settings a repeat is rebuilt from, say) names the ids its artwork was given, which exist
only once the artwork is committed. Writing it was therefore a second write, and ADR 355 kept it
outside undo, so that a command stayed one step. After an undo the artwork showed two columns and the
settings said three; the next update, or a reopen, brought three back. A library whose version the
module did not know was read as empty, and the next command wrote a new one over it.

## Decision

1. **A recipe command works through one step.** `oneStep(host)` is a view of the host whose first write
   opens an undo step and whose later writes join it, in any order. A command another command runs joins
   the same step. The library is one of those writes.
2. **The command lane writes the label the object model writes** (ADR 323): the library's hash, and its
   text while the label has room. The read has followed that label since. A content part is written only
   for a library the label cannot carry. Because InDesign keeps the label, a library a command saved now
   survives InDesign, too.
3. **A library that cannot be read stops the command before it writes anything**, and is never written
   over: one from a newer version, one that is no library, one the document names and does not hold.
   The person is told why.
4. **On open, every library is checked**, and what is wrong stands in Problems. The file is not changed.

Exceptions: the perspective grid is a view setting and stays outside undo. The migrations on open write
in place, for they are no step of the user's. On an engine without `amend`, the old lane remains.

## Consequences

- A library-only command (rename a style) is an undo step, "Change graphic styles".
- A library larger than the label's room leaves one content part for each state it had.
- A label write changes no element, so the link index keeps what it read of them.
