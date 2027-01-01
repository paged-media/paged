# ADR 1583 — The page tree and the list of stories say what a panel lists

- **Status:** Accepted 2027-01-01.
- **Scope:** `SceneTreeNode` and `StorySummary` (`paged-canvas`), the editor's Layers panel and
  object tree, paged.data's reader of its text variables. Extends the plugin metadata on the tree
  (C-65) and the story's frames and pages (ADR 1390).

## Context

The Layers panel needs each object's layer, name, lock, visibility and whether an effect is on it.
The tree did not say them, so the panel read every property of every object again after an insertion,
a removal, an undo or a redo. paged.data needs the stories its text variables are shown in, and read
the whole text of every story for it. In the 134-page showcase document one inserted frame cost
4,879 requests, 3,126 property reads and 1,091 story reads among them, and everything asked behind
them waited.

## Decision

1. **The tree says it of each item:** `layerId`, `name`, `locked`, `hidden` and `effects`. Each is
   absent where there is nothing to say. `locked` and `hidden` are the item's own, not its layer's. A
   group has no layer, lock or visibility of its own; its members have.
2. **`effects` is one answer, not a list:** an opacity below 100, a blend mode of the object or of
   its content, a shadow, or any other effect that is on, a gradient feather included.
3. **A story's row names the text variables its text shows**, its tables' cells included, each once
   (`textVariables`).
4. **A panel that lists many objects reads the list.** What a row needs is added to the list, not
   read per row.

The fields are additive: the protocol number stays.

## Consequences

- After any edit the Layers panel and the object tree read the tree once and no object's properties.
  The editor no longer works out which objects an edit can have changed.
- A symbol instance is listed on its own layer. Its property read does not say the layer, so the
  panel listed it on the backmost one.
- paged.data reads the list of stories once. A variable shown only in a table's cell is found too.
- The tree and the property read answer from the same model fields, in two places.
  `tests/it/tree_item_facts.rs` holds them together for each kind of item.
