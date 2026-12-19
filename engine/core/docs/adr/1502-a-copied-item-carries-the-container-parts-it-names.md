# ADR 1502 — A copied item carries the container parts it names

- **Status:** Accepted 2026-12-19. Carries out decision 7 of
  [editor ADR 1250](../../../../apps/editor/docs/adr/1250-multi-document-editing.md) in place of
  the `PasteElements.from` that record names. Extends ADR 193 (the snippet). No protocol number:
  the snippet's JSON gains one optional member.
- **Scope:** `paged-scene` (`ItemSnippet.parts`, `SnippetPart`), `paged-canvas`
  (`model/snippet_parts.rs`: what a copy takes along, and what a paste puts into the container),
  `paged-mutate` (a pasted medium's path is checked against the snippet's parts), `paged-store`
  (`content_name`).

## Context

`ExportElements` answers a snippet: the items whole, the resources they name, and a copy of each
story. `PasteElements` puts it into a document, the target's definitions winning. What an item
only names was not in it. A frame's medium (a movie, a sound) is a file in the container,
`paged/core/media/…`; a module keeps the source of its frame in its own folder,
`paged/<module>/…` (a picture session's layers, a web frame's HTML, a chart's data). A paste into
the same document found them. One into another document got a frame that shows its last picture
and cannot be edited, or a movie without its file.

ADR 1250 wanted the paste to name the open document it came from (`from`), and the engine to copy
the parts inside the instance. Building it showed three things against that:

- The source may be closed, edited or undone between the copy and the paste. ADR 231 promises
  that a copy outlives its document and holds what was copied, not what is there now.
- A paste from another window, from the command line or by a script has no open source. It needs
  the parts in the snippet, so both ways would have to exist.
- Which parts belong to a frame is not known to the engine from its own model, whichever way they
  travel. That is the real work, and it is the same for both.

## Decision

1. **The snippet carries the parts.** `ItemSnippet.parts` is a list of `{ path, bytes }`, the bytes
   in base64. It is absent when there are none, so a snippet of plain items is as it was. An
   engine that does not know the member leaves it aside.
2. **A part goes with an item that names it.**
   - The medium of a copied frame names its file.
   - A string anywhere in a copied item's `x-paged:<module>` label names a part of
     `paged/<module>/` when it is the part's path, in that folder or in full, or when it is the
     part's file name without its extension and a content hash (hexadecimal, eight digits or
     more). That is how the built-in modules name a frame's source, so none of them changes.
   - A JSON part named so may name further ones of its folder by the same rule, up to 4 MB of
     JSON read for it.
   - A part nothing names this way belongs to the document (a sheet's workbook, a data source's
     definitions, a web frame's shared resources) and stays behind.
3. **A copy carries at most 64 MB of parts.** It is a string that crosses to the clipboard and
   back. A part that does not fit is listed without bytes.
4. **A paste adds and never replaces.** A part whose path is free, or is held with the same bytes,
   keeps it. One whose path is held with other bytes goes under a name its content gives it, in
   the same folder, and the pasted item's label (or its medium) names that one.
5. **A paste takes only what its own items name,** by the same rule, at a plain path inside
   `paged/<module>/` or `paged/core/media/`. A clipboard is text from anywhere: it cannot write
   `paged/core/model/…`, or a part no pasted item asks for.
6. **The parts are no part of the undo step.** An undo takes the items away and leaves the parts, as
   it does for a module that writes one. A redo finds them.

## Consequences

- Copy and paste between two open documents, two windows, and the surfaces that reach
  `exportElements` and `pasteElements` (the client, the CLI, scripts) are one path. None of them
  passes anything new.
- A module that names a part of its frame some other way (an index kept in a part of its own, a
  name that is neither a path nor a hash) does not get it carried. Its frame names it in the label.
- What a module keeps once per document does not travel: a sheet frame pasted into another
  document shows its picture and names a workbook that is not there; a web frame's linked files
  (`paged/web/resources/…`) are the target's. The module says so when the frame is opened. Carrying
  them means merging two workbooks or two resource folders, which is the module's decision.
- A picture the source document holds only as a link is a link in the target as well.
- `tests/it/snippet_parts.rs` pins it: a module's record and the buffers it names arrive, the
  target's own part of that path stays and the copy names the renamed one, a movie's file arrives, a
  snippet cannot write a path its items do not name, and the undo history keeps no second copy of
  the bytes.
