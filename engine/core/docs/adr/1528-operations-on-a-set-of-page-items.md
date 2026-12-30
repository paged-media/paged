# ADR 1528 — Operations on a set of page items

- **Status:** Accepted 2026-12-29.
- **Scope:** `paged_wire::item_ops`, `paged-canvas` `model/item_ops.rs`, `paged-script`
  `item_ops.rs`, the editor's Align, Transform, Arrange, Delete and nudge. Applies PM-0026;
  extends ADR 1341 (`paged.transformItem`) and 1397 (composites lowered when they apply).

## Context

Aligning, distributing, transforming, restacking and deleting several objects was worked out in the
editor: it read each object's geometry, computed new transforms in TypeScript and sent a batch of
single-item writes. A script, the command line, MCP and a job could write one item's transform, and
nothing else; whoever needed more wrote the same arithmetic again. Three copies of the alignment
existed, with three answers for a turned frame and for a group inside a turned group.

## Decision

1. **Five mutations** on a list of items: `alignItems`, `transformItems`, `resizeItems`,
   `arrangeItems`, `deleteItems`, with the script functions of the same names. Every surface that
   sends a mutation has them.
2. **They say what is wanted, not where things end up.** The engine reads the items when the
   operation applies, so inside a batch each one sees what the steps before it left. They lower to
   the operations a single item takes, in one batch: one undo step, the same locks, the same
   permissions.
3. **One that changes nothing leaves no undo step** and no trace in the document's state. Its reply
   has an empty `changedIds`, so a caller can tell.
4. **All of them work in the spread's coordinates, on the box an item shows**: a turned frame by
   its upright box, a group by its members' outlines.
5. **An item that another named item holds is left to it.** A group carries its members; a frame
   carries what is pasted into it and the artwork of its opacity mask. Writing a frame's transform
   alone (`moveFrame`, `frameTransform`) still leaves those where they are.
6. **`transformItems` transforms the items as one**, about a point of the box around them, or with
   `each` every item about its own. `random` draws each item's part of the scale, turn and move
   from a seed. `paged.transformItem` is this operation for one item.
7. **`arrangeItems` keeps the items' order among themselves**, each in its own list (spread, group
   or container). An item already at the end it is sent to stays, and so do those right behind it.
8. **`deleteItems` removes leaf by leaf**, so a group goes with its last member and undo restores
   it whole. A deleted text frame's story stays in the document, as with `deleteFrame`.
9. **An item that is no page item of the document is refused by name**, and nothing changes. On a
   master spread the operations go through `onMaster`.
10. **What `alignItems` would move is a lookup**, `alignMoves`: the items and how far, for a panel to
    show before it is done. It is empty when the operation would be refused.
11. The operations and the lookup are additive and ride protocol 93.

## Consequences

- The editor keeps the dialogs and the choice of what to act on, and none of the arithmetic. The
  Align panel's "N objects will move" is the lookup.
- `alignItems` with one item does nothing unless it is aligned to a page, its margins or a spread,
  as the panel always did.
