# ADR 728 — A PowerPoint file as a whole Paged document, and back

- **Status:** Accepted 2026-12-29.
- **Scope:** `slide-file` (new), `slide-js`, `pptx-export` (`Held`), `packages/slide-bundle`
  (`src/activate.ts`, `src/deck-export.ts`, `src/engine.ts`, `src/fonts.ts`). On PM-0026 (one host for
  every surface) and engine ADR 1535 (another application's file on every surface). Amends ADR 703,
  707 and 711.

## Context

The import was Rust, but the document it gave was not finished. The bundle wrote the source deck, the
report, the chart workbooks and the comments into the document after it had opened, and handed the
host every embedded font. The export read the slides' state, the sections, the custom shows, the
comments and the edited workbooks back through the plug-in host and sent the writer a plan. A command
line, a script or a server had neither half, so none of them could open a deck.

## Decision

1. **`slide-file` is the one door.** `open(bytes, name)` gives a whole `.paged` container: the native
   slides, the source deck, the import report, every chart's workbook with its index, the comments as
   threads, the media, and the embedded faces an editable document may use (`paged/core/fonts/`).
   `export(container, format, rasters)` writes a `.pptx`, `.potx` or `.ppsx` from such a container and
   nothing else. The editor calls both through `slide-js`, every other surface through `paged-host`.
2. **An open makes no edit.** Nothing is written into the document after it opens, so there is nothing
   to undo and nothing to save.
3. **What changed is read from the document.** The writer compares the container's slides with the
   deck they came from; the page fingerprints the bundle kept beside the document are gone.
4. **Pictures PowerPoint cannot hold** (an SVG's fallback, a WebP) are drawn by the caller: the first
   export names them with their resolution, the second takes their PNGs. The editor draws them with
   its snapshot, `paged-host` with an item's render: the same engine.
5. **A template says so by its content** (the presentation part's content type), whatever the file is
   called. The host opens it as a new, untitled document.
6. **Older documents.** A deck saved before this decision keeps its faces only in the source deck:
   the editor hands them to the document when it opens, a native host puts them into it. Comments kept
   as a part (before engine ADR 1055) are written to the deck when the document has no thread for the
   slide.

## Consequences

- The container of one deck is the same bytes on every surface.
- `slide-js` no longer returns fonts, workbooks or byte offsets beside the document, and the bundle no
  longer builds an export plan.
- A deck's resolved comment that has replies opens resolved. The batch that wrote the comments after
  the open added the replies last, which opened the thread again.
