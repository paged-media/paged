# ADR 1560 — Pictures are traced by an operation

- **Status:** Accepted 2026-12-30.
- **Scope:** the crate `paged-trace`, `paged_wire::trace_ops`, `paged-canvas`
  `model/vector_ops/recipes/{trace, older_symbols}.rs`, `paged_geom::kurbo_kernel`, and paged.draw's Image
  Trace. Extends ADR 1551 (stored records) and ADR 1558.

## Context

The tracing kernel was a crate of paged.draw behind the module's wasm. What to read of a picture, what the
frame shows of it, how the paths lie on the page, the swatches, and what a trace remembers were TypeScript.
A script, a job or the command line could not trace a picture.

## Decision

1. **`traceImage`** takes the frame of a picture and settings: a preset, and options over it. It reads the
   picture at the size the budget allows for what the frame shows, leaves out what the frame hides, and
   puts the paths over it: a group when there are several. One undo step.
2. **A second trace takes the place of the first,** with the settings of the first where none are given.
   `copy` keeps the first. A trace edited by hand is not replaced unless `replaceEdited` says so: each path
   keeps the digest of what was made, so moved points, other colours and deleted paths are found.
3. **`setTraceLive`** says whether a trace follows its picture. The engine finds a trace that is behind; a
   surface decides when to trace again.
4. **The lookups `imageTraces` and `tracePlan`** answer the traces there are, with what was edited, and what
   tracing would read. A surface with a worker traces there with the same kernel, from the plan, and hands
   the paths in as `traced`. The operation refuses them when the picture or its place in the frame changed
   meanwhile (`of`).
5. **The kernel is linked into the engine,** in every surface: tracing cannot be interrupted and takes
   from a third of a second to most of a minute, which a surface without workers accepts.
6. **`convertSymbols`** makes symbols of the engine (ADR 1039) out of the library an older Draw kept in the
   document. It belongs here because it is the last reader of that library.
7. **One polyline decimation.** `paged_geom::kurbo_kernel::rdp_kept` serves the freehand fit, the reduction
   of outlines and the centre lines of the tracer.

## Consequences

- The stored records of a trace are as before, and a document of an older version opens as it did. A trace
  made before digests were kept cannot be judged, and is treated as edited.
- Colours are made as swatches by their value, and a swatch that is there is used again.
- A group that holds other artwork too is not dissolved when a picture is traced again.
- The wasm of the engine grows by the kernel. `tooling/ci/engine-wasm-sizes.json` has the sizes.
