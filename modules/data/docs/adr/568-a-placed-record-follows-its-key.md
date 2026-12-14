# ADR 568 — A placed record follows its key, which the user confirms

- **Status:** Accepted 2026-12-13. The editor half of engine
  [ADR 1381](../../../../engine/core/docs/adr/1381-a-record-is-named-by-its-key-and-the-evaluation-context-is-an-input.md),
  reserved by [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md).
  Amends [ADR 552](552-binding-is-a-recipe.md) (the recipe keeps a query's key and the record a
  binding is placed at) and editor
  [ADR 291](../../../../apps/editor/docs/adr/291-the-data-panel.md) (a dropped record is
  a key when its query declares one). The output scope that PM-0023 reserved this number for
  with it is added to this record when it lands. Amended 2026-12-13: the output scope is a view.
- **Scope:** `data-bundle/src/placement.ts` (where a binding resolves, the key methods),
  `src/session.ts` (its wiring, the record drop's `fixRecord`, the restore),
  `src/property-session.ts` (`applyProperties`), `src/drop-place.ts` and `src/data-door.ts` (a
  record by its key), `src/panels/query-panel.tsx` (the key control), `src/engine.ts`; `data-js`
  (`query_key`, `suggest_key`, `set_query_key`, `place_binding_at`, `kept_placement`,
  `record_for_key`); `paged-data-session` (`core/keys.rs`: `Placement`, `kept_placement`,
  `placement_of_key`, `record_for_key`, `suggest_key`, `set_query_key`, `place_binding_at`).

## Context

A record dropped on a design (editor ADR 291) was kept as its position in the query's result
(`targets.record`). After the data changed, Update resolved the design at that position again:
with a row inserted above it, the card placed for one product showed another, and nothing said
so (the Lighting fixture, `modules/data/conformance/publication/lighting`: the P-101 card showed
P-100A). Engine ADR 1381 gave the data engine record keys, and the headless apply follows the key
a binding keeps; the editor still resolved positions, so the two surfaces disagreed about the
same document.

## Decision

1. **The user confirms the key.** A query's records are named by the fields it declares
   (`Query::key`). The session suggests the first field present and unique in the query's result
   (`suggest_key`); the query panel shows the suggestion and declares it only when the user
   confirms it ("Name by sku"), and can forget it. A query without a key places records by
   position, as before.
2. **A placed record keeps its key.** A record dropped over a query with a key keeps that
   record's key (`BindingDef::record`, through `place_binding_at`). Declaring a key later gives
   every record already placed over the query the key of the record it shows. The key rides in
   the payload and in the bindings' labels, so the headless apply and an InDesign round trip see
   it.
3. **One rule says where the key is.** Every resolve asks the engine where the key a binding
   keeps is now (`DataSession::kept_placement`, the function the headless apply calls): fields,
   pictures and barcodes through `resolveFor`, properties and visibility grouped by record into
   one batch. The position the session part keeps (`targets.record`) follows the key, for a
   reader that knows only positions. A key set by a headless apply is followed the same way.
4. **Nothing stands in.** A key that is gone from the data, or held by more than one record,
   resolves nowhere: the binding is not written, its content keeps what it showed, and the reason
   is reported against the binding (`no record of lighting has sku=P-101`).
5. The record the preview stepper shows, and a record a caller names, keep their meaning.

## Consequences

- The Lighting fixture's editor case passes as written (`expect.json` `v2.placed[1]`); without a
  key, the characterisation that a position shows whatever row is there stays.
- A record placed by position over a query without a key is not flagged when its row moves; the
  record status counts it, and review before a refresh is ADR 570.
- A record is also placed by its key: `data@1`'s `placeRecord` takes `{ key }` for a query that
  names its records (extensions ADR 1113), resolved by the engine (`record_for_key`), and the
  editor's grid drags a keyed query's rows in any sort or filter with their keys.
- The output scope (all records, a view of the grid, the selected records) is still to come.

## Amendment (2026-12-13): the output scope is a view

The grid's filter and sort, and the selected records by key, are saved as a **view**: a query of
its own whose SQL the engine compiles from that definition (`paged-data-store`'s `view_sql`: the
base query as a subquery under its name, then the grid's own WHERE and ORDER BY clauses, guarded
like every query). The session keeps the definition (`DocumentPayload.views`), compiles the view
again whenever its base is defined again or given a key, and names the view's records by its
base's key; a query given its own SQL is no view any more. A table, a flow and a production run
over a view read its records in its order on every surface, because they read a query.

The Data panel saves one ("Save as view…", the data door's `saveView`, extensions ADR 1113) and
says on a view's tab what it is a view of. `modules/data/conformance/views/cases.json` holds the
grid's `gridSql` and the engine's `view_clauses` to the same text, and the engine's tests hold a
view to the rows the grid shows. The selected records are part of the definition (`keys`, kept in
their order); the grid offers no record selection yet: that is the data workspace (ADR 571,
editor ADR 1245). The bundle's query methods moved to `src/query-defs.ts`.

## Amendment (2026-12-13): the grid selects records

The Data panel's grid selects records of a query that names key fields: ⌘ or Ctrl-click adds or
removes a row, Shift-click a range, a plain click chooses one row as before. The selection is kept
by key, so a scroll or a refresh keeps it, and Save as view keeps the selected records as the
view's `keys`, with the filter and sort if there are any (`apps/canvas/src/panels/data-panel.tsx`,
`data-view.tsx`; `test/panels/data-panel.dom.test.tsx`).

## Amendment (2026-12-15): the output reads the chosen query

The data workspace's Choose records (editor ADR 1245) chooses the query the output reads, a query
or one of its views, with two counts: the records it is drawn from and the records in the output.
Data Merge, Repeat with data and the batch plan read that query when none is named.
