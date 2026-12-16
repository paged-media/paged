# ADR 1386 — A production run releases what was approved, or withholds it and says why

- **Status:** Accepted 2026-12-13. Amended 2026-12-16: a signed document is its own proof.
- **Scope:** `paged-host` (`data::publish`, `verdict`, `manifest`, `ENGINE_VERSION`,
  `data/publish.rs`; `App::data_publish`), `paged-host-api` (`DocumentHost::data_publish`,
  `DataApplyOptions::proof`), `paged-script` (`paged.dataPublish`, `doc.dataPublish`),
  `paged-jobs` (the operation `dataPublish`), `paged-cli` (`paged data publish`); plug-ins reach it
  through `host.model` (a write). Reserved by
  [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md);
  builds on the candidate ([ADR 1382](1382-a-candidate-is-a-data-apply-on-a-copy-of-the-document.md)),
  the staged run ([ADR 1383](1383-a-data-run-is-released-whole-or-withheld.md)) and the one
  report ([ADR 1384](1384-a-data-runs-findings-are-preflight-findings.md)).

## Context

A publication from data was made by applying the data and exporting the result; whether it was
the publication someone approved, or one that a changed supplier file, a missing font or an
overflowing title had quietly made different, nobody could tell from the output. The briefing
behind PM-0023 asks for two modes: reproduce an approved snapshot, or run a recurring
publication whose checks alone decide.

## Decision

1. **A run is a candidate first.** `data::publish` makes the run's candidate and decides on it
   (`verdict`): each error of its preflight (the copy's, the run's data findings and the
   document's contract) stands in the way.
2. **Approved mode reproduces its proof.** Given a proof (a candidate's answer, saved when the
   publication was approved, or its `digest`), the run's pages must draw as the proof's did
   (`digest_report`): a changed record, price, font or template withholds it, naming the pages
   that differ. Without a proof the run is recurring: its checks alone decide.
3. **Released, it is written whole; the manifest comes last.** The apply is written to the
   document (one undo step) and the report says whether the written document draws as its
   candidate did (`reproduced`). `paged data publish` writes the output whole (ADR 1383), reads
   it back and then writes a manifest beside it: the output's size and SHA-256, the sources'
   SHA-256, the engine version, the mode, the digest, the evaluation date, the locale, the record
   or key and the proof's SHA-256. A consumer that sees the manifest sees a complete output.
4. **Withheld, nothing is written.** The reasons are printed and the command exits non-zero.
5. The disposition is its own field, beside the job state (ADR 1383).

## Consequences

- Every surface runs the one function: `paged data publish`, a script's `doc.dataPublish` (which
  then saves the released document itself), `host.model` in a plug-in and the job operation
  `dataPublish`, which writes the released document and its manifest to the job's outputs and,
  withheld, succeeds with no output and the reasons in its result: the disposition is the run's,
  not the job's.
- A sign-off in the editor (the contract's approval, a library release holding the template, the
  recipe and the proof) is what produces the proof a run reproduces.

## Amendment (2026-12-16): a signed document is its own proof

`approved` (`--approved`) takes the proof from the document: the publication contract is approved,
its signatures are as many as it asks for on the same pages
([ADR 1388](1388-a-sign-off-is-an-engine-operation.md)), and the run's candidate draws as those
pages did. Otherwise the run is withheld, saying which. The report and the manifest name who
signed and the digest (`signed`). It is one document at one record, as it was signed; a
publication of many records is still proven with a candidate's answer (`proof`), and a run takes one
or the other.

A signature says the pages differ, not which: it keeps one digest, a candidate's answer one per
page.

## Amendment (2026-12-16): a signed document brings its own data

`--approved` named the pages to reproduce and still asked its caller for the files they were made
from. A `.paged` the editor saved carries them: the data session's part (`session.json`, data
ADR 552) holds each imported file, inline or as a part named by its SHA-256, the worksheet read
and the locale. An approved run takes from the document what its caller does not name:

1. each source's file, read as the editor read it, its bytes checked against the part's name;
   the report and the manifest list it with `carried: true` and its SHA-256;
2. the locale;
3. the evaluation date: the day of the last signature.

What the caller names wins, and the pages still decide: a file that draws other pages is withheld.
A document that carries nothing (an IDML, a remote source) is withheld for each source not given,
as before. A recurring run takes nothing from the document: its data is the caller's, or a stale
file would be published as today's.
