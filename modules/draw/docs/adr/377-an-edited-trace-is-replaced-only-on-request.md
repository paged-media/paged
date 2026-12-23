# ADR 377 — An edited trace is replaced only on request

- **Status:** Accepted 2026-12-23. Amends ADR 362 (Re-trace).
- **Scope:** `packages/draw-bundle/src/commands/image-trace.ts`, `trace-edits.ts`, `trace-crop.ts`,
  `trace-shape.ts`, `panels/image-trace-panel.tsx`.

## Context

The Image trace panel asked before it replaced a trace that had been edited by hand. The Re-trace
command and the live re-trace did not go through the panel, so they discarded the edits. The check
itself missed a recoloured swatch, a changed opacity, effect or paint layer, a moved handle and a
deleted region.

A picture over the pixel budget was sampled down whole and cropped afterwards, so a small crop of a
large picture was traced from a few pixels.

## Decision

1. The check belongs to the replacement (`applyRetraceImage`), so the command, the panel and the
   live re-trace obey it. A trace that was edited, or that cannot tell, stays. The person is told, and
   chooses in the panel: Replace…, Trace as copy or Keep edited. `replaceEdited: true` is that choice
   for a caller.
2. A region keeps what it was when traced: its anchors and handles, its swatch and that swatch's
   colour, its stroke weight. Any other look on it, or on the trace's group, is an edit. The record
   keeps the number of regions, so a deleted one is missed. Older traces kept less: they count as
   unknown and are not replaced unasked.
3. The check runs again after the pixels are traced. If the picture, its trace or its frame changed
   meanwhile, nothing is written.
4. The picture is decoded at the size at which the part the frame shows fills the budget, then
   cropped. A picture over 64 megapixels is sampled down to that first.
5. Pixels outside the frame's outline are not traced. They count as paper, as transparent pixels do.
6. The record keeps the sampled size and a fingerprint of the bytes. The panel shows the size, the
   share of the resolution and the number of paths, and says when the picture has changed since.

## Consequences

- A live trace made before this record asks once at its next new picture.
- Keep edited turns the live re-trace of that picture off, in one undo step.
- Along a slanted outline the trace follows whole pixels.
