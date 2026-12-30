# ADR 1561 — Brushes and width profiles are chosen by operations

- **Status:** Accepted 2026-12-30.
- **Scope:** `paged_wire::brush_ops`, `paged-canvas` `model/vector_ops/recipes/brushes.rs`, and paged.draw's
  brush and width profile commands, panel and Width tool. Uses the stroke styles of ADR 1053 and the
  libraries of ADR 1551.

## Context

ADR 1053 draws a stroke as a brush or with a varying width. Which brushes there are, their settings and
their artwork, the width profiles, and the entry that a stroke gets were a TypeScript library.

## Decision

1. **`applyBrush`** takes items, a brush by its id, and settings over the brush's own. Without a brush the
   settings change the one each item has. **`removeBrush`** draws the strokes plain again.
2. **`applyWidthProfile`** takes a profile by its id, or points. The uniform profile, and no points, take a
   profile off. A width profile stays when a brush changes, and the other way round.
3. **`saveBrush`** makes a brush of the document out of an item's outline: the item's box is the box of the
   brush. It is an undo step, and the library is kept like the others of ADR 1551.
4. **The lookup `brushes`** answers the brushes and width profiles there are, the program's and the
   document's, with settings, artwork and points, for a panel and for a script.
5. **A group stands for what is in it.** Items that take no stroke style are passed over; when none does,
   the operation refuses.

## Consequences

- Ids of new brushes are `doc-1`, `doc-2`. Brushes of an older document are read where it kept them.
- A setting out of range is refused with its range.
