# ADR 1512 — A document opened for output is laid out once

- **Status:** Accepted 2026-12-25. Amends [ADR 205](205-a-snapshot-is-drawn-as-the-exports-draw-it.md)
  (who may read the export build) and [ADR 027](027-incremental-flow-invalidation.md) (a build's purpose).
- **Scope:** `paged-canvas` (`CanvasOptions::for_output`, `CanvasModel::export_build`,
  `export.rs`), `paged-canvas-wasm` (`HostLoad`), `paged-host-api` (`OpenOptions::for_output`),
  `paged-cli` (`export` to PDF, `render`).

## Context

A model's own build is the editor's: editor markers, non-printing items, the soft proof, spliced
emissions. An export needs a build of its own, with glyph tables and none of those. A command that
opens a document only to write it out therefore laid it out twice: on the 134-page workload 1.2 s to
load and 1.4 s before the first page, of 4.6 s. In the editor a check and the export after it each
made an export build of the same revision.

## Decision

1. **`for_output`.** A document may be opened to be written out. Its model builds with the export's
   options, on load and on every later rebuild, and the export writes from that build. The two kinds
   of build never mix in one model: such a model keeps no spliced emissions and adopts no previous
   page, so an edit is correct and lays the whole document out again.
2. **A command says so, not a caller.** `paged export` to PDF and `paged render` open this way. A
   script's options cannot carry it, and a document opened to be edited is unchanged.
3. **One export build a revision.** Otherwise an export session reads the model's cached export
   build, which snapshots already shared, until the next rebuild.
4. **The first build honours the saved colour settings.** The load built with the default rendering
   intent and black point whatever the document was saved with; the next edit then changed its
   colours.

## Consequences

- The file is the same, byte for byte, either way (`a_document_opened_for_output_exports_the_same_file`,
  over every generated fixture).
- Workload, release build, Apple silicon: begin 1,400 ms → 34 ms.
- The cached build stays in memory until the document changes; it was already kept after a snapshot.
