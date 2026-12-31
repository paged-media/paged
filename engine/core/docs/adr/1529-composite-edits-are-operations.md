# ADR 1529 — Composite edits are operations

- **Status:** Accepted 2026-12-29.
- **Scope:** `paged_wire::composite_ops`, `paged-canvas` `model/composite_ops.rs`, `paged-script`
  `composite_ops.rs`, `paged-canvas` `blank.rs`, and the editor's table, colour, page, clipping,
  path, barcode, new-document and template surfaces. Applies PM-0026; extends ADR 1528 (sets of
  page items).

## Context

After ADR 1528 the editor still worked out many edits itself and sent the engine a batch: merging
cells with their text, a guide grid, a clipping mask, a swatch in one group only, another master
wherever one is used, a template field with its tag, a cut with the scissors, a barcode's modules,
a new document's margins. No other surface could ask for them, and the
arithmetic (text lengths in bytes, stacking order after a release, the inverse of a turned path)
existed only in TypeScript.

## Decision

1. **Nineteen mutations**, each with the script function of its name: `mergeCells`,
   `distributeColumns`, `createCellStyleFrom`, `createGuides`, `moveSwatchesToGroup`,
   `replaceMaster`, `makeClippingMask`, `releaseClippingMask`, `clearOverrides`, `insertPolygon`,
   `editAnchors`, `arrangeArtboards`, `resizeArtboard`, `setTemplateField`, `makeAlternates`,
   `cutPathAt`, `insertBarcode`, `redefineStyle`, `createParagraphStyleFrom`. `moveGuide` gains
   `page`.
2. **They lower to wire mutations, not to operations**, when they apply (as `findReplace` does,
   ADR 1021): text edits have no operation form, and each part keeps the checks it has on its own.
   Several parts are one batch, so one undo step; none leave no step, an empty `changedIds` and,
   since 2026-12-31, an empty `pageIds`: a conversion that finds nothing in the document it opens
   (ADRs 1559 and 1560) must not have every page drawn again.
3. **What the editor did stays what happens**, with three corrections: the item that clips is the
   top one by layer *and* stacking order, and is moved to the top of its stack when the two
   disagree, because a clip group clips by its last member; releasing a mask beside pasted-in
   content computes each place in the order as it will be then; and a master is not replaced by one
   that is based on it.
4. **What a panel or a tool shows before the edit is asked of the engine**: the lookups
   `guideGrid`, `artboardGrid` and `pathCut` take the operation's own arguments, so the guides, the
   grid and the cut are drawn where they will be.
5. **A new document carries its setup.** `NewBlankDocument.setup` (`PageSetup`: margins from the
   top round by the inside, columns, gutter, bleed, slug) is written into the blank document
   itself, a left-hand page's inside margin on its right. The editor, `paged new`, the servers and
   MCP make the same document, and its setup is not an undo step.
6. **A style takes what a text shows and the style does not say**: fifteen character and paragraph
   properties, each only where the whole text has one value and the style chain another. A value
   that is only a default is not written. A new style is based on the style the text begins with.
7. **A bigger edit is a function when it reads the document to know what to write.** A batch that
   only says several plain things at once (a style's name and its colour) stays a batch.

## Consequences

- Scripts, the command line, MCP, jobs and plug-ins have these edits, through the one path every
  mutation takes. The editor's versions are deleted.
- `tooling/composites.json` loses the builders these replace.
- A composite is refused as a whole, in words that name it, and changes nothing then.
