# ADR 1532 — Alternative text is a property of a page item

- **Status:** Accepted 2026-12-29.
- **Scope:** `paged-model` (`Spread::alt_texts`, `AnchoredFrame::alt_text`), `itemAltText`, the IDML
  reader and writer, `paged-compose`'s figures, tagged PDF. Extends ADR 182 and ADR 1500; applies
  PM-0026.

## Context

What a picture shows, in words, was a label only the editor's assistant wrote and read
(`x-paged:alt`). No script or command knew it, InDesign did not see it, and no PDF had it: a tagged
PDF described the graphics of its articles by their object names and left out all others.

## Decision

1. **`itemAltText` is a property of every page item**, free or anchored in text, beside `itemName`:
   the same path on every surface, with undo and permissions like any other. The empty text removes it.
2. **It goes with the item**: into copies, snippets, duplicated and moved pages, out of text when an
   anchored object is released, away and back with a deletion and its undo.
3. **In IDML it is InDesign's own**: the item's `<ObjectExportOption>` with
   `AltTextSourceType="SourceCustom"` and `CustomAltText`. Writing it changes those two attributes and
   nothing else the element says. A text InDesign takes from an XML element or from the picture's
   metadata is not ours and stays as it is.
4. **The old label is read once**, when a document opens, and is gone after the next save.
5. **A tagged PDF makes a `Figure` of every item with a text**, its `/Alt` the text, and everything the
   item draws marked as its content. An item on two pages is one figure; a picture inside a group with
   a text is part of the group's.
6. **Where a figure stands:** an anchored one in its paragraph; one that an article names at its place
   there; any other among the stories, before the first that begins on a later page.
7. **A text frame is no figure**: its text is read as text.
8. An article's graphic without a text keeps its object name as `/Alt` (ADR 1500).
9. In the display list a figure is a pair of markers around the item's commands, written only where a
   PDF's text is captured and only for items with a text. No other page changes by a byte.

## Consequences

- The assistant's check and the Object Options panel write the property.
- A figure inside a transparency group's form is not marked, as text in one is not (ADR 182).
- A picture without a text stays outside the structure; the check for missing texts names it.
