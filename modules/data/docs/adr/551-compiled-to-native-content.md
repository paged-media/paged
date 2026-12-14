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
