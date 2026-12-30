# ADR 530 — Drawing shapes on the page, through the shared geometry and mapper

- **Status:** Accepted, 2026-11-08. Extends 526 and 527 ("shapes in xlsx drawings are preserved
  but not drawn, so there is nothing yet to lower"); builds on slide ADR 717 (`dml-geom`),
  slide ADR 722 (`dml-native`) and engine ADR 1047.
- **Scope:** `sheet-xlsx/src/parts/shapes.rs` (new), `sheet-xlsx/src/parts/pictures.rs`
  (`anchor_of`), `sheet-chart/src/native.rs` (`shape_look`), `sheet-file/src/session/shapes.rs` (new),
  `sheet-file/src/session/annotations.rs` (`place_anchor`), the host model's `lowered.ts`,
  `table-shapes.ts` (new) and `chart.ts` (`chartGradientMintOps`), the bundle's `lower.ts`.

## Context

An `xdr:sp` (a shape or text box) and an `xdr:cxnSp` (a line or connector) in a sheet's drawing
were preserved and never drawn: the page showed the table without the arrows, boxes and rules an
Excel author put over it. paged.slide draws the same DrawingML through two shared crates:
`dml-geom` evaluates the 187 presets and custom geometry to Bézier outlines, and `dml-native`
maps the paint (fills, gradients, outlines, effects) onto the engine's items.

## Decision

1. **Read.** `XlsxDocument::shapes_of` reads the anchors of a drawing that hold an `xdr:sp` or
   `xdr:cxnSp` directly (fallback shapes inside `mc:AlternateContent` stay unread, as the chart
   fallback text must): the anchor (the picture anchors, `anchor_of`), the preset (with its
   `a:avLst`) or custom geometry, the flips, the rotation and the size, and the fill, outline and
   effects through `paged_ooxml::drawingml::shape_properties`. What the shape leaves out comes
   from its `xdr:style`: the fill of `a:fillRef` and the outline of `a:lnRef` (colour, and the
   Office theme's three widths 0.5, 1 and 1.5 pt). Nothing is written; the drawing round-trips.
2. **Evaluate in Rust.** `dml_geom::preset` / `custom` evaluate the outline for the shape's box
   in pt. A flip mirrors it in the box, a rotation turns it about the box's centre, and a turned
   shape takes its own size (`a:ext`) centred in the anchor box it fills. The result is
   `PageShape`: items (one per `a:path`, several contours as `subpathStarts`) of anchors with
   their Bézier handles, and what the geometry paints of each (`filled`, `stroked`).
3. **One mapper.** `sheet_chart::native::shape_look` is `dml_native::native::Lowering::shape`:
   solid and gradient fills (a pattern as its mixed colour), the outline with its dash, cap and
   join, opacity and the effect list. Colours are `#RRGGBB`; what the engine cannot hold is a loss
   line, logged with the table lowering.
4. **Place.** `LoweredContent.shapes` (like `pictures`) reach the table's page art:
   `tableShapeOps` mints each colour and gradient once (the read-first ruling of every mint, and
   the swatches the same batch already mints are known), then per item an `insertPath` offset to
   the anchor cell and `nativeFxOps` for the paint. A path starts with no fill and no stroke; a
   contour the geometry marks unfilled or unstroked stays so. The paths are in the table's
   minted ids, so a refresh replaces them with the bars and pictures.

## Consequences

- Excel's rectangles, rounded boxes, arrows, stars, callouts, lines and elbow connectors, with
  their fill, outline, gradients, shadows and glow, draw on the page in the engine's native paths
  (editable, exported to PDF and IDML like any path).
- Known gaps, reported as losses, not faked: the text of a shape or text box is not drawn
  (its story needs a text frame sized to the text rectangle `dml-geom` already gives); a line's
  arrowheads; the shape's connection to cells it glues to; shapes inside a group (`xdr:grpSp`)
  and the in-frame grid, which draws neither shapes nor pictures through the engine.
- The preset definitions add about the size of the 187 outlines to the sheet wasm (the same
  embedded table paged.slide and paged.doc carry).
- The gradient's start is left to the engine's default placement (the page's spread origin is not
  at hand where the table's art is made); a linear gradient on a box that is not axis aligned
  therefore starts at the box corner.
- Evidence: `sheet-file/tests/it/w3_shapes.rs` (read, lowered paint, anchor box, turned and rounded
  outline, the page filter, losses), `packages/sheet-host-model/test/table-shapes.spec.ts`.

## Amendment (2026-11-11): a preset is the engine's live preset, and a shape is kept

Engine ADR 1096 makes an Office preset an engine live shape (`Polygon::preset`).

- **Lowered as the engine's preset.** `sheet-js` gives each item of a preset shape its
  `PresetShape` (the shape box centred in the anchor box, the flips, the item's part: `all`, or
  `fill` and `detail` for a preset with a stroke-only detail path; the shape id as the key) and
  draws its anchors with `paged_preset_geom::model::subpaths_in_box`, so they are what the engine
  draws. A rotation is the items' transform about the anchor box's centre, not baked into the
  anchors. A preset whose paths do not split into the engine's parts (a can's shaded lid, a
  cube's faces: two or more filled paths) and a custom geometry are drawn as before, turned in
  their anchors, without a preset. `table-shapes.ts` inserts the path as before and sets
  `frameShapePreset` (and `frameTransform` for a turned shape) in the same batch; the raw writes
  (`framePath`, `frameShapePreset`, `frameTransform`) take spread coordinates, so the page's
  origin (`PageSummary.pageOrigin`) is added to them, which also fixes a multi-contour shape on a
  page whose origin is not the spread's.
- **Kept, not redrawn.** Every shape item carries a stamp in the plugin's metadata
  (`{v: 1, data: {}, shape: {id, item, hash, sheet, table}}`: a `data` without cells, so no
  binding reader takes it; the engine refuses a label without one, which until 2026-12-30 kept a
  sheet with shapes off the page).
  A refresh reads the scene tree for the table's stamped items (`placedShapesIn`) and keeps a
  shape whose hash (of what the workbook draws) is unchanged as the user left it, draws one whose
  hash changed again, creates a missing one and removes one the workbook no longer has. The
  shapes' items are left out of the bar ids a refresh deletes. A stamp made in the one-batch
  placement cannot name its frame yet; the first refresh completes it.
- **Line ends.** A line's `a:headEnd` / `a:tailEnd` map through `dml_geom::heads::office_end`
  onto `startHead` / `endHead`, set as `frameStrokeStartOfficeHead` / `…EndOfficeHead`; the
  nearest InDesign arrowhead is set beside them (`frameStrokeStartArrowhead` / `…EndArrowhead`)
  for IDML. Sheet drew no heads before: an intended change.
- **Save.** `XlsxDocument::set_shape_preset` (session `set_shape_preset`, wasm
  `set_shape_preset`) writes a shape's `a:prstGeom` + `a:avLst` into its drawing part, every other
  byte kept; the bundle's `writeShapePresets` reads the page's live presets and calls it. The
  size and anchor of a resized shape are not written.
- Evidence: `sheet-file/tests/it/w3_shapes.rs` (the live preset, the detail part, the heads, the
  preset written into the drawing), `packages/sheet-host-model/test/table-shapes.spec.ts`.
