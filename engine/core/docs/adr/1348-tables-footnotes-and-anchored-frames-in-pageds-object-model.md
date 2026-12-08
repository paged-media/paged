# ADR 1348 — Tables, footnotes and anchored frames stand in a text of paged's object model

- **Status:** Accepted 2026-12-07.
- **Scope:** Phase 3B, core track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md): `paged-canvas`
  (`model/text_units.rs`: `CanvasModel::text_objects`, `cell_text`, `resolve_cell_text`;
  `model/object_rows.rs`: `table.story`, `cell.story`, `cell.cellText`), `paged-introspect` (those
  derived rows, `cellText` written), `paged-script` (`text_ops.rs`: `paged.textObjects`;
  `paged.insertAnchoredFrame` answers the frame; `object_model.rs`/`.js`: `Source::Objects`,
  `This::{At, Table, Cell}`, the `table` and `cell` kinds' collections and methods, the text
  methods `insertFootnote` and `insertAnchoredFrame`), protocol 86.

## Context

paged has tables (`insertTable`, rows, columns, spans, cell and table styles), footnotes
(`insertFootnote`, `deleteFootnote`, the document's numbering rows, the `footnotes` collection)
and anchored frames (`insertAnchoredFrame`, the frame's `anchored*` rows), each a function a
script calls with ids. paged's object model had none of them as objects of a text, a cell's text
was not a property, and `insertAnchoredFrame` answered only whether it applied.

## Decision

1. `paged.textObjects(address, kind)` answers what stands in a story's or a range's text, in text
   order: its `tables` (`table:<id>`), its `anchoredFrames` (each frame's own address) and its
   `footnotes` (each one's reference character, a story range); or a table's `cells`
   (`cell:<table>/<row>,<col>`, row by row). The text, paragraph, story and frame kinds have them as
   collections (`Source::Objects`).
2. **Tables.** The `table` kind has `cells` and the methods `insertRow`, `deleteRow`,
   `insertColumn`, `deleteColumn`, `delete` (the existing functions, called with the table's story
   and id: `This::Table`); `table.story` reads the story it stands in. A story's `insertTable(spec)`
   appends one, as before.
3. **Cells.** The `cell` kind's `cellText` is the cell's text, its paragraphs joined by `\n`, and a
   write replaces it (one batch of the text kernels on the cell's stream); `cell.story` reads its
   story; `setSpan(rowSpan, columnSpan)` merges (1, 1 unmerges).
4. **Footnotes.** A text's `insertFootnote(text)` puts a footnote's reference at the text's start
   and answers the note's id; `story.footnotes` are the references; `paged.collection("footnotes")`
   reads the notes; the numbering is the document's `documentFootnote*` rows.
5. **Anchored frames.** A text's `insertAnchoredFrame(width, height, imageUri?)` anchors a frame at
   the text's start, inline, and answers it (`paged.insertAnchoredFrame` answers the frame's address
   now, `null` when refused); its `anchored*` rows place it, and one with no anchored-object
   setting reads IDML's default position, `InlinePosition`.

## Evidence

- `crates/paged-script/tests/it/object_model_text.rs`:
  `tables_footnotes_and_anchored_frames_stand_in_the_text`.
- `crates/paged-script/tests/it/host_functions/text.rs` (`text_objects`),
  `host_functions/frames.rs` (`insert_anchored_frame` answers the frame).
- `crates/paged-canvas/tests/it/virtual_paths.rs`: the cell rows read, `cellText` takes its value
  back.
- plugin-sdk `test/model-parity.spec.ts`: a table and its cells through a script and `host.model`.

## Consequences

- A footnote's text has no row of its own: it is written by replacing the footnote (delete and
  insert at the same reference), which gives the note a new id; a `footnote` address kind with a
  written text row is the next step.
- A table is put at a story's end; inserting one at an insertion point, and converting text to a
  table, are not paged capabilities yet (the adapter refuses them with 55, counted).
- Tables and anchored frames have no character in paged's text (ADR 1345), and an anchored
  frame cannot be deleted yet (`deleteFrame` reaches only the spreads' items).
