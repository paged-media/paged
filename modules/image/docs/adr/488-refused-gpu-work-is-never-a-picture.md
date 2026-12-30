# ADR 488 — GPU work the device refuses is never a picture, and every shader compiles in a real browser

- **Status:** Accepted 2026-12-23.
- **Scope:** `image-gpu/src/device.rs` (`GpuContext::validated`), `image-gpu/src/lib.rs`
  (`GpuError::Invalid`), `image-engine/src/layers.rs` (the fold), `image-js/src/lib.rs`
  (`kernel_sources`), `glue/browser/` (`bun run test:browser`), `.github/workflows/image-ci.yml`;
  and `style.colorize` in the engine crate `paged-kernels`. Amends
  [ADR 450](450-gpu-only-kernels.md) and [ADR 480](480-tiles-past-the-device-and-the-cpu-fold.md).

## Context

`style.colorize` mixed `*` and `^` without parentheses. WGSL does not allow that. naga, which the
native tests validate and run with, accepts it; Chrome refuses it. In WebGPU a refused shader is
not an error where it is used: the pipeline is invalid, the commands that name it are invalid, the
submit does nothing and the readback is zeros. So in Chrome a layer with a drop shadow, a glow, an
overlay, a stroke or a satin effect turned the whole composite transparent, and that composite was
shown, committed and exported, while every native GPU test passed.

## Decision

1. **A fold is a picture only when the device accepted all of it.** `GpuContext::validated` runs
   the work inside a validation error scope and answers `GpuError::Invalid` when anything in it was
   refused. The layer fold and the ink fold both run inside it.
2. **What the device refuses, the CPU folds** (the path of ADR 480). The fold's caches are dropped
   first, since they were filled by the refused work. When the CPU cannot do it either, the fold
   fails with both reasons and the picture stays as it was.
3. **Every kernel is compiled by a real browser.** `kernel_sources` lists the assembled WGSL of the
   shipped wasm, and `bun run test:browser` gives each one to Chrome and fails on any compile
   error. It first gives Chrome a shader that must be refused, so a browser that accepts anything
   fails too. It then draws the 67 layer-style documents of `image-conformance/fixtures` and
   compares each with Photoshop's own render. `image-ci` runs it on software WebGPU; on a Mac it
   uses the GPU.

## Consequences

- One error scope for each fold. No work is added for each pass.
- The styles are slower, not wrong, on a browser that refuses a shader the test's browser takes.
- Other GPU work (an adjustment preview, a filter on its own) is not inside the guard. The compile
  test is what protects it.
