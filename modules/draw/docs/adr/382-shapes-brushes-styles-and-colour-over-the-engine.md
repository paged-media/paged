# ADR 382 — Shapes, brushes, distortion, symbols, styles and colour over the engine

- **Status:** Accepted 2026-12-30.
- **Scope:** `packages/draw-bundle/src/commands/{insert-shapes, star-flare, symbolism, recolor, rasterize,
  graphic-styles}.ts`, `handlers/{brush, liquify, puppet-warp, symbolism, star-flare}.ts`, the graphic
  styles and recolour panels, the kinds `appearance` and `graphicStyle`, and `crates/trace-js`. Uses engine
  ADRs 1555 to 1559; applies ADR 379. Replaces how ADRs 354, 361, 362, 363, 365, 367 and 374 are carried
  out, not what they decide for the user.

## Decision

1. **Each command and each finished gesture sends one engine operation.** A tool keeps the pointer's line,
   the pen's pressure and its cursor. Its preview is what the engine would draw, asked from the engine.
2. **Liquify and Puppet Warp keep a live kernel for the pointer.** The preview runs `paged-warp` in the
   module's wasm at every move, the crate the engine's operations use. Letting go sends the stroke, not the
   bent path.
3. **The module keeps no graphic style library and no stack of paints.** The panel and the object kinds
   read the lookups `graphicStyles` and `appearances`. Documents of an older Draw are converted by the
   engine as part of opening.
4. **`recipe-store.ts` only reads,** for Problems and for the symbols of an older Draw.
5. **Generative commands stay here:** they ask a model through the host. What it answers reaches the
   document through the engine's operations.

## Changes a user can see

- New shapes, brush strokes, distortion, recolouring, rasterizing and graphic styles show a notice with the
  reason when they cannot be done.
- Saving, renaming and deleting a graphic style can be undone. Importing and merging styles too.
- `fills` and `strokes` of an `appearance` or `graphicStyle` object include the object's own fill and
  stroke, the last of each. An empty list means none.
- A style applied to a group goes to the objects in it. An object that cannot take a redefined style keeps
  the look it has.
- A live brush stroke is one undo step.
- With nothing selected the Liquify tools bend every unlocked, visible path under the brush.
- A rasterized picture takes the stacking place of the topmost object. Before, it came to the front.
- Spot colours keep their plate when artwork is recoloured, unless conversion is asked for, and a swatch of
  the wanted colour is used again.
- The Graphic styles panel shows the number of local overrides of every style at once.
