# ADR 261 — Insert ▸ Rectangle and Ellipse draw what the drawing tools draw

- **Status:** Accepted 2026-10-20.
- **Scope:** `apps/canvas/src/insert-commands.ts` (`paged.insert.rectangle`,
  `paged.insert.ellipse`), the graphic default in `packages/tools/src/handlers/shared.ts`, the
  parity suite's `insertFrame/command` and `insertOval/command` cases.

## Context

Finding PAR-6: Insert ▸ Rectangle and Insert ▸ Ellipse (the menu command, and
`editor.runCommand` of it) make the frame with a 1 pt `Color/Black` stroke, while `insertFrame`
and `insertOval` on every other surface (the wire, `host.objects`, `paged.insertFrame`,
`paged invoke`, MCP) make it unstroked. The finding asked for one object from every surface:
either the engine applies the default, or the menu does not.

In InDesign a shape drawn with a tool takes the `[Normal Graphics Frame]` object style (no fill,
a 1 pt black stroke), while placed graphics and frames made by import or by plugin output do
not gain an outline. The editor already draws that distinction (`shared.ts`, "The graphic
default"): the drawing tools paint their own shape in the insert's batch, only while the
document has no defaults of its own, and the primitive inserts stay unpainted because Place,
plugin output (chart bars, barcode bars, web frames) and scripts mint through them.

## Decision

- The Insert menu's Rectangle and Ellipse are the drawing tools reached from a menu: they make
  the tool's shape, painted as the tool paints it. They are not the `insertFrame` /
  `insertOval` primitive under another name.
- The primitive stays unpainted on every surface. Neither side changes.
- PAR-6's Expected ("the same frame from the menu as from host.objects") is wrong on
  reflection. The parity suite keeps its `insertFrame/command` and `insertOval/command` cases,
  and their `ui.command` / `automation.command` doors stay marked, now as this documented
  difference rather than a defect: a change that made the two agree would fail them and come
  back here.

## Consequences

- No product change. The conformance index records PAR-6 as decided by this ADR.
- A script or plugin that wants the drawn look applies the stroke itself, as an InDesign script
  sets `strokeColor` and `strokeWeight` on what it adds.

## Amendment 2026-12-29: the default applies part by part, and the wells show it

Seen in the running editor: with nothing selected the control bar said "Stroke: None", and the
next rectangle had a 1 pt black stroke.

- **Part by part.** "Only while the document has no defaults of its own" meant that one chosen
  part switched the others off: choosing a fill for new objects took away the stroke. Each part
  (fill, stroke colour, stroke weight) is now settled for itself: the document's default, else
  the document's `[Normal Graphics Frame]`, else InDesign's (no fill, `Color/Black`, 1 pt). A
  tool writes the parts the document has no default for; the engine applies the rest. An
  InDesign document names all three, so nothing changes there.
- **None is a choice.** None as the default for new objects is written `Swatch/None`. An unset
  default means "not chosen" and falls back as above.
- **What is shown is what is drawn.** With nothing selected, the control bar, the rail's fill and
  stroke wells, the Swatches panel and the Color panel show these values, through one function
  (`newObjectPaint`, `platform/shared/helpers`) that shares its rule with the one the tools and
  the Draw module write through (`resolveGraphicPaint`).

Tests: `platform/shared/helpers/test/graphic-default.test.ts`,
`packages/tools/test/shared-and-snapper.test.ts`,
`packages/shell/test/commands/fill-stroke-commands.dom.test.tsx`,
`apps/canvas/test/control-bar/object-contexts.dom.test.tsx`.

## Amendment 2026-12-31: the difference is held exactly

The four doors ran as expected failures, which any other difference would have satisfied too. They now
pass on exactly this one: the stroke's colour (`Color/Black`) and its weight (1 pt), nothing else
(`parity/findings.ts`, `decided`).
