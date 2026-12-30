# ADR 1580 — The engine edits a slide deck

- **Status:** Accepted 2026-12-30.
- **Scope:** the crate `paged-deck`; `paged-wire` (`slide_ops`), `paged-canvas`
  (`model/composite_ops/slides`, `slide_content`), `paged-script`, `paged-introspect`. Applies
  PM-0026, extends ADR 1529. The panels and commands: slide ADR 729.

## Context

A slide deck is a document whose pages, masters and shapes carry the slide module's labels: which
master is a layout, which shape is which placeholder, where a section starts. What a new slide, a
change of layout or a theme does to such a document was worked out in the module's TypeScript, so
only the editor could do it. `paged`, a script, the MCP server and a job could read the labels and
nothing more.

## Decision

1. **Ten operations, each one undo step** (none when nothing changes): `insertSlide`,
   `deleteSlides`, `setSlideLayout`, `resetSlides`, `setSlideSection`, `insertPlaceholder`,
   `deletePlaceholder`, `setPlaceholderStyle`, `applySlideTheme` and `setSmartArtText`. They ride
   wire protocol v93 and answer the wire operations they are made of, as ADR 1529's do. A section is
   named, renamed and ended by one operation, and slides are deleted by one, a section's or not.
2. **`paged-deck` reads the labels**: what a page is, its placeholders and their roles, which
   placeholder fills which, the theme slot a swatch stands for. It knows the engine model and nothing
   of PowerPoint's file, so the engine and the module's crates share it.
3. **What a deck refuses it refuses here**: a slide on a slide master, a deck without slides, a
   placeholder PowerPoint has not, a slide operation on a document that is no deck.
4. **A new placeholder's prompt is hidden on the slides** (and layouts) that show the master it is
   added to, as it is on a new slide. Their `OverrideList` names it.
5. Batch handles: `slide` and `slides` are page positions, and a page's `overrides` may name an item
   the same batch made.

## Consequences

- Every surface edits a deck as the slide panels do.
- A placeholder added to a layout no longer prints its prompt on the slides that use it.
- An operation writes only what differs: a reset deck stays as it is, a theme that is already in
  force leaves no step, and a swatch that follows its theme slot is not written twice.
- Label keys the engine does not know are kept.
- Charts, media files and presentation files need the module's own crates; `replaceItem` and
  `insertMedia` (ADR 1581) take what those make.
