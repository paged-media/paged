# ADR 1559 — Graphic styles are kept by the engine

- **Status:** Accepted 2026-12-30.
- **Scope:** `paged_wire::style_ops`, `paged-canvas`
  `model/vector_ops/recipes/{graphic_styles, appearances}.rs`, and paged.draw's graphic styles and
  `appearance` objects. Uses the library store of ADR 1551.

## Context

A graphic style is a named look: fill, stroke, layers, effects, opacity and blending. Items that follow one
carry a link with a digest of the look they were given, so an item changed since can be told apart. The
library, the digest, the writing and the updating of followers were TypeScript.

## Decision

1. **Eight operations:** `saveGraphicStyle`, `applyGraphicStyle`, `redefineGraphicStyle`,
   `breakGraphicStyleLink`, `renameGraphicStyle`, `deleteGraphicStyle`, `mergeGraphicStyles` and
   `importGraphicStyles`. A style is saved or redefined from an item, or from a `look` given as data.
2. **Redefining a style writes every follower**, those changed since as well, in one undo step. A follower
   that cannot take the look keeps the one it has.
3. **The stored form is unchanged:** the library part, the link and the digest are the ones paged.draw
   wrote, so a document opened from before keeps its styles and its "changed" marks. Layers a library has
   in the module's older form are read as the engine's.
4. **The lookup `graphicStyles`** answers the styles with their looks and what follows each, and with
   `file` the text of a file of them.
5. A style applied to a group goes to its members: a group has no paint of its own.
6. **An item's fills and strokes are two lists**, the lowest first, the last one the item's own.
   `setAppearance` writes them, `saveGraphicStyle` and `redefineGraphicStyle` take them in a `look`, and
   the lookup `appearances` answers them with a digest of everything the item is painted with, the style
   it follows and whether it changed since. Items with the same digest are painted alike.
7. **`convertAppearances` turns what an older paged.draw kept beside an item into the item's own:** a stack
   of paints in its label, or a group of paths drawn from one. Styles and links are brought along. It
   finds nothing in a document that was converted before, and an editor runs it on opening.

## Consequences

- An undo takes the library back with the artwork.
- Values an item has already are not written again, so applying a style twice is no undo step.
- On a surface that does not convert on opening, a stack in the old form does not take part in
  recolouring, styles or the lookups until `convertAppearances` ran. Its lowest paints are not drawn there
  either, as before.
