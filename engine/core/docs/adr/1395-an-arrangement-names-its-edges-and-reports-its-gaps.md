# ADR 1395 — An arrangement names its edges and reports its gaps

- **Status:** Accepted 2026-12-18.
- **Scope:** additive on protocol v92 (no bump). `paged-geom` (`planar.rs`: `PlanarFace.edge_ids`
  and `gap_ids`, `PlanarArrangement.gaps`, `build_arrangement_open`, `face_at_point_open`; the
  new `planar_gaps.rs`), `paged-mutate` (`apply/planar_ops.rs`: `element_path_open`),
  `paged-canvas` (`channel/planar.rs`: `PlanarFaceWire.edgeIds` / `gapIds`,
  `PlanarRegionsResult.gaps`, `PlanarGapWire`; `model/scene_geometry.rs`), the plugin contract
  (`plugin-api/src/planar.ts`). Builds on the planar arrangement
  ([ADR 1019](1019-geometry-kernels-walk-the-arrangement.md)). The editor's side is Draw's Live
  paint panel (draw ADR 371, Direct Layout 24.04).

## Context

Live paint fills the faces of a planar arrangement of the member paths. An open member is
closed by the arrangement with the segment from its last anchor to its first, as a fill closes
it, so a face it bounds looks closed although nobody drew that side. A painted region whose
member is opened by an edit keeps its id and its fill, and nothing tells the user that the
region now leaks: Illustrator's Live Paint shows the gap and drops the fill when the group is
updated.

The arrangement had no way to say this. A face carried an outline, an area and an interior
point; it named no edge, so neither "which edge did the edit open" nor "where is the gap" had
an answer, and the panel's Show edge had nothing to show.

## Decision

**Every face names its edges.** An edge of the arrangement (a DCEL edge: a piece of a member's
outline between two vertices) has an id `<toggles>~<n>`: the inputs whose parity crossing it
toggles, joined by `-`, and its place among the edges with the same toggles, ordered by its
endpoints and midpoint rounded to 1/64 pt. The same input gives the same ids.
`PlanarFace.edge_ids` lists a face's edges once each, holes included.

**An open subpath's closing segment can be a gap.** For each open subpath of each member (the
open flags come from the element, `element_path_open`), the pieces of the arrangement that lie
on its closing segment and that no input draws (every input toggling there only closes a
subpath on it) are UNDRAWN. They are a GAP when at least one end of the closing segment meets
no drawn edge: a closing segment whose both ends meet other edges is a boundary the other
paths close, as Illustrator treats a path that ends on another. A gap reports its id
`<input>/<subpath>`, where it runs (`from`, the subpath's last anchor; `to`, its first),
which ends dangle, the drawn edges that end at it (`edge_ids`), its undrawn pieces
(`chord_edge_ids`) and the faces it OPENS (`face_ids`): the faces next to an undrawn piece
from which the unbounded face, or a face no input covers, is reachable across undrawn pieces
only. A gap inside another member's area opens nothing.

**Faces do not change.** The face set, ids, areas and order are those of the closed reading;
gaps are reported beside them, and `PlanarFace.gap_ids` names the gaps that open a face. The
Shape Builder, the pathfinder and every caller that reads faces only see no difference.

**The wire is additive.** `edgeIds`, `gapIds` and `gaps` are omitted when empty, so a closed
document's answer is unchanged byte for byte and the protocol stays at 92. The point query
(`planarRegions(ids, point)`) reports the gaps of the face it found. Every surface that
forwards the answer (the wasm dispatch, `paged.planarRegions`, `paged read planar-regions`,
plugin-sdk's host) serialises the same struct and carries the fields without further code.

## Consequences

- Live paint can say which painted region an edit opened and show where, before the update
  removes the fill (draw ADR 371).
- Gap TOLERANCE (closing a gap smaller than a distance for the user) is still not built: a gap
  is reported, never closed.
- The edge ids are names, not handles: there is still no edge write (stroking an edge), which
  needs a document-resident arrangement.
- The tests are `planar_gaps.rs` (the engine) and `tests/it/planar_regions_wire.rs`
  (`paged-canvas`, the wire). `an_opened_side_is_a_gap_that_opens_its_face` is the geometry of
  Draw's claim test.
