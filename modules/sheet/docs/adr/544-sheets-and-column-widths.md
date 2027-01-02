# ADR 544 — Sheets are moved and copied in the file

- **Status:** Accepted 2027-01-02. Extends ADRs 513 and 517.
- **Scope:** `sheet-xlsx/src/{sheet_package,sheet_refs,structure}.rs`, `sheet-file/src/session/{sheets,open}.rs`.

## Context

In a session a sheet's number is its tab, and cells, formulas, names, tables, filters, comments and charts are all kept
by that number. Moving or copying a sheet would have to renumber each of these tables, and whoever adds one would have
to remember it. Deleting a sheet was refused as soon as the workbook had a chart.

## Decision

1. **A move, a copy and a delete are made on the workbook as its file.** A file refers to its sheets by name and counts
   them in three places (`localSheetId`, `activeTab`, `firstSheet`). The session saves, `SheetPackage` edits the package,
   and the session reads itself again from it.
2. **The session keeps what the file does not hold**: the clock, the formula language, the workbook's number and name,
   which document styles there are, the named filter views, the selection and the charts' numbers. A chart keeps its
   number; where the file's own order says otherwise, each chart's part records it.
3. **References follow as in Excel** (checked against Excel for Mac 16). A copy refers to itself where the original
   refers to itself, also in its charts; its tables are `Table13` after `Table1`; a workbook name that refers to the
   sheet gets a sheet-local twin. What referred to a deleted sheet reads `#REF!`, in cells, names, rules and chart
   series. A span (`Jan:Mar!A1`) means the sheets between its two ends; an end that moves past the other, or is
   deleted, hands over to the next sheet inside.
4. **What cannot be copied is refused by name**: a slicer, a timeline, a data connection, content of an unknown kind, and
   any sheet of a macro workbook, whose code belongs to its sheet. A sheet a slicer filters is not deleted either.

## Consequences

- A move is taken back by the opposite move, and a copy by deleting it, part by part. The exception is a span whose end
  passed the other end: it stays short, as in Excel. A host that needs it back keeps a stored version.
- Each of the three costs a save and a load of the workbook.
- A workbook that calculates only on demand is calculated by these three.

## Evidence

- `sheet-xlsx/src/sheet_package_tests.rs` and `sheet_refs_tests.rs`: the package and the reference text.
- `sheet-file/tests/it/sheets.rs`: real packages edited, saved and reopened.
