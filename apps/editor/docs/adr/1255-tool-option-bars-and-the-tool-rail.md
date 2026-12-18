# ADR 1255 — Tool-option bars and the tool rail: a tool's options are controls of its context

- **Status:** Accepted 2026-12-18. Implements CB-2c of
  [`direct-layout-plan.md`](../direct-layout-plan.md) (the tool-option bars of ch09 and the rail
  of ch07 and ch10) on the bar contract of [ADR 1254](1254-direct-layout-control-bar.md).
- **Scope:** extensions ADR 348, amendment 3 (plugin-sdk and plugin-api 0.74.3-canary.170,
  API_VERSION 0.2.614); `packages/shell/src/chrome/control-bar/tool-options.tsx`,
  `packages/shell/src/chrome/tool-option-control.tsx` (`ToolOptionControl`),
  `packages/shell/src/chrome/ToolOptionsPopover.tsx` (the popover and the context toolbar's row,
  their fields loaded on demand),
  `packages/shell/src/tools/tool-options.ts`; the Polygon, Pencil and Measure tools of
  `packages/tools`; the rail, `packages/shell/src/chrome/rail/` (`arrangement.ts`,
  `family-card.ts`, `SlotFlyout.tsx`, `AllTools.tsx`). Brief: ch07 (07.07); ch09 (09.30, 09.31, 09.33, 09.34, 09.36); ch10 (10.01–10.06).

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

7. **The rail has a layout, pins and a priority** (`arrangement.ts`, pure). Direct Layout's rail
   is one column, 54 px; the two columns it had are the **Expanded** preference, and the cockpit
   keeps them by default. The user pins slots, in their order, from All tools; a pinned rail
   draws the pins and, after them, the tool in hand's slot when it is not pinned (a specialist
   picked from All tools), as a temporary slot that is never written into the pins and goes when
   a pinned tool is picked. When the measured height holds fewer slots than there are, the
   Selection slot and the tool in hand stay and the others fill the rest in their order; All
   tools stays below the tools, never scrolled away, and says how many slots it holds that the
   rail does not. The arrangement is kept under `paged.toolRail.v2` (layout, pins, what a family
   opens with), a draft in All tools until Save pins; Reset rail forgets it.
8. **A slot's face is a tool the user can use**: the last used member (or the default, if the
   user chose so), never one the profile, the features or the build leave out; a slot whose
   last-used tool left the profile shows its default again (`railFaceOf`).
9. **A slot's flyout is its family's card** (ch10): the family's name and count, its tools
   across its slots by sub-section, the tools of other families that share the slot under their
   family's name, the family's note (`familyHint`) and Edit tools…, which opens All tools. A
   family is named by `ToolContribution.family`, else by the first member of its group that names
   one, else by the group's default tool. The core tools name the brief's five core families
   (Selection; Type and paths; Frames and shapes; Transform and cut; Color and view), with their
   sub-sections and notes. Draw's and Image's tools keep their slots and name no family yet: their
   families (10.07–10.21) are a later track's, so a Draw tool in a core slot (Flare beside the
   shapes, the Knife beside the Scissors) is listed with the core family until it names its own.
   The rail reads what a card lists as it draws (`familyToolsOf`); the card (`family-card.ts`), the
   flyout's items (`SlotFlyout.tsx`), the torn-off palette and a tool's option fields
   (`tool-option-control.tsx`) load on demand, prefetched by the first hover, press or focus on a
   slot, so the editor's first paint carries none of them.
10. **All tools** (loaded when first opened) lists every family by sub-section to pick a tool from
    or pin its slot, finds a tool by name or key, sets the layout and what a family opens with,
    orders the pins, and lists the planned tools, inert and without their reserved keys, under
    "Unavailable in this build" (ADR 207, amendment of 2026-12-18): no slot shows a planned tool.

11. **The Eyedropper's bar says what a sample applies.** A pixel sample sets one paint, the one
    Apply to names (fill or stroke), on the selection and as the document default, and nothing
    else; Object appearance copies the look less what the target keeps (Opacity and Effects:
    Copy or Keep, `sampledStyleKeeping` in `platform/shared/helpers`). The bar's Preview readout
    shows the last sample: a pixel's color, or what an object's look would apply, which an
    Alt+click reviews without applying it.
12. **The Zoom tool's bar is the view's.** The zoom field, the screen-mode menu and the soft-proof
    switch register for `tool:paged.tool.zoom` (`control-bar/view-tool.tsx`): the same components
    as the rail's foot and the mode switcher, so there is one zoom, one screen mode and one proof.
    The screen-mode menu takes the focus when it opens and gives it back to its button on Escape
    or a pick.

## Consequences

- The cockpit's context toolbar keeps its inline strip of the same fields until the flip.
- Writing a readout notifies the tool's option subscribers on every measured move; the bar's
  fields read the store through `useSyncExternalStore` and only the readouts re-render.
- The Polygon's star needs Star on: a drag with only an inset set (and Star off) is a plain
  polygon. The e2e spec `gesture-polygon.spec.ts` switches Star on first.
- The Direct Layout rail is narrower (54 px, one column); a user who wants the old toolbox picks
  Expanded once. The rail's foot (fill and stroke, proof, screen mode) is unchanged.
- A Draw or Image tool that should leave a core card names its family; until then the core
  cards of 10.03–10.05 list it (the regrouping those studies ask for is not done here).
