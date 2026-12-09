# ADR 1376 — Transparency blends in the document's blending space

- **Status:** Accepted 2026-12-09.
- **Scope:** `paged-model` (`TransparencyPreference::blending_space`, `CompositingSpace`),
  `idml-import` and `idml-export` (`<TransparencyPreference BlendingSpace>`), `paged-export-pdf`
  (`ExportOptions::blending_space`; `DocState::{blend_cmyk, blending_cs}`, the page group of a
  page that keeps transparency live, the flattener's compositing space, `FinishedPage::transparent`),
  `paged-canvas` (the export takes the document's). PM-0022 phase 8; with
  [ADR 1336](1336-the-raster-flattener.md) and
  [ADR 1377](1377-colour-destination-icc-profiles-and-effect-rasters-are-pdf-options.md).

## Context

InDesign composites transparency in the document's blending space (Edit ▸ Transparency
Blend Space, kept in IDML as `<TransparencyPreference BlendingSpace>`; `CMYK` for a print
document). A PDF that keeps transparency live says so with a page group (`/Group
<</S /Transparency /CS …>>`); a flattened PDF has composited already.

paged read neither. Its PDF/X-3 flattener composited in sRGB and converted the result, so a
multiply of two CMYK colours flattened to a different CMYK than InDesign's (the presets lane's
PDF/X-3 transparency pages: 8 below the bar). Its live PDFs carried no page group, so a viewer
composited them in its own default space.

## Decision

1. **The document says.** `TransparencyPreference::blending_space` is read from IDML and
   written back (`CMYK` or `RGB`; absent = CMYK, InDesign's default). An export takes the
   document's (`ExportOptions::blending_space`); a caller that builds options itself states it.
2. **Flattening.** PDF/X-1a composites in the output intent's CMYK, as before. PDF/X-3
   composites in that CMYK too when the document blends in CMYK and the intent is a CMYK
   profile (`DocState::blend_cmyk`): the flattener's regions and rasters are converted with the
   same transform as the page's colours. A document that blends in RGB flattens in sRGB.
3. **Page groups.** A page that keeps transparency live (a plain PDF or PDF/X-4 page with any
   transparent atom) is a transparency group in the blending space: the space the file tags
   that model's colours with (the working CMYK's `ICCBased` when CMYK colours carry their
   profile, sRGB's when RGB ones do), else `DeviceCMYK` or `DeviceRGB`. An export to the sRGB
   destination blends in RGB.

## Consequences

- The presets lane's PDF/X-3 transparency pages composite as InDesign's do; the pages that
  remain below are named in ADR 1377's measurements.
- `pdfx::flattened_pages_look_as_the_engine_draws_them` compares the X-3 flattener with the
  engine's own sRGB compositing, so it exports a document that blends in RGB; CMYK blending is
  measured against InDesign by the lanes.
