# ADR 1384 — A data run's findings are preflight findings, with the data they are about

- **Status:** Accepted 2026-12-13.
- **Scope:** `paged-preflight` (`Finding::context`, `FindingContext`, the `info` severity,
  `PreflightReport::recount`; `data`: `DATA_RULES`, `data_findings`, `add_data`; `contract`: the
  profile `contract`, `contract_of`, `contract_findings`, `add_contract`), `paged-data-session` (`Placement::Unresolved::cause`,
  `keys::Unresolved`), `paged-host` (the apply row's `code` and the report's `recordCounts`;
  `data::problems` and the candidate's preflight read the data findings; `data::check`,
  `parse_records`), `paged-host-api` (`DataApplyOptions::records`), `paged-cli` (`paged data
  candidate --records`). Reserved by
  [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md);
  amends [ADR 1352](1352-a-document-is-preflighted-against-pageds-profile.md) and
  [ADR 1383](1383-a-data-run-is-released-whole-or-withheld.md).

## Context

A data run reported what went wrong in its own shape (`failed`, `queries`, `missingSources`),
`--strict` read that shape with its own rule (ADR 1383), and the publication check (ADR 1352)
knew nothing of data: an overset story was found, but not the record that overflowed it. A kept
key that is gone and one held by two records failed alike, told apart only by the words of the
reason. Each consumer (the strict command, a candidate, the data module's issues) would have
read the run its own way.

## Decision

1. **One set of data rules.** `paged_preflight::data` turns a data run's report into findings:
   `data.source.missing`, `data.query.failed`, `data.key.missing`, `data.key.duplicate`,
   `data.binding.failed` (errors) and `data.binding.notHeadless` (a warning). `--strict`'s
   problems are these findings' messages, so the strict rule and the check are one.
2. **A finding names its data.** `Finding::context` carries the binding, the query, the record
   and the record's key when a data run found it. In a candidate, each `text.overset` finding
   names the record (or key) the copy was made for.
3. **A cause, not a sentence.** An unresolved placement says why as `cause` (`keyMissing`,
   `keyDuplicate`), and the apply row carries it as `code`: the check reads the code, the user
   reads the reason.
4. A candidate's `preflight` is the copy's preflight with the run's findings added; its `ok`,
   `errors` and `warnings` count both.
5. **The contract is checked by the engine.** The profile `contract` is `basic` and the promises
   the document's `x-paged:contract` label makes (editor ADR 1236): `contract.page`,
   `contract.bleed`, `contract.outputIntent`, `contract.rgb`, `contract.fonts`, `contract.ppi`,
   `contract.data` and `contract.approval`, with the editor's levels (a broken promise is an
   error; changes requested a warning; not yet approved, and a picture of unknown resolution,
   information, a new `info` severity that counts as neither). Complete data is a data run's to
   say: unavailable in a plain preflight, checked in a candidate, which runs the contract when the
   document has one. A document without a contract says so (`contract` unavailable).
6. **The full check is a candidate of every record.** A candidate asked for `records` (a range as
   Data Merge writes it, `1-3, 7`, or `all`) is made once per record, and answers each record's
   outcome, the findings of all of them (the copy's document-wide findings once; overset text and
   the data findings per record, each naming its record) and its coverage (`checked` of `of`
   records). Nothing short of every asked record is reported as checked; an apply refuses a
   range, a document showing one record.

## Consequences

- The data module's issues (data ADR 564) and the editor's publication health can become views
  of this report (the contract panel through editor ADR 1244); the remaining data rules (missing
  values, pictures' resolution per record, records left unplaced) follow.
- A check of many records makes as many copies of the document: it is a job's work, not a
  keystroke's.

## Amendment — 2026-12-13: a finding carries its values

A finding gains `detail`, the values its message is made of, by name, for a surface that words it
in its own language. Each `contract.*` finding fills it: `contract.page` the 1-based `pages` off
size with `widthPt` and `heightPt`; `contract.bleed` `havePt` and `wantPt`;
`contract.outputIntent` `have` (null when none is loaded) and `want`; `contract.rgb` and
`contract.ppi` name their picture as `subject` and its frame as `item`, `contract.ppi` with `ppi`
and `min` (or `unknown`, the pictures with no measured resolution); `contract.fonts` `missing` or
`outside`; `contract.data` `issues`; `contract.approval` `status` and `reviewers`. The editor's
contract panel words these ([editor ADR 1244](../../../../apps/editor/docs/adr/1244-the-publication-contract-is-checked-by-the-engine.md)).

## Amendment — 2026-12-13: a repeat layout's failure

`data.layout.failed` joins the data rules: a repeat layout the recipe keeps that a data run could
not compose ([ADR 1385](1385-repeat-with-data-is-a-measured-host-operation.md), its amendment of
this date), an error with the group as `group:<id>` and the layout's query as context. It
withholds a strict run like the others.
