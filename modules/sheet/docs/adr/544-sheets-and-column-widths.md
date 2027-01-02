# ADR 544 — Sheets are moved and copied in the file; column widths are Excel's; a worksheet is a surface

- **Status:** Accepted 2027-01-02. Extends ADRs 510, 513 and 517.
- **Scope:** `sheet-xlsx/src/{sheet_package,sheet_refs,structure}.rs`, `sheet-file/src/session/{sheets,open,placed}.rs`,
  `sheet-file/src/session/{fit,view}.rs`, `sheet-file/src/session/drawn/`, `sheet-xlsx/src/parts/drawing.rs`,
  `sheet-core/src/width.rs`, `sheet-grid/src/{tracks,view}.rs`, `sheet-grid/src/view/`.

## Context

In a session a sheet's number is its tab, and cells, formulas, names, tables, filters, comments and charts are all kept
by that number. Moving or copying a sheet would have to renumber each of these tables, and whoever adds one would have
to remember it. Deleting a sheet was refused as soon as the workbook had a chart.

A column was 5.25 pt wide for each character its workbook stores, and 44.26 pt when the workbook says nothing. In Excel
that column is 64 px, 48 pt: the stored width has the cell's padding in it, and a column is a whole number of pixels.

A workbook that is opened by itself has no frame and no page to show in. Its worksheet fills the editor and scrolls by
the pixel, over a million rows, in less time than a frame has.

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
5. **One rule turns a stored width into points** (`sheet_core::width`, ECMA-376 Part 1 §18.3.1.13): with the widest digit
   `d` of the font of `Normal` in pixels, `trunc((256 w + trunc(128 / d)) / 256 * d)` px, 0.75 pt each. The grid, the
   pages, the anchors of pictures and `CELL("width")` all ask it. `d` comes from a table of the fonts workbooks use as
   their default, read from the fonts' own device widths; any other font counts as Calibri 11, 7 px.
6. **A column nobody sized** has the sheet's `defaultColWidth`, else `baseColWidth` characters (8 when absent) and
   5 px, up to the next multiple of 8 px. Both are read into the model (`Worksheet::{default_col_width,
   base_col_width}`, `StyleTable::digit_px`) and stay in the file as they are.
7. **What is on a page keeps its widths until the workbook changes.** A placed table records the hash of the content it
   was written with, widths included, so the new rule alone would make every table look out of date. The comparison
   therefore asks twice: with the present rule, and, where that is not what was recorded, with the one pages were
   written with before (`WidthRule::Earlier`). When the second answer has the recorded hash, only the rule has changed:
   the table is current and nothing is written. When neither has it, the workbook has changed, and the refresh writes
   the new widths into the table where it stands; so does a relink. The editor (`asRecorded` in `lower.ts`, for tables,
   windows and chains) and the native host (`SheetSession::as_shown`) ask the same way, and nothing else may ask under
   the earlier rule.
8. **AutoFit is measured by the host** with the page engine's text measurement. The engine answers the distinct texts of
   a column or a row with their fonts (`fit_texts`, at most 500 of each, the longest) and turns the measured width into
   the one to store (`fit_col_width`). Which cells count is Excel's: those in hidden rows and columns do, and so do
   conditional formats and their icons; a merge over several of the fitted tracks does not; a wrapped or justified text
   has the lines the cell's present width gives it, any other text is one line; a row is at least as high as the font of
   its empty cells asks.
9. **A worksheet on a surface of its own is one view scene a frame** (engine ADR 1584): `get_grid_view` takes the window
   and the marks and answers the bytes the engine draws. The window is a first row and column after the frozen ones, how
   far the surface is scrolled into them, and the surface's size. It shows the tracks the surface's edge cuts; a frame
   on a page (ADR 510) still shows whole ones only.
10. **Marks are the host's.** The selection, the references of the formula being typed, the drag targets, the circles,
    the filter buttons and the page outlines come with each frame and are no state of the workbook. The selection
    recorded for a sheet frame (`set_grid_selection`) is not read.
11. **The pointer asks the same window.** `get_grid_scene` takes the scroll too and answers the boxes of what shows, the
    first track after the frozen ones cut by it, and with `cut` the same last tracks the surface draws. Without `cells` it
    lowers none, for a pointer that moves while the surface scrolls.
12. **Where tracks start is kept as runs of one size** (`sheet_grid::Tracks`), until the next engine write. A window, a
    scroll by points (`scroll_grid`) and the place of a picture are searches in it, so none of them walks the sheet,
    however many rows have their own height or are filtered out.
13. **Edges fall on whole device pixels** when the host says how many a point has (`scale`). The presenter rounds each line
    and each rectangle by itself, so a fill and the line beside it could part by a pixel. The view rounds where the tracks'
    edges are, once, from the sheet's corner: what shares an edge shares the pixel, and a column keeps its width while the
    surface scrolls. A pointer's boxes stay unrounded and are at most a pixel off.
14. **A cell looks as it does in Excel** (checked against Excel for Mac 16: what its cells show in columns of every width,
    and its PDF of the same sheet). The grid says what each value is, the engine measures it:
    - A General number that does not fit gives up decimals, then takes an exponent, and is `#` only when that does not fit
      either; any other number, a logical value and an error are `#` at once. It may use the padding beside it, because
      Excel fits a number by its font's whole pixels, which are narrower than the letters drawn here.
    - Turned text leans with its cell: at any angle but 90 degrees the cell's sides run along the text, from their lower
      ends, and the text stands between them. Without an alignment of its own, rising text is at the left and falling text
      at the right, and upright text the other way round, numbers too.
    - A merged area's text stands in the whole area, so it stays where it is as the area leaves the window. Text of a cell
      scrolled away on the left still reaches in.
    - The 17 patterns are Excel's bitmaps, 8 by 4 pixels at 96 to the inch, counted from the sheet's corner.
    - A text goes on over the empty cells beside it, to the sides its alignment leaves free: to the right, to the left, or
      both ways when it is centred. Each side ends at the next cell with a value, a formula that answers `""` included, at a
      merged area, and at the sheet's edge. The line between two cells is left out where a text goes over it.
    - Centre across selection sets a value over its cell and the empty cells after it with the same alignment, with no line
      between them. Cells before it count for nothing. A text goes on past them, a number does not.
    - Fill repeats a value over the same kind of cells, as often as it fits whole.
    - Justified and distributed text breaks into lines without being told to wrap. Justified lines are as wide as the cell
      but for the last one of a paragraph and the last one that shows; distributed ones all are, a single word is in the
      middle, and an indent is on both sides. The same two across the height share out the lines from the top to the bottom.
      Lines that would begin below the cell are left out.
15. **What lies on a sheet is drawn in every pane that shows a part of it**: charts, pictures, shapes and groups, the
    lowest first, over the cells, and the pictures in cells under the marks. Each is a view scene of its own, made when a
    frame first shows it and placed in the frames after it. The list of them is read from the drawing part until a part
    of the package is written. A chart is drawn again after any write to the engine, as any cell may be its data, and
    when its look changes. Paint and geometry come from what the pages use (`dml-geom`, `dml-native`, `sheet-chart`).
16. **An anchor says where an object is and how large** (checked against Excel for Mac 16). It holds a turned object as if
    it were upright, and from 45 to 135 degrees as if turned by a quarter; the size the object states of itself is not
    read. A chart that names no background covers the cells with the theme's and has a line around it; on a page it has
    neither.
17. **An object's id** is `chart:<index>`, `<drawing part>#<place in it>`, or `cell:<A1>` for a picture in a cell.
    `object_at` finds the topmost one at a point of a surface: a shape where it draws something, anything else in its
    whole box. `object_box` says where a surface has one, and `marks.object` draws its handles and where a drag would put
    it. Pictures go to the engine by a key that holds their media part and a mark of its bytes (`view_picture`).
18. **Not drawn on a surface**: shadows, glows, soft edges and reflections, each of which would cost the presenter a layer
    in every frame. Slicers, timelines, SmartArt and ink are a grey box with their name.

## Consequences

- A move is taken back by the opposite move, and a copy by deleting it, part by part. The exception is a span whose end
  passed the other end: it stays short, as in Excel. A host that needs it back keeps a stored version.
- Each of the three costs a save and a load of the workbook.
- A workbook that calculates only on demand is calculated by these three.
- A document placed before the rule costs a second lowering of each table when it is opened. Its tables change their
  widths with the first refresh after an edit, all of them at once.
- A fitted column is 1 px wider than Excel's, which leaves 7 px beside the text where the grid needs 3 pt on each side.
- The text of a shape is aligned as its first paragraph is, and a pattern that fills a shape is one mixed colour.
- On a page a table has what its cells can say: justified and distributed paragraphs, and lines shared out over the height.
  A text that goes over the cells beside it, one across a selection and a fill stay in their own cell there. A table that
  was placed with cells justified over their height reads as changed once.
- Turned text is never justified or repeated. Upright text that is distributed has its lines shared out over the width.
- A default font that is not in the table may make columns a pixel or more per character too narrow or too wide.

## Evidence

- `sheet-xlsx/src/sheet_package_tests.rs` and `sheet_refs_tests.rs`: the package and the reference text.
- `sheet-file/tests/it/sheets.rs`: real packages edited, saved and reopened.
- `sheet-file/tests/it/widths.rs`, `paged-host/tests/it/earlier_widths.rs` and `test/headless/native-document.headless.test.ts`:
  three documents written before the rule (`test/fixtures/earlier-*.paged`), recognised, left alone, and refreshed in
  place after an edit.
- `sheet-file/tests/it/surface.rs` and the tests of `sheet-grid/src/{tracks,view}.rs`: the window, the marks and the
  scroll of a surface.
- `sheet-grid/src/view/reach_tests.rs`, `paged-renderer/src/view_scene/line_tests.rs`: how far a text goes and how its lines
  fill a cell. 90 cells were compared with the PDF Excel writes of them.
- `sheet-file/tests/it/objects.rs`, the tests of `sheet-file/src/session/drawn/` and
  `sheet-grid/src/view/object_tests.rs`: what lies on a sheet, its panes, its handles and the point that finds it.
