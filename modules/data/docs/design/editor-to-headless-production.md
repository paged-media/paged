# From editor design to headless production

Design behind [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md),
written 2026-12-12 from a review of the code at `b19c00717`. It says what a product review of the
data workflow asked for, what the repository already decided or built that answers part of it,
where it contradicts accepted records, and the design and order of the work. The records named in
PM-0023's table are written as their code lands; this document is not updated after that.

## 1. The goal

Every layout or data decision that changes a published document is reproducible without the
editor. The editor authors, inspects and approves; the same engine runs the decision in the editor
and on an unattended worker, which reproduces the approved result or says precisely why it cannot.
An InDesign Server client keeps submitting its merge script without adopting anything new.

The first end-to-end case (the fixture `modules/data/conformance/publication/lighting/`): the
bundled sample's two Lighting products are chosen and sorted by SKU, their name and price bound,
a supplier update raises P-100's price to 44.90 and makes P-101's name too long for a one-line
title frame, the designer keeps the price linked and gives P-101 a shorter title for that frame
only, and a worker reproduces the approved page. An inserted product never inherits P-101's
title; a missing required font withholds the output with a finding.

Two production modes are distinct and named on every surface:

| Mode                           | Records                                           | When the source changes                                                                  |
| ------------------------------ | ------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Reproduce an approved snapshot | the approved ordered keys against the frozen data | other inputs make the approval stale; a retry reuses the approved inputs                 |
| Recurring publication          | a saved view over a fresh snapshot per run        | declared rules apply; duplicates, missing keys or a large page-count change go to review |

## 2. What the code does today (b19c00717)

- **Records.** The Data panel sorts and filters with SQL the service runs (editor ADR 291), but a
  table dropped on a page sends only the query and the visible columns
  (`apps/canvas/src/panels/data-panel.tsx`), so the table binds the whole query in the engine's
  order. A record can be dragged only from an unsorted, unfiltered grid, because the drop carries
  the row's position.
- **Identity.** A dropped design stores its record's position (`data-bundle/src/session.ts`
  `fixRecord`; the binding id spells the number; `persist.ts` saves `targets.record`,
  `targets.stepped`, `preview` as numbers). `record_status` already follows a placed record by key
  for the panel's marker, but Update re-resolves the stored position: after a row is inserted
  above it, the design shows the inserted record. The engine's key choice (`review::default_key`:
  the first column unique in both results, else the whole row) is internal, and the row diff's
  chosen keys are not saved. The position lives only in the session part, not in the binding's label,
  so the headless host, which resolves every binding at the one `--record` it is given
  (`paged-host/src/data/mod.rs` `ApplyRun`), and a document InDesign re-saved (which drops the
  parts) cannot tell two cards placed at two records apart.
- **Preview.** The record scrubber writes the document for every binding of the session, not only
  those over the picked query (data ADR 566), and the stepped record is saved (editor ADR 291). The
  overflow check previews the five longest candidates by writing them, and compares the number of
  overset stories in the whole document, so one story starting and another stopping cancel out.
  `resolve_lowered_at` re-links a binding; only `evaluate_at` and `preview_display` are reads.
- **Writers.** The module turns lowered content into mutations in TypeScript (`data-host-model`,
  `lower.ts`, `flow-writer.ts`, `catalogue.ts`); the host has its own writers for the same kinds
  (`paged-host/src/data/`), held to the same stamps by tests. A headless apply is a series of
  writes, and `paged data apply` saves the document before it reports a failed binding; a
  binding the host cannot write (`notHeadless`), a failed query or a missing source does not fail
  the run.
- **Dates and numbers.** Apply reads the wall clock for `TODAY()`; the batch job's `today`
  defaults to 0 (1970-01-01). The merge numbers records from 1 (InDesign's ranges), the apply from
  0, and the merge report's overset list by merged position.
- **Layout.** Multiple Records is fixed geometry (the template frames' union as a cell). A record
  flow is one unthreaded margin-box frame per page, each record as tall as its field count times a
  line height (data ADR 554). A catalogue copies the template page per record or group (data ADR
  560). Nothing instantiates a group of frames per record and measures it.
- **Checks.** Preflight (engine ADR 1352) has rules, severities, items, pages and rules that
  could not be checked, but no record and one profile. The data issues (data ADR 564) carry the
  record. The outlier scan reads at most 500 records. The publication contract and its approval
  (editor ADR 1236) are assessed in the editor only.
- **Runs.** The job API (engine ADR 1360) has `dataMerge`, no data apply, flow or catalogue
  operation, no request id or input digest, and records kept in memory (engine ADR 1362). Outputs
  are written in place; only the library's refs and the font cache are written by rename.
- **InDesign Server.** `mergeRecords` merges a copy re-opened from the saved file; `exportFile`
  after a merge exports that copy and closes it. The cloud `merge-data` route refuses
  `rulesFile`, `recordsPerFile` and the other options paged cannot honour.

## 3. What already exists to build on

| Need                               | Existing piece                                                                                                                                                                                                                                     |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The recipe                         | Labels carry the bindings and the document label the recipe (data ADRs 552, 559; engine ADR 1014, with one reader in Rust held to `conformance/labels/cases.json`)                                                                                 |
| A preview that writes nothing      | The write dry run: `CanvasModel::sandbox` and `preview` (engine ADR 1310); a story drawn in a copy of the scene (engine ADR 1035)                                                                                                                  |
| Did the worker reproduce it        | `CanvasModel::digest_report`: each page's display-list digest and the model's state hash (`paged digest`)                                                                                                                                          |
| Template revision, approval, audit | The document repository (engine ADR 180): content-addressed commits, `releases/<name>` refs created once, the evidence log, projection recipes; the library's releases and checkpoints (editor ADRs 225, 1234); dataset repositories on the server |
| Release requirements and approval  | The publication contract `x-paged:contract` (editor ADR 1236), guided export (1221), publication health (1223)                                                                                                                                     |
| Checks                             | `paged-preflight` (engine ADR 1352), data issues (data ADR 564)                                                                                                                                                                                    |
| Keyed identity                     | `record_status` (carry-forward by key), `review::row_diffs`                                                                                                                                                                                        |
| One door                           | `paged.dataMerge`/`dataApply`/`dataBindings` on the host and in scripts (engine ADR 1350); `host.model` calls as host operations (extensions ADR 1112)                                                                                             |
| Measured heights                   | auto-sized text frames (`paged-renderer/src/pipeline/auto_size.rs`), frame chains, `overset_story_ids`                                                                                                                                             |

## 4. Records this contradicts

- Data ADR 566 and editor ADR 291 (amendment of 2026-10-25): a preview writes the document and a
  stepped record is placed. Replaced by a preview that reads and an explicit **Place this record**.
- PM-0015's L4 row: catalogues, record flow and pagination are the module's. Amended by PM-0023.
- Data ADR 554: a record's height is a model. Replaced for measured layouts.
- Data ADR 553: sync state is not saved and a refresh is not reviewed before it writes.
- Data ADR 555: a batch outputs paginated flows, not documents.

Kept as decided: job records in memory (engine ADR 1362), paged schedules nothing (data concept
D-7), and the command line's write of a partly applied document on failure (now atomic, with
`--strict` to withhold it).

## 5. Design

D1 **One recipe, in labels.** The payload the labels carry gains a schema version with views
(filter, order, key fields per query), placements by record key, overrides by (record key, slot,
binding) with what happens when the source changes (`review`, `keep`, `follow`), repeat layouts,
and production defaults (mode, locale, date policy, contract). `paged data recipe DOC --json`
prints it.

D2 **Record scope and keys.** `RecordScope` is all records, a view, a key list, a numbered
selection with its base, or an InDesign range; `RecordKey` is typed values in key-field order.
`resolve_scope` returns ordered keys with missing and duplicate keys. A view compiles to SQL in
`paged-data-query` and passes `data_store::guard::check_query`; the grid calls it through
`data-js`. Choosing a key is confirmed by the user; the engine suggests one.

D3 **Evaluation context.** `locale` and `evaluationDate` on every data option type; the date
defaults to the host's clock, read once and reported.

D4 **Candidates and one batch.** The host's data writers return one batch for a scope.
`CanvasModel::candidate` applies it in a sandbox and answers pages, overset stories with their
frames, frame chains, created pages and digests; the worker keeps a candidate by id, draws its
tiles, and drops answers for an older revision. Placing applies the same batch to the document.

D5 **Composition.** One host operation with layout kinds fixed merge (`paged-merge`), flow,
repeat page and repeat group. The repeat group: a group whose frames are template slots named by
label; per record a copy filled and composed with auto-sized heights at the column's width; N
columns with a gap; keep-together; new pages from the template page; stamps `{recordKey, layout,
slot}`; only stamped content replaced; an instance taller than an empty frame is an error that
names the record and the height it needs.

D6 **One report.** `data.*` rules in `paged-preflight` (duplicate and missing keys, missing
values and assets, overset text, coarse pictures, unplaced records, failed bindings, conflicting
overrides), a finding's record context and measurement, coverage, an `info` severity, item
addresses spelled one way, the engine version, and the `data` and `contract` profiles. The
editor's contract assessment, publication issues and data issues read this report.

D7 **Sign-off and inputs.** Approving the contract makes a release of the document's repository;
the run's inputs are a projection recipe over it (data snapshot, ordered keys, engine version,
fonts, locale, date, output profile, mode) with the approved candidate's digests.

D8 **Staged runs.** `paged data publish` (and `paged.dataPublish`, the job operation
`dataPublish`, the MCP tool): resolve and check the inputs, compose, preflight under the contract,
compare digests in approved mode, export to staging, release by rename or upload, write the
completion manifest last, report the disposition. A request id is bound to the input digest.

D9 **One writer.** The module hands the host's writers its resolved content through `host.model`
(`doc.dataApply`, `doc.dataCandidate`, `doc.dataCompose`); each TypeScript writer leaves when its
kind moves, as `merge.ts`'s did (data ADR 567).

D10 **InDesign compatibility stays an adapter** (PM-0022): record selections map onto D2; script,
SOAP and cloud behaviour are unchanged and held by their recordings.

Words: "Proof" is the editor's screen mode. A composed copy is a **candidate**; the UI's
temporary view of one record is **Preview record**; the approved candidate's PDF and report are
the **production proof**; approving the contract and releasing is **sign-off**.

## 6. Order and acceptance

| Phase | Work                                                                                                                                                                                                                                          | Acceptance                                                                                                                                                                                |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | Records 558/559 accepted, PM-0023, this document, the Lighting fixture and tests of today's behaviour                                                                                                                                         | the fixture runs on both paths                                                                                                                                                            |
| 1     | Scope and keys in the engine, labels and options; the grid's output scope with visible and output counts; drop and drag by key; `data@1` additions; the double refresh, the regex field reader and the Dataset panel's first-column key fixed | A01 view to output in reverse SKU order; A02 insert, reorder, reopen, missing and duplicate keys never adopt a neighbour; A09 merge record 3 = apply index 2 = the same key               |
| 2     | Candidates; the host writers as one batch; the editor's writers moved kind by kind; staged writes and `--strict`; Preview record and Place this record; the overflow check per story                                                          | A03 previews change nothing in either of two editors; A07 no unapproved fetch or silent pass; A08 no partial result                                                                       |
| 3     | Data rules and the contract profile; full and sampled checks; review before refresh with saved decisions; keyed overrides                                                                                                                     | A04 accepted, kept and deferred changes through undo and redo; A05 a failure in record 501 and offsetting overflows both named; A12 (data, locale)                                        |
| 4     | Composition as one operation; the repeat group; flow and catalogue writers moved; Repeat with data in the editor; the binding inspector; grid reads pushed to the store                                                                       | A06 a multilingual card at two widths and an oversized instance agree on both hosts, and a re-run adds no pages                                                                           |
| 5     | Sign-off, run inputs, `dataPublish`, staged release, run report, InDesign adapter fixes                                                                                                                                                       | A10 existing InDesign scripts unchanged; A11 cancel, interrupted upload and retry release nothing twice; A12 changed inputs are stale in approved mode and re-evaluated in recurring mode |

Outputs are compared in layers so a difference says where it starts: data (keys, typed and
formatted values, fallbacks, overrides), layout (pages, key-to-page, geometry, line breaks,
overset, rule coverage), artifacts (PDF boxes, text, fonts, digests) and protocol (script results,
error shapes, job and SOAP behaviour).

Later, each once it has a portable representation, host support and tests: conditional variants
and nested groups, joins and computed fields, focal-point fitting, an extract of approved display
values for InDesign's fixed merge.

## 7. Status (2026-12-13)

What landed, and how it departs from section 5 where the code showed a better way:

- **Phase 1 (on main).** Record keys (engine ADR 1381, data ADR 568): a placed record keeps its
  key and follows it on every surface; `--key` on the command line; a key gone or held twice
  writes nothing. `data@1` places by key (extensions ADR 1113). The output scope is a **view**
  saved as a query the engine compiles (`paged-data-store`'s `view_sql`, not
  `paged-data-query`): every surface then runs a query, so D2's run-time `RecordScope` was not
  needed for views. The double ingest and the Dataset panel's first column and nominal frame are
  fixed; the keyboard places a record.
- **Phase 2.** A candidate is the apply on the model's sandbox (engine ADR 1382), not a
  `CanvasModel::candidate` of one batch: the host writers keep interleaving reads and writes, so
  D4's "one batch" is met as one undo step taken back on an error (engine ADR 1383). The editor's
  worker holds no data writers, so its candidates are the dry run of the module's own writes
  (`host.document.dryRun`, which now answers overset stories and draws a page): the overflow check
  and Preview record are reads (data ADRs 566, 569). `--strict` and `disposition` stage a run.
- **Phase 3.** Data findings and their context in the one preflight report, the full check over
  a range of records and the `contract` profile (engine ADR 1384). A refresh is reviewed before
  it writes (data ADR 570). Kept text is an override in the recipe, keyed by its record and
  reviewed when the data changes (engine ADR 1387): the milestone's overflowing title, fixed by a
  keyed override and released by a worker, is a test.
- **Phase 5 (core).** `paged data publish`, `doc.dataPublish` and the job operation
  `dataPublish` (engine ADR 1386): a candidate, its verdict, the approved proof's digest, the
  output whole and its manifest last. A job's `requestId` is bound to its request's digest
  (engine ADR 1360, amendment): a retry answers the job it made, another request under the id is
  refused.

- **Phase 4 (core).** The repeat group (engine ADR 1385): `paged data compose`,
  `doc.dataCompose`; a group's copies filled from Data Merge placeholders, measured by the
  composer, set in columns and rows onto added pages, a run replacing the last. Repeat with
  data in the Bindings panel (data ADR 571) hands the composition the query's records. The
  layout is kept in the recipe: every `paged data apply`, candidate and publish composes it
  again over the run's records (`data.layout.failed` when it cannot). A preview measures the
  copies in a copy of the document and lists their pages and heights before a run; Compare
  lists the pages one to four copies to a row would take. A copy's
  picture placeholders are linked to its record's picture, as Data Merge links them. The
  catalogue is the composition's page kind, written by the engine (D9), made headless by
  `paged data compose --page` and from the editor by `doc.dataCompose({ page, plan })`, kept
  in the recipe and made again by every apply. A record flow is written by the same engine
  writer on both hosts (`doc.dataCompose({ binding, page, flow })` from the editor; engine
  ADR 1014 amendment 7), and so are a barcode, an image, a table, a variable's placement,
  a refresh's values, the property and visibility bindings, the rules, a record dropped
  on a design and a data set's switch (`doc.dataApply`
  with `lowered`; it and `doc.dataCompose` carry the session's document label in the write's
  undo step;
  amendment 8, data ADR 551).

The editor's contract panel reads the engine's check (editor ADR 1244): the worker runs the
`contract` profile after each change and the editor words its findings from their `detail`.
The data door's fields read are the engine's parse. The Data panel's grid selects records and
saves them as a view's keys (data ADR 568). The data workspace (editor ADR 1245) is one panel
whose tabs are the six steps, each showing the data panels' parts that do it; Data layout, its
toolbar, the Data menu, the rail and every command that raised a data panel open it at a step. Its
Choose records opens with the output scope: the query or view the output reads, with the records
it is drawn from and the records in the output. Bind fields opens with the binding inspector: the bindings in
the selected frames, their value at the record shown, and what they read (a field, rules, a map
or an expression, compiled as the bind popover compiles them), display format, missing policy,
sync state and removal. With one item selected it shows which of its properties a binding can
reach and why the others cannot. Validate opens with the review list: a refresh's
changes and the issues together, grouped by cause, record, field or page, each shown on the page. Publish
opens with the output check: the records the output reads and the publication contract as the
engine checks it, and, once it is met, Sign off: the host asks the person for their name and the
release's, the engine signs (engine ADR 1388) and the editor releases the document in its library
(editor ADR 1246, extensions ADR 1114). A contract may ask for two people. The six data panels' ids are gone: the
workspace is paged.data's one panel beside the Data overview, and an old id in a host's profile
or a saved layout opens it until the deprecation ends.

Not yet: a record's candidate written by the engine's writers (D9; the module still shapes the
field writes it tries on a copy); kept text per record for a binding that shows many records;
a picture placeholder among the output's controls; a production run that takes its inputs from the
signed release (D7): since 2026-12-16 `paged data publish --approved` reproduces the signed pages,
and the caller still names the sources.
