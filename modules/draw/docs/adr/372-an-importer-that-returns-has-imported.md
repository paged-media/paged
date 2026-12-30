# ADR 372 — An importer that returns has imported

- **Status:** Accepted 2026-12-23; amended 2026-12-24 (points 4 and 5) and 2026-12-30 (AI and EPS).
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
4. One return means something else: asked to open a file with nothing open, an importer returns without a
   word. The host then opens a document for the file and asks again with `newDocument` (editor ADR 262).
5. Losses go to the Compatibility report as well as the log, under `import/<format>` or `export/<format>`
   (`src/io/losses.ts`). A clean import or export takes the last report of its kind back.

## Consequences

- The engine answers an unreadable and an empty SVG the same way, so one message names both.
- An EPS the engine cannot turn into paths still lands as placed PostScript, which is an import.

## Amendment — 2026-12-30

There is no `importAi` any more, and `importEps` places nothing on the way (ADR 364, amendment). An EPS
the engine draws nothing from is refused like an empty SVG.
