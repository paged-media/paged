# ADR 1553 — Envelopes are made by the engine

- **Status:** Accepted 2026-12-30.
- **Scope:** `paged_wire::artwork_ops`, `paged-canvas` `model/vector_ops/envelope.rs`,
  `paged_vector_ops::envelope`, and paged.draw's Envelope distort. Uses ADR 1042 (vector effects).

## Context

An envelope is an entry of an item's effect stack, `warp` or `envelope`, and the engine draws it. What
made the entries was TypeScript: the default warp, the flat mesh, and for Make with top object the patch
of a shape's outline and each item's part of it.

## Decision

1. **`makeEnvelope`** bends rectangles, ovals, paths and text frames in one of three ways: `warp` (Arc,
   50 % when nothing is named), `mesh` (4 × 4), or `topObject`, which bends the others into the outline
   of the frontmost item and deletes that item.
2. **`expandEnvelope`** makes the last envelope of each item, and the effects under it, its path. The
   effects over it stay live.
3. **An item is bent in its own box.** For an item that is mirrored or turned by a quarter, the patch of
   the page is mapped back into that box, so the shape on the page is the same for every item. An item at
   another angle is bent as if it stood upright, and the shape turns with it.
4. The geometry is `paged_vector_ops::envelope`: an outline is cut at its four corners, each side is
   fitted by one cubic, and the inside is their Coons patch.

## Consequences

- Moving a point of a mesh stays a write of `frameEffectStack`: there is nothing to compute.
- The result is held to Illustrator's in paged.draw's oracle test, now through the operation.
