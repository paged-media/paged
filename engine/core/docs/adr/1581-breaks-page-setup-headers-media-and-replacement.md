# ADR 1581 — Breaks, page setup, section headers, media and an item in another's place

- **Status:** Accepted 2026-12-30.
- **Scope:** `paged-wire` (`structure_ops`), `paged-canvas` (`model/composite_ops/sections`,
  `placing`; the lookup `sectionHeaders`), `paged-canvas-wasm` (the byte lane), `paged-script`,
  `paged-introspect`. Applies PM-0026, extends ADR 1529 and ADR 1390. The panels and commands: doc
  ADR 632, slide ADR 729.

## Context

A Word section is a story that adds pages as it grows, and its grow rule names the masters that give
those pages their headers and footers. The editor's Word commands edited all of this in TypeScript,
and knew the headers of a section only from the moment its file was opened: in a document saved as
`.paged` and opened again, or after an undo, the switches had nothing to work on. Putting a movie on
a page, and a redrawn chart in the place of the old one, were sequences of operations too.

## Decision

1. **`insertBreak` { storyId, offset, kind }** splits the paragraph at a caret offset and says where
   the text after it starts over: a page (`page`, `oddPage`, `evenPage`), a column, a frame, or right
   there (`continuous`).
2. **`setPageSetup` { page, size?, margins?, columns?, gutter? }** sets a page with the text frame
   that fills its margins, or whose story adds pages as it grows.
3. **`setSectionHeaders` { storyId, differentFirstPage?, differentOddEven?, linkToPrevious? }** are
   Word's three switches. Odd and even pages differ in the whole document, as in Word. A master that
   a switch needs is made, with an empty header and an empty footer.
4. **The lookup `sectionHeaders` answers what a section shows**, read from the document: per section
   its story, first page and margins, and for its pages, its first page and its even pages the master,
   the header's frame and the footer's. A header is the widest text frame of the master that starts
   above the top margin, a footer the widest that ends below the bottom one.
5. **`insertMedia` { pageId, media, poster?, size?, center? }** puts a movie or a sound on a page in a
   frame that shows its poster, fitted to the page. In the worker protocol an empty `poster` is filled
   from the byte lane, as `replaceImageBytes`' bytes are.
6. **`replaceItem` { item, snippet }** puts a copied item in the place of another: its page, its place
   in the stack.

Each is one undo step, or none when it changes nothing, and rides wire protocol v93.

## Consequences

- The switches work on every document whose sections grow, however it was opened, and after an undo.
- Turning a switch on is one step; it was up to four.
- `replaceItem` refuses an item inside a group: a group's members have no place of their own to give.
