# ADR 1552 — Live paint is an engine operation

- **Status:** Accepted 2026-12-30.
- **Scope:** `paged_wire::live_paint_ops`, `paged-canvas` `model/vector_ops/recipes/live_paint.rs` and
  `lookup/live_paint.rs`, `paged_vector_ops::live_paint`, and paged.draw's live paint. Extends ADR 1551.

## Context

A live paint group is some paths and the paint of the regions and edges they divide the page into. The
engine already found the regions (`planarRegions`). paged.draw did the rest: it named regions and edges,
bridged gaps, drew the fills and strokes, and decided after a change which region was which. A document
changed outside the editor kept fills that no longer fitted its paths.

## Decision

1. **Live paint is the fifth recipe kind.** `updateRecipe`, `updateRecipes` and `releaseRecipe` of ADR
   1551 work on it, and its settings are `livePaint { gapSize }`. Three operations are its own:
   `makeLivePaint`, `paintLivePaint` (fill or stroke regions and edges, or take the paint off with
   `clear`) and `closeLivePaintGap`.
2. **The lookup `livePaint`** answers what the paths divide the page into now: regions, edges and gaps
   with their outlines, and what an update would take away (`lost`) or has to ask (`questions`).
3. **Regions keep their paint by where they are.** After a change each painted region goes to the new
   one that covers it. When a region has split, or two with different paint have become one, the update
   leaves that paint as it is and the lookup asks. The answer comes with `updateRecipe { answers }`.
4. **A region is named by the paths round it**, the topmost being 0, and by its place among those with
   the same paths: `0-1#0`. An edge is `0~2`, a gap `0/0`. `paintLivePaint` also takes a point of the page.
5. **Fills go under the backmost path**, or directly over the frontmost path that has a fill of its own,
   so a path never hides them and its stroke stays visible.
6. **The stored form is unchanged**: the links on the items and `live-paint.json`. It is written as
   version 2, which every reader since draw ADR 378 opens.

## Consequences

- Scripts, the command line, MCP and jobs make, paint and update live paint with the editor's results.
- Making a group is one undo step that takes its record back too.
- Closing a gap changes the paths: a gap in one path closes it, a gap between two moves their ends.
  Gaps closed together close one after the other, so that two loose ends that face each other meet at
  one of them instead of changing places.
