# ADR 1508 — An arrangement lists its edges

- **Status:** Accepted 2026-12-23. Extends 1395.
- **Scope:** `crates/paged-geom/src/planar_edges.rs`, `planar_gaps.rs`, `crates/paged-canvas/src/channel/planar.rs`,
  `model/scene_geometry.rs`; the CLI, the script host and the SDK's `planarRegions`.

## Context

A face names the edges round it (ADR 1395), and nothing said where an edge is. The face walk also splits a
path at every anchor, so what a person sees as one edge was several ids. Live Paint could not offer an edge
to paint.

## Decision

1. An **edge** is the part of a path between two places where paths meet: the walk's pieces, chained through
   the vertices nothing else meets, as long as the same inputs draw them. A path that meets nothing is one
   closed edge.
2. `PlanarArrangement::edges` lists them with their curve, the inputs that draw them, the faces beside them
   and their pieces. An edge's id is its lowest piece's id: stable for the same inputs, as a face's is.
3. The segment that only closes an open path is listed with `drawn: false`, on its own edge.
4. The query lists edges when asked (`edges`, additive under protocol v93) and never with a point: the
   answer for a dense arrangement is large, and most callers want faces only.

## Consequences

- An id holds while the inputs keep their crossings. After an edit a caller has to compare the curves.
- `paged read planar-regions --edges` and `paged.planarRegions(ids, null, {edges: true})` answer the same.
