# ADR 1330 — Links are read from disk when a document draws

- **Status:** Accepted 2026-12-07.
- **Scope:** `paged-renderer` (`asset::AssetSource`, `BytesResolver::source`; an embedded EPS
  drawn from its PostScript), `paged-canvas` (`CanvasOptions::asset_source`,
  `CanvasModel::reload_links`, a relink's picture size from the source), `paged-canvas-wasm`
  (`WorkerCore::asset_source`), `paged-host` (`assets`: `HostAssets`, `LinkCache`; `link`: the
  link rule's path maps and `Links/` folder; `links`: the report, relink, update, embed;
  `DocSession::open` gives every document its source), `paged-host-api` (`LinkInfo`,
  `LinkStatus`; `OpenOptions.linkFolders`, `linkMap`; `DocumentHost::links`, `relink`,
  `update_link`, `embed_link`), `paged-script` (`paged.documentLinks`, `relinkLink`,
  `updateLink`, `embedLink`; the object model's `doc.links`), `paged-cli` (`paged links list`,
  `relink`, `embed`; `--link-folder`, `--link-map`; `paged serve`'s `reports`), plugin-sdk's
  `host.model` (`document.links`). Phase 3A, core track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md); extends the one link
  rule of [ADR 1317](1317-paged-host-the-application-host-every-surface-uses.md) §5.

## Context

A document that names its pictures by link drew them only when it carried their bytes. The
canvas installed a font resolver and nothing else, so a linked picture rendered as the
missing-picture placeholder in every headless surface (`paged render`, `paged export`, the
servers, scripts); only the standalone `paged-inspect` read linked files, from its own
`--links-dir`. `paged script` worked around it by embedding every link a run left, and `paged
package` resolved links beside the document with a rule of its own reach. A server built on
InDesign's model of a document — templates that link their pictures, folders of pictures
replaced between jobs — had no way to render them, to tell a missing link from a present one,
or to see that a picture changed on disk.

## Decision

### 1. The engine asks the host for what a document links to

`paged_renderer::AssetSource` is what a host serves on demand behind a resolver's own maps:
`link(uri)` answers the bytes of the file a `LinkResourceURI` names, `font(family, style)` a face
([ADR 1331](1331-one-lazy-shared-font-registry.md)). The engine reads no file (ADR 109): a native
host implements it, the editor's worker sets none. `CanvasOptions::asset_source` gives one to a
document; every build, measurement and export of it asks the source for a link its `images` map
does not hold, so a link draws from disk exactly where an embedded picture draws from the
document. `WorkerCore::asset_source` seeds every later load, as the font registry does; no wire
kind changes.

An embedded EPS now draws from its PostScript, as a linked one has since ADR 1033 (the inline
lane decoded only its preview): a link and its embedded copy draw the same. The IDML writer places
it by the same box the interpreter does, its header's `%%HiResBoundingBox` or `%%BoundingBox`
(`paged_sniff::dsc`, the DSC reader `paged-ps` re-exports): the picture's own box and the frame's
fit, as for a raster's pixel size. Unsized, it kept the frame box under the identity, which the
importer reads as the art at the frame's origin, so the export's twin drew the frame's own fill.

### 2. One link rule, extended

`LinkResolution` (ADR 1317 §5) is the rule every surface finds a link's file by, in order:
the link's own path when it is absolute and there; the path maps (`FROM=TO`: a link of another
machine, a drive letter, a sandbox path — an application host adds its mounts); a relative path
below each base; the file's name in each base's `Links/` folder, then in the base. A document's
bases are its folder, then the open options' `linkFolders`. `package` and `paged script`'s
embedding resolve through it too.

### 3. Read through one cache, remembered per document

`paged_host::assets::HostAssets` is a document's source. A link's file is read through the
process's `LinkCache`, keyed by path and held while the file's modification time and size hold
(bounded at 512 MiB, the least recently read files going first), so a template's pictures are
read once however many documents of a server draw them. The source remembers per link what it
read (the file and its stamp).

### 4. Status, report, relink, update, embed

`links::list` reports every placed file of a document: its id (the address of the frame that
holds it), its name, the link as the document spells it, where it resolves now, its size, its
modification time, its kind of file, whether the document draws it, and its status — `normal`;
`missing` (no file answers it); `outOfDate` (the file changed since the document read it, or
appeared after the document drew it missing); `embedded` (the document carries the bytes).
`relink` points a link at another file (a `file:` URI of its absolute path) as one undo step that
keeps the frame and the picture's size in it (ADR 1308; the new picture's size is read through the
source); `update` drops the link's decoded picture and cached file and builds the document again
(`CanvasModel::reload_links`); `embed` puts the file's bytes, as they are on disk now, into the
document as one undo step, the link keeping its name. **Embedding is always asked for**: drawing
never embeds, and a document saved keeps its links as links. `paged script` still embeds the links
a run leaves, as its help says (now every link not yet embedded whose file the disk has).

### 5. Every surface

The host trait gains `links`, `relink`, `update_link` and `embed_link`; `App` implements them
with sandbox paths (a path outside the sandbox reads as `null`). Scripts call
`paged.documentLinks`, `relinkLink`, `updateLink` and `embedLink`, and the object model gives a
document `links`, each a link with `relink(path)`, `update()` and `embed()` (inside one document,
the editor's, `documentLinks` answers the model's own statuses and the operations need a host).
The command line has `paged links list|relink|embed`, and every document command takes
`--link-folder DIR` and `--link-map FROM=TO`. `paged serve`'s `/run` answers the reports with
`reports: true`. Plug-ins read `document.links`. The parity table pairs each command and
function; `updateLink` has no command, a command reading every link afresh when it opens.

## Evidence

- `crates/paged-host/tests/it/links.rs`: a document linking a JPEG, a PNG, a TIFF, a PSD, an
  EPS, an Illustrator file and a PDF draws every one from disk, page pixels identical to the same
  page with each embedded (`every_kind_of_link_draws_from_disk_as_it_draws_embedded`); each embed
  is one undo step; a changed file is out of date until updated and draws the new picture after;
  a deleted file is missing; a relinked link names and draws its new file; a document saved and
  opened again keeps its links; a link of another machine is found by a link folder and by a path
  map.
- `paged-host` unit tests: the cache keeps one buffer while the file holds and reads a changed
  file; the source finds a link of another machine in the document's `Links/`.
- `paged-renderer`: the source answers after the maps; the EPS tests of the preview fallback
  feed a program the interpreter stops on.
- `crates/paged-cli`: the goldens of `paged links list|relink|embed`; `script_conformance.rs`
  holds `links list`, `relink` and `embed` to their script byte for byte (a report's path is the
  surface's own spelling); `engine_serve.rs`: a call's reports.
- `paged-script`: `host_functions/links.rs`, a row per function.

## Consequences

- Rendering and export of a document that links its pictures change on every headless surface:
  the pictures draw. A document opened from a folder with a `Links/` folder finds its pictures
  there whatever path its links name, as InDesign does.
- A document's IDML keeps its links (`LinkResourceModified` and the size are still written as
  before); InDesign's own out-of-date check against the stamp an IDML records is not reproduced:
  paged's `outOfDate` is relative to what the document read.
- `paged-host` depends on `paged-renderer`, `ttf-parser` and `bytes` directly.
- `CanvasOptions` has a field more; its literals in the engine name it.
