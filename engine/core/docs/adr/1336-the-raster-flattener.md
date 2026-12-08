# ADR 1336 — The raster flattener: a page read into atoms, transparency replaced by an image of the page where it acts

- **Status:** Accepted 2026-12-07.
- **Scope:** `paged-export-pdf` (`flatten/mod.rs`: `classify`, `Atom`, `Cause`,
  `transparent_objects`, the settings types; `flatten/raster.rs`: `plan_page`, `FlattenPlan`,
  `FlatOp`; `page.rs`: the walker's plan, `emit_flat_ops`; `image.rs`:
  `write_region_raster`), `paged-gpu` (`vcpu::rasterize_region`, `RegionRaster`),
  `paged-compose` (`extent::command_extents`). With [ADR 1335](1335-pdf-x-1a-and-x-3-are-pageds-own-export-standards.md)
  and [ADR 1337](1337-the-vector-flattener.md); the boundary concept 3 deferred
  (`docs/design/pdf-export.md`, "The transparency flattener").

## Context

PDF/X-1a and X-3 forbid live transparency. Concept 3 placed the flattener as a pass over the
resolved scene before emission, whose region classification `paged.flattener-preview` would
show; nothing in the PDF/X-4 path may depend on it. The exporter consumes the display list
(ADR 119), so the pass runs over it. The engine already draws every kind of transparency
exactly on the CPU (`vello_cpu`), which the fidelity gate holds to InDesign.

## Decision

### 1. A page is read into atoms

`flatten::classify(list)` walks a page's display list and returns its **atoms**: a leaf
command, or a bracket that composites as one — a group with an opacity or a blend mode, an
isolated or knockout group with transparency inside, an effect layer, an opacity mask, a
feathered object (the run `page::feathered_run` finds, which the walker shares). Clips and
plain groups (Normal, 100 %) are not atoms: their contents are, each with the brackets around
it (its context). A symbol's copy is read in place. Each atom carries its **cause** (`Opacity`,
`Blend`, `Group`, `Translucent` paint or gradient stops or mesh colours, `ImageAlpha`,
`SoftMask`, `Feather`, `LayerEffect`, `Effect`: shadow, glow, bevel, satin) or none, and its
**extent** (what it can paint, page pt, from `paged_compose::command_extents`, cut to the clips
in force). The classification is public: it is what `paged.flattener-preview` shows, and the
refusal of ADR 1335 names its transparent atoms.

### 2. A region is replaced by an image of the page

Transparent atoms the vector flattener does not take (ADR 1337) are grouped into **regions**:
atoms whose extents overlap are in one. A region's image is the page as the CPU rasteriser
draws it up to the region's last atom, over the paper (`paged_gpu::rasterize_region`: the
list's prefix in a surface placed on the region, its open brackets closed as at the end of a
page). The image is drawn where the region's atoms share a context, right after the last one —
after the bracket that holds it there when the atoms are in different brackets — so the clips
in force let every footprint through; it is clipped to the union of the footprints. Each
transparent atom is skipped where it stood. Everything else stays vector.

This is exact by construction: where an atom paints, the image shows the page as it stands
once the atom has painted; elsewhere nothing was skipped. What the region covers that the page
paints after its first atom and before the image is drawn into the image too, and an opaque
atom there that nothing after it (up to the image) overlaps is **drawn again on top**
(`FlatOp::Replay`, inside its own clips): text above a drop shadow stays live text with its
fonts embedded.

### 3. Resolutions, presets and text

The presets are paged's: `high` (1200 ppi for a region of hard-edged transparency over text
or line art, 300 ppi for a region that holds a soft effect — shadow, glow, feather, layer
effect, picture with alpha — or nothing hard), `medium` (300 / 150) and `low` (150 / 100). A
soft effect takes the smooth resolution whatever else its region holds, as InDesign draws
effects at the document's raster-effects resolution: a blur's cost grows with the square of
the resolution, and a feathered page at 1200 ppi took minutes. A region never has more than
64 million pixels: a larger one is drawn at the resolution that fits, which its finding
states.

Under PDF/X-1a a region is drawn in CMYK, one ink at a time (`flatten/cmyk.rs`): every colour
of the page — RGB colours and pictures converted to the output intent's CMYK first — replaced
by the grey of one ink's complement, drawn four times, the four greys the region's inks. The
separable blend functions act on each complement alone (ISO 32000-1, 11.3.5) and the
rasteriser blends each channel of a grey alone, so the region composites as a CMYK document
does in InDesign: 50 % magenta over the paper is M 50, 100 % K stays K. A region holding a
non-separable or Photoshop blend mode or a colour adjustment is drawn in RGB and converted.
The pictures' ink greys are kept for the export session (the rasteriser's picture store keys
pictures by their buffer). Under X-3 a region stays sRGB, which `/DefaultRGB` defines.

Text policy (`FlattenText`): `live` (the default) keeps every glyph that nothing transparent
lies over as text (above); `outlines` draws every glyph on a page that holds transparency as
outlines, so the glyphs drawn into an image and the glyphs drawn as vector keep one weight —
the practice prepress uses for text across a flattened region's edge.

### 4. The plan, and what the walker may not write

`plan_page` returns a `FlattenPlan`: the atoms to skip and what to draw before which command
(images, replays, the vector pieces of ADR 1337). The walker draws a page through it; under
PDF/X-1a and X-3 it also draws an isolated or knockout group that holds nothing transparent
as a plain frame and never writes a soft mask, transparency group, `CA`/`ca` or blend mode.
Each region is reported (`transparency_rasterized`: its resolution and why it could not stay
vector), each vector-flattened object too (`transparency_vectorized`).

## Evidence

- `crates/paged-export-pdf/tests/it/pdfx.rs`: every fixture flattened by either flattener meets
  the PDF/X checker; text above a shadow stays text on every page of the `transparency`
  fixture; regions are reported with their page; the export is deterministic; flattened pages
  (X-3, both flatteners) drawn by poppler read against the engine's own raster within mean ΔE
  +0.33 and SSIM −0.012 of what the same page with live transparency (PDF 1.7) reads (worst
  measured +0.269 / −0.0097, `transparency-targets` page 1 in the raster flattener's `low`
  preset, whose text inside 50 % groups is drawn into a 150 ppi image).
- `crates/paged-export-pdf/tests/it/indesign_pdfx.rs` and
  `tests/fixtures/pdfx-oracle/indesign-x1a.json`: the comparison with InDesign (below).

## Comparison with InDesign

`tooling/oracle/indesign/pdfx/run-pdfx.sh` exports thirteen paged-gen fixtures (110 pages:
text, vectors, gradients, pictures, placed PDF, spot colours and tints, opacity, blend modes,
shadows, glows, feathers, bevels, satin, the transparency targets) through InDesign 20's
`[PDF/X-1a:2001]` preset; the lane draws InDesign's file and paged's (`print-x1a`: the vector
flattener at `high`, Coated FOGRA39 as working space and output intent) with poppler at 72 ppi
through the same profile and compares them with `paged-fidelity`, beside paged's live PDF 1.7
against InDesign's live export of the same fixture (the fidelity gate's reference). The
recording keeps the metrics and the digests, not InDesign's files (they embed Adobe's
profile).

Recorded 2026-12-07 (InDesign 20.0, Coated FOGRA39), 110 pages:

| standing | pages | |
|---|---|---|
| meets `paged-fidelity`'s §13.2 criteria (mean ΔE ≤ 1, p99 ≤ 2.5, SSIM ≥ 0.99) | 80 | text, vectors, pictures, tints, most transparency |
| as-live: below §13.2, but no further from InDesign's PDF/X-1a than paged's live PDF 1.7 is from InDesign's live export (mean +0.35, p99 +3, SSIM −0.01) | 4 | the difference is paged's rendering, not its PDF/X-1a |
| unreferenced: below §13.2 on pages the live reference lacks | 11 | `images` 6–14 (a link no machine resolves), `effects` 21–22 |
| below both | 15 | see below |

The fifteen: the 50 % and 25 % [Black] over yellow and Lighten pages of `transparency`
(InDesign's "Overprint [Black] at 100 %" keeps the yellow under the black; mean ΔE 0.08–0.87),
the shadow, glow and satin pages of `effects` and the shadows of `rect-shadows`,
`line-shadows`, `feather-strokes` and `transparency-targets` (an effect's colour reaches the
flattener as RGB, so a [Black] shadow is four-colour; mean ΔE 0.19–1.15), a CMYK ramp of
`gradients` (RGB stops, mean 1.03) and the 50 % tint of a spot ink with a Lab alternate in
`swatches` (paged's tint transform runs linearly in the CMYK alternate, InDesign's in Lab; mean
1.99, SSIM 1.0, transparency-free). None is a flattening error: each is a colour the display
list carries as RGB, a spot tint transform, or the [Black] overprint preference. `the_indesign_pdfx_recording_is_current` replays
the recording in CI and holds the fifteen as a ratchet.

Re-recorded 2026-12-08 with InDesign 20.0.1, after engine ADR 1357 (Overprint `[Black]`, an
effect of a process swatch separating as its inks): 89 meet, 5 as live, 11 unreferenced, 5
below both; ADR 1357 names them.

## Consequences

- The display list carries an effect's colour (a shadow's, a glow's) and a gradient's stops
  as RGB, not as the swatch's inks, so a region converts them to the output intent's CMYK: a
  [Black] shadow comes out four-colour where InDesign's is K only. Carrying the inks on those
  colours is the follow-up.
- InDesign honours its "Overprint [Black] at 100 %" output preference in its flattener (black
  does not knock out the inks under it); paged does not model the preference. Both show in
  the comparison.
- X-3 regions are composited in sRGB; InDesign composites them in CMYK as for X-1a.
- `paged.flattener-preview` (the panel) is not built; it reads `classify` and the plan's regions
  when it is.
