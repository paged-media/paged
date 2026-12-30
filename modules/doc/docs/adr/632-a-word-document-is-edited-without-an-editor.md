# ADR 632 — A Word document is edited without an editor

- **Status:** Accepted 2026-12-30.
- **Scope:** `doc-model` (new), `docx-js`, `packages/doc-bundle` (`src/model.ts` and what calls it),
  `paged-host` (`src/modules/doc.rs`). On PM-0026, engine ADR 1581 (breaks, page setup, section
  headers) and 1582 (the protocol). Amends ADR 605, 611, 612, 613 and 616: where their rules are
  kept.

## Context

The Word document, block, run and merge field objects and the module's commands were TypeScript in the
bundle: which native paragraph a run is in, how a table of the document is found again, what a write
puts in the file's label. The structure commands kept their own picture of the sections and masters of
a document opened in this session, so a saved document that was opened again had no header editing.
`paged`, scripts, the MCP server, jobs and the server had the objects' names and no handlers.

## Decision

1. **`doc-model` is the one reading of a Word document in a Paged document, and the one planner.** It
   answers the shared module protocol (engine ADR 1582): what it needs read, the operations to send, a
   value, or a refusal with its code. It reads the Word file with `doc-file`, as opening and exporting
   do.
2. **Two hosts drive it**: the bundle through `docx-js` (`src/model.ts`, `WordModel`) and
   `paged-host`'s module registry.
3. **It answers** the four object kinds, `placeDoc`, `pasteRtf`, `fillMergeFields`, and the review
   commands that need no caret: Track Changes, the four markup views, accept and reject (one by its id,
   all, one author's), reply, resolve and delete a comment by its id. `exportDocx` and `saveAsDocx`
   write the file with `doc-file` on either host.
4. **Breaks, page setup and the three header and footer options are engine operations** (`insertBreak`,
   `setPageSetup`, `setSectionHeaders`, lookup `sectionHeaders`). The bundle reads the sections of the
   document it is asked about.
5. **What needs a caret or a screen stays in TypeScript**: which change, comment, word or section the
   caret means, going to one, and the panels. Those commands say so natively, with the reason
   (`engine/core/docs/reference/module-commands.json`). A new comment's words are found at the caret;
   the comment is the model's `addComment`.
6. **The label keeps no lowering.** The Word file is read when it is asked for, and the readings of the
   last eight files are kept in memory by what is in them. The part `lowered/<sha256>.json` is no
   longer written, and the key `lowered` is dropped the next time the label is written. A document that
   has them opens as before.
7. **A form field names its paragraph through the model** (`anchored`), which answers the paragraph or
   the name of the reason, and the bundle says that in the reader's language.

## Consequences

What a user can notice:

- Header and footer editing works in a Word document that was saved as `.paged` and opened again.
- A header or footer option is one undo step, and one that is already as asked leaves none.
- A block's `headingLevel` follows the styles its own is based on.
- A change or a comment that is not there is refused by name, and a file that cannot be placed says
  why.
- `placeDoc` takes the page, and `pasteRtf` the story and the offset, for callers without a screen.
- A caret at the end of a paragraph is measured there, not at the start of the next one.

The wasm grows by 0.29 MiB to 11,615,787 B: the model, beside the reader and the writer it already
had. The manifest's `maxBytes` goes from 11 to 12 MiB. The bundle loses the TypeScript that did this.

A run named twice in one batch takes the last text. Before, the write was refused.

The template field kinds are still the bundle's: a form is filled in the editor or with `paged-node`.
