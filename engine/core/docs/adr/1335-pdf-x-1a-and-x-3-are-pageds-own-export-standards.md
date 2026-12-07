# ADR 1335 — PDF/X-1a:2001 and PDF/X-3:2002 are paged's own export standards

- **Status:** Accepted 2026-12-07.
- **Scope:** `paged-export-pdf` (`PdfStandard::{PdfX1a, PdfX3}`, `writer.rs`, `color.rs`
  `DeviceCmyk` and `Shade`, `image.rs`, `page.rs`), `paged-canvas` (`ExportPdfWireOptions`:
  `standard`, `flattener`, `flattenerPreset`, `flattenText`; `wire_to_options`),
  `paged-host-api` (`PdfExportOptions`), `paged-host` (`profiles.rs`: `print-x1a`, `print-x3`),
  `paged-cli` (`--standard`, `--flattener`, `--flattener-preset`, `--flatten-text`; `paged mcp`),
  `paged-mcp`, `apps/cli` (`paged-node export --pdf-standard`, `--pdf-flattener`; its MCP
  mirror), `modules/publish` (the typed `exportPdf`'s args). Phase 7 of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md), with
  [ADR 1336](1336-the-raster-flattener.md) and [ADR 1337](1337-the-vector-flattener.md).

## Context

paged wrote PDF 1.7 and PDF/X-4 (ISO 15930-7), which keeps transparency live
([ADR 119](119-pdf-export-backend.md)). Print providers still ask for the older PDF/X levels,
which forbid transparency: PDF/X-1a (CMYK and spot colour only) and PDF/X-3 (colour-managed
RGB allowed). InDesign Server's scripts export through its `[PDF/X-1a:2001]` and
`[PDF/X-3:2002]` presets. PM-0022 asks for the capability under paged's names first, on every
surface, with the InDesign adapter later mapping Adobe's preset names onto paged's profiles.

## Decision

### 1. Which versions

`PdfStandard::PdfX1a` writes **PDF/X-1a:2001** (ISO 15930-1:2001) and `PdfStandard::PdfX3`
writes **PDF/X-3:2002** (ISO 15930-3:2002), both PDF 1.3 files. The 2001 and 2002 versions are
the ones InDesign's built-in presets write, so the adapter's mapping is one to one, and the
ones print providers ask for by name; the 2003 revisions (ISO 15930-4 and -6, PDF 1.4) add
nothing a flattened file needs. The wire names are `pdfx1a` and `pdfx3`.

### 2. What a file of either level is

- The header is `%PDF-1.3`; nothing newer than PDF 1.3 is written: no transparency group, soft
  mask, `CA`/`ca` below 1 or blend mode other than Normal (the flattener takes them out,
  ADRs 1336, 1337), no `/UserUnit` (a page over 200 in a side is refused), no object streams,
  no OpenType font file (fonts are CID fonts with `FontFile2` or a CFF `FontFile3`), no tagged
  structure, `/MarkInfo` or `/Lang`.
- The level is declared in the Info dictionary: `GTS_PDFXVersion` (`PDF/X-1:2001` with
  `GTS_PDFXConformance` `PDF/X-1a:2001`; `PDF/X-3:2002`), a `Title` (`Untitled` when the
  document has none), `CreationDate` and `ModDate` (the fixed epoch, as for X-4), `Trapped`
  `/False`. PDF 1.3 has no metadata stream, so no XMP is written (InDesign writes one anyway;
  the standard reads the Info dictionary).
- The output intent is the `GTS_PDFX` one X-4 writes, with its profile embedded, plus `/Info`
  (the condition's name), which ISO 15930-1 and -3 ask for when the identifier names no
  registered characterization. Both levels refuse an export without an output intent.
- No annotation inside the page and no action: links and comments are left out, and the
  export says so (`omitted_by_standard`, with a count). A requested tagged structure is left
  out the same way.
- `/TrimBox` and `/BleedBox` are written as for every export.

### 3. Colour

- **PDF/X-1a** allows CMYK, grey and spot colour. Every RGB colour — a swatch, a gradient's
  stops, a mesh's corners, a picture's pixels, a flattened region's image — is converted to
  the output intent's CMYK through the CMM (`DeviceCmyk`: tintbox, relative colorimetric with
  black-point compensation), whatever the export's colour policy; CMYK numbers are never
  touched (100 % K stays 100 % K). No ICC-based space is written: process CMYK is
  `DeviceCMYK`, spots are `Separation` with a `DeviceCMYK` alternate, a CMYK picture's own
  profile is dropped (the output intent defines CMYK), an RGB JPEG is decoded and converted
  rather than passed through. Without a profile the CMM can open (a stand-in header) the
  naive conversion stands in, and the file still conforms.
- **PDF/X-3** keeps colour in its own spaces as PDF/X-4 does: ICC-based CMYK, `/DefaultRGB`
  (the sRGB profile) under a CMYK intent, Lab.

### 4. Transparency

A document whose pages hold transparency is flattened by the flattener the export names
(`ExportOptions::flattener`; ADRs 1336, 1337). With none named the export is **refused before
a byte is written** (`ExportError::TransparencyNotFlattened`), its message naming the pages and
the objects (kind, position and size: "page 2: an object at 50% opacity at 175, 300 pt (151 ×
101 pt)") and what to do. A document without transparency needs no flattener.

### 5. Profiles and surfaces

paged's export profiles gain **`print-x1a`** (PDF/X-1a:2001) and **`print-x3`** (PDF/X-3:2002),
each with the vector flattener at the `high` preset, named for their purpose like `print`
and `print-marks`. The options are defined once (`PdfExportOptions`: `standard`, `flattener`,
`flattenerPreset`, `flattenText`) and reach every surface from there: `paged export
--profile print-x1a` or `--standard pdfx1a --flattener vector`, a script's
`doc.export(path, { profile: "print-x1a" })` (`paged.exportDocument`), the wire
(`ExportPdfWireOptions`, which `paged serve`, the NDJSON session and the editor's worker
read), `paged mcp`'s `export_document` (`standard`, `flattener`) and its Node mirror,
`paged-node export --pdf-standard --pdf-flattener`, and the typed `exportPdf` command of the
publish module (`standard`, `flattener`, `flattenerPreset`, `flattenText`). The parity table
maps the three new flags onto their fields. InDesign's `[PDF/X-1a:2001]` and
`[PDF/X-3:2002]` remain the adapter's names (an unknown profile there is refused, as
before).

## Evidence

- `crates/paged-export-pdf/tests/it/pdfx_check.rs`: a structural checker of both levels over
  lopdf, citing the clauses' subjects: the header; no encryption, a file identifier; the Info
  keys; one `GTS_PDFX` output intent with its profile, identifier and `/Info`; no actions,
  JavaScript or PDF 1.4+ catalog keys; per page the boxes nested, no `UserUnit`, no page
  group, no annotation but printer's marks; no transparency group, soft mask, `CA`/`ca` below
  1, blend mode or transfer function anywhere; every image, shading, resource and content
  colour space allowed by the level (X-1a: CMYK, grey, spots with CMYK or grey alternates;
  X-3: RGB only with `/DefaultRGB`); every font embedded.
- `crates/paged-export-pdf/tests/it/pdfx.rs`: fifteen paged-gen fixtures (text, vectors,
  gradients, placed raster, placed PDF and SVG art, spot colours and tints, every kind of
  transparency) exported to both levels with both flatteners meet the checker; the checker
  catches live transparency and RGB in X-4 and PDF 1.7 files of the same fixture; the
  refusal names its pages and objects; a document without transparency needs no flattener;
  both levels need an output intent; the export is deterministic.
- Existing PDF 1.7 and PDF/X-4 output is unchanged: every new branch is keyed on the two new
  standards, and the export tests that hold X-4 (`export_x4.rs`) pass unchanged.
- `crates/paged-host/tests/it/app.rs`, `profiles.rs`: the profile list;
  `crates/paged-cli/tests/golden`: the help and MCP goldens regenerated for the additions;
  `cli.json`, `docs/reference/cli-script-parity.json`, the catalog regenerated.

## Consequences

- The editor's export dialog does not offer the two levels yet; its conformance select stays
  PDF/X-4 and PDF 1.7.
- A CMYK gradient is written from the display list's RGB stops, converted back to CMYK under
  X-1a (as X-4 writes RGB stops); its inks shift. Native CMYK stops in the display list are
  the follow-up.
- The InDesign adapter (ADR 1327's track) maps `[PDF/X-1a:2001]` onto `print-x1a` and
  `[PDF/X-3:2002]` onto `print-x3`.
