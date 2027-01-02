# ADR 547 — What lies on a sheet is changed in its drawing part

- **Status:** Accepted 2027-01-02. Extends ADRs 519, 530 and 544.
- **Scope:** `sheet-xlsx/src/parts/drawing.rs`, `sheet-xlsx/src/{chart_write,structure}.rs`,
  `sheet-file/src/session/drawn/edit.rs`, `sheet-file/src/session/charts/data.rs`.

## Context

A worksheet of its own lets a person put charts, pictures and shapes where they like, make them larger, delete them and
lay one over another. Shapes and pictures are not in the workbook's model: they are read from the drawing part, which a
save writes back as it was. Charts are in the model, and got their place in the file only with the first save.

## Decision

1. **The drawing part is edited, and nothing else knows a place.** `set_object_rect` writes new corners, a new position or
   a new size into the anchor an object has, so an object stays fixed to the cells the way it was. The size an object
   states of itself is written too, upright for an object that is turned by about a quarter (ADR 544, point 16).
2. **A chart gets its part and its place when it is made.** It is written into the drawing at once, so an inserted row
   moves it like any other object. The next save writes its part again, with the values its cells have then.
3. **A chart changes its sort of part where it stands.** The kinds of Office 2016 have parts of their own. When a chart goes
   from one sort of kind to the other, the new part takes the old one's place in the drawing.
4. **Deleting takes out what only that object used**: the relationship, the picture's file, a chart's parts, and the charts
   inside a group. A deleted chart leaves its number empty, as before. Its parts now leave with it and not with the next
   save, so the places of other objects do not change at a save.
5. **A picture is fixed to its first cell and keeps its size** (`editAs="oneCell"`), as one that Excel inserts. Its bytes say
   what it is. PNG, JPEG, GIF, BMP and TIFF are taken; anything else is refused. A file that is in the workbook already is
   not stored twice.
6. **What cannot be done says why**, before it is tried (`list_objects`) and when it is tried: an object that is locked on a
   protected sheet, a picture in a cell, a slicer or a timeline to delete. Nothing is laid on a sheet that protects its
   objects or on a chartsheet.
7. **What a chart of a selection is made of is the engine's answer** (`chart_data`), so every host offers the same chart. The
   rules are Excel's, asked from Excel for Mac 16 with forty selections: texts and dates on the left and at the top are
   labels, an empty corner makes labels of its row and its column, and the series run in rows unless there are more rows
   than columns. Excel decides by the last row and the last column alone. With one text among the values it takes the
   rows above it for labels, or no labels at all; here a column labels when most of it is no number. The series are named
   by cells, so a chart follows a heading that changes.
8. **Where a chart goes that nobody places is the engine's answer too**, so the editor, `addChart` and `paged` put it in the
   same cells: level with the top of its data, labels and names included, with one empty column between. What lies there
   already it goes under, with one empty row between. It is 5 by 3 inches, Excel's size. Excel puts it in the middle of
   the window, often over the cells it shows; a host without a window has no such place.

## Consequences

- An object's id holds its place in the drawing. After a deletion or a move in the order the other objects of the sheet may
  have other ids. A chart's id is its number and stays.
- None of these has an inverse. A host keeps the workbook from before (ADR 545).
- A picture without a size of its own comes in at 96 pixels to the inch, whatever resolution its file states.
- An SVG picture is refused: Excel wants a bitmap beside it.

## Evidence

`sheet-file/tests/it/objects.rs`: each change through a save and a reload, and the selections Excel was asked with.
`sheet-file/tests/it/object_places.rs`: where a new chart goes, and how far a surface scrolls to show an object.
