# ADR 374 — Recolor changes colours and nothing else

- **Status:** Accepted 2026-12-23.
- **Scope:** `packages/draw-bundle/src/commands/recolor.ts`, `panels/recolor-panel.tsx`, the typed
  command `recolorArtwork`.

## Context

A gradient whose stops change is created anew. The new one was built as Linear or Radial with each
stop's colour, place and midpoint: a conic gradient became linear, and a stop's opacity went. Colours
in the engine's own appearance list (engine ADR 1012) were not read at all. Harmony, reduce and
library also replaced spot colours, so a plate disappeared from the job, or a new one named after a
hex value came into it.

## Decision

1. **A re-created gradient is the old one with other stop colours.** Its kind, and each stop's place,
   midpoint, opacity and own colour, are carried over. A kind the module does not know is left alone.
2. **The layers of the engine's appearance are read and written**, with everything else in them.
3. **A spot colour keeps its plate.** Harmony, reduce and library leave it, and move no other colour
   onto it. "Convert spot colors to process" (`convertSpots`), offered when the artwork has one,
   recolours them as process colours. A row of the colour map changes the colour it names, and a spot
   changed that way stays a spot.
