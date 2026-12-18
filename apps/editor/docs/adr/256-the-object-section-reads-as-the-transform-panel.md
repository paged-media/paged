# ADR 256 — The Object section reads as the Transform panel; type settings lead in text

- **Status:** Accepted 2026-10-20.
- **Scope:** `apps/canvas/src/panels/page-bounds-leaf.tsx` (`paged.input.pageBounds`, the Object
  section of Properties and the Control panel), `apps/canvas/src/panels/properties-panel.tsx`.

## Context

UX audit F-38 (PN-252): the Transform panel shows a frame as X / Y / W / H with a reference
point, while the Object section that Properties and the control strip render for the same frame
showed Top / Left / Bottom / Right with no reference point. The same geometry read two ways.
UX audit F-37 (PN-22): with a caret in a selected text frame, Properties rendered the Object and
Stroke sections before Character and Paragraph. InDesign's Properties panel puts the type
settings first in text context and the frame's settings after them.

## Decision

- The Object section's geometry row is X / Y / W / H with a reference point, as the Transform
  panel and InDesign's Control and Properties panels show it. X and Y move the selection rigidly
  (one undo step, any selection, the footprint on the page); W and H resize about the reference
  point and are editable only where an edge write is the edge the user sees (one rectangle,
  ellipse or text frame with no rotation, scale or shear). The row's `data-page-bounds` still
  says `edges` or `readout`.
- In text context (a caret or a text range) Properties renders Character and Paragraph first;
  Object and Stroke follow. A frame selection keeps Object first.

## Consequences

- PN-252 and PN-22 close (`object-transform-panel.dom.test.tsx`, `properties-panel.dom.test.tsx`;
  the Playwright `transform-readout.spec.ts` reads the new cells).
- Top / Left / Bottom / Right are no longer typed anywhere in the Object section; the edge values
  stay readable through `frameBounds` (Transform panel's inner box, scripting).

## Amendment (2026-12-17): one reference point (ADR 1254)

The geometry row's reference point is the editor's one reference point
(`state/reference-point.ts`), the same in the Object section, the Transform panel, the control
bar and Free Transform; the grid is one shared component. On one item it sits on the item's own
turned box, a mirror undone, so X and Y read where the chosen point is on the page. W and H
resize about that point for a rectangle, ellipse or text frame that is turned or mirrored but not
sheared: the inner box is written, the transform kept, and the point stays where it was. Several
items, a group or a sheared item read the selection's page box, and W and H are read-only there.

## Amendment (2026-12-18): a turn about the reference point (Direct Layout 18.16)

Amended 2026-12-18: the Transform panel (`paged.object-transform`, titled Transform; Object
stays a finder alias) labels the object's own size, Object size, apart from Page bounds, the
page-aligned box it covers, so a turned frame no longer reads as resized. A rotation typed in
the panel or in the control bar's Rotation turns one item about the editor's one reference
point: the angle (`frameRotationAngle`) and the turned transform (`moveFrame`) go as one batch,
one undo step, because the engine's angle write turns about the item's inner origin. A group or
several items keep the plain angle write. Reset rotation and Reset scale are in the panel; see
ADR 1248.
