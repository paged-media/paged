# ADR 1378 — The document's page size is a row, and JPEG is compared pixel by pixel

- **Status:** Accepted 2026-12-09.
- **Scope:** `paged-mutate` (`PropertyPath::{DocumentPageWidth, DocumentPageHeight}`, their
  setter), `paged-canvas` (their read; protocol 90), `paged-introspect` (the catalog rows
  `documentPageWidth`, `documentPageHeight`), `paged-compat-ids-dom` (`resize` sets them; the
  JPEG lane `tests/conformance/jpeg.rs`, `tests/fixtures/jpeg-oracle.json`),
  `tooling/oracle/indesign/pdfx/{run-jpeg.sh, export-jpeg.jsx}`. PM-0022 phase 8; with
  [ADR 1356](1356-pages-spreads-and-items-export-as-png-and-jpeg.md) and
  [ADR 1357](1357-a-documents-setup-document-profiles-and-overprint-black.md).

## Context

A document keeps the page size new pages take (File ▸ Document Setup; IDML's
`<DocumentPreference PageWidth PageHeight>`) apart from each page's own bounds. paged read and
wrote it, but no surface could change it: the adapter's `documentPreferences.pageWidth`
resized every page and left the document's size as it was, so the IDML paged wrote reopened
in InDesign with the old size for new pages.

paged's JPEG export (ADR 1356) matched InDesign's in pixel size, file names and refusals, and
had never been compared with it pixel by pixel.

## Decision

1. **Two rows.** `documentPageWidth` and `documentPageHeight` (`doc`, lengths in points, 1 to
   15 552 pt, InDesign's limits) read and write the document's page size; unset reads as no
   value, and writing no value unsets it (what undo restores). They change no page: each page keeps its bounds. They are kept in IDML, are on every
   surface the catalog reaches (`paged.*`, `host.model`, `paged get/set`, the wire), and their
   paths are new on the wire: protocol 90.
2. **The adapter's resize sets them.** Setting `documentPreferences.pageWidth` or
   `pageHeight` resizes the pages of the document's size, as before, and then the document's
   page size.
3. **The JPEG lane.** One script (`export-jpeg.jsx`) exports every page of the presets lane's
   three documents (`basic`, `transparency`, `images` with its authored photo, ADR 1375) at
   72, 150 and 300 ppi, at maximum quality in RGB, in InDesign (`run-jpeg.sh`) and in the
   adapter; each pair of images is compared as the fidelity gate compares (ΔE2000 and SSIM of
   the decoded pixels). `PAGED_INDESIGN_JPEG_WRITE=1` records the measurements, a summary per
   resolution and the digests in `jpeg-oracle.json`; CI replays the recording against a
   ratchet of images below the bar.

## Consequences

The first recording (InDesign 20.0.1; 84 images: every page of the three documents at 72, 150
and 300 ppi): 54 meet the bar, 30 do not, and the lane's ratchet is 30. `basic` and `images`
meet at every resolution (the pictures' worst p99 ΔE 1.491); mean ΔE is 0.183 at 72 ppi and
0.14 at 150 and 300. The 30 are the ten `transparency` pages that paint 100 % black (pages 1–6
and 9–12) at each resolution, for two causes in paged's image export that the PDF lanes do not
show:

- InDesign draws 100 % black ink as RGB black in a JPEG as in an RGB PDF; paged's image exports
  do not offer ADR 1377's `richBlack` yet. The black rectangles and the captions: p99 4.35 to
  6.60 where nothing is blended.
- InDesign composites a page's transparency in the document's blending space (CMYK) and then
  converts; paged's raster blends in RGB. Lighten of process magenta over black is white in
  CMYK and magenta in RGB (page 6, p99 45.5); opacity 50 % and multiply over black follow (pages
  2 and 4, p99 11.6 and 13.0).
