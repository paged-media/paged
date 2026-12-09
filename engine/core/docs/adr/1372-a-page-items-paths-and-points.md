# ADR 1372 — A page item's paths and points; a frame path says which contours are open

- **Status:** Accepted 2026-12-09. Amends
  [ADR 1344](1344-indesigns-page-items-and-rulers-map-onto-pageds-model.md) (page items and
  rulers).
- **Scope:** Phase 8, coverage track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md).
  Core: `paged-mutate` (`Value::FramePath::subpath_open`, its apply and inverse),
  `paged-canvas` (the `framePath` row reports every contour's openness), `paged-script`
  (`plan.rs` reads `subpathOpen`), `paged-wire`'s schema, plugin-api's `wire.d.ts`; the
  constructors of `FramePath` in `paged-svg`, `paged-canvas` and paged.slide's tests.
  Adapter: `paged-compat-ids-dom` (`dom/classes/Path.toml`, `PathPoint.toml`, `paths` on
  every page item that has a path; `dom/enums/PathType.toml`, `PointType.toml`;
  `src/dom/paths.rs`; `src/model.js`, the door's `path` and `setPath`), the conformance case
  `paths`, `docs/reference/ids-dom.json`, `ids-conformance.json`.

## Context

Scripts that draw (a polygon's outline, a line between two points, a box with one corner
moved) reach InDesign's `paths`, `pathPoints`, `entirePath` and `pathType`. paged's model has
the geometry: an item's `framePath` (anchors with their two handles, `subpathStarts`), in the
item's own coordinates. It did not say which contours are open: the model's
`subpath_open` (IDML's `PathOpen`) was read on import and drawn by the renderer, but the
`framePath` row did not carry it and a write could not set it.

## Decision

1. **A frame path says which contours are open.** `framePath` carries `subpathOpen`, one
   boolean per contour, beside `subpathStarts`. A write that leaves it out (`null`) keeps
   the item's; the inverse restores it, so undo does too. The row reports every contour: one
   the model leaves unstated is closed, a graphic line's open, as the renderer draws them. The
   field is additive (`serde(default)`), so the protocol keeps its number; the SDK's wire types
   gain it, and plugin-sdk's version moves with them.
2. **Paths and points.** Every page item with an outline (rectangle, oval, polygon, graphic
   line, text frame) answers `paths`: one `Path` per contour of its `framePath`, with
   `entirePath`, `pathType` (`OPEN_PATH`, `CLOSED_PATH`), `pathPoints`, `index`, `parent`,
   `properties`, `remove()`; each `PathPoint` has `anchor`, `leftDirection`,
   `rightDirection`, `pointType`, `index`, `parent`, `properties`, `remove()`.
   `paths.add(properties)` adds a contour (open, as InDesign adds one) and
   `pathPoints.add(properties)` a plain point at the end. Removing a path's last point removes
   the path, and removing an item's last path removes the item.
3. **From the rulers, in the script's unit.** The door maps the item's own coordinates through
   its `frameTransform` and the rulers' origin and back (`path`, `setPath` in `model.js`); a
   coordinate is a number in the script's unit or a measurement string (`"20mm"`). A write is
   one `paged.batch`: the new `framePath` and the item's bounds made the path's curve box,
   as InDesign's bounds follow an edited path.
4. **An item without its own path** answers the one paged draws: a rectangle's box from its
   top-left corner down and around (InDesign's order), an oval's four smooth points from the
   bottom around with handles of 0.5523 times the radius, a graphic line's diagonal from the
   top-left corner. The first write gives it a path of its own.
5. **A point's type is read from its handles**: none is `PLAIN`, two on one line through the
   anchor `SMOOTH`, otherwise `CORNER`. Writing `PLAIN` retracts the handles; `SMOOTH` lays
   them along the line between the point's neighbours, a third of the way to each. `CORNER`
   and `SYMMETRICAL` are refused, counted as unsupported: paged keeps no type apart from the
   handles, and a script draws such a point by writing its handles. Moving an anchor moves its
   handles with it; writing one handle of a smooth point turns the other to stay on the line,
   its length kept (observed, InDesign 20.0.1).
6. **InDesign's spelling.** `entirePath` reads `[x, y]` for a point without handles and
   `[[left], [anchor], [right]]` for one with them, mixed in one path as InDesign mixes them;
   both are taken on write. A value of another shape is error 30477 with the expected type in
   InDesign's words ("Array of Arrays of 2 Units or Arrays of 3 Arrays of 2 Units", "PathType
   enumerator", "Array of 2 Units", "PointType enumerator").

## Consequences

- The `paths` case draws, edits and reads back a rectangle's, an oval's, a polygon's, a graphic
  line's and a text frame's paths in InDesign 20.0.1 and in paged, and compares the page's PDF.
- A `framePath` write on any surface can open or close a contour; the editor's own writes
  leave `subpathOpen` unset and keep what the item has.
- `pointType` writes of `CORNER` and `SYMMETRICAL` are the known gap; the unsupported report
  counts them.
