# ADR 510 — Excel inside the frame: a sheet frame is a window onto the sheet

- **Status:** Accepted, 2026-10-22. Amends [ADR 505](505-native-table-and-edit-grid.md). Drawn by the engine since
  2027-01-02 ([ADR 546](546-the-worksheet-of-an-application.md)).
- **Scope:** `sheet-grid` (`frame_window`), `sheet-js` (`get_frame_window`),
  `packages/sheet-host-model` (`binding.ts`, `grid.ts`), `packages/sheet-bundle` (`engine.ts`,
  `session.ts`), and later the host's frame surface.

## Context

ADR 505 put a fixed range on the page as a native table and edited it in a grid painted over
the frame. That grid had no row or column headings and no workbook formatting, always opened
the active sheet at A1 whatever the frame showed, kept its scroll position in memory only, and
sized its columns differently from the table under it (character units against text-measured
widths). The product goal is different: working in a sheet frame should feel like working in
Excel, and the frame should be a window onto the sheet, as frames are in a frame-based layout
program, not a snapshot of a range.

## Decision

A sheet frame shows the window of its sheet that starts at the top-left cell the user last
scrolled to. While the frame is being edited it is a full grid with headings; when the user
leaves, the window that fits the frame is written into the page as a native table.

- **One answer for which tracks are shown.** `sheet_grid::frame_window(model, sheet, spec)`
  takes the frame's top-left cell, the box the cells must fit (pt) and the frozen split, and
  returns the rows and columns in display order with their pt sizes: frozen tracks first,
  hidden and filtered rows skipped, whole tracks only, plus the first track past the edge that
  is partly visible. The live grid (with the heading strips taken off the box) and the page
  lowering (the whole box) both ask it, so they cannot disagree.
- **Whole columns on the page.** A native table cannot clip a column, so the page shows whole
  tracks. The live grid draws the partly visible track greyed past a hairline print edge.
- **The binding carries the view (envelope v2).** `{sheet, range, contentVersion, table?,
  view: {topLeft, lock}, print: {headings, gridlines}, freeze?, sizing}`. `range` stays the
  range the page table shows now. `view.topLeft` is where the window starts; with `lock` set,
  leaving the frame snaps back to it. `print` turns headings and gridlines on for the page (off
  by default, as Excel prints). `sizing: "window"` sizes the table from the sheet's own column
  widths; `"fit"` is the earlier measured-width, fixed-range behaviour.
- **Migration.** A v1 envelope is read as v2 with `view.topLeft` at its range's top-left,
  `lock: true` and `sizing: "fit"`, so a frame placed before this keeps exactly what it shows.
  A plugin version before this one does not read v2 and treats such a frame as a plain table.
- **The grid follows the binding.** Entering a frame opens its bound sheet (made the active
  sheet) at its view's top-left cell.
- **Leaving keeps the work.** When the edit context ends because the selection moved to
  another item, the host now runs the context's commit before its exit, as a click outside
  does (`exitAll({ commit: true })` in the editor's edit-context stack).

## Consequences

- The page lowering moves to `frame_window` with `sizing: "window"` frames; until then new
  frames are placed with `sizing: "fit"`.
- Column widths in character units need Excel's max-digit-width rule with the workbook's
  default font to match Excel exactly (done in ADR 544).
- Frozen rows on the page become table header rows, which needs a lowering over
  non-contiguous tracks.
- Later work replaces the scene-layer grid with a host frame surface; the window model above
  does not change with it.
- The live grid scene stands on `frame_window` and takes its styles through the page
  lowering's per-cell styler (`sheet_lower::CellStyler`), so the two surfaces share the tracks
  and the style table. The scene's viewport names the shown tracks (`rowIndices`/`colIndices`,
  frozen ones first) and `firstRow`/`firstCol` the first body track; a consumer finds a cell's
  position through the index arrays, never by subtracting `firstRow`. Merged areas are drawn
  from the anchor cell, also when the anchor is scrolled out of the window.

## Amendment (2026-10-23): the page side of the window

When the user leaves a frame, the window it shows is written into the page as a native table
that looks as the grid did.

- **One lowering over explicit tracks.** `sheet_lower::lower_tracks` lowers the rows and
  columns it is given, in display order: frozen tracks first, gaps allowed. A frame's page is
  `sheet_grid::frame_page` = `frame_window` + `lower_tracks` (wasm `get_frame_page`,
  `get_tracks_page`; TS `getFramePage`, `getTracksPage`). Widths and heights are the sheet's own
  pt sizes (`SheetModel::col_width_pt` / `sheet_lower::row_height_pt`, which the grid uses too); text
  measurement stays only for `sizing: "fit"` frames.
- **Sheet indices on the page.** A frame page's rows, columns, cells, merges and data bars carry
  sheet indices (a range lowering keeps its range-relative ones). The printed heading row and
  column carry `HEADING_INDEX` (`u32::MAX`). A refresh aligns tracks by these indices.
- **Print options.** Printed headings add a heading row (A, B, C…) and a heading column
  (1, 2, 3…) as Excel prints them, boxed, without fill; their strips are taken off the frame's
  box before the window is asked, so the printed table still fits. Printed gridlines are an
  option (off unless the binding's `print.gridlines` is set), broken across merged areas as in
  the grid.
- **Frozen rows are header rows.** The frozen rows shown, plus the printed heading row, are the
  table's header rows (`headerRows`, passed to `insertTable`), so they repeat on continuation
  frames.
- **Merges per pane, anchor on the corner.** A merged area becomes one span per pane (frozen
  band and body), as in the grid; a span whose anchor is clipped away starts at its first shown
  cell, and that cell carries the anchor's text, alignment and style.
- **Same window, same cells.** For random sheets with hidden tracks, merges, conditional
  formats and frozen splits, the page without headings equals the grid scene of the same spec
  track by track (`sheet-grid/tests/parity.rs`).
- **Refresh in place.** `tableRefreshOps` aligns columns by index (as it aligns rows), so a
  horizontal scroll by k columns costs k deletes and k inserts and re-pours only the new cells;
  the header band grows and shrinks at its top (`insertHeaderRow` / `removeHeaderRow`); when more
  than 60 % of the cells would be re-poured it answers `replace`, and the caller writes a new
  table instead.

## Amendment (2026-10-23): render on leave in the session

- **New placements are windows.** Placing a range writes a `sizing: "window"` frame whose view
  starts at the range's top-left. Its first table is the range's tracks lowered as a frame page
  (`getTracksPage`), the same shape every later refresh produces, so the first edit re-pours one
  cell. The window's box is the range's own size in sheet tracks (plus half a point of slack);
  the frame itself is fitted to the table the engine lays out.
- **Widths.** A window frame keeps the sheet's column widths and widens a column only where its
  text would wrap (a table cell cannot let text spill into the next cell as Excel does); the
  frame widens with it.
- **No gridlines means no lines.** A frame page without gridlines is marked `noGridlines`, and
  the table writes every cell edge as no line instead of leaving it to the document's default
  stroke (which drew a border and made rows taller than the frame was fitted to).
- **Leaving.** Unless the view is locked, the page window moves only as far as it must to hold
  what the grid showed (the grid's headings take room, so a step that scrolled the grid by a row
  need not move the page; `viewToContain`); a refresh then runs even when no cell changed. A view change that leaves the cells as they were
  re-stamps the binding alone. A scroll that would re-pour most of the table writes a new table
  (`replace`); an edit never does.
- **Lock.** `session.setFrameViewLock` / the bar's lock button pin the window where it stands;
  the binding records the lock with the next page write. Reopened documents read view, print
  options and sizing from the binding and the box from the frame's geometry.
- **Resize (P6).** A window frame's box is its window: a resize the engine reports (`reflow`)
  shows what fits now; a gesture that resized without naming the frame re-reads the window
  frames' geometry.
- **Chains (P6).** A window frame whose story is linked to more frames becomes one window over
  all of them: the head owns the view, and the window takes the head's columns and the rows that
  fill each frame in turn as the engine splits the one native table (whole rows per frame, the
  frozen rows repeated as header rows on each continuation). Entering a continuation frame starts
  its grid at the rows it holds; scrolling there and leaving scrolls the chain. Links are read
  (debounced) after document changes; unlinking returns to a single frame.
- **Several frames** may each show their own window of one sheet: each carries its own binding.

## Amendment (2026-10-24): full screen is a workspace

- In full screen the surface reserves a 26 pt strip under the grid. It holds the workbook's
  sheet tabs (a chart sheet is listed but cannot be chosen), the mode (Ready/Edit), the
  selection's Average · Count · Sum, and the zoom (− / presets 10–400 % / +).
- The zoom belongs to the surface, not the page. The grid is given `pxPerPt × zoom` and an area
  of `pt / zoom`, and pointer points are divided by the zoom; Ctrl/Cmd + wheel zooms the sheet
  instead of the page. Each surface keeps its zoom while it is re-entered.
- The bar gets a header row: "Page › Sheet frame › ‹sheet›", "Whole screen" (the browser's
  Fullscreen API) and "Back to page" (editor ADR 284).
- The root's `data-heading-pt="w,h"` gives the heading strips in points. The screen-vs-page
  journey (`sheet-screen-vs-page.journey.spec.ts`) uses it to line up the grid's cells with the
  page's table.

## Amendment (2026-11-18): the Grid panel's grid is paper

- The grid scene carries the workbook's own fills and font colours (the styler above, ADR 518),
  in the Grid panel as in the frame. In the frame they are drawn on the page; the panel drew
  them on the editor's chrome, so a workbook's body cells (Excel's default font is "Text 1",
  stored black) were near-black on the dark theme's panel and could not be read.
- The panel's grid surface is paper: the editor's `--paper-*` tokens (editor ADR 210, amendment
  2026-11-18), the same in every theme. The cells keep their stored colours; text without one,
  the gridlines, the selection and the cell editor take the paper's ink, rule and selection. The
  formula bar, find and the other controls around it stay chrome.
- `packages/sheet-bundle/test/grid-paper.dom.test.tsx` checks every cell's text against the
  ground it is drawn on, with the colours resolved from the editor's `theme.css`, in the light
  and dark themes and their high-contrast variants.

## Amendment (2026-12-31): a window of an earlier session is found as it was left

- A reopened window fills its own frame and the frames its story runs on in, as `paged` has it. The
  session used to take the first frame's box alone: the next refresh, often the one of the opening
  itself, took the rows of the other frames off the page.
- A window that had given up rows (the document's own header band takes room, or the engine lays rows
  out taller than the workbook has them) is recognised by the content recorded with it, so opening the
  document writes nothing.
- A refresh that changes how many rows a window shows, or writes one over linked frames, looks at once
  whether it fits, and leaves rows out in the same undo step until it does. It used to leave out one row
  for each change made to the document.
- `packages/sheet-bundle/test/window-reopen.spec.ts` holds the four cases.

## Amendment (2027-01-02): one grid for a frame and a worksheet, drawn by the engine

- The window of a frame is one of two targets of the same grid; the other is the worksheet of an application, which
  scrolls by points and is a part of no page (ADR 546). What this record says about a frame stands.
- The scene-layer grid and the SVG of the Grid panel are gone: the frame, its full screen and the panel hand the engine
  the same view scene a worksheet does, and the engine draws it on the CPU where there is no graphics device. The colours
  of the paper (amendment of 2026-11-18) go with the scene.
