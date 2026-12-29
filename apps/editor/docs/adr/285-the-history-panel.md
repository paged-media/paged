# ADR 285 — The History panel lists every step by name, and a snapshot restore is one step

- **Status:** Accepted 2026-10-24.
- **Scope:** `apps/canvas/src/panels/history-panel.tsx`, `history-store.ts` (the `paged.history`
  panel, registered in `built-in-panels.tsx`), `apps/canvas/src/app-commands.ts` (Edit ▸
  History), `packages/client` (`undoLog`, `undoTo`, `redoTo`, `restoreTo`,
  `setHistoryDepth`). Builds on engine ADR 1030 (named undo steps, protocol 77) and ADR 012
  (an edit context may own undo).

## Context

The editor had one undo timeline (engine ADR 110) and no way to see it: the Edit menu said
"Undo", the image module listed its own pixel journal inside its own panel, and going back
ten steps meant pressing Cmd-Z ten times. Designers coming from Photoshop and Illustrator
expect a History panel: the steps by name, a click to go back to one, and snapshots.

## Decision

- **The list.** `paged.history` shows the engine's timeline (`requestUndoLog`, the newest 500
  steps): a first row for the opened document, the undo steps oldest first with the current
  step marked (`aria-current="step"`), then the redo steps dimmed. The store is one per
  client and reads the log again after every message that changes the document
  (`changesTheDocument`), so the list follows edits, gestures, scripts, undos and redos made
  anywhere.
- **Names.** A step shows the engine's default translated by its key (the common ones:
  Move, Resize, Rotate, Typing, Change fill, Multiple changes, …) or, for any other key and
  for a caller's own label, the label as it came. German strings sit in the editor's locale.
- **A click is one round trip.** A done row undoes down to the step after it (`undoTo`); an
  undone row redoes up to it (`redoTo`). The engine moves several steps per message, so the
  history cannot interleave with another write between them.
- **The edit context's own steps.** While the active edit context contributes
  `historySteps()` (the image module's pixel journal in `rasterImage`), the panel lists that
  history instead, re-read on `onDidChangeHistory`, and a click calls `step(delta)`. The
  document's timeline does not see those steps until the context commits, which is ADR 012's
  boundary, so showing the document's list there would show nothing that changes.
- **Snapshots.** "New snapshot" names the current state (the current step's seq). Restoring a
  snapshot is `restoreTo`: ONE new undo step ("Restore Snapshot 1") on top of the history,
  which stays whole: the steps it went back over are still listed below it, and one undo of
  the restore returns to where the user was. A snapshot whose step left
  the timeline (a new edit after an undo cleared the redo steps, or the depth evicted it) is
  shown disabled with the reason. When the editor keeps the document in the local library
  (ADR 180), "New snapshot" also saves a version there (`Snapshot: <name>`), so the state
  outlives the session; the library panel restores that version.
- **Depth.** A preference (`paged.history.depth` in the editor's storage, 50 to 10,000) sets
  the engine's depth with `setHistoryDepth`; the worker keeps it across document loads.
- **Reach.** Edit ▸ History and the palette's derived `paged.panel.show.paged.history` open
  the panel.

## Consequences

- In-session snapshots are timeline positions, not copies: they cost nothing, and they last
  as long as their step is on the timeline. The durable copy is the library version.
- The opened-document row is disabled once the depth has evicted a step (`UndoLog.evicted`).
- The Edit menu still names only an edit context's steps; naming the document's steps there
  is a later use of the same log.

## Amendment (2026-12-17): the depth is stored once the engine took it

Amended 2026-12-17 by Direct Layout track PP, see [ADR 1248](1248-direct-layout-decisions.md). The
depth preference was written before the engine was asked, so a depth the engine refused or never
received was stored and shown all the same, and applied at the next start. Now the panel asks the
engine first (`setHistoryDepth`) and stores and shows the depth the engine applied; a refusal or a
failure leaves the stored value and the field on the old depth and says why under the field
(`data-history-depth-error`). Where the depth setting lives is unchanged here (ADR 1248 moves it to
Settings in track PN). Test: `apps/canvas/test/panels/history-panel.dom.test.tsx`.

## Amendment 2026-12-18: the depth is set in Settings

Amended by Direct Layout track PN (PN-2, the brief's 22.07), see
[ADR 1248](1248-direct-layout-decisions.md) (its row for ADR 285: undo depth no longer lives in
the History panel). The depth's control moved to Settings ▸ History and storage ▸ Undo history
(`apps/canvas/src/panels/review/history-depth.tsx`, registered as that page's body), with the
same choices, the same engine-first rule and the same refusal message. The timeline shows the
engine's depth ("History depth: 10,000 steps") and "Change in Settings…", which opens Settings
on that row. Grouping typing by story waits for undo entries that carry their story and page.

Evidence: `apps/canvas/test/panels/history-panel.dom.test.tsx`.

## Amendment 2026-12-18: grouped steps, chosen before they are returned to

Amended 2026-12-18 by Direct Layout track PN-3 (the brief's 22.07), see
[ADR 1248](1248-direct-layout-decisions.md). The undo entries now carry their story, page, text
and time (engine ADR 1394), and the timeline uses them:

- Each step names what it changed: the quoted text, the story and the page
  ("“A sheet folded once holds its crease.” · Feature story · p. 6"), under a day heading
  ("Today", "Yesterday", a date).
- Consecutive typing or deleting in one story, two minutes apart at most, is one burst row
  ("Type “folded once, then again”", "4 edits"). It opens into its single steps, each a state
  to return to.
- A click chooses a step and does not move the document. It shows the step's page, marks the
  later steps a return undoes (or the undone steps it redoes) and says how many. "Return here"
  makes the one round trip (`undoTo` / `redoTo`); "Cancel" leaves the document as it was.
- "Find an edit or page" narrows the steps by their words, story and page.
- The panel has three tabs: Document, Image (the active edit context's own steps, chosen
  while that context is open) and Snapshots. Snapshots says where they are kept: this session,
  or this session and the local library.

The row model is `apps/canvas/src/panels/review/history-rows.ts`. The step names moved to
`history-steps.ts`, so the Edit menu no longer loads the panel module.

Evidence: `apps/canvas/test/panels/history-panel.dom.test.tsx` ("DL-22.07 — …").

## Amendment 2026-12-29: a step says what was done

Drawing a rectangle, hiding an object and swapping fill and stroke all read "Multiple changes",
and a typed opacity read "frameOpacity".

- A write of several parts carries its name in its own group (engine ADR 1030, amendment): the
  drawing tools "Draw rectangle", "Draw ellipse", "Draw line", "Draw polygon", "Draw path"; a
  command its own title ("Hide", "Insert table"); the rest a name from
  `apps/canvas/src/commands/step-names.ts` ("Place picture", "Align", "Change corners"). The names
  are the editor's words, in the language the step was made in.
- `CanvasClient.mutate`'s `label` names any write; before, it was dropped without a `coalesce`
  key. `mutateReported` names a group after its `action`.
- A single property write carries no label. The engine names it, and `history-steps.ts` shows that
  in the editor's language by the property ("Change opacity"), whatever carries it
  (`frameOpacity`, `opacity`).

Evidence: `apps/canvas/test/unit/panels/history-steps.test.ts`,
`apps/canvas/test/unit/client/step-label.test.ts`, `packages/tools/test/draw-step.test.ts`,
`packages/shell/test/state/mutate-reported.test.ts`.
