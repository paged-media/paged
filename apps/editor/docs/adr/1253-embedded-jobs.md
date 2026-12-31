# ADR 1253 — Embedded jobs: tagged replies, gates, one submission and one permission check

- **Status:** Accepted 2026-12-17. Implements part of the EM track of
  [`direct-layout-plan.md`](../direct-layout-plan.md) ("Embedded editors"); amends ADRs 274, 276,
  294 and 1225 as [ADR 1248](1248-direct-layout-decisions.md) decides (its row for those four).
- **Scope:** `apps/canvas/src/embed/` (`job.ts`, `job-session.ts`, `job-scope.ts`,
  `submission.ts`, `revision.ts`, `diagnostics.ts`, `permissions.ts`, `host-settings.ts`,
  `checkout.tsx`; `create-editor.ts`, `protocol.ts`, `bridge.ts`, `connect.ts`, `errors.ts`),
  `apps/canvas/src/app/instance.tsx` (the host's Back, Close and submit),
  `apps/canvas/src/app/save-paged.ts`, `apps/canvas/src/panels/data/template/` (progress, the
  form's drafts and its checkout), `packages/shell/src/state/features.ts` (denials),
  `packages/shell/src/state/compact.ts` (width bands), the drop doors
  (`state/drop-intent.ts`, `state/use-drop-intent.ts`, `state/commands/file-commands.ts`),
  `@paged-media/editor`'s `src/types.ts` and `test/conformance.ts`. Brief: chapter 14
  (14.01–14.12), chapter 05's embed rules, R07 and R10 (chapters 02 and 32), 12.31.

## Context

A shop embeds the editor to let a customer fill a template, check a proof, see a price and put
the result in a basket. Until now the embedding API loaded a document and reported changes, but
nothing tied a reply to the document it was about: a slow load of job A could land after the
host had moved on to job B, a proof read before an edit could be shown after it, and a
submission whose reply was lost could be sent twice. The brief's R07 asks for exactly that case
(a late proof or host reply for A after switching to B), and chapter 14 for the customer's
states around it: review with the host's quote, the basket's status, the receipt, a guard on
the host's Back and Close.

Permissions were per door: a feature rule hid a command from menus and the palette, the
keybindings checked it separately, a dropped file opened whatever the profile allowed, and the
API ran a command a host had withheld.

## Decision

1. **A job is the unit of work.** `load({bytes, jobId, values?, product?})` returns a
   `JobToken` (`jobId`, `docId`, `revision`); every event and bridge reply carries
   `job: {jobId, revision} | null`. A load serialises behind the previous one, and a newer
   request supersedes an older one still in flight (`documentRejected`). The first job opens
   in place; a later one is first loaded in a second engine, so a document the engine rejects
   never replaces the open job. An event or reply tagged with an older job, or an older
   revision of the current one, is dropped by the host side (`connect.ts`).
2. **Four gates.** `ready`, `document`, `values` and `proof`, each `pending`, `passed`,
   `stale` or `failed` with a reason (`JobStatus.gates`). Initial values the engine refuses
   fail `values` and the editor does not report ready: `createEditor` rejects with
   `invalidValues` and the problems. `verify()` answers the requested and the active job and
   whether a submission is possible now, and why not (`noJob`, `jobPending`, `jobFailed`,
   `notReady`, `proofStale`); the brief's 14.12.
3. **A proof id names what it proves**: document, revision, a hash of the field values, the
   page set and the product (`proof:<docId>/r<rev>/v<hash>/p<hash>/<product>`). A proof read
   at another revision is stale; an edit after approval clears the approval, and a changed
   quote or proof is said in the review (`ReviewState.changed`).
4. **One submission per request.** `submit()` sends `{jobId, requestId, proofId, quoteId,
   idempotencyKey, revision}`. A second submit while one is pending returns the same request;
   an unanswered one becomes `unconfirmed` after the host timeout, and `checkStatus()` asks the
   host (`submitStatus`) before `retry()` sends the same request with the same key. Only an
   acknowledgement whose `requestId` matches confirms it; another one is refused and reported
   as an `ackMismatch` diagnostic. Every host action has a deadline (`hostTimeoutMs`, 30 s by
   default) and fails with `hostTimeout`.
5. **The revision** is the engine's (protocol 91, engine ADR 1389), read in one function
   (`embed/revision.ts`); before the engine names a document it is the client's edit mark. The
   engine's revision restarts with each document it opens, so a job whose document is opened
   again (put back after a later job failed) continues from the highest revision it has named:
   a job's tags only grow. A host save is told the revision its bytes hold, and only that
   revision is marked saved.
6. **Bridge messages are checked.** Every iframe message type has a shape check
   (`checkHostMessage`, `checkFrameMessage`); a malformed or unknown one is refused with a
   typed diagnostic instead of being half-applied. `onDiagnostic` (and the `diagnostic` event)
   reports them with the integration's other problems: a host action named in the profile with
   no handler, an unknown permission, a mismatched acknowledgement, a timeout, a refused job.
   `diagnose()` returns the whole integration report; the brief's 14.11.
7. **One permission check.** `EditorConfig.permissions` (`export`, `open`, `place`; anything
   else is an `unknownPermission` diagnostic and grants nothing) becomes feature DENIALS, a
   ceiling that no later `enable` lifts (`FeatureStore.deny`). The command registry's
   `offered(id)` reads the features once, and every door asks it: shortcuts, menus, the
   context menu, command search, the actions bar and its pins, `invoke` from the API, a plugin
   or a script, and dropped files (a drop that would open, replace or import a document needs
   `open`; one that places needs `place`). The API's `exportPdf` asks the same check. The
   engine does not enforce export: `paged-template`'s `Permission` has no export entry, so a
   withheld export is the editor's restriction until the engine holds it (the plan's EN-3).
8. **Host-provided settings.** `EditorConfig.settings` is the Settings directory's host policy
   ([ADR 1252](1252-the-settings-directory.md), `setHostSettingsPolicy(scope, { provided,
   managed, collaboration })`), and `createEditor` sets it before the shell first renders: the
   values the host provides and locks, what it manages (saving too, whenever it supplies
   `actions.save`), its collaboration service. The settings store decides the session-only
   marker: a browser store that refuses a write (a sandboxed frame, a full store) is replaced
   by memory, so the window says changes last for this session. The permissions close the
   window's routes as they close every other door: a withheld export is not offered on
   Settings ▸ Collaboration (12.31; `embed/host-settings.ts`).
9. **The customer's states.** The form's Finish shows the job's checkout when the editor runs
   a job: the proof, the host's quote, a notice when either changed, Add to basket (pending
   while its request is), Check status and Try again for an unconfirmed request, and the
   receipt only for the matching acknowledgement, with View basket as the host's Close. Back
   and Close ask the replace question when an edit is unsaved (14.06). Progress counts the
   required fields only (14.03).

## Consequences

- `@paged-media/editor` gains the job, review, submission, diagnostic, permission and
  host-settings types (`HostSettings`, `HostProvidedSetting`, `HostManaged`: the shell's
  host policy), `load()` returns a `JobToken`, and the handle gains `verify`,
  `returnTo`, `checkProof`, `setQuote`, `review`, `submission`, `acknowledge` and `diagnose`;
  `EditorErrorCode` gains `invalidValues`, `documentRejected`, `hostTimeout` and
  `notPermitted`. The frame bridge carries the same methods and actions.
- Evidence: `apps/canvas/test/unit/embed/job.test.ts`, `submission.test.ts`,
  `host-settings.test.ts`; `test/embed/host-settings.dom.test.tsx` (the Settings window of an
  embed: session-only, the host's values, saving, a withheld export);
  `test/embed/job-session.dom.test.ts` (real engine: DL-14.12,
  DL-14.07, DL-R07), `bridge-messages.dom.test.ts`, `permissions.dom.test.tsx` (every door
  against the one check; DL-14.10), `checkout.dom.test.tsx` (DL-14.08, DL-14.09),
  `instances.dom.test.tsx` (DL-R10; Escape in a host dialog),
  `test/unit/app/host-commands.test.ts` (DL-14.06), `test/panels/fill-touch-layout.dom.test.tsx`
  (DL-14.03); the shell's `features.dom.test.ts` and `drop-intent.test.ts`.
- A field whose text does not fit keeps every letter, holds Finish back and offers Show on page
  (the frame selected and fitted in the window), the part of the brief's 14.05 a field with one
  target allows (`template-form-panel.dom.test.tsx`).
- Not built here: the preview as customer on a disposable copy in a second editor instance
  (14.02; today's Preview as filler switches the live session's role), the crop sheet (14.04),
  the author's approved remedies for a name that does not fit and the check of every side
  (14.05), and a field with several targets with independent fit checks (14.01): those need
  the engine's multi-target fields and remedy metadata (the plan's EN-3), as does an export
  permission the engine holds.

## Amendment

Amended 2026-12-17 by Direct Layout track DG (13.25), see
[ADR 1248](1248-direct-layout-decisions.md).

- **An embedded editor that keeps no recovery copy says so.** When its engine stops, the notice
  names no recovery point it does not have ("This editor keeps no recovery copy"), says the
  edits since the last save are not kept, and names the session's last save instead: where it
  went (the host, for an editor whose host stores the document), when, and the revision its
  bytes hold, or "Not saved since it was opened". The restart route is the host's
  (`actions.restart`), and Copy report carries the save beside the recovery point.

Test: `packages/shell/test/chrome/engine-failure-notice.dom.test.tsx`.

Amended 2026-12-18 by Direct Layout track EM-2 (14.11), see
[ADR 1248](1248-direct-layout-decisions.md).

- **A framed editor reports its set-up before launch.** As it becomes ready, and before it says
  so, the frame sends `paged:report`, the integration report (`integrationReport` in
  `embed/diagnostics.ts`, one function for both transports). It names the transport, whose
  messages the editor hears (`messages: "originChecked"` and the `parentOrigin` for a frame,
  `"direct"` for a mount on the host's page), isolation, the engine, profile and role, storage,
  the host's actions, and what needs the integrator's attention. `connectEditor`'s
  `onDiagnostic` option hears its findings before the handle resolves, and `handle.report()`
  keeps it; the bridged `diagnose()` answers the same report. A missing handler names the
  button the customer would press ("Submit has no host handler … Customers cannot finish this
  configuration").

Test: `apps/canvas/test/embed/bridge-messages.dom.test.ts` (DL-14.11).

Amended 2026-12-18 by Direct Layout track EM-1 (09.76, 14.01, 14.02, 14.04, 14.05), see
[ADR 1248](1248-direct-layout-decisions.md) and engine
[ADR 1399](../../../../engine/core/docs/adr/1399-a-field-goes-to-several-places-and-each-is-checked-on-its-own.md).

- **Export is withheld in the engine too.** `permissions.export: false` adds the session
  override `["document.export", "deny"]` (`permissionOverrides` in `embed/permissions.ts`),
  carried by every session policy the editor sends (the shell's, `setRole`, a seed's lift), so
  a script, a plugin or the CLI inside the editor is refused by the engine as the menus are by
  the feature store. Saving and copying are not exports.
- **A field in several places** (14.01): the Template panel's field editor sets the further
  places a value goes to (Link by the frame's name, a place name for each), the lines the input
  takes and the remedy offered when the value is too wide ("Offer two lines"), and keeps what it
  does not edit (an overflow rule, a minimum resolution, a module's keys).
- **Fit per place and approved remedies** (14.05): the form shows, for a field in several
  places, where the value fits and where it does not, Show on card selects the place that does
  not, and each remedy the author approved is one button (`applyFieldRemedy`, one undo step);
  progress and the submit gate read the field's `fits`, so a name that fits the front alone
  still blocks review.
- **Preview as customer** (14.02): a disposable copy (`exportPaged`) in a second engine
  (`compare/side-engine.ts`) in the filler's role, at a device's width (390 px phone by
  default), with its form and a proof that takes the keyboard and the pointer as the canvas
  does, so the engine refuses moving what the template locks. Its form runs in a preview
  sandbox (`preview-sandbox.ts`): export and save are kept as test orders, the host's review
  request does not reach it, no job or basket is touched, and a declined camera is a situation
  the author can test. The in-place role preview stays for a quick look.
- **The crop sheet** (14.04): Position artwork opens a sheet under the picture field with a
  zoom slider within the template's bounds, arrows and arrow keys, Reset, the resolution it
  would print at, Choose another picture from the device and, where the browser has one, the
  camera, started only when asked. A declined camera is remembered for the editor and never
  asked for again by itself. Nothing is written before Use this crop, so Cancel keeps the
  previous crop.
- **The copy editor's bar** (09.76): a caret in a field's text, in a filling session, adds the
  bar context `paged.layout.field` after `text` (`resolveBarContexts`), whose group shows the
  field, its paragraph style as a readout, the limit, how much is used, the fit with the
  approved remedy as its route, and the next field. A pinned object control and a shortcut on
  the field's frame stay refused by the engine.

Tests: `apps/canvas/test/panels/em1-template.dom.test.tsx` (DL-14.01, DL-14.02, DL-14.04,
DL-14.05), `apps/canvas/test/control-bar/copy-field.dom.test.tsx` (DL-09.76).

## Amendment — 2026-12-30: an order says what the form shows

The check of the embedded editor of this date found orders that could go wrong, and shop words where
there was no shop. The checkout keeps its steps; these rules are new:

- **A value the engine refuses belongs to the form.** The engine keeps the last valid name when a
  customer empties a required field, and the form showed the empty input while progress, the proof
  and the submission read the old name. The form's state is now one store per document
  (`panels/data/template/form-state.ts`: drafts, refusals, the modules' fields), read by the form,
  the progress line, the submit gate and the proof. A refusal closes the gate with the field's name,
  and a proof taken before it no longer counts.
- **The review speaks of a shop only where there is one.** Without the host's `submit` action the
  form ends with its own Save and Export. With one and no quote it says "Submit" and "Submitted".
  With a quote it is the basket, with the host's `terms` beside the price.
- **What a host answers is checked.** An acknowledgement without `accepted` is reported to the host
  as `malformedAnswer`, an action that throws as `hostActionFailed`, an answer to another request
  as `ackMismatch`; the customer is not told that the shop refused. A missing `requestId` is that of
  the call it answers. Without a `submitStatus` action there is no "Check status": "Try again" sends
  the same idempotency key.
- **A customer's undo starts at their own work.** `setRole("filler")` or `"viewer"`, and a job
  handed over by `load`, start the undo history there (`client.startHistory()`), so Undo cannot
  take the template apart.

Evidence: `apps/canvas/test/embed/checkout.dom.test.tsx`,
`apps/canvas/test/embed/job-session.dom.test.ts`,
`apps/canvas/test/panels/template-submit-gate.dom.test.tsx`, and the whole order against the built
package in `packages/editor/e2e/host-page.spec.mjs`.

## Amendment — 2026-12-31: one press submits

A customer who typed a value and pressed Submit at once could get the review and had to press again: the value
reached the document while the proof was taken, so that proof was of the version before. The press now takes the proof
again, for the same job, until it is of the version on screen (three times at most, then the review asks).

Evidence: `apps/canvas/test/embed/job-session.dom.test.ts`.
