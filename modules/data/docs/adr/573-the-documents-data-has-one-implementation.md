# 573: What a document says of its data is written and read in one place

- Status: Accepted 2026-12-30
- Extends: [ADR 552](552-binding-is-a-recipe.md), [559](559-bindings-stay-indesign-compatible.md),
  [560](560-template-fields-are-binding-targets.md), [567](567-the-merge-is-the-engines.md); applies PM-0026
- Engine side: engine [ADR 1541](../../../../engine/core/docs/adr/1541-a-documents-data-is-live-on-every-surface.md)

## Context

Four things were written twice, once in the bundle and once in Rust for the command line: the label reader
(ADR 559 point 7, "one reader in each language"), and nearly so the label planner, the reading of a CSV
file's encoding and the Data Merge template. The command line had no planner, so a document it changed
lost the change when the editor opened it.

## Decision

1. **`paged-data-session` owns them**: `labels` (what each item's label says, the recipe the labels give back,
   the recipe that fits the document's label), `datamerge` (the template and its CSV) and `saved` (the
   session part and its versions); `paged-data-store::text` reads a text file's bytes. The bundle calls
   them through `data-js` (`document.rs`); the host calls them directly.
2. **The bundle keeps what only a page has**: reading the item tree, the facts of the session, and the
   `host.objects` batch the writes travel in.
3. **The typed commands answer alike.** `refresh` and `apply` answer `{ recordCounts, failed, missingSources }`,
   `apply` also `applied` per binding, instead of a sentence for the status line. `apply` at record 0 also
   makes the repeats and catalogues the document keeps. A data set that does not exist is refused,
   `repeat` takes a group by its address or its id, a query's `recordCount` reads its data first, and
   `page:x > plugin:media.paged.data/binding` finds the bindings of the items on that page.
4. **A variable binding shows in the text variable `paged:<binding id>`** (ADR 559), in one named after the
   binding's target where a person made it, else in its placeholder fields. One the document does not show
   yet is placed in a frame of its own: on the page on screen, without a window on the first page. The
   command line used to look by the target's name alone and missed the editor's variables.
5. **One session has one text.** The stored session and the document's label are written with every object's
   keys in order and JavaScript's numbers (`paged_fmt::js_json::sorted_json`, `sortedJson`), so the hash
   that names a session is the same whoever stored it. An older document keeps its bytes until it changes.
6. **Records are read with a CSV's text as written on every surface**, so a merge places what the file says. A
   repeat reads them the same way: the query names the records and their order by its typed columns, and only
   the texts come from the file. In the editor a repeat used to run the query over the texts, so
   `ORDER BY price` put 10 before 7.
7. **A repeat's layout is kept before its copies are made**, so the write that makes them carries it and one
   undo takes both back; a repeat that is refused leaves the layout there was. **A record flow's first frame
   keeps its binding**, as the editor's does, whoever placed it.
8. **A Data Merge template is made from the document's IDML export** (`exportIdml`), not from the package a
   `.paged` file holds.
9. **A command waits for the document's session.** One sent while a document is still being opened runs after
   the saved session is read, instead of being overwritten by it.

## Consequences

- `conformance/labels/cases.json` is replayed by one reader; `PAGED_UPDATE_GOLDEN=1` with the Rust test records it.
- A module command's answers and the document it leaves are compared with the editor's
  (docs/development/surface-parity.md, "What a module's commands do").
- A label the bundle plans is byte for byte the one `paged data apply` plans: a document that went
  through both has nothing to write again.
- In the editor `apply` still makes one undo step per table, repeat and catalogue; natively it makes one
  for the run.

## Evidence

- `packages/data-bundle/test/{property,protocol69,persist}-real-core.spec.ts`, `test/datamerge-template.spec.ts` and
  `test/conformance/scenarios.ts` over the engine's wasm.
- `paged-data-session/tests/labels.rs`, `tests/datamerge.rs`; `paged-host/tests/it/data.rs`.
