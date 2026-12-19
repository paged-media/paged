# ADR 1501 — A wrap zone has holes, turns inside out and skips the rows it covers; a contour from the picture; the side is a property

- **Status:** Accepted 2026-12-19.
- **Scope:** protocol 93, with ADR 1397 (no bump of its own). `paged-renderer` (`pipeline/wrap_zone.rs`: the
  zone's spans, holes and inside; `pipeline/wrap_alpha.rs`: a picture's alpha outline;
  `pipeline/geom.rs`: `WrapShape::invert`, `WrapContour`'s rings, the picture a frame holds;
  `pipeline/text_frame.rs`: a wrap plan's skipped rows; `build_engine.rs`), `paged-mutate`
  (`PropertyPath::FrameTextWrapSide`), `paged-canvas` (its read; the `wrapContour` lookup's
  holes, contour type and source), `paged-introspect` (the catalog row `frameTextWrapSide`).
  Amends [ADR 139](139-jump-object-and-next-column-wraps.md) and
  [ADR 151](151-which-side-text-wraps-to.md) (the side is written as well as read).

## Context

A wrap was one span per line band: the contour's or box's horizontal extent over the band,
subtracted from the line. The Text Wrap study (Direct Layout 18.23) needs what InDesign does with
a contour that has a hole, with Invert, and with an obstacle as wide as the column. Asked of
InDesign 2025 (two 228 pt columns at x 72–300 and 312–540, 10/14 text; a 200 pt square at
x 206–406, y 200–400 with an 80 pt hole at x 266–346, y 260–340, as one compound path):

- **A frame's own path.** A contour round an empty frame's path leaves its holes open to text
  (Include Inside Edges is implied; an empty frame has no contour options). A line band within
  the hole sets in two pieces per column: [72, 206] and [266, 300], [312, 346] and [406, 540]; a
  band across the outline's top or bottom edge is excluded whole.
- **A picture.** A contour from a picture's alpha channel or clipping path keeps text out of its
  holes unless Include Inside Edges is on, then opens them as a frame path does.
- **Invert.** An inverted contour holds text inside the outline and out of its holes: a line
  whose band lies clear of the shape vertically sets at full width; a band across an edge has
  no room and the line moves down; within, a line sets [206, 300] / [312, 406], or only the bars
  where the band meets the hole. An offset of 6 (read back as −6) erodes the outline by 6 and
  grows the holes by 6. InDesign 2025 ignores Invert for a contour round a frame that holds a
  picture (every contour type tried); it inverts a bounding box, picture or not, as the box
  deflated by the offsets.
- **Full width.** A bounding-box wrap across the whole frame (y 220–280) moves a line whose band
  it covers down a leading at a time until its band clears: lines at 184, 198, 212, then 296
  (310 with a bottom offset of 6). The engine dropped the slot, so the next line took its place
  without moving down.

## Decision

1. **Spans and holes.** A contour is closed and open rings (`WrapRing`: sampled points, its
   vertices, top and bottom). A ring is a hole when it lies inside an odd number of the other
   closed rings. Over a line band `[t, b]` the zone's spans are the merged extents of the outer
   rings, each grown by the reach (the larger side offset), minus the chords of open holes —
   the hole's span common to every y of the band, eroded by the reach (`eroded_chord` needs the
   band within `[top + reach, bottom − reach]`). Holes open for a frame's own path always and
   for a picture's contour with Include Inside Edges. `WrapShape::carve` subtracts each span
   from the line's segments, so a line can set in several pieces per column; with a side other
   than both sides the overall extent is excluded on that side as before.
2. **Invert.** `WrapShape::invert` is set for an Around wrap with `invert` (ADR 151's W0.3 kept
   it): for a box the zone is the box deflated by its offsets (edges inclusive); for a contour
   the outline's chords at the band (requiring the band within the outline eroded by the reach)
   minus the holes grown by the reach. An inverted wrap's offsets count inward whatever their
   sign: InDesign stores them negative, this editor's panel as typed. A band clear of the zone
   keeps the whole line; a band across its edge has no room (`Carve::NoRoom`). As in InDesign, a
   contour round a frame holding a picture is not inverted; the `wrapContour` lookup's
   `invertApplies` says so.
3. **Rows covered.** A line slot a wrap leaves with no room (`covered`) is skipped:
   `WrapPlan::skipped_before` lists, per skipped row, the index of the line that follows it, and
   `wrap_zone::skip_rows` moves every later line down a leading per row passed. A slot whose
   segments were narrowed but not emptied sets as before. The old rule that dropped a slot when a
   single wrap spanned the frame (and pulled the next line up into it) is gone.
4. **A contour from the picture.** For a frame that holds a picture, the contour type picks the
   outline: Same as Clipping, Photoshop Path and a user-modified path take the picture's saved
   clipping path through the image's transform; Alpha Channel traces the picture's alpha
   (`wrap_alpha`: box-filtered to at most 256 cells along the longer side, cut at half
   coverage, the cell edges joined into closed rings, holes included), once per picture.
   Graphic Frame, Bounding Box and an empty frame take the frame's path. A type the document
   cannot answer (Detect Edges, a path held only in the image file, a picture without alpha)
   falls back to the frame's path, and the `wrapContour` lookup's `contourSource` says
   `notAvailable` (else `frame`, `clippingPath`, `alphaChannel`), with `contourType`,
   `insideEdges`, each ring's `holes` flag and `openHoles`.
5. **The side.** `frameTextWrapSide` (`PropertyPath::FrameTextWrapSide`, IDML
   `TextWrapPreference/@TextWrapSide`) writes `TextWrap::side` with the IDML token
   (`BothSides`, `LeftSide`, `RightSide`, `SideTowardsSpine`, `SideAwayFromSpine`,
   `LargestArea`; empty clears it), one undo step; the inverse of a wrap's restore now carries
   it. Every property door has it (`setElementProperty`, `paged.set`, the plug-in SDK's
   `frameTextWrapSide`, `editor.*`). A group takes a side as it takes its
   other wrap properties (ADR 1397): its zone is its box, with no picture in it.

## Consequences

- Text wraps into a contour's holes and inside an inverted wrap; a full-width wrap pushes the
  lines below it down instead of drawing a line into it.
- A master page item's wrap does not yet read its picture: it wraps round the frame's path.
- Alpha is traced at the picture's resolution as decoded, not at InDesign's threshold and
  tolerance (it saves neither); Detect Edges is not traced.
