<!-- Written by `node tooling/ci/loss-codes.mjs --write` from loss-codes.json; edit the JSON. -->

# Loss and diagnostic codes

Every code the engine and the built-in modules put on a loss entry (`LossEntry { code,
count, severity, pages, items, message }`, engine ADR 1097) or a diagnostic, by the
component that emits it. The severity is how the construct fared: `info` (worth
knowing, nothing visible changed), `approximated` (carried with a visible difference)
or `dropped` (not carried). A code's message, when the producer words one, is shown
beside it; the meaning here is the code's, for a consumer that words it itself.

A code is its producer's own vocabulary (an annotation type, a mapper code, an SVG
construct, a Photoshop effect), so two components may use the same spelling for
different things: a code is read with its component. A `family` is a code built from
a value (`entity.<name>`: the DXF entity's name); a `deferral` is the worded reason
paged.doc's native skeleton leaves a block to the general path, which pours it, so
nothing is dropped (doc ADR 625).

The machine-readable list is [`loss-codes.json`](loss-codes.json).
`tooling/ci/loss-codes.mjs` (the `repository hygiene` job) fails when the source
emits a code this list lacks, when a listed code is emitted nowhere, and when a
listed severity does not cover the source's; `--write` brings the list to the tree,
keeping every meaning, and a new code fails until its meaning is written.

370 codes in 26 components.

## doc/docx-lower

| Code                       | Severity                    | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docx.tier<tier>` (family) | info, approximated, dropped | A Word construct not lowered natively, coded by the fidelity tier it belongs to (0 structure and direct formatting, 1 flow and sections, 2 tables and other structures, 3 notes, fields and the rest of the apparatus, 4 fidelity convergence); the message words it. The import's held counters (tracked changes, hidden runs, content controls, smart tags, direction wrappers, kept deleted marks) are reported this way, as tier 3. |

## doc/docx-skeleton

| Code                                                                | Severity | Meaning                                                                                                                                                    |
| ------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `a break's paragraph has other character properties` (deferral)     | info     | The native skeleton defers this block (a break's paragraph has other character properties); the general lowering path pours it, so nothing is dropped.     |
| `a stack of InDesign effects alone` (deferral)                      | info     | The native skeleton defers this block (a stack of InDesign effects alone); the general lowering path pours it, so nothing is dropped.                      |
| `an effect parameter is not a finite number` (deferral)             | info     | The native skeleton defers this block (an effect parameter is not a finite number); the general lowering path pours it, so nothing is dropped.             |
| `an effect with no native form here` (deferral)                     | info     | The native skeleton defers this block (an effect with no native form here); the general lowering path pours it, so nothing is dropped.                     |
| `an InDesign effect twice in the stack` (deferral)                  | info     | The native skeleton defers this block (an InDesign effect twice in the stack); the general lowering path pours it, so nothing is dropped.                  |
| `bookmark` (deferral)                                               | info     | The native skeleton defers this block (bookmark); the general lowering path pours it, so nothing is dropped.                                               |
| `bookmark, note or comment in a text box` (deferral)                | info     | The native skeleton defers this block (bookmark, note or comment in a text box); the general lowering path pours it, so nothing is dropped.                |
| `break inside a field` (deferral)                                   | info     | The native skeleton defers this block (break inside a field); the general lowering path pours it, so nothing is dropped.                                   |
| `break inside a paragraph` (deferral)                               | info     | The native skeleton defers this block (break inside a paragraph); the general lowering path pours it, so nothing is dropped.                               |
| `break inside a table cell's paragraph` (deferral)                  | info     | The native skeleton defers this block (break inside a table cell's paragraph); the general lowering path pours it, so nothing is dropped.                  |
| `chart` (deferral)                                                  | info     | The native skeleton defers this block (chart); the general lowering path pours it, so nothing is dropped.                                                  |
| `content control` (deferral)                                        | info     | The native skeleton defers this block (content control); the general lowering path pours it, so nothing is dropped.                                        |
| `drop cap` (deferral)                                               | info     | The native skeleton defers this block (drop cap); the general lowering path pours it, so nothing is dropped.                                               |
| `endnote in a table cell` (deferral)                                | info     | The native skeleton defers this block (endnote in a table cell); the general lowering path pours it, so nothing is dropped.                                |
| `floating objects placed on the page` (deferral)                    | info     | The native skeleton defers this block (floating objects placed on the page); the general lowering path pours it, so nothing is dropped.                    |
| `line feed in a table cell` (deferral)                              | info     | The native skeleton defers this block (line feed in a table cell); the general lowering path pours it, so nothing is dropped.                              |
| `link, field or comment` (deferral)                                 | info     | The native skeleton defers this block (link, field or comment); the general lowering path pours it, so nothing is dropped.                                 |
| `list item` (deferral)                                              | info     | The native skeleton defers this block (list item); the general lowering path pours it, so nothing is dropped.                                              |
| `note` (deferral)                                                   | info     | The native skeleton defers this block (note); the general lowering path pours it, so nothing is dropped.                                                   |
| `picture` (deferral)                                                | info     | The native skeleton defers this block (picture); the general lowering path pours it, so nothing is dropped.                                                |
| `picture look` (deferral)                                           | info     | The native skeleton defers this block (picture look); the general lowering path pours it, so nothing is dropped.                                           |
| `shape` (deferral)                                                  | info     | The native skeleton defers this block (shape); the general lowering path pours it, so nothing is dropped.                                                  |
| `SmartArt diagram` (deferral)                                       | info     | The native skeleton defers this block (SmartArt diagram); the general lowering path pours it, so nothing is dropped.                                       |
| `table cell outside the grid` (deferral)                            | info     | The native skeleton defers this block (table cell outside the grid); the general lowering path pours it, so nothing is dropped.                            |
| `table cell span outside the grid` (deferral)                       | info     | The native skeleton defers this block (table cell span outside the grid); the general lowering path pours it, so nothing is dropped.                       |
| `table grid too large` (deferral)                                   | info     | The native skeleton defers this block (table grid too large); the general lowering path pours it, so nothing is dropped.                                   |
| `table poured as text` (deferral)                                   | info     | The native skeleton defers this block (table poured as text); the general lowering path pours it, so nothing is dropped.                                   |
| `text box` (deferral)                                               | info     | The native skeleton defers this block (text box); the general lowering path pours it, so nothing is dropped.                                               |
| `text boxes` (deferral)                                             | info     | The native skeleton defers this block (text boxes); the general lowering path pours it, so nothing is dropped.                                             |
| `the document has an endnote story` (deferral)                      | info     | The native skeleton defers this block (the document has an endnote story); the general lowering path pours it, so nothing is dropped.                      |
| `tracked change` (deferral)                                         | info     | The native skeleton defers this block (tracked change); the general lowering path pours it, so nothing is dropped.                                         |
| `tracked paragraph change` (deferral)                               | info     | The native skeleton defers this block (tracked paragraph change); the general lowering path pours it, so nothing is dropped.                               |
| `tracked paragraph change on a paragraph a break splits` (deferral) | info     | The native skeleton defers this block (tracked paragraph change on a paragraph a break splits); the general lowering path pours it, so nothing is dropped. |

## draw/draw-dxf

| Code                     | Severity     | Meaning                                                                                                                      |
| ------------------------ | ------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `blend`                  | dropped      | A blend mode is left out.                                                                                                    |
| `clip`                   | approximated | Clipped content is written whole: DXF has no clipping.                                                                       |
| `entity.<name>` (family) | dropped      | A DXF entity type the reader does not import (the code carries the entity's name, `entity.SPLINE`, …), left out and counted. |
| `entity.notPlanar`       | dropped      | An entity drawn in a plane other than the drawing's is left out.                                                             |
| `fill.outline`           | approximated | A fill is written as its outline: DXF lines carry no fill.                                                                   |
| `filter`                 | dropped      | A filter effect is left out.                                                                                                 |
| `hatch.gradient`         | approximated | A gradient hatch is filled with its color.                                                                                   |
| `hatch.pattern`          | dropped      | A pattern hatch (hatching lines) is left out; solid fills are imported.                                                      |
| `hatch.unreadable`       | dropped      | A hatch whose boundary the reader cannot read is left out (the message says why).                                            |
| `image`                  | dropped      | An image is left out: DXF images link to files.                                                                              |
| `insert.array`           | dropped      | A block array of more than 10 000 copies is left out.                                                                        |
| `insert.budget`          | dropped      | Block references that place more than 500 000 entities in all are cut short.                                                 |
| `insert.depth`           | dropped      | Blocks nested more than eight deep are left out.                                                                             |
| `insert.mirrored`        | approximated | A block inserted upside down (negative extrusion) is drawn as seen from above.                                               |
| `insert.missing`         | dropped      | A reference to a block the file does not define is left out.                                                                 |
| `layer.off`              | dropped      | Entities on a layer that is off are left out.                                                                                |
| `mask`                   | dropped      | An opacity mask is left out.                                                                                                 |
| `opacity`                | dropped      | Opacity is left out: DXF entities are opaque.                                                                                |
| `paint.gradient`         | approximated | A gradient is written as its first color: DXF entities have one color.                                                       |
| `paint.pattern`          | approximated | A pattern paint is written as black: DXF entities have one color.                                                            |
| `paperSpace`             | dropped      | Paper space (layout) entities are left out; model space is imported.                                                         |
| `polyline.3d`            | approximated | A 3-D polyline is drawn flat, seen from above.                                                                               |
| `polyline.mesh`          | dropped      | A polygon or polyface mesh is left out.                                                                                      |
| `polyline.width`         | approximated | A polyline whose width varies along it is drawn at one width.                                                                |
| `spline.fitPoints`       | approximated | A spline stored by its fit points alone is drawn as a smooth curve through them.                                             |
| `spline.malformed`       | dropped      | A spline with inconsistent knots is left out.                                                                                |
| `spline.rational`        | approximated | A rational spline or one above degree 3 is drawn as cubic curves through its points and tangents.                            |
| `stroke.dash`            | dropped      | A dash pattern is left out: the line is solid.                                                                               |
| `stroke.weight`          | approximated | A stroke width is snapped to the nearest DXF line weight.                                                                    |

## engine/paged-canvas

| Code                                | Severity     | Meaning                                                                                                                                                                                                                                     |
| ----------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `idml.blendMode.photoshop`          | approximated | Blend mode \<value> on `<value>` (\<key>) is a Photoshop mode InDesign cannot store — IDML gets \<value>. Save as `.paged` to keep it.                                                                                                      |
| `idml.comment.replies`              | approximated | Comment thread `<value>` on story `<value>`: its \<replies> repl\<value> fold into the IDML note's text as paragraphs (`Author: text`) — a note has no replies. Save as `.paged` to keep the thread.                                        |
| `idml.comment.resolved`             | approximated | Comment thread `<value>` on story `<value>` is resolved — an IDML note has no resolved state, so it opens as an ordinary note.                                                                                                              |
| `idml.comment.textGone`             | dropped      | Comment thread `<value>` on a text range of story `<value>` is dropped — its text is gone, so it has no point to stand at as an IDML note. Save as `.paged` to keep it.                                                                     |
| `idml.comment.unanchored`           | dropped      | Comment thread `<value>` (\<what>\<replies>) on \<kind>\<target> is dropped — IDML's only comment is the note, a point in a story's text, and this thread has none. Save as `.paged` to keep it, or export PDF with comments.               |
| `idml.condition.missing`            | dropped      | Condition `<value>` (`<value>`) is missing from the export — the IDML exporter does not yet serialise a \<Condition> the source archive lacks.                                                                                              |
| `idml.condition.stale`              | approximated | Condition `<id>` exports Visible="\<got>" but the model says Visible="\<want>" — the IDML exporter does not yet patch a changed \<Condition>.                                                                                               |
| `idml.conditionSet.missing`         | dropped      | Condition set `<id>` is missing from the export — the IDML exporter does not yet serialise a \<ConditionSet> the source archive lacks.                                                                                                      |
| `idml.effect.order`                 | approximated | The order of the InDesign effects on \<kind> `<id>`\<on> differs from InDesign's fixed order — InDesign draws them in its own; the order is kept in the item's `paged:effectStack` label.                                                   |
| `idml.effect.unsupported`           | approximated | Effect `<value>` on \<kind> `<id>`\<on> has no IDML form — InDesign has its nine effects only; it is kept in the item's `paged:effectStack` label, which InDesign preserves and does not draw. Save as `.paged` to keep it visible ev…      |
| `idml.equation`                     | dropped      | An equation has no IDML form: it is left out of the IDML export, and the text around it closes up. Save as `.paged` to keep it.                                                                                                             |
| `idml.export.failed`                | dropped      | The IDML export itself failed (\<e>) — no construct below it could be measured.                                                                                                                                                             |
| `idml.export.unreadable`            | dropped      | The exported IDML does not re-parse (\<e>) — every construct is at risk and none below could be measured.                                                                                                                                   |
| `idml.fillRule.evenOdd`             | approximated | Even-odd fill rule on \<kind> `<value>` is a paged-native property — IDML fills non-zero and its contours cross, so no re-winding fills the same area; it exports filled non-zero. Save as `.paged` to keep it.                             |
| `idml.gradient.conic`               | approximated | Conic gradient `<gid>` is a paged-native paint — IDML has no conic gradient, so it exports as a linear one of the same stops. Save as `.paged` to keep it.                                                                                  |
| `idml.gradient.opacityStops`        | dropped      | The opacity stops of gradient `<value>` on \<value> `<id>` are a paged-native paint — IDML stops have no opacity and no equivalent gradient feather was written, so the fill exports opaque. Save as `.paged` to keep it.                   |
| `idml.gradient.stopColor`           | approximated | Stop \<value> of gradient `<gid>` carries its own color, which the exported gradient does not — the IDML exporter writes a changed source gradient as it was. Save as `.paged` to keep it.                                                  |
| `idml.gradient.strokeMode`          | approximated | The stroke gradient of \<value> `<id>` runs \<value> its path, a paged-native mapping — IDML strokes a gradient within the frame only, so it exports that way. Save as `.paged` to keep it.                                                 |
| `idml.gradient.strokeOpacityStops`  | dropped      | The opacity stops of gradient `<value>` on the stroke of \<value> `<id>` are a paged-native paint — IDML stops have no opacity (a feather would fade the whole object), so the stroke exports opaque. Save as `.paged` to keep it.          |
| `idml.group.missing`                | dropped      | Group `<value>` (\<value> member(s)) on spread `<value>` is missing from the export — the IDML exporter does not yet serialise \<Group> on a minted spread.                                                                                 |
| `idml.guide.missing`                | dropped      | Guide (\<value>) on spread `<value>` is missing from the export — the IDML exporter does not yet serialise \<Guide> elements the source spread lacks.                                                                                       |
| `idml.guide.stale`                  | approximated | Guide (\<value>) on spread `<value>` was removed from the model but the export still carries it — the IDML exporter does not yet drop deleted \<Guide> elements.                                                                            |
| `idml.hyperlink.destinationMissing` | dropped      | Hyperlink destination `<value>` (\<value>) is missing from the exported designmap.xml — the IDML exporter does not yet serialise a \<Hyperlink*Destination> the source archive lacks.                                                       |
| `idml.hyperlink.missing`            | dropped      | Hyperlink `<value>` (source `<value>`, destination `<value>`) is missing from the exported designmap.xml — the IDML exporter does not yet serialise a \<Hyperlink> the source archive lacks.                                                |
| `idml.hyperlink.sourceMissing`      | dropped      | Hyperlink `<value>`'s text source `<value>` wraps no run in the exported stories — the IDML exporter does not yet serialise \<HyperlinkTextSource> around the linked run.                                                                   |
| `idml.hyperlink.stale`              | approximated | Hyperlink `<value>` exports pointing at `<value>` instead of `<value>` — the IDML exporter does not yet patch a changed \<Hyperlink>.                                                                                                       |
| `idml.image.bytes`                  | dropped      | Image placed from bytes on `<value>` (\<value> bytes) is not in the export — an image placed from bytes has no IDML link to point at (IDML cannot embed pixels), so the frame exports empty.                                                |
| `idml.image.bytesLinked`            | approximated | Image bytes on `<value>` (\<value> bytes) are not in the export — IDML cannot embed pixels; the frame links to `<value>` instead, so InDesign re-reads the asset and any edit to the pixels is lost.                                        |
| `idml.image.link`                   | dropped      | Image link `<value>` on `<value>` is missing from the export — the IDML exporter does not yet serialise \<Image>/\<Link> for a placed image.                                                                                                |
| `idml.imageAdjustment.anchored`     | dropped      | An image filter stack on an anchored frame is a paged-native construct IDML cannot carry; InDesign shows the picture unadjusted and the stack is not kept.                                                                                  |
| `idml.imageAdjustment.label`        | approximated | Image filter stack on \<kind> `<value>` (\<value>) is a paged-native construct — IDML has no adjustment on a placed picture, so InDesign shows it unadjusted.                                                                               |
| `idml.legacy`                       | dropped      | A loss an older version kept as a plain sentence (before the codes); the sentence is the message.                                                                                                                                           |
| `idml.lineEnd.office`               | approximated | Office line ends on `<value>` have no IDML form — they are written as InDesign's nearest arrowheads.                                                                                                                                        |
| `idml.lineEnd.officeAnchored`       | dropped      | Office line ends on anchored frame `<id>` have no IDML form — the anchored frame keeps no line end, so InDesign shows the line without its heads.                                                                                           |
| `idml.liveShape.pie`                | info         | Pie angles (\<value>° to \<value>°) on oval `<value>` are a paged-native live shape — IDML draws the wedge as the oval's path, and the angles ride its `paged:liveShape` label: InDesign shows the pie but cannot edit its angles.          |
| `idml.mask.opacity`                 | dropped      | Opacity mask on `<target>` (artwork `<value>`) is a paged-native construct — IDML has no opacity-mask element, so the mask is dropped and its artwork exports as an ordinary item. Save as `.paged` to keep it.                             |
| `idml.media.poster`                 | approximated | A video or audio frame is a paged-native construct: InDesign is given the picture frame of its poster, with the medium in the frame's label, which paged reads back on reopen.                                                              |
| `idml.meshFill.label`               | approximated | The \<value> of \<kind> `<id>` is a paged-native paint — IDML has none, so InDesign shows the frame's swatch; the fill rides in the frame's label and a paged import restores it. Save as `.paged` to keep it everywhere.                   |
| `idml.meshFill.lost`                | dropped      | The \<value> of \<kind> `<id>` is a paged-native paint — IDML has none, and the label meant to carry it did not survive the export. Save as `.paged` to keep it.                                                                            |
| `idml.page.canvasPlacement`         | approximated | Page `<id>` is placed at [\<x>, \<y>] pt on the canvas (an artboard position) — IDML has no free page placement: InDesign stacks the spreads, so the page keeps its place in the page order\<shared> and opens in its default slot.         |
| `idml.pageItem.missing`             | dropped      | Page item `<value>` on spread `<value>` is missing from the export — the placed image it carried is lost with it.                                                                                                                           |
| `idml.pattern.label`                | approximated | The \<slot> of \<kind> `<id>` is the pattern swatch `<pid>`, a paged-native paint — IDML has none, so InDesign shows a stand-in swatch; the pattern rides in the frame's label and a paged import restores it. Save as `.paged` to ke…      |
| `idml.pattern.lost`                 | dropped      | The \<slot> of \<kind> `<id>` is the pattern swatch `<pid>`, a paged-native paint — IDML has none, and the label meant to carry it did not survive the export. Save as `.paged` to keep it.                                                 |
| `idml.pattern.unused`               | dropped      | The pattern swatch `<pid>` is used by no frame — IDML has no pattern swatch, so it is not written. Save as `.paged` to keep it.                                                                                                             |
| `idml.section.missing`              | dropped      | Section `<value>` (PageStart `<value>`) is missing from the exported designmap.xml — the IDML exporter does not yet serialise a \<Section> the source archive lacks.                                                                        |
| `idml.section.stale`                | approximated | Section `<value>` exports with stale attributes (\<value>) — the IDML exporter does not yet patch a changed \<Section>.                                                                                                                     |
| `idml.spread.missing`               | dropped      | Spread `<value>` is missing from the export — its \<value> guide(s) are lost with it.                                                                                                                                                       |
| `idml.story.missing`                | dropped      | Story `<value>` is missing from the export entirely (\<value> characters, \<value> table(s)) — its text, tables and links are all lost.                                                                                                     |
| `idml.story.text`                   | approximated | Story `<value>` exports with different text: \<value> paragraph(s) / \<value> character(s) in the model, \<value> / \<value> in the export — the IDML exporter re-serialised a run it could not match (a split run, a lost paragraph mark). |
| `idml.story.unplaced`               | dropped      | Story `<value>` (\<value> chars, \<value> tables) is referenced by no frame — dropped from the export; delete it or place it.                                                                                                               |
| `idml.table.cellText`               | approximated | A table cell exports with text different from the model's; the message names the cell.                                                                                                                                                      |
| `idml.table.missing`                | dropped      | Table `<value>` (\<value>×\<value>) in story `<value>` is missing from the export — the IDML exporter does not yet serialise a table inside a \<value>.                                                                                     |
| `idml.table.shape`                  | approximated | Table `<value>` in story `<value>` exports as \<value>×\<value> but the model has \<value>×\<value> — the IDML exporter does not yet patch table structure.                                                                                 |
| `idml.vectorEffect.baked`           | approximated | A live vector effect has no IDML form: the effected outline is written, the source and the live stack ride the item's labels and come back when paged reopens the file.                                                                     |
| `idml.vectorEffect.unwritten`       | dropped      | The Pathfinder effect on group `<value>` is not written — the group holds a text frame, a group or a symbol instance, which IDML cannot replace by one outline.                                                                             |
| `psd.layer`                         | dropped      | A Photoshop layer could not be placed; the message names the layer and why.                                                                                                                                                                 |

## engine/paged-export-pdf

| Code                      | Severity     | Meaning                                                                                                                                  |
| ------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `blend_mode_rasterized`   | dropped      | A blend mode has no PDF equivalent; the group is drawn as a raster of its composite with what lies under it.                             |
| `effect_not_rasterized`   | dropped      | An object's blur, noise or color adjustment has no PDF form and this build cannot rasterise it; the object is written without it.        |
| `effect_rasterized`       | dropped      | An object's blur, noise or color adjustment has no PDF form; it is drawn as an image at the effect resolution.                           |
| `font_not_embeddable`     | dropped      | A font's licence forbids embedding; its runs are written as vector outlines (visually faithful, not selectable or searchable).           |
| `image_missing_bytes`     | dropped      | A placed image had no usable bytes; a placeholder is drawn.                                                                              |
| `omitted_by_standard`     | dropped      | A PDF/X-1a or X-3 export left out what its standard does not allow: the links and comments inside the page, a tagged structure.          |
| `transparency_rasterized` | approximated | A PDF/X-1a or X-3 export drew a region where transparency acts as an image of the page there, at the resolution the finding names.       |
| `transparency_vectorized` | info         | A PDF/X-1a or X-3 export replaced a transparent object by opaque vector pieces in the colours it composites to; nothing visible changed. |

## engine/paged-model

| Code                    | Severity     | Meaning                                                                                                                                                      |
| ----------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `idml.appearance.baked` | approximated | An appearance with more paints than IDML's one fill and one stroke is written as its first paints; the full appearance rides a label for paged to read back. |

## engine/paged-mutate

| Code                        | Severity | Meaning                                                                                                                                                                                                               |
| --------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `idml.symbol.empty`         | dropped  | Symbol instance `<id>` of "\<value>" has no artwork to write.                                                                                                                                                         |
| `idml.symbol.expanded`      | dropped  | Symbol instance `<id>` of "\<value>" is written as its artwork — IDML has no symbols; the link is kept in a label and comes back when paged reopens the file\<extra>.                                                 |
| `idml.symbol.missing`       | dropped  | Symbol instance `<id>` names a symbol the document lacks (`<value>`) — it draws nothing and is not written.                                                                                                           |
| `idml.theme.flattened`      | info     | Theme "\<value>" is written as plain swatches — IDML has no theme; the link of \<n_links> swatch(es) and \<n_fonts> style(s) to it is kept in the document label \<value> and comes back when paged reopens the file. |
| `idml.theme.sourceTooLarge` | dropped  | The theme's original part is over 64 KiB and is not kept in the IDML (the format scheme it holds is lost on a round trip through IDML).                                                                               |
| `idml.theme.unlinkedSwatch` | dropped  | Swatches that follow a theme slot but are not process RGB or CMYK swatches lose that link in IDML.                                                                                                                    |

## engine/paged-pdf-annots

| Code                            | Severity | Meaning                                                                                                                                               |
| ------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `(no subtype)`                  | dropped  | A PDF annotation with no /Subtype, which the comment import does not read.                                                                            |
| `<annotation subtype>` (family) | dropped  | A PDF annotation of a type the comment import does not read (the code is its /Subtype: Link, Stamp, Widget, …), or one that has no place on the page. |
| `reply:Group`                   | dropped  | An annotation grouped with another (/RT /Group) is not a reply; its text is not imported.                                                             |
| `state`                         | dropped  | A state annotation whose target is not an imported comment.                                                                                           |
| `state:<model>` (family)        | dropped  | A review state of a state model the comment model has no field for (only /Review is carried); the annotation is kept in the thread's source.          |

## engine/paged-ps

| Code                        | Severity     | Meaning                                                                                                                   |
| --------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `eps.color.cieBased`        | approximated | CIE-based color (approximated).                                                                                           |
| `eps.filter`                | dropped      | A PostScript decode filter the interpreter does not implement (the message names it); the art that needs it is not drawn. |
| `eps.font.type0`            | dropped      | A composite (Type 0) font, which the interpreter does not draw.                                                           |
| `eps.font.type1Charstring`  | dropped      | Malformed Type 1 charstring.                                                                                              |
| `eps.font.type3Charpath`    | dropped      | Charpath of a Type 3 font.                                                                                                |
| `eps.function.type4`        | dropped      | A PostScript calculator function (type 4), which the interpreter does not evaluate.                                       |
| `eps.image.patternMask`     | approximated | Imagemask with a pattern.                                                                                                 |
| `eps.image.type`            | dropped      | An image dictionary type the interpreter does not read (the message names it).                                            |
| `eps.paint.patternStroke`   | approximated | A stroke painted with a pattern, which the interpreter does not draw.                                                     |
| `eps.path.encodedRects`     | dropped      | Encoded number string rectangles.                                                                                         |
| `eps.pattern.tooManyCells`  | approximated | Tiling pattern with too many cells.                                                                                       |
| `eps.shading.type`          | dropped      | A shading type the interpreter does not draw (the message names it).                                                      |
| `eps.text.encodedPositions` | approximated | Encoded number string positions.                                                                                          |

## engine/paged-psd-fx

| Code                   | Severity     | Meaning                                                                                              |
| ---------------------- | ------------ | ---------------------------------------------------------------------------------------------------- |
| `Bevel & Emboss`       | approximated | The Texture pane of a Bevel & Emboss is kept but not drawn.                                          |
| `psd.adjustment`       | dropped      | A Photoshop adjustment layer: a frame has no adjustment of what lies under it, so it is not carried. |
| `psd.blending-options` | dropped      | A layer's advanced blending options have no native form (the message names which, and the layer).    |
| `psd.clipping`         | approximated | A clipping-mask layer is placed unclipped.                                                           |
| `psd.group`            | approximated | A layer group's opacity and blend mode are not carried; its layers are placed on their own.          |
| `psd.group-mask`       | dropped      | A layer group's mask is not carried.                                                                 |
| `psd.hidden`           | info         | A hidden layer (not placed).                                                                         |
| `psd.vector-mask`      | dropped      | A layer's vector mask is not carried.                                                                |

## engine/paged-renderer

| Code                              | Severity     | Meaning                                                                                                                                                                                      |
| --------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `idml.import.clippingPath`        | approximated | A placed image's clipping path is not applied; the image is drawn unclipped.                                                                                                                 |
| `idml.import.cmykProfileMissing`  | approximated | The CMYK profile the document asks for is not available on this surface; its CMYK and spot colours are converted with the profile the file declares, or by formula when that is missing too. |
| `idml.import.contentUnrenderable` | dropped      | Placed content has no interpreter here (a format the engine cannot draw), so it is not shown.                                                                                                |
| `idml.import.drawnFromPreview`    | approximated | Placed art is drawn from its embedded preview, not from the art itself.                                                                                                                      |
| `idml.import.fontSubstituted`     | approximated | A font the document sets text in is not available; a substitute face sets it.                                                                                                                |
| `idml.import.imageUndecoded`      | dropped      | A placed graphic's bytes do not decode, so the frame shows no image.                                                                                                                         |
| `idml.import.linkMissing`         | dropped      | A placed graphic's link resolves to nothing, so the frame shows no image.                                                                                                                    |
| `idml.import.nestedFrame`         | dropped      | A frame nested in another frame in a way this editor cannot hold was left out.                                                                                                               |
| `idml.import.pageNumbering`       | info         | Page numbers are computed by a fallback rule, not the section's own numbering.                                                                                                               |

## engine/paged-svg

| Code                     | Severity              | Meaning                                                                                                                          |
| ------------------------ | --------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `blend.group`            | approximated          | A clipped or masked group's blend mode is applied to each of its items.                                                          |
| `blend.nested`           | approximated          | A blend mode over an item that blends itself keeps the inner one.                                                                |
| `blend.plusLighter`      | approximated          | The plus-lighter blend mode, which the document model does not have, is drawn as Normal.                                         |
| `clip.compound`          | approximated          | A clip path of several even-odd shapes clips by their non-zero union.                                                            |
| `clip.empty`             | approximated          | A clip path with no shape is ignored (the content shows unclipped).                                                              |
| `clip.group`             | dropped               | A clip over a group could not be applied; the group shows unclipped.                                                             |
| `clip.nested`            | approximated          | A clip path inside a clip path is ignored.                                                                                       |
| `effect.bevel`           | dropped               | A bevel and emboss is left out.                                                                                                  |
| `effect.dropShadow`      | approximated          | A drop shadow's spread and noise are not written.                                                                                |
| `effect.feather`         | dropped               | A feather (soft edge) is left out.                                                                                               |
| `effect.gradientFeather` | approximated, dropped | An elliptical radial gradient feather is written as a circle.                                                                    |
| `effect.innerGlow`       | dropped               | An inner glow is left out.                                                                                                       |
| `effect.innerShadow`     | dropped               | An inner shadow is left out.                                                                                                     |
| `effect.outerGlow`       | dropped               | An outer glow is left out.                                                                                                       |
| `effect.satin`           | dropped               | A satin effect is left out.                                                                                                      |
| `filter`                 | dropped               | A filter effect (blur, shadow, color matrix, …) is left out; the content is kept.                                                |
| `gradient.conic`         | approximated          | A conic (sweep) gradient is written as its mean color (SVG has no conic gradient).                                               |
| `gradient.focal`         | approximated          | A radial gradient's focal point is moved to its centre.                                                                          |
| `gradient.radialSkew`    | approximated          | A radial gradient under a skew or an uneven scale is drawn as a circle.                                                          |
| `gradient.spread`        | approximated          | A gradient that reflects or repeats is drawn padded.                                                                             |
| `gradient.stopOpacity`   | approximated          | A gradient's stop opacity is drawn as a gradient feather, which fades the stroke too.                                            |
| `gradient.stroke`        | approximated          | A stroke gradient keeps its angle and length; its start is the shape's default.                                                  |
| `group.knockout`         | approximated          | A knockout group is written as an ordinary group (SVG has no knockout).                                                          |
| `image.external`         | dropped               | An image that links to a file outside the SVG is left out (only embedded data: images import).                                   |
| `image.undecoded`        | dropped               | An image with no pixels is left out.                                                                                             |
| `list.unbalanced`        | approximated          | A clip, group or mask that does not close where it opened is closed early.                                                       |
| `mask.complex`           | dropped               | A mask of several shapes or of text is left out; the content shows unmasked.                                                     |
| `mask.empty`             | approximated          | An empty mask is ignored (the content shows unmasked).                                                                           |
| `mask.invert`            | approximated          | An inverted mask is written with an inverting filter on its artwork; where the artwork paints nothing, the content stays hidden. |
| `mask.nested`            | approximated          | A mask on a mask is ignored.                                                                                                     |
| `mask.perItem`           | approximated          | A mask over several items masks each item on its own (overlaps differ where the mask is partial).                                |
| `mask.target`            | dropped               | A mask over text or a group could not be applied; the content shows unmasked.                                                    |
| `mesh.rasterized`        | approximated          | A gradient mesh or freeform gradient is written as a picture of it.                                                              |
| `opacity.group`          | approximated          | A clipped or masked group's opacity is applied to each of its items (overlaps show through).                                     |
| `overprint`              | approximated          | Overprint is written as ordinary paint.                                                                                          |
| `paintOrder`             | approximated          | A stroke painted under its fill (paint-order) is drawn over it.                                                                  |
| `path.nonFinite`         | dropped               | A path with a coordinate that is not a number is left out.                                                                       |
| `path.openCompound`      | approximated          | A filled shape with several contours, some open, draws its open contours closed.                                                 |
| `pattern.effect`         | dropped               | A filter, a mask or a blend mode inside a pattern is left out; the shapes are kept.                                              |
| `pattern.gradient`       | approximated          | A gradient inside a pattern is drawn in its mean color.                                                                          |
| `pattern.nested`         | dropped               | A pattern inside a pattern is left out; the rest of the tile is kept.                                                            |
| `pattern.opacity`        | approximated          | Opacity inside a pattern is applied to the whole pattern, or mixed with white where its shapes differ in it.                     |
| `pattern.picture`        | dropped               | A picture inside a pattern is left out; the rest of the tile is kept.                                                            |
| `pattern.size`           | dropped               | A pattern of no size, or of too many shapes, is left out.                                                                        |
| `pattern.stroke`         | approximated          | A stroke pattern skewed against its shape's fill pattern is drawn on the fill's axes.                                            |
| `stroke.dashOffset`      | approximated          | A dash offset is dropped: the dashes start at the path's start.                                                                  |
| `stroke.marks`           | approximated          | A stroke style's marks are written as dashes.                                                                                    |
| `stroke.miterClip`       | approximated          | A miter-clip join is drawn as a miter join.                                                                                      |
| `stroke.nonUniform`      | approximated          | A stroke under a skew or an uneven scale is drawn at its mean width.                                                             |
| `text.noFont`            | dropped               | Text is left out: no font is available to lay it out (register a document font).                                                 |
| `text.outlined`          | approximated          | A glyph whose font or character is not known is written as its outline.                                                          |

## publish/pdf-bundle

| Code            | Severity | Meaning                                                                                                                                     |
| --------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `aiPrivate`     | dropped  | An Illustrator file's own data (live effects, symbols, appearance, type on a path) is not read; it arrives as the file's PDF part draws it. |
| `colours`       | dropped  | Every placement: colors arrive as RGB; the file's CMYK, spot and Lab colors were converted.                                                 |
| `outlinedFonts` | dropped  | Fonts the document does not have, so the text set in them is drawn as outlines (the message names them).                                    |

## publish/pdf-import

| Code                         | Severity | Meaning                                                                                   |
| ---------------------------- | -------- | ----------------------------------------------------------------------------------------- |
| `gradient.nonuniform`        | dropped  | A gradient was placed under an uneven scale.                                              |
| `image.stencil_pattern`      | dropped  | A pattern-painted image mask was painted grey.                                            |
| `image.undecodable`          | dropped  | A image could not be decoded and was left out.                                            |
| `mask.backdrop`              | dropped  | A soft mask's backdrop color was not carried.                                             |
| `mask.complex_dropped`       | dropped  | A soft mask of several objects was left out; the masked artwork shows unmasked.           |
| `mask.nested_dropped`        | dropped  | A mask under another mask was left out.                                                   |
| `mask.per_item`              | dropped  | A soft mask over several objects was applied to each object on its own.                   |
| `mask.text_target`           | dropped  | A masked text frame shows unmasked (a text frame cannot take an opacity mask).            |
| `mask.too_deep`              | dropped  | A nested soft mask was left out.                                                          |
| `mask.transfer`              | dropped  | A soft mask's transfer function was not carried.                                          |
| `pattern.tiling_expanded`    | dropped  | A pattern fill was expanded into copies of its tile.                                      |
| `pattern.tiling_flattened`   | dropped  | A pattern fill with too many tiles was filled with the tile's color.                      |
| `pattern.too_deep`           | dropped  | A nested pattern was left out.                                                            |
| `shading.degenerate`         | dropped  | A gradient without a length was sampled to an image.                                      |
| `shading.focal_sampled`      | dropped  | A radial gradient with a moved centre was sampled to an image.                            |
| `shading.function_sampled`   | dropped  | A function shading was sampled to an image.                                               |
| `shading.mesh_background`    | dropped  | A mesh shading has a background color the native mesh does not paint.                     |
| `shading.mesh_function`      | dropped  | A mesh shading maps its colors through a curve; the native mesh blends the corner colors. |
| `shading.mesh_patches`       | dropped  | A mesh arrives as separate patches, not as one editable grid.                             |
| `shading.mesh_sampled`       | dropped  | A mesh shading was sampled to an image.                                                   |
| `shading.mesh_too_large`     | dropped  | A mesh shading with too many patches was sampled to an image.                             |
| `shading.no_extend`          | dropped  | A gradient stops at its ends in the PDF; the native gradient continues its end colors.    |
| `shading.skewed_sampled`     | dropped  | A skewed radial gradient was sampled to an image.                                         |
| `stroke.dash_phase`          | dropped  | A dash pattern starts at an offset that native dashes do not carry.                       |
| `stroke.gradient`            | dropped  | A gradient stroke was given its first color.                                              |
| `stroke.hairline`            | dropped  | A hairline was given a width of 0.25 pt.                                                  |
| `stroke.nonuniform`          | dropped  | A stroke was drawn under an uneven scale; the width is an average.                        |
| `stroke.pattern`             | dropped  | A patterned stroke was given a solid color.                                               |
| `text.invisible`             | dropped  | A run of invisible text (a scan's text layer) was left out.                               |
| `text.missing_font`          | dropped  | A text frame is set in a font the document lacks and will show a substitute.              |
| `text.missing_font_outlined` | dropped  | A text frame in a font the document lacks was placed as outlines.                         |
| `text.nonuniform_scale`      | dropped  | A text frame was placed under an uneven scale; the type is scaled evenly.                 |
| `text.pattern_fill`          | dropped  | A run of pattern-filled text was set in black.                                            |
| `text.rotated_outlined`      | dropped  | A rotated text frame was placed as outlines.                                              |
| `text.stroked`               | dropped  | A run of outlined text keeps only its fill.                                               |
| `text.type3_as_paths`        | dropped  | A Type 3 glyph run arrived as paths.                                                      |
| `text.unmatched_outlined`    | dropped  | A text run the text reader did not recover was placed as outlines.                        |

## publish/publish-bundle

| Code  | Severity | Meaning                                                                                |
| ----- | -------- | -------------------------------------------------------------------------------------- |
| `pdf` | info     | A PDF export diagnostic the typed findings do not already state, shown as an info row. |

## shared/dml-native

| Code                             | Severity     | Meaning                                                                                             |
| -------------------------------- | ------------ | --------------------------------------------------------------------------------------------------- |
| `dml.3d.bevelBottom`             | dropped      | A bottom bevel or an extrusion seen at an angle is not drawn.                                       |
| `dml.3d.camera`                  | dropped      | A 3-D rotation or perspective camera is not carried: the shape is drawn seen from the front.        |
| `dml.3d.contour`                 | dropped      | A 3-D contour is not drawn.                                                                         |
| `dml.blur.grow`                  | approximated | A:blur grow="0" is drawn past the shape's edge (the engine's blur grows).                           |
| `dml.effect.unread`              | dropped      | A DrawingML effect the mapper does not read is not carried (the message names it).                  |
| `dml.fill.picture`               | dropped      | A picture fill of a shape is not carried (drawn unfilled).                                          |
| `dml.fillRule.evenOdd`           | approximated | A geometry of several paths, one of which fills even-odd, is filled non-zero.                       |
| `dml.gradient.path`              | approximated | A DrawingML path gradient is drawn another way (the resolver's note words it).                      |
| `dml.gradient.tile`              | approximated | A DrawingML gradient's tile rectangle is not applied; the gradient fills the shape.                 |
| `dml.line.gradient`              | approximated | A gradient line is drawn in its first color (lines take no gradient yet).                           |
| `dml.line.translucent`           | approximated | A translucent line is drawn opaque (no stroke opacity carried yet).                                 |
| `dml.line.triple`                | approximated | A triple line (cmpd="tri") is drawn single.                                                         |
| `dml.overlay.gradient`           | dropped      | A gradient fill overlay is not carried (PowerPoint does not draw it).                               |
| `dml.overlay.pattern`            | approximated | A pattern fill overlay is drawn as the mix of its two colors (no pattern paint yet).                |
| `dml.overlay.picture`            | dropped      | A picture fill overlay is not carried.                                                              |
| `dml.pattern.mix`                | approximated | Pattern fill drawn as the mix of its two colors (no pattern paint yet).                             |
| `dml.pattern.tiles`              | approximated | Pattern fill drawn as a picture of its tiles (no pattern paint on main); written back as it was.    |
| `dml.picture.adjustment`         | dropped      | A picture adjustment element is not carried on the native lane (the message names it).              |
| `dml.picture.blur`               | dropped      | Picture effect a:blur is not carried (the picture's pixel size is not known here).                  |
| `dml.picture.blurScale`          | dropped      | A picture blur is not saved (the picture's pixel size is not known).                                |
| `dml.picture.blurWide`           | approximated | A picture blur wider than 64 pixels (σ) is drawn at 64.                                             |
| `dml.picture.clrChangeTolerance` | approximated | A color replace's tolerance is not saved (a:clrChange matches one color).                           |
| `dml.picture.clrReplAlpha`       | dropped      | A:clrRepl's transparency is not carried (the color replaces opaquely, the picture's alpha kept).    |
| `dml.picture.effect`             | dropped      | A picture effect with no image adjustment for it is not carried (the message names it).             |
| `dml.picture.grayTint`           | approximated | A tinted black & white is saved without its tint (Office has a:grayscl only).                       |
| `dml.picture.grayWeights`        | approximated | A black & white with its own range weights is saved as a:grayscl (Office's luma weights).           |
| `dml.picture.hslRanges`          | dropped      | A hue/saturation's color ranges and colorize are not saved (a:hsl is the master row).               |
| `dml.picture.tint`               | dropped      | Picture effect a:tint is not carried (no equivalent image adjustment).                              |
| `dml.picture.unsaved`            | dropped      | A picture adjustment with no DrawingML form is shown but not saved back.                            |
| `dml.reflection.distorted`       | dropped      | A reflection's direction, scale, skew or fade start are not carried: drawn as a mirror image below. |
| `dml.resolve`                    | approximated | A DrawingML paint the resolver draws another way (its note words how).                              |
| `dml.shadow.distorted`           | dropped      | A shadow's scale and skew are not carried: drawn undistorted.                                       |
| `dml.shadow.preset`              | approximated | A preset shadow is drawn as a plain drop shadow.                                                    |
| `dml.shadow.presetBeside`        | dropped      | A preset shadow beside an outer shadow is not drawn.                                                |

## sheet/sheet-chart

| Code                     | Severity     | Meaning                                                                   |
| ------------------------ | ------------ | ------------------------------------------------------------------------- |
| `dml.line.gradient`      | approximated | A gradient line is drawn in its first color (lines take no gradient yet). |
| `xlsx.chart.patternLine` | approximated | A pattern line is drawn in its foreground color.                          |

## sheet/sheet-js

| Code                 | Severity | Meaning                                                               |
| -------------------- | -------- | --------------------------------------------------------------------- |
| `xlsx.shape.lineEnd` | dropped  | A shape's line end of a type the engine has no head for is not drawn. |
| `xlsx.shape.text`    | dropped  | The text of a shape is not drawn on the page yet.                     |

## slide/pptx-core

| Code          | Severity | Meaning                                                                                                                     |
| ------------- | -------- | --------------------------------------------------------------------------------------------------------------------------- |
| `pptx.legacy` | dropped  | A loss an older paged.slide kept as a plain sentence (before the codes); the sentence is the message, its `(×n)` the count. |

## slide/pptx-export

| Code                           | Severity              | Meaning                                                                                                 |
| ------------------------------ | --------------------- | ------------------------------------------------------------------------------------------------------- |
| `pptx.export.chart`            | dropped               | A chart that is not in this deck is not exported.                                                       |
| `pptx.export.chartData`        | dropped               | A chart's edited data could not be written; its data is written as the deck had it.                     |
| `pptx.export.contentEdits`     | dropped               | Edits to what is on a slide are not exported; the slide is written as the deck had it.                  |
| `pptx.export.copy`             | dropped               | A shape copied in the editor is not written (the message names it).                                     |
| `pptx.export.deadLinks`        | approximated          | Links to a deleted slide are removed from a part.                                                       |
| `pptx.export.document`         | dropped               | The document could not be read; slides are written as the deck had them.                                |
| `pptx.export.editorSlide`      | dropped               | A slide made in the editor is not exported (the export needs the document).                             |
| `pptx.export.foreignSlide`     | dropped               | A page whose slide is not in this deck is not exported.                                                 |
| `pptx.export.group`            | dropped               | A group whose placement cannot be written as a transform is not written.                                |
| `pptx.export.layoutDelete`     | dropped               | A deleted layout is kept because a slide still uses it.                                                 |
| `pptx.export.link`             | dropped               | A text link the export cannot write is left out.                                                        |
| `pptx.export.masterDelete`     | dropped               | Deleting a slide master is not exported; the master is kept.                                            |
| `pptx.export.masterShapes`     | dropped               | A master's shapes could not be written from the document; they are written as the deck had them.        |
| `pptx.export.media`            | approximated, dropped | A medium of a kind the export cannot write is left out.                                                 |
| `pptx.export.mediaPlay`        | approximated          | A medium that plays automatically on a slide with animations plays when it is clicked.                  |
| `pptx.export.mediaTiming`      | dropped               | The timing of a medium could not be written.                                                            |
| `pptx.export.notes`            | dropped               | A notes slide has no body placeholder, so the notes are not written.                                    |
| `pptx.export.pictureFrame`     | dropped               | A picture frame reshaped in the editor is written as the deck had it.                                   |
| `pptx.export.placeholderStyle` | dropped               | The text style of a placeholder is not written.                                                         |
| `pptx.export.properties`       | dropped               | Edited shape properties the export cannot write are left as the deck had them (the message lists them). |
| `pptx.export.shape`            | dropped               | A shape the export could not write is left out (the message says why).                                  |
| `pptx.export.slide`            | dropped               | A slide could not be written from the document; it is written as the deck had it.                       |
| `pptx.export.smartartText`     | dropped               | A SmartArt node's formatting edit is not written; its text is.                                          |
| `pptx.export.tableGrid`        | dropped               | A table whose rows, columns or merges changed is written with the deck's grid.                          |
| `pptx.export.text`             | approximated          | Text formatting the export cannot write is approximated (the message names what).                       |
| `pptx.export.theme`            | dropped               | A theme has no color or font scheme to write; it is written as the deck had it.                         |
| `pptx.export.timing`           | dropped               | Animation timing of a shape that is no longer on the slide is dropped.                                  |
| `pptx.export.unreadablePart`   | dropped               | A written part does not read back; the part is kept as it was.                                          |

## slide/pptx-import

| Code                       | Severity     | Meaning                                                                                   |
| -------------------------- | ------------ | ----------------------------------------------------------------------------------------- |
| `pptx.chart.sheetLayout`   | approximated | A chart type drawn by paged.sheet's chart engine, not by PowerPoint's own layout.         |
| `pptx.comments.authors`    | dropped      | The comment authors part could not be read.                                               |
| `pptx.comments.unreadable` | dropped      | A slide's comments part could not be read.                                                |
| `pptx.effect.unsupported`  | dropped      | A DrawingML effect the import does not carry (the message names it).                      |
| `pptx.font.embedded`       | approximated | An embedded font could not be used; text set in it is drawn in a substitute.              |
| `pptx.frame.unknown`       | dropped      | A graphic frame of a kind the import does not model (the message gives its URI).          |
| `pptx.media.noMedium`      | dropped      | A video or audio picture names no medium.                                                 |
| `pptx.part.chart`          | dropped      | A chart part could not be read; the chart is not drawn.                                   |
| `pptx.part.diagram`        | dropped      | A SmartArt diagram part could not be read; the diagram is not drawn.                      |
| `pptx.part.layout`         | dropped      | A slide layout part could not be read; slides on it lose what it gives them.              |
| `pptx.part.master`         | dropped      | A slide master part could not be read; its layouts and what it gives the slides are lost. |
| `pptx.part.slide`          | dropped      | A slide part could not be read; the slide is not imported.                                |
| `pptx.part.tableStyles`    | dropped      | The table styles part could not be read; tables are drawn without their styles.           |
| `pptx.part.theme`          | dropped      | A theme part could not be read; theme colors and fonts fall back to defaults.             |
| `pptx.rel.master`          | dropped      | A slide master relationship does not resolve.                                             |
| `pptx.rel.slide`           | dropped      | A slide's relationship does not resolve.                                                  |
| `pptx.shape.unknown`       | dropped      | A shape element the import does not model (the message names it).                         |
| `pptx.smartart.noDrawing`  | dropped      | A SmartArt diagram has no drawing; not drawn.                                             |

## slide/slide-bundle

| Code          | Severity | Meaning                                                                                                   |
| ------------- | -------- | --------------------------------------------------------------------------------------------------------- |
| `pptx.legacy` | dropped  | A loss an older paged.slide kept as a plain sentence, read by the bundle the same way as the Rust reader. |

## slide/slide-native

| Code                   | Severity | Meaning                                                              |
| ---------------------- | -------- | -------------------------------------------------------------------- |
| `pptx.link.target`     | dropped  | A text link to something that is not a slide of the deck is dropped. |
| `pptx.media.missing`   | dropped  | A medium the slide names is missing from the deck.                   |
| `pptx.picture.empty`   | dropped  | A picture of no pixels is not placed.                                |
| `pptx.picture.format`  | dropped  | A picture in a format the engine does not read is not placed.        |
| `pptx.picture.missing` | dropped  | A picture's image bytes are missing from the deck.                   |

## slide/slide-resolve

| Code                      | Severity              | Meaning                                                                                         |
| ------------------------- | --------------------- | ----------------------------------------------------------------------------------------------- |
| `pptx.chart.missing`      | dropped               | A chart's part is missing from the deck.                                                        |
| `pptx.effect.resolved`    | approximated, dropped | A DrawingML effect the shared resolver draws another way (or not at all); the message words it. |
| `pptx.frame.notDrawn`     | dropped               | A graphic frame of a kind the resolver does not draw.                                           |
| `pptx.paint.resolved`     | approximated, dropped | A DrawingML paint the shared resolver draws another way (or not at all); the message words it.  |
| `pptx.picture.noImage`    | dropped               | A picture has no embedded image.                                                                |
| `pptx.shape.notDrawn`     | dropped               | A shape element the resolver does not draw (the message names it).                              |
| `pptx.smartart.noDrawing` | dropped               | A SmartArt diagram has no stored drawing, so it is not drawn.                                   |
| `pptx.table.styleUnknown` | approximated          | A table names a style the deck does not define; it is drawn as No Style, Table Grid.            |

## slide/slide-sheet

| Code                 | Severity     | Meaning                                                                        |
| -------------------- | ------------ | ------------------------------------------------------------------------------ |
| `pptx.chart.notLive` | approximated | A chart could not be made live on paged.sheet's engine; it is drawn as stored. |

## web/web-render

| Code                            | Severity | Meaning                                                                                                                                     |
| ------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `backgroundBlendMode`           | dropped  | A CSS background-blend-mode: the bake keeps each background layer as its own item, so the blend is not carried.                             |
| `clipPath.unsupported`          | dropped  | A CSS clip-path shape the capture does not map is not applied.                                                                              |
| `clipPath.url`                  | dropped  | A CSS clip-path that references an SVG element (url(…)) is not applied.                                                                     |
| `cssEffect.inline`              | dropped  | CSS effects on an inline box cannot be attached to what it paints (no layer of its own), so they are not carried.                           |
| `cssEffect.unattributed`        | dropped  | An element's CSS effects could not be attached to its layer (an override of the tag, or too many tagged elements), so they are not carried. |
| `mask.unpainted`                | dropped  | A CSS mask that paints nothing.                                                                                                             |
| `mixBlendMode.<value>` (family) | dropped  | A CSS mix-blend-mode with no InDesign blend mode (the code carries it in camelCase: mixBlendMode.plusLighter), not carried.                 |
| `paint.nonSolid`                | dropped  | An image-pattern or transformed-image paint is not renderable on the page.                                                                  |
| `shadow`                        | dropped  | A shadow or blur with no page form is left out.                                                                                             |
