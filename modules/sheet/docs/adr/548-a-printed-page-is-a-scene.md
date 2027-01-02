# ADR 548 — A printed page is a scene, and the tracks alone divide a sheet into pages

- **Status:** Accepted 2027-01-02. Extends ADRs 544 and 546 and engine ADR 1586.
- **Scope:** `sheet-xlsx/src/parts/page_setup.rs`, `sheet-file/src/session/view/{print,chart_tab}`, `sheet-grid/src/view/page.rs`,
  `sheet-js/src/wasm_print.rs`, `packages/sheet-bundle/src/engine-print.ts`.

## Context

A workbook printed by laying its cells as tables on the pages of a hidden document. That drew a cell in another way than
the worksheet does, knew nothing of the page setup Excel keeps with a sheet, and built a document nobody asked for.

## Decision

1. **A printed page is a view scene**, drawn by the code that draws the worksheet. A preview shows it on the same surface,
   and the engine writes the PDF from the same scenes, one page after another.
2. **The page setup stays where Excel keeps it**: `pageSetup`, `pageMargins`, `printOptions`, `headerFooter`, the breaks,
   `sheetPr`, and the names `_xlnm.Print_Area` and `_xlnm.Print_Titles`. A change writes what differs and nothing else, so
   copies, resolution and whatever else a printer dialog put there stays. The door answers the setup from before. That one
   set again is the undo step.
3. **The sizes of rows and columns decide what is on a page.** `print_pages` draws nothing and walks the cells once, to know
   how far the sheet is used. A sheet of 100,000 rows is divided in the time of that walk. The last division is kept until
   something it depends on changes, because a preview asks for its pages one by one.
4. **The pages are Excel's**, taken from the PDFs Excel for Mac 16 writes of 39 small workbooks:
   - A page holds whole rows and columns. One that is larger than the paper has a page to itself. Hidden ones take no room.
   - A sheet prints down and then over unless it says otherwise. Every print area has pages of its own.
   - Titles repeat on the pages after the one they are on. A page whose end cuts the titles repeats the part before it.
   - A sheet that is fitted has one scale for all its pages, never more than 100 percent. Manual breaks count only in a
     direction that may have any number of pages.
   - Empty pages at the end of a sheet are left out, empty ones in between are printed, and so are all of a print area.
     A cell counts as used when it has a value, a fill or a border. A font, a number format or a conditional format alone
     is no reason for a page. A text that runs over the cells to its right is.
5. **The header and the footer are for the whole page**: each section is as wide as the page between the margins and lies over
   the others. Its codes are read when the page is drawn. Names of files, the date and the time come from the host.
6. **No grid line touches a cell with a fill**, on the surface and on paper, as in Excel. Cells over a page frame keep theirs,
   because the frame's own lowering has them.

7. **A chartsheet is one page**, its chart as large as the margins leave it. Without a page setup it lies on its side, with
   one it stands upright unless that says otherwise, as Excel has it. Its tab shows the same page in the middle of the surface,
   with a thin line at the paper's edge and without header and footer. There is nothing of cells on it: no headings, no
   marks, nothing to point at, and no print area, scale or grid lines to set. A change of its setup writes the chartsheet
   part as a chartsheet.

## Consequences

- Rows and columns are printed in the sizes the worksheet shows. Excel for Mac prints a row of 15 points 14 points high and
  its default column 53 points wide, so a page of its own may end a few rows later or a column earlier. With its sizes every
  page is the same, which is what the tests check. Other versions of Excel were not asked.
- Excel sometimes chooses a fitted scale a few percent below the largest one that fits (59 and 74 percent where 60 and 77
  fit). Here it is always the largest whole percent that fits.
- A print of more than 50,000 pages is refused. One cell in the last row and column makes 200 million.
- Not printed: pictures in headers, comments, the black and white and the draft options (both are kept in the file), and a
  right-aligned text that runs over the page before it.
- How far a text runs over its neighbours is estimated when the pages are counted, because no face is measured there.

## Evidence

`sheet-file/tests/it/print.rs` (the workbooks Excel printed, page by page), `sheet-file/src/session/view/print/tests.rs`
(the codes), `packages/sheet-bundle/test/engine-print.spec.ts` (the doors).
Excel for Mac opened a worksheet and a chartsheet whose page setup was written here, and printed the same pages.
