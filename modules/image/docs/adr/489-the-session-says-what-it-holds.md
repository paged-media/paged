# ADR 489 — What the session says about an image is what it holds

- **Status:** Accepted 2026-12-23.
- **Scope:** `glue/src/revisions.ts` (the identities), `glue/src/file-output.ts` (every file the
  editor hands out, moved out of `session.ts`), `glue/src/session.ts`;
  `image-engine/src/layers/history.rs` (`HistoryMark`), `image-js/src/wasm/document_doors.rs`,
  `image-engine/src/readouts.rs` (`read_ppi` of a PSD); and `ImageResources::set_ppi` in the engine
  crate `paged-psd`. Builds on [ADR 458](458-psd-preservation.md) (preservation) and
  [ADR 463](463-one-undo-list.md) (one undo list).

## Context

The session counted **pixel** edits and used the count for four questions: is there something to
save, may the PSD be written back byte for byte, is the preview copy current, are the staged bytes
current. Several answers were wrong:

- A renamed or locked layer, a link, a path or a new resolution changes no pixel, so it was not
  saved, and the PSD export handed back the original file without it.
- "New adjustment layer" put the panel's values into a layer and left them in the panel, so the
  picture and every export had them twice. Selecting an adjustment layer did the same.
- The save-back handed over bytes staged before a later change.
- Cancel in a filter dialog undid the preview step. An undo leaves that step on the redo list, the
  steps that were there gone, and the image marked as edited.
- The PSD section of the panel edited the retained file's records, the Layers panel the stack. The
  first export from the stack dropped the edits of the other.

## Decision

1. **An edit has a kind and gets a number that is never used again.** `pixels`, `structure` (a
   name, a lock, a link, a path; no pixel) and `document` (guides, notes, resolution). Equal
   numbers mean equal content, which a counter that is set back cannot promise. The image is
   unsaved while its `document` number is not the one the last commit read.
2. **A PSD is written back byte for byte only when no layer edit of either kind was made.** With
   one, the stack is written as the file's layers. When that is refused and no pixel changed,
   nothing is exported and the reason is shown: flattening the file for a renamed layer would lose
   every layer, and the name.
3. **An adjustment is pending or in a layer, never both.** A new adjustment layer takes the values
   out of the panel; undoing it puts them back. A chain shown because its layer is selected is not
   pending.
4. **Staged bytes carry a key** of everything they were made from: the image, the selection, the
   pending adjustment, the resolution, the profile. When it no longer matches they are dropped.
5. **Cancel restores, it does not undo.** The dialog marks the stack before its first preview:
   layers, selection, undo and redo lists. Cancel puts the mark back, and the numbers of decision 1
   with it. If the preview was saved in between, the image is then unsaved, which is right.
6. **Layers have one owner.** When the stack was opened from the PSD's layers, the PSD section
   shows and edits the stack. Only when the layered open was declined does it edit the retained
   records.
7. **An export never changes the retained PSD.** A layered or a flattened save writes into a copy.

A selection is an undo step (ADR 470) but no edit: selecting does not make the image unsaved.

## Consequences

- The PSD's resolution (image resource 1005) is read on open and written when it was changed, and a
  committed picture declares its resolution.
- An export of an edited PSD serialises and parses it once more, for the copy.
- Undoing every edit does not bring back the byte-for-byte export; cancelling a dialog does.
- A mark holds on to the marked pixels while a filter dialog is open: at most one more copy of the
  layer the filter runs on.
- The image wasm passed its 9 MiB ceiling with ADR 488 (9,453,675 bytes); the manifest's
  `maxBytes` is 10 MiB. The application budget (100 MB) is unchanged.
