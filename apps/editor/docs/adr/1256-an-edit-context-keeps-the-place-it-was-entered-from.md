# ADR 1256 — An edit context keeps the place it was entered from, holds a draft and says what leaving does

- **Status:** Accepted 2026-12-18. Implements MC-d of
  [`direct-layout-plan.md`](../direct-layout-plan.md) (§3 "Module draft contract"; contract
  batch C3, extensions ADR 1116). Amends ADRs [023](023-shared-panels-binding-providers.md),
  [024](024-context-sensitivity-is-a-core-concept.md),
  [1214](1214-one-way-out-of-a-context.md) and [1215](1215-frame-content-edit.md).
- **Scope:** `packages/shell/src/state/edit-context-store.ts` (the draft's apply, `applying`,
  `lastExit`, entry options), `state/context-exit.ts` (the draft's question),
  `state/edit-context-controller.tsx` (inspect-first entry, the context's panels, the entry
  kept and put back), `state/context-entry-state.ts`, `state/context-exit-hint.ts`,
  `state/owner-absent.ts`, `state/use-edit-context-entry.tsx`;
  `chrome/ContextExitPrompt.tsx`, `chrome/EditContextBreadcrumb.tsx` (Return to layout, the exit
  hint), `chrome/FrameLevelControl.tsx` (what each level changes, the original link);
  `layout/direct/tab-snapshot.ts`, `layout/direct/panel-home.ts`, `layout/direct/
  direct-layout-state.tsx` and `cockpit/cockpit-state-context.tsx` (`tabSnapshot`,
  `restoreTabs`); panel-kit's `MenuButton`. Brief: ch02 "Edit the contents of a frame"; 07.08,
  09.37, 09.47, 13.13, R08.

## Context

Entering a frame's content changed the editor around the user and leaving did not change it
back. The context armed its first tool, opened its panels in whatever group the host guessed and
left them there, and a zoom into the content stayed after Escape. A module whose work is a draft
(paged.image's pixels) had no way to fail an apply: leaving committed and left whatever the
commit said. The question before a document switch named the context but not what would be
lost. And a frame whose content belongs to a module that is not loaded did nothing on a
double-click and said nothing.

## Decision

1. **Inspect first.** Entering arms nothing unless the context declares `entryMode: "tool"` or
   the entry names a tool of its set (`enterEditContext(type, id, { tool })`). The tool in hand
   stays; the leave-by-tool rule still fires on a change away from it, and the context's tool is
   put down on the way out as before.
2. **The place a context was entered from is kept** (`ContextEntryState`): the selection, the
   exact camera (`peekCamera`) and what the docks showed (`TabSnapshot`, Direct Layout only).
   Each departure says which frames left and why (`lastExit`: `seq`, frames top first, cause:
   an exit reason, `module` for the module's own exit, `document` for the document's going).
   The controller puts back the outermost leaving frame's entry:
   - the docks on every way out but a document's going: the temporary tabs opened since entry
     close, each group shows its tab again, a tab the user pinned meanwhile stays;
   - the camera and the selection only when the user went BACK (Escape, the breadcrumb, the
     module's own exit), never when they went elsewhere (a press outside, another tool, another
     selection).
   Leaving an inner context returns into the outer one as it was when the inner one opened.
3. **A context's panels open at their homes.** Its `panelIds` and the panels whose `contexts`
   name its type, by ascending `priority`. A panel the user has is shown where it is (one tab
   per panel); otherwise it opens in the group it was closed from, else as a temporary tab in
   its home's group (`pages` → Pages, `structure` → Layers, `styles` → Styles, `properties` →
   Paragraph, `paint` → Swatches, `output` → the right dock); `minWidth` widens its dock.
4. **A draft is applied before it leaves** (extensions ADR 1116). The store keeps the frame on
   the stack while `onApply` runs (`applying`, which the trail shows as "Applying changes…") and
   leaves only when it answers ok; a failed apply keeps the frame and reports once through the
   operation feedback (a recoverable failure, the document unchanged, the module's reason).
   The question about a draft reads "Apply to document", "Save a copy…", "Discard N
   adjustments", "Keep editing", and lists "Unfinished adjustments". Keep editing (and Escape in
   the question) changes nothing: the context, its draft and the camera stay, and a document
   switch that asked is refused before the replace question.
5. **The trail says what leaving does**: "Nothing to apply", "Leaving applies 2 changes",
   "Leaving asks what to keep", "Applying changes…", for a draft always and for any other
   context while it holds work; and it offers **Return to layout**, which leaves every level
   through the breadcrumb's exit.
6. **The frame levels say what they change**: Frame (page position, size and stroke), Content
   (scale and crop inside the frame), Edit image (pixels, masks and adjustment layers; for a
   module's content, the content inside the frame); a picture frame names its original link.
7. **Owner absent.** A double-click on a frame whose module metadata (`x-paged:<module id>`)
   no registered context, object type or command answers says which module is missing, what
   cannot be edited and what still works, and changes nothing: the metadata and the content
   stay in the document and are saved as they are.
8. **Row menus are one widget**: panel-kit's `MenuButton` (WAI-ARIA menu button). Brush
   Presets' row menu is the first to use it.

## Consequences

- The cockpit binds no `tabSnapshot`, so outside Direct Layout only the camera and the
  selection are put back.
- A module's draft that changes without a history notification is not seen by the trail until
  the next render; `onDidChangeHistory` is the module's way to say its work changed.
- A module section in a host panel (the Word story map in Stories, 26.06) waits for the panel
  slots of ADR 023; nothing in this record provides it.
