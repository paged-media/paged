# ADR 360 — A bake or trace record names no id its own batch mints

- **Status:** Accepted 2026-10-20.
- **Scope:** `packages/draw-bundle/src/commands/appearance-bake.ts` (`bakeBatchFor`,
  `bakedLayersOf`, `AppearanceBakeRecord`), `packages/draw-bundle/src/commands/image-trace.ts`
  (`traceBatchFor`, `tracedRegionOf`, `ImageTraceRecord`)

## Context

Bake appearance and Image Trace each took two undo steps (findings DRW-5 and DRW-6, root R4).
Their first batch inserted paths; the second painted and grouped them and wrote a record into
the source's plugin metadata naming the new elements by id (`appearanceBake.layers`,
`imageTrace.regions`). Every op but the record could address the new paths by batch handle
(`bindCreated`, `"$h:"`). The record could not: an envelope is a JSON string, and the engine
treats a `$h:` inside text as content (`test/headless/minted.spec.ts`).

There were two ways to make it one batch:

1. The engine resolves batch handles inside metadata text. That makes a handle-shaped string in
   any text a reference, changes the C-15 rule that text is never rewritten, and changes the
   canvas wasm, so the wire and the contract move with it.
2. The record names no id that its own batch mints.

## Decision

The record names no minted id (option 2).

- Each derived layer of a bake already carries a marker naming its carrier
  (`appearanceLayer.of`), and the carrier exists before the batch. The layers of a baked carrier
  are the members of its group whose marker names it (`bakedLayersOf`), in group order, which
  is paint order. The record keeps the carrier's pre-bake paint (`restore`) and no list.
- Each traced region gets a marker naming the image it was traced from (`tracedRegion.of`). The
  trace record keeps what was traced and how, and no list.
- So the whole bake and the whole trace are one batch: insert and name, then paint, mark and
  group by handle. One undo step each.
- A record written before this ADR still lists its ids. `appearanceBakeOf` and `imageTraceOf`
  read the list, and release takes a listed layer that is still alive as a layer too. A new
  record is written without it.

The same rule holds for any later flow that records what it made: name it from the made thing
(a marker on it pointing at something that already exists), not from the record.

## Consequences

- DRW-5 and DRW-6 close: one undo step each, measured against the real engine
  (`test/headless/commands-recipes.spec.ts`, `appearance-bake.spec.ts`, `image-trace.spec.ts`,
  the perf budgets).
- No engine, wire or contract change.
- A re-bake (an edit of a baked stack) is release + bake: two undo steps, was three.
- Release reads the carrier's group and each member's envelope instead of a list. A layer moved
  out of the group by hand is no longer found by a new bake's release; a legacy record's listed
  layer still is.
- The appearance-bake InDesign recording was re-recorded on 2026-10-20 (the envelope lost its
  list; geometry, paint and grouping are unchanged).

## Related

- [ADR 354](354-multi-paint-bakes-to-a-group.md) — the group bake (amended)
- [ADR 357](357-image-trace-rust-lane.md) — Image Trace (amended)
- [ADR 356](356-live-constructs-are-recipes.md) — one-shot results as artwork

## Amendment 2026-12-18 — trace generations and shape keys

The Direct Layout brief (editor ADR 1248, study 24.10) asks for Trace as copy beside Replace,
and for Replace to say which hand edits it would discard. Both stay within this decision: the
marker on the made thing carries what is needed, the record lists nothing.

- A trace record has a `generation`, and each region's marker the same `gen`. A Re-trace
  (`traceGenerationOf`) replaces only the regions of the record's generation. Tracing an image
  that is already traced starts a new generation, so the earlier trace and its edits stay as
  ordinary artwork; one undo step still removes the new trace. A record and markers written
  before generations carry none, and still match each other.
- Each marker also keeps the region's shape key (anchor count, box and a hash of its anchors,
  page space; `trace-shape.ts`) and the swatch it was painted with. A region whose key or paint
  differs when read back was edited by hand (`trace-edits.ts`, read only when the Image trace
  panel asks before replacing). A region traced before the keys cannot be judged and is
  counted apart.
