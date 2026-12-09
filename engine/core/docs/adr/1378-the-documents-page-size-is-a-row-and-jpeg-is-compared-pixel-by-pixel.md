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
   value. They change no page: each page keeps its bounds. They are kept in IDML, are on every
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

JPEG_RESULTS
