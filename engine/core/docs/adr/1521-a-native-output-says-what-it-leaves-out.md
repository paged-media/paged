# ADR 1521 — A native output says what it leaves out

- **Status:** Accepted 2026-12-29.
- **Scope:** `paged-host` (`Notice`, `export`, `render`, `data`).

## Context

Two kinds of content are still made by JavaScript alone: the rendering of a web frame's HTML, and
the actions an asset column runs its pictures through (data ADR 563). A native PDF showed an
empty frame, and `paged data apply` placed the picture as it came, without a word.

## Decision

1. Before a PDF or an image is drawn, the host looks for web frames (the `x-paged:media.paged.web`
   label) and names them in one notice: on standard error for a command, and in the export
   report's `diagnostics` on every host (a command's scripts got an empty list before). What is
   drawn is what was last baked for them.
2. An image binding whose column has actions is not placed. Its row reads `notHeadless` and names
   the actions; the frame keeps the picture it has. *Since
   [ADR 1570](1570-the-image-modules-actions-on-every-surface.md) the image module's actions run
   here; the row says so only for a step this host does not have.*
3. Both end when the work itself runs natively. A capability a surface lacks is said there until
   then, never passed over.
