# ADR 371 — Live paint lists its regions and shows the gap an edit opened

- **Status:** Accepted 2026-12-18.
- **Scope:** `packages/draw-bundle/src/commands/live-paint-regions.ts` (new: a group's regions,
  the filter, the opened fills), `commands/live-paint.ts` (`livePaintArrangement` carries the
  opened faces and the gaps and reads quietly for a panel; `emitLivePaintFills` treats an opened
  face as one that no longer resolves), `commands/live-paint-preview.ts` (`livePaintGapMarks`,
  `livePaintFaceOutline`; the update's loss counts opened faces), `handlers/planar-regions.ts`
  (`PageGap`, `gapToPageSpace`), `panels/live-paint-panel.tsx`, `locales/de.json`. Rides engine
  [ADR 1395](../../../../engine/core/docs/adr/1395-an-arrangement-names-its-edges-and-reports-its-gaps.md)
  (edge ids and gaps on the planar-regions answer). Amends [ADR 356](356-live-constructs-are-recipes.md).
  Direct Layout 24.04.

## Context

The Live paint panel listed the painted faces of a group in the order they were painted, as
"Region n" by that order. Nothing listed the regions nobody had painted, so "which regions are
still empty" had no answer, and the numbers changed with the painting order rather than with
the artwork.

An edit that opened a member path (a side deleted, a path cut) left the painted region's id
in place: the engine closed the open path for the arrangement, and the next Regenerate painted
the region again, although its boundary was no longer drawn. The user had no way to see that
the edit opened a region, or where.

## Decision

**The panel lists the arrangement.** A group the selection names, or one with painted regions,
lists every face of its members' arrangement in the engine's order, so "Region n" is the n-th
face, then the recorded painted faces the arrangement no longer has. A filter row counts and
shows All, Filled and Empty (Filled is the default, which is what the panel listed before). The
arrangement is read once per document revision per member list (the link index's revision
cache), quietly: a panel read neither warns nor writes the status binding.

**An opened region is not paintable.** A face a gap opens (engine ADR 1395) is treated as one
that no longer resolves: the fill command refuses it, and the update removes its fill and drops
it from the record, with its own log line. Until the update its fill stays on the page.

**The panel says so before the update.** For each painted region a gap opens the group shows
"The edited edge opens region n. Updating will remove its <fill> fill." The update's
confirmation counts opened regions with the ones an edit retired, and names them the same way.
The rebuild button is "Update this" (it was "Regenerate").

**Show edge.** A region a gap opens offers Show edge, which draws the gap on an overlay layer:
the undrawn segment as a line and a round mark on each end that meets nothing. It changes
neither the selection nor the document. Focusing a region with no fill outlines it from the
arrangement, as focusing a painted one outlines its fill.

## Consequences

- The numbers in the panel follow the artwork: an edit that adds or merges faces renumbers the
  regions, as the arrangement does.
- Gap tolerance (closing small gaps for the user) and painting edges stay unbuilt: the engine
  reports gaps but closes none, and an edge id is a name, not a handle.
- The claim test is `packages/draw-bundle/test/panels/live-paint-gap.dom.test.tsx`; the
  geometry it uses is engine ADR 1395's `an_opened_side_is_a_gap_that_opens_its_face`.
