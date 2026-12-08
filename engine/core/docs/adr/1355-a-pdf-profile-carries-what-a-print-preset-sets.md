# ADR 1355 — A PDF profile carries what a print preset sets: pictures by kind, compression, fonts, version, marks

- **Status:** Accepted 2026-12-08.
- **Scope:** `paged-export-pdf` (`ExportOptions::{pdf_version, font_subset_below, hyperlinks,
  include_slug}`, `ImageOptions`, `ImageCompression`; `image.rs`: `ImageKind`,
  `downsample_target_above`, the JPEG encoding; `text.rs`: a font embedded whole; `page.rs`: the
  slug, the link annotations; `writer.rs`: the header version), `paged-canvas`
  (`ExportPdfWireOptions`, `wire_to_options`), `paged-host-api` (`PdfExportOptions`, the profiles
  `press`, `proof`, `small`, `print_pictures`), `paged-cli` (`PdfOptions`, the parity table), the
  publish module's typed `exportPdf`. PM-0022 phase 4; with
  [ADR 1323](1323-scripts-open-save-and-export-documents-on-the-application-host.md) and
  [ADR 1335](1335-pdf-x-1a-and-x-3-are-pageds-own-export-standards.md).

## Context

A print preset (InDesign's six, an Acrobat Distiller `.joboptions`) sets more than paged's export
options could say: each kind of picture (colour, greyscale, monochrome) is resampled to its own
target above its own threshold and compressed by kind at a quality; a font is subset below a
share of glyphs used; the file is written at a PDF version; each printer's mark is on or off on
its own; hyperlinks and the slug are in or out. paged's options had one target (above 1.25 times
it), JPEG pass-through, every font subset, PDF 1.7 and the four marks together. An adapter that
maps a preset onto paged needs paged to say these things first, under its own names, on every
surface.

## Decision

1. **The options.** `PdfExportOptions` (and the wire, the command line's flags, a script's
   option object, the publish module's `exportPdf`) gain `pdfVersion` (`1.4`–`1.7`, a plain
   PDF's header; the PDF/X levels keep theirs), `downsampleAbovePpi`, `grayDownsamplePpi`,
   `grayDownsampleAbovePpi`, `monoDownsamplePpi`, `monoDownsampleAbovePpi`, `imageCompression`
   (`keep`, `zip`, `jpeg`, `auto`), `jpegQuality`, `fontSubsetBelow`, `cropMarks`,
   `registrationMarks`, `colorBars`, `pageInfo`, `marksOffset`, `hyperlinks` and `includeSlug`.
   Every one defaults to what an export wrote before, so an export that names none writes the
   same bytes (the exporter's golden files hold it).
2. **Pictures by kind.** A picture's kind is its file's: one grey channel of one bit is
   monochrome, one grey channel greyscale, anything else colour. Greyscale falls back to the
   colour settings, monochrome to none. A threshold given replaces the 1.25 times the target.
3. **Compression.** `keep` is the old behaviour (a JPEG passes through, the rest Flate). `zip`
   decodes even a JPEG. `jpeg` encodes every RGB picture through `paged_raster::encode` at the
   quality; `auto` does so for continuous tone (more than 256 colours) and keeps flat art
   lossless. A resampled JPEG is re-encoded the same way. CMYK pictures stay lossless.
4. **Fonts.** With `fontSubsetBelow`, a font whose used glyphs reach that share of its glyphs is
   embedded whole: the remaining glyphs join the same remapper after the used ones (whose ids
   the content already wrote), and its name carries no subset tag.
5. **Version.** A plain PDF's header says `pdfVersion`; a CFF face is embedded bare below 1.6,
   as for the PDF/X levels written as 1.3.
6. **Profiles.** paged's PDF profiles gain `press` (1.4, colour converted to the output intent),
   `proof` (1.4, tagged) and `small` (1.5, pictures at 100 ppi above 150, greyscale 150 above
   225, monochrome 300 above 450, `auto` at quality 50). `press` and `proof` take
   `print_pictures`: 300 ppi above 450, monochrome 1200 above 1800, `auto` at 95. The existing
   profiles are unchanged.

## Consequences

- A preset is a set of these options; the adapter's preset table and its `.joboptions` reader
  map onto them, and nothing InDesign-named enters the core.
- Not offered: viewer settings, `optimizePDF` (fast web view), a colour destination other than
  the output intent (InDesign's `[Smallest File Size]` converts to sRGB; paged keeps the
  numbers), JPEG 2000. The adapter records each as a known difference.
