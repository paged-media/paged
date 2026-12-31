# ADR 1556 — Distorting paths is an engine operation

- **Status:** Accepted 2026-12-30.
- **Scope:** `paged_wire::paint_ops`, `paged-canvas` `model/vector_ops/distort.rs`,
  `paged_vector_ops::distort`, and paged.draw's liquify and puppet warp tools. Uses `paged-warp`.

## Context

The seven Liquify tools and Puppet Warp ran `paged-warp`'s kernels in the draw module's own wasm, from
TypeScript that chose the paths, fed the kernels, fitted the result again and wrote it.

## Decision

1. **`liquifyPaths`** takes the kind of brush, its settings and the points it went over, with a strength
   for each. It changes the items named, or every path under the brush. Points are divided until the brush
   can bend them, and what the brush touched is fitted again; what it did not touch keeps its points.
2. **`puppetWarp`** takes pins: a point that is held, moved with `to`, or turned with `angle`, and how many
   pins to add by itself. Several paths bend as one piece. `rest` gives the paths as they were when the
   gesture began, so a tool can write at every release without adding up errors. `density` is how fine the
   mesh is, the same three the tool previews with.
3. Both are refused with a sentence when they would change nothing.
4. **The kernels stay `paged-warp`'s.** The draw module's wasm keeps them for the picture under the
   pointer, which is drawn on every move; the engine fits and writes the result.

## Consequences

- Every point of a stroke given as data counts. The TypeScript command used the first and the last one and
  skipped the rest.
- The curve fitting of the TypeScript is gone; the engine's simplifier does it. On a nearly straight run
  that simplifier could answer a curve that passed the end of the run and came back, for Simplify Path too;
  such a run is now fitted in halves.
- A pin off the artwork holds the nearest point of it; the TypeScript left it out. No automatic pins means
  none: the kernel used to hold the middle all the same.
