# ADR 1506 — A path is cut into complete copies of itself

- **Status:** Accepted 2026-12-23.
- **Scope:** `paged-mutate` (`Operation::SplitPath`, `apply/split_path.rs`, `apply/planar_ops.rs`
  `materialize`, `DuplicateNodes::bare`), `paged-geom` (`gradient_axis.rs`), `paged-wire`
  (`Mutation::SplitPath`), `paged.splitPath`. Part of protocol 93.

## Context

A tool that cuts an item (the Knife, the Path Eraser, Shape Builder) wrote the first piece onto the item
and inserted the others as new paths, each painted with the item's fill, stroke and weight. What nobody
listed was lost: the second fill, the opacity, an effect, the group the item was in, its place in the
stack. The engine's own Pathfinder pieces had the same gap.

## Decision

1. **`splitPath { elementId, pieces }`** cuts one path, rectangle, line or oval. A piece is an outline in the
   item's own space. The item keeps the first and its id; every further piece is a complete copy of it
   (the copy `duplicateElements` makes), right above it, in its group.
2. **A piece has no labels.** The item's labels (a module's links, a name for scripts) stay with the item.
3. **A gradient runs on across the pieces.** A linear gradient without stated points is drawn across the
   item's box, and a piece has a smaller box, so a cut first writes down the axis the whole was drawn with.
   The default axis is one function, `paged_geom::gradient_axis`, which the renderer uses too. Stroke
   gradients have no such field and are not held.
4. **An oval becomes a polygon of the same id**, as Expand Appearance makes of it.
5. **Pathfinder Divide, Trim, Merge, Crop and Outline cut through the same code**, so their pieces are copies as
   well. The pieces of a text frame past the first are plain paths: a story is not cut.

## Consequences

- One op, one undo step. The ids of the pieces come back in piece order.
- A path in a session that may not copy it (a locked item, a template's rule) refuses the cut.
