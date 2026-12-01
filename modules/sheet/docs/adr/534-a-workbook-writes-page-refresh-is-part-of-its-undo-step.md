# ADR 534 — A workbook write's page refresh is part of its undo step

- **Status:** Accepted 2026-12-01. Builds on engine ADR 1004 (a follow-up write joins the step
  that provoked it) and extensions ADR 337 with its amendment (`ObjectWrite.followUp`); amends the
  Wave 4 refresh (debounced after every edit) for the writes that commit an undo step of their own.
- **Scope:** `sheet-bundle/src/refresh-step.ts` (new: the step a refresh writes into),
  `src/version-commit.ts` (new: a typed command's commit), `src/object-bridge.ts` (the object
  model's door, moved out of `session.ts`, with `refreshJoins` and `refreshInStep`), `session.ts`
  (`refreshPlacements`, `markEdited`, `scheduleRefresh`), `object-model.ts` (the planner's
  follow-up, `commandWrite`), `lower.ts` (a chain's refresh writes through the host it is handed).

## Context

A workbook write through the object model — a property field, a script, a data binding, a typed
command — saves the workbook as a version and commits the version's label as ONE document
mutation: the write's undo step. The page followed on its own: 300 ms later a debounced refresh
re-poured the placed tables, re-stamped their bindings (a renamed sheet's name), replaced the
charts and paginated the chains again. Each of those writes is a document mutation, so each was
an undo step of its own after the write's.

Which step one Cmd-Z took back depended on the clock. Before the refresh had run, the undo took
back the write (and the refresh found nothing to do afterwards); after it, the undo took back the
refresh alone: a renamed sheet kept its new name while its placed table's binding went back to
the old one, a changed cell kept its value in the workbook while the page showed the old one.
The editor test PP-SHEET-1 (rename, then one undo) failed whenever the runner was slow enough.

## Decision

1. **The refresh joins the write's step.** The object model's planner returns a `followUp` with
   its write; the registry calls it with the `appliedSeq` of the commit, and a typed command
   commits its label itself and has the outcome's. Either hands it to the session
   (`refreshInStep`), which refreshes at once — no debounce — through a view of the host whose
   every write is `mutate(…, { amend })` on that step, following the number each amend answers.
   One undo reverts the write and what it changed on the page; one redo replays both; nothing
   is left to write after the undo. The write's result waits for its page.
2. **One refresh, one step.** A refresh with no step to join — a grid edit is the session's
   journal (ADR 510), not a document step, so its refresh IS the step; a frame left after an
   in-frame session; a view moved — makes its step with its first write and joins every later
   write of the same refresh to it. A refresh of several placements was several undo steps.
3. **Several writes.** Each write refreshes inside its own step before its result returns, so a
   later write never carries an earlier one's page. The alternative, one debounced refresh that
   amends the last write's step, was rejected: that step would hold the earlier writes' page
   changes, so undoing it would take the page back past them while the workbook, which follows
   the label, keeps them — and the next refresh diffs against what it last wrote, so it would not
   put them back. The debounce stays where there is no step: grid edits.
4. **A join the engine refuses** (`notAmendable`, nothing applied) is a race, and the two kinds
   are told apart by the undo and redo changes the session has seen since the step was named:
   - an undo or a redo ran: the refresh writes nothing more. The history put the page back with
     the label, and the object model's follower loads the version the label names; a write now
     would be a new step and clear the redo stack.
   - another step came after it (the user did something else first): the write lands as a step
     of its own, as every refresh did before — the page must follow the workbook — and the rest
     of that refresh joins it.
5. **Nothing to write, nothing written.** A refresh that finds the page current makes no
   mutation, and the step stays as the write made it.
6. **Where there is no step to wait for.** On a host without `document.mutate.amend@1` the
   refresh is debounced as before. A write whose commit never names its step (the label refused,
   a batch another planner refused) is refreshed `STEP_WAIT_MS` (5 s) later as after any edit,
   so the page still follows the workbook. A write made while the frame is entered is refreshed
   when the frame is left, as every edit there (ADR 510).

## Consequences

- One undo after a rename, a cell write, a structural or format command reverts the workbook and
  the page together, at any speed; the object-model spec and the editor's PP-SHEET-3 wait for
  the refresh before they undo, and redo.
- A property write takes as long as its page refresh: the field's commit is not done until the
  page shows it.
- `seqTracking` (a chain record's step) moved into `refresh-step.ts` beside the view it shares.
- The draw bundle reads the engine's `notAmendable` the same way (its recipe update); the two
  readers could move to `platform/shared/helpers` together.
