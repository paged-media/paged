# ADR 1509 — An SVG pattern is read as a pattern swatch

- **Status:** Accepted 2026-12-24. Extends 1031 and 1041.
- **Scope:** `crates/paged-svg/src/import/pattern.rs`, `import/mod.rs`; `crates/paged-geom/src/clip.rs`;
  `crates/paged-canvas/src/svg_io.rs`.

## Context

The SVG export writes a pattern swatch as `<pattern>`. The import dropped the paint, so a drawing that went
out with a pattern came back with an empty shape. The engine could not read its own file.

## Decision

1. A `<pattern>` that a fill or a stroke names becomes a **pattern swatch** (ADR 1041), placed on the item
   through `framePatternTransform`. The swatch's id is a hash of its content: equal tiles share one swatch.
2. The tile keeps its size on the page. Its artwork is read into flat shapes: transforms are baked in, clips
   are cut into the outlines, and a stroke the swatch cannot say is outlined.
3. SVG hides what overflows a tile; a swatch repeats it. Artwork the file spells out as copies across the
   tile's edges, as our export does, is read back as **one** item. Everything else is cut at the edge.
4. A frame has one pattern transform. When a stroke's pattern lies elsewhere than the fill's, the stroke
   gets a swatch of its own that carries the placement.
5. A tile holds at most 2,000 shapes, and the tiles of one import 20,000 together. Beyond that the paint is
   reported as `pattern.size`. The parser refuses a pattern that contains itself.
6. The code `pattern` (the paint was dropped) is replaced by one code per thing a tile cannot hold:
   `pattern.effect`, `pattern.gradient`, `pattern.nested`, `pattern.opacity`, `pattern.picture`,
   `pattern.size`, `pattern.stroke`.

## Consequences

- A filled and stroked pattern survives two SVG round trips. The renders differ only on antialiased edges
  (`crates/paged-canvas/tests/it/svg_patterns.rs`).
- A pattern in bounding-box units is a tile per shape size, so many shapes make many swatches.
- `paged_geom::clip` cuts a filled outline by another; other importers can use it.
