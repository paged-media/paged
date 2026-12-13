# ADR 1113 — `data@1` names a record by its key

- **Status:** Accepted 2026-12-13. Reserved by
  [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md)
  for the data door's additions; this is the first. Amends
  [ADR 343](343-the-data-door.md). Amended 2026-12-13: a view is saved through the door. Amended 2026-12-13: a write is tried on a copy (`document.dryRun@1`).
- **Scope:** `packages/plugin-api/src/data-tables.ts` (the data door's table types, moved out of
  `host.ts`, which stays under its size record: `DataTableInfo` gains `key`, `DataRecordRef` is
  new), `host.ts` (`DataService.placeRecord` and `DataSurface.placeRecord` take a record's number
  or its key), exported from the contract's index; `packages/plugin-sdk/src/testing.ts` (`fakeDataService`: a
  table's `key`, `placeRecord` by key). plugin-sdk and plugin-api move to 0.74.3-canary.134,
  `API_VERSION` to 0.2.578. The service side is data
  [ADR 568](../../../../modules/data/docs/adr/568-a-placed-record-follows-its-key.md); the
  editor's grid sends keys (editor ADR 291, amendment 2026-12-13).

## Context

A consumer placed a record by its number in the query's result (`placeRecord(target, query,
record)`). A number names a row only while the data and the order stay as they were: the editor's
grid therefore let a row drag only while it showed the query's own order, and a placed record
showed another one after the data changed. paged.data now names records by a key the user
confirms (engine ADR 1381, data ADR 568).

## Decision

- A query table says which fields name its records: `DataTableInfo.key`, absent when none does.
- `placeRecord` takes the record's number or `{ key: { field: value, … } }`, the values of every
  key field. Placed by its key, a record is the one record holding it, in any order the consumer
  shows; a key no record or several hold is refused with the reason, as is a key over a table
  that names its records by none or by other fields.
- A consumer sends a key only to a table whose `key` names the fields, so a service that names no
  keys never receives one. The change is additive: the revision of `API_VERSION` moves.

## Consequences

- The editor's Data panel drags a keyed query's rows in any sort or filter, each carrying its key.
- The output scope (all records, a view, the selected records) and capability discovery are later
  additions to this record.

## Amendment (2026-12-13): a view is saved through the door

`data@1` saves a view (data ADR 568, amendment): `DataView` (`base`, `filter` of
`DataViewFilter`, `match`, `sort`, `keys`), `DataService.saveView?` and `DataSurface.saveView`
(the `write` role, as defining a transform is), refused with the reason; a query table that is a
view says so in `DataTableInfo.view`. The data door's value types (bindings and their status,
placements, issues, the pipeline, asset columns) moved from `host.ts` to `data-tables.ts` with
the table types, so `host.ts` stays under its size record. plugin-sdk and plugin-api move to
0.74.3-canary.135, `API_VERSION` to 0.2.579.

## Amendment (2026-12-13): a write is tried on a copy

The candidates PM-0023 reserves this record for start with the document door:
`host.document.dryRun(query)` (`document.dryRun@1`, a read under `capabilities.document.read`)
sends the engine's dry run (`RequestPreview`, engine ADRs 1310 and 1382) and answers its report,
which now names the stories the write would leave overset beside those overset now, and the page
count. `PreviewQuery` and `PreviewReport` are exported from the contract. The document door's
whole-object reads moved to plugin-sdk's `document-reads.ts`, the data provider types to
plugin-api's `data-providers.ts`. plugin-sdk and plugin-api stay at 0.74.3-canary.136 (the
unlanded bump of ADR 1382's catalog change), `API_VERSION` 0.2.580.
