# ADR 1382 — A candidate is a data apply on a copy of the document

- **Status:** Accepted 2026-12-13. Amended 2026-12-13: the dry run answers what it would leave overset. Amended 2026-12-13: a dry run draws a page of its copy. Amended 2026-12-16:
  a write of lowered content is tried on a copy.
- **Scope:** `paged-host` (`DocSession::sandbox`; `data::candidate`, `data/candidate.rs`),
  `paged-host-api` (`DocumentHost::data_candidate`, unsupported by default), `paged-script`
  (`paged.dataCandidate`, `doc.dataCandidate`), `paged-cli` (`paged data candidate`), the parity
  table and the capability catalog. Reserved by
  [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md);
  builds on [ADR 1310](1310-a-composed-line-keeps-its-evidence.md) (the sandbox) and
  [ADR 1352](1352-a-document-is-preflighted-against-pageds-profile.md) (the publication check).

## Context

To see what a record, a supplier's update or a production run would make, a caller had to apply
it: the data module's preview wrote the document (data ADR 566), and a headless caller wrote a
file to look at. A check of the result (does a title overflow, does a picture go missing) could
only run after the write, and a production run that should withhold its output on a failed check
had already changed the document it was asked about.

## Decision

1. **A candidate is the apply, on a copy.** `data::candidate(session, run)` makes the model's
   sandbox (ADR 1310: the scene cloned, built cold with the same fonts, profiles and settings)
   into a session of its own and runs `data::apply` on it: the same writers, the same report.
   The open document, its undo history, its revision and its labels are untouched.
2. **It answers what a check reads.** The candidate's answer is the apply's report, the copy's
   page count, the stories it leaves overset, the publication check on the copy (preflight's
   `basic` profile, ADR 1352) and its `digest_report`, which a later run is compared with.
3. **Every surface reaches it.** `DocumentHost::data_candidate` (unsupported on a host without
   data writers), `paged.dataCandidate` / `doc.dataCandidate` in scripts, `paged data candidate
   DOC … [--png DIR] --json` on the command line, which can render the copy's pages.

## Consequences

- The data module's Preview record becomes a read once the editor's worker holds candidates
  (data ADR 569); until then the editor's preview still writes, as data ADR 566 says.
- A production run (ADR 1386) is a candidate checked and then released (ADR 1383).

## Amendment (2026-12-13): the editor's candidates

The editor's worker holds no data writers, so its candidates are the dry run of the writes the
data module plans (ADR 1310): `PreviewReport` gains `overset` (the stories the write would leave
overset), `oversetBefore` (those overset now) and `pages`, additive fields (no protocol bump).
Plug-ins reach it as `host.document.dryRun` (extensions ADR 1113); the data module's overflow
check is its first user (data ADR 566, amendment).

## Amendment (2026-12-13): a dry run draws a page of its copy

`PreviewQuery.snapshot` (`PreviewSnapshot { pageId, targetWidthPx }`) asks the dry run to draw a
page of its copy as the document's snapshots are drawn (no editor markers); `PreviewReport.snapshot`
answers the PNG. Additive fields (no protocol bump), on the CPU rasterizer. Data ADR 569's record
preview is its first user.

## Amendment (2026-12-16): a write of lowered content is tried on a copy

The dry run tries a mutation, so the data module still shaped the writes it tried, beside the
engine's writers (PM-0023 D9). Now the engine's write takes the question:

1. `dataApply({ lowered, preview: { page, widthPx } })` runs the writer of `lowered`'s kind on the
   sandbox and answers `{ preview: true, report, overset, oversetBefore, pages, snapshot }`:
   the writer's own report, what the dry run answers, and the page named by `page` drawn as a
   base64 PNG, `widthPx` wide. Without `page` nothing is drawn. `CanvasModel::preview_write` is the
   one body under this and the dry run.
2. The kind `several` takes `parts`, any of the other kinds: one undo step, and a refused part
   refuses them all. A record puts text, properties and barcodes in a document; they are tried,
   or written, as one.
3. `preview` without `lowered` is refused: the document's own recipe is what `dataCandidate`
   answers. The options refuse a field they do not know, so an engine that predates `preview`
   refuses the call and writes nothing.

A picture needs its bytes before it is placed, so a data engine resolves it first; the data
module's preview leaves pictures out (data ADR 569, amendment).
