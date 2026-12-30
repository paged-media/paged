# ADR 541 — A formula cell has one value, on the page and in data

- **Status:** Accepted 2026-12-30. Extends engine ADR 1540; amends what data ADR 561 says of reading XLSX.
- **Scope:** `engine/core/crates/paged-data-xlsx`, `paged-data-store/src/{read,store}.rs`,
  `paged-data-session/src/core.rs`, `sheet-file/src/session/ops.rs`.

## Context

A workbook stores beside each formula the value it had when it was last saved. A placed table never showed that
value: the sheet calculates the workbook when it reads it. A worksheet imported as data did: it took the stored one.
So a cell could say 99 in a merged text and 12 in the table next to it, a workbook written by a program that stores
no values gave empty fields, and `TODAY()` was the day of the last save in data and today on the page.

## Decision

1. **The value of a formula cell is the one the sheet calculates.** `paged-data-xlsx` reads a worksheet that has
   formulas through the sheet's own session (`SheetSession::load_xlsx_at`) and takes its values; one without formulas
   is read from the file alone.
2. **The day is the caller's.** The data session's evaluation date (engine ADR 1381, PM-0023) is what `TODAY()` answers
   in data, so a run for a given date gives the same record set on every surface and on every day. `NOW()` is midnight
   of that day: data has a date, not a clock.
3. **An error is still no value.** The field is empty, and the import says how many such cells the sheet has.

## Consequences

- A record set from a workbook with formulas can differ from the values Excel stored, where the sheet's
  functions differ from Excel's; the table on the page differs in the same cells.
- Reading such a workbook takes as long as calculating it.
- The data wasm links the sheet's calculation and functions.

## Evidence

- `paged-data-xlsx/tests/read.rs` `a_formula_has_the_value_the_sheet_calculates`: a stored 99 against a calculated 12,
  and `TODAY()` on a given day.
