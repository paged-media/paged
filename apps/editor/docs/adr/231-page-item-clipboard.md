# ADR 231 — The page-item clipboard: Cut, Copy, Paste, Paste in place, Duplicate

- **Status:** Accepted 2026-10-19. Amended 2026-12-17 by [ADR 1250](1250-multi-document-editing.md):
  pasting between open documents (see the last amendment).
- **Scope:** `apps/canvas/src/clipboard-commands.ts`, `apps/canvas/src/main.tsx` (registration),
  `apps/canvas/tests/headless/harness.ts`; engine ADR 193 (the snippet).

## Context

Page items had no Cut, Copy, Paste or Duplicate (SH-201, UX audit F-28); only text ranges and
sheet cells did. InDesign's Edit menu has Cut, Copy, Paste, Paste in Place, Duplicate (⌥⇧⌘D).

## Decision

1. **Commands** `paged.edit.cut`, `.copy`, `.paste`, `.pasteInPlace`, `.duplicate`, in the Edit
   menu between Redo and Select all, bound to InDesign's chords on both platforms
   (Cmd/Ctrl+X/C/V, +Alt+Shift+V, +Alt+Shift+D). They apply at the object level only
   (`objectVerbApplies`): with a text caret the keys stay the story's (`useTextEditing`), inside
   an edit context the context's.
2. **The internal format is the engine's snippet** (ADR 193), held by the editor. The system
   clipboard gets `text/plain` (the copied frames' text) and `text/html` carrying a marker of
   the copy and, up to 512 KB, the snippet itself (so another tab can paste it). Writing is best
   effort; the internal copy stands either way.
3. **Paste pastes the newest content.** It reads the system clipboard where the browser allows:
   our marker means our copy; any other text becomes a new text frame (240 × 120 pt) at the view
   centre, one undo step; when the browser refuses the read, our copy. Paste centres the copy on
   the view (InDesign's Paste); Paste in Place keeps its position on the page; both target the
   page in view and select the copies. Cut is Copy, then Object ▸ Delete.
4. **Duplicate** is `duplicateElements` with InDesign's default step, 1p0 (12 pt) right and down,
   directly above each source, selected, one undo step.
5. **Several documents.** The editor holds one document at a time, so "between two open
   documents" is copy, open the other, paste — which works, the snippet carrying the styles and
   swatches the target lacks.

## Amendment (2026-10-28): vectors

ADR 289 adds the vector forms: Copy also writes the selection as `image/svg+xml` (and, with no
frame text, as the `text/plain` form); Paste of an SVG document from elsewhere imports it as
native page items, one undo step. Decisions 2 and 3 above stand for everything else.

## Amendment (2026-11-13): the verbs run in order (UXI-CLP-001 to 005)

Task DF9 of [`interaction-plan.md`](../../../../docs/archive/editor/interaction-plan.md) held the clipboard to the interaction
specification's §16.2.

1. **One verb after the other.** A copy takes three round trips before its clip exists (the
   snippet, the items' geometry, the SVG form of ADR 289). Cmd+C then Cmd+V typed quickly started
   the paste while the copy was still in flight; the paste's read of the system clipboard is
   refused at once in a page without clipboard permission, so under load it found no clip and
   pasted nothing (SH-201 saw 7 items instead of 8, on main and on the program's first commit
   alike: a race since ADR 289, not a regression of one commit). Cut, Copy, Paste, Paste in place
   and Duplicate now run in the order they were given, per editor (`inClipboardOrder`); a failed
   verb does not stop the next.
2. **What holds, and is tested** (`UXI-T65`, `apps/canvas/tests/e2e/uxi-clipboard.spec.ts`):
   several native objects paste as what they are, their spacing kept, one undo step; Paste in
   place keeps each item's position (it is no offset paste); Cut is one undo step and its items
   are on the clipboard; with a text caret object paste does not apply (the story owns the keys),
   and inside an edit context the context does — a paste into another document or context is
   checked again there, and the engine refuses a write the session may not make.
3. **Results are brief** ([ADR 1219](1219-operation-feedback.md)): a refusal is a toast saying
   nothing changed, no longer a Problems row; a pasted SVG's losses go to the compatibility report
   ([ADR 1222](1222-compatibility-report.md)).

## Amendment (2026-12-17): pasting between open documents (ADR 1250)

Decision 5 assumed one document at a time. The editor will hold several
([ADR 1248](1248-direct-layout-decisions.md), DL-D2; [ADR 1250](1250-multi-document-editing.md)):

1. **One path.** Copy in one open document and Paste in another goes through this record's snippet
   path. `exportElements` is addressed to the source, `pasteElements` to the target. The paste is
   one undo step in the target, and the target's definitions win. The page-item clipboard stays
   the page's.
2. **The bytes come along inside the engine.** A snippet does not carry the bytes its source holds
   for the items: a plugin frame's container parts, or the pictures held by link. When the source
   document is open in the same engine, the paste names it (`PasteElements.from`, protocol 93),
   and the engine copies those bytes into the target. A copy from another tab or from a closed
   document pastes as decision 2 says.
3. **Cut stays two steps.** A Cut in one document and a Paste in another are one undo step in
   each document's history, never one step that spans two documents.

`apps/canvas/tests/headless/multi-document.test.ts` pins point 1 on today's engine: two documents
in one engine instance, a copy in one pasted into the other, undone there alone.

## Amendment (2026-12-29): a picture from elsewhere, and which copy is the newest

Decision 3 says that Paste pastes the newest content. Three cases did not.

1. **A picture is placed.** A screenshot, or a picture copied in a browser, is on the clipboard as
   `image/png`, which ADR 289 names as readable. Paste gives it to Place (`placeImage`), its middle at
   the centre of the view, one undo step; Paste in place too, since it has no place on a page. It is
   read only where there is no text and no drawing: a spreadsheet's cells come with a picture of
   themselves.
2. **An older copy of ours is never the fallback.** Where the clipboard holds something the editor
   cannot paste, the paste says so. That includes a clipboard on which the text of our copy is gone.
   Our copy is still pasted when the browser refuses the read, and when the clipboard is empty and our
   copy never put text on it.
3. **A copy the browser would not write is the newest one** (decision 2: it stands either way), as long
   as nothing else can have been copied: until this page writes another copy or its window loses the
   focus (`clipboardChanges`, `clipboard-order.ts`). After that the clipboard's content is as likely the
   newer one, and is pasted.

**Cut deletes what it copied**, not what is selected when the copy is done. What the user selected
meanwhile stays selected.

Held by `apps/canvas/tests/headless/commands-clipboard.test.ts` and
`apps/canvas/test/unit/commands/vector-clipboard.test.ts`.
