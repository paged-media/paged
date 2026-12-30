# ADR 1236 — The publication contract

- **Status:** Accepted 2026-11-14. Amended 2026-12-13: the engine checks the contract too.
  Amended 2026-12-16: approving is a sign-off. Amended 2026-12-17: no "Ready" for a revision
  the check did not read, see [ADR 1248](1248-direct-layout-decisions.md).
- **Scope:** `apps/canvas/src/contract/` (new: `model.ts` the record and its label, `assess.ts`
  the assessment, `source.ts` when it runs, the readiness and the issues, `actions.ts` writing
  it and the approval), `panels/contract-panel.tsx` (new: Publication contract),
  `issue-fixes.ts` (a requirement's fixes), `app/mount.tsx`, `panels/built-in-panels.tsx`,
  `panels/window-categories.ts`; `packages/shell/src/state/publication-readiness.ts` (new: the
  readiness per editor), `chrome/ReadinessBadge.tsx` (new: the header's badge), `chrome/Header.tsx`
  (beside the save status). The UX strategy's Concept I; task PX8 of
  [`interaction-plan.md`](../../../../docs/archive/editor/interaction-plan.md). Builds on
  [ADR 1221](1221-guided-export.md) and [ADR 238](238-the-default-pdf-is-one-the-document-can-meet.md)
  (the export's readiness check), [ADR 1223](1223-publication-health-on-the-page.md) (the issues)
  and [ADR 1234](1234-named-checkpoints.md) (the approved state kept).

## Context

What a publication must be when it goes out — PDF/X-4 on a coated profile, A4 with 3 mm bleed,
the house fonts only, pictures at 300 ppi, every product field filled, signed off by the art desk —
lived outside the document, in a brief or a printer's spec sheet, and was checked once, at export
(ADR 1221's readiness, the Preflight panel). The strategy asks for the publication to declare
those requirements itself and to be assessed against them continuously, without interrupting the
work, with approval as part of the record.

## Decision

1. **The contract is stored with the document**, as its own label `x-paged:contract` (PM-0018's
   carrier, as the design constraints of [ADR 1233](1233-constraints-are-validated-intent.md)):
   the PDF standard; the trim size every page has; the least bleed; an output intent, and the
   profile its name contains; no RGB pictures; every font available, and the families allowed;
   the least effective resolution; complete data (required template fields filled, no issue from
   paged.data); the approval (draft, in review, changes requested, approved; the reviewers; who
   changed it and when). Every change is one undo step; a `.paged` save and an IDML export keep
   it. Read field by field: a field that cannot be read is left out, never guessed.
2. **One checker, not two.** The assessment runs the export's own readiness check
   (`pdfReadiness`) on the contract's standard and the document's bleed — whether the standard
   can be met, fonts and links found, no story running over, in its words and with its fixes —
   and adds only what the contract promises beyond it. A missing font is a blocker when the
   contract needs every font; the contract's resolution floor replaces the export's 150 ppi. A
   requirement not met is a blocker; the export's warnings stay warnings; the approval is a note
   until approved.
3. **Assessed continuously.** The facts are re-read as the document changes (the pages, fonts,
   links, stories, template fields and the data's issues, as Publication health reads them), and
   the assessment is pure. Its readiness — Blocked, Needs attention, Ready, Approved — shows in
   the header beside the save status (a dot and a word, the dot alone where the save status
   shows its dot alone), its tooltip listing what is not met; a click opens the contract. A
   requirement not met that Publication health does not report itself (the page size, the bleed,
   the output intent, RGB pictures, families outside the contract, pictures between 150 ppi and
   the contract's floor, empty required fields) joins the publication's issues, on the pages or
   items it stands on, with the panel that meets it and the contract as its fixes. Nothing is
   changed to meet the contract.
4. **Approval is an explicit action.** Request review, Approve, Request changes and Back to draft
   are buttons, each one undo step recording who and when; Approve is not offered while the
   contract is blocked. An approval keeps the approved state as the checkpoint "Approved" on the
   document's timeline (ADR 1234), so Compare with current shows what changed since. A document
   change after the approval this editor saw reads "Approved, then edited" (needs attention).
5. **Made from the document.** Window ▸ Output ▸ Publication contract offers "Create from this
   document": its standard, the first page's size, its bleed, its output intent, every font
   available, 300 ppi, complete data, a draft approval — then each requirement is edited in place.

## Consequences

- The contract and the design constraints travel the same way; InDesign keeps the label and
  ignores it.
- "Approved, then edited" is known within a session; across sessions the "Approved" checkpoint
  and Compare with current say what changed.
- Tests: `apps/canvas/test/unit/contract/assess.test.ts` (the record and its shape check; ready
  and approved; every requirement against the document, the export's check reused; the issues
  that join Publication health, none repeated), `apps/canvas/test/panels/contract-panel.dom.test.tsx`
  (made from the document, ready; Approve one undo step), `apps/canvas/tests/e2e/px-contract.spec.ts`
  (the header's readiness; a page resized blocks it with an issue on that page, Undo makes it
  ready; Approve is one undo step and keeps the "Approved" checkpoint; an edit after it needs
  attention).

## Amendment (2026-12-13): the engine checks the contract too

The engine reads the `x-paged:contract` label and checks its promises in preflight's `contract`
profile (engine ADR 1384, with this panel's levels), so a production run and a headless check
read the same answer; a candidate checks complete data from its data run. The panel reads the
engine's report since [ADR 1244](1244-the-publication-contract-is-checked-by-the-engine.md): it
words the engine's findings and no longer checks the document's facts itself.

## Amendment (2026-12-16): approving is a sign-off

Decision 4's Approve opens the sign-off dialog
([ADR 1246](1246-signing-off-is-one-question.md)): the person who approves gives their name
there, the engine signs (engine ADR 1388), and the approved document is released in the library as
well as kept as the checkpoint "Approved". "Two people sign off" is a new requirement of the
approval. Every other status clears the signatures.

## Amendment (2026-12-17): the badge says when the document changed since the check

Amended 2026-12-17 by Direct Layout track PN (the brief's stale state), see [ADR 1248](1248-direct-layout-decisions.md).

The readiness carries the revision the engine's check of the contract read (`checkedRevision`)
and whether the document changed since (`stale`). The header's badge never claims "Ready" or
"Approved" for a revision the check did not read: it says "Changed since check" with the review
dot until the check of the change lands, and its tooltip names the revision checked. A blocked
or attention result stays as it is: what is known to be wrong is still shown.

## Amendment (2026-12-18): proposed rules are reviewed group by group

Amended 2026-12-18 by Direct Layout track PN-2f (21.10), see
[ADR 1248](1248-direct-layout-decisions.md). Under Check ▸ Rules, "Propose rules from this
document" drafts a contract (one undo step) whose `review` records where it came from. Where the
document cannot be the rule, the draft takes the rule from policy (300 ppi, every font
available, complete data), so a defect is never made a requirement. The rules fall in four
groups: Print requirements, Images, Fonts and Data. Each group shows what the document is beside
what the group requires, the group's open findings, and Confirm group. Confirming keeps the
group's rules as they stand. A group edited after confirmation reads "Changed since confirmed",
and Changes lists each field then and now. While a group is still to review, the readiness has a
warning and Approve is unavailable. An exception lets one finding pass as it stood (the check
and its text), with a name, a reason and a time. None exist unless someone records one, and one
undo step withdraws it. Group rules compare independent of key order, because the engine's
sign-off writes the label back with sorted keys. A contract written without `review` keeps every
group confirmed. Code: `apps/canvas/src/contract/{model,actions,assess}.ts`,
`apps/canvas/src/panels/output/contract/`; test:
`apps/canvas/test/panels/contract-rules.dom.test.tsx` (DL-21.10).

**Amendment, 2026-12-30.** The readiness shows its word at every width, as the save status does;
the dot stands alone only beside the tabs of several documents, below 1100 px.
