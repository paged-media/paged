# ADR 1504 — Paths are combined in the first item's space

- **Status:** Accepted 2026-12-23.
- **Scope:** `paged-mutate` (`apply/shared_space.rs`, `apply/planar_ops.rs`, `pathfinderBoolean`),
  `paged-canvas` (`planar_regions`). Lifts the residual named by ADR 1019 and by `paged-geom`'s
  `planar` module. No change of the wire.

## Context

`pathfinderBoolean`, the region verbs, `pathfinderFaces` and `RequestPlanarRegions` combined the
anchors as stored. The transforms of the items were not composed in, so two squares with the same
stored path, one of them moved by its transform, were one square to the engine: the hover showed, and
the verb built, something other than what is on the page.

## Decision

1. **The shared space is the first item's own**, the one `pathAnchors` answers for it. Each other
   path is mapped into it through both transforms, in double precision, and every result is mapped back
   once into the space of the item that keeps it.
2. **The query and the verbs take their paths from one function** (`arrangement_paths`,
   `share_space`), so a face id means the same face to both.
3. An item that a transform flattens to a line is refused by name.

Page space was the other candidate. The first item's own space needs no change from a caller: the
modules already map the answer through the first item's transform, and called that approximate when the
others differ. It is exact now. Items that share a transform, or have none, give the results they gave
before, to the bit, so stored face ids stay valid.

## Consequences

- A temporary path a caller adds to a query must carry a transform like any item. (The Knife's strip
  relied on transforms being ignored.)
