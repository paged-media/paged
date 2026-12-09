# ADR 1377 — Colour destination, ICC profiles and effect rasters are PDF options

- **Status:** Accepted 2026-12-09.
- **Scope:** `paged-compose` (`rich_black`), `paged-export-pdf` (`ExportOptions::{destination,
  icc_profiles, effect_jpeg_quality, rich_black}`, `ColorDestination`, `IccProfiles`; `DocState::{icc_stream, icc_space,
  srgb_destination}`, the output intent, `image::write_effect_raster`), `paged-canvas` (the
  wire's `colorDestination`, `iccProfiles`, `effectCompression`, `richBlack`, `effectDpi`'s
  range), `paged-host-api` (`PdfExportOptions`'s five fields; the profiles `press`, `proof`,
  `small`), `paged-cli` (`--color-destination`, `--icc-profiles`, `--effect-dpi`,
  `--effect-compression`, `--rich-black`), the publish module's `exportPdf`, `paged-compat-ids-dom`
  (`includeICCProfiles`, `ICCProfiles`, the presets' mapping). PM-0022 phase 8; with
  [ADR 1355](1355-a-pdf-profile-carries-what-a-print-preset-sets.md) and
  [ADR 1359](1359-indesigns-presets-and-output-map-onto-pageds-and-coverage-counts-scripts.md).

## Context

The presets lane (ADR 1359) left these differences from InDesign 20.0.1's six presets:

- **Smallest File Size** converts every colour to sRGB, tags them with the sRGB profile, and
  writes effects (shadows, feathers) as JPEG soft masks at 200 ppi. paged kept CMYK and drew
  effects at 150 ppi, lossless.
- **Black.** Converting to RGB, InDesign writes a colour of 100 % black ink, whatever its
  other inks, as RGB black (0, 0, 0): its Appearance of Black preference at the default,
  Output All Blacks as Rich Black, which scripting does not reach. Tints of black convert
  through the profile as paged converts them. A probe (`[Black]` and process swatches,
  exported with Smallest File Size and as JPEG) gave K 100, C 1 K 100, C 10 K 100 and
  60/40/40/100 as 0 0 0, K 90 as 0.237, K 50 as 0.616 and K 10 as 0.928, where paged's
  conversion gives 0.114 for K 100 and 0.239, 0.616 and 0.925 for the tints. That was nine of
  the lane's eleven Smallest File Size pages below the bar: the black rectangles and text.
- **ICC profiles.** InDesign's presets choose which colour spaces carry their profile
  (`includeICCProfiles`): High Quality Print only the pictures that carry one, Press Quality
  none, PDF/X-3 and X-4 the RGB ones, Smallest File Size all. paged tagged every CMYK colour
  with the working CMYK. poppler composites `ICCBased` CMYK under transparency differently from
  `DeviceCMYK`: patching paged's High Quality Print export to `DeviceCMYK` alone made its twelve
  transparency pages match InDesign's (mean ΔE ≤ 0.021, p99 0), while adding page groups or
  group colour spaces changed nothing. Group 4 of the lane was this, not paged's compositing.
- **Output intent.** paged wrote the working CMYK as an output intent in every PDF; InDesign
  writes one only in a PDF/X.
- **One copy.** A PDF/X embedded the CMYK profile twice (the output intent and the colour
  space); a file can name one stream from both.
- **Effects** are drawn at InDesign's resolutions: 200 ppi for High Quality Print, Press
  Quality and Smallest File Size, 300 ppi for PDF/X-4, JPEG-encoded at the pictures' quality
  where the pictures are JPEG-encoded. No setting of InDesign's governs it; these are measured.

## Decision

1. **`colorDestination`** (`outputIntent`, the default, or `srgb`): where the converting policy
   (`colorPolicy: convertToDestination`) converts. Under `srgb` every colour is written as the
   sRGB the document shows (CMYK, Lab and spot fills, gradients, pictures), transparency blends
   in RGB, and a PDF/X-1a, which allows no RGB, still converts to its CMYK.
2. **`iccProfiles`** (`all`, the default; `rgb`; `tagged`; `none`): `all` tags every colour with
   its profile; `rgb` only RGB colours (CMYK is device colour, which a PDF/X intent defines);
   `tagged` only pictures that carry a profile; `none` writes device colour throughout.
3. **The output intent** is written only by a PDF/X.
4. **One stream per profile.** `DocState::icc_stream` writes each profile once, keyed by its
   bytes, and every colour space, picture and the output intent names that stream.
5. **Effect rasters.** `effectDpi` (36 to 1200 ppi, default 150; the wire now checks the range
   the publish module always did) and `effectCompression` (`zip`, the default, or `jpeg`, at
   `jpegQuality`, default 90) govern every effect raster: soft masks, shadow stamps, a
   rasterised effect layer and a baked effect.
6. **Profiles.** `small` converts to sRGB with every profile, effects at 200 ppi as JPEG;
   `press` writes no profile, `proof` the pictures' own; both draw effects at 200 ppi as JPEG.
   `standard`, `print`, `print-x1a` and `print-x3` are unchanged but for the output intent of a
   plain PDF.
7. **`richBlack`** (off by default): under the sRGB destination every process colour of
   100 % black ink is written as RGB black, its CMYK numbers kept in the list: fills,
   strokes and text (`paged_compose::rich_black`, a pass over the page's list as output draws
   it, after Overprint `[Black]`). Gradients, pictures, effects and spot inks keep their
   conversion. Asked for under another destination it is refused, not ignored. The `small`
   profile turns it on. paged's image exports do not offer it yet, though InDesign's JPEG
   export draws black the same way (ADR 1378 records what that costs).
8. **The adapter** maps `pdfColorSpace` RGB onto `colorDestination: srgb` and `richBlack`
   (InDesign's default appearance of black), `includeICCProfiles` onto `iccProfiles` (a new
   member of `PDFExportPreference` and `PDFExportPreset`, the enum `ICCProfiles` with
   InDesign's four values), and draws effects at 300 ppi for PDF/X-4 and 200 otherwise, as
   JPEG where the pictures are.

## Consequences

The presets lane, re-recorded against InDesign 20.0.1's exports with this decision, the
pictures of ADR 1375 and the blending space of ADR 1376: all 168 pages of the six presets meet
the bar, where 82 did not; the lane's ratchet is 0. By the groups that were below:

| Pages                                                              | Pages | Max mean ΔE | Max p99 ΔE | Min SSIM |
| ------------------------------------------------------------------ | ----: | ----------: | ---------: | -------: |
| The pictures (`images` 6–14 under every preset)                    |    54 |       0.107 |      2.305 |   0.9981 |
| Smallest File Size, `transparency`                                 |    12 |       0.032 |      0.939 |   0.9997 |
| PDF/X-3, every document                                            |    28 |       0.099 |      1.032 |   0.9974 |
| `transparency` 4, 7, 8 under High Quality Print, Press, PDF/X-4    |     9 |       0.001 |          0 |        1 |

The last group was the viewer, not paged's compositing: macOS Quartz (PDFKit), a second
renderer, drew the old export with `ICCBased` CMYK below the bar too (p99 10.658, 3.220 and
6.698 on pages 4, 7 and 8), and the same export with device CMYK meeting it on pages 7 and 8
(page 4: mean 0.062, p99 2.815), as poppler draws it on all three.

Not done: the profile InDesign's presets convert to (`pdfDestinationProfile`) is always sRGB
here, and the image exports do not offer `richBlack` (ADR 1378).
