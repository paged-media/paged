# ADR 1554 — The perspective grid is in the engine

- **Status:** Accepted 2026-12-30.
- **Scope:** `paged_wire::artwork_ops`, `paged-canvas` `model/vector_ops/perspective.rs` and
  `lookup/perspective.rs`, `paged_vector_ops::perspective`, and paged.draw's perspective commands and
  tools.

## Context

A page can have a perspective grid with one, two or three vanishing points. Artwork put on one of its
planes is drawn foreshortened and keeps its flat outline in its metadata, so it can be moved along the
plane without losing its shape. The grid, the projection and the writes were all TypeScript.

## Decision

1. **Five operations.** `setPerspectiveGrid` makes a page's grid or changes it: its kind, whether it is
   shown or locked, the active plane, or one of its points with `handle` and `to`.
   `putOnPerspective`, `moveOnPerspective`, `drawOnPerspective` and `releaseFromPerspective` work on
   artwork.
2. **A grid is a setting of the view.** It is saved with the document in `perspective-grid.json`, and
   changing it is no undo step, as in Illustrator. What changes artwork is one undo step.
3. **The lookup `perspectiveGrids`** answers the grids of the document, or of one page: the planes with
   their lines and corners, the horizon, and the points that can be dragged. With `handle` and `to` it
   answers the grid as the drag would leave it, so a tool draws a drag without a projection of its own.
4. **The projection is `paged_warp`'s homography.** A curve is divided until it is within 0.1 pt of the
   projected one.
5. Items on several pages each go on the grid of their own page.

## Consequences

- The TypeScript homographies and the grid geometry are gone. The extension SDK's transform box keeps its
  own solve and is held to `paged_warp` by a pair of tests.
- The result is held to Illustrator's planes in paged.draw's oracle test, now through the operations.
