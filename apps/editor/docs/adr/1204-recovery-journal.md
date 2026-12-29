# ADR 1204 — The recovery journal

- **Status:** Accepted 2026-11-13.
- **Scope:** `packages/repository/src/recovery.ts` (new: the journal over a `RepoFs`, Web
  Locks liveness, retention), `packages/repository/src/fs.ts` (`RepoFs.remove`, listing the
  root), `packages/shell/src/state/recovery.ts` and `recovery-controller.tsx` (new: one session
  per editor, when to checkpoint, restore and discard),
  `packages/shell/src/chrome/RecoveryPrompt.tsx` (new), `state/replace-guard.ts`
  (`setBeforeReplace`; a restored, unsaved document is asked about), `state/document-loader.ts`
  (`remember: false`), `PagedShell.tsx` (the unload guard), `apps/canvas/src/app/recovery-start.ts`
  (new) and `mountEditor` (`recovery`). The UX strategy's §6.2; `UXI-MUT-008` to `UXI-MUT-010` of
  the interaction specification ([ADR 1200](1200-the-interaction-contract-is-adopted.md)); task
  DF2 of [`interaction-plan.md`](../../../../docs/archive/editor/interaction-plan.md). Closes UX audit F-06's loss of unsaved
  work on a reload or a crash.

## Context

A reload or a crashed tab lost every unsaved edit (F-06). The page asked before unloading an
edited document (the unload guard), which buys a confirmation and nothing more, and the local
library (ADR 180) versions saved documents only. The strategy asks for checkpoints kept while
editing and before risky operations, identified well enough to match their source, bounded, and
offered back as Restore, Compare or Discard, never written over the source silently.

## Decision

1. **One journal session per editor.** `mountEditor` begins a session when the local library
   starts (the page entry and the plain editor; `recovery` overrides; an embedded editor keeps
   none unless its host asks, so it never writes to the host's origin storage unasked, ADR 277).
   Checkpoints are `.paged` bytes in the origin-private file system under `paged-recovery`, one
   directory per session with a list (`meta.json`) written after the bytes. The session holds a
   Web Lock named after it for as long as the editor lives; a page that goes (a crash, a reload,
   a closed tab) releases it. A session whose directory remains and whose lock nobody holds
   ended without a clean close: its newest checkpoint is offered at the next start, claimed by a
   second lock so two tabs do not offer it twice. Without Web Locks no journal is kept, since a
   live tab could not be told from a crashed one. `localStorage["paged.recovery"] = "off"`, read
   through the editor's storage adapter, switches it off (`scripts/settings-inventory.json`).
2. **When a checkpoint is kept.** Only while the document has unsaved work, and only when it
   changed since the newest checkpoint: when editing pauses (3 s after an accepted operation),
   after 40 accepted operations (the client's `editMark`), when the page is hidden, and before an
   edited document is replaced (the replace guard waits up to 3 s for it before asking, since a
   load can fail or take the tab down). At most one every 15 s, except before a replace. A
   checkpoint names its source by the document identity of ADR 264 (`lib:`, `fh:`, `t:`), its
   name, where its saved version lives (a library document, a file, none), when it was opened
   and last saved, the edits since that save and its page count.
3. **When it goes.** A save that leaves the document clean purges the session (the work is in
   the library, the file or a download); another document opening purges it (the old one was
   saved or the user chose not to save it); a clean close (`dispose`) ends it. Both follow the
   save state synchronously, and a checkpoint whose export began before a purge is not written
   after it.
4. **Bounded.** A session keeps its two newest checkpoints; a checkpoint over 256 MB is not
   kept; orphaned sessions older than 14 days, beyond eight, or beyond 512 MB together are
   pruned at start, oldest first; damaged sessions are removed.
5. **Restore, Compare, Discard, Not now.** The prompt names the document and when the copy was
   kept. Compare shows the copy (time, unsaved edits, pages) against the saved version (the
   library document and when it was saved, the file, or never saved) and says what Restore will
   do. Restore asks the replace question if the open document has unsaved work, then opens the
   copy as a new document, "<name> (recovered)", tied to no file handle and to no library
   document and not taken into the library: its first save makes a new library document and a
   new file, so the saved version is never overwritten (`UXI-MUT-010`). The restored document is
   kept again by the new session before the old one is forgotten. Discard deletes the copy;
   Not now (or Escape) leaves it for the next start. Nothing touches the source.
6. **A restored document is unsaved work** until it is saved: the save state reads
   `recovered`, and the replace question and the unload guard ask, though the engine reads a
   freshly loaded document as clean.

## Consequences

- F-06's reload no longer costs unsaved work. Reopening the last saved document on start and
  Open recent stay open (they belong to the library, not to the journal).
- The journal is no save and is never shown as one: the save status mentions a checkpoint only
  as "a recovery copy … It is not a save".
- An export per checkpoint runs in the render worker; the idle trigger and the 15 s floor keep
  it out of continuous editing.
- Tests: `packages/repository/test/recovery.test.ts` (sessions, orphans, retention, purge, the
  claim), `apps/canvas/test/unit/app/recovery-start.test.ts` (the flag, the start),
  `packages/shell/test/chrome/recovery-prompt.dom.test.tsx` (Compare, Discard, Not now),
  `packages/shell/test/commands/replace-guard.test.ts` (a restored document is asked about; the
  checkpoint precedes the question), and `apps/canvas/tests/e2e/uxi-documents.spec.ts` (a reload
  with a dirty journal offers it; Restore opens the recovered model as a new document with
  nothing to undo; Discard and a save leave nothing to offer).

## Amendment (2026-12-17): the prompt counts the changes; Discard takes two steps

Amended 2026-12-17 by Direct Layout track DG (13.03), see
[ADR 1248](1248-direct-layout-decisions.md).

- The prompt says how many unsaved changes the last session ended with and the name the restored
  document opens under ("Restore as a new document · Name: Issue 04 (recovered)"). Not now reads
  "Later"; it keeps the copy for the next start as before.
- **Discard takes two explicit steps.** "Discard recovered copy… · N changes" asks first (the
  panel kit's stable confirm, Cancel focused), naming the changes it loses; only "Discard N
  changes" discards.

Tests: `packages/shell/test/chrome/recovery-prompt.dom.test.tsx` (the two steps) and
`apps/canvas/test/shell/recovery-restore.dom.test.tsx` (DL-13.03: Later, a reopened editor
restores the draft as a new document, the saved version stays in the library).

## Amendment 2 (2026-12-17): an editor whose engine stopped keeps its copy; Editing stopped names it

Amended 2026-12-17 by Direct Layout track DG (13.25), see
[ADR 1248](1248-direct-layout-decisions.md).

- **A stopped editor's close is not clean.** Disposing an editor whose engine stopped (the
  embedding host's restart, `actions.restart`) used to end its session like any close, which
  purged the one copy of its unsaved work. It now leaves the session (`RecoverySession.leave`,
  the close's `{ keep: true }`): the lock goes, the checkpoints stay, and the editor started
  again is offered them like a crashed session's. Sibling editors are untouched.
- **Editing stopped names the last confirmed copy.** The engine-failure notice shows the newest
  checkpoint the journal confirmed in this session (time and changes, `recoveryPoint`), or says
  that none could be confirmed, or that this editor keeps none; it only promises "reload to get
  it back" when a copy was confirmed. Copy report puts the failure, its time, the recovery point
  and the browser on the clipboard.

Tests: `packages/repository/test/recovery.test.ts` (leave), `packages/shell/test/state/recovery-restore.test.ts`
(a stopped editor's close keeps the seven edits for the next start) and
`packages/shell/test/chrome/engine-failure-notice.dom.test.tsx`.

## Amendment 3 (2026-12-18): the recovery point carries its revision; one rule for the close

Amended 2026-12-18 by Direct Layout track DG-3 (13.25), see
[ADR 1248](1248-direct-layout-decisions.md).

- **The confirmed copy names its revision.** A checkpoint's recovery point records the
  document's revision the copy holds (the edits since it was opened, the count the save dialogs
  use); the notice reads "Last recovery copy: {time} · revision {n} · {changes}" when the
  client counts it.
- **One rule for how an editor's session closes.** `recoveryCloseFor(client)` says it: keep the
  copies when the client's engine stopped, close cleanly otherwise. The app's dispose uses it,
  and so does a host's restart.

Test: `apps/canvas/test/embed/engine-stopped.dom.test.tsx` (two embedded editors over real
engines; the engine of one stops during a frame move after a confirmed copy of seven edits; the
notice names it and offers the host's restart; the sibling keeps running; restarted, the editor
restores the seven edits without the move).

## Amendment 4 (2026-12-29): work without a recovery copy says so; unfinished work in a context

- **No copy is no secret.** Decision 4 does not keep a copy over 256 MB, and decision 1 keeps none
  where the browser has no locks or no private file system. Neither was said. The save status's details
  now have a line while there is unsaved work ("No recovery copy: the document is too large for one."),
  worded for the changes since where an older copy exists, and the user is told once: per document for
  one that is too large or that the storage refused, per editor for a browser that lets the page keep
  none, and only when there is work to protect (`recoveryGap`). Repeated attempts say nothing more, so a
  dismissed notice stays dismissed; the next copy that is kept takes it back. An editor whose journal is
  off by its setting or its host is not missing anything and says nothing.
- **A document too large for a copy is written out again only after another edit.**
- **Leaving the page asks about work that is not in the document yet**: an edit context whose `isDirty`
  answers yes (painted pixels before Apply, a cell or web text still being typed) counts for the
  `beforeunload` question as an edited document does. A context entered and left clean does not.
- **Not covered (pictures since are, see amendment 5): that work is in no recovery copy.** A copy is the document as the engine exports it. A
  draft gets into the document only by being applied (`onWillSave`), and a checkpoint taken behind the
  user's back must not apply it: extensions ADR 1116 promises that discarding a draft leaves a document
  that never had it. A cell or web text still being typed is not in what the modules write before a save
  either. To protect both, a context has to be able to hand out its draft without applying it and to take
  it back after a restart, which is an addition to the extension contract, and the journal has to keep it
  beside the document's copy.

Tests: `packages/shell/test/state/recovery-restore.test.ts`,
`packages/shell/test/chrome/save-status.dom.test.tsx`,
`apps/canvas/test/unit/app/recovery-start.test.ts` and
`apps/canvas/test/shell/unsaved-changes-guard.dom.test.tsx`.

## Amendment 5 (2026-12-29): a picture edited and not applied is in the recovery copy

Amendment 4 left a context's draft out: taking it needs a context that hands out its draft without
applying it and takes it back. Built-in modules are part of the core (PM-0017), so they need no
addition to the extension contract for that.

- **A context may keep a copy of its draft**: `withDraftCopy` in `platform/shared/helpers`
  (`draft-copy.ts`) puts `revision`, `take`, `restore` and `onDidChange` on its contribution under a
  symbol. The contract and plugin-sdk do not know it, so an extension's draft is still in no copy.
- **The journal keeps it beside the document's copy** (`<seq>.draft`), never in it: the promise of
  extensions ADR 1116 holds, a document whose draft was discarded never had it. An edit to a draft
  counts as an accepted operation for when a copy is made, and one is made also when the document
  itself has nothing to save. Applied, the next copy holds the document alone; given up over a saved
  document, the copy goes.
- **A restore** opens the document, enters the context on the same item and gives the draft back,
  still to be applied. When the module cannot take it, the document opens, the user is told, and the
  old copy stays for the next start.
- **Too large together** (decision 4's limit): the document is kept alone and the save status says
  that the edits not applied yet have no copy.
- The image editor does this with the layers it would store on Apply. While the contents of a smart
  object are open the copy before stays. A cell or web text still being typed is not covered.

Tests: `packages/repository/test/recovery.test.ts`, `packages/shell/test/state/recovery-draft.test.ts`,
`apps/canvas/test/shell/recovery-draft.dom.test.tsx`, `platform/shared/helpers/test/draft-copy.test.ts`
and `modules/image/glue/test/persist.spec.ts`.
