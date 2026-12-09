# ADR 1380 — A CMYK colour keeps its inks without a profile

- **Status:** Accepted 2026-12-09.
- **Scope:** `paged-renderer` (`color_paint::color_entry_to_paint`, `apply_fill_tint_ctx`),
  `paged-canvas` (`export::CanvasExportSession`: the finding `cmyk_profile_unavailable`;
  `inkCoverage`'s `separationAvailable`).
  PM-0022 phase 8; with [ADR 1357](1357-a-documents-setup-document-profiles-and-overprint-black.md) and
  [ADR 1377](1377-colour-destination-icc-profiles-and-effect-rasters-are-pdf-options.md).

## Context

The scripting conformance's PDF dimension compares paged's PDF of a case with InDesign's, both
drawn by poppler. Three cases (`corner-options`, `paths`, `transparency`) met the bar on a
workstation and missed it on CI, where paged's PDFs were byte-identical on Linux and macOS
([ADR 1370](1370-the-census-queue-orders-the-dom-work.md) records the measurements). InDesign writes a tint of a process colour, under a preset
that does not convert colour, as the document's numbers in DeviceCMYK (`0 0 0 0.3 k` for 30 %
black). paged wrote it as RGB on CI: 30 % black as grey 171 where InDesign's file draws 189,
100 % black as 0 where it draws 35/31/32.

The cause was the renderer. With the document's CMYK profile at hand, a CMYK swatch resolves to
a CMYK paint: its channels, and the colour the profile shows. Without a profile it collapsed to
a plain RGB colour, the naive conversion of its channels, so the channels never reached the PDF
writer, which then had only RGB to write; an object's tint of it was made in Lab. The
workstation has Adobe's profiles installed (`paged-color` finds the one the document names), CI
has none, so the same document exported differently on the two, and nothing said so.

## Decision

1. **A CMYK colour is its inks with or without a profile.** Without a CMYK transform a CMYK
   swatch, process or a spot's CMYK alternate, resolves to the same CMYK paint as with one: its
   channels, and as its colour the naive conversion (`to_linear_rgb`, unchanged) standing in
   for the profile. What writes or composites ink reads the channels: the PDF writer writes the
   numbers (DeviceCMYK, untagged, as no profile is there to tag them), a spot keeps its
   `Separation` plate, overprint composites channels, and `[Black]` overprints under ADR 1357.
2. **A tint of process inks scales the inks**, as it does through a profile ([ADR 120](120-indesign-is-the-oracle.md)): without
   one the scaled inks show through the naive conversion, so an object's `FillTint` and a
   `<Tint>` swatch of the same value show alike. A spot keeps tinting in Lab without a profile,
   as before (a spot described in Lab must; ADR 1379).
3. **A declared profile the host lacks is reported, never replaced unnoticed.** When the
   document names a CMYK profile, no working profile is active and the export would have used
   it, the PDF export's findings lead with `cmyk_profile_unavailable` (a warning): the profile
   is not available, CMYK is written as the document's numbers without a profile, and colours
   convert with the naive formula. An export uses the profile when it tags CMYK
   (`iccProfiles: all`, the default), shows CMYK as sRGB (`destination: srgb`), or converts
   into CMYK with no other output intent named; one that does none of these writes the same
   file with or without it, and says nothing. The finding reaches every surface the findings
   reach (the export reply, the host's export report, `paged export`'s notices, the editor's
   Preflight panel). The open's notice (`colour: no installed profile matches …`) stays.

## Consequences

- A preset that does not convert colour writes the same PDF on every host, whether or not the
  document's profile is installed, apart from tagging: with the profile the CMYK is ICC-tagged
  (ADR 1377's `iccProfiles`), without it DeviceCMYK. Both carry InDesign's numbers.
- On a host without a profile the colours shown change only where a process colour is tinted by
  its object: 30 % black shows sRGB 178 (the naive conversion of 30 % K) instead of 171 (a Lab
  tint of naive black); a `<Tint>` swatch of 30 % black already showed 178.
- What reads inks reads them on every host. The separations' ink coverage (`inkCoverage`) has
  its lane without a profile: `separationAvailable` is always true, and the rich black of the
  canvas test separates to 240 % as it does with one. `[Black]` at 100 % overprints without a
  profile too (ADR 1357), in the PDF, the separations and the overprint view.
- Tests that relied on the collapse to RGB were moved, each for its reason: the profile-less
  export test checks the finding, the cyan written as `1 0 0 0 k`, no RGB colour and the spot's
  `Separation`; the X-1a checker's RGB case exports to sRGB, as only a converting export writes
  RGB now; the vector flattener's opacity test turns Overprint `[Black]` off for its knockout
  pieces and checks that with it on the overprinting black inside the opacity is rasterised and
  reported (InDesign's own export overprints it inside the group, `/OP true` in the group's
  graphics state); the anchored-effects test paints its frame cyan, as an overprinting black
  carries a graphics state of its own; the master-override test reads a CMYK paint's shown
  colour beside a solid's; the overprint test shows its built black ink as a profile would; the
  editor's Preflight test expects the one `cmyk_profile_unavailable` warning for its fixture,
  whose profile no browser host carries, and its Separations test the plate lane.
- On CI, which has no CMYK profile, the three conformance cases' PDF dimension meets the bar
  (mean ΔE ≤ 1, p99 ≤ 2.5, SSIM ≥ 0.99) where it missed it at p99 ΔE 4.76 (`corner-options`),
  3.94 (`paths`) and 2.77 (`transparency`); the ratchet records them passing, 64 of the 65
  public cases (61 before).
