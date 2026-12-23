# ADR 372 — An importer that returns has imported

- **Status:** Accepted 2026-12-23.
- **Scope:** `packages/draw-bundle/src/io/{svg,dxf,vector-files}.ts` (the SVG, DXF, AI and EPS
  importers), `src/io/refusal.ts`. Builds on ADR 364 (the engine reads and writes SVG).

## Context

The host reports "imported" when an importer's promise resolves, and hears a failure only as a
throw. Draw's four importers started their work and dropped its promise, and every refusal inside
them was a line in the log and an empty answer. A damaged SVG, an EPS without a bounding box and an
Illustrator file without the PDF module were all reported as imported, before anything had been
read, with nothing on the page.

## Decision

1. The registered importers return their work's promise. It resolves once the drawing is in the
   document.
2. `importSvg`, `importDxf`, `importAi` and `importEps` throw an `ImportRefusal` when nothing
   landed. Its message is for the person and is translated; what the engine or the reader said is
   its `cause`, which the host shows behind Details.
3. `importSvgFile`, which Text to Vector also uses, still never throws. It answers the refusal
   beside the engine's result.

## Consequences

- The engine answers an unreadable and an empty SVG the same way, so one message names both.
- An EPS the engine cannot turn into paths still lands as placed PostScript, which is an import.
