# ADR 1518 — A gesture says where its targets are, keeps a box in order, and a thin item can be hit

- **Status:** Accepted 2026-12-29.
- **Scope:** no protocol change: `ElementGeometryItem` and the messages are as they were.
  `paged-canvas` (`gesture_live.rs`, `gesture_resize.rs`, `hit_reach.rs`), `paged-canvas-wasm`
  (`presentFrame` tells the model the view's scale). Builds on ADR 125 (snapping), ADR 193
  (Alt-drag) and ADR 1302 (a resize carries the path into its new box).

## Context

- While a gesture ran, only the engine knew where the dragged items were. A host that drew a frame
  and handles around them had the committed box until the release, or had to repeat the engine's
  arithmetic, snapping included.
- After an Alt-drag the originals stayed selected, so the next edit went to them and not to the
  copies the user had just placed.
- A handle dragged past the opposite one wrote bounds with the bottom above the top. The item drew,
  but everything that read its box got a negative size.
- A horizontal or vertical line has a box without height or width. A click hit it on the exact point
  only, and its resize divided by a side of zero, so its ends could not be moved.

## Decision

1. **The preview is asked, not repeated.** `CanvasModel::gesture_geometry` answers with the place of
   every target in the running preview: one item per target in the order the gesture was given them,
   a group as a group. While an Alt-drag previews its copy a target answers with the copy's place,
   under its own id. The answer is empty when no gesture runs.
2. **An Alt-drag's commit selects the copies**, in the targets' order (ADR 193, amendment 3). A
   target without a copy of its own, a member of a copied group, is left out. A move keeps the
   selection.
3. **A box always runs from its top and left to its bottom and right.** Past the opposite side the
   box continues on the other side of it: a path and a group's members come out mirrored, a frame's
   content is laid out in the box again and keeps its reading. This holds for the preview and the
   commit, for each of the eight handles, with Shift and Alt, for turned frames, groups and several
   items. A side that had a length keeps at least 0.1 pt.
4. **A line's end goes where it is dragged.** An axis without length moves by the drag instead of
   being scaled.
5. **An item thinner than 8 screen px is hit 4 px to either side of its middle**, at any zoom.
   Everything thicker is hit as it is drawn. A press tells the engine the view's scale, and so does
   every frame that is presented, on the GPU and on the CPU. A reader without a view (a script, a
   server) has no scale and gets exact hits.
6. **The pasteboard is hit from a page.** The hit test runs over the spread, so a host asks on the
   nearest page with the pointer in that page's space, outside its bounds.

## Consequences

- A host reads one source for the frame, the handles and the numbers of a gesture (editor ADR 1260).
- Tests: `tests/it/gesture_geometry.rs` (all handles, modifiers and selections as properties),
  `tests/it/hit_reach.rs`.
