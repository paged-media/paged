# ADR 1357 — A document's setup: document profiles and overprint black

- **Status:** Accepted 2026-12-08.
- **Scope:** `paged-host-api` (`NewDocument::{profile, orientation, margins, columns, gutter,
  bleed, slug}`, `NewDocument::over`, `profiles::{DOCUMENT_PROFILES, document_profile}`),
  `paged-host` (`profiles::{NamedProfile, ProfileOptions, load_profiles,
  resolve_document_with}`, `App::create_document`, `apply_layout`), `paged-cli` (`paged new`'s
  flags, the parity table); overprint black: `paged-model` (`DocumentPreference::overprint_black`),
  `idml-import`, `idml-export`, `paged-mutate` and `paged-introspect` (`documentOverprintBlack`),
  `paged-compose` (`overprint_black`, `OverprintBlack`, `draws_overprint`), `paged-renderer`
  (records it; `separate_built_page`), `paged-gpu` (`RasterView::Overprint`), `paged-canvas` and
  `paged-canvas-wasm` (Overprint Preview), `paged-export-pdf` (the page it writes, live text,
  the CMYK regions). PM-0022 phase 4; with
  [ADR 1323](1323-scripts-open-save-and-export-documents-on-the-application-host.md) and
  [ADR 1328](1328-instances-run-in-supervised-processes.md).

## Context

`paged new` and `paged.create` took a page size, a page count and facing pages. A document
preset (InDesign's `documentPresets`, `documents.add({documentPreset})`) sets the orientation,
the margins, the columns and their gutter, the bleed and the slug too, and an operator keeps
presets of their own.

A document also says whether `[Black]` overprints: InDesign's Preferences > Appearance of Black,
"Overprint [Black] Swatch at 100%", kept in IDML as `<DocumentPreference OverprintBlack>` and on
unless a document turns it off. paged read neither: its PDFs knocked black out of what lies
under it, so a PDF/X-1a page with black over a tint or a picture flattened unlike InDesign's,
and the overprint preview showed the knockout.

## Decision

1. **The settings.** `NewDocument` gains `profile`, `orientation` (`portrait`, `landscape`:
   the size turned), `margins`, `columns`, `gutter`, `bleed` and `slug`. A profile's settings
   lie under what is given; a field away from its default wins (a size in either spelling
   replaces both).
2. **paged's profiles.** Each page size is a profile (one page of it); `print-a4` and
   `print-letter` are facing pages with 36 pt margins, one column and a 12 pt gutter.
   `paged.exportProfiles("newDocument")` lists them, and the operator's.
3. **The operator's.** A configuration home's `profiles/documents/<name>.json` is a
   `NewDocument` (it may name a profile of paged's); a name of paged's is refused, as for PDF
   profiles. `NamedProfile` carries either kind.
4. **Applied once.** `App::create_document` resolves the profile, makes the blank document at
   the size, pages and facing, then writes the rest as the catalog's rows (`pageMargin*`,
   `pageColumn*` on every page, `documentBleed*`, `documentSlug*`): the same writes `paged set`
   makes, so a profile's document is one any surface could have made.

5. **Overprint black.** `DocumentPreference::overprint_black` is read from and written to IDML
   (`OverprintBlack`, unset when the file does not say; `overprints_black()` is on unless it is
   `false`) and is the catalog's row `documentOverprintBlack` (default `true`), so `paged set`,
   `paged.set`, the editor and the plug-ins' `host.model` read and write it alike. A PDF a
   document is reconstructed from says per object what overprints, so its import sets the row
   `false`.
6. **Recorded in the list, applied by output.** The build records the row on each page's display
   list (`DisplayList::overprint_black`); `paged_compose::overprint_black` turns every solid fill
   and stroke painted with the black ink alone (C 0, M 0, Y 0, K 100, no spot) into the
   overprint command, text included. Output applies it, where InDesign applies it: the PDF
   export (each page before it is written or flattened), the separations
   (`separate_built_page`) and the overprint preview (the raster view `Overprint`, editor ADR
   287). The screen otherwise, image exports, the fidelity gates and snapshots draw the list as
   built, `[Black]` knocking out, as InDesign's screen and its JPEG and PNG exports (Simulate
   Overprint off) draw it. Applying it in the build itself was tried and rejected: the CPU lane
   composites an overprint through the naive CMYK map, so black over paper drew as RGB 0/0/0
   instead of the profile's black, which moved 23 of the 24 gate fixtures by up to 29 levels a
   channel for no difference on press.
   Everything downstream already honoured the overprint commands: the overprint preview
   composites them, the PDF writer sets
   `/OP /op /OPM 1` on them for every standard (PDF 1.7, PDF/X-4, PDF/X-3, PDF/X-1a), and both
   flatteners keep overprint inside flattened regions. Live text in a PDF did not: it now sets the
   overprint state for a run whose fill overprints, which also keeps a character's own
   overprint fill. A region flattened in CMYK did not keep it exactly either: each ink's plane
   darkened what lay under it, which under a blend group lost the backdrop. Now an overprinting
   process colour paints only the inks it carries and leaves the others' planes as they were,
   whatever the blend mode (overprint mode 1, ISO 32000-1, 11.7.4.3), and an effect whose colour
   is a process swatch on the page separates as that swatch's inks (a shadow of `[Black]` is
   black alone, as InDesign's is), not as the profile's rich black of its RGB. The vector
   flattener asks whether an overprint lies under a transparent object by the exact regions
   they paint, not by the extents padded for a miter: a `[Black]` label beside a transparent
   frame keeps the frame vector, as InDesign keeps it.
7. **Placed art keeps its own.** The paths a placed EPS, PDF page or SVG adds are recorded
   (`DisplayList::mark_placed`, `OverprintBlack::placed`) and left alone: InDesign does not overprint black inside placed
   art either.

## Consequences

- The adapter maps InDesign's document presets onto these settings; `paged serve` reaches them
  through a call's script (`paged.create`).
- **An intended output change.** A document with solid black now writes PDFs that overprint it,
  as InDesign's do; a document that turns the preference off writes the old bytes. The display
  list carries inks, not swatch names, so a process colour of 0/0/0/100 that is not `[Black]`
  overprints too (InDesign knocks such a colour out); tints of black, rich black, gradients,
  pictures and effects do not overprint. The pages composed through the edit path's deltas do
  not record placed paths yet; placed art there is checked by its paint alone.
- Rasters do not change: the fidelity gates, image exports and snapshots draw the list as
  built, so no gate threshold moves. The Overprint Preview and the separations show `[Black]`
  overprinting.
- The InDesign comparison of paged's PDF/X-1a ([ADR 1336](1336-the-raster-flattener.md)) was
  re-recorded with InDesign 20.0.1: of 110 pages, 89 meet §13.2 (80 before), 5 read as live
  (4), 11 are unreferenced (11) and 5 are below both bars (15; the ratchet `BELOW` falls to 5).
  The `[Black]`-over-yellow pages of `transparency` meet it now (pages 2, 3 and 6: mean ΔE
  0.215, 0.08 and 0.871 to 0.019, 0.017 and 0.024; p99 11.4, 4.2 and 46.4 to 0.34, 0.26 and
  0.26), as do the shadow, glow and satin pages of `effects` (2, 3, 4, 11, 12) and
  `line-shadows`; `rect-shadows` reads as live. Below both still: `gradients` 4 (RGB stops),
  `swatches` 2 (a Lab spot tint), `transparency-targets` 2 and 3 and `feather-strokes` 1.
