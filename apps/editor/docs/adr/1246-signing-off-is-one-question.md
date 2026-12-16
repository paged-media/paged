# ADR 1246 — Signing off is one question: the contract panel and a plug-in ask it the same way

- **Status:** Accepted 2026-12-16.
- **Scope:** `apps/canvas/src/contract/sign-off.ts`, `sign-off-state.ts`, `sign-off-dialog.tsx`,
  `sign-off-form.tsx`, `model.ts`
  (`secondPerson`, `signatures`), `actions.ts`, the contract panel, `src/host-prompts.tsx`
  (the plug-ins' questions, mounted once). Amends
  [ADR 1236](1236-the-publication-contract.md) (decision 4, approval). The rule is engine
  [ADR 1388](../../../../engine/core/docs/adr/1388-a-sign-off-is-an-engine-operation.md), the door
  extensions
  [ADR 1114](../../../../platform/extensions/docs/adr/1114-a-plug-in-asks-for-a-sign-off.md).

## Decision

1. **Approving opens a dialog.** The contract panel's Approve and `host.publication.signOff` both
   call `askSignOff`: the person gives their name, a note and the release's name. It names the
   plug-in when one asks, says who has signed where the contract wants two people, and lists the
   errors the contract says nothing about. Cancel, Escape and the backdrop sign nothing.
2. **What blocks is said before the question.** The panel's assessment (which counts the data's
   issues and the template's fields), or the engine's check where no panel is up.
3. **The engine signs** (`paged.signOff`); the editor keeps the approved state as the checkpoint
   "Approved", as before.
4. **An approved document is released.** Where the editor keeps a library, the document is
   committed, approval and all, and that commit is released under the name given
   ([ADR 225](225-the-local-library.md)). A release that cannot be made (the name is taken) is
   reported; the approval stands.
5. **Any other status clears the signatures**, and so does asking for two people or for one.

## Consequences

- The panel's "Your name" field names who asks for a review or for changes; the dialog asks its
  own.
- The signing and the dialog's form load with the first sign-off, and the contract panel when it is
  first shown; the editor's start holds only the question waiting for its answer
  (`sign-off-state.ts`).
- The data workspace's Publish step signs off from there
  ([ADR 1245](1245-the-data-workspace.md)).
