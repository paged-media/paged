# ADR 538 — A workbook opens, is placed and is written on every surface

- **Status:** Accepted 2026-12-30; amended 2027-01-02 (item 7). Implements
  [PM-0026](../../../../docs/adr/PM-0026-one-host-for-every-surface.md) for this module's files, on
  [ADR 537](537-a-workbooks-page-is-written-by-rust.md) and engine ADR 1535 (other applications'
  files on every surface).
- **Scope:** `engine/core/crates/paged-host/src/workbook.rs` and `workbook/`, `paged-host-api`
  (formats, options), `paged-sniff`, `paged-cli`.

## Context

[ADR 537](537-a-workbooks-page-is-written-by-rust.md) put what a workbook writes on a page into a crate every
surface can link. The driver (which file, which cells, measuring, applying, keeping the workbook) was still the
editor's alone.

## Decision

1. **The application host has its own driver** (`paged-host/src/workbook`). It reads the file with
   `SheetSession`, asks `sheet_file::page` for operations, applies them through the document's one mutation door
   and keeps the workbook where the editor keeps it. It decides no content either.
2. **A workbook opens as a document**: its first shown sheet on a Letter page, at the page's margin, longer
   sheets over pages the engine adds (ADR 536). The document holds the whole workbook; which sheets are not on
   the pages is said. Columns wider than the page run off its edge, as in the editor, and that is said too. It has no
   file until it is saved, and a template opens untitled (engine ADR 1535).
3. **What a file is, its content says**, for Excel and OpenDocument. A CSV or TSV has no mark of its own, so there
   the name does (`.csv`, `.tsv`, `.tab`).
4. **`paged place` puts cells or a chart where a frame stands**, and the frame goes, in one undo step. `sheet`, `range`
   (cells, a name or a table), `headings` and `gridlines` say which cells and how; `chart` takes a chart instead,
   counted from 1. Without them, all used cells of the first sheet shown. Cells keep their size and start at the
   frame's corner; a chart is drawn as large as the frame.
5. **A document holds one workbook**, as in the editor. Placing from another one replaces it: what the pages show of
   the old one stays as it is, no longer updated, and the report says so.
6. **`xlsx`, `xlsm`, `csv` and `tsv` are written** from the workbook a document keeps. A workbook nobody edited is
   written back byte for byte. `xlsm` needs macros and `xlsx` refuses to lose them silently: each names the other.
   CSV and TSV hold the first sheet shown, as its cells are shown, in UTF-8 with a byte-order mark (ADR 521).
7. **CSV numbers and dates are read in the language the file shows** ([ADR 521](521-files-and-formula-dialect.md))
   unless `csvLocale` (`--csv-locale de-DE`) says another: a server has no user whose language it could take, and
   the editor must read the same numbers. Its encoding is found the same way. `TODAY()` and `NOW()` are UTC, as the data language's are.
8. **The first sheet is the first one shown.** The editor took the first in the file, hidden or not; it follows.

## Consequences

- A document made on the command line is the editor's own: its bindings, its placement records and its workbook part
  are the same, so the editor finds the table current and refreshes it in place after an edit.
- A chart sheet that comes first is placed as its chart.
- A CSV's cells take the document's paragraph styles, in a new document its basic one, as in the editor.
- Not on every surface yet: placed cells following a workbook that changes. The editor does that.
- The debug build of the native binary grew by 4 MB.

## Evidence

- `paged-host/tests/it/workbooks.rs`: opening, templates, several sheets, wide and long ones, CSV in two languages,
  OpenDocument, placing, undo, refusals, and writing back.
- `sheet-bundle/test/headless/native-document.headless.test.ts`: two documents made natively, opened in the real
  bundle: nothing is written into them, and an edit reaches the table, the chart and the chain. The Rust test holds
  the two files to what the host makes now.
- `apps/editor/apps/canvas/tests/headless/surface-sources.test.ts`: workbooks and a CSV opened by the bundle and by
  `paged`, the two documents and the files written from them the same.
- `paged-cli/tests/it/script_conformance.rs`: the same cells through `paged place` and through a script, byte for
  byte.
