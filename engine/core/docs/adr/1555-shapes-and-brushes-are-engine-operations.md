# ADR 1555 — Shapes from numbers and brush strokes are engine operations

- **Status:** Accepted 2026-12-30.
- **Scope:** `paged_wire::paint_ops`, `paged-canvas` `model/vector_ops/shapes.rs`,
  `paged_vector_ops::{parametric, nib}`, and paged.draw's shape, flare and brush tools. Extends ADR 1550.

## Context

paged.draw drew arcs, spirals, grids and flares from numbers, and its brushes composed several operations:
insert a centre line, outline it with a width at every point, then unite it with the selection or subtract
it. The numbers, the widths and the order of the steps were TypeScript, so no script could paint.

## Decision

1. **`insertArc`, `insertSpiral`, `insertRectGrid` and `insertPolarGrid`** draw paths with the document's
   default look, each path a page item. What a batch does next can name an arc or a spiral.
2. **`insertFlare`** draws a flare as one group of ordinary items: a halo with a radial feather, rays,
   rings and a bright centre, in the paper colour.
3. **`paintStroke`** takes the line as anchors, a pressure for each, and the nib (size, angle, roundness).
   It leaves a filled shape or, with `live`, the line with a width profile. `uniteWith` joins the shape to
   the first of these items that has the same fill.
4. **`eraseStroke`** takes a round eraser and the items it may touch. Every item it passes over loses its
   own sweep, in one undo step. Items it does not reach are left alone, and it is refused when it reaches
   none.
5. Random parts of a flare come from a fixed seed, so the same call draws the same flare.

## Consequences

- A stroke is one undo step. Before, a live stroke needed the new item's id and took two steps on some
  hosts.
- What an eraser or a boolean leaves of an open path is a closed contour. An item the eraser does not pass
  keeps its path point for point; before, an open path in the selection was closed as well.
- The tool keeps the gesture and its preview; what is drawn at the release is the operation's.
