# ADR 546 — The worksheet of an application is the sheet itself, drawn by the engine

- **Status:** Accepted 2027-01-02. Builds on ADRs 510, 544 and 545, editor ADR 1265 and engine ADR 1584.
- **Scope:** `packages/sheet-bundle/src/{application,worksheet,grid-viewport,workbook-kind,grid-commands,menu}.ts`,
  `packages/sheet-bundle/src/surface/`.

## Context

The sheet's grid was made for a frame on a page: it takes the frame's size, keeps its place in the frame's metadata,
shows whole rows and columns, and draws with a 2D canvas that only has to agree with the page. Where the workbook is
the document there is no frame. A page was made to have one, and a user who wanted a table saw a blank sheet of paper.

## Decision

1. **One grid, two things it can show.** `grid-viewport.ts` holds the window, the area and the scene. A frame and a
   worksheet are its two targets; `worksheet.ts` is the second. Selection, keys, entry, AutoFilter, fill, tracing and
   the accessible grid are the same code for both, and a worksheet adds no second set of them.
2. **The window of a worksheet scrolls by points** and shows the tracks its edge cuts. A cell that is gone to is shown
   whole with the least scrolling. Every sheet keeps its place and its selection for as long as the workbook is open,
   and they follow the sheet when sheets move. They are not written to the file.
3. **Only the engine draws it.** `view-canvas.ts` hands the canvas to the engine (`host.contribute.viewSurface`) and
   asks for a frame whenever the scene, the marks, the size or the zoom change. Nothing in the worksheet asks for a 2D
   context, and there is no second painter to fall back on: a painter that runs only where the first one fails is one
   nobody sees until it is wrong.
4. **What cannot be drawn is said.** Without WebGPU, without a graphics device after the device is lost for good or when
   the engine cannot draw a frame, the panel says so, and offers Try again, a copy of the workbook as `.xlsx`, the text of the open entry
   and the technical details. The workbook and an open entry stay as they are; the keys do nothing until there is a
   picture again.
5. **The DOM holds what the DOM is for**: the formula row, the text field while a cell is edited, the accessible grid
   (read again when scrolling rests), the tabs, and targets for the pointer that are not visible.
6. **Commands act on the worksheet as they do on a frame.** What a command would change waits for the open entry: a
   valid one is committed first, an invalid one stays open and the command does nothing. A refusal is a notice, because
   no panel is open to show it.
7. **Zoom is the view's**, 10 to 400 per cent, 100 per cent being 4/3 of a CSS pixel to the point, as in Excel. It is
   not saved in the workbook.
8. **The window of an application has no frame commands.** Placing, pagination, document styles and the page's print
   outline are not offered (`solo/sheet.ts` in the editor switches them off), and the workbook panel leaves out the
   sections that need a page. Its control bar (`bar/format-bar.tsx`) is the look of the selected cells, and sort and
   filter: each control shows the active cell's value, writes the selection as one step, keeps an open entry first and
   hands the keys back. What a cell holds is in the formula row, and so not a second time in the bar.
9. **What lies on the cells is taken hold of on the same surface.** `worksheet-objects.ts` keeps the selected chart,
   picture or shape and the drag; the engine says what is at a point and draws the handles as marks of the frame. The
   object stays selected until a cell, another sheet or Esc is chosen, and while it is, the keys are its own. One
   finished drag is one undo step. An object that only its own application edits, such as a slicer, can be selected and
   nothing more. The selected object is named in a status region, because its handles are only pixels.
10. **Print shows the pages in the worksheet's place** (`src/printing.ts`, `surface/print-preview.tsx`; the pages are
    ADR 548's). One page at a time on the engine's surface, its settings beside it, and Print and Save as PDF above. The
    worksheet stays mounted under it and is inert, so an open find card, the place and the selection are still there
    afterwards. A setting is written to the sheet at once, as one undo step; there is no dialog with a copy of the setup
    and an OK. What is printed (the sheet, the workbook, the selection) is not a setting of the file. While the pages
    show, commands on cells and sheets are not offered. A new workbook takes the paper of the region, A4 or Letter,
    and a new sheet the paper of its workbook.
11. **A chart sheet is a tab like the others** (`surface/chart-tab.tsx`). It shows its page (ADR 548), has no cells, no
    selection and no zoom, and takes only the keys that go to another sheet or calculate. Commands on a sheet are offered
    there, commands on cells are not. On a page of a publication it still cannot be shown in a frame; its chart can be
    placed.
12. **A picture comes onto the cells three ways**, and all three put it at a cell's corner and select it: Insert picture
    and a paste at the active cell, a file dropped on the cells at the cell under the pointer, which becomes the active
    one (`takes` of the document kind, editor ADR 1266). What is being typed is entered first. A dropped workbook still
    opens in the place of the open one.

## Consequences

- A browser without WebGPU has no worksheet. It still opens, saves and exports the workbook.
- An entered frame, its full screen, the Grid panel and the workbook another module edits (Slide's chart data) use the
  same frames, with the page's look. Where there is no graphics device the engine draws them on the CPU: these surfaces
  are a part of a publication, which must be editable in every browser, and it is the same painter.
- The 2D canvas painter, the SVG of the Grid panel and the scene layer of ADR 505 are gone. "Show grid in frame" enters
  the frame placed last.
- A change to the grid's behaviour is made once and is tested for both targets.
