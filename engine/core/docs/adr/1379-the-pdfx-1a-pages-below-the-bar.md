# ADR 1379 — The PDF/X-1a pages below the bar

- **Status:** Accepted 2026-12-09.
- **Scope:** `paged-export-pdf` (`color::device_cmyk_stops`; `set_ink`, `lab_separation`,
  `DeviceCmyk::lab`; the PDF/X-1a lane `tests/it/indesign_pdfx.rs` and its recording),
  `paged-compose` (`SpotInk::lab`), `paged-renderer` (a spot described in Lab is a spot ink).
  PM-0022 phase 8; with
  [ADR 1335](1335-pdf-x-1a-and-x-3-are-pageds-own-export-standards.md) and
  [ADR 1336](1336-the-raster-flattener.md).

## Context

The PDF/X-1a lane compares paged's PDF/X-1a export of paged-gen's fixtures with InDesign
20.0.1's `[PDF/X-1a:2001]` export, both drawn by poppler. After Phase 7, five pages were below
both bars (paged-fidelity's, and "no worse than paged's own live PDF"): `gradients` 4,
`swatches` 2, `transparency-targets` 2 and 3, `feather-strokes` 1. Each was read against
InDesign's file.

- **`gradients` 4** is a ramp between two RGB colours. InDesign samples it: an axial shading in
  `DeviceCMYK` whose function is a sampled (type 0) function of 64 steps, the ramp interpolated
  in RGB and each step converted. paged converted the two ends and let the shading interpolate
  in CMYK, a different path through the colour space (the middle of a cyan-to-magenta ramp is
  duller in CMYK than in RGB).
- **`swatches` 2** paints a spot ink described in Lab (`Space="LAB"`) at a 50 % tint. InDesign
  keeps the ink: a `Separation` whose alternate is the Lab converted to the output intent's CMYK
  (`C1 [0.816 0.889 0 0]`), the tint a tint on that plate. paged resolved a Lab-described spot as
  a plain colour, so the X-1a file printed it as process CMYK (the plate was lost) and its tint,
  made in Lab, converted to other inks than half the ink's.

## Decision

1. **A ramp written in device CMYK follows the drawn ramp.** `device_cmyk_stops` cuts a segment
   whose ends lie far apart in sRGB into pieces of at most 1/16 of the channel range, the stops
   between interpolated in sRGB, before the stops convert. The shading keeps paged's stitching
   function; sixteen pieces bring the converted ramp to within one 8-bit level of the sampled
   one. A ramp the renderer already cut (a CMYK swatch ramp, sixteen sub-stops a segment) is
   left as it is. Only PDF/X-1a writes shadings in device CMYK.
2. **A spot described in Lab is a spot ink.** The renderer interns it on the display list like a
   spot with a CMYK alternate, with `SpotInk::lab` holding its Lab. It shows as its Lab, as
   before, and a tint of it still shows as the Lab half way to paper (InDesign's display). Its
   channels are the naive CMYK the late-bound preview composites. The PDF writes its plate:
   - where the file allows Lab, the alternate is Lab, the tint running linearly from paper
     (L 100) to the ink, which is what InDesign's own non-X files write;
   - under PDF/X-1a, the alternate is the ink's Lab through the output intent's CMYK, a tint a
     tint on the plate;
   - converted to process by the Ink Manager, the colour it shows is written, as any colour.

## Consequences

X1A_CONSEQUENCES
