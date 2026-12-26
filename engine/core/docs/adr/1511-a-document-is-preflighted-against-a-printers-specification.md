# ADR 1511 — A document is preflighted against a printer's specification, and a finished PDF is read back

- **Status:** Accepted 2026-12-25.
- **Scope:** `paged-preflight` (`print.rs`, the profile `print`), `paged-host-api` (`PrintSpec`,
  `PreflightOptions.print`, the PDF profile `print-coated`), `paged-compose`
  (`visible_extents`), `paged-canvas` (`item_drawing`, `ink_coverage_over`,
  `output_intent_profile`), `paged-pdfx` (new), `paged-export-pdf` (the output condition, font
  names, no annotation in X-4), `paged-color` (ECI profile names, `profile_description`),
  `paged-cli` (`paged preflight --spec --strict`, `paged preflight FILE.pdf`).

## Context

`basic` checks what InDesign's [Basic] does and `contract` what a document promises of itself.
Neither knows what a printer asks for: art that fills the bleed, text clear of the trim, an ink
limit, lines that print. The exporter wrote PDF/X-4 whose output intent was called `Custom` even
for a registered printing condition, and no check read the written file back.

## Decision

1. **`print`, against a `PrintSpec`.** `basic` and eleven rules: `print.outputIntent`,
   `print.bleed`, `print.bleedArt`, `print.safety`, `print.ppi`, `print.inkLimit`,
   `print.lines`, `print.spots`, `print.rgb`, `print.overprintWhite`, `print.fontEmbedding` (a
   face whose OS/2 licence bits forbid embedding; the export embeds it all the same). The defaults are sheet-fed
   offset on coated paper: PSO Coated v3 (FOGRA51), 3 mm of bleed and of safety margin, 300 ppi
   (an error below 150), 300 % ink, lines of 0.25 pt. A specification is given with
   `PreflightOptions.print` (`--spec FILE`); it is refused with another profile. With none given
   the document's own publication contract speaks: its bleed, output intent and least resolution
   replace the defaults, so the specification is stored in one place. The report carries the
   specification it used (`print`). The bleed and
   output-intent rules are the contract's own functions.
2. **Measured on the drawn page.** The rules read the display list inside its clips
   (`visible_extents`), so a master's, a cell's and an anchored object's art count as they
   print. A side that runs along the next page of a spread is not trimmed. Art in the paper's
   colour needs no bleed. An extent is a bounding box: a rotated object is measured by its box.
3. **What is not measured says so.** The ink of pictures, gradients and RGB colour is known only
   once it is converted: `print.inkLimit` names those pages as information.
4. **`print-coated`** exports what the defaults ask for. A named output intent is taken from the
   session, the working space when it is of the same registered condition, or the profiles
   installed on the machine; never from a path, which a server's caller could probe with.
5. **The written file is read back** by `paged-pdfx`: boxes, bleed, fonts, each picture's printed
   resolution, the output intent, and where the file breaks the PDF/X level it declares.
   `paged preflight FILE.pdf` prints it. It is not a certified validator.
6. **Names a printer knows.** The output intent carries the registry's identifier (`FOGRA51`)
   and registry; an embedded font its own PostScript name.
7. `--strict` fails on an error; without it the exit code stays 0.

## Evidence

- `paged-preflight/src/print.rs`: a page made for print has no finding; each planted fault has
  its own.
- `paged-export-pdf/tests/it/pdfx.rs`: every fixture exports to an X-4 the checker accepts, and
  the checker catches a broken one.
- `paged-cli/tests/it/golden_hosts.rs`: `preflight`.
