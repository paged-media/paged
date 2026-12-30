# 1541: A document's data is live on every surface

- Status: Accepted 2026-12-30
- Extends: engine ADRs 1014, 1015, 1539; data ADRs 552, 559, 560, 567, 571, 572; applies PM-0026
- Decision for the module: data ADR 573

## Context

`paged data` reads a document's bindings, fills them and keeps what it changed. The data module's own
commands and objects (sources, queries, bindings, data sets, the merge, the catalogue) existed only in
the editor's bundle, and `paged data` wrote less of the session than the editor does: what it changed was
gone when the editor opened the document again.

## Decision

1. **`paged-host` holds the data of an open document** (`paged-host/src/data/{held,live}.rs`): the recipe, the
   imported files and the decisions of the user (`paged_data_session::{held, saved}`), read from the
   session part, or from the labels when it is gone. As with the workbook (ADR 1540) the document is
   the truth: after an undo or any other change of the parts the next call reads them again.
2. **A write is one undo step**: the page items, their labels, the document's label and the session
   version it names. The parts are the editor's, name by name, and a document moves between the two.
3. **A document that had no label is still undone right.** The session part records what the document held
   while its label named no version (`unlabelled`, null for no session at all), beside the version it
   goes on from (`base`). Both the host and the editor read it.
4. **The module's commands run through the registry** of ADR 1539 (`paged-host/src/modules/data.rs`). Only
   `bindProperty` stays the editor's: it opens the panel that asks what to bind.
5. **A run uses what the document carries.** `paged data`, a job and a script use the document's data and
   locale for each source the caller does not name, and the report names them as carried. A file
   given for a source the document carries replaces the carried one.
6. **A merge with a name replaces its earlier run** inside the engine (`paged_merge::merge`): the frames
   it labelled, and the pages it added that hold nothing else, go in the same undo step. `clear`, the
   list of mutations the editor used to hand over for this, is gone.

## Consequences

- `paged.invoke("media.paged.data.apply", { record: 0 })` fills a document in a script, a job, on `/run`, in
  MCP and through `paged invoke` as in the editor.
- A merge into a new document, and saving the Data Merge template through a dialog, say that they
  need the editor (`unmapped`).
- A picture on the net is reported and not fetched by a module command; `paged data` keeps its consent
  options.
- `paged_script`'s schema of an item with a `kind:id` address knows module kinds and groups alike
  (`CanvasModel::schema_kind`).

## Evidence

- `paged-host/tests/it/data.rs`: sources, queries, bindings, data sets, the merge, repeats, the catalogue and the
  Data Merge template from a script; undo; a saved and reopened document.
- `paged-data-session/tests/{labels,datamerge}.rs` and `src/saved.rs`: labels, InDesign's own template, the parts.
- `paged-merge/tests/it/recordings.rs`: a named merge replaces its earlier run.
