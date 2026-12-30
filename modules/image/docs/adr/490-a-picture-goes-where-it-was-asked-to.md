# ADR 490 — A picture goes where it was asked to, and New image…

- **Status:** Accepted 2026-12-23; amended 2026-12-30 (Place).
- **Scope:** `glue/src/open-picture.ts` (the raster importer's work), `glue/src/session.ts`
  (`importBytes`, `placeInto`), `glue/src/new-image.ts`, `panels/sections/new-image-dialog.tsx`;
  `ImportRequest.intent` / `target` in the extension contract; Place and Open in the editor
  ([editor ADR 262](../../../../apps/editor/docs/adr/262-a-file-opened-with-nothing-open-becomes-a-document.md),
  amendment of the same day). `glue/src/mode-verbs.ts` holds the depth and colour mode verbs, moved
  out of `session.ts` unchanged.

## Context

The importer guessed from the selection: one empty frame selected received the file, one that held
a picture only previewed it, and with nothing selected the file went into the panel alone. All
three were reported as imported. So "Replace" with a Photoshop file replaced nothing, and a document
that refused the write left an empty frame behind. There was also no way to begin an image without a
file.

## Decision

1. **The caller says what was asked.** With an `intent`, the file is opened unbound, whatever is
   selected, and then committed into the `target`, or into a new frame centred on the page in view at
   the picture's printed size, at most 80 % of the page.
2. **Resolving means it is in the document.** The commit is one batch: the picture and its layers'
   marker, or neither. When it is refused, the import rejects with the reason, a frame made for it is
   deleted, a `target` holds what it held, and the image stays open in the session.
3. **Without an intent nothing changes**: scripts and older hosts get the behaviour they had.
4. **New image…** makes a one-colour PNG and takes the path of a file: opened, converted to its
   colour mode and depth, placed in a frame of its own, entered for editing. Its only layer is an
   unlocked pixel layer. It is an item on the page, so its menu row is Insert ▸ Documents and embeds.
   At most 30,000 px on a side and 100 megapixels.

## Consequences

- A picture placed without a target is two undo steps: the frame, and the picture in it.
- A colour mode or depth other than 8-bit RGB is a step in the new image's own history.

## Amendment — 2026-12-30

The editor's Place no longer comes here ([engine ADR 1537](../../../../engine/core/docs/adr/1537-a-picture-is-known-by-its-content-from-one-table.md)):
it puts the picture's own bytes into the frame, a Photoshop file too, in one undo step. Its layers are
read from those bytes when the picture is entered. The `place` and `replace` intents serve New image…
and plug-ins. The importer's formats are the engine's pixel formats, and an EPS for its preview.
