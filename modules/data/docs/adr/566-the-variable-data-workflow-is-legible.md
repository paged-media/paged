# ADR 566 — The variable-data workflow is legible: six steps, a record scrubber, an outlier finder, badges as an editing aid

- **Status:** Accepted, 2026-11-14; amended 2026-11-18 (the merge leaves none of the template's stories; its message counts in plurals) 2026-11-29 (a picture is read through the network wall) and 2026-12-12 (PM-0023: Preview record will be a read). Amended 2026-12-13: the overflow check is a read. Amended 2026-12-13 by ADR 569: the scrubber is a read.
- **Scope:** `data-bundle/src/workflow.ts` (new: the steps' states), `src/outliers.ts` (new: the
  ranking), `src/panels/data-workflow.tsx` (new: `WorkflowSteps`, `RecordScrubber`,
  `OutlierFinder`, `measureImageRatio`), `src/panels/bindings-panel.tsx`, `src/session.ts`
  (`boundFields`, `evaluateAt`), `src/messages.ts` (the Bindings panel's words, F-46),
  `src/panels/pagination-panel.tsx` and `src/panels/sources-panel.tsx` (the host's numeric
  field); the editor's editing aids (`dataMarkers` joins them: `packages/shell/src/state/
  view-toggles.ts`, `editing-aids.ts`, `apps/canvas/src/view-commands.ts`, `app-commands.ts`).
  Task CM5 of the editor's interaction plan; the UX strategy's §7.5; the UX audit's F-46.

## Context

Variable-data publishing is a sequence — connect a source, choose the records, bind the fields,
look at the variants, check them, publish — but the Bindings panel showed it as a column of
controls in no order, so a new user could not tell what to do next or what was done. The preview
was a stepper ("preview record: ‹ prev –/– next ›", "jump to:") that walks one record at a time;
finding the record that breaks a layout (the longest title, a missing picture, an odd crop) meant
paging through all of them. The binding badges on the page (the data markers) had a View menu row
of their own, apart from the other nonprinting aids. The panel spoke the engine's words in lower
case ("bindings:", "Lower to document", "field (column name)") with the operating system's
checkboxes (F-46).

## Decision

1. **Six steps.** The Bindings panel opens with **Connect source → Choose records → Bind fields
   → Preview variants → Validate → Publish**, each a button that says its state, read from the
   session as it is: done (✓), the step to do next (`aria-current="step"`), to come, or — for
   Validate — attention when the outlier finder found something (⚠). A step's button goes there:
   the Sources panel, the Query panel, the field-mapping wizard, the scrubber, a scan for outliers,
   the merge.
2. **The record scrubber** replaces the stepper: Previous and Next, a slider over every record
   that previews the record it settles on (140 ms after the last move: each preview writes the
   document through the same lanes a batch run uses), the host's numeric field for a record
   number, and "Record 3 of 120". Its keys are the slider's (the arrows, Home, End).
3. **The outlier finder.** **Find outliers** reads every bound field of the picked query (a
   variable field, an image, a barcode: `boundFields`) over the records, at most 500, as the
   fields show them (`evaluateAt`, the engine's `evaluate_at`; reading writes nothing), and
   ranks: a missing value; a text value at least 1.5 times the field's median length and 8
   characters longer (the three longest per field); a picture whose proportions differ from the
   field's median by more than 35 % (read by the browser from a URL it can load; a path it cannot
   resolve is not measured). **Check for overflow** previews the records with the longest values
   one by one, notes those after which more stories overset than before, and returns to the
   record shown; they lead the list. A row is a button: it previews its record. The ranking is
   pure (`outliers.ts`); what a value is stays the engine's.
4. **Badges as an editing aid.** The data markers become the editing aid **Data bindings**
   (View ▸ Editing aids ▸ Data bindings and the bottom bar's control, editor ADR 1212),
   remembered with the others and hidden in Proof view; the command keeps its id
   (`paged.view.toggleDataMarkers`). View ▸ Show data markers left the feature ids with a
   deprecation window, 0.80 to 0.82 (`apps/canvas/deprecated-ids.json`). The panel says where the
   switch is.
5. **Words (F-46).** The Bindings panel's labels are sentence case in product language: "Place on
   page" (was "Lower to document"), "Column" (was "field (column name)"), "Bindings", "Sync
   states", "None", the binding kinds and sync states capitalised, "Needs a manual expression";
   its checkboxes take the editor's accent. "Data query…" and the Data query panel stay one entry
   in the menu bar (editor ADR on F-18: the dialog row stands for the panel's row).
6. **One numeric field.** The merge's row and column spacing (lengths), a format's decimals, the
   record-flow line height (a length in points) and a source's refresh interval are the host's
   `NumericField`; the three files leave the `raw-number-input` baseline.

## Conformance (interaction specification §21.3)

| Item | How |
|---|---|
| Owner and focus | Panel controls; the slider and the number field own their keys. |
| Preview, commit, cancel | A scrubbed record previews where the slider settles; a typed record on Enter or leaving the field. |
| Undo | A preview is the document's step, as before; reading values and ranking outliers write nothing. Check for overflow writes previews and returns to the record shown. |
| Permission refusal | Every preview is a document write the engine's role policy refuses. |
| Keyboard alternative | Every step, record and outlier is a button or a field; the slider moves by the arrows. |

## Consequences

- `test/workflow-outliers.spec.ts` (the steps' states; the ranking of missing, long, odd ratio
  and overflowing records), `test/data-workflow.dom.test.tsx` (the parts rendered), the data
  preview journey (the scrubber's position and buttons; Find outliers writes nothing and Validate
  is done), the editor's editing-aid tests (`dataMarkers` remembered, its row in the submenu).
- The data journeys and showcase pages press **Place on page**.
- Locale-specific overflow (a German text longer than the English) is found by previewing in that
  locale and checking for overflow; the finder does not switch locales on its own.

## Amendment 2026-11-18 — Publish leaves nothing of the template behind, and says so in words

Recording the database-publishing film found two faults in the workflow's last step, the merge:

- **Keep template off left the template's stories.** A merge that consumes its template deletes
  the template's frames (`merge.ts`, `removeTemplateFrames`), and an update deletes what the run
  before wrote (`relower.ts`: a re-merge's frames, a record flow's, a table's). Core keeps the
  story of a text frame it deletes (free for a path), so the merged document carried the
  template's `<<field>>` stories, and one more per frame a re-merge cleared, placed by no frame;
  its IDML export left them out ("4 items left out"). Decision: what paged.data deletes, it
  deletes **with the story**: every `deleteFrame` the bundle sends asks for `withStory` (engine ADR
  200, amendment of 2026-11-18), so core removes the story the frame alone held, the
  placeholders' hyperlinks in it with it, in the same undo step. The merge does not reuse the
  template's frames: the copies `duplicatePage` makes need the page emptied first, and reusing
  them would cost the merge its one undo step. A merged document holds the merged records'
  stories only, its IDML export reports nothing left out because of the merge, and one undo still
  restores the template, stories and all.
- **The merge counted in "(s)".** "Merged 24 record(s) onto 2 page(s)" becomes "Merged 24 records
  onto 2 pages" (and "1 record onto 1 page"): the Bindings panel's and the status line's merge
  messages are ICU plurals, as the panel's other counts already were, in English and German
  (`messages.ts`, `locales/de.json`).

Tests: `paged-merge/tests/it/recordings.rs` and `src/__tests__/merge.test.ts` (every `deleteFrame` asks for
`withStory`), `test/films-real-core.spec.ts` (DATA-5: consuming the template leaves none of its
stories and the IDML export no story loss, undo restores them; DATA-6: a re-merge keeps the story
count and the export clean), `test/merge-real-core.spec.ts` (on all eight InDesign templates, one
story per merged frame and no story or hyperlink left out of the export), `test/strings-de.spec.ts`
(the merge's plural forms), and the engine's `delete_unheld_stories.rs` and `data_merge_pages.rs`.

## Amendment 2026-11-29 — the outlier finder reads a picture as the asset pipeline does

`measureImageRatio` gave a bound picture's URL to an `Image`, so the scan loaded any origin a
value named, consented or not, and the editor's resource policy (apps/editor
`docs/design/resource-policy.md`) admits pictures from the editor's own origin, `blob:` and
`data:` only. Now a picture on another origin is read through the editor's network wall
(`readThroughWall`, `@paged-media/helpers`) only for an origin the user consented to, the gate
`assets.ts` asks before it fetches, and decoded from a `blob:` URL that is freed once measured.
A picture that cannot be had is no longer a silent gap in the ratios: it is a **missing**
outlier with its cause, "{field} is missing: {origin} has no consent", "… the editor's network
policy does not admit {origin}", or "… {origin} did not give the picture" (`outliers.ts`
`MissingPicture`, `messages.ts`, `locales/de.json`).

Tests: `test/data-workflow.dom.test.tsx` (a consented picture is decoded from a `blob:` URL that
is released; no consent fetches nothing; the wall's refusal and an HTTP error are missing; the
finder lists each with its cause).

## Amendment 2026-12-12 (PM-0023)

[PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md) reverses decision 2's "each preview writes the document": **Preview record** will
apply the record's batch to a copy of the document (a candidate, engine ADR 1310's sandbox) and
show that, leaving the document, its history, the sync states and the saved session as they are;
**Place this record** keeps today's behaviour, persisted and undoable. The overflow check will
compare the overset stories of each candidate, story by story, without writing. Data ADR 569
records it when it lands; until then this record describes the code.

## Amendment (2026-12-13): the overflow check is a read

"Check for overflow" no longer steps the document through each record. For each record the
finder ranks, the session builds the field writes the preview would send (each of our fields'
value at the record) as one batch and tries it on a copy of the document
(`host.document.dryRun`, extensions ADR 1113; engine ADR 1382): a story the batch would leave
overset that is not overset now marks the record. The document, its undo history and the
preview's record are untouched. A host without the dry run says so ("Overflow was not
checked"), never a pass. The check is `src/overflow.ts`.

## Amendment (2026-12-13): the scrubber is a read

[ADR 569](569-preview-is-a-read.md): stepping through records draws each record on a copy of the
page in view and writes nothing; "Place this record" writes the record shown. The overflow
check's module is `src/candidates.ts` (it was `src/overflow.ts` in the amendment above).

## Amendment (2026-12-14): the steps are the data workspace's tabs

[Editor ADR 1245](../../../../apps/editor/docs/adr/1245-the-data-workspace.md): the six steps are
the tabs of one panel, the data workspace, each showing the parts of the data panels that do it
(the scrubber under Preview variants, the outlier finder under Validate). The docked Bindings
panel keeps its steps as buttons; in the workspace a step is a tab and changes what it shows.

## Amendment (2026-12-18): the Data layout's control bar

With the editor's control bar (editor ADR 1254), the Data layout's context
(`paged.layout.mode:data`) has the module's controls (`src/bar/`, ids
`media.paged.data.bar.<group>[.<control>]`, behind `contribute.control@1`). Which set shows follows
the session, registered and disposed as it gains or loses its sources:

- **No source** (Direct Layout 09.65). **Connect data…** opens a chooser that says, before
  anything is read, where each kind of source is kept and what it may reach: a file is copied into
  the document, a web address is read only once its origin is allowed. Cancel or Escape closes it
  and gives the focus back to Connect data; a cancelled file picker does the same. Nothing is
  created until a file is chosen. **File…** opens the picker straight away, **Datasets** the
  workspace's Choose records, **Field mapping** its Bind fields. **This document** says where
  sources and mappings are kept; **n of 6** is the step the session's state stands at (the six
  steps above, read from the session's counts: no record count is invented) and opens it.
- **A source** (09.66): the source the output query reads, the query (its records of the
  source's in its title), **Record n of N** with ‹ ›, **Preview**, the record's **Issue**,
  **Next issue** and **Template**. Browsing is the scrubber's read (ADR 569): a record is tried on
  a copy (`newlyOversetAt`) and, while Preview is on, the page in view is drawn with it
  (`pictureAt`); nothing is written. Next issue goes to the next record that leaves text overset;
  the issue selects the frame it does not fit; Template drops the preview.

`test/dl-bar.dom.test.tsx` holds both to the real stack: a cancelled chooser leaves no source,
query, binding, page or write and the focus on Connect data; the longest of 24 selected records is
found, its overflow selected and the template restored with the same 24 records, no page and no
applied write.
