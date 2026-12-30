# ADR 1260 — The selection's frame, handles and numbers go with the drag, and what a press takes

- **Status:** Accepted 2026-12-29. Amends [ADR 235](235-the-selection-tools-pointer-model.md) (what
  a press takes), [ADR 1201](1201-interaction-decisions.md) (D-08, D-09), [ADR
  1210](1210-the-interaction-coordinator.md) (more drags are sessions), [ADR
  1226](1226-snapping-says-what-it-snaps-to.md) (the bypass) and [ADR
  1255](1255-tool-option-bars-and-the-tool-rail.md) (the Page tool). Builds on engine ADR 1518.
- **Scope:** `packages/shell/src/state/live-geometry.ts` and `use-live-geometry.ts`,
  `packages/shell/src/overlays/handle-layout.ts`, `cockpit/canvas-frame/` (guides, threads),
  `packages/tools/src/handlers/draw-press.ts`, `page-tool.ts`, `transform-tools.ts`,
  `apps/canvas/src/ui/viewport-canvas/` (`useHeldPointer`, `wheel`, `pointer-readout`,
  `press-helpers`), `apps/canvas/src/overlays/widget-drag.ts`, `commands/object/when.ts`.

## Context

A review before the first release found that direct manipulation was not direct. During a move, a
resize or a rotation the object followed the pointer while its frame, its handles and the X, Y, W
and H fields stayed at the start until the release: they read the committed geometry (GC-04 asks for
every frame). A small object was covered by its handles and could not be moved. A line could hardly
be clicked. An object on the pasteboard could not be selected again. A drag of a locked object, a
drawing press off the page and a drag at the edge of the window did nothing and said nothing.

## Decision

### Where the selection is

1. **One source while a gesture runs.** The engine answers with the place of the targets after each
   pointer sample (`CanvasClient.onGestureGeometry`). One store holds the newest answer, at most one
   per animation frame, and everything that draws the selection or shows its measures reads it
   (`useLiveGeometry`, `useLiveItems`). No overlay computes the drag for itself, and only the
   readers render during a drag, not the shell.
2. **Nothing goes back at the end.** The live place stays until the committed one has reached React,
   for a commit, a cancel and a refusal.
3. **The numbers stand beside the pointer** in the document's unit: X and Y while moving, W and H
   while resizing and drawing, the angle while turning. They are the control bar's own values, about
   the same reference point.
4. **An Alt-drag's copies are the selection** after it, also with Free Transform.

### Handles

5. **Handles never cover the object.** On a side shorter than 24 screen px they stand outside the
   box, and the middle of a side has one only while it fits between the corners. A line has a handle
   on each end and no box.
6. **A click on a handle or the rotate knob keeps the selection.** Only a drag from them acts.
7. **Threading ports stand beside the corner handles**, never over them (HT-07), and act on a click.
   A press that slides away does nothing.

### What a press takes

8. **An item thinner than 8 screen px is taken 4 px beside its middle** (engine ADR 1518).
9. **The pasteboard belongs to the nearest page.** An item there is hovered, selected, moved and
   opened by its context menu as on a page, and a drawing tool may start there. What it makes belongs
   to that page's spread.
10. **A drag on a locked object says "Locked"** beside the pointer when the object is selected. From
    a locked object that is not selected the drag is a marquee, so a locked background does not stop
    one.
11. **A guide moves by a drag, never by a click.** It is taken with the Selection tools only, after
    4 screen px, and keeps its distance to the pointer. With any other tool a press there is the
    tool's.
12. **A press has one pointer.** Another one neither moves nor ends it; the first pointer's
    `pointercancel` drops it. While a press previews something the right button opens no menu. On a
    Mac a Ctrl-click opens the menu and does not also select.
    A drag right after a click is not lost: the engine holds the click's gesture until it has
    answered, and the drag begins when that is let go.

### While it is held

13. **Shift, Alt and the snapping bypass act when they are pressed or let go**, not at the next
    move. The bypass (the primary modifier, ADR 1226) holds for Rotate, Scale, Shear and Free
    Transform too.
14. **Drawing snaps** at both points as the Pen does (`UXI-SNP-001`), and Space carries the shape
    along with its size kept (DR-04). The Hand gets a Space that is still held after the release
    (D-09).
15. **At the edge of the canvas the view scrolls**: within 20 px of it, faster the further out. A
    press that began at the edge scrolls once the pointer has been away from it.
16. **Escape, another document, a lost window and a cancelled pointer end every drag** with nothing
    written: also the Type tool's frame, a guide, and the corner, side and pie widgets, whose drags
    are coordinator sessions now.
17. **The arrows and Delete belong to a held press.** A tool's standing marks (the reference point,
    the page's outline, the gradient's line, the pivot) are no press, so the arrows still nudge.

### The keys of points

18. **In path-edit mode Delete and the arrows are the object's until a point is chosen**, then the
    point's (`AC-OBJ-27`, which had them do nothing). A key held down after it removed the last
    chosen point does not go on to remove the object. Lock, Hide and the other object verbs still
    wait until the mode is left. A click on the edge still inserts a point (`AC-PATHEDIT-10`).
19. **Backspace and Delete take back the Pen's last point** while it draws. The path drawn before is
    left alone.

### The hint strip

- While the selection is moved, resized or turned, the strip names the keys of that drag (Keep the
  proportions, From the center, Steps of 15°), then the tool's again. The canvas says which drag
  runs (`state/held-press.ts`). The strip stands below the names of the pages.

### Wheel and pages

20. **One notch of a mouse wheel zooms by 1.25**, the step of the Zoom tool's click; it was about
    1.7. A pinch follows the fingers. The browser never zooms the page or goes back in its history
    for a wheel over the canvas.
21. **The Page tool resizes from an edge or a corner.** Within 6 screen px of one its resize cursor
    shows, and the opposite edges stay. A drag inside the page changes nothing. A page placed on the
    canvas keeps its content where it lies.

## Alternatives

- **Compute the live box in the overlays** from the pointer's travel. It needs the engine's snapping,
  constraints, mirroring and copies a second time, and disagrees with the object wherever it differs.
- **Put the live geometry in the selection context.** Every panel that reads the selection would
  render sixty times a second.

## Consequences

- A new overlay or field that shows where the selection is reads `useLiveGeometry`. One that reads
  `placedGeometry` lags behind the drag.
- A new canvas drag is a coordinator session (`useWidgetDrag` for a widget).
- An engine without `onGestureGeometry` shows the committed place until the release, as before.
- While the image editor is open its guides still take presses from its tools (it draws its own).
- Tests: `apps/canvas/test/tools/live-geometry.dom.test.tsx`, `press-rules.dom.test.tsx`,
  `selection-tools.dom.test.tsx`, `page-artboard-tools.dom.test.tsx`;
  `packages/shell/test/overlays/handle-layout.test.ts`, `threading-ports.dom.test.tsx`,
  `test/chrome/spread-rulers.dom.test.tsx`, `test/cockpit/loaded-thread.dom.test.tsx`;
  `packages/tools/test/draw-press.test.ts`, `transform-and-page-tools.test.ts`,
  `free-transform-tool.test.ts`.
