# ADR 1221 — Guided export

- **Status:** Accepted 2026-11-13. Print… works since ADR 1266 (2027-01-02), which amends
  decision 9.
- **Scope:** `packages/shell/src/chrome/ExportPdfDialog.tsx` (the guided flow, presets, the
  result), `packages/shell/src/lib/export-readiness.ts` (new: the readiness check and the
  preview facts, pure), `packages/ui/src/inputs/KitCheckbox.tsx` (new: the kit checkbox),
  `apps/canvas/src/panels/cockpit/export-center-panel.tsx`, `export-views.tsx` and
  `export-targets.ts` (the Export Center and its inspector), `preflight-findings.ts` (a dialog
  export is a run), `apps/canvas/src/cockpit-menus.ts` (Layout). The UX strategy's §6.6;
  `UXI-FIL-004`, `UXI-FIL-005`, `UXI-FBK-003` and `UXI-FBK-004` of the interaction
  specification ([ADR 1200](1200-the-interaction-contract-is-adopted.md)); task DF6 of
  [`interaction-plan.md`](../../../../docs/archive/editor/interaction-plan.md). Builds on
  [ADR 238](238-the-default-pdf-is-one-the-document-can-meet.md) and
  [ADR 266](266-one-source-for-the-print-output-facts.md); amends
  [ADR 272](272-a-finished-export-closes-its-dialog.md). Closes UX audit F-12 and F-15.

## Context

File ▸ Export PDF… was a form with the platform's own selects and checkboxes (F-12), a page
range that was a checkbox and two fields, and one validation: PDF/X-4 without an output
intent. Everything else the export would meet was found out after it ran: the Preflight
panel's findings come from an export, and the notice at the window's foot named the file and
the findings only once it was written. A custom bleed that was no number went out as 0. The
dialog said "Exporting page n / N" whether it was preparing, writing pages or finishing. The
Export Center's "Fix issues first" and "Save preset" were disabled buttons with nothing behind
them, and the Layout menu called three working features "soon" while Window ▸ Structure had
their panels (F-15).

## Decision

1. **One dialog, read as the flow it is:** Output, Readiness, What the file will be, then
   Export. The destination (the browser's downloads, with the file's name) is stated before
   the export runs.
2. **The readiness check runs before anything starts** (`pdfReadiness`, pure, from the
   options and what the document says about itself: its meta through the print-output facts,
   its pages, fonts and links collections, its stats). A **blocker** refuses the export with
   its reason and, where there is one, the panel that fixes it: no document; PDF/X-4 without
   an output intent profile (ADR 238: an impossible standard is never written as if it were
   met, `UXI-FIL-004`); a page range outside the document; a custom bleed that is no length.
   A **warning** is said and the export may go ahead: missing fonts (a substitute is
   embedded), missing links, pictures below 150 ppi, overset text. The engine is asked only
   for what it already reports; nothing new crosses the wire. A headless test holds the check
   to the engine's own answer (X-4 refused at begin, PDF 1.7 written).
3. **The preview states the file's facts as the exporter makes them** (`paged-export-pdf`):
   the pages (all, the page in view, or a range), the page size in pt and mm, the bleed, the
   standard with its output intent and colour policy, the fonts (embedded as subsets, how many
   substituted), transparency (kept live, never flattened), images (passed through, or
   downsampled to the chosen ppi) and the destination.
4. **Progress names its stage** (`UXI-FBK-004`): preparing, writing page n of N (the one
   stage with a measure, a determinate bar), finishing. Nothing shows a percent it does not
   have. Cancel aborts between pages; the engine drops its session and the dialog says the
   export was canceled and nothing changed.
5. **A result is only claimed for a PDF** (`UXI-FIL-005`): bytes that do not begin `%PDF-`
   are a failure. A finished export closes the dialog (ADR 272) and the editor's one feedback
   channel (editor ADR 1219) names the file, its pages, where it went ("in your downloads")
   and the number of findings, with the findings behind Details and Show findings opening
   Preflight, which now counts a dialog export as its last run. A failure stays in the dialog,
   worded as the action, the reason and "Nothing changed." The notice of ADR 272 is that
   toast now.
6. **Kit controls** (F-12): `KitSelect` for every choice (a native select underneath, so the
   keyboard and the tests' `selectOption` stay), `KitCheckbox` (new in `@paged-media/ui`: the
   kit's box and check glyph over a real checkbox), segments for the page scope, the shell's
   input for numbers.
7. **Presets.** Three built in (press quality, high-quality print, smallest file) and the
   user's own, saved by name (`paged.exportPdf.presets.v1`, read entry by entry with the
   form's shape check, ADR 247). A preset sets everything but the pages and the profile, which
   belong to the document at hand. The Export Center's disabled "Save preset" is gone: presets
   live where the options are.
8. **The Export Center uses the same check.** "Fix issues first" lights when the document has
   issues and opens Publication health, which leads to each. A plugin exporter's run and the
   page images report how they ended through the one feedback channel (an exporter that
   answers no bytes delivered no file). The Web bundle, Social crops and Print package outputs
   stay visible "soon" seams: nothing in the editor can produce them yet.
9. **F-15.** Layout ▸ Margins and columns…, Ruler guides… and Numbering and section options…
   raise their panels (Margins and Columns, Guides, Section Options). Create guides… (rows and
   columns of guides in one step) has no capability behind it and stays an honest seam, as do
   File ▸ Package… and Print….

## Consequences

- F-12 and F-15 close.
- `paged.exportPdf.options.v1` gains `pageScope` (`all`, `current`, `range`); a form stored
  with `allPages: false` reads as a range.
- Tests: `packages/shell/test/lib/export-readiness.test.ts`,
  `packages/shell/test/chrome/export-pdf-guided.dom.test.tsx`,
  `packages/shell/test/settings/export-pdf-options.dom.test.tsx`,
  `apps/canvas/test/panels/cockpit-export-center-panel.dom.test.tsx`,
  `apps/canvas/tests/headless/export-readiness.test.ts`, and `UXI-T68` in
  `apps/canvas/tests/e2e/uxi-export.spec.ts` (PDF/X-4 without an output intent is refused
  before anything starts, nothing is written and the model and history are unchanged; PDF 1.7
  shows its page stage and a result naming the file and where it went).

## Amendment (2026-12-17): Create guides… and Print… are built; Package… leaves the menus; a download is "Download started"

Amended 2026-12-17 by Direct Layout track DG, see [ADR 1248](1248-direct-layout-decisions.md)
(DL-D5: the brief's "Soon" items are built). Decision 9's seams close for two of the three:

- **Layout ▸ Create guides…** (`paged.layout.createGuides`, `panels/pages/create-guides-dialog.tsx`)
  asks for rows and columns, each with a gutter, fitted to the margins or to the page of the
  current page. It draws the guides it will make on a picture of the page before anything is
  written; Create writes them as one batch of `insertGuide` operations, one undo step. Gutters
  that leave the cells no room disable Create and say why.
- **File ▸ Print…** (`paged.file.print`, `app/print-pdf.ts`) exports the document's PDF through
  the export door, loads it into a hidden frame of the editor's page sandboxed to
  `allow-same-origin allow-modals`, and opens that frame's print dialog. A browser whose frame
  will not print gets the PDF as a named download ("… (print).pdf") with a report that says so;
  nothing claims a print happened.
- **File ▸ Package… leaves the menus** until collecting the links and fonts and verifying the
  bundle work end to end in the browser (13.22, DL-D5): its row is gone, `menu:File/Package…` is
  deprecated with no replacement, and the migration table keeps the route reserved.
- **A download is "Download started".** The Export PDF result, a plugin exporter's file and the
  page images say "Download started: {file}" (with pages and findings), never "Exported … in
  your downloads": the browser was asked; the editor wrote no file and cannot see where it went
  (13.19, 13.20). A cancelled export ends at the next page boundary, hands nothing to the
  browser and keeps the dialog, its preset and its options for a retry.

Tests: `apps/canvas/test/panels/create-guides-dialog.dom.test.tsx`,
`apps/canvas/test/shell/print.dom.test.tsx`, `apps/canvas/test/shell/export-cancel.dom.test.tsx`
(Cancel while page 36 is written: 36 pages written, the session cancelled, no download, the
preset kept), `packages/shell/test/chrome/export-pdf-guided.dom.test.tsx` and the menu-tree
snapshot.

## Amendment (2026-12-18): the setup rows open Publication setup

Amended 2026-12-18 by Direct Layout track PN-2e (18.05, 18.11, 19.04, 19.11), see
[ADR 1248](1248-direct-layout-decisions.md).

Since 2026-12-24 the dialog and every row that opens it read Document setup… (ADR 1248, amendment
of that date); the command and the menu addresses below are unchanged.

Document setup, Margins and columns, Color settings and Theme are no longer panels: they are the
sections of one wide dialog, File ▸ Publication setup… (`paged.file.publicationSetup`, also the
document's name in the breadcrumb). Their panel ids are retired by id (`deprecated-ids.json`,
replaced by `command:paged.file.publicationSetup`) and their names stay the command's finder
words. Layout ▸ Document setup and Edit ▸ Settings ▸ Document setup run that command; Layout ▸
Margins and columns runs `paged.layout.marginsColumns`, which opens it at Margins and columns;
the page's context menu, the settings directory's document rows, the export readiness check and
the publication contract's fixes open it at the section that holds the setting (a readiness fix
is a panel or a command with its arguments, `ReadinessFix`). The Document and Margins and
columns sections stage their edits and write them on Apply, as one batch: Document lists them in
a review first (facing pages names the pages whose inside and outside edges trade places), and
Margins and columns holds its target page while values are staged.

## Amendment (2026-12-18): one output job, edited by the dialog and the output workspace

Amended 2026-12-18 by Direct Layout track PN-2f (21.03, 21.04, 21.08), see
[ADR 1248](1248-direct-layout-decisions.md).

- **Export settings** (`paged.export-inspector`) is the PDF settings body of the output job
  (`packages/shell/src/state/output-job.ts`). It does not copy the Export PDF dialog: the shell's
  `usePdfJobForm` and `PdfJobSettings` (`packages/shell/src/export-pdf.ts`) are the dialog's form,
  and both surfaces show them on the one job. A range picked and confirmed in the dialog is the
  range of the form, the preview and the download summary when the output workspace is opened
  again. Saving a preset makes it the job under its name.
- **Outputs** (`paged.outputs`) chooses a format with Recent presets above the full list and a
  search by format or file extension. The chosen source (a page image, an adjusted image) shows
  its own preview and pixels, and stays chosen for the editor's session.
- **Export center** (`paged.export-center`) leads with the job last used: its name, standard,
  scope, output intent, check findings and file. When a blocker is open, Review issue is the next
  action. Under it come Publication, Assets and Source. Source offers a module's write-back
  exporter only once a file of that kind has been opened. Targets that are not built yet are hidden
  in production builds. File ▸ Export PDF… opens the dialog on the same job, and Window opens the
  Export center.

Code: `apps/canvas/src/panels/output/export-center/`, `export-center-panel.tsx`,
`export-views.tsx`. Tests: `apps/canvas/test/panels/export-settings-job.dom.test.tsx`
(DL-21.04), `outputs-sources.dom.test.tsx` (DL-21.08), `export-center-job.dom.test.tsx`.

## Amendment (2026-12-18): Review, Options, Checks; a file written says so

Amended 2026-12-18 by Direct Layout track DG-3 (13.19), see
[ADR 1248](1248-direct-layout-decisions.md).

- **Review comes first.** The dialog's sections are named at its top, Review · Options · Checks
  (the Checks section is the readiness step; the preview of the file's facts stays below it).
  Review repeats what Export will write, read from the form as it stands: the job (the preset's
  name, or Custom), the standard, the pages and their count, the images' resolution, tagging,
  comments, the file's name and the destination, with one line from the live check of those
  pages. A change of preset or range changes it at once; no earlier check is shown.
- **The screen preset excludes comments.** "Smallest file" is the proof for the screen: it
  turns comments as annotations off, as it sets its standard and resolution.
- **A destination.** Where the platform can ask where a file goes (`showSaveFilePicker`, not
  under automation), Review offers Downloads or a file chosen when Export is pressed
  (`pickFileDestination`); elsewhere the destination is Downloads. A cancelled picker starts
  nothing. A PDF written to the chosen file says "File written: {file}"; one handed to the
  browser still says "Download started: {file}". A write that fails is an inline failure, and
  the dialog stays.

Test: `apps/canvas/test/shell/export-review.dom.test.tsx` (a 96-page print job with comments
switched to the two-page screen proof and exported once: two PDF pages, no annotations, the
file Review names; then the same proof written to a chosen file).

## Amendment (2026-12-19): three colour choices in Publication setup

Direct Layout 19.04. The Color section of Publication setup shows one of three related choices at
a time, with the other two's values folded under their names:

- **Working spaces.** The CMYK profile is named, never "document default": "Use document profile ·
  {name}" when the file declares one, "No profile · approximate preview" when it does not, with
  its source (Document, Chosen here, None) and a line when the preview is approximate. The RGB
  profile is a reading: the engine calculates RGB as sRGB, so the section says what the file
  declares and, when that is another profile, how it is read. A select that changes nothing would
  promise more.
- **Proof.** The condition simulated on screen, with its device, intent and paper white. It is a
  view: each control acts at once, off keeps the setup for the next time
  ([engine ADR 1398](../../../../engine/core/docs/adr/1398-edits-and-reads-for-the-last-direct-layout-panels.md)),
  and nothing of it reaches output. The proof switch of the tool rail and the Zoom bar sets the
  same one value and remembers nothing of its own.
- **Output.** The document's own output intent, "Same as working CMYK" until one is chosen.

Working spaces and Output are staged, as the Document section is, and written by Apply settings as
one batch of only what changed. A profile added under the name the document was missing is staged
at once.

## Amendment (2026-12-29): the presets are the engine's profiles

The three built-in presets of point 7 are gone. The dialog lists the engine's PDF profiles, by the
names `paged export --profile` takes, with the same settings
([engine ADR 1531](../../../../engine/core/docs/adr/1531-pdf-profiles-and-page-sizes-of-one-table.md)):

- "Press" is PDF 1.4 with colours converted to the output intent. What the editor called press
  quality (PDF/X-4 with marks) is "Print with marks"; its high-quality print is "Standard".
- "Smallest file" leaves comments out and converts to sRGB, as the profile `small` does.
- A preset of the user's own can be saved as a profile file and opened from one: the JSON that
  `paged export --profile file.json` reads. Presets saved before this are still read.
- A profile that needs a colour profile the document does not have says so, and the export waits
  for it.
