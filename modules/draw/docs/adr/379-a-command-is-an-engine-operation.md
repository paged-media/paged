# ADR 379 — A command that changes the document is an engine operation

- **Status:** Accepted 2026-12-30.
- **Scope:** `packages/draw-bundle/src/commands/`, `handlers/`, `platform/shared/vector-geometry`,
  `platform/shared/vector-tools`. Uses engine ADR 1550. Applies PM-0026.

## Context

The commands read the document in TypeScript, worked the result out and sent a batch. Only the
editor could run them. The same rules, such as which face of a cut belongs to which path, would
have had to be written again for the command line, scripts, MCP and jobs.

## Decision

1. **The operation is the engine's.** A command names the items, passes what the gesture or the panel
   set, and sends one operation. It reads no geometry to decide what the document becomes, and it
   sends no batch of its own.
2. **This module keeps what needs a screen:** gestures and their previews, handles, panels, what is
   selected afterwards, and the words of a refusal in the user's language.
3. **A preview asks the engine.** The lookup `outlines` answers what an operation would draw. There
   is no second copy of the geometry for a preview.
4. **What a command answers stays**, except as listed here.

[`../engine-operations.md`](../engine-operations.md) lists every command with the operation it
sends or the reason it stays in the editor.

## Changes a user can see

- Pieces of the Knife, the Path Eraser and a released compound path keep the item's effects, every
  stroke and its place in the stacking order.
- Join works on paths with different transforms. An oval takes part in the Shape Builder and in the
  command `shapeBuild`.
- The Shape Builder takes every region a drag passes, also between two samples of a fast one.
- Release Compound Path on several paths, and Make Compound Path with an open path in it, are one
  undo step each.
- The Knife is one undo step and says why nothing was cut.

## Results of commands that changed

- `joinScrub` answers `close` or `join`; it told `gap` and `crossing` apart before.
- `pathErase` answers `inserted` and `removed`, without `erased`.
