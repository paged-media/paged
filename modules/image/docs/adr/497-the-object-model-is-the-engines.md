# ADR 497 — The object model is the engine's, and every write composes the picture

- **Status:** Accepted 2026-12-30. Supersedes the field-level manifest codec of
  [ADR 462](462-sessions-persist-in-parts.md)'s object model and its `pending` writes; amends the canvas
  operations of [ADR 482](482-smart-objects-in-full.md);
  builds on [ADR 480](480-tiles-past-the-device-and-the-cpu-fold.md), [491](491-a-revision-stays-while-something-names-it.md)
  and [496](496-the-modules-engine-without-a-device.md).
- **Scope:** `image-engine/src/object`, `image-engine/src/layers/twins.rs`, `image-js` (`object_doors.rs`),
  `glue/src/object-model`, `glue/src/object-engine.ts`. The native half is engine ADR 1571.

## Context

`host.objects` reads and writes the layers of every placed picture by address: a layer's opacity, a mask, an
adjustment's parameters, a crop, a filter on a region. The code behind it was TypeScript that edited the stored
layer manifest field by field (`pgil.ts`, a second reader and writer of the engine's format) and did a few
canvas operations itself (`canvas-ops.ts`). It could not compose a picture: a stack that was more than one plain
layer was stored `pending`, and the frame kept its old picture until somebody opened it in the editor. A data
column that set an adjustment on two hundred pictures left two hundred old pictures. And nothing but the bundle
could use any of it.

## Decision

1. **The object model is `image_engine::object`.** `Frame::open` takes a picture, the frame's label and a way to
   read the document's parts; `list` and `read` answer the kinds' paths; `plan` carries out a list of operations
   on a copy of the layers with the engine's own operations and answers what the document has to store: the new
   parts, the picture, the label, the ids of what was made. The typed commands that name what they change
   (`addLayer`, `cropImage`, `applyAdjustment`, …) are a function from arguments to operations
   (`object::commands`). The bundle reaches all of it through the wasm and keeps what is the editor's: finding the
   frames, the cache, one engine batch per write, the selection of the open session. `pgil.ts` and `canvas-ops.ts`
   are gone; the layer manifest has one reader and one writer.
2. **Every write composes the picture, on the CPU.** The CPU fold (ADR 480) covers the stack; what it lacked was
   the direct adjustments (Gradient Map, Selective Color, Color Lookup) and the generators of fill layers. The
   native build has them from the scalar twins the conformance tests hold the kernels to
   (`layers/twins.rs`). `pending` is no longer written; documents that have it still open, and the editor
   finishes them.
3. **The browser build does not carry those twins.** It asks for a device once when a stack needs one, and
   refuses when there is none. A browser has a device in practice, and the wasm stays its size.
4. **What cannot be composed is refused, with the reason, and nothing is written**: a Develop layer or a layer in
   Dissolve without a device; a smart object with smart filters, which only the open session runs. A document
   never shows one thing and stores another.
5. **A stored revision goes on from the one before**: `revision` counts the writes to the frame even when its
   picture was replaced from outside in between, and the layers are restored only while the frame shows the
   picture they composed (ADR 462).

## Consequences

- An adjustment, a new layer or a mask written by a script, a panel or a data column is in the frame's picture
  in the same undo step.
- Quarter turns, crops and canvas sizes work on a stack with a smart object: the engine draws it again. The
  headless commands refused it before.
- A 16-bit picture keeps its depth through the object model; a flat CMYK file keeps its inks; a PSD in its own
  RGB space keeps the space.
- A pixel source is bytes, base64 or a data URL. The address of a page item, which the summaries promised, never
  passed the registry's check and is no longer promised.
- `glue/test/fixtures/object-results.json` holds four writes with the picture and the label each gives. The engine's
  test writes it, the bundle's test and the native host's test are held to it byte for byte.
- The shipped wasm grows by about 0.26 MB to 9.34 MiB (its ceiling is 10); the bundle's TypeScript loses the codec
  and the canvas operations.
- `tests/fixtures/stored-layers.json` (a stack with every kind of layer, as stored) is now the engine's own golden of
  the format.

## Evidence

- `image-engine/tests/it/object.rs`: revisions, refusals, filters at both depths, canvas operations, smart
  objects, and every path the manifest declares, read and written.
- `image-engine/src/layers/twins.rs`: each direct adjustment, and each kind of fill, against the device within one
  level.
- `glue/test/object-model.spec.ts`, `test/headless/canvas-commands.spec.ts`, `test/template-fields.spec.ts`,
  `test/headless/native-document.spec.ts` (what a listener and the open session read after a write).
