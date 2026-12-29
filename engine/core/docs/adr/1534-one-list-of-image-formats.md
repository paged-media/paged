# 1534: One list of image formats

- Status: Accepted 2026-12-29
- Extends: engine ADR 1356 (images of pages); applies PM-0026

## Context

The editor's Asset Export wrote a page or an item as ten kinds of file, all encoded by the engine.
`paged render`, a script's render, jobs, `/run` and MCP wrote PNG and JPEG. Each of them kept its own
list of names, and the editor a fourth.

## Decision

1. **`ImageFormat` in `paged-host-api` is the list**: `png`, `jpeg`, `webp`, `tiff`, `gif`, `bmp`,
   `tga`, `jxl` and `svg`, each with its extensions, its media type, whether it keeps transparency
   and whether it is drawn as vectors. `host-tables.json` carries it to the editor.
2. **A render writes them all.** The format is the options' `format`, or the output's extension
   (ADR 1526). Pixels go through one function, `paged_raster::encode_picture`, which the editor's
   snapshots use too: paper under what nothing covers unless `transparent`, the sRGB profile, the
   resolution, LZW in a TIFF.
3. **An SVG is the engine's SVG export** (ADR 1031) of one page or one item, with `svgText`
   (`outlines` or `text`), `minify` and `precision`. It has no resolution, and its size is told in
   points. What it approximated or left out is a notice of the render.
4. **An option a format has not is refused**: `transparent` for a JPEG; `spreads`, `plates`, `gray`
   and `quality` for an SVG; the SVG options for any other.
5. **`ExportFormat` stays the list of document files** (`pdf`, `idml`, `paged`). A picture needs a
   render's options, so `paged export -o page.svg` is refused and names `paged render`.
   `paged.exportDocument`, a job's `export` and MCP's `export_document` take both lists.

## Consequences

- AVIF is not on the list: its encoder is larger than the rest of `paged-raster` and off by default.
- A spread as an SVG would need its pages' definitions renamed; export the spread as a PDF.
