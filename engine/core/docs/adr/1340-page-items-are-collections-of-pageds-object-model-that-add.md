# ADR 1340 — Page items, groups, layers, masters, swatches and styles are collections of paged's object model that add

- **Status:** Accepted 2026-12-07.
- **Scope:** Phase 2B, core track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md): `paged-script`
  (`object_model.rs`: `Collection.add`, the kinds' collections, `Arg::{Objects, Change,
  About}`; `object_model.js`: `add`, `itemByRange`, a reference row written by id),
  `paged-introspect` (the derived rows `frame.spread`, `frame.group`), `paged-canvas`
  (`model/object_rows.rs`: those rows, a group answering the frame rows from its first
  member), `docs/reference/object-model.json`, plugin-sdk's `host.model` (extensions ADR
  1112). Builds on [ADR 1322](1322-pageds-object-model-references-collections-every-item-units.md).

## Context

ADR 1322 gave paged's object model a document's pages, spreads, stories and `frames`, a
page's and a group's `frames`, and methods that insert a text frame, a graphic frame or an
oval on a page. A script could not list a page's rectangles, add a polygon, a line, a group, a
layer, a swatch, a style, a page or a master as an object of the model, take a range of a
collection, or ask an item for the spread it is on or the group that holds it. InDesign's
scripts do all of that (the census, ADR 1321: `add` is the third most used member), and
PM-0022 §2 has the adapter map onto paged's model, never implement it.

## Decision

1. **The kinds are collections.** A page, a spread, the document, a layer, a master and a
   group have `textFrames`, `rectangles`, `ovals`, `polygons`, `graphicLines` and `groups`:
   their own items of the kind, by selector (`{self} > rectangle`; a spread's pages' and its
   pasteboard's; the document's spreads'). A page, a master and a group also have
   `allFrames` (group members included).
2. **A collection says how it adds.** `Collection.add` names the kind it creates and the
   `paged.*` function that creates it (`insertTextFrame`, `insertFrame`, `insertOval`,
   `insertPath`, `insertLine`, `createGroup`, `layerInsert`, `createSwatch`, the three
   `create…Style`, `insertPage`, `createMaster`). `add(properties)` calls it with what it
   takes at creation (an item's `frameBounds` in the script's units and origin, a layer's
   `layerName`, a swatch's space and value, a style's name, a page's `after`, a master's
   name and size) and writes every other property to the new object as one batch. A
   spread's, the document's and a layer's items go on their first page (a layer's on the
   layer); a collection that makes nothing throws. `object-model.json` describes `add`;
   plugin-sdk's `ModelCollection.add` is one run of it.
3. **`itemByRange(from, to)`** keeps the items from one to the other, both included, each an
   index (from the end when negative), a name or an object.
4. **What an item is part of.** The derived rows `frame.spread` (the spread an item is on,
   the pasteboard included) and `frame.group` (the group that holds it, null at the top
   level); a group answers the frame rows (`page`, `spread`) from its first member.
5. **A reference row is written with the object's id** (`Layer/u1`, `ObjectStyle/u4`), as it
   reads: an object, or its address as text, loses the row's address prefix.
6. Methods: a master's `delete` (`paged.deleteMaster`), a page's `overrideMasterItems(items,
   emptyText)`.

## Evidence

- `crates/paged-script/tests/it/object_model_items.rs`: every kind added with properties and
  counted on its owners; a duplicate and a delete; a group holding its members and moving
  them; layers, swatches, styles, pages and masters added; ranges by index, name and object;
  `every_page_item_kind_is_a_collection_that_adds`, `a_range_runs_from_one_item_to_another`.
- `crates/paged-canvas/tests/it/virtual_paths.rs`: the derived rows read what the geometry
  reports.
- plugin-sdk `test/model-parity.spec.ts`: the same adds, ranges and group moves through a
  script and `host.model`, the same reads and digest.

## Consequences

- A new creating function becomes a collection's `add` by naming it in `KINDS`; the plug-in
  table and types follow from `object-model.json`.
- `doc.frames` keeps ADR 1322's meaning (every item on the spreads); a page's `frames` is its
  top level, `allFrames` everything.
