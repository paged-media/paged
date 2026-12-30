# ADR 1570 — The image module's actions run on every surface, and a data column's chain with them

- **Status:** Accepted 2026-12-30. Extends [ADR 1015](1015-paged-action-the-action-registry.md) and
  [ADR 1014](1014-bindings-live-in-labels-and-the-engine-applies-them.md); amends point 2 of
  [ADR 1521](1521-a-native-output-says-what-it-leaves-out.md). Applies data ADR 563 and image ADR 496.
- **Scope:** `paged-host` (`actions.rs`, `data/`), `paged-script` (`provide_actions`), `paged-action`
  (`Registry::caching`).

## Context

An asset column names pictures and may send each through a chain of actions before it is placed (data ADR
563): cropped, resized, turned grey. The editor did that. `paged data apply`, a merge and a publication
did not: at first they placed the file as it came without a word, then (ADR 1521) they left the frame alone
and said so. `paged.actions.list()` was empty in a script unless the script registered something itself.

## Decision

1. **The host offers the built-in modules' actions.** `paged_host::actions::builtin()` is the list, the
   image module's nine (image ADR 496). `App::new` gives it to `paged-script`, so `paged.actions` starts
   with it in every script, job, `run` and MCP call; a script's own registrations come on top and cannot
   take an id over.
2. **A column's chain runs where its picture is placed** (`data/`, `apply_image`): the same registry and
   the same cache key as the editor's (`hash(picture).hash(chain)`, media type by signature and then by
   name), the result placed as the frame's own picture with the binding's fit. The row of the report
   carries the key as `value.actions`. A chain sees only the built-in actions: an action a script
   registered lives in that script's session, and a document cannot count on it.
3. **What cannot run is named, and the frame keeps its picture.** `notHeadless` when this host lacks the
   step: an action only an extension offers, or `remove-background`, which needs a model. `failed` when a
   step refused the picture or its parameters, in the step's words. The file as it came is never placed
   in place of the acted one.
4. **The column registry keeps sixteen results**, not the registry's 256: enough for a logo that every
   record repeats, without holding a run's pictures in memory.

## Consequences

- The same column gives the same bytes in the editor and natively
  (`modules/image/glue/test/action-results.spec.ts`, `data_apply_runs_the_actions_of_an_asset_column`).
- The binary links the image module's engine without a device. No `wgpu` is in its tree, and CI holds it
  to that.
- A script that runs in the editor's worker still sees only what scripts registered there: the worker's
  engine is the canvas wasm, which does not carry the image module.
