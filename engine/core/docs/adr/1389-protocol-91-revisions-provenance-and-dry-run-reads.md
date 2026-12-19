# ADR 1389 — Protocol 91: revisions, provenance and dry-run reads

- **Status:** Accepted 2026-12-17.
- **Scope:** `paged-canvas` (`channel`, `explain`, `provenance`, `preview`, `virtual_set`,
  `export`, the font collection, the load), `paged-canvas-wasm` (`dispatch`), `paged-wire`
  (`clearProperty`, `setTextDefaults`), `paged-mutate` (`text_defaults`), `paged-renderer` (the
  overset diagnostic names its frame), `paged-export-pdf` (`PreflightFinding.item`), `paged-script`
  (`paged.provenance`, `paged.styleImpact`, `paged.explain`, `paged.clearProperty`,
  `paged.setTextDefaults`), `paged-host` (reads), `paged-cli` (`paged read provenance`,
  `style-impact`, `explain`). Builds on X-Ray ([ADR 1309](1309-an-item-explains-itself-from-the-model.md)), the dry run
  ([ADR 1310](1310-a-composed-line-keeps-its-evidence.md), [ADR 1382](1382-a-candidate-is-a-data-apply-on-a-copy-of-the-document.md)),
  the document revision ([ADR 1301](1301-an-edit-scope-is-the-documents-own-nesting.md)) and the progressive load
  ([ADR 1314](1314-the-first-page-is-composed-first.md)).

## Context

A direct editor writes where the user points and shows what a write would do before it is made.
It asks the engine four kinds of questions the protocol could not answer:

- whether a result it holds (a preflight list, a provenance read, an impact count) is still about
  the document as it is now. The editor counted replies (`editMark`); the engine said nothing;
- where a property's value comes from, for many objects at once and for every run of a mixed
  selection, keyed the way it writes the property back;
- what a style reaches, which uses keep their own value over it, and which pages a change of it
  moves;
- what a load is doing while it composes, and how to stop it.

It also had no way to take a local value off (only to write another one), kept no text defaults
in the document, and answered overset text in characters, not lines.

## Decision

1. **One revision, the engine's.** The document revision is the build counter of ADR 1301: it
   moves with every rebuild and never goes back, an undo included. Every reply that answers a
   change — `mutationApplied`, `undoApplied`, `redoApplied`, `gestureCommitted`, `scriptResult` —
   carries `{ docId, revision }`, filled in one place of the dispatcher from the model the change
   left; `DocumentHandle.revision` is the one a load starts at. A result is current while its
   `docId` is the open document's and no reply has carried a higher revision.
2. **A check holds for the revision it began at.** `exportPdfBegun` and `pdfExported` carry the
   revision the export's build was made from, whatever moved while the pages were written.
   `exportPdfBegin` takes a `job` (`CheckJob`: kind, standard, profile, page range, data set, the
   links' state) the engine does not read and `pdfExported` echoes, so a host keeps a result with
   the job it answers.
3. **A finding names its item.** `PreflightFinding.item` is the page item the finding is about,
   mapped from the build diagnostic's frame (the overset diagnostic now names the frame the text
   overflows; a missing or undecodable picture already did).
4. **`clearProperty { address, path }` is `set` to the unset value.** The path's schema says what
   unset is (`null`: no length, no colour, the empty text, a tri-state switch's inherit); the
   write resolves to the same operation `set` would, so it is one undo step, legal in a batch, with
   `set`'s inverse. A path with no unset state (`nullable: false`), a read-only one and the text
   itself are refused with the reason.
5. **Provenance is X-Ray's cascade, batched and keyed by path.** `PropertyFact.path` names the
   object-model path that writes each explained property (`characterFontSize`,
   `paragraphSpaceBefore`, `frameFillColor`; none for a property no path writes).
   `requestProvenance { items: [{ address, paths }] }` answers, per object, the facts asked (by
   path or by X-Ray's name), the style chains that apply, and for a mixed range each run's facts
   (`TextFacts.runs`, at most 64). It reads a text range, a story, a page item, and a paragraph,
   character or object style definition, whose chain starts at the style itself (depth 0). Facts
   are extended, not duplicated: the explain tables are the one source.
6. **Style impact is uses, overrides and a dry run.** `requestStyleImpact { style, change?,
   ticket? }` answers the uses of the style and of the styles based on it (paragraphs, runs or
   items), the uses whose own value — a local one, a character style over a paragraph style, a
   nearer style of the chain — wins for the changed property (or, with no change, the uses with
   any local override), their pages, and with a change the pages a dry run of it lays out
   differently and the page-count delta. `PreviewReport` gains `changedPages` (each page whose
   display-list digest differs from the document's, or that the write adds) and `pageCountDelta`
   for every dry run. The engine answers requests in order and cannot stop one it has begun: a
   newer request supersedes an older one at the client, which settles the older as superseded and
   drops its reply by `ticket`.
7. **Overset lines are a dry run, asked for.** `ExplainAspect::Overset` answers everything `all`
   does and, for overset text, `FlowFacts.oversetLines` and `oversetPreview` (the first three
   lines' text): a copy of the document whose thread's last frame is made open-ended, built cold.
   It costs a build, so `all` does not do it.
8. **A face that is not there names the face that is.** `FontSummary.faces` lists each style the
   text asks of a family, the face the build's resolver sets it in (that face's own family and
   style names) and whether it is a substitute. A load reports the substitutes as
   `DocumentHandle.fontAlerts`, and again on the last `compositionProgress`.
9. **Text defaults live in the document.** `setTextDefaults { paragraphStyle?, characterStyle?,
   fontFamily?, fontStyle?, pointSize? }` writes them, whole, as the document label
   `x-paged:media.paged.defaults` (one undo step, saved with the document); `{}` clears them.
   `DocumentMeta.textDefaults` reads them back. The story a new text frame creates takes them where
   the story is created (`ensure_story`), so every surface that inserts a frame gets them. The
   fill and stroke defaults keep their app-level semantics.
10. **A load can be cancelled.** `cancelLoad` closes a document that is still provisional (a
    progressive load composing) as a replaced one is closed, and answers `loadCancelled { cancelled,
    docId }`; a final document is left alone. `compositionProgress` carries its `docId`, so a host
    drops the progress of a load it cancelled or replaced, late or not.

The engine's doors move together: the protocol messages, `paged.*` in scripts (and so an agent's
`run_script`), `paged read provenance | style-impact | explain`, and `host.document.provenance` and
`styleImpact` in the plug-in SDK.

## Consequences

- One protocol bump (90 → 91) for all of it; every new reply field is optional in TypeScript, so
  a fixture that builds a reply needs no change.
- The editor's interim stale check (`editMark`) keeps working; the revision replaces it where a
  result is kept across edits.
- A style-impact or overset dry run costs one cold build of the document; both are asked for,
  never answered on every selection.
- `changedPages` compares the copy's display lists with the document's: a page the incremental
  build and a cold one draw differently would read as changed. A no-op write's dry run answers
  none, which the tests hold.

## Amendment 2026-12-18 — a dry run answers the copy's folios

Direct Layout 18.15 ([editor ADR 1248](../../../../apps/editor/docs/adr/1248-direct-layout-decisions.md))
previews a numbering section before it is made: the folios on both sides of the break. The
editor computed them itself, a second Roman and alphabetic numbering beside `paged_model::roman`
and `paged_model::alpha`. `PreviewReport` now also carries `folios`: the copy's page names after
the write, in page order, the names the `pages` collection would then report. Additive (a
`#[serde(default)]` field, optional in TypeScript), so no protocol bump. Tests:
`crates/paged-canvas/tests/it/direct_layout_reads.rs`
(`a_section_dry_run_answers_the_folios_it_would_give`) and the editor's
`apps/canvas/test/panels/pages-sections.dom.test.tsx`.
