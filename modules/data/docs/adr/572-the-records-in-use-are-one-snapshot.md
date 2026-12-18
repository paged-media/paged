# ADR 572 — The records in use are one snapshot, named by revision and keys

- **Status:** Accepted 2026-12-18. Direct Layout stop-release test R06 and study 30.01. Amends
  [ADR 567](567-the-merge-is-the-engines.md) (the merge reads a reference and labels each frame
  with its record's key), [ADR 568](568-a-placed-record-follows-its-key.md) (the output scope
  takes the records it reads), [ADR 569](569-preview-is-a-read.md) (the preview browses the
  records in use) and engine
  [ADR 1350](../../../../engine/core/docs/adr/1350-data-merge-is-one-implementation-in-the-engine.md)
  (the merge label's `key` and `revision`).
- **Scope:** `paged-data-session` (`core/snapshot.rs`: `QueryResultRef`, `RefStatus`, `RefView`,
  `snapshot_query`, `result_ref`, `ref_status`, `check_ref`, `ref_records`, `merge_records_of`,
  `plan_batch_of`; every ingest counts a revision); `data-js` (the same, wasm); `paged-merge`
  (`MergeLabel.keys`, `revision`); `data-bundle/src/result-ref.ts` (the records in use),
  `src/query/store.ts` (`snapshot`), `src/session.ts` (refresh, merge, batch plan),
  `src/merge.ts` (the label's keys), `src/object-model.ts` (`media.paged.data.useRecords`),
  `src/panels/output-scope.tsx` ("Use N records"),
  `src/panels/output-check.tsx`, `src/bar/record-view.ts`, `src/bar/data-bar.tsx`,
  `src/bar/steps-control.tsx`, `src/panels/workspace-panel.tsx`.

## Context

A query's records reached the output through several readers, each of which read the query's
result at the moment it ran: the record preview, the output scope's counts, the merge, the batch
plan and the check before publishing. Nothing said whether two of them read the same records.
A refresh between a preview and a merge merged other records under the same query name; the
merge read the records again over the CSV sources as written, a second query whose `WHERE`
compared text (`'10' > '3'` is false) and could choose other records than the typed query the
preview had shown. Merged frames were labelled with the record's position in the merge, which
another order of the source's rows makes name another record.

## Decision

1. **A query's result has a revision.** The session counts, per query, the deliveries whose
   content changed: equal data again keeps the revision, any change makes a new one. It is the
   session's count (a reopened document starts again at 1).
2. **A refresh takes one snapshot.** `snapshot_query` runs the query typed and, over the CSV
   sources, as written, and aligns the two runs record by record: by the query's declared key,
   or without one row by row with every text field agreeing. Where they do not name the same
   records, the snapshot holds no as-written view and its reference says why; the merge then
   writes the typed values of the records the typed query chose, never other records.
3. **The reference names the records.** `QueryResultRef {query, revision, keys, keyFields,
   asWritten}`: each record's key in record order (one key field: its value as text; several: a
   JSON array of the texts), or `#n` where the query declares no key, a position that holds only
   for that revision.
4. **Readers take a reference and refuse a stale one.** "Use N records" in Choose records makes
   the output query's current reference the records in use. The record preview browses them by
   key, the merge (`merge_records_of`) and the batch plan (`plan_batch_of`) read them, and the
   output check checks them; each refuses a reference whose revision is no longer the query's,
   with both revisions named, and the bar and the output scope say the records changed. A
   script, the CLI's `paged invoke` and plugin-sdk's object model take them with the command
   `media.paged.data.useRecords`; `media.paged.data.merge` reports the revision and the keys it
   merged.
5. **A merged frame's label names its record's key.** Where the query names its records by a
   key, the merge hands the engine the keys and the revision (`MergeLabel.keys`, `revision`);
   each frame's label carries `key` and `revision` beside the record's position. A position
   (`#n`) is no record's identity, so a query without a key labels as before. A host whose engine predates them merges without
   them and says so in the merge's diagnostics.
6. The six steps of ADR 566 are on the Data layout's bar where it is wide, one step selector
   where it is short; the query panel stays mounted across the steps, so a filter being set up
   survives a visit to another step.

## Consequences

- One merge is one undo step that removes exactly the pages it added (ADR 567); with the
  reference, what it added is the records the preview showed.
- A position key (`#n`) is honest only within its revision; a provenance reader must not take
  it for a record's identity (Direct Layout 23.02).
- The typed `merge_records(query)` and `plan_batch(query)` stay for callers without a
  reference (the headless batch runner, scripts).
