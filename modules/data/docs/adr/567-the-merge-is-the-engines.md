# ADR 567 — The merge is the engine's: the data module hands it records and choices

- **Status:** Accepted 2026-12-07. Amends the Data Merge of
  [ADR 566](566-the-variable-data-workflow-is-legible.md) (its writer, not its workflow).
  Amended 2026-12-08 by engine
  [ADR 1350](../../../../engine/core/docs/adr/1350-data-merge-is-one-implementation-in-the-engine.md)'s
  amendment 1: the module's merge runs as a host operation (`host.model` sends no wall clock),
  and the engine's batch no longer clones every frame per child (W8 had failed on the editor
  console's 2 s deadline after its batch had committed).
- **Scope:** `data-bundle/src/merge.ts` (the writer leaves; `mergeRecords` and `probeTemplate`
  call the engine), `src/session.ts` (`mergeRecords`, `mergeToNewDocument`), `src/engine.ts`
  (`merge_records`), `data-js` (`merge_records`), `paged-data-session` (`merge_records`). The
  engine's side is engine [ADR 1350](../../../../engine/core/docs/adr/1350-data-merge-is-one-implementation-in-the-engine.md).

## Context

The Data Merge writer was TypeScript (`merge.ts`): it read the record template off a page
through the host, asked `data-js` for the plan, built the batch and measured overset. The engine
now merges (`paged-merge`, engine ADR 1350) for the command line, scripts, the servers and
InDesign's scripts. Two writers would drift.

## Decision

The data module merges through the engine. `mergeRecords(host, records, options)` calls the
active document's `dataMerge({ records }, options)` on paged's object model (`host.model`): the
records are the query's result as delivered (`data-js`'s `merge_records`, the "as written" query
where the source is CSV, as before), the options the session's choices — the template page, the
image placeholders a user chose (the engine also finds InDesign's own), `consume` or `keep`, the
label naming the merge and its query (the engine removes what an earlier merge of that name
made, in the same undo step: amendment of 2026-12-30) and the template the merge consumed last time (`storedTemplate`, which the engine
merges through only when the page holds none). The engine's report is the module's
`MergeResult`; its template is stored for the next merge. A merge to a new document probes the
template with a merge of no record before it copies the document.

What stays in the module: the session's choices, the labels' reader, the Data panel and the
measure of placed text for the issues lane (data ADR 564: `storyFont`, `storyFaces`,
`measureWords`).

## Evidence

- `test/merge-real-core.spec.ts`: the eight InDesign recordings through the module and the
  engine's merge on real core.
- `src/__tests__/merge.test.ts` (what the engine is handed and what its report becomes),
  `merge-session.test.ts` (the stored template handed back), `protocol69-consumers.test.ts`
  (a merge to a new document).
- The engine's own: `paged-merge`'s recordings, the re-merge, the fresh frame.

## Consequences

- `data-js` no longer exports `plan_merge`, `merge_words` or `merge_overset`: the module does
  not plan or measure a merge. `DataSession::plan_merge` stays for the oracle lane
  (`data-conformance`), and `data-lower`'s planner and overset rule are the engine's.
- A merge needs an engine whose object model has `doc.dataMerge` (the editor's own, built from
  the same revision; plugin-sdk 0.74.3-canary.125 types it). A host function is not a wire
  change: the protocol stays 85.
