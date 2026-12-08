# ADR 1322 — paged's object model: references, collections, every item, units, generated from the catalog

- **Status:** Accepted 2026-12-06; amended 2026-12-07 by
  [ADR 1345](1345-text-in-pageds-object-model-units-ranges-insertion-points.md) (the `text` kind,
  text in units, a frame's text written) and
  [ADR 1348](1348-tables-footnotes-and-anchored-frames-in-pageds-object-model.md) (tables, cells,
  footnotes, anchored frames); amendment 1 2026-12-06 (`paged.object`, plug-ins hold the
  model). Amended 2026-12-07 by [ADR 1327](1327-indesign-documents-are-pageds-own-objects.md):
  positions go through the item's transform (an IDML frame stores its bounds in its own
  coordinates; a rotated or skewed item's bounds are refused on write), and `paged.paragraphs`
  answers every paragraph of a style range (a `<Br />` inside one is `\n` in its run). Amended 2026-12-07 by
  [ADR 1340](1340-page-items-are-collections-of-pageds-object-model-that-add.md) (the kinds'
  collections, `add`, `itemByRange`), [ADR 1342](1342-the-document-has-rulers-units-origin-zero-point.md)
  (`spread` is the spread's top-left; the `spine` and `ruler` origins, the `ci`, `ag` and
  `ruler` units) and [ADR 1343](1343-a-label-under-any-key-is-plain-text.md) (labels under any
  key).
- **Scope:** `paged-script` (`object_model.rs`, `object_model.js`, `paged.paragraphs`;
  `docs/reference/object-model.json` and the `emit-object-model` example), `paged-introspect`
  (derived rows `frame.story`, `frame.page`, `frame.frameText`, `frame.overflows`,
  `story.frames`, `page.spread`, `page.name`; the row `frame.label`; `RefKind::{Story, Spread,
  Page}`), `paged-canvas` (`model/object_rows.rs`: the derived rows moved out of
  `virtual_set.rs`, a thread's frame ranges, an item's label; `model/content_span.rs`), `paged-mutate`
  (`apply/metadata_gate.rs`: the gate moved out of `layer.rs`, an item's plain label admitted),
  `docs/automation/scripting.md`. Phase 1, core track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md) (§2, "paged's own
  object model"); the object model [ADR 1320](1320-the-indesign-object-model-is-described-generated-and-measured.md)'s
  `object:` bindings name.

## Context

A `paged.*` script reached documents through some two hundred functions that take address
strings and answer JSON text: `JSON.parse(paged.pages())[0].selfId`, then
`paged.insertTextFrame(pageId, bounds)`, then `paged.set("textFrame:u1", "frameBounds",
[…])`. Everything a document can do is there, and nothing a script reads as an object: no
document to hold, no collection of a page's frames, no "every frame at once", no unit but the
point, and an address that silently means "the one document" (`Address::Doc` assumed one).

PM-0022 needs that object model as paged's own — the InDesign adapter maps InDesign's names
onto it, plugin-sdk will expose it — and needs it not to be a second implementation of the
functions: every member must reach the same code a function does. Some of what the InDesign
mapping needs paged lacked entirely: a frame's own share of its thread's text, whether it
overflows, its story, a story's frames, a page's spread and its displayed name, and a plain-text
label (paged's labels took only `x-paged:` keys with a JSON envelope).

## Decision

**1. The model is the catalog's.** A kind of object (`document`, `page`, `spread`, `master`,
`story`, `paragraph`, `frame`, `layer`, `swatch`, `style`, `section`, and every other object
kind of the catalog) names the catalog object kind whose rows are its properties
(`api_catalog().object_schemas`, `paged.schema(kind)`), the address kinds of those rows it
carries, its collections and its methods. A property is a row, read with `paged.get` and
written with `paged.set` by the row's path, spelled as the catalog spells it; a read-only row
refuses a write; a reference row (`story`, `page`, `spread`, `frames`, `basedOn`, …) reads as an
object of its kind. Collections are `paged.*` reads: a selector (`{self} > frame`), a typed
collection (`paged.collection("pages")`), a derived row listing ids (`story.frames`), or a
function (`paged.paragraphs`). Methods call `paged.*` functions with the object first
(`page.insertTextFrame(bounds)` is `paged.insertTextFrame(pageId, bounds)`). The table
(`object_model::KINDS`, `REFERENCES`, `UNITS`) is data; the script that interprets it
(`object_model.js`) is evaluated with each run as a strict block.

**2. A reference names its document.** An object is a document and an address, resolved on
every access: `isValid` is the document open and the address answering; a deleted item or a
closed document reads nothing. Each access selects its document for the one call it makes
(`paged.selectDocument`, ADR 1323), so the engine's single-model access is chosen per call
through the host and the wire address stays a document's own.

**3. Collections.** `length`, an index, `item(index | name)`, `itemByName`, `itemById`,
`where(selector | predicate)` (a selector's matches intersected with the items),
`toArray`, iteration, `map`, `forEach`, `filter`; read afresh on every access. A document has
its pages, spreads, masters, stories, frames (every page item on the spreads), layers,
swatches, paragraph, character and object styles and sections; a page its frames; a spread its
pages and frames; a story its paragraphs (text ranges) and frames; a group, a layer, a master
its frames.

**4. Every item, whole objects.** `everyItem()` reads a property of every item as an array,
calls a method on each, and writes a property to every item as one `paged.batch` of object ops
per document: all or nothing, in the run's one undo step. `properties` reads every row of an
object and writes an object of rows the same way.

**5. Units and origin.** Lengths (`length`, `bounds`, lists of lengths) are read and written in
the script's unit — `pt` (default), `mm`, `cm`, `in`, `pc`, `px` at a `dpi` (72 by default) —
and positions (the rows IDML keeps as `GeometricBounds`: `frameBounds`, `pageBounds`) relative
to the script's origin, the item's `page` (default) or its `spread`. `paged.units`,
`paged.origin`, `paged.dpi` set them for the run; a call names its own
(`get(path, { units, origin })`). A method argument that is bounds on a page follows them too.

**6. What the model adds to paged.** New rows of the catalog, read where every row is read:
`frame.story` (a text frame's story), `frame.page` (the page an item is on, null on the
pasteboard), `frame.frameText` (the text set in a frame: from its first line to the first line
of the next frame of its thread, or the story's end — its last line when overset; the range's
text as a story range reads it), `frame.overflows` (the thread's last frame of an overset
story), `story.frames` (the thread, head first), `page.spread`, `page.name` (the displayed
name, numbered by its section). And `paged.paragraphs(storyId)`: a story's paragraphs as
`storyRange` addresses, offsets counting characters as every story range does.

**7. A plain-text label.** `frame.label` is an item's own label: any text, kept as the item's
`Label` key-value pair — where IDML keeps a script label — so it round-trips through IDML and
reads InDesign's. It is written as `SetPluginMetadata` with the key `Label`; the gate admits
that key on a page item with plain text up to the metadata cap, refuses a `caller` (a plug-in
keeps its state under its own `x-paged:` key), and `labels[Label]` is refused so `label` is
its one path. The `x-paged:` keys keep their JSON envelope. A selector finds labelled items with
`[label.Label=…]`.

**8. One description.** `object_model::description()` is the model in a language-neutral form —
every kind with its properties (the catalog rows, marked `units`, `origin` and `object`), its
collections and methods, the documents API, the object and collection members, the units — the
committed `docs/reference/object-model.json` that plugin-sdk and the InDesign adapter read. It
is generated (`cargo run -p paged-script --example emit-object-model`), and a test fails while
it is stale.

## Evidence

- `crates/paged-script/tests/it/object_model.rs`: a reference carries its document across two
  open documents and closes with it; collections list, index, name, id, filter by selector and
  predicate, and iterate; properties read and write by the catalog's paths, refuse a read-only
  row and a value outside a row; `everyItem()` reads arrays and writes every item as one step,
  all or nothing; units and origin round-trip (in, mm, pc, px at a dpi, page and spread);
  methods call the functions; the thread, overflow and label members (the label survives an
  IDML save and reopen); inside one document the model is that document; the description is
  current; every collection's source, method's function and reference's kind exists.
- `crates/paged-script/tests/it/host_functions/objects.rs`: `paged.paragraphs`' ranges read
  their paragraphs.
- `crates/paged-canvas/tests/it/object_rows.rs`: a thread's frames partition its text (each
  range starts where the last ended; the whole story, or less when overset), each frame's text
  is its range's; pages and items know their spread, name, page and story; the label writes,
  reads, undoes, and is refused through `labels[Label]` and for a caller.
- `crates/paged-canvas/tests/it/virtual_paths.rs`: every derived row reads what its
  collection reports and is refused as read-only; the label row sets, reads back and undoes.

## Consequences

- The model grows with the catalog: a new row of an object kind is a property of its kind with
  no change here; a new collection or method is a row of `KINDS` calling an existing function.
- The bootstrap is evaluated with every run (a script the editor runs too); it is a strict block
  rather than a function, because compiling one function of its size costs some 300 KiB of
  native stack in a debug build.
- A story's `content`, and a story range's, are written in the range's own character space:
  the write maps the range onto the text operations' (UTF-8 bytes and a mark per paragraph break;
  `model/content_span.rs`), a range that starts at a paragraph's end starting at the next
  paragraph. Before, a write to a story of several paragraphs, or with a multi-byte character,
  kept characters of the old text (extensions ADR 332's row; fixed here, with
  `content_writes_replace_exactly_their_characters`).
- plugin-sdk's TypeScript side of the model is a later task; it reads `object-model.json`.

## Amendment 1 (2026-12-06): a reference's JSON is the object again; plug-ins hold the model

- **`paged.object(json)`.** An object's `toJSON()` is `{ document, address }` (a document's
  `{ document }`); `paged.object` takes that JSON (and an optional `kind`) and answers the object
  again, resolved on every access like any other, so a deleted item or a closed document reads
  nothing and `isValid` says so in a later run as in the run that made it. It is the model's own
  member, defined by `object_model.js` beside `paged.open` and described in
  `object-model.json` (`object.json`); like `paged.units` it is no bridge function, so the
  catalog does not list it.
- **Every item of nothing.** `everyItem()` on a collection with no items answered an array for a
  read but threw for `get(…)` and a method, which it took for a property; the kind's methods (and
  `get`, `set`) now answer an empty array.
- **Plug-ins** hold the model as `host.model` (extensions ADR 1112): every call is one `paged.*`
  script run that performs the call on the object `paged.object` makes, so `object_model.js` stays
  the one implementation; plugin-sdk's types are generated from `object-model.json`, and a
  conformance test compares the reads and the document digest of the same operations through a
  script and through `host.model`.
- Evidence: `crates/paged-script/tests/it/object_model.rs` —
  `a_reference_crosses_runs_as_its_json`,
  `inside_one_document_a_reference_s_json_is_the_object_again`, and the every-item test's empty
  collection.
