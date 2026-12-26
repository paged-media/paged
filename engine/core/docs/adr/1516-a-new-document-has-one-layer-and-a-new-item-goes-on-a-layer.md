# ADR 1516 — A new document has one layer, and a new item goes on a layer

- **Status:** Accepted 2026-12-25.
- **Scope:** no protocol change. `paged-canvas` (`blank.rs`), `paged-mutate`
  (`apply/new_item_layer.rs`; `InsertNode`, `InsertSnippet`, `PlaceSymbolInstance`,
  `ReleaseAnchoredFrame`).

## Context

A new document had no layer, so its Layers panel was empty, and every item made in Paged was on
no layer, in documents that have layers too. The engine draws such an item in front of every
layer. IDML has no such place: InDesign puts an item without `ItemLayer` on the first layer, the
backmost, so an exported document could stack differently from the one on screen.

## Decision

1. **A new document has one layer, "Layer 1"**: visible, printable, not locked, as in InDesign.
   Its id is not one InDesign writes, so an item copied to another document never lands on a layer
   that only shares the id. The name is document data and is the same in every language.
2. **A new item goes on the frontmost layer that draws, prints and is not locked**, the layer's
   parents counted. This holds for a drawn or placed item, a symbol instance, a released anchored
   object, and a pasted item whose own layer the document lacks. When no layer is open the item is
   on none, as before.
3. **An item made inside a group takes the group's layer.**
4. **A new item joins the items in front of every layer when its spread holds any.** Otherwise it
   would land behind them. Documents made before this decision keep stacking as they did.
5. An undone removal puts the item back on the layer it had (`NodeSpec::Captured`).

## Consequences

- Items drawn in a new document are listed under Layer 1 and keep their stacking in IDML.
- There is still no active layer: which layer takes new items follows from the layers' order and
  switches. Choosing one in the Layers panel would be a later decision.
- Files are not rewritten on open: a document without layers stays without.
