# ADR 1219 — Operation feedback

- **Status:** Accepted 2026-11-13. Amended 2026-12-17 (a result names its revision; a later success clears a refusal; see the amendment). Amended 2026-12-18 (a locked layer refuses in the engine; a master's hold; see the second amendment). Amended 2026-12-18 again (Retry on a refusal; a reversible result offers Undo; see the last two amendments).
- **Scope:** `packages/shell/src/state/operation-feedback.ts` (new: the outcomes, the wording,
  the routing, one store per editor), `chrome/FeedbackToasts.tsx` (new: the one toast channel),
  `PagedShell.tsx` (the shell's warnings list goes; its flows report here; remedies run as
  commands), `state/document-loader.ts` (a failed open is listed in Problems),
  `apps/canvas/src/panels/problems-panel.tsx` (operations' unresolved failures, with their remedy
  and Dismiss), `apps/canvas/src/app/mount.tsx` (the clipboard's results),
  `apps/canvas/src/plugin-host-options.ts` (`notifySink`), and the contract's `host.notify`
  ([extensions ADR 1107](../../../../platform/extensions/docs/adr/1107-host-notify.md)).
  `UXI-FBK-001`, `UXI-FBK-002`, `UXI-FBK-003`, `UXI-ASY-009`, `UXI-ASY-010`, `UXI-ASY-011` of
  the interaction specification ([ADR 1200](1200-the-interaction-contract-is-adopted.md)); task
  DF8 of [`interaction-plan.md`](../../../../docs/archive/editor/interaction-plan.md). Completes UX audit F-02.

## Context

How an operation ended was said in as many ways as there were operations. The shell kept an
append-only list of warning sentences under the header, never cleared; the clipboard put "Paste:
the clipboard holds nothing to paste." into the Problems list, where it stayed; the export notice
had its own toast; an importer's failure (paged.publish's `.idml`) went to the console only, so a
damaged file opened nothing and said nothing (F-02). Engine messages reached the user verbatim. A
drag that failed on every move could not be told from one that failed once. Plugins had
`host.diagnostics` (a document's lasting state) and the console, but no way to say "this
operation failed, nothing changed".

## Decision

1. **One service per editor says how an operation ended.** `OperationReport { action, outcome,
   reason?, document?, remedy?, actions?, title?, detail?, correlationId?, source?, key?,
   channel?, prominent?, persistent? }`. The outcome is the specification's taxonomy (§18.4):
   `success`, `canceled`, `blocked`, `unsupported`, `invalid-input`, `conflict`,
   `recoverable-failure`, `fatal-failure` — a UI classification, not the wire's.
2. **An error says what, why, whether anything changed and what next** (`UXI-FBK-002`):
   `wordFeedback` builds "Could not move 2 objects: their layer is locked. Nothing changed. Unlock
   layer." from the action (a short verb phrase in the editor's language; German words it as a
   noun phrase, "Verschieben von 2 Objekten nicht möglich: …"), the reason, `document`
   (`unchanged`, `changed`, `unknown`) and the remedy's label. A `title` replaces the headline
   for a success that names its result.
3. **One place per kind** (`UXI-FBK-001`, `UXI-ASY-010`): inline beside a local control (the
   caller shows the worded sentence; `channel: "inline"`), the one toast channel for a brief
   result, Problems for an issue that stays (`persistent`, every fatal failure, `channel:
   "problem"`). A quiet success shows nothing; a prominent one (Save, Export, Import;
   `UXI-FBK-003`) is a toast. At most three toasts; a report with the key of a live toast
   updates it and counts (`4×`) instead of stacking another, so a repeated drag failure is one
   toast. A refusal (blocked, unsupported, invalid input, conflict) stays 8 s, a success 4 s,
   one with further actions 12 s; an error (a recoverable or fatal failure) stays until closed.
   A toast's time stands still while the pointer is over it or focus is inside it
   (`holdToast` / `releaseToast`) and runs on with what was left. The toast region and its two
   announcers (a polite `status`, an assertive `alert`) are in the DOM from the first render,
   and a toast's sentence is added to one of them; the visible toast is no live region itself.
   A success with the key of a Problems entry resolves it.
4. **Technical detail stays behind Details** (`UXI-ASY-011`): the engine's words, a correlation
   id. The toast's words carry no stack and no internal id.
5. **The shell's flows report here.** The warnings list under the header is gone: a flow's
   warning sentence is a toast (one per sentence, counted), a worker's error is one toast per
   kind with the engine's words behind Details, a failed open is also a Problems entry ("Could
   not open broken.idml: … Nothing changed.") until that file opens or the entry is dismissed
   (F-02), the clipboard's refusals are toasts (they were Problems rows). A remedy is a command of
   the editor.
6. **Extensions say it through `host.notify`** (extensions ADR 1107): the editor routes each
   notification into this service with the bundle's id as its source and its key namespaced
   under it. paged.publish's IDML importer reports a failed open this way and resolves it when the
   file opens.

## Consequences

- F-02 closes: a file that does not open says so in a toast and in Problems, whichever path
  opened it (the shell's loader or a bundle's importer).
- Later tasks report through `reportOperation` instead of their own notices: the guided export
  ([ADR 1221](1221-guided-export.md)), the compatibility report's summary
  ([ADR 1222](1222-compatibility-report.md)), the issue fixes
  ([ADR 1223](1223-publication-health-on-the-page.md)).
- Tests: `packages/shell/test/state/operation-feedback.test.ts` (taxonomy, wording, routing, no
  storm, problems resolved), `test/chrome/feedback-toasts.dom.test.tsx`,
  `apps/canvas/test/panels/problems-panel.dom.test.tsx` (F-02), and the second test of
  `UXI-T66` in `apps/canvas/tests/e2e/uxi-import-report.spec.ts` (a damaged file: a toast, a
  Problems entry, the model and the history unchanged).

## Amendment

Amended 2026-12-17 by Direct Layout track FC (11.32, 11.33), see
[ADR 1248](1248-direct-layout-decisions.md):

- A report may carry the document revision it is of (`revision`, from the reply: the PDF export
  passes its result's). The toast names that revision and, once the document moves past it, says
  the result stays as it was; nothing is announced again.
- `clear(key)` takes a live failure toast and its Problems entry away without a word, so an action
  that later succeeds clears its own warning.
- The Properties panel's position fields report a refused move or resize here as well as in
  Problems: the headline names the action and the reason the engine's explain read gives (a locked
  layer, object, group or role), the toast says nothing changed, offers the remedy (Show in Layers,
  Unlock all on spread) and keeps the engine's words behind Details. panel-kit's `Refusal` line
  takes the same parts for a module panel.
- Tests: `apps/canvas/test/panels/action-feedback.dom.test.tsx`,
  `apps/canvas/test/panels/refused-action.dom.test.tsx`,
  `platform/shared/panel-kit/test/refusal.dom.test.tsx`.

## Amendment (2026-12-18)

Amended 2026-12-18 by Direct Layout track FC (11.33, 11.22):

- The engine refuses a move of an item on a locked layer as it refuses a locked item's (engine
  ADR 1393), so a position field's refusal on a locked layer is the engine's, with the layer's
  name in the headline and Show in Layers as the remedy; before, the engine moved the item.
- A refusal whose explain reason is `master` (an item of a master spread, engine ADR 1393) names
  the master and offers no remedy in the toast: the route to the master is the inspector's,
  offered only where the editor allows it.
- Tests: `apps/canvas/test/panels/refused-action.dom.test.tsx` (`DL-11.33`, two editors, the
  layer locked, Show in Layers, unlocked, one retry clears the warning).

## Amendment 2026-12-18: Retry on a refusal, and a refused fit

Direct Layout track PN (PN-2, the brief's 22.15), see
[ADR 1248](1248-direct-layout-decisions.md). A report may carry `retry` (`RetryRequest`: a
command, its arguments, and the objects it acted on). Activity and errors offers Retry on that
refusal while every one of those objects still exists and none is locked, as the engine explains
them, re-read when the document changes; Retry dismisses the row and runs the command on the
same objects. Fit image and Fill frame report a refusal this way: the script's
`paged.fitFrame` answers false for a write the document refused, which was a silent success
before, and a lock names whose (`lockRefusalOf`) with its remedy. The Preflight link names
overset stories beside its count, so a dismissed refusal never reads as a clean publication.

- Tests: `apps/canvas/test/panels/problems-panel.dom.test.tsx` (`DL-22.15`).

## Amendment (2026-12-18): a completed change offers Undo (Direct Layout §32, Completed)

Amended 2026-12-18 by the Direct Layout decisions, see [ADR 1248](1248-direct-layout-decisions.md):

- A report of a reversible change sets `undo: true`. Its toast offers Undo, which runs
  `paged.editor.undo` (`FEEDBACK_UNDO_COMMAND`) through the editor's command runner, and only
  while the document is still at the result's revision: after another edit Undo would take that
  one back, so it is withdrawn and the result stays. Such a report carries the revision its
  change left the document at (`revision`); without one the toast takes the revision it first
  saw, which can be the one before the change.
- Closing the toast from inside it puts the focus back where it came from. A panel whose row
  went with the focus on it moves the focus to its next control (Layers: New layer).
- A delivery names where it went (an export: the file, its pages and its revision) and offers
  no Undo.
- Tests: `apps/canvas/test/states/action-completed.dom.test.tsx` (`DL-S-completed`: Layers' delete, the export
  dialog).

## Amendment (2026-12-24): time to press Undo; an error outlasts newer results

- A result with `undo` or a `remedy` stays 12 s, as one with further actions does. It left after
  4 s, before Undo could be read and pressed.
- When a fourth toast arrives, the oldest one that is no error leaves. An error leaves only when
  every older toast is an error.
- A workspace that was deleted or a panel that was moved no longer says "Nothing changed.": the
  sentence is about the document, and read as if the action had failed.

Tests: `packages/shell/test/state/operation-feedback.test.ts`.

## Amendment (2026-12-18): a master's picture keeps its resolution in a restricted embed

Amended 2026-12-18 by the Direct Layout decisions, see [ADR 1248](1248-direct-layout-decisions.md)
(EN-3a, the brief's 11.22). The engine now reads a master's pictures as it reads the pages'
(engine ADR 1397: the Links list over the masters, the effective resolution worked out from the
placed size), so the inspector's source facts of a master's picture are readable values in an
embed that withholds the masters, beside the lock that names the master; the route to the master
stays gated on the host as above.

- Tests: `apps/canvas/test/panels/dl-read-only.dom.test.tsx` (`DL-11.22`).
