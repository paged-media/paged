# ADR 551 — Bound content is compiled to native document content through a pure intermediate form

- **Status:** Accepted. Recorded retroactively on 2026-10-02 from the code at `6b96ce5`.
- **Scope:** `data-lower`, `data-barcode`, the `LoweredOutput` type in `data-js`,
  `packages/data-host-model`, `packages/data-bundle/src/lower.ts`

## Context

A binding resolves to a value: a text, a grid of cells, an image reference, a barcode, a
show/hide decision. That value has to appear on the page. The general rule for plugins is
recorded in ADR 316 (plugin-sdk): plugin content is stored as valid native document content.

The repo states the reason: bound content is compiled to native content through committed
operations, "so frame ops (scale/rotate/skew/crop/reposition) are honored for free"
(`CLAUDE.md:13-16`). `data-lower/src/lib.rs:31-33` says the same of its geometry.

## Decision

The plugin draws nothing on the page itself. The Rust engine lowers a resolved binding to a
serde value (`LoweredOutput`: `Variable`, `Table`, `Image`, `Barcode`, `Visibility`); a pure
TypeScript package (`data-host-model`) turns that value into host `Mutation`s; the bundle
sends them through `host.document.mutate`.

- Variable: an `insertField` whose `placeholder` carries `{plugin, key, value}`; later
  values are written with `setFieldValue`.
- Table: `insertTextFrame`, then `insertTable`, then one `insertText` per non-empty cell
  addressed by `{tableId, row, col}`. If `insertTable` yields no table id, the same frame
  receives tab- and newline-joined text plus one `insertLine` per grid rule.
- Image: `placeImage` on a bound rectangle, by URI.
- Visibility: `setElementProperty` on the element's own `elementVisible`.
- Rule: `applyStyle` over a story range, or `createCellStyle` once and then
  `setElementProperty` `appliedCellStyle` per fired cell.
- Barcode: EAN-13, UPC-A, Code-128 and QR are encoded in this repo (`data-barcode`), from
  the public ISO/IEC specifications, into rectangles in a unit box. `data-lower` scales them
  to the bound frame's content box and the bundle emits one closed four-anchor `insertPath`
  per dark module, all in one `batch`.
- All lowered geometry is in points, measured from the region's top-left.

## Evidence

- `data-lower/src/lib.rs:19-37` — the crate statement: pure, content-space geometry
- `data-js/src/core.rs:62-72` — `LoweredOutput`, the value that crosses the wasm boundary
- `packages/data-host-model/src/index.ts:19-21` — "data-in, mutations-out"
- `packages/data-host-model/src/lower-to-mutations.ts:111-121`,
  `packages/data-bundle/src/lower.ts:130-161` — the native table path and its fallback
- `packages/data-host-model/src/fields.ts:53-67`, `:183-189`, `:209-224` — field, image, cell style
- `data-barcode/src/lib.rs:30-37`, `data-lower/src/lib.rs:129-137`,
  `packages/data-host-model/src/barcode.ts:79-95` — encoders, scaling, one path per module
- `packages/data-bundle/manifest.json:8-14` — document read/write and `rendering: ["hitTest"]`

## Alternatives considered

Tab-aligned text with drawn rules was the first table form, while the wire had no
`insertTable`. It became the fallback when that operation arrived (commit `b6f40da`).

A raster barcode placed as an image is ruled out: `placeImage` needs a resolvable URI and
inline image bytes cannot be placed (`data-lower/src/lib.rs:134-136`). A GPL barcode library
is ruled out in `data-barcode/src/lib.rs:32-34`.

## Consequences

The lowered value carries no page coordinates; the bundle adds the page origin when it
builds mutations. Barcode modules and the fallback grid rules are separate page items at
coordinates derived from the bound frame's top-left at commit time
(`packages/data-host-model/src/barcode.ts:86-95`, `packages/data-bundle/src/lower.ts:147-154`).
The TypeScript types of the lowered value are a hand-written mirror of the Rust types
(`packages/data-host-model/src/lowered.ts:19-22`). Limits of what is built:

- Column widths are estimates from character counts (6 pt per character plus padding by
  default); the plugin has no font metrics (`data-lower/src/lib.rs:33-34`, `:68-76`).
- A table is committed in several separate `mutate` calls (frame, table, cell batch,
  metadata), and always into a new text frame at a 36 pt inset on the active page
  (`packages/data-bundle/src/lower.ts:97-141`, `packages/data-host-model/src/placement.ts:34-45`).
- An image is placed only by URI or path; an asset id or inline bytes are skipped
  (`packages/data-host-model/src/fields.ts:165-176`).
- `PaginatedFlow`, the result of record flow, has no translator (ADR 554, below).

Comments contradict the code in three places. `packages/data-bundle/src/lower.ts:19` calls
that file the only caller of `host.document.mutate`; `packages/data-bundle/src/session.ts:1359`
and `:1412` call it too. `packages/data-host-model/src/lower-to-mutations.ts:25-28` still
says the wire has no `insertTable`, and `tableToMutations` there is tested but not called by
the bundle. `data-lower/src/lib.rs:36-37` says the crate depends only on `data-core`; its
`Cargo.toml` also lists `data-barcode`.

## Related

- [ADR 316](https://github.com/paged-media/plugin-sdk/blob/main/docs/adr/316-native-content-and-baking.md) — the general rule this applies
- [ADR 310](https://github.com/paged-media/plugin-sdk/blob/main/docs/adr/310-one-write-door.md) — `document.mutate` as the single write door
- [ADR 013](https://github.com/paged-media/core/blob/main/docs/adr/013-in-frame-scenelayer.md) — in-frame scene layers, which this plugin does not use
- [ADR 552](552-binding-is-a-recipe.md), [ADR 554](554-record-flow-pagination.md) — what is stored; record flow

## Amendment 2026-11-18: content is placed on its frame's page

A lowering that has a frame draws on that frame's page, whatever page is active:

- A barcode is drawn on its bound rectangle's own page, at the rectangle's page-local
  top-left (its bounds through its item transform; `packages/data-bundle/src/lower.ts`
  `barcodeOrigin`). It used to be drawn on the active page at those coordinates: a pass
  run from another page put the symbol on that page, at the frame's position. In the
  editor showcase this put the catalog chapter's symbols on the cover whenever a
  `lowerAll` pass outlived the page the chapter held active, and redrew every earlier
  page's symbols onto the page the pass ran from. A rectangle on the pasteboard belongs to
  no page and is refused, as in the headless writer (`paged data apply`), which already
  drew on the frame's page.
- A table whose earlier frame a re-lower must replace (its table cannot be addressed in
  place, as after a reopen) is placed on that frame's page, at its top-left, not at the
  inset on the active page (`TableReplace.at`).
- Content with no frame of its own still starts on the active page: a new table, a new
  variable field without a caret or a selected frame, and a record flow.

Tests: `packages/data-bundle/src/__tests__/lower-page.test.ts` (a `lowerAll` from page 1
over bindings on pages 2 and 3), `lower-barcode.test.ts`, `lower-table.test.ts`, and against
the real engine `packages/data-bundle/test/lower-page-real-core.spec.ts`.

## Amendment 2026-11-20: the bars' black exists in the document

A barcode's modules are filled with `Color/Black` (`paged-data-lower` `BARCODE_FILL_SWATCH`),
on the ground that every IDML document carries that swatch. A document read back from a PDF
(publish ADR 660) carries the publication's own swatches and may have none by that name: the
modules then referenced a swatch that did not exist and drew pale grey, a barcode no scanner
reads. Found while filming the data film's close on a sample catalogue (website ADR 863).

The lowering's batch now starts by making `Color/Black` — process CMYK 0/0/0/100 — when the
document's swatch list lacks it (`blackSwatchMutations`, `packages/data-host-model/src/barcode.ts`;
`commitLoweredBarcode`, `packages/data-bundle/src/lower.ts`), so the swatch and the bars are one
undo step. A swatch list that cannot be read makes nothing: re-creating a swatch the document
has would refuse the whole batch. Tests: `packages/data-bundle/test/barcode-black-real-core.spec.ts`
(the unit cases, and against the real core a document whose Black was deleted).

## Amendment 2026-12-14: one barcode writer, the engine's (PM-0023 D9)

The editor and `paged data apply` drew barcodes with two writers that had drifted: the module
stamped the last module only (with the module count) and made a missing `Color/Black`; the
command line stamped every module, mapped each corner through the frame's transform and made no
swatch. One writer replaces both: `paged_merge::barcode`
(`engine/core/crates/paged-merge/src/barcode.rs`). It draws the symbol the data engine lowered on the frame's own page (the 2026-11-18
amendment), each corner through the frame's item transform, refuses a frame on the pasteboard,
and draws a symbol with no frame (or whose frame is gone) at the start of the page the caller
names. Every module is stamped `{ binding, kind: "barcode", target, symbology }` with the caller's
keys (the module's `def` and `session` hashes); the last run's symbol, stamped either way, is
removed in the batch that draws the new one, after the inserts. `Color/Black` is made in that
batch when the bars are painted with it and the document lacks it (the 2026-11-20 amendment).

The editor's `commitLoweredBarcode` hands the lowered symbol to `doc.dataApply` through
`host.model`, as `lowered: { kind: "barcode", binding, barcode, frame, page, stamp }`;
`data-host-model`'s `barcode.ts` (`barcodeToMutations`, `blackSwatchMutations`) and the barcode
branch of `relower.ts` are removed, and the session keeps no record of the modules it minted.
Tests: `paged-script` `data_barcode.rs` (the frame's origin and page, replacement in place in one
undo step, a symbol stamped on its last module only removed whole, the pasteboard refused, the
swatch made), `data_cli.rs`'s barcode test, and the bundle's real-core barcode specs
(`barcode-black-real-core.spec.ts`, `barcode-paint-real-core.spec.ts`,
`lower-page-real-core.spec.ts`).

## Amendment 2026-12-14: one image writer, the engine's (PM-0023 D9)

The editor placed a data picture as a link (`placeImage`, the fit as the frame's fitting); `paged
data apply` placed its bytes, then the fitting, then the fitted transform, as three steps. A frame
the command line had filled kept showing those bytes after the editor's next update, because a
frame's own bytes outrank a link. One writer replaces both: `paged_merge::image`
(`engine/core/crates/paged-merge/src/image.rs`), one step either way. A link (the editor's asset
store, a file the host resolves) clears bytes and the last picture's transform, so the fit
applies to the new picture; bytes go in as the frame's picture with the fit resolved into its
transform, as InDesign does on place. The editor's asset pipeline (data ADR 563: fetch, keep,
act) still turns the reference into the link; `commitLoweredImage` hands it to `doc.dataApply`
through `host.model`, as `lowered: { kind: "image", binding, frame, uri, fit }`, and
`data-host-model`'s `placeImageMutation` is removed. Tests: `paged-script` `data_image.rs` (the
bytes, then a link over them, one undo step back; a text frame, a missing frame and undecodable
bytes refused) and the bundle's asset-column specs, which follow the link handed to the engine.

## Amendment 2026-12-14: one table writer, the engine's (PM-0023 D9)

The editor placed a lowered table itself (`commitLoweredTable` building insertTextFrame,
insertTable, the cells and the label as one batch, with a replace plan from `src/relower.ts`
and the table ids the session remembered), with a fallback to tab text and drawn rules for a
host without native tables; `paged data apply` placed it in the frame that carries the binding,
then wrote the frame's label in a second step. One writer replaces both: `paged_merge::table`
(`engine/core/crates/paged-merge/src/table.rs`), one undo step. It puts the table in the text
frame the caller names (a table dropped on the user's frame, the frame a recipe's binding sits
on), else in the frame an earlier run labelled, else in a fresh frame on the page the caller
names; the table an earlier run placed (its id kept in the frame's label under
`extra.<binding>.tableId`, or named by the caller) is swapped in place, a labelled frame whose
table is gone is replaced where it stood, and older labelled copies go with their stories. The
frame's label keeps what it carried, with the stamp laid over it. The editor hands the table
over through `doc.dataApply` with `lowered: { kind: "table", binding, table, frame?, tableId?,
page?, stamp? }`; the tab-text fallback, the table part of the replace plan and
`data-host-model`'s table translators are removed. Tests: `paged-script` `data_table.rs` (fresh,
in place and one undo step back; a dropped table's frame kept and older copies removed; a frame
whose table is gone replaced on its page; refusals), the bundle's `lower-table` handover test and
its real-core lower-page spec.

## Amendment 2026-12-14: one variable writer, the engine's (PM-0023 D9)

The editor placed a new variable itself (`commitLoweredVariable` and `commitLoweredVariables`
in `src/lower.ts` building the text variable's definition, or its contents, and an instance
per variable, with a fresh frame per variable when there was no caret and no selected frame);
`paged data apply` set the contents of the definitions the document had through the object
model. One writer replaces both: `paged_merge::variable`
(`engine/core/crates/paged-merge/src/variable.rs`). `place` defines each variable as the custom
text variable `paged:<key>` (ADR 559), or sets the contents of the one the document already
defines (found by name, so a definition an InDesign save re-spelled is reused), and inserts an
instance at a point in a story (the user's caret, sent in the caret's unit and converted by
the engine), at the start of a text frame's story, or in a fresh frame per variable on a page:
every variable of one command in one batch, one undo step. `update` sets a definition's
contents, which every instance shows; the headless apply uses it. The editor hands the
variables over through `doc.dataApply` with `lowered: { kind: "variable", variables: [{
binding, key, variable }], story?, offset?, caret?, frame?, page? }`; a selected frame goes by
its id, so the editor no longer resolves its story through a hit test. Placeholder fields are
no longer placed (documents that hold them are still refreshed through them). The record drop's
variables and the refresh's value writes are written by the module until their own commits.
Tests: `paged-script` `data_variable.rs` (a fresh frame and one undo step back; several
variables in one batch, a second instance sharing the definition; the caret point; refusals),
the bundle's `lower-variables`, `variables` and `protocol69-consumers` handover tests.

## Amendment 2026-12-14: the refresh's values, and the label on every engine write (PM-0023 D9)

A refresh, a review's accepted values and a preview step wrote the changed values of the
document's fields themselves (`writeFields` in `src/session.ts`: `setFieldValue` on a
placeholder field, a `set` on a text variable's contents, back to front per story, a refused
child dropped and the batch sent again). The engine's variable writer does it now:
`paged_merge::variable::write_values`, handed the writes through `doc.dataApply` with
`lowered: { kind: "fieldValues", writes: [{ key, value, story, offset, variable? }] }`. It
orders them back to front, applies them as one batch, one undo step, and drops a write it
refuses, reporting `{ written, skipped }`. The module still reads the fields and decides what
changed; the preview pictures' dry run (`src/candidates.ts`) still builds its batch, as a
dry run writes nothing.

Every write through an engine writer carries the document label now. The session's label
rider (`src/doc-label.ts`, editor ADR 291) appended the pending label to the writes the session
sent through `host.document.mutate`; the writes the engine makes for `doc.dataApply` (the
barcode, image, table and variable kinds since the amendments above) left it to the next such
write, in another undo step. The rider now also wraps `host.model`'s documents: a handover
carries the label as `docLabel`, `paged_merge::write_lowered` sets it after the writer, in the
same undo step (none when the write changed nothing), and answers `label: "written"` or
`"refused"`, which settles the rider as before. Tests: `paged-script` `data_variable.rs` (the
values back to front in one undo step; a refused write skipped; the label in the write's undo
step, none for a write that changed nothing), the bundle's rider spec and the refresh specs on
the shared engine fake (`src/__tests__/engine-doc.ts`).

## Amendment 2026-12-14: one property writer, the engine's (PM-0023 D9)

Property bindings (data ADR 558), and visibility bindings, which are the `elementVisible`
property (§9.8), had two writers. The session planned an apply in `src/property-lane.ts`
(`commitProperties` over `data-host-model`'s `planProperties`): one `objects.query` per
distinct selector, a read of the swatches when a value was a colour, a swatch minted for a
literal colour, one `host.objects.batch`, a refused op dropped and the batch sent again.
`paged data apply` repeated it in `paged-host` (`apply_property`, `swatch_for`), one `set`
and one mint at a time: an apply was not one undo step there, and a write it planned through
the virtual path could read a value differently from the object batch.

One writer replaces both: `paged_merge::property::write`. It takes the decisions the data
engine resolved (`resolve_properties_at`, the same on both hosts), resolves every selector
once, finds a colour's swatch by self id, name or `Color/<name>` or mints it for a literal
colour (once, in the same batch), and plans every write through the set planner `paged.set`
plans with (engine ADR 1319; `paged_merge::set_plan`, moved down from `paged-script`, which
re-exports it as `plan`). One batch, one undo step; a write the document refuses is reported
and the rest written, a refused swatch takes the writes that need it. The editor hands the
apply over as `doc.dataApply({ lowered: { kind: "properties", applies, hosts } })` through
`host.model` (`writeProperties` in `src/property-lane.ts`), `hosts` naming the selector of a
binding carried by its element's label; one host call where an apply of fifty bindings made
fifty-one. `paged data apply` calls the writer once for every record's property writes.

`commitLoweredVisibility` (`src/lower.ts`) and `visibilityToMutations` leave: a visibility
binding has gone through the property lane since ADR 558, so neither was reached. The data
set's apply still sends its property rows with its field writes in one object batch
(`commitProperties` with `alongside`) until the data set's kind moves. Tests: `paged-script`
`data_property.rs` (properties and visibility in one undo step, a literal colour's swatch
minted once and found again, every refusal named, a host target by its selector); the
bundle's `property-real-core` specs count one engine handover; the conformance scenarios
record `dataApply` as the model door's write.

## Amendment 2026-12-14: one rule writer, the engine's (PM-0023 D9)

A formatting rule (spec §9.5, D-13) had two writers. The data engine evaluates it on both
hosts (`evaluate_rule`: the records that fire and the document style they take); the editor
then shaped the writes in TypeScript (`commitRule` in `src/lower.ts` over `data-host-model`'s
`ruleMutations` and `ruleCellOps`): a read of the cell styles, a read of the story's
paragraphs for a per-record rule, then one object batch or one mutate. `paged data apply`
repeated it in `paged-host` (`apply_rule`, `cell_style`): the cell style created in its own
step, then one `set` per fired cell, so an apply took several undo steps and a cell the
document refused left the rest half written.

One writer replaces both: `paged_merge::rule::write`. It takes the evaluated rule and its
target (a story range, a story whose paragraph `first + i` holds record `i`, or a table
column by its table's id, or by its place in the story when the label names it `$table`)
and writes the named document style: a paragraph or character style over the range when
any record fired or over each fired record's paragraph, a cell style on the fired rows'
cells, created in the same batch when the document has none by that name. One batch, one
undo step. A rule that fired on nothing its target holds, or whose style does not apply to
the target's kind, is kept with the reason; a target that names a table the story lacks is
an error, never another table. The editor hands the rule over as `doc.dataApply({ lowered:
{ kind: "rule", binding, result, target } })` through `host.model`; `paged data apply`
calls the writer with the target its label names. `ruleMutations`, `ruleCellOps`,
`createRuleCellStyle`, `toRuleApplication` and `paragraphRanges` leave `data-host-model`.
Tests: `paged-script` `data_rule.rs` (a per-paragraph rule, a story-range rule, a table
rule whose style is created in the batch, each one undo step; every malformed handover
named); the bundle's `protocol71-real-core` spec counts one engine handover.

## Amendment 2026-12-14: a dropped record, by the engine's variable writer (PM-0023 D9)

A record dropped on a design (editor ADR 291, `placeRecord`) turns each `<<field>>` span of
the design's text frames into a variable showing that record's value. The module wrote it
itself (`commitSpanVariables` in `src/lower.ts`): a query of the text variables it owns, then
one mutate batch of `deleteRange`, the variable's definition (or a `Set` of its contents) and
an instance, built in TypeScript by `data-host-model`'s `createTextVariableMutation`,
`insertTextVariableMutation` and `textVariableId` (or `insertFieldMutation`'s placeholder
field before engine protocol 71).

The engine's variable writer writes it now: `paged_merge::variable::replace_spans`, handed the
spans as `doc.dataApply({ lowered: { kind: "variableSpans", spans } })` through `host.model`.
Each variable is defined once, or its contents set when the document defines it under any
`Self`; the spans are replaced back to front per story, so that no replacement moves an
offset a later one uses; one batch, one undo step. A malformed span (no range, one that ends
before it starts) is refused and nothing written. The TypeScript builders leave, with the
carrier read the module did before every drop. Tests: `paged-script` `data_variable.rs`
(spans in two stories, one definition per key, one undo step; a definition the document has
reused; every malformed handover named); the bundle's `drop-place-real-core` spec counts one
engine handover and no mutate.

## Amendment 2026-12-14: a data set, by the engine's data set writer (PM-0023 D9)

Switching a data set (spec §9.9) wrote through two TypeScript writers. The data engine
answers one row per variable (`apply_data_set`: the captured value, or why the row cannot be
written); the session then planned the text, picture and visibility rows as mutations
(`dataSetPlan` and `dataSetBatch` in `data-host-model`, `fieldWriteMutation` and
`visibilityMutation` under them) and sent them with the property rows in one object batch
(`commitProperties` with `alongside` in `src/property-lane.ts`, over `planProperties`), or,
when no property row wrote, in a mutate batch of their own (`commitDataSet`).

The engine's data set writer writes it now: `paged_merge::data_set::write`, handed the rows
and where each lands (placeholder offsets and text variables read fresh from the document,
frames, elements by their address) as `doc.dataApply({ lowered: { kind: "dataSet", applies,
targets, hosts } })` through `host.model`. Text goes into its text variable or placeholder
field (back to front per story, so that no write moves an offset a later one uses), a
picture into its frame as the image writer places it (`paged_merge::image::plan`), a
visibility as the element's `elementVisible`, a property as the property writer writes it
(`paged_merge::property::write_with`, a literal colour's swatch minted in the batch). One
batch, one undo step however many variables move; a row with nowhere to land, or that the
document refuses, is reported with why and the rest written. The applied count is the
variables written. `dataSetPlan`, `dataSetBatch`, `visibilityMutation`, `commitProperties`
and `planProperties` leave. Tests: `paged-script` `data_set.rs` (text, picture, visibility
and property in one undo step, a graph-data row and a row with no target reported; a refused
field and a missing element reported, the rest written; every malformed handover named); the
bundle's unit tests check what the session hands over; the conformance scenarios record
`dataApply` as the model door's write, and on the headless host a property and a visibility
binding still undo in one step.

## Amendment 2026-12-14: the label rides a composition too (PM-0023 D9)

The label rider wrapped `host.model`'s documents for `dataApply` only. A catalogue, a record
flow and a repeat group, which the engine composes for `doc.dataCompose` (`page` with `plan`,
`binding` with `flow`, `records`), left the pending label to the next write, in another undo
step: an undo of the composition kept a label that named it. The rider now adds the pending
label to a `dataCompose` call's options as `docLabel` (`DataComposeOptions::doc_label`), and
the engine sets it after the composition in the same undo step through the step
`write_lowered` uses (`paged_merge::with_doc_label`): none for a preview or a composition
that changed nothing, and `label: "written"` or `"refused"` in the report. Tests:
`paged-script` `data_flow.rs` (a flow and its label in one undo step, none for a preview);
the bundle's rider spec (the composition carries the pending label, none when nothing is
pending).
