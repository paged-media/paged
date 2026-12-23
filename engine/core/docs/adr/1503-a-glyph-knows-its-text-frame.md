# ADR 1503 — A glyph knows its text frame

- **Status:** Accepted 2026-12-23.
- **Scope:** `paged-compose` (`GlyphRunEntry::owner`, `glyph_owner.rs`), `paged-renderer`
  (`pipeline/text_slots.rs`), `paged-canvas` (`text_outlines`, `TextOutlinesResult`). Protocol 93,
  additive.

## Context

`RequestTextOutlines` answered the glyphs whose origin lies in the frame's box. Two frames over each
other each answered the letters of both, and a letter hanging out of its frame belonged to none.

## Decision

1. An export build records the owner of each captured glyph: the text frame whose block of commands it
   is in. That is where the emitter cuts a story at its frames, so threads, tables and master pages are
   covered. The text of an anchored frame counts as its host's, unless it was recorded as its own.
2. `RequestTextOutlines` selects by owner.
3. Its answer says what it does not hold: `overset` (the story has text no frame shows) and `thread`
   (the other frames of its thread). The caller decides what to do; the engine does not refuse.

## Consequences

- A build that captures no glyphs (the live canvas) pays nothing.
- Text on a path has no owner; it is not the text of a text frame.
