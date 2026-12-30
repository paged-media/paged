# ADR 1550 — Drawing operations on paths

- **Status:** Accepted 2026-12-30.
- **Scope:** `paged-vector-ops` (new, L2), `paged_wire::vector_ops`, `paged-canvas`
  `model/vector_ops.rs` and `model/vector_ops/paths.rs`, `paged-script` `vector_ops.rs`, the lookup
  `outlines`, and paged.draw's path commands and tools. Applies PM-0026 and PM-0014; extends
  ADR 1529 (composite edits).

## Context

The knife, the path eraser, the join and reshape tools, compound paths and the shape builder read
the document in TypeScript, worked the result out there and sent a batch. No script, command line,
MCP client or job could ask for them. Two of them needed the document to lend a hand: the knife
inserted thin strips, asked for the arrangement and took the strips back with an undo; the shape
builder did the same with polygons that stood for ovals. An edit that landed in between cost a
second undo step.

## Decision

1. **Eleven mutations**, each with the script function of its name: `reversePath`,
   `averageEndpoints`, `makeCompoundPath`, `releaseCompoundPath`, `convertToPath`,
   `createOutlines`, `cutPathsAlong`, `erasePathsAlong`, `joinPathsAlong`, `buildShapes`,
   `reshapePath`. They lower to wire mutations when they apply (ADR 1529), so each is one undo step
   and is refused as a whole, in a sentence that names it.
2. **The geometry is a crate of its own**, `paged-vector-ops`: contours in `f64`, no document, no
   engine model. It is tested without either and builds for wasm.
3. **Positions are read in the spread.** A line is given in a page's points; an item on the facing
   page that the line reaches takes part. Named items are the only ones touched when a caller names
   some; else the line decides, and locked items are left alone.
4. **A piece keeps the item's whole look.** Cut, erased and released contours are written with
   `splitPath` (ADR 1506), so a piece keeps effects, strokes and its place in the stacking order.
5. **Nothing is inserted to measure.** The arrangement is computed from the outlines themselves,
   ovals and turned items included.
6. **A tool's preview is the operation asked, not done.** The lookup `outlines` takes an operation
   and a page and answers the outlines it would draw, in the page's points, or why it would be
   refused.

## Consequences

- Scripts, the command line, MCP, jobs and plug-ins cut, erase, join and build shapes with the
  editor's results. paged.draw keeps the gestures and sends one operation.
- Paths with different transforms join, and an oval takes part in the shape builder without a
  stand-in.
- A `framePath` write that names no open contour leaves the path's list of open contours empty, so
  its undo restores the document exactly.
