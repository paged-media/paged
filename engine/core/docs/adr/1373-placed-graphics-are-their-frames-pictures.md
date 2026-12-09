# ADR 1373 — Placed graphics are their frames' pictures, read from the link report

- **Status:** Accepted 2026-12-09. Amends
  [ADR 1333](1333-indesigns-link-and-font-map-onto-pageds-links-and-fonts.md) (links and fonts)
  only by naming a link's graphic.
- **Scope:** Phase 8, coverage track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md). Adapter only:
  `paged-compat-ids-dom` (`dom/classes/Graphic.toml`, `Image.toml`, `PDF.toml`, `EPS.toml`,
  `PDFAttribute.toml`, `PDFPlacePreference.toml`; `allGraphics` on the document, spreads,
  pages and page items, `graphics` on page items, `Link.parent`,
  `app.pdfPlacePreferences`; `src/dom/graphics.rs`; `place` answers the graphic), the
  conformance case `graphics`, `docs/reference/ids-dom.json`, `ids-conformance.json`.

## Context

Scripts that work through a layout's pictures (relink them, list their files, fit them, read
a placed PDF's page) start from `doc.allGraphics`, `frame.graphics[0]` or `link.parent` and
reach `itemLink`, `imageTypeName`, `parent` and `fit`. InDesign keeps a picture as an object of
its own inside its frame. paged keeps it as the frame's content: its file (`imageUri`), its
placement (`imageContentTransform`) and, for a PDF, its page (`framePdfPage`). The link report
(`paged.documentLinks`) already lists every placed file with its frame, format and state.

## Decision

1. **A graphic is a row of the link report.** A frame that shows a placed file has one
   graphic; a frame without one has none (`graphics.length` 0). Its class follows the file:
   `PDF` for a PDF or an Illustrator file, `EPS` for EPS, `Image` for every raster format.
   `frame.graphics[i]` answers it as `Graphic` and `getElements()` as its own class, as
   InDesign answers both. Its id is its own (not the frame's), stable for the session.
2. **Its members.** `itemLink` is the frame's link (ADR 1333's `Link`, whose `parent` is the
   graphic again, the same object); `parent` is the frame; `imageTypeName` is the report's
   format in InDesign's words (`Adobe PDF` for PDF and Illustrator files, the format otherwise,
   the extension in capitals when the report names none); `fit` fits the frame's content, the
   frame's own `fit`. A graphic's own `allGraphics` is empty (observed).
3. **`allGraphics`** of the document, a spread or a page lists the graphics of every frame on
   it, nested frames included, front first; a page item's lists its own and those of what it
   holds. Graphics cannot be added (`graphics.add()` is an unknown member, as in InDesign).
4. **`place` answers the graphic** it placed, the frame when the place produced none.
5. **A PDF's page.** `pdfAttributes.pageNumber` reads the frame's `framePdfPage` and is read
   only (30474, as InDesign refuses it). `app.pdfPlacePreferences.pageNumber` is kept for the
   session and read by `place`: a PDF placed while it is not 1 shows that page, and the
   preference returns to 1 afterwards (observed, InDesign 20.0.1; see the consequences for
   paged's place of a PDF).

## Consequences

- The `graphics` case lists a document's eight placed files (raster, PDF, Illustrator, EPS,
  Photoshop, a missing one) with their classes, links and frames, places a PNG, reads a placed
  PDF's page and keeps the place preference, and compares the results with InDesign 20.0.1.
- **Core: a picture placed from a file keeps the file as its link.** paged's place
  (`paged-host`'s `place`, behind `paged place`, `paged.*` and the adapter) put the bytes into
  the frame with no link source, so the link was named by the frame (`u5`) and had no file
  type, and a picture placed into a frame that had a link kept the old link's name. It now
  sets the file's `file:` URI as the link source together with the bytes (`RelinkImage`, ADR
  1308): the state `paged links embed` leaves. The link is named by its file, as InDesign's
  place names it; the document still carries the bytes (InDesign's link is `NORMAL`, paged's
  `Embedded`). A package writes the picture under its file's name.
- paged's `place` takes rasters and SVG; a PDF, an Illustrator file, an EPS or a Photoshop file
  placed by a script is refused (the host's `check_placeable`), although the renderer draws
  each of them from a document's links (ADRs 154, 1033). Placing them as links is the core
  work that makes `pdfPlacePreferences.pageNumber` take effect; until then the preference is
  kept and read by nothing that succeeds.
- Known gaps, unsupported and counted: a graphic's own geometry (`geometricBounds`,
  `horizontalScale`, `verticalScale`, `actualPpi`, `effectivePpi`). They need the image's
  size and resolution as rows of paged's model (derived from `imageContentTransform` and the
  file), which they are not yet. paged's `place` sizes a raster at one point per pixel, where
  InDesign honours the file's resolution: a 300 ppi image is placed at about four times
  InDesign's size. Both are named in the coverage report.
