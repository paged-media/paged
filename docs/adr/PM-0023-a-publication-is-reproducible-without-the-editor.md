# PM-0023 — A publication is reproducible without the editor

- **Status:** Accepted 2026-12-12 (the owner's decision). The design behind it, with its review of
  the code at the time, is [`modules/data/docs/design/editor-to-headless-production.md`](../../modules/data/docs/design/editor-to-headless-production.md).
- **Amends:** [PM-0015](PM-0015-data-and-actions-are-platform-layers.md) (the L4 row: data-driven
  composition moves into the engine, as the merge did in engine ADR 1350).
- **Scope:** `engine/core` (`paged-data-*`, `paged-host-api`, `paged-host`, `paged-canvas`,
  `paged-preflight`, `paged-jobs`, `paged-cli`, `paged-script`), `modules/data` (its bundle and
  `data-js`), `platform/extensions` (`data@1`), `apps/editor` (the Data panel, the bind popover,
  the publication contract, the output dialog).

## Context

paged can already reach a data-bound document from every surface: the bindings live in labels and
the engine reads and applies them (engine ADR 1014), the Data Merge is one implementation in the
engine (engine ADR 1350, data ADR 567), and the command line, scripts, the HTTP API, the job API
and the InDesign Server adapter reach the same host (PM-0022). What a designer decides in the
editor still does not always survive the trip:

- **Which records.** The grid's filter and sort never leave the grid; a table dropped on a page
  binds the whole query. A record dropped on a design is stored as its position, so after a row is
  inserted above it, Update shows another record.
- **Preview.** Stepping through records writes the document (data ADR 566) and is saved with it
  (editor ADR 291, amendment of 2026-10-25). The overflow check compares the number of overset
  stories in the whole document before and after.
- **Two writers.** The editor's module turns resolved content into mutations in TypeScript; the
  host has its own writers for the same kinds ("headless twins", engine ADR 1014 amendments 3–4),
  held together by tests. A headless apply is several writes, not one, and the command line saves
  a partly written document before it reports the failure.
- **Layout.** A record flow's height is its field count times a line height (data ADR 554); no
  layout repeats a group of frames per record and measures it.
- **Release.** Preflight has no record dimension (engine ADR 1352); the publication contract and
  its approval are assessed only in the editor (editor ADR 1236); a job reports success, not
  whether its output may be released; nothing records the inputs a run used.

## Decision

Every decision that changes a published document is stored in the document and evaluated by the
engine, so the editor and an unattended worker produce the same result from the same inputs, or
the worker says precisely why it cannot. The editor authors, previews and approves.

1. **One recipe, in labels.** The publication recipe is the binding recipe the labels already carry
   (data ADRs 552 and 559, engine ADR 1014), extended under a new schema version: per-query views
   (filter, order, key fields), placements by record key, overrides keyed by record, slot and
   binding, repeat layouts, and production defaults. The engine's one reader reads every version.
   A JSON form of the recipe is printed for review and automation; it is not a second store.
2. **Record scope and identity are engine types.** A scope is all records, a view, a list of record
   keys, or a numbered selection; a record key is the ordered typed values of the key fields
   (`"001"` is not `1`). One function resolves a scope to ordered keys and reports missing and
   duplicate keys. The merge's 1-based selections, the apply's 0-based `--record` and InDesign's
   ranges are spellings of it. A view becomes SQL in Rust and passes the one query guard.
3. **The evaluation context is an input.** Locale and evaluation date are options of every data
   operation. A surface that is given no date takes the host's clock once and reports the date it
   used; no apply reads the wall clock on its own.
4. **A candidate is a sandbox, a write is one batch, and there is one writer.** The host's data
   writers produce one batch for a record scope. Previewing applies it to a copy of the document
   (`CanvasModel::sandbox`, engine ADR 1310) and reads the copy (pages, overset per story, frame
   chains, digests, findings); the document, its history, its revision and the data session do
   not change. Placing applies the same batch to the document, all or nothing, as one undo step.
   The editor reaches these writers through paged's object model, as it reaches the merge, and its
   TypeScript writers leave kind by kind.
5. **Composition is a host operation.** Fixed merge, record flow, repeat page and **repeat group**
   (a group of frames instantiated per record, measured by the engine's composer at its real width,
   arranged in columns, continued on new pages, each instance stamped with its record key and
   template slots) are one host operation with one report. It replaces only the content it
   generated and stops with a bounded error on an instance that cannot fit an empty frame.
6. **One report.** `paged-preflight` checks data too: missing and duplicate keys, missing values
   and assets, overset text, coarse pictures, unplaced records, failed bindings, overrides in
   conflict. A finding may carry the record, binding, slot and layout it concerns, and says whether
   a measurement is exact or estimated; a report says how many records it covered and whether it
   sampled. A sampled check never reports a pass. The publication contract (`x-paged:contract`,
   editor ADR 1236) becomes a preflight profile, so the worker applies the check the editor shows.
7. **Approval and runs live in the document's repository.** Signing off a publication approves its
   contract and makes a release of the document's repository (engine ADR 180), whose tree holds
   the template, the recipe and the imported data. A run's inputs are a projection recipe over that
   release: the data snapshot, the ordered keys, the engine version, the fonts, the locale, the
   evaluation date, the output profile and the mode, with the approved candidate's page digests.
8. **A production run is staged and says what it released.** A run either reproduces an approved
   snapshot (other inputs make the approval stale) or evaluates a recurring publication against a
   fresh snapshot under its policy. It composes a candidate, preflights it under the contract,
   compares it with the approved digests where it must, writes to a staging place and releases by
   rename or upload, the completion manifest last. Its disposition (released, withheld, review
   required) is reported apart from the job's state. A retried request with the same id and input
   digest answers the known result; job records stay in memory (engine ADR 1362 is unchanged), so
   this holds within a server's lifetime.
9. **Existing behaviour stays.** `paged data apply` and `paged data merge` keep writing their output
   when a binding fails and keep exiting non-zero; the write becomes atomic, and `--strict`
   withholds the output. Job states, `dataMerge`, SOAP responses and InDesign script behaviour do
   not change; the InDesign adapter maps its record selections onto (2) and refuses, with the
   reason, a layout its clients cannot express.
10. **paged schedules nothing.** A recurring publication is a run its caller submits (data concept
    D-7 stands).

### PM-0015's L4 row

PM-0015 kept "Data Merge, catalogues, record flow and pagination rules, record templates, batch" in
the module. Engine ADR 1350 moved the merge into the engine, and engine ADRs 028 and 1014
(amendment 4) already say pagination is the engine's. With this record, **composition** (merge,
flow, repeat page, repeat group) and the writers are the engine's; the module keeps the workflows'
authoring: its panels, the session's choices and the reading of reports.

## Records

Each record is written when its code lands.

| Record | Topic |
|---|---|
| data 558, 559 | The universal property binding and bindings in labels, recorded as accepted (prerequisites of 1) |
| data 568 | Output scope is a view; a placement follows its record's key |
| engine 1381 | Record scope, record keys and the evaluation context on every surface |
| extensions 1113 | `data@1`: output scope, placement by key, candidates, capabilities |
| engine 1382 | A candidate is a sandbox; a data write is one batch from one writer |
| data 569 | Preview is a read; Place this record commits (amends data 566 and editor 291) |
| engine 1383 | A run is staged and reports its disposition |
| engine 1384 | Data rules, record context and coverage in the preflight report; the contract profile |
| data 570 | A refresh is reviewed before it is committed; decisions are kept by record, slot and binding |
| editor 1244 | The publication contract is assessed by the engine (amends editor 1236) |
| engine 1385 | Data composition is one host operation; the repeat group is measured (written 2026-12-13 for the repeat group, `paged data compose`; the catalogue and the record flow move onto it with D9) |
| data 571, editor 1245 | Repeat with data; the data workspace (scope and counts, record navigator, binding inspector, review, output dialog) (data 571 written 2026-12-13: the selected group, repeated from the Bindings panel) |
| engine 1386 | The production run: approved snapshot or recurring, inputs as a projection recipe, `dataPublish` |
| engine 1387 | Overrides keyed by record in the recipe, reviewed when the data changes (added 2026-12-13: D1's overrides, the milestone's keyed fix, a record of its own) |
| engine 1388, editor 1246, extensions 1114 | The sign-off: one rule in the engine, one question in the editor, the door a plug-in asks through (added 2026-12-16) |

## Order

0. The records above that already describe the code (558, 559), the dated amendments this record
   implies, and one shared fixture (`modules/data/conformance/publication/lighting/`) with tests of
   today's behaviour on the editor's and the headless path.
1. Scope and identity (2, 3).
2. Candidates, one writer, staged writes (4, 9).
3. The data rules, the contract profile and review before refresh (6).
4. Composition and the repeat group (5).
5. Sign-off and the production run (7, 8).

## Consequences

- The editor and the headless host are held to one fixture: equal record order, values and page
  digests on both.
- A dropped design follows its record; a missing or duplicate key is a review item, never a
  silent substitution.
- Records 554 (height model), 555 (batch output), 553 (sync state not saved), 566 and editor 291
  (preview writes) are amended or superseded as their phases land.
- "Proof" stays the name of the editor's screen mode (editor ADR 1212, engine ADR 1306); a composed
  copy is a **candidate**, and the approved candidate's PDF and report are the **production proof**.
