# ADR 1258 — The print check is the engine's print profile

- **Status:** Accepted 2026-12-25. Amends [ADR 1221](1221-guided-export.md)
  (the press preset's output intent) and extends
  [ADR 1244](1244-the-publication-contract-is-checked-by-the-engine.md).
- **Scope:** Preflight (`panels/output/print-check.tsx`, `finding-group.tsx`),
  the engine's preflight in the worker, `state/checked-pdf.ts`, the Export dialog's presets.

## Context

Preflight ran the job's PDF export and listed what the exporter found. Whether art fills the bleed,
text keeps clear of the trim, the ink stays under the press's limit or a line prints was not checked,
and the panel said so of the bleed. The engine now checks a document against a printer's
specification (engine ADR 1511). The press preset took the first registered profile as its output
intent, whichever press it was for, and the 150 ppi floor was written in six places.

## Decision

1. **The engine checks, the editor words.** "Check for print" runs
   `paged.preflight({ profile: "print" })` in the worker and lists its `print.*` findings, worded
   from each finding's `detail` in the interface's language, each opening its object or page. A rule
   the editor has no words for shows the engine's message.
2. **On demand.** The check separates every page into inks, so it does not run after each edit; the
   answer is kept with the document and an edit marks it as earlier. Nothing is exported.
3. **No press is guessed.** A document without an output intent takes the only registered profile, or
   PSO Coated v3 (FOGRA51) among several; else none, and the readiness says what is missing.
4. **One floor**, the engine's ([ADR 1263](1263-the-live-checks-are-the-engines.md)).
5. **The printer's specification is the publication contract's.** The engine takes the bleed, the
   output intent and the least resolution from the contract when it names them (engine ADR 1511), so
   Publication setup needs no second set of fields. The panel states what the check held the
   document to.
6. **Its errors and warnings are publication issues.** Once the check ran, Publication health, the
   issue markers and the page overview list them; an edit marks them for a recheck. A picture
   already listed as low-resolution is not listed twice. Output readiness answers "Artwork at
   bleed" from the check, and names the check itself as a row that opens it.
7. **A coated-paper preset.** The dialog offers the engine's `print-coated` settings: PDF/X-4, 3 mm
   of bleed, pictures at 300 ppi, no marks. The output intent stays the document's.
8. **A checked PDF is the exported PDF.** The job's check is a real export. Its file (up to 128 MB)
   is kept until the next check, and Export hands it over when the options and the document's
   revision are the ones it was written with; anything else exports anew
   (`packages/shell/src/state/checked-pdf.ts`).
9. **Cancel answers at once.** The worker prepares an export in one piece. Cancel no longer waits
   for that: the dialog is free, and the session is dropped when it opens.

## Evidence

`test/panels/cockpit-preflight-panel.dom.test.tsx` (the print check), `options.test.ts` (the press
preset), `packages/shell/test/state/checked-pdf.test.ts`.
