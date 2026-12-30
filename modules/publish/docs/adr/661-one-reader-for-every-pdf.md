# ADR 661 — One reader for every PDF, on every surface

- **Status:** Accepted 2026-12-30.
- **Scope:** `crates/pdf-import` (`open.rs`, `comments.rs`, `pictures.rs`, `losses.rs`,
  `reconstruct/{read,live,names}.rs`, `snippet.rs`, `vectors/fonts.rs`), the wasm surface
  (`pdf_inspect_wasm`, `pdf_place_wasm`, `PdfOpening`), `packages/pdf-bundle`
  (`engine-loader.ts`, `io/pdf.ts`, `vectors/`), `engine/core/vendor/hayro-interpret`. On PM-0026 (one
  host for every surface) and engine ADR 1535 (another application's file on every surface).
  Supersedes [ADR 654](654-pdf-ir-and-mapper.md), [ADR 655](655-pdfium-reader.md) and
  [ADR 656](656-pdf-opens-as-native-document.md); amends
  [ADR 658](658-a-pdf-page-places-as-native-vectors.md) and
  [ADR 660](660-a-pdf-reads-back-into-its-document.md).

## Context

Two readers read a PDF. The editor's was PDFium in TypeScript: a frame for every line, no styles, no
threads, no font names, twelve pages, a picture of each page when that failed. The structure reader of
ADR 660 made the real document, but only a command-line tool of its own called it. Placing a page as
vectors took its drawing from the one and its text from the other, and matched them by position. The
native `paged` opened no PDF at all.

## Decision

1. **`pdf_import::open` is the one way in.** It gives a whole `.paged` container and a report. The
   editor calls it through the wasm, `paged-host` calls it for the command line, scripts, MCP, `/run`
   and jobs. The container depends on the file alone, so it is the same bytes everywhere. In the
   browser the pages are read one at a time (`PdfOpening::step`), so the page stays responsive.
2. **All pages.** There is no page limit unless the caller asks for one; the pages left out are
   reported.
3. **The PDF's own fonts by name, not in the file.** A PDF carries subsets, licensed to its publisher,
   which cannot set the text an edit adds. The document names the families and styles the PDF names, and
   the engine's missing-font report says which are not here. Without a recipe the document is not fitted
   to a substitute: with the fonts installed it sets as the PDF does.
4. **A page as a picture is the PDF's page.** `pages: "pictures"` places the PDF itself on every page,
   each frame showing its page (engine ADR 1003), not a bitmap of it. It is a choice, never a silent
   fallback: a PDF the reader cannot read is refused, and the open document stays.
5. **A page placed as vectors has the same text.** Its text comes from the same reader: paragraphs in
   frames, with the PDF's families and sizes. Text a frame cannot hold as text (turned along a curve,
   patterned, in a font the document lacks) keeps its look as outlines, and the report says how much.
6. **The PDF's comments come along** (engine ADR 1055), each with its text and place. An annotation
   that is no comment (a link, a form field) is reported with its pages.
7. **Pixels come from the engine.** The import panel's preview and "place as pixels" ask the host for a
   page of the PDF drawn (extensions ADR 1105): the drawing a placed PDF has on the page.
8. **PDFium leaves.** With it go the intermediate representation of ADR 654, its TypeScript heuristics
   and the IDML package built in TypeScript.
9. **The interpreter names what it cannot read.** The vendored `hayro-interpret` hands over text whose
   font it cannot open, with the font's name and the codes, instead of dropping it: a report can count
   what is missing.

## Consequences

- The editor loads one wasm for PDF: 5.8 MB, where the two were 8.9 MB. The manifest's `maxBytes` is
  6,291,456 B (6 MiB).
- The typed command `importPdf` has the modes `editable` and `image`. `auto` and `dpi` are gone: there is
  nothing to fall back to and no bitmap to measure.
- `.ai` files open like PDFs, through the PDF they carry. One saved without it is refused with what to do.
- Colours are read as sRGB, as before; the document has RGB swatches where the PDF has ink.
- Without the PDF's fonts the text sets in the stand-in's widths, and a frame may run over.
- `paged export`, `render`, `package` and the rest take a PDF as they take a Word file. `paged preflight`
  and `paged comments` keep reading a finished PDF as a PDF.

## Evidence

- `crates/pdf-import/tests/open.rs`, `place_snippet.rs`, and those of ADR 658 to 660.
- `paged-host/tests/it/files.rs`: a document exported to PDF opens with the same pages and words.
- `packages/pdf-bundle/test/headless/`: the importer, the commands, the placement and the pixels on the
  real engine and the real reader.
