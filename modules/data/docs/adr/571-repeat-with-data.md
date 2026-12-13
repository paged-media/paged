# ADR 571 — Repeat with data: the selected group, repeated by the engine's composition

- **Status:** Accepted 2026-12-13. Reserved by
  [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md).
- **Scope:** `data-bundle/src/repeat.ts` (`repeat`, the session's `repeatWithData`,
  `selectedGroup`), `src/panels/repeat-section.tsx` (Repeat with data in the Bindings panel), the
  command `media.paged.data.command.repeatWithData` (Data ▸ Repeat the selected group with
  data…) and the typed command `media.paged.data.repeat`. The composition is the engine's
  ([engine ADR 1385](../../../../engine/core/docs/adr/1385-repeat-with-data-is-a-measured-host-operation.md)).

## Context

A designer who has made one product card wants a page of them, one per product, each as tall as
its own name. The module's catalogue repeats whole pages; Data Merge's Multiple Records sets
fixed cells; neither measures a card. Engine ADR 1385 made the measured composition one function
every host runs; the editor had no way to ask for it.

## Decision

1. **The group the user selected is the template.** Its text frames hold Data Merge placeholders
   (`<<name>>`); the Bindings panel's Repeat with data section names the selected group (one
   selected group, nothing else) and takes the columns, the column gap and the row gap. The
   records are those of the query the panel's "Records from" names.
2. **The module hands records, the engine composes.** `repeatWithData` reads the query's records
   as delivered, the fields as the file writes them (data-js's `merge_records` over the query as
   written, as Data Merge reads them) and the query's key fields, and calls
   `doc.dataCompose({ records, key, group, query, columns, columnGapPt, rowGapPt })` on the
   object model (`host.model`). A query with no result yet is run first. There is no writer in
   the module: what the editor makes is what `paged data compose` makes from the same document
   and data.
3. **One step, or a reason.** The run is one undo step and replaces the copies of an earlier one;
   the section reports the copies and pages made, or why nothing was made (a copy taller than a
   page, no group, no query). The same run is a command with a payload (an action, a script's
   `paged.invoke("media.paged.data.repeat", { group, … })`); the menu row without a payload
   opens the Bindings panel.

## Consequences

- The layout (group, query, columns, gaps) is given on each run, not kept: keeping it in the
  recipe, so a refresh or a headless run can compose again without being told, is the next step
  (PM-0023 D1, `layouts`).
- Still to come in the section: the measured height of each copy before writing (a candidate),
  keep-together and a layout comparison list; image placeholders.
- Tests: `src/__tests__/repeat.test.ts` (what the engine is handed, a query run first, refusals),
  `test/repeat-section.dom.test.tsx` (the selected group, the columns and gaps, the report).

## Amendment — 2026-12-13: the layout is kept

A run that succeeds keeps its layout in the session's recipe (`set_layout`: group, query, columns,
gaps; data-js `set_layout`, `remove_layout`, `layouts`) and writes the session at once, so the
document label carries it. A headless `paged data apply`, candidate or publish then composes it
again over the run's records, and `paged data compose` with no group composes it ([engine ADR
1385](../../../../engine/core/docs/adr/1385-repeat-with-data-is-a-measured-host-operation.md), its
amendment of this date). A refused run keeps nothing. The first consequence above no longer holds.

**Preview** (the section's button, `repeatWithData({ preview: true })`, the typed command's
`preview`) composes in a copy of the document: the section lists each copy by its key (or record
number) with its page and measured height, and names the tallest; nothing is written or kept, and
a change of the columns, a gap or the group drops the list. Of the second consequence, the
measured height before writing is done; keep-together is what a copy already is (never split); and
**Compare** previews the layout with one to four copies to a row (the gaps as set) and lists the
pages each takes, or that it does not fit; choosing a row of the list sets the columns.

**Pictures**: `repeatWithData` and the typed command take `imageFields` (frame id → field), `fit`
and `imageBase` and hand them to the composition, which links each copy's picture placeholder to
its record's picture; the fields and the fitting are kept with the layout. A frame the document
marks as InDesign does (`IMG_<field>`) needs none of them. The section has no picture-field
control yet: naming a placeholder there is still to come.
