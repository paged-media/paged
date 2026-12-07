# ADR 1337 — The vector flattener: transparency that composites to flat colours becomes opaque pieces

- **Status:** Accepted 2026-12-07.
- **Scope:** `paged-export-pdf` (`flatten/vector.rs`: `decompose`; `flatten/raster.rs`: the
  fallback; `page.rs`: `FlatOp::Fill`, `FlatOp::Stroke`), `paged-geom` (`outline_stroke`, used,
  not changed). With [ADR 1335](1335-pdf-x-1a-and-x-3-are-pageds-own-export-standards.md) and
  [ADR 1336](1336-the-raster-flattener.md).

## Context

The raster flattener of ADR 1336 is exact but turns vector art into pixels. Most transparency
in a layout is flat: a frame at an opacity, a fill in Multiply, a group of fills and strokes at
50 % over other fills. Those composite to flat colours, which a PDF 1.3 file can paint as
opaque vector shapes — what InDesign's flattener does at its highest raster/vector balance.

## Decision

### 1. What can be decomposed

A transparent atom (ADR 1336) is decomposed when

- the object is a fill or stroke with a translucent flat paint, a fill in a separable blend
  mode, or a group or layer (opacity, separable blend mode, not knockout with more than one
  member) whose members are opaque flat fills and strokes inside clips;
- every earlier atom whose extent overlaps it — its backdrop — is an opaque flat fill or a
  solid stroke, inside whatever clips;
- no colour is a spot colour, no member or backdrop is a gradient, pattern, picture, mesh,
  dashed stroke or overprinting object, and the pieces stay within a budget (2000).

Anything else falls back to the raster regions of ADR 1336 with the reason recorded in the
region's finding ("soft edges", "a picture lies under it", "other transparency lies under
it", "a spot colour", "an effect or blend inside it", "a non-separable blend mode", "more
pieces than the vector flattener's budget", …). `FlattenerKind::Raster` skips the decomposition.

### 2. The pieces

In paint order, for each member: its own shape over the paper, in the source colour at its
alpha — where nothing was painted the backdrop has no alpha and no blend function applies
(ISO 32000-1, 11.3.6) — then its shape inside each backdrop object it overlaps, in the colour
the two composite to. A later backdrop object's piece covers an earlier one's where both are,
as the backdrop itself does; a later member's pieces cover an earlier member's, as inside a
group; so the pieces reproduce the composite exactly. They are drawn where the object stood.

An intersection is written as **clipping paths**: the member drawn inside the backdrop
object's region and the clips either is drawn in. A stroke's region is its outline
(`paged-geom`'s `outline_stroke`), which clips by the nonzero rule it is correct under.
Computing the intersections with `paged-geom`'s Pathfinder instead lost the inner-join corners
of outlined strokes on the `transparency-targets` fixture; clipping is exact, every PDF/X
consumer intersects clips, and a member keeps its own geometry (a stroke stays a stroke).

### 3. The colours

The composite is computed in CMYK when every colour involved is process CMYK, or under
PDF/X-1a (RGB converted through the output intent first); otherwise in sRGB. The separable
blend functions (Normal, Multiply, Screen, Overlay, Darken, Lighten, ColorDodge, ColorBurn,
HardLight, SoftLight, Difference, Exclusion) are applied to additive values — an ink's
complement — and composited at the object's alpha (paint alpha, or the group's opacity), as
ISO 32000-1 11.3.5 defines blending in a subtractive space. 50 % black over 100 % yellow is
`0 0 0.5 0.5 k`; black multiplied over yellow `0 0 1 1 k`.

## Evidence

- `crates/paged-export-pdf/src/flatten/vector.rs` tests: half black over the paper, Multiply on
  complements, Screen over the paper, the anchor round trip, a stroke region's reach.
- `crates/paged-export-pdf/tests/it/pdfx.rs`: the `transparency` fixture's 50 % page draws no
  image, only the pieces with the inks above; every fixture meets the PDF/X checker with the
  vector flattener; flattened pages read against the engine's raster as the live page does.
- The InDesign comparison of ADR 1336 runs with the vector flattener (`print-x1a`).

## Consequences

- The decomposition is per object; an object over other transparency, over a picture or a
  gradient, or with a soft edge is an image. Decomposing a gradient backdrop (the composite of
  two linear ramps is a ramp of the composites for Normal and Multiply) and a spot colour
  (Separation and DeviceN pieces) are the next steps.
- InDesign's "Overprint [Black] at 100 %" output preference changes how black composites in
  its flattener (the black does not knock out the inks under it); paged does not model the
  preference, so 50 % [Black] over yellow is `0 0 0.5 0.5 k` here and `0 0 1 0.5 k` in
  InDesign's file.
