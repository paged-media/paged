# ADR XXXX — The viewer session owns what it holds

- **Status:** Accepted 2026-12-25.
- **Scope:** `paged-sdk` (`ViewerSession`, `gpu_slots.rs`, `scene_cache.rs`, `shown.rs`),
  `paged-gpu` (`surface.rs`, `scene_size.rs`, `image_store::StoreOwner`), `paged-canvas-wasm`
  (`scene_cache.rs`), `@paged-media/viewer`. Extends ADR 1311 (the decoded-picture store) and
  ADR 1306 (what a page draws on screen) to the viewer.

## Context

A page may hold several viewers, load one document after another into each and dispose them. The
session kept more than it gave back: decoded pictures stayed in the store all viewers share, wgpu's
browser backend frees no GPU resource on drop, and the scene budget did not count pictures. It also
gave up too early: one failed device request ended the viewer, and a thumbnail's own device could
take the place of the canvas's.

## Decision

- **Pictures have an owner.** `StoreOwner` tags the decodes of one loaded document and evicts them
  when it is dropped: on the next successful load and with the session.
- **Pictures follow the zoom.** The viewer's scenes are keyed by page and picture octave, as the
  editor worker's are, and a readback decodes for its own scale.
- **A scene costs what it keeps alive.** Both scene caches budget through `SceneLedger`: encoded
  streams plus every distinct picture buffer, once. The scenes of the frame at hand always stay.
- **GPU resources are destroyed by name.** A replaced render target, a finished or abandoned
  readback and the device itself. A device lives until its presenter and its last readback are gone.
- **The canvas's presenter and the headless one are separate.** A readback uses the canvas's device
  while it works, else a headless one. A failed recovery hands the lost presenter back, so it can be
  tried again; a resize during a recovery is applied to the new device.
- **A page is on screen while its art is.** Culling uses the page's screen extent (ADR 1306).
- **A trap is fatal, once.** After a `WebAssembly.RuntimeError` the viewer emits one
  `ENGINE_FAILED`, rejects what was waiting on the session and never calls it again, `free`
  included.
- **The canvas's CSS size is not the surface's.** Presenting sets the canvas's `width` and `height`
  attributes. When those decide its CSS size, the viewer fixes that size as an inline style at the
  first bind; it draws nothing at a zero size.

## Consequences

- Disposing a viewer destroys its device, so the browser may clear the canvas; before, the last
  frame stayed until garbage collection.
- A page with pictures is built again when the zoom passes an octave.
- Add Noise and colour-adjustment effects still need the CPU lane, which the viewer does not carry;
  `load` reports them as `effect_unsupported` warnings.
