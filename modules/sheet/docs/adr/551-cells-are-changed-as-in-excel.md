# ADR 551 — Cells are changed as in Excel

- **Status:** Accepted 2027-01-02. Extends ADRs 510, 511, 517 and 545.
- **Scope:** `sheet-bundle/src/{cell-changes,cell-clipboard,data-tools,grid-nav,session}.ts`, `sheet-parser/src/repair.rs`,
  `sheet-file/src/session/protect.rs`.

## Context

A review of the worksheet before its first release found places where a change of the cells did not do what the same
change does in Excel: text written into a cell nobody meant, references that stayed behind, formats that were lost. Where
Excel's answer was not known, Excel 16.118 for Mac was asked with scripts. This record holds the answers and what follows
from them.

## Decision

### Nothing typed is lost, nothing lands elsewhere

1. **The sheet ends at XFD1048576.** Keys and drags stop there. Every door that writes cells refuses one outside, and
   with it the whole batch: a file with such a cell cannot be opened. A paste that does not fit is refused and says so.
2. **A cut is its cells, not a place.** It remembers the sheet they are on and is over after any other copy, any change
   of the workbook and Escape. Only a paste of the cells that were cut moves them. After a cut is over, a paste puts in a
   copy, where Excel has nothing left to paste: the text is still on the system's clipboard.
3. **Paste Special does not take cells that were cut**, as in Excel, where the command is not offered then.
4. **What is being typed goes into its cell first.** Inserting, deleting, clearing, filling, sorting, copying and pasting
   keep an open entry before they start, and do not start when its cell refuses it. Excel offers none of them during an
   entry.
5. **A question about an entry belongs to its cell and sheet.** The answer goes there, whatever is on show.
6. **A formula that cannot be read is given back.** The question says in plain words what to look at, and the text can be
   corrected or dropped.
7. **One missing bracket at the end is added**, in every door that takes an entry. Asked by a script, Excel adds it to
   `=SUM(1,2`, and refuses `=SUM(ABS(1),2` and `=2*(1+2`. What it does when these are typed was not asked; here the one
   missing bracket is added to them too. Two missing brackets and an open quotation mark are for the person to correct.

## Consequences

- The operations on cells have a module of their own, and the session only says which cells are meant.

## Evidence

`sheet-bundle/test/cells-keep-data.spec.ts` over the real engine, `sheet-file/tests/it/cells.rs`, and the unit tests in
`sheet-parser/src/repair.rs`.
