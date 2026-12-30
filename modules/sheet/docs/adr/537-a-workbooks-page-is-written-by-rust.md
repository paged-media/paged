# ADR 537 — What a workbook writes on a page is worked out in Rust

- **Status:** Accepted 2026-12-30. Implements
  [PM-0026](../../../../docs/adr/PM-0026-one-host-for-every-surface.md) for this module. Amends
  [ADR 016](016-chart-engine-plotters-chartgeometry.md), [505](505-native-table-and-edit-grid.md),
  [508](508-content-addressed-swatches.md), [518](518-cell-visual-model-and-colour-references.md),
  [522](522-placement-views-print-areas-and-chart-delete.md),
  [526](526-hyperlinks-notes-and-pictures.md),
  [527](527-chart-effects-through-the-shared-drawingml-mapper.md),
  [529](529-picture-frames-take-crop-and-the-filter-stack.md),
  [530](530-shapes-on-the-page-through-the-shared-geometry-and-mapper.md),
  [531](531-item-hyperlinks-on-the-engines-hyperlink-model.md) and
  [536](536-a-table-longer-than-its-page-continues-on-pages-the-engine-adds.md): what they decide
  stands, the files they name are gone (the table below).
- **Scope:** `sheet-file` (new), `sheet-js`, `packages/sheet-host-model`, `packages/sheet-bundle`,
  `platform/shared/dml-native` (`ops`).

## Context

The engine that reads, calculates and lowers a workbook was Rust. What turned its result into a
table, its text and its look on a page was 6,000 lines of TypeScript in the editor's bundle, so only
the editor could place a workbook. `paged`, scripts, jobs and the MCP server could not open one.

## Decision

1. **`sheet-file` is the module without the browser.** The workbook session moved there from
   `sheet-js`, which keeps the wasm surface and nothing else. The application host links
   `sheet-file`, the editor loads `sheet-js`; both run the same code.
2. **`sheet_file::page` turns content into operations.** Every function there takes what a range or
   a chart shows and what the document holds, and answers with the engine's own operations
   (`paged_wire::Mutation`). It reads nothing and applies nothing.
3. **The caller asks through one door.** `SheetEngine.page(request)` takes `{door, …}` and answers
   JSON (`page/doors.rs`, typed in `sheet-bundle/src/page-doors.ts`). `read` says what the caller must
   measure and look up first (the longest text of each column, whether swatches, gradients and cell
   styles are needed), so a plain table costs no document read. `place`, `refresh`, `paginate` and
   `chart` answer with one batch. The rest are layout (`tableBox`, `flowBox`, `chartBox`, `follow`),
   bindings (`stamp`, `chainRecord`), colours (`palette`, `swatches`, `textProps`) and the write-back of
   shape presets (`presetWrites`).
4. **The bundle drives.** It reads the page, measures through the host, applies the batch and keeps
   the ids. It decides no content.
5. **A placement, a refresh and a re-pagination are one batch each**: one undo step, and nothing on
   the page when the engine refuses it. The cells' text formatting comes apart (`styles`), because it
   alone can name something the document has lost since; a refused batch is tried once without it.
6. **The binding keeps its format** (`{v: 2, data}`, [ADR 510](510-excel-inside-the-frame.md)), and so
   does the hash of the content it records. Both are held to
   `packages/sheet-host-model/test/binding-corpus.json` by a Rust and a TypeScript reader, because the
   editor still reads bindings on its own, without the engine loaded.

| Was | Is, in `sheet-file/src/page` |
|---|---|
| `lower-to-table.ts`, `format-decor` | `table.rs` |
| `cell-text-format.ts`, `cell-orientation.ts` | `cell_text.rs`, `orientation.rs` |
| `table-refresh.ts` | `refresh.rs` |
| `table-databars.ts`, `table-pictures.ts` | `art.rs` |
| `table-shapes.ts` | `shapes.rs` |
| `chart.ts` (the translator) | `chart.rs` |
| `palette.ts`, `swatch-mints.ts` | `palette.rs` |
| `placement.ts`, `flow-placement.ts` | `layout.rs`, `measure.rs`, `session/placed.rs` |
| `lower.ts` (the batches) | `place.rs` |
| `binding.ts` (the writer) | `binding.rs` |
| `lower-to-mutations.ts` (tab-separated text) | removed, with the lane |

## What differs from before

The two implementations were run side by side on every sheet of this module's 53 workbooks and of
758 workbooks of the private corpus. All content hashes were equal and all operations too, except
where the change is meant:

- A cell whose rich-text runs keep their format is not written again when only its base format
  changed.
- A cell that lost its document cell style gets an empty one instead of keeping the old.
- The range of a label's or a run's format counts characters, as the engine does; a character outside
  the basic plane counted twice.
- A picture's look mints every colour it names; before, only its shadow's.
- A refresh keeps the placed table whenever what it shows is known. Before, a table was replaced when
  most of its cells changed, which also threw away what the document had added to it.
- A chain that needs one table more keeps the ones it has.
- A table a chain no longer needs is deleted; before, it was left there empty.
- A placement in several areas is one batch; there is no area-by-area second try.

## Consequences

- Every surface can place a workbook with the editor's result.
- The bundle's tests of the operations are Rust tests (`sheet-file/tests/it/page_*.rs`); the bundle's
  own cover what the driver reads, that it applies one batch, and what it does when refused. Their
  fakes answer the page door from the built wasm, so they need it.
- The wasm grew from about 5.3 to 6.5 MB: it now carries the operations' types.
- A content crosses the wasm boundary as JSON. For 10,000 rows by ten columns that is under a second
  of an unoptimised build, and the engine's layout of the table takes several times as long.

## Evidence

`sheet-file/tests/it/page_binding.rs`, `page_table.rs`, `page_drawn.rs`, `page_doors.rs`;
`packages/sheet-bundle/test/lower-flow.spec.ts`, `test/perf/perf-budgets.spec.ts`;
`packages/sheet-host-model/test/binding.spec.ts`.
