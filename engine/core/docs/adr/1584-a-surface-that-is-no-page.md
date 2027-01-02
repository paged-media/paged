# ADR 1584 — A module draws a surface that is no page as a view scene

- **Status:** Accepted 2027-01-02.
- **Scope:** the crate `paged-view-scene`, `view_scene.rs` and `view_pictures.rs` of `paged-renderer`, `view_surface.rs` of
  `paged-canvas`, `view_frame.rs` and `surface.rs` of `paged-gpu`, `ViewCanvas` of
  `paged-canvas-wasm`. Its first producer is `sheet-grid`.

## Context

A worksheet that fills the editor is not a page. It scrolls in panes, it has no size on paper, and
it shows while no document is open. Its cells were drawn by a second renderer in the browser: a 2D
canvas with the browser's own text. That painter measured and broke lines differently from the
engine, lacked what the engine has (comment markers, double borders), and had to be kept in step
with the table the same cells become on a page.

The engine must not learn what a workbook is. Its wasm has a budget, and the workbook stays in its
module.

## Decision

1. **A module describes one frame, the engine draws it.** `ViewScene` holds a size, a background, the
   faces its text names and a list of items in paint order: clips, filled and stroked paths,
   rectangles, text boxes and pictures. A fill is a colour, a gradient or a pattern whose tile is
   made once and repeated. Where the contours of a shape overlap, the shape has a hole. A picture and
   a text box can be turned about their middle, and a picture mirrored. It says nothing of cells, rows or sheets.
2. **The scene says what, the engine measures.** A text box carries its rectangle, how far its ink may
   reach, its alignment, whether it wraps, what a line too wide does, and its runs. It never carries
   glyph positions. So text on such a surface is shaped as text on a page is. What depends on a width
   is the scene's wish and the engine's work: a number that gives up decimals, then takes an exponent,
   then is `#` (`TooWide::Number`), text set smaller until it fits, a character repeated up to the
   box's end, text turned in its box, a text repeated as often as it fits (`HAlign::Repeated`), and lines
   as wide as their box or shared out over its height (`Justified`, `Distributed`). Where text goes over
   ruled lines (`ViewItem::Rules`), the engine leaves out the part of a line the letters would cross.
3. **Coordinates are points from the surface's corner.** The presenter applies zoom and device pixels,
   so a scene is the same at every zoom.
4. **The scene crosses as bytes.** The module's wasm encodes it (`ViewScene::encode`), and the
   engine's decodes it. The format has a version and reads nothing it does not know: a wrong length,
   index or clip is an error, never a partial frame. The two sides ship together.
5. **An object for each surface.** `CanvasWorker.newView()` answers a `ViewCanvas` with a canvas and a
   device of its own, so a worksheet, a grid in a panel and the pages can show at once and none takes
   another's. `present` shows the scene in the faces of the session and needs no document. It answers
   `false` when there is no device, as `presentFrame` does, and never draws in another way by itself.
   A lost device is asked for again on the same canvas (`recover`), as often as the host likes. A
   scene the engine cannot draw counts as lost too: an empty canvas would pass for a drawn one.
   `paint` answers the same frame as pixels, drawn without a GPU, for a host that wants that: a sheet
   on a page shows everywhere a page does.
6. **Shaped text is kept between frames** for as long as frames use it: a scrolling grid shapes the
   rows that come in and no others. The presenter keeps the drawn form too: a word in one colour is
   encoded once (`Stamps`) and placed where the frame has it. A frame is so encoded without the page's
   layers and without a copy of itself. A worksheet at half size on a large screen has 19,000
   letters, and encoding each of them again took most of a frame's time.
7. **What a frame lacks is named.** A face or a picture that is not there is reported
   (`ViewMisses`), and its text is set in the first face.
8. **Pictures are given once, by key.** A scene names a picture, says which part of it fills which box,
   whether it keeps its proportions, how opaque it is and which filters it goes through (the stack a
   page's picture has, as JSON). The host gives the surface the file's bytes (`setPicture`) when a
   frame asked for them (`picturesWanted`), and lets them go (`forgetPictures`). One the engine
   cannot read is not asked for again. Pixels are read and filtered by the code a page uses, so no 2D
   canvas takes part.
9. **A drawing is placed, not drawn again.** `ViewScene::place` puts one scene into another. A chart is
   described once in a box of its own, and each frame places it where the sheet has it.
   `ViewScene::draws_at` says whether a drawing has ink near a point, for a pointer over a shape.
10. **`measureText` needs no document either.** Without one it measures in the session's faces, as
   `present` sets them, so a module can size a column to its texts.

## Consequences

- Another module can draw a surface of its own without a renderer of its own.
- The display list is the engine's, so the same scene can be drawn on the CPU and compared with the
  GPU's.
- The engine's wasm grew by 36 KB and the sheet module's by 23 KB.
- The key is the module's: when it gives other bytes under a key it used before, the host has to give
  them again. `sheet-file` has the content's hash in its keys.
