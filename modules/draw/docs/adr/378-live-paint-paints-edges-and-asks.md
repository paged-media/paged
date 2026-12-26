# ADR 378 — Live Paint paints edges, closes gaps and asks

- **Status:** Accepted 2026-12-23. Amends ADR 371.
- **Scope:** `packages/draw-bundle/src/commands/live-paint*.ts`, `handlers/live-paint.ts`,
  `handlers/planar-regions.ts`, `panels/live-paint-panel.tsx`, `live-paint-sections.tsx`.

## Context

Live Paint filled faces only. A fill was placed over the paths and hid the inner half of their strokes. A
region with the smallest gap could not be filled, and nothing helped to close it. After an edit a face was
found by its id alone: a renumbered region took another one's color, and a region that got a new id lost its.

## Decision

1. **A fill goes under the backmost member**, so every stroke stays whole. Where a member is itself filled
   the fill goes over the frontmost filled one, since beneath it nobody would see it.
2. **An edge** (engine ADR 1508) is painted as an open stroked path over the members, linked to its group.
   The member keeps its own stroke. Shift with the Bucket paints edges, with the stroke set in the panel.
3. **The gap size** belongs to the group. A gap counts as closed when its path's ends are no further apart
   than it, or when each loose end stops that near another path. The paths stay as they are. **Close gap**
   repairs the path: it joins the ends, or moves the loose ends onto the path they nearly reach.
4. **An update follows the paint, not the number.** A face alone under its paths is told by its id;
   otherwise the fill on the page is compared with the faces there are now, and an edge with the edges
   there are now. One successor gets the paint.
5. **What only a person can decide is asked**: a region split into several, or regions of different colors
   joined into one. The paint concerned stays as it is, record and artwork, until it is answered. An
   automatic update reports the question instead of guessing.
6. The recipe is version 2 when a group has painted edges or a gap size, and version 1 otherwise, so an
   older Paged still opens the rest.

## Consequences

- An edge cannot be painted with "None" to hide the stroke beneath it: that stroke is the member's.
- A painted edge on a path that moved and gained a crossing is lost, and the update says so first.
- Members in a group are ordered by that group: the fill goes under or over it as a whole.
