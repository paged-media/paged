# ADR 503 — XLSX is patched, never regenerated

- **Status:** Accepted. Recorded retroactively on 2026-10-02 from the code at `71f37d7`.
- **Scope:** `sheet-xlsx`, and `load_xlsx` / `save_xlsx` in `sheet-file/src/session.rs`

## Context

An imported workbook can be exported again, and it holds content the engine never models:
pivot caches, VBA projects, custom XML, drawings, themes. `CLAUDE.md:108-113` states the
invariant the XLSX layer is built around: "Paged never destroys a workbook." Unknown parts
stay byte-identical, unknown subtrees in known parts are retained, and untouched
understood parts are written back as their original bytes.

A writer that builds a worksheet from the model loses what the model does not hold.
`sheet-xlsx/src/preserve.rs:29-34` says so for the one place where that happens: when a
worksheet is encoded again, "the cell grid is rebuilt, so any unknown *child element of
`<worksheet>`* would be lost", so those children are captured at parse time.

The layer is built on `zip` and `quick-xml`, not on an XLSX reader or writer crate. The
repository does not record why.

## Decision

On open, every part of the package is kept, in its original order, as its decompressed
bytes. On save a part is written back as those bytes, with two exceptions: a worksheet
that holds an edited cell is encoded again from the model, and the calc chain is dropped.

- A part is `PartEntry::Opaque` or `Modeled { kind, raw, dirty }`. Six kinds are modelled:
  `Workbook`, `WorkbookRels`, `Worksheet`, `SharedStrings`, `Styles`, `ContentTypes`.
- Charts, comments, external links, conditional formats, data validations and freeze panes
  are parsed into read-only models; nothing is written from those models.
- `sheet-xlsx` does not parse formulas. It exposes the raw text per cell in
  `formula_texts`; `sheet-js` parses it on load and prints edited formulas back before save.
- `save_xlsx` marks dirty only the sheets that hold a cell in the `edited` set of `SheetSession`.
  A dirty sheet is written as: captured children that stood before `<sheetData>`,
  `<dimension>`, `<cols>`, `<sheetData>`, `<mergeCells>`, captured children that stood after.
- `xl/calcChain.xml` is dropped with its content-type override and workbook relationship:
  "Dropping avoids maintaining a stale chain after edits" (`registry/features/xlsx.yaml:103`).
- The claim is identity of the decompressed bytes of each part, not of the zip file.
- A file with the CFB magic number is refused as `LegacyBinaryXls` before the zip reader runs.

## Evidence

- `sheet-xlsx/src/opc.rs:21-27`, `:39-68`, `:207-220` — order kept, per-part identity
  only; the two part variants and the six kinds; the container sniff
- `sheet-xlsx/src/write.rs:74-129`, `:203-292` — the save loop (stored bytes unless the
  part is a dirty worksheet or references the calc chain); `encode_worksheet`
- `sheet-xlsx/src/parts/worksheet.rs:69`, `:108-116` — the four modelled worksheet children;
  every other child is captured with a before/after anchor
- `sheet-file/src/session.rs:482-513` — edited cells printed back, their sheets marked dirty
- `sheet-xlsx/src/lib.rs:104-162` — the read-only models and why they are never re-emitted
- `sheet-conformance/tests/it/xlsx_roundtrip.rs:222-239`, `:247-290`, `:337-381` — unknown
  parts, a pivot cache, and zero-edit identity over six fixtures (`:34-41`)

## Alternatives considered

Keeping `calcChain.xml` up to date was rejected by the ruling quoted above. No other
alternative is recorded in the repository.

## Consequences

An untouched sheet and every unknown part survive a save byte for byte. An edited sheet keeps cell values and formula text,
merges, column widths, the custom heights of rows that hold a cell, and the captured worksheet children. It loses unknown
attributes on `<worksheet>`, `<row>` and `<c>` and unknown elements inside `<sheetData>` (`sheet-xlsx/src/preserve.rs:36-44`),
and a row that has a custom height and no cell is not written back (`sheet-xlsx/src/write.rs:251-271`). A cell's style index
is not kept as read: the writer emits the model's `StyleId` (`sheet-xlsx/src/write.rs:305-309`), the id of an interned
`CellStyle` (`sheet-xlsx/src/parts/styles.rs:285-304`, `sheet-core/src/intern.rs:43-51`), while `styles.xml` is written back
unchanged. The two numbers agree only when entry 0 of `cellXfs` equals the default style and no two entries intern to the same
`CellStyle`. The round-trip test compares cells by value only (`sheet-conformance/tests/it/xlsx_roundtrip.rs:472-478`).

Never written from the model, so they leave the file as they came in: styles, the workbook part and shared strings
(`sheet-xlsx/src/write.rs:120-122`), conditional formats, data validations and comments. Every literal text cell of an edited sheet, loaded or new,
is written as an inline string (`:325-335`). A chart authored in the editor is not written to the workbook (`sheet-file/src/session.rs:1439-1441`). The
six fixtures of the identity test are written by the repository's own generator, `corpus/xlsx-corpus/generate.py`.

Comments that the code contradicts:

- `sheet-xlsx/src/write.rs:36-37` says shared strings are rebuilt when strings were added;
  `:63-66` says they are not, and the code never rebuilds them.
- `sheet-xlsx/src/parts/worksheet.rs:332-336` says a shared-formula member receives the master's text unchanged
  and that `sheet-js` re-derives the references. The member is given the master's text (`:344-355`), `load_xlsx`
  parses that text as it stands (`sheet-file/src/session.rs:432-439`), and no other code handles shared formulas.

## Related

- [ADR 500](500-own-calculation-engine.md) — no third-party engine, reader or writer is a dependency
- [ADR 504](504-publishing-first-scope.md) — the content that is preserved and never interpreted
- [ADR 506](506-workbook-in-a-container-part.md) — where the workbook bytes are stored
- [ADR 017](https://github.com/paged-media/plugin-sdk/blob/main/docs/adr/017-importer-exporter-door-shape.md)
  — the importer and exporter doors that carry the bytes

## Amendment — 2026-10-15

The decision stands. Three things a re-encoded worksheet writes changed.

- **Spilled formulas are written as Excel writes a dynamic array.** The anchor is
  `<c cm="N"><f t="array" ref="…">` over its current spill area, `N` naming the `XLDAPR`
  record of `xl/metadata.xml`; the rest of the area stays plain cached values. The writer
  takes the areas from the engine's spill ledger (`XlsxDocument::save_model_with_spills`).
  Before, the anchor was a plain `<f>` and the reloaded cached values blocked the spill: every
  anchor read `#SPILL!`. The metadata part is written only when a re-encoded sheet needs it:
  added whole when the package has none, otherwise one record is appended and every index
  already in use keeps its meaning. A zero-edit save still writes nothing new.
- **The worksheet root keeps the attributes it was read with**, namespace declarations
  included. The captured children use them (Excel's `x14ac:dyDescent`); the fixed root the
  writer used to emit left them undeclared, and Excel would not open the result.
- **A cached `#SPILL!` is written as `#VALUE!`**, as Excel caches it; Excel refuses a
  worksheet whose `<v>` holds `#SPILL!`. The anchor recomputes `#SPILL!` on load.

`cm` is the one per-cell attribute a re-encode now regenerates; the others named under
Consequences are still dropped. Evidence: `sheet-xlsx/src/parts/metadata.rs`,
`sheet-xlsx/src/write.rs` (`ArrayForm`, `root_attrs`, `stored_error`),
`sheet-file/src/session.rs` (`spill_areas`, `live_dynamic_arrays`, `read_unmarked_spill_caches`),
`sheet-conformance/tests/it/spill_roundtrip.rs` and the Excel-saved
`corpus/xlsx-dynamic/dynamic-arrays.excel.xlsx`.

## Amendment 2026-10-19

The zip read, its uncompressed-size budget, the container sniff, the content-type table, the
relationship parser, the byte splicer and the XML helpers moved to the shared `paged-ooxml`
crate (`platform/shared/ooxml`, modules/doc ADR 607), which doc and slide read packages with
too. `OpcContainer`, its part kinds and the writer stay here, and the decision stands: the
reads keep their behaviour (`Relationships::try_parse` is this crate's strict parse), and the
save writes the same bytes. The line numbers above refer to the code before the move.


## Amendment 2026-10-22 — an edited worksheet is patched too

The decision now reaches inside the worksheet part. An edited sheet is no longer encoded again
from the model; its part as read is patched (`sheet-xlsx/src/patch.rs`):

- **Row by row.** A `<row>` whose cells, height, visibility and attributes still read as they
  were is copied byte for byte. A changed row keeps its start tag, with `r`, `ht`,
  `customHeight`, `hidden`, `s`, `customFormat`, `outlineLevel`, `collapsed`, `thickTop` and
  `thickBot` set from the model and every other attribute (`x14ac:dyDescent`, `spans` while the
  cells stay inside it) kept. Inside it the same rule holds per `<c>`: an unchanged cell is
  copied; a changed one keeps its start tag (`ph`, unknown attributes; `vm` goes when the value
  changes) with `t`, `s` and `cm` set and `<f>`/`<v>`/`<is>` replaced, and keeps its other
  children. A literal text cell whose text is still its shared string keeps `t="s"` and the
  index, so `sharedStrings.xml` is written back unchanged and its rich-text runs survive; an
  inline rich string whose text did not change keeps its `<is>`. Unknown elements inside
  `<sheetData>` are kept.
- **Shared formulas.** A group a change touches (its master or a member edited, moved or
  removed) is written out cell by cell, each member with its own `<f>`; untouched groups keep
  `t="shared"`.
- **`<dimension>`, `<cols>`, `<mergeCells>`** are rewritten only when the model's differ from
  what the part holds (`<dimension>` is added when the part has none); the captured children
  are spliced back where they stood, so only those a structural edit rewrote change.
- **The model carries what the rows and columns say** (an additive amendment of the frozen
  `Worksheet`): `row_meta: BTreeMap<u32, RowMeta>` (style, `customFormat`, outline level,
  `collapsed`, `thickTop`, `thickBot`), `col_meta: Vec<ColMeta>` (the `<col>` ranges: style,
  hidden, outline level, `collapsed`, `bestFit`, `customWidth`, `phonetic`; the width stays in
  `col_widths`, the per-column view every reader already uses) and `state: SheetState` from the
  workbook's `<sheet state>`. A row or column insert or delete moves them (and the hidden rows,
  which it did not before), and is recorded on the sheet's binding so the save finds each
  original row and cell at its new address.

What the Consequences section lists as lost from an edited sheet is kept now: unknown
attributes on `<row>` and `<c>`, unknown elements inside `<sheetData>`, the rows' and columns'
attributes, and the shared strings of unedited cells. A new or changed literal text cell is
still written as an inline string. Evidence: `sheet-conformance/tests/it/xlsx_saveloss.rs`
(the fixture `corpus/xlsx-corpus/15-saveloss.xlsx`, and the property that a new cell changes
only its own row and `<dimension>` across every round-trip fixture), the re-recorded golden
`sheet-conformance/tests/golden/zip-container/02-formulas.edited.xlsx` (the untouched rows of
an edited sheet keep `t="n"` and their shared strings).

## Amendment 2026-10-23 — chart parts ([ADR 519](519-charts-excel-parity.md))

**Existing parts are patched; parts Paged creates are generated.** A chart part read from the
workbook and edited in Paged is spliced: the part is parsed into an element tree, the edited
model is compared with the model the part reads as, and only the children whose role changed
are replaced in place, in schema order (a series' `c:f` and caches, its fill, labels, marker,
trendlines and error bars; the title; the legend; an axis' scaling, title, number format and
gridlines; a plot element on a kind change; the plot area's plots and axes when the axis family
changes; a series added by copying the last one's subtree). An unedited chart part is still
written back byte for byte. A chart authored in Paged has no part to patch, so its part, its
drawing anchor (and the drawing, its relationship and the worksheet's `<drawing>` when the
sheet had none), the chartEx style parts, the relationships and the content-type overrides
are generated. A deleted chart's anchor, relationship, part and override are removed.
Evidence: `sheet-conformance/tests/it/chart_write.rs`, and the open-check lane's `chart-*`
cases (`excel_opencheck.rs`: Excel opens each without a repair and reports the chart type
Paged wrote; its re-save reads back to the same charts).
