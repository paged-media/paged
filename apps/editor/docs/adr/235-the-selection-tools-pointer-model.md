# ADR 235 — The Selection tools follow InDesign's pointer model

- **Status:** Accepted 2026-10-19.
- **Scope:** `apps/canvas/src/ui/ViewportCanvas.tsx` (press, click, double-click),
  `apps/canvas/src/panels/canvas-panel.tsx` (`onHit`), `apps/canvas/src/ui/useGestureSpine.ts`,
  `packages/shell/src/tools/gesture-spine.ts`, `packages/shell/src/overlays/resize-handles.tsx`,
  `packages/tools/src/handlers/` (the shape, Type and transform tools)

## Context

The Selection tool's press, click and double-click live in the canvas's own pointer path
(`ViewportCanvas`), not in a gesture handler. The UX audit and the gesture matrix found that
path departing from InDesign in five ways (root R24 of the conformance findings): a press-drag
on an unselected frame drew a marquee and moved nothing (F-26); a double-click on a grouped
shape or a placed image entered paged.draw's vector-graphic context, and Direct Selection
selected the whole group (F-29); just outside a corner the drag resized, and rotation was
reachable only from the top handle (F-30); a Hand-tool click ran the Selection click and
changed the selection (GT-5). The transform tools read the selection the tool was picked with
(GM-2). The drawing tools decided click versus drag in document points, so at low zoom a
click jitter drew a shape (R23: GT-1); the Type tool read a drag's release point off the page
under it (GT-3), and the transform tools began nothing on the pasteboard (GT-4).

## Decision

1. **A press decides by what it lands on.** A Selection or Direct Selection press off the
   current selection asks the engine what is under it. Once the drag passes the 4 px click
   threshold, it selects that item as a click would (the item, or its outermost group outside
   the active group) and moves the selection, in one gesture and one undo step. On empty
   space the drag draws the marquee. Cmd keeps the marquee (toggle-select). A drag released
   before the hit test answers is finished when the answer arrives.
2. **Double-click resolves by content.** Text puts the caret in the text, as before. A shape
   in a group the user has not entered selects that shape and enters the group. The next
   double-click, inside the group, reaches the shape's own context. A frame holding a placed
   image is content, not vector artwork: only the plugin that owns it by metadata (paged.image's
   raster context) may claim it. paged.draw's vector-graphic context claims the other
   path-bearing kinds by kind, as before.
3. **Direct Selection reaches the leaf.** A click selects the hit item itself, never its group,
   and leaves the active group as it is.
4. **A rotate band outside each corner.** A 24 px band outside each corner carries
   `data-handle="rotate"` and a rotate cursor. It begins at the edge of the corner's visible
   square and lies over the outer part of the corner's resize hit area. A drag there rotates
   the selection and keeps its size, as in InDesign and Illustrator. A drag on the square, or
   just inside it, still resizes. The top rotate handle stays.
5. **The Hand only pans.** A Hand click (or a click with Space held) selects nothing.
6. **Tool handlers hold a live editor.** The gesture spine activates each handler with a
   proxy that reads every member from the latest render's `PagedEditor`. A handler that holds
   it reads the current selection, camera and settings. This closes GM-2 for Rotate, Scale and
   Shear, and the same snapshot problem in every other handler that reads the selection (for
   example the Gradient tool).
7. **Drawing tools decide click versus drag in screen pixels (INV-6).** A release within
   `CLICK_DRAG_THRESHOLD_PX` of the press draws nothing, at any zoom. This applies to the
   Rectangle, Ellipse, Polygon, Line, Gradient and Type tools. A Type-tool drag resolves its
   release point against the page it started on, as the Rectangle tool does. A Rotate, Scale
   or Shear drag that starts on the pasteboard names its anchor on the page the selection
   sits on (pages laid out by `layoutPageRects`).

## Consequences

- One gesture moves an unselected item, which is the most frequent canvas gesture. The
  marquee needs a press on empty space or Cmd held.
- A placed image no longer opens vector editing. Until paged.image claims every placed photo
  (it does not yet see File ▸ Place frames, a separate open row), a double-click on such a
  frame leaves it selected.
- Alt-drag duplication of an unselected group now reaches the engine and stops there
  (GF-2), so the gesture matrix marks those two cells `known: GF-2` instead of F-26.
- The rotate band costs a few pixels of marquee start area around a selected item's corners,
  as it does in InDesign.

## Amendment 2026-11-13

[ADR 1201](1201-interaction-decisions.md), D-01, changes the modifiers and the marquee:
Shift-click toggles an item's membership and Cmd stays a toggle alias; a marquee drawn left to
right takes what it fully contains, right to left what it touches, scoped to the active group,
and it starts on the pasteboard too. D-05 changes decision 2 for image frames: a double-click
enters content position first, and "Edit image" enters paged.image (the note on ADR 282). Until
those tasks land the body describes the code.

## Amendment 2026-11-14: the selection model shipped (IC6)

What D-01, D-08 and D-15 of [ADR 1201](1201-interaction-decisions.md) decided is built (plan task
IC6; [ADR 1210](1210-the-interaction-coordinator.md) holds the coordinator it runs on):

- **Shift-click toggles** an item in or out of the selection; Cmd (Ctrl) does the same. A Shift
  marquee adds what it takes; a Cmd marquee toggles.
- **The marquee is directional**: drawn left to right it takes what it wholly contains, right to
  left what it touches; the overlay draws the first solid and the second dashed
  (`data-marquee-mode`). It starts on the pasteboard as well (measured from the nearest page), and
  its rectangle may cross the spread's pages (protocol 79, engine ADR 1011, amendment 1).
- **One group rule** for a click, a marquee, the context menu and the object picker: at the top
  level the outermost group, inside an entered group its members, with Direct Selection the
  leaves (the marquee's `scope`).
- **Hover preselection** (`overlays/hover-preselect.tsx`): with a Selection tool in hand and no
  press under way, the item a click would select is outlined, thinner and lighter than the
  selection, with its type named beside it (`UXI-OVR-006`, `UXI-OVR-009`); hovering selects
  nothing.
- **The objects under the pointer** can be reached on purpose (`UXI-HIT-006`): the context menu's
  Select ▸ submenu lists them, topmost first, and the command Select next object below
  (`paged.edit.selectBelow`, in the command palette) cycles down from the selection at the pointer
  and wraps. The default click keeps the topmost.
- **The context menu promotes to the group** as a click does.
- **A locked item says so by shape** (D-08, `UXI-OVR-008`): a dashed outline, a padlock at its
  corner, hollow handles with the not-allowed cursor; the hover label adds "locked". It stays
  selectable and does not move (ADR 251).
- **One path**: the legacy pointer path and its `?debug=legacy-pointer` switch are gone
  (`UXI-MIG-002`); the inventory's guard finds no event class with two owners.

Tests: `tests/e2e/uxi-selection.spec.ts` (`UXI-T03` ×3, `UXI-T04`, `UXI-T13`, `UXI-T29` ×2, hover,
the picker and the cycle command).

## Amendment 2026-12-29: what a press takes, and handles that leave room

[ADR 1260](1260-live-selection-geometry-and-handle-rules.md) changes three things here:

- **Decision 1.** A line, or anything thinner than 8 screen px, is taken 4 px beside its middle. An
  item on the pasteboard is taken as one on a page is. A drag from a locked item that is not
  selected draws a marquee; from a selected one it says "Locked".
- **Decision 4.** On a small object the handles stand outside the box, and the rotate bands with
  them. A click on a handle or the rotate knob keeps the selection.
- **While a press runs** the frame, the handles and the numbers go with the object.
