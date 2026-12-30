# ADR 1537 — A picture is known by its content, from one table

- **Status:** Accepted 2026-12-30.
- **Scope:** `paged-sniff` (`picture`), `paged-canvas` (`picture`, `svg_io`), `paged-host` (`link`,
  `files`), `paged-host-api` (`PlaceOptions`), `paged place`, the catalogue's `pictureFormats`,
  `host.assets.pictureInfo` and the SDK's `PICTURE_FORMATS`. Amends ADR 1030 (placed links) and
  editor ADR 262; draw ADRs 364 and 372, image ADR 490.

## Context

Which files are pictures was written down in eleven places: `paged place`, the package's link
table, the inspector, the shell's drop rule, the Place picker, relink, two template forms, the
image importer, the slide picker and the OOXML media table. No two agreed. A camera's DNG or an
AVIF could be drawn by the engine and chosen by nobody, a PSD was placed by one picker and refused
by the next, and everything went by the file's name, so a renamed file was refused or drawn as
nothing. The editor read sizes itself: the browser's decoder, a PSD header reader, a table of six
header readers, and an EPS bounding-box reader in Draw.

Only the editor could open a picture as a document, or place an EPS as paths.

## Decision

1. **One table, `paged_sniff::picture::PICTURE_FORMATS`**: per format its name, label, extensions,
   media types and how it goes onto a page. `Picture`: into a frame. `PictureOrItems` (PDF, AI,
   EPS): into a frame, or as page items when asked. `ItemsOrPicture` (SVG): the other way round.
   `Items` (DXF): page items only. Every list above is this table. The catalogue carries it as
   `pictureFormats`, the SDK as `PICTURE_FORMATS`.
2. **Content decides, not the name.** `picture_of(bytes)` is what placing, relinking, embedding and
   opening ask. The name is used where there are no bytes yet: a picker, a drag, a link that cannot
   be read. A file that is none of these is refused, naming the formats.
3. **The engine says how large a picture is**: `paged_canvas::picture::picture_info`, for a
   plug-in or the editor `host.assets.pictureInfo(bytes, { page? })`. A pixel is a point.
4. **A picture opens as a document on every surface**: one page of its size, at most 15,552 pt
   on a side, the picture on it from edge to edge, a drawing's shapes as page items. The loader
   does it (`picture::document`), so the editor, `paged`, scripts, jobs and MCP agree. The file is
   the document's source, never where it is saved. A PDF keeps its own reader; a DXF is read by
   `draw-dxf`, natively and in the browser.
5. **An EPS is a drawing to the SVG import**: its program runs and what it paints becomes the
   items. `paged place --artwork` asks for that, and for a PDF's page; `--page` picks the page.

## Consequences

- An EPS without a bounding box, or whose program paints nothing, is refused as artwork. It can
  still be placed as a picture when it has a preview.
- The picture's size is that of the pixels as stored. An orientation note in a photo's EXIF data is
  not applied, as the renderer does not apply it either; the editor's old size did, and could give
  a frame of the other proportions.
- The IDML writer's `LinkResourceFormat` words are InDesign's own and stay where they are.
