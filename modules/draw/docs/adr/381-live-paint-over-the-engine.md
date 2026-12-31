# ADR 381 — Live paint, envelopes and perspective over the engine

- **Status:** Accepted 2026-12-30.
- **Scope:** `packages/draw-bundle/src/commands/live-paint*.ts`, `envelope.ts`, `perspective.ts`,
  `handlers/live-paint.ts`, `perspective.ts`, `plane-widget.ts`, the live paint panel and the region bar.
  Uses engine ADRs 1552, 1553 and 1554; applies ADR 379. Replaces how ADRs 371 and 378 (live
  paint), 367 (making envelopes) and 363 (perspective) are carried out, not what they decide for the user.

## Decision

1. **Live paint is a recipe like the others** (ADR 380). `commands/live-paint.ts` sends the engine's
   operations; `live-paint-regions.ts` turns the lookup `livePaint` into the list the panel and the bar
   show. The pointer's hit test keeps the region cache it shares with the Shape Builder.
2. **An envelope command sends `makeEnvelope` or `expandEnvelope`.** The Envelope Mesh tool keeps the
   mesh's own geometry: it draws and hit-tests the mesh under the pointer and writes the entry.
3. **The perspective tools hold no grid geometry.** A drag asks the engine for the grid, or for the
   outline of the artwork, as it would be; letting go sends the same operation.
4. **`fromMenu`** in `commands/drawing.ts` is the one way a refusal is told: a typed call throws the
   reason, a click in a menu shows a notice and logs it.

## Changes a user can see

- Undo of Make Live Paint Group takes the group away as well as its links.
- Close Gap on a region closes all the gaps of that region, in one undo step.
- Removing a fill that is not there says so, and so does a group whose paths are gone.
- Envelope and perspective commands that cannot be done show a notice. Before, they only wrote to the log.
- Make with top object bends mirrored items and items turned by a quarter to the same shape as the others.
- Attaching items of several pages puts each on its own page's grid.
- A perspective grid that a script or an assistant sets appears at once.
