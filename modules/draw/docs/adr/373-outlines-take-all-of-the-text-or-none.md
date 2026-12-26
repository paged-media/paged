# ADR 373 — Create Outlines takes all of the text or none

- **Status:** Accepted 2026-12-23.
- **Scope:** `packages/draw-bundle/src/commands/create-outlines.ts`; needs engine ADR 1503.

## Context

Create Outlines replaces a text frame with paths and deletes the frame, its story with it. The engine
answered the glyphs that lie inside the frame's box, so a frame under another took the other's letters
too, and both frames gave all of them. Letters it left out (stroked, gradient-filled, overset) were
counted in the log, and deleted with the frame. A frame in the middle of a thread lost its place in
the thread while its text ran on into the next frame, so that text was there twice.

## Decision

1. The outlines are the frame's own glyphs (engine ADR 1503).
2. The command converts nothing when something would be lost: overset text, letters with a stroke or a
   gradient, or a thread with frames that are not selected. It fails with the reason, before anything
   is written. With several frames selected, one such frame stops all of them.
3. A thread is converted when all its frames are selected.

## Consequences

- Stroked and gradient-filled text cannot be converted until outlines carry those paints.
