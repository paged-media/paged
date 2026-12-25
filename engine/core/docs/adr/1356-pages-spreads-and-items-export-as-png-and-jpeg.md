# ADR 1356 — Pages, spreads and items export as PNG and JPEG through the snapshot path

- **Status:** Accepted 2026-12-08.
- **Scope:** `paged-host-api` (`RenderOptions`, `ExportRequest::Image`), `paged-host`
  (`render.rs`: `render_pages`, `ImageFormat`, `parse_page_list`), `paged-script`
  (`paged.exportDocument` by `.jpg`/`.jpeg` or `format`), `paged-cli` (`paged render`'s
  `ImageArgs`, `paged serve`'s `render`), the parity table. PM-0022 phase 4; with
  [ADR 1317](1317-paged-host-the-application-host-every-surface-uses.md).

## Context

`paged render` wrote one page, or every page, as a PNG. A publishing job exports JPEG and PNG of
pages, of page ranges, of spreads and of single items, at a resolution, a JPEG quality, in grey,
with the bleed, on a transparent ground. The engine already draws all of it: the snapshot
request (`RequestSnapshot`) clips to any page region (past the page, into the bleed), draws
chosen items alone, crops to what they draw, leaves the ground transparent and returns raw
pixels; `paged_raster::encode` writes PNG and JPEG with the resolution and a profile.

## Decision

1. **One option type.** `RenderOptions` gains `pages` (`1-3,5`), `spreads`, `item`, `format`
   (`png`, `jpeg`; else the path's extension), `quality`, `colorSpace` (`rgb`, `gray`),
   `antiAlias`, `bleed` and `transparent`. The command line's `paged render` flags, a script's
   `doc.render` and `doc.export` (by `.png`, `.jpg`, `.jpeg`, or an option object's `format`),
   the host interface's `ExportRequest::Image` (which replaces the unimplemented `Jpeg` and
   `Png` requests) and `paged serve`'s `render` all fill it.
2. **One implementation.** Each image is drawn by the CPU rasteriser as raw pixels: a page alone
   (its size `round(pt × dpi / 72)`, as InDesign rounds it: an A4 page at 300 ppi is 2480 ×
   3508), a page clipped to its bleed (the inside edge of a lone facing page, the outside edges of
   a spread), a spread's pages side by side, or an item alone, cropped. The host composes and encodes through `paged_raster::encode`: paper under a
   JPEG and under an opaque PNG, Rec. 601 luma for grey, the sRGB profile in an RGB file, the
   resolution written.
3. **Naming.** One image goes to the path; several go to the path and after it (`name-5.png`,
   by first page), or into a folder the path names as `page-NNN` / `spread-NNN`, as `--all`
   writes them.
4. **Refusals.** A CMYK image (`paged_raster` writes no CMYK JPEG; export a PDF), a transparent
   JPEG, `antiAlias: false` (the rasteriser always smooths), pages named twice, and an item
   with page options are refused before anything is drawn.

5. **Several images.** The session draws one image at a time; up to four drawn images are
   compressed and written beside it on threads of their own. The files are the ones a single
   thread writes, and they are told in page order (`tests/it/render_all.rs`). Compressing and
   writing took two thirds of the time, so a many-page `--all` takes about half as long, for
   about 10 % more memory.

## Consequences

- Plug-ins reach the same path through `host.render.snapshot` (format, clip, background,
  items); the grey conversion and the spread composition are the host's.
- An item off its page is cut at the page edge.
