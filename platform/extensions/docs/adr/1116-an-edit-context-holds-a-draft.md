# ADR 1116 — An edit context holds a draft, starts in inspection and names its panels' homes

- **Status:** Accepted 2026-12-18. Contract batch C3 of the editor's
  [`direct-layout-plan.md`](../../../../apps/editor/docs/direct-layout-plan.md) (§3 "Module draft
  contract"; track MC-d). Extends [ADR 1106](1106-an-edit-context-says-how-it-is-left.md); the editor's
  side is editor ADR 1256.
- **Scope:** `packages/plugin-api/src/edit-context.ts` (the edit-context types, moved out of
  `host.ts`: `onApply`, `onSaveCopy`, `pendingWork`, `entryMode`, `exitPolicy: "draft"`),
  `context-exit.ts` (`EditContextCommitResult`, `EditContextPendingWork`,
  `EditContextEntryMode`, `EnterEditContextOptions`), `editor.ts` (`PanelContribution.contexts`,
  `home`, `priority`, `minWidth`; `PanelHome`), `host.ts` (`shell.enterEditContext`'s
  `options`); `packages/plugin-sdk/src/edit-context-features.ts` (the host's feature flags,
  moved out of `host-impl.ts`). plugin-sdk and plugin-api move to 0.74.3-canary.171,
  `API_VERSION` to 0.2.615.

## Context

ADR 1106 gave a context one way out and three policies. Three things were still missing for a
module whose work is not the document's until the user says so (an image's pixels, a draft of a
chart):

- Leaving could only commit or discard. A commit that fails (the frame is on a locked layer, the
  composite is too large for the host's lane) had nowhere to go: `onCommit` returned nothing, the
  context left, and the module's status line was the only place the reason went.
- Entering a context armed its first tool (`toolIds[0]`). paged.draw armed Add Anchor, so the
  first click on a path added a point; paged.image armed the brush, so the first click on a
  picture painted. The Direct Layout brief (09.37, 09.47) asks for inspection first.
- A panel that belongs to a context (Brush Presets while an image is open) could only be named
  in the context's `panelIds`. Where it opened was the host's guess, and a module that wanted it
  beside the host's Swatches had no way to say so without naming the host's panel ids, which
  ADR 023 keeps out of plugin code.

## Decision

1. **`exitPolicy: "draft"`.** A context's work is a draft the module applies on request:
   `onApply(): Promise<{ ok: boolean; reason?: string }>`. The host applies a dirty draft
   before it leaves (every way out but Escape and a document switch, which ask), with the
   context still on the stack, and leaves only once the answer is ok. A failed apply keeps the
   context, its draft and the frame's original as they were, and the host says the reason once.
   `onCommit` keeps its `void` shape: widening it to a promise would break every context that
   returns the result of an expression today, so the draft's apply is its own member. A host
   that does not apply drafts reads the policy it knows (`supports("editContext.draft@1")` says
   whether this one does); a module should declare `commit-if-safe` there.
2. **The question about a draft** offers Apply to document, Save a copy (`onSaveCopy`, where the
   module can make one: it answers like `onApply`, and leaving after a copy discards the draft),
   Discard and Keep editing. `pendingWork(): readonly { label; value? }[]` lists the module's
   unfinished adjustments ("Exposure · +0.3 EV"); the host shows them in the question and counts
   them in the trail ("Leaving applies 2 changes").
3. **Inspect first.** `entryMode?: "inspect" | "tool"`, default `"inspect"`: entering arms none
   of the context's tools. A context entered to type in it (paged.doc's Word story) declares
   `"tool"`, and its first tool is armed as before. `shell.enterEditContext(type, id, { tool })`
   arms a tool of the context's set by name ("paint on this image"). Probe:
   `editContext.entryMode@1`.
4. **A panel names the contexts it serves and the role of its home.**
   `PanelContribution.contexts` (the context types it opens with, by ascending `priority`, the
   last raised), `home` (`"pages" | "structure" | "styles" | "properties" | "paint" |
   "output"`: the host maps the role to a group of its own arrangement) and `minWidth` (the dock
   is widened to show it). `aliases` (MC-c) is reused for renamed panels. The host owns the
   slots; the bundle never names a host panel.
5. The edit-context types move to `edit-context.ts` and the SDK's edit-context feature flags to
   `edit-context-features.ts`; `host.ts` and `host-impl.ts` re-export and shrink (the source-size
   ratchet).

## Consequences

- paged.image declares `"draft"` where the host applies drafts: its journal since the last apply
  is the pending work, its commit is the apply, Save a copy writes a PNG through
  `shell.saveFile`, and Discard takes the frame's picture in again (image ADR 462, amended).
  paged.draw and paged.image start in inspection; paged.doc declares `entryMode: "tool"`.
- A door for a module to add a section to a host panel (the Word story map in the host's
  Stories panel) is not part of this batch: it needs the panel slots of ADR 023's second
  primitive, which are not built. It is left for the batch that builds them.
- The contract grows by members only; a bundle that sets none of them behaves as before, except
  that entering its context no longer arms its first tool unless it says `entryMode: "tool"`.
