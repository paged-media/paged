# ADR 1558 — Artwork is recoloured and replaced by operations

- **Status:** Accepted 2026-12-30.
- **Scope:** `paged_wire::style_ops`, `paged-canvas` `model/vector_ops/{recolor, picture}.rs`,
  `paged_color::harmony`, and paged.draw's Recolor Artwork and Rasterize.

## Context

Recolor Artwork gathered the colours of a selection, chose new ones by a harmony rule, by reducing them or
from a colour group, made swatches and gradients and wrote every use. Rasterize replaced artwork with a
picture. Both were TypeScript.

## Decision

1. **`recolorArtwork`** takes items and settings: `way` is `harmony`, `reduce`, `library` or `map`.
   `locked` swatches and, unless `spots` is set, spot colours stay. Fills, strokes, layers and gradients
   are covered.
2. **Swatches are never changed.** The items get other swatches, so what else uses the old ones keeps its
   colour. A gradient with a changed stop becomes a new gradient. A swatch of the wanted colour that is
   there is used again.
3. **The lookup `artworkColors`** answers the colours of items, the most used first, with the items that
   use each, and what the settings would make of each, with the colours of the harmony. The panel shows it
   before anything is written.
4. **`replaceWithPicture`** takes a picture as a data address and puts it at the stacking place of the
   topmost item, then removes the items, or keeps them with `keep`. The surface renders the picture: the
   engine's canvas crate does not draw pixels inside an operation.
5. **One set of colour rules.** `paged_color::harmony` chooses the colours for documents and, through
   paged.draw's `svgRecolor`, for an SVG file that is recoloured without being opened.

## Consequences

- The colour arithmetic of recolouring (Lab distance, clusters, hue rules) is in `paged-color`.
- Likeness of colours is measured in the engine's Lab, for D50. The module measured it for D65, so two
  colours that are nearly as like may be grouped the other way round.
- The picture takes the place of the artwork in the stacking order. Before, it came to the front.
