# ADR 1381 — A record is named by its key, and the evaluation date and locale are inputs

- **Status:** Accepted 2026-12-12. Amended 2026-12-13: the placement rule is the session's, and
  the editor follows it (data ADR 568). Amended 2026-12-13: a view is a query.
- **Scope:** `paged-data-core` (`RecordKey`, `Query::key`, `BindingDef::record`: an additive
  amendment of the frozen contract), `paged-data-session` (`DataSession::record_key`,
  `records_with_key`, `key_from_json`, `binding_record`, `set_binding_record`; `batch::Job`),
  `paged-host` (`data::apply`, `ApplyRun`, `evaluation_day`, `clock_day`, `run_batch`),
  `paged-host-api` (`DataApplyOptions`), `paged-cli` (`paged data apply --key`, `--date`,
  `--locale`). The first engine record of
  [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md);
  amends [ADR 1014](1014-bindings-live-in-labels-and-the-engine-applies-them.md) and
  [ADR 1350](1350-data-merge-is-one-implementation-in-the-engine.md).

## Context

A binding placed at one record kept the record's position: `paged data apply --record 1`, and
the editor's record drop (`targets.record`). After a supplier inserts a row above P-101, record
1 is another product, and a card made for P-101 shows it without a word. The engine already
followed records by key for the Data panel's status marker (`record_status`), but nothing that
writes did.

`TODAY()` read the wall clock inside `paged data apply`, and a `paged data batch` job without
`today` evaluated it at 0, 1970-01-01. The two lanes disagreed, and neither could reproduce a
result on another day. The headless lanes had no way to name a locale.

## Decision

1. **A record is named by its key.** `RecordKey` is the key fields' values, in the key's order,
   typed as the result types them (the text `"001"` and the number 1 differ). A query may declare
   its key fields (`Query::key`). The record numbering a key resolves in is the one the record
   stepper uses: as delivered when the query orders its result, else stabilized.
2. **A placement keeps its key.** `BindingDef::record` is the record a per-record binding
   (property, visibility, variable, image, barcode) was placed at. It rides in the binding's
   element label and in the document label's recipe, so a document InDesign re-saved keeps it.
3. **An apply resolves each binding where it belongs.** At the run's key (`--key sku=P-101`,
   `{ key }`) when the binding's query has its fields, else at the run's record, else at the
   record the binding keeps, wherever the data moved it, else at record 0. A kept key that is
   gone or names several records fails its binding and leaves it as it was; no neighbour stands
   in. A run key no query has is refused before anything is written.
4. **What a binding keeps follows what it shows.** A binding written at a key keeps it; written
   at a record of a query that declares a key, it keeps that record's key; written at a record
   of a query without one, it keeps none. A binding that failed or was kept by its sync state
   keeps what it had.
5. **The evaluation date and locale are inputs.** `DataApplyOptions::evaluation_date` (`--date`)
   and `locale` (`--locale`); an apply reads no clock. A surface whose caller names no date reads
   the day once and hands it on (`evaluation_day`), the report names it (`evaluationDate`), and a
   batch job without `today` takes the day its surface runs it.
6. **The report says where each binding resolved**: its record and key per row; `paged data
   bindings` shows the key each binding keeps.

## Consequences

- A record number keeps its meaning for a query without a key, and a recipe written before
  this record loads and saves byte for byte (both new fields are omitted when empty).
- The editor still keeps a dropped record as a position in its session part; it moves onto
  `BindingDef::record` with the output scope (data ADR 568, reserved by PM-0023). Until then a
  document the editor saves after a headless apply keeps the labels' keys only as long as the
  editor round-trips them.
- The scopes beyond one key or one number (a view of the grid, a list of keys, InDesign's record
  ranges) are added to this record when the output scope lands.
- The data language's locale table is unchanged: a locale it lacks (`en-IE`) is refused by
  name.

## Amendment (2026-12-13): one placement rule, and the editor follows it

Where a kept key is now moved from the headless apply into the session:
`DataSession::kept_placement` (with `placement_of_key` and the `Placement` it returns, in
`paged-data-session`'s `core/keys.rs`) answers it for the apply and, through `data-js`, for the
editor (data [ADR 568](../../../../modules/data/docs/adr/568-a-placed-record-follows-its-key.md)).
The session also suggests a key (`suggest_key`: the first field present and unique), declares one
(`set_query_key`) and places a binding at a record by it (`place_binding_at`). The editor's record
drop keeps the key over a query that declares one, and every editor resolve follows a kept key,
also one a headless apply set; the consequence above that the editor keeps only a position holds
for a query without a key.

## Amendment (2026-12-13): a record scope that is a view is a query

The record scope "a view" (filter, sort, selected keys) is not a run-time option: it is a query
whose SQL `paged-data-store`'s `view` module compiles from a `QueryView` (data
[ADR 568](../../../../modules/data/docs/adr/568-a-placed-record-follows-its-key.md), amendment).
`DataSession::define_view` compiles and defines it, keeps the definition in the payload's `views`
and gives it its base's key; defining the base again (`define_query`) or declaring its key
(`set_query_key`) compiles each view over it again; `define_query` of a view's own id makes it a
plain query. A headless run therefore needs nothing new to reproduce a view: it runs the saved
SQL. `data-js` exposes `define_view` and `views`.
