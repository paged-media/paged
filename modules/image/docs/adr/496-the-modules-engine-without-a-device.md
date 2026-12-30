# ADR 496 — The module's engine is a crate, and it builds without a GPU device

- **Status:** Accepted 2026-12-30. Amends the crate list of [architecture.md](../architecture.md); applies
  [ADR 465](465-cpu-twins-for-region-filters.md), [469](469-patchmatch-retouching.md) and
  [480](480-tiles-past-the-device-and-the-cpu-fold.md) to hosts that never have a device; builds on engine ADR
  1015 and [PM-0015](../../../../docs/adr/PM-0015-data-and-actions-are-platform-layers.md).
- **Scope:** `image-engine` (new), `image-js`, `image-gpu`, `image-pipeline`, `image-graph`,
  `glue/src/actions.ts`, `glue/src/action-engine.ts`. The native half is engine ADR 1570.

## Context

The module's logic (ingest, the layer stack, selection, strokes, save-back) lived in `image-js`, the
crate that is compiled to the wasm the editor loads. Nothing else could use it: a script, a job, the
command line and MCP had no image actions, and `paged data apply` could not run the actions an asset
column sends its pictures through. The actions themselves (`info`, `convert`, `crop`, `resize`, `fit`,
`adjust`, `greyscale`, `sharpen`) were TypeScript over the wasm's doors.

A native host cannot take the module as it was. `image-gpu` depends on `wgpu`, whose Metal, Vulkan and GL
backends would be linked into every `paged` binary, the static musl one included, and whose device would
make a result depend on the computer it was computed on.

## Decision

1. **`image-engine` is the module's engine.** Everything of `image-js` that is not a wasm door moved
   there, unchanged. `image-js` keeps the `wasm-bindgen` doors and re-exports the engine, so it stays the
   only `cdylib`.
2. **The device is a feature.** `image-gpu`, `image-pipeline`, `image-graph` and `image-engine` have the
   feature `device`, on by default. Without it `image-gpu` has no `wgpu`: its types stay, and
   `GpuContext` and `Resident` cannot be constructed (`image-gpu/src/absent.rs`). The code that takes
   `Option<&GpuContext>` compiles as it is and always sees `None`, so it goes the way that ships for a
   browser without WebGPU: the twins of ADR 465, 469 and 480. Nothing is written twice and nothing is
   selected at run time.

   The other way, `wgpu` compiled without backends, was refused: it keeps `wgpu-core` and `naga` in the
   binary for a device that can never exist. Splitting every file into a half with and a half without a
   device was refused as well: the halves share their functions down to the kernel call.
3. **The actions are Rust, once** (`image-engine/src/actions.rs`): the nine `paged_action::Action`s with
   the ids, defaults, checks and words they had. They always run on the CPU steps (decode,
   `paged-resample`, the shipped chain, encode), in the editor too, so the same picture gives the same
   file everywhere. The bundle keeps the registration and the one thing the engine cannot do, the call
   of a model for `remove-background`; the crop to the subject and the matte are the engine's
   (`cut_out`).
4. **What the bundle declares before its engine is up is generated** from the same list
   (`glue/src/generated/actions.json`).

## Consequences

- `glue/test/action-results.spec.ts` runs the chains the Rust test ran natively and compares key and
  bytes (`glue/test/fixtures/action-results.json`), so a difference between the wasm and a native build
  is a failing test, not a surprise in a merge.
- A native host refuses `remove-background`: it has no model service. The words are the editor's when no
  model is installed.
- `cargo tree -p paged-cli` contains no `wgpu`; image CI checks `image-engine` built without `device`.
- `-p image-engine` is where the module's tests now are; `image-js` has none of its own.
