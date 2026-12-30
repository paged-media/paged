# ADR 536 — A table longer than its page continues on pages the engine adds

- **Status:** Accepted 2026-12-28. Amends [ADR 510](510-excel-inside-the-frame.md) (what a fresh
  placement writes) for ranges that do not fit their page.
- **Scope:** `packages/sheet-bundle` (`flow-placement.ts`, `lower.ts`;
  `session.ts`: `preparePlacement`; `lists.ts`), `packages/sheet-host-model`
  (`lower-to-table.ts`).

## Context

Opening a spreadsheet makes a document of its used range. The range was one table in one frame
that grew with it. A CSV of 1,000 rows made a frame twenty pages tall on a one-page document: some
fifty rows were on the page, the rest ran past its edge, and nothing said so. Threading a range
over frames existed only as a command on a chain the user had built.

From about 5,000 rows the file did not open at all ("Maximum call stack size exceeded"): the ops
of a table were added with `ops.push(...list)`, which passes one argument per op.

## Decision

1. **A range that reaches past the bottom edge of its page flows.** Its frame ends at the page's
   bottom margin and its story takes the engine's grow rule (engine ADR 026), so the engine adds
   the pages the remaining rows need, as it does for a Word document. The pages are laid out, not
   authored: they follow the table when it gets longer or shorter, and the placement stays one
   undo step.
2. **A flowing table is a fixed range with the look of a window** (binding `sizing: "flow"`): the
   sheet's own column widths, no gridlines unless they are printed. A window frame shows what fits
   its box, so it would cut the range at the first page; a `"fit"` frame draws the gridlines.
   A reader that does not know `"flow"` takes it for `"fit"`.
3. **A range that ends on its page is placed as before**, a window that starts at the range's
   first cell. So are a fixed box, a view the caller asked for and the next area of a print area.
4. **Lists as long as the sheet are never spread into a call.** `lists.ts` has the loops
   (`append`, `minOf`, `maxOf`).

5. **One placement puts at most 10,000 rows on pages**, the first ones, and a message says how many
   the range has. The workbook keeps every row, and any other range of it can be placed. The
   engine adds 2,000 pages at most, some 94,000 rows; past a few hundred pages the document is
   slow to work in. *Amended 2026-12-30:* and at most 260,000 cells, the 10,000 rows of the columns
   A to Z, so a wider range shows fewer rows. An empty cell takes as much of the document as a full
   one, and a sheet whose one far cell makes its used range millions of cells did not open.

## Consequences

- Drawn art of a flowing table (data bars, sparklines, pictures, shapes) is still placed from the
  first page's origin, so art of rows on later pages is not on those pages. Threading the range
  over a chain has the same limit.
- Rows wider than the page still run past its right edge.
