# ADR 731 — An empty placeholder says what goes in it

- **Status:** Accepted 2027-01-02.
- **Scope:** `pptx-import`, `slide-resolve`, `slide-native` (the label of a layout's placeholder),
  `slide-model` (`prompts`), `packages/slide-bundle` (`prompts.tsx`). On ADR 730 (the Slide application)
  and ADR 729 (`slide-model` reads the deck).

## Context

An empty placeholder is a text frame without text (ADR 730). A new title slide was therefore an empty white
area: nothing said that it takes a title, or where. PowerPoint writes *Click to add title* there.

## Decision

1. **The prompt is no text of the document.** The application draws it over the slide
   (`contribute.overlay`). It is in no file, PDF, thumbnail, print or show, because nothing that makes those
   knows of it.
2. **What to draw is asked of `slide-model`.** Its command `prompts` lists the empty title, subtitle and body
   placeholders of a slide: frame, text inset, and the font, size and alignment the text will have. The
   overlay draws the words in that form, grey, inside a dashed frame, for the slides that can be seen.
3. **A layout's own words come first.** PowerPoint marks them with `hasCustomPrompt` on the layout's
   placeholder. The import keeps the mark in the item's label (`placeholder.prompt`), and `prompts` answers
   the layout's text. Without the mark the layout's text is a sample ("Click to edit Master title style"),
   and the words are the editor's, in the reader's language.
4. **The words go with the first letter**, when the caret stands behind one, and come back when the text is
   empty again.
5. **A press on the words puts the caret there.** With the Select tool it does not select the frame first,
   as in PowerPoint. The frame's edge, six pixels of the screen, still selects the frame, and every other
   tool draws over the words.

## Consequences

- Only the Slide application draws prompts. In the full editor a deck is a publication's pages, and an empty
  frame there shows its edge.
- The browser sets the words. Where a deck's font is not installed they stand in the browser's sans serif,
  while the text typed there has the font the engine puts in its place.
- Placeholders for pictures, tables, charts and media ask for nothing: an empty one is left out of the
  slide, pictures excepted (ADR 712), and a picture's slot is filled from the bar and the menu.
- A deck opened before this decision and kept as `.paged` has no marks: its layouts' own words are not
  known there, and the editor's are drawn.

## Evidence

- `slide-native/tests/package.rs`: the mark comes from the layout and from no other placeholder.
- `test/panels/application.dom.test.tsx`: what a new slide asks for, over the real engine, before, while
  and after something is typed.
- `test/prompts.dom.test.tsx`: the words, the first letter, the press, the slides in view.
