# ADR 462 — Raster sessions persist in container parts and bake into the frame

- **Status:** Accepted, 2026-10-04. Supersedes [ADR 460](460-document-is-not-the-store.md).
- **Scope:** `glue/src/session.ts`, `glue/src/session-store.ts`, `image-engine/src/layers_persist.rs`, `image-engine/src/saveback.rs`

## Context

ADR 460 kept every edit in the session: layers, masks and adjustment layers lived in the
wasm module's memory and left only through save-back to a file. Closing the document lost
them, and the page kept showing the original placed image unless a preview layer was up.

Three host doors made a different decision possible: the per-plugin `.paged` container
parts door (`host.parts`), the `replaceImageBytes` mutation (one undoable step that replaces
a frame's placed image with inline bytes) and plugin metadata on the frame.

## Decision

A session is COMMITTED to the document in two steps, in this order:

1. The layer stack is written into the plugin's parts: a manifest and the buffers it refers
   to, each stored once under its SHA-256 (`px/<sha>.bin`), and one record per revision
   (`f/<frame>/r<n>.json`) naming the manifest, the buffers and the hash of the baked image.
2. One batch mutation replaces the frame's placed image with a PNG of the stack's composite
   and sets the frame's marker to `{v: 2, data: {owns: "pixels", rev, record, baked}}`.

Reopening a frame restores the recorded layers when, and only when, the frame's placed bytes
hash to the marker's `baked`; otherwise the image was changed outside the plugin and opens as
one layer, with the reason stated.

## Evidence

- `glue/src/session.ts:2363-2438` — `commitToDocument`: parts first, then the batch
- `glue/src/session.ts:2409` — the frame's image is replaced in the same batch as the marker
- `glue/src/session.ts:982-1013` — reopen: the hash check, then `layersImport`
- `glue/src/session-store.ts:56-85` — content-addressed buffers and the revision record
- `glue/src/session-store.ts:90-119` — every buffer verified against its hash on read
- `image-engine/src/layers_persist.rs:120-186` — the stack as a manifest plus buffers
- `image-engine/src/layers_persist.rs:190-323` — the inverse, refusing damaged input
- `glue/src/session.ts` (`MAX_BAKED_BYTES`) — the bake is capped at 8 MB only on the JSON lane
- `glue/src/session.ts` (`commitToDocument`) and `glue/src/activate.ts` (`onWillSave`) — the binary
  mutation lane, part deletion and the will-save hook (until B3b these went through a probing
  module; see `docs/archive/migration/seams.md` at the repository root)

## Alternatives considered

Keeping ADR 460 and offering only file save-back: rejected because a document that loses
its layers on close is not an editor. Storing the layers as a layered PSD part: the PSD
writer refuses adjustment layers (`image-engine/src/saveback.rs:971`), and the plugin's own
manifest round-trips every layer kind byte for byte.

## Consequences

The frame's placed image is a normal image after a commit: the page renders, prints and
exports without this plugin, and an IDML export carries the baked pixels, not the layers.
Parts are never overwritten, so the document's undo can only land on a marker whose revision
exists. Unchanged layers are stored once across revisions.

A commit happens on the "Commit image edits to the document" command, when the image's
edit context is left or committed, when a frame with uncommitted edits is deselected, and,
on a host that announces saves (`document.onWillSave@1`), before the document is saved.

Where the host has the binary mutation lane (`document.mutateBinary@1`) the composite PNG
crosses as bytes, so it has no size cap; without it the bake is capped at 8 MB. After each
commit the frame's revisions older than the last eight, and the layer data only they named,
are deleted (`host.parts.delete`; `glue/src/session-store.ts`, `collectGarbage`). The
collection is awaited inside the commit, so it never overlaps the next commit's writes,
which store buffers before the record that names them.

## Amendment 2026-12-18 — the session is a draft the host applies

Where the host applies drafts (`editContext.draft@1`, extensions ADR 1116), the rasterImage
context declares `exitPolicy: "draft"`: the host calls `commitToDocument` through `onApply`
before the context leaves, and a commit that fails keeps the context, the session and the
frame's placed picture as they were, with the session's status as the reason. Leaving no longer
commits on its own there. The journal steps since the last commit are the context's pending
work; Save a copy writes the composite as a PNG through `shell.saveFile`; Discard takes the
frame's picture in again. Entering arms no tool (inspect first). A host without drafts keeps
`commit-if-safe`, and leaving commits as before. The context moved to `glue/src/raster-context.ts`.

## Amendment 2026-12-22 — taking a picture in writes nothing

Taking a frame's picture in (the frame's "Edit image" level, "Adjust image", the panel's Use
selected frame) no longer writes the `{v: 1, data: {owns: "pixels"}}` marker. That write was
a document mutation, so entering the image's context left the document reading "Unsaved
changes" with an undo step the person never made, and a Discard left the marker behind. The
frame gets its marker only with applied pixels, in the commit's batch (`v: 2`, above). The
host's "Edit image" level enters the context by type and needs no marker; a double-click
enters it on a frame whose pixels were applied. A `v: 1` marker an older session wrote is
still read and still claims its frame.

## Amendment 2026-12-23 — revisions are not collected by age

[ADR 491](491-a-revision-stays-while-something-names-it.md) replaces the last eight revisions with a
rule: a revision an item names stays, and one only undo reaches stays within a byte budget. A
record's name carries a hash of its content.

## Related

- [ADR 460](460-document-is-not-the-store.md) — superseded
- [ADR 459](459-scene-layer-image-and-tiles.md) — the in-frame preview layer, unchanged
- [ADR 463](463-one-undo-list.md) — what undo covers before and after a commit
- [ADR 458](458-psd-preservation.md) — the layered PSD save sits beside the preservation writer
