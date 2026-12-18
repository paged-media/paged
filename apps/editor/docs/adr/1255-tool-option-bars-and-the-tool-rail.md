# ADR 1255 — Tool-option bars and the tool rail: a tool's options are controls of its context

- **Status:** Accepted 2026-12-18. Implements CB-2c of
  [`direct-layout-plan.md`](../direct-layout-plan.md) (the tool-option bars of ch09 and the rail
  of ch07 and ch10) on the bar contract of [ADR 1254](1254-direct-layout-control-bar.md).
- **Scope:** extensions ADR 348, amendment 3 (plugin-sdk and plugin-api 0.74.3-canary.168,
  API_VERSION 0.2.612); `packages/shell/src/chrome/control-bar/tool-options.tsx`,
  `packages/shell/src/chrome/ToolOptionsPopover.tsx` (`ToolOptionControl`),
  `packages/shell/src/tools/tool-options.ts`; the Polygon, Pencil and Measure tools of
  `packages/tools`. Brief: ch09 (09.30, 09.31, 09.34).

## Context

A tool's options (`ToolContribution.options`, extensions ADR 322) lived in the rail's
double-click popover, Settings ▸ Tool options and, in the cockpit, one strip of the context
toolbar. The Direct Layout bar (ADR 1254) has a context for the tool in hand
(`paged.layout.tool:<id>`) but nothing filled it, so with the Polygon in hand the bar showed the
document's controls and the Polygon's sides were a double-click away. The brief puts a tool's
options on the bar (ch09, "Tool-option bars"), shows a field only while it applies (the star
inset only while Star is on), offers presets beside a field and lets a tool show what it reads
(the Measure's distance) where its options are.

## Decision

1. **A tool's options are controls of its context.** While the bar is mounted, the tool in hand's
   option fields are registered as controls of `paged.layout.tool:<id>`
   (`useToolOptionControls`): one group per tool (`paged.toolOption.<tool id>`, labelled with the
   tool's title), one control per field (`paged.toolOption.<settings id>.<key>`, so the Polygon
   and the Polygon Frame, which share one set of options, pin alike), and Reset when the tool has
   a field the user sets. They are allocated, moved into More, pinned and found by search like
   every other control, and a bundle's tool gets them without a line of bar code. Each control
   is `ToolOptionControl`, the field the popover and Settings draw, over the one tool-settings
   store: there is one value, whichever surface wrote it.
2. **`when` hides a field, and keeps its value.** A field with `when` shows only while the option
   it names has one of the listed values (`toolOptionShown`); the bar re-registers when the set
   of shown fields changes, the popover and Settings hide it alike, and the stored value stays,
   so the field comes back as it was. The Polygon's Star Inset shows only while Star is on, and
   with Star off the Polygon draws a plain polygon whatever the kept inset says (Star on with no
   inset set is Illustrator's default star, as before; a store with no Star value at all reads
   the inset alone, the behaviour before the switch).
3. **A preset is a list beside its field** that writes every value it names at once and shows
   which preset the values match, or Custom. The Polygon offers Triangle, Hexagon, Five-point
   star and Burst beside Sides.
4. **A readout is the tool's to write.** A field marked `readout` is drawn as text, never as an
   input; the tool writes it into its options (a built-in through `paged.toolSettings`, a bundle
   through `tools.setReadout`), and a length in points is shown in the document's unit (ADR 245)
   with its sign. A tool whose options are all readouts has no Reset and no Settings page, and a
   group of readouts never collapses to a label: the reading is what the tool is for. The
   surface inventory counts readouts as no setting.
5. **The Measure reads on the bar**: From and To name the edge each end lies on (the object
   under it and its nearest edge within the snap distance, or the page), Across and Down are the
   signed deltas (+ right, + down), Distance is unsigned and Angle is degrees from +x with y
   down; both edges are also labelled on the page, and the on-canvas readout uses the document's
   unit. Escape and leaving the tool clear the readouts.
6. **The Pencil shows its closing segment.** Inside Close within of the stroke's start the
   overlay draws the segment the release would add (dashed) and marks the start, by the rule the
   release applies (`PencilMachine.closesAt`), so what is shown is what is drawn.

## Consequences

- The cockpit's context toolbar keeps its inline strip of the same fields until the flip.
- Writing a readout notifies the tool's option subscribers on every measured move; the bar's
  fields read the store through `useSyncExternalStore` and only the readouts re-render.
- The Polygon's star needs Star on: a drag with only an inset set (and Star off) is a plain
  polygon. The e2e spec `gesture-polygon.spec.ts` switches Star on first.
