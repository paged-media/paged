# ADR 1354 — InDesign's Data Merge, snippets, preflight and Package for Print map onto paged's jobs

- **Status:** Accepted 2026-12-07. Amends
  [ADR 1327](1327-indesign-documents-are-pageds-own-objects.md) (the documents' order).
- **Scope:** Phase 5, adapter track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md):
  `paged-compat-ids-dom` (`dom/classes/`: DataMerge, DataMergePreference, DataMergeOption,
  PreflightProfile, PreflightProcess, and the new members of Application, Document and
  PageItem; `dom/enums/`: RecordSelection, RecordsPerPage, ArrangeBy, Fitting and
  `ExportFormat.INDESIGN_SNIPPET`, every number recorded from InDesign 20.0.1; `src/dom/jobs.rs`;
  `coll.rs`, `doc.rs`, `items.rs`); the conformance runner on the application host; five
  conformance cases (`corpus/ids-scripts/`: `data-merge`, `data-merge-export`, `snippets`,
  `preflight`, `package`), `docs/reference/ids-dom.json`, `ids-conformance.json`.

## Context

ADRs 1350–1353 gave paged's object model its production jobs: `doc.dataMerge`,
`doc.exportSnippet` and `placeSnippet`, `doc.preflight`, `doc.package` with InDesign's choices.
InDesign Server scripts reach the same jobs through `dataMergeProperties`,
`PageItem.exportFile(ExportFormat.INDESIGN_SNIPPET)`, `place` of an `.idms`,
`app.preflightProcesses` and `Document.packageForPrint`.

## Decision

1. **Data Merge.** `doc.dataMergeProperties` is a `DataMerge`: `selectDataSource(file)` keeps the
   source for the document (for the session), `removeDataSource` drops it, `updateDataSource` is
   a no-op (paged reads the file at merge time). `mergeRecords()` opens a copy of the document
   from the file it was opened from, merges the source into it with `doc.dataMerge(path,
   options)` and leaves it open and active, as InDesign leaves its merged document;
   `exportFile(file, preset)` does the same into a copy, exports it as PDF through the preset's
   profile (ADR 1327's mapping of the presets) and closes it. The options come from
   `dataMergeProperties.dataMergePreferences` (record selection, number and range, records per
   page, arrangement, row and column spacing, the four margins) and `doc.dataMergeOptions`
   (fitting, blank lines), preferences kept for the session with InDesign's defaults on an
   opened document.
2. **Snippets.** `PageItem.exportFile(ExportFormat.INDESIGN_SNIPPET, file)` is
   `doc.exportSnippet([item], path)`. `Page.place(file)` of an `.idms` is `doc.placeSnippet`:
   with a point, the snippet's first item's top left goes to it, in the script's units; without
   one, the items keep their own positions on the page. It answers the placed items.
3. **Preflight.** `app.preflightProfiles` holds `[Basic]` (InDesign's localised name of it,
   `[Grundprofil]`, finds it too), which is paged's profile `basic`.
   `app.preflightProcesses.add(doc, profile)` runs `doc.preflight({ profile })` at once;
   `waitForProcess` answers `true`; `processResults` is `None` or `Errors Found (n):` followed by
   the error tree, CRLF after each line, as InDesign prints it; `aggregatedResults` is
   `[document name, profile name, rows]`, one row per node of the tree (category, rule, each
   finding), `[node, name, page, info, item]` numbered from 1, the shape InDesign answers.
4. **Package for Print.** `doc.packageForPrint(to, copyingFonts, copyingLinkedGraphics, …,
   creatingReport, includeIdml, includePdf, pdfStyle)` is `doc.package(path, options)`: no fonts,
   no links, no report, no IDML as the flags say, a PDF through the preset's profile when asked,
   never paged's own `.paged`. It answers `true`.
5. **The documents' order** (amends ADR 1327 §3). InDesign 20.0.1 lists the documents newest
   first once one is opened or made with a window, and one opened without a window joins the
   end; a merge's document is made with a window. The adapter keeps that order for the session.
6. **The conformance runner runs on the application host** (`paged-host`'s `App`), as a server
   instance runs a script, so a case reaches every host function a production run does (the
   package and the data merge among them); the test host stays for the adapter's unit tests.

## Evidence

- `corpus/ids-scripts/data-merge`: a source selected, records 2–6 merged Multiple Record, rows
  first, with spacing and margins; the merged document's pages, frames, texts and the state of
  both open documents match InDesign 20.0.1.
- `corpus/ids-scripts/data-merge-export`: the merge options as InDesign reads them, one record
  merged and exported straight to PDF through a preset, no document left open.
- `corpus/ids-scripts/snippets`: the headline exported as a snippet and placed at a point;
  paged's snippet (`input/paged.idms`, `paged snippet export`) placed in place and InDesign's
  (`input/indesign.idms`, InDesign 20.0.1's export of the same template's body frame) at a
  point: count, class, bounds and text match InDesign's — InDesign places paged's snippet where
  paged does, and paged places InDesign's where InDesign does.
- `corpus/ids-scripts/preflight`: clean, then with page 2's frame overset: `None`, 0, then
  `Errors Found`, 1 error, three rows of InDesign's shape.
- `corpus/ids-scripts/package`: `packageForPrint` writes a folder with an IDML and the
  document's fonts, as InDesign's does.
- `tests/dom.rs`: the documents' order with windowed and windowless documents, as InDesign
  20.0.1 answered a probe.
- `docs/reference/ids-conformance.json`: 31 cases, 31 passing (26 before).

## Consequences

- The members' coverage in `ids-dom.json`: 34 classes, 327 members, all bound and run; the
  census's weighted coverage stays 65.5 % (the census's scripts use none of these members).
- A preflight row's text is paged's (the rule and the finding's message), not InDesign's
  localised wording; a script that reads the counts, the result's first words and the shape
  reads what InDesign answers.
- `[Basic]`'s link and font checks are paged's `basic` on the host's link and missing-font
  reports (Phase 3A, ADRs 1330, 1331): a missing or modified link, a font InDesign would
  draw with a substitute; its other checks are `basic`'s too.
- An overset frame's `contents` ends where paged's frame ends; InDesign counts the last line's
  trailing space into the frame (Phase 3B's text ranges).
