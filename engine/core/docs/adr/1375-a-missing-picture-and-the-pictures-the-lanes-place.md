# ADR 1375 — A missing picture, and the pictures the lanes place

- **Status:** Accepted 2026-12-09.
- **Scope:** `paged-renderer` (the missing-link rule, unchanged), `paged-gen` (`links`,
  `paged-gen links`, the `<Image>`'s `GraphicBounds`), the InDesign lanes
  (`tooling/oracle/indesign/pdfx/run-{pdfx,presets}.sh`, `paged-export-pdf`'s
  `indesign_pdfx`, `paged-compat-ids-dom`'s `presets`). PM-0022 phase 8; with
  [ADR 1359](1359-indesigns-presets-and-output-map-onto-pageds-and-coverage-counts-scripts.md).

## Context

The presets lane compares paged's export of paged-gen's `images` document with InDesign's
through six presets. Pages 6 to 14 place `photo.webp`, which the public repository does not
hold: neither side found it. InDesign drew the frames empty (a link with no file and no preview
prints nothing); paged drew its missing-picture placeholder. Fifty-four pages compared two
renderings of a missing file, not two exports of a picture.

## Decision

1. **paged's rule stays.** A placed picture whose link resolves to nothing, and which carries
   no preview, draws paged's placeholder (grey, with a cross) on screen and in every export,
   and reports `image_link_missing` (a warning in the export's diagnostics, an error in
   preflight). A missing picture must be seen before a file goes to print; InDesign's empty
   frame hides it. This is a recorded difference, not a defect: a lane that compares a missing
   picture compares the two rules.
2. **The lanes place a picture paged authors.** `paged_gen::links::linked_files(sample)` draws
   the pictures a sample links that the repository does not hold (`images`: `photo.webp`,
   2000 × 1333 px, smooth fields and soft shapes, nothing symmetric, lossless WebP), and
   `paged-gen links --sample <name> --out <dir>` writes them. The lanes put them beside the IDML
   on both sides, and their recordings keep each file's digest, so a changed picture marks the
   recording stale.
3. **`<Image>` carries `GraphicBounds`.** InDesign, opening an IDML whose `<Image>` has no
   `GraphicBounds` (paged-gen wrote a `PathGeometry`), re-places a picture it finds at 100 %:
   the scale, rotation and skew of its `ItemTransform` are dropped and only the translation is
   kept (a probe placed the same picture both ways). paged-gen now writes `GraphicBounds`, as
   InDesign does, and InDesign keeps the transform.

## Consequences

- The presets lane's `images` pages 6 to 14 compare real pictures on all six presets; their
  numbers are in ADR 1377.
- The fidelity gate's own `images` reference still places the private corpus's photo; the
  authored one is for the comparisons that re-export with InDesign.
