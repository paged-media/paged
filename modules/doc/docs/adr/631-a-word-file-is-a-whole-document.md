# ADR 631 — A Word file as a whole Paged document, and back

- **Status:** Accepted 2026-12-30.
- **Scope:** `doc-file` (new), `docx-skeleton` (`body`, `catalog`, `look`), `docx-export` (`lineup`,
  `splice`, `diff`), `docx-js`, `packages/doc-bundle` (`engine.ts`, `files.ts`, `activate.ts`),
  `packages/doc-host-model` (`places.ts`). On PM-0026 (one host for every surface) and engine ADR 1535
  (another application's file on every surface). Completes ADR 625; amends ADR 602, 603, 606, 610, 616
  and 626.

## Context

The lowering and the byte splice were Rust, the rest was the editor's. A document the native builder
could not take whole was poured by TypeScript through the host's mutation door, step by step; an
inserted one was a batch built twice (ADR 625); the save read the stories, the cells and the masters
back through the plug-in host. A command line, a script or a server had none of it, so none of them
could open, place or write a Word file. And a paragraph typed or removed without Track Changes moved
every text after it by one place, so a save wrote each into the next paragraph's `<w:p>`.

## Decision

1. **`doc-file` is the one door.** `open(bytes, name)` gives a whole `.paged` container: the native
   document, the Word file it was read from, the lowering, the label that names them, and the embedded
   faces an editable document may use. `place(file, area)` gives a snippet of page items for
   `pasteElements`. `export(container, format, of, colours)` writes a Word file from such a container
   and nothing else. `text_copy` gives a file's text for a caret. The editor calls them through
   `docx-js`, every other surface through `paged-host`.
2. **Every document is built natively.** What the builder deferred it now builds or, where the model
   has no place for it, leaves out and reports (`docx.*` in the loss codes). Nothing is poured, so an
   open makes no edit and has nothing to undo.
3. **A placement is one paste.** The Word frame takes the place of the frame or the page's text area
   it is given, with the first page's floats and text boxes, the styles the document lacks, the Word
   file and its faces. Headers, footers, endnotes and further pages stay in the Word file, and the
   report says so.
4. **Text finds its paragraph again.** Before a save lines the document up with the Word file it came
   from (`docx-export/src/lineup.rs`): a paragraph keeps its `<w:p>` when its text or its place says
   so, a new one is written beside its neighbour, a removed one is taken out. A document whose
   paragraphs were not added or removed takes the path it always took, byte for byte.
5. **The format follows the document.** A document from a `.docm` is written with its macros as a
   `.docm`; any other as a `.docx`. A document from no Word file with text in it is written as a new
   `.docx`. A document that holds several placed Word files writes the one it is told, else the first.
6. **OpenDocument text is a format like the others.** The flag of ADR 616 is gone.
7. **Pasted RTF brings its styles.** Its text, its formatting and the styles it names arrive in one
   step. Tables, notes, links and pictures of the RTF stay behind.

## Consequences

- The container of one Word file is the same bytes on every surface.
- The bundle holds no Word semantics. What is left of `doc-host-model` is the reader's side of the
  object model: where the engine put each block, run and cell (`places.ts`).
- A document saved before this decision opens and saves as before: its label says how it was lowered,
  and the editor takes its faces from the Word file it keeps.
- The doc wasm reads whole Paged documents, which a save needs: 1.6 MB of decoding code beside the
  Word reader. With the Word crates built for size it is 11,313,172 B, so the manifest's `maxBytes`
  goes from 10,485,760 B to 11,534,336 B (11 MiB; ADR 627 lets it follow the need). The editor as a
  whole gets smaller: PDFium leaves with publish ADR 661.
- The bundle no longer asks which engine it runs on. The engine and the module are one build.

## Evidence

- `doc-file/tests/round_trip.rs`: every fixture opened, saved untouched (byte for byte) and saved after
  edits; every fixture with a paragraph typed, removed, split or copied at every place, and with
  several edits at once, compared paragraph by paragraph with what the reopened file holds.
- `doc-file/tests/text_copy.rs`, `paged-host/tests/it/files.rs`, and the bundle's headless suites on
  the real engine.
