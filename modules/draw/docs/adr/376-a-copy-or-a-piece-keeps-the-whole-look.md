# ADR 376 — A copy or a piece keeps the whole look

- **Status:** Accepted 2026-12-23.
- **Scope:** `packages/draw-bundle/src/commands/complete-copy.ts`, `repeat.ts`, `pattern.ts`, `knife.ts`,
  `path-tools.ts` (Path Eraser), `shape-build.ts`. Uses engine ADRs 1506 and 1507.

## Context

Repeat and Pattern built their copies as new paths with the source's fill, stroke and weight. An item with
two fills at 90% came back with one at 100%. The Knife and Shape Builder built their pieces the same way,
and a text frame in the selection was left out without a word.

## Decision

1. **A copy is the engine's `duplicateElements`**, put in its place by its transform. It keeps the graphic style
   it follows, and none of the source's part in a repeat, a symbol or a blend. A pattern's dimming
   multiplies the source's opacity.
2. **A piece is the engine's `splitPath`.** Shape Builder maps each face into the space of the input that is cut:
   it wrote them in the first input's space before.
3. **What cannot be part of the result stops the command before it writes anything**, and is named: text, a
   group, a clipping path. A pattern swatch holds plain fills and strokes, so saving one stops for a
   gradient, several fills or strokes, a picture, an effect or transparency.
4. **There is one way to build a field.** The two-batch fallback for an engine without `bindCreated` is gone: no
   such engine loads this module, and where it did run it left loose, unlinked tiles.

## Consequences

- The copies of an item in a group are grouped inside that group.
- A copy's own path is the source's path: where it stands is in its transform. Code that reads
  `elementGeometry` bounds applies `itemTransform`, as for every other item.
