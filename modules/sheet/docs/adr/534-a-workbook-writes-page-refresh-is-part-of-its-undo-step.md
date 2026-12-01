# ADR 534 — A workbook write's page refresh is part of its undo step

- **Status:** Accepted 2026-12-01. Builds on engine ADR 1004 (a follow-up write joins the step
  that provoked it) and extensions ADR 337 with its amendment (`ObjectWrite.followUp`); amends the
  Wave 4 refresh (debounced after every edit) for the writes that commit an undo step of their own.
  Amended 2026-12-01: the refreshes other document changes provoke join those changes' steps.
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
  readers could move to `platform/shared/helpers` together (done, see the amendment).

## Amendment 2026-12-01 — the refreshes other document changes provoke

A workbook write was not the only change the page follows. A change to the document the
session did not make starts checks a debounce later, and a check that finds the page behind
refreshes it: those refreshes were still undo steps of their own after the change's, so one
undo after a resize took back the re-fitted window and left the frame resized. They now join
the step of the change that provoked them, the way decision 1 joins a write's:

| The change (its `appliedSeq`)                                                                                       | The refresh that joins its step                                                                    |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| A window frame resized: a `resizeFrame`, a handle gesture (the change's `reflow`), a gesture whose boxes are re-read | The window re-fitted to the new box (`rewindow`)                                                   |
| A frame threaded after a window frame, or unthreaded                                                                | The window over the chain, or back over the one frame (`rereadChains`)                             |
| A document style the mapping names made or deleted (ADR 524)                                                        | The table restyled, the workbook's look standing in for a lost style (`syncDocStyleAvailability`) |
| Any change after which a window frame's table oversets its box (a band, a style, a reflow)                          | The window giving up a row (`fitWindow`)                                                           |
| A chain frame of a paginated range resized (`reflow`)                                                               | The range paginated again over the chain (`subscribeChainReflow`)                                  |

1. **Named when seen.** The change names its step when its event arrives
   (`RefreshSteps.name`: the number and the undos and redos seen so far), and the refresh
   begins from that name when its debounce runs out. A check joins the last change seen; a
   refresh that already amended that step (an object-model write's, decision 1) has renamed it,
   and its own writes' events carry the new number, so the check joins the same step.
2. **Refused joins** are decision 4's: another step came first, the write lands as a step of its
   own; an undo or a redo since the naming, the refresh is not run at all (`moved`).
3. **An undo or a redo is the history's.** It put the page where the step left it, refreshes
   and all, so nothing is refreshed after one: no check refreshes until the next change, and a
   refresh still waiting on a change before it is dropped. A write then would be a step of its
   own and clear the redo stack. The session's records follow the page instead, without a write
   (`document-changes.ts` `resync`, after the workbook's own follower): the engine's document
   styles, each window frame's chain and box, and the window and content its binding names (the
   placements keep the last contents they were given by hash, so the next refresh diffs in place
   against what the page shows). A refresh that never ran before an undo is not written after
   the redo either: the window of a resize redone that way catches up with the next edit's
   refresh.
4. **No step to join.** A host without `document.mutate.amend@1`, and a change that names no
   step (a script run that moved the history or was split, `scriptResult` without
   `appliedSeq`), refresh as a step of their own, as before. A refresh with nothing to write
   writes nothing (decision 5).

The change-event handling moved out of `session.ts` into `document-changes.ts` (the
subscription, own-write attribution, the checks, the history's resync) and the chain
subscription out of `lower.ts` into `chain-reflow.ts`; both files shrank. The engine's
`notAmendable` has one reader now, `@paged-media/helpers`' `isNotAmendable` (sheet, draw and the
editor client's undo group use it; the single-owner rule `not-amendable-reader` fails a copy).
`test/document-change-step.spec.ts` (resize by handle and by `resizeFrame`, a link, a document
style made; an undo inside the debounce; the next edit after an undo; a host without the
feature) and `test/chain-gesture-reflow.spec.ts` wait for each refresh, undo once, expect the
change and the page back with the redo kept, and redo both.
