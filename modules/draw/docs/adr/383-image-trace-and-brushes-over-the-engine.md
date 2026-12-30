# ADR 383 — Image Trace, brushes and older documents over the engine

- **Status:** Accepted 2026-12-30.
- **Scope:** `packages/draw-bundle/src/commands/{image-trace, image-trace-live, brushes, older-documents}.ts`,
  their panels, the Width tool, `crates/trace-js`. Uses engine ADRs 1560 and 1561; applies ADR 379. Replaces
  how ADRs 330, 366 and 377 are carried out, not what they decide for the user.

## Decision

1. **Image Trace sends `traceImage`.** The panel shows what the lookups `imageTraces` and `tracePlan`
   answer.
2. **The worker stays.** Tracing can take most of a minute, so where the host can start a worker and decode
   pictures the module traces there, with the engine's own kernel and plan, and hands the paths in. Without
   either the engine traces.
3. **When a live trace runs again is the module's part:** after an edit that changed its picture, inside the
   same undo step, in the document the edit was made in.
4. **Brushes and width profiles send `applyBrush`, `removeBrush`, `applyWidthProfile` and `saveBrush`.** The
   module has names for the program's brushes, and no artwork, settings or points of its own.
5. **An older document is converted by the engine when it opens:** its symbols (`convertSymbols`) and its
   appearances (`convertAppearances`).

## Changes a user can see

- Image Trace with a traced path selected traces a copy of its picture. The panel always shows how many
  paths of the selected trace were edited.
- A live trace also follows its picture when the picture is moved inside its frame, and after the document
  was closed and opened again.
- Traced colours use a swatch of the document that has the same colour.
- A refused trace or brush says why in a notice.
- Brushes and width profiles reach the objects of a selected group. A new brush can be undone.
