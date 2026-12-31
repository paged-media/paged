# ADR 1557 — Instances of symbols are changed by operations

- **Status:** Accepted 2026-12-30.
- **Scope:** `paged_wire::style_ops`, `paged-canvas` `model/vector_ops/symbols.rs`,
  `paged_vector_ops::symbolism`, and paged.draw's symbol commands and symbolism tools. Extends ADR 1039.

## Context

Symbols and their instances are in the engine (ADR 1039). Replacing the symbol of several instances, taking
back their scaling, and the eight symbolism tools were batches of property writes made in TypeScript.

## Decision

1. **`replaceSymbol`** gives instances another symbol, or with `resetTransform` their own size and angle
   again, where they are.
2. **`spraySymbol`** scatters instances along a line. The scatter comes from a seed, so the same call
   places the same instances. One call places at most 2000.
3. **`brushSymbols`** is one drag of a brush that shifts, scrunches, sizes, spins, stains, screens or
   removes the instances under it: those named, or all of the page that are visible and unlocked.
4. The lookup `outlines` shows both as the boxes of the instances, for the preview of the tools.

## Consequences

- A script can scatter and arrange instances as the tools do.
- A drag that would place more than 2000 instances is refused with the number.
