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
  `family-card.ts`, `SlotFlyout.tsx`, `AllTools.tsx`). Brief: ch07 (07.07); ch09 (09.04, 09.05, 09.28, 09.29, 09.30, 09.31, 09.32, 09.33, 09.34, 09.36); ch10
  (10.01–10.06).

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
   sub-sections and notes. Draw's and Image's tools keep their slots; those in a core slot name a
   family of their own module (Draw · Regions and cuts beside the Scissors, Image · Inspect and
   slice beside the Eyedropper), so the core card lists them apart, under that name. Their full
   families (10.07–10.21) are a later track's.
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
13. **The frame tools share one set of options** (09.29), `paged.tool.frame`: Ratio and Fitting,
    as host controls with a Shape switch that changes the tool within the family and a Content
    readout ("Empty"). Ratio constrains the drag of all three frame tools. Fitting is a rule for a
    later placement: the Rectangle Frame writes it as `frameFittingType` in the batch that makes
    the frame, and loads no picture; a later `placeImage` without `fit` is fitted by that rule.
    Fitting is offered on the Rectangle Frame only, because the engine keeps the rule on rectangles
    alone. A tool's option spec names one settings namespace and the Polygon Frame's is the
    polygon's, so these are bar controls, not tool options: Settings ▸ Tool options and the rail's
    popover do not list them.
14. **Frames and shapes share the polygon** (10.03). The Polygon Frame and the Polygon read one set,
    `paged.tool.polygon` (`polygonOptionsOf`): sides and star inset. A Next drag readout on all six
    frame and shape bars names what the next drag makes ("Empty 6-sided frame", "Painted 6-sided
    polygon"). Draw's Flare moves from the core's `shape` slot to a Draw slot `flare`, keeping its
    family (Draw · Repeat and space), so the shape flyout holds the core's shapes only.
15. **The Type tool's bar is the text defaults** (09.28): its two gestures (Click: Place caret;
    Drag: New frame) as readouts, then Style, Font and Size over `documentMeta().textDefaults`,
    and Reset. A change writes one `setTextDefaults` merged with the current values (the mutation
    replaces every field), one undo step; a new text frame is set in them. Both groups give way
    while text is selected, whose own controls the bar shows. The Font list is the document's
    fonts, as the Character controls' is.
16. **The Page tool acts on one page, its target** (09.04). On activation the target is the
    selection's page, else the page nearest the view's centre, else the first; a click on a page
    makes it the target (`pages/page-tool-state.ts`). The bar's Page readout ("7 of 96") and its
    Preset (A4, A3, A5, Letter, Legal, Tabloid in either orientation; Custom otherwise), Width,
    Height, Master, Insert after and Margins (which opens Margins and Columns) act on that page
    alone; the controls are host controls in a module that loads on demand. A resize writes
    `resizePage` on the one page, so a facing page keeps its size; Alt-click and Insert after write
    `insertPage` after the target. Before a page changes, hovering highlights the physical page
    under the pointer with its folio and size, and Alt adds the insertion edge in the gap after it
    ("Insert after 7"); while a bar field has focus the target stays highlighted and in view.
17. **The Artboard tool shows what a drag will do** (09.05). Board name and Snap to boards (on by
    default) are tool options; X, Y, Size and the Alt-drag hint are host controls. Before a press,
    over a handle of the selected board the tool names the handle, the edges it moves and
    "Resize" with a resize cursor; over a board, its outline, "Move" and the move cursor. A moved
    board snaps to its neighbours' edges. An Alt-drag shows the copy dashed where it would land,
    with the original outlined, and Escape ends any drag with nothing written.
18. **Shift+P names the selection's page first** (10.01): the Page tool's target, readout and
    highlight are the selection's page before any insertion, so the page an Alt-click inserts
    after is visible before it changes.
19. **The Gradient tool's bar is the fill's ramp** (09.32): what a drag sets ("Frame fill"), the
    tool's Mode, the fill's first and last stops as solid-colour chips, the selection's Angle and
    Length, and Stops…. A chip pick rewrites the shared gradient as one `editGradient`; Stops…
    opens the definition drawer, loaded on first use. Angle and Length are the shell's property
    fields over `frameGradientFillAngle` and `frameGradientFillLength`, the paths a drag writes, so
    a typed value is one undo step. Gradient Feather's bar is its opacity ramp, two tool options
    (start and end opacity, 100 → 0 by default) that every feather drag writes into its stops;
    Mesh's bar reads the selected points' colour ("Node color", or Mixed).
20. **Ramps show before release** (10.05). A Gradient Swatch drag shows the selection's stops
    along the axis at their positions, by name; a Feather drag labels each end with its opacity; a
    Mesh hover rings the point a click would add; the Eyedropper names its sample scope (Pixel
    color or Object appearance) beside the pointer. Held Space over the Feather pans and gives the
    Feather back with its opacities and the slot's remembered member unchanged.
21. **The Pen and Smooth show the next step** (10.02). From the second point the Pen marks the
    first as the close point and lights it when the pointer is over it, beside the rubber band and
    the live finish or cancel hint. Before a click over a path, Smooth shows what its tolerance
    removes: those points, the redrawn portion and a count with the tolerance in the document's
    unit, measured as the engine's simplify measures.
22. **Transforms read at the pivot; Scissors shows its cut** (10.04). While Rotate, Scale or Shear
    drags, the pivot is marked and the angle, size (in the document's unit) or skew reads before
    and after, by the engine's own arithmetic (`handlers/pivot-readout.ts`); Escape or the release
    removes it with the drag. A Scissors hover rings the point a click would cut at ("Cut here"),
    found by the planner the click uses, so the cut lands where it was shown.

## Consequences

- 09.29 is not claimed: its test places a photograph in an elliptical frame by the chosen rule.
  `paged_model::Oval` and `paged_model::Polygon` have no `frame_fitting`; the
  `PropertyPath::FrameFittingType` setter (`paged-mutate`, `apply/set_property/image.rs`) has a
  `NodeId::Rectangle` arm only; `apply_place_image` refuses `fit` on anything but a rectangle; and
  `emit_oval_image` / `emit_polygon_image` stretch the picture with no named fit. The hollow
  placeholder and painted shape previews wait for a fill primitive in the tool preview vocabulary.
- The ramps are named, not painted: the tool preview vocabulary (`ToolPreviewShape`) has no
  colour or paint fill. Smooth previews the engine's first step (points dropped at the tolerance),
  not the curve refit after it. The pivot readout reads the first target; for an item inside a
  group, Scale reads its page axes where the engine uses the group's.
- `GestureHandler.hints()` (the Pen, Eyedropper, transforms, Smooth and Scissors give them) are
  read by plugin-sdk's gesture DSL only; the shell shows no hint area yet, so the on-canvas labels
  carry the studies.
- 09.28's Leading and Columns are not on the bar: `TextDefaults` and `Mutation::SetTextDefaults`
  hold no leading and no column count, and `insertTextFrame {pageId, bounds}` takes no columns.

- Writing a readout notifies the tool's option subscribers on every measured move; the bar's
  fields read the store through `useSyncExternalStore` and only the readouts re-render.
- The Polygon's star needs Star on: a drag with only an inset set (and Star off) is a plain
  polygon. The e2e spec `gesture-polygon.spec.ts` switches Star on first.
- The Direct Layout rail is narrower (54 px, one column); a user who wants the old toolbox picks
  Expanded once. The rail's foot (fill and stroke, proof, screen mode) is unchanged.
- A Draw or Image tool in a core slot is listed on that core card under its own module's family;
  the regrouping of the module families (10.07–10.21) is a later track's. Draw's Flare has left
  the core's shape slot (decision 14).

## Amendment (2026-12-18): Draw's and Image's own families (Direct Layout 10.07–10.21)

Decision 9's "later track" is this one (MC). Draw's and Image's tools now sit in the brief's
families, one slot each, written in one table per module (`tool-families.ts` in
`modules/draw/packages/draw-bundle/src` and `modules/image/glue/src`):

- **Draw** (10.07–10.12): Anchors and paths (with Selection and reshaping: Lasso Select, Reshape,
  Type on a Path), Vector brushes (apart from the anchor tools), Regions and cuts (Shape and cut),
  Liquify, Repeat and space (Perspective) and Symbols (Selected instance: 9-Slice Guides). They
  leave the core's Pen, Pencil, Transform and Type slots; the Knife alone stays beside the
  Scissors, so both cards link the two. Each family's note says what its tools act on (Symbols:
  the Symbolism tools change the selected instances, 9-Slice Guides the symbol).
- **Image** (10.13–10.21): Selections, Pixels and crop (Move pixels leads), Brushes and history,
  Erasers and fills, Repair (the Healing brush its face), Tone and detail, Image paths, Shapes and
  type, and Inspect and slice (which leaves the core's Eyedropper slot, Slice under Image output).
  The image context claims every one of the 53 tools, so a tool picked from a family card, by its
  key or by name keeps the image open; the twelve its list left out are in it.
- **The rail.** A slot leaves the rail outside a context only when every tool it offers is a plugin
  tool a context claims, and a context's cluster holds only such slots: Draw's Anchors and paths
  works on the page and inside a vector graphic, and stays. Inside a context that restricts the
  rail, a slot's face is a member that works there. A family card stands inside the window: down
  from its slot or up from it, whichever has the room, scrolling when taller (10.12 at 800 × 600).
- **Glyphs.** A tool may carry its own glyph (`ToolContribution.iconSvg`, extensions ADR 348,
  amendment 5); the rail draws it in place of `icon`. Image's tone and detail tools each have one,
  drawn to the icon rules, in the module's bundle.


## Amendment (2026-12-19): Draw's regions, Liquify brushes and repeats (Direct Layout 10.07–10.11)

- **The face before the click (10.09).** A preview path may carry a fill (extensions ADR 348,
  amendment 6). The preview overlay draws the region a click acts on in the snap colour, the faces
  a drag merges in the guide colour and the faces it removes in the target colour, all
  translucent; a paint is drawn as itself, and a face with a hole even-odd. Live Paint Selection
  and the Bucket fill the face under the pointer (the Bucket in the paint it will apply), and the
  faces Selection picked stay marked on a retained layer until the next press. Shape Builder fills
  the faces a drag merges, or with Alt removes.
- **One tool pinned alone (10.10).** A pin may name a tool (`tool:<id>`) instead of its family's
  slot. All tools offers it beside every tool that shares a slot ("Pin Twirl alone"). The rail
  draws such a pin as a slot of its own, lit while that tool is in hand; the tool in hand adds no
  temporary slot for its family then, and a short rail keeps it. A palette torn from it is its
  family's. Each Liquify brush is its own tool with its own settings; a tool option shows its
  default while unset (extensions ADR 348, amendment 7), so a brush's settings read what it uses.
  Escape discards a preview without a write.
- **The target before the tool (10.11).** The Repeat tool's bar says what to select when the
  selection holds no repeat, and where a repeat is made (Draw ▸ Repeat). A handle drag writes the
  steered parameters through the object model, as the bar does, so the rebuilt instances join the
  write's undo step: one undo restores both.
- **The point and the story before the click (10.07).** Add Anchor Point shows the point it would
  add, hollow; Delete and Convert fill the one they would take and name the outcome. Type on a Path
  takes the story of the selected text frame, previews it on the path under the pointer and, after
  a click, keeps the preview there until Enter, a second click or Attach story writes it; Escape or
  Cancel leaves the story in its frame (draw ADR 370, amendment of the same day; the engine moves a
  framed story since its ADR 1398).

## Amendment (2026-12-19): Image's families say what they act on (Direct Layout 10.13–10.21)

The families of the amendment of 2026-12-18 now carry what the studies ask of their bars and
previews, in `modules/image/glue`:

- **Selections (10.13).** Object selection takes the bar's Combine (Replace, Add, Subtract,
  Intersect) as its base, as every selection tool does; a held modifier still wins for one
  gesture. With no local model that segments (`ml.segment@1`, live), Select Subject, Select Sky
  and Object selection ask nothing and change nothing: the status says how to enable one
  (Settings ▸ Models) and what selects by hand. Object selection's bar reads the same, follows the
  registry as models come and go, and carries Quick selection beside it (an `action` control
  running the host's `paged.tool.activate.<id>`).
- **Pixels and crop (10.14).** Move, Transform, Crop and Perspective crop lead with a header after
  the Target: the layer, the selected bounds and the output size in image pixels (the crop rect,
  the quad's upright size, else the canvas). The crop machine reports its changes for it.
- **Where it lands (10.15, 10.16, 10.20).** The painting, erasing, filling and shape tools and the
  image's Type lead with one header after the Target (`glue/src/bar/landing-bar.tsx`): the active
  layer, and that it is locked; then what the family adds.
- **Brushes and history (10.15).** The History brushes' source is chosen on the bar from the
  opened state, the state before the last edit, every snapshot and every kept step (the tool
  option offered the first two). Beside it stands what that state can bring back, as bounds, and
  the same pixels are outlined on the image while the brush is in hand. On a mask, on a layer
  without pixels, or with the state no longer kept or of another size, the bar says why and the
  press paints nothing. A tool held over an image tool (Space for the Hand) hands back the same
  handler and activates nothing, so an image tool now keeps its place on the frame, its outline in
  progress and its open crop through it; before, the brush came back unable to paint.
- **Erasers and fills (10.16).** A locked layer says so before the engine is asked for anything,
  for every stroke and fill. A layer whose transparency is locked refuses the erasers with that
  reason. With the pointer at rest the Magic eraser outlines the pixels a click clears and the
  Paint bucket shows its region in the image's colour, both inside the selection. The bar shows
  the colours a fill lays down and the area it takes. A fill lands where the Target says: on a
  mask, in the mask (image ADR 487, amendment of the same day).
- **Shapes and type (10.20).** Shape, Path or Pixels is a tool option on the bar before the drag;
  the header reads "New layer above …" for Shape and the image's size (and its resolution, when it
  declares one) for Pixels. The image's own text field takes every key typed in it.
- **Image paths (10.19).** Path selection and Direct selection read the work path's operation.
- **Inspect and slice (10.21).** The Slice tool previews the next slice's outline, name and bounds
  before the release (`setToolPreviews`), and the overlay labels each slice with both; the name is
  the engine's next `slice_NN`.

Consequences:

- Painting, toning, filling and moving pixels are the engine's WebGPU kernels and have no CPU
  path. 10.13 (the unsaved stroke), 10.14, 10.15, 10.16, 10.18 and 10.20 run in
  `tests/journey/plugins/image-families.journey.spec.ts` on the local `journeys-gpu` lane (real
  Chrome), which gates nothing and skips elsewhere; the DOM rigs cover the bars, the cards, search
  and the keys around them. The refusals, the source's reading, the region previews and the
  handler kept through the Hand need no device: `modules/image/glue/test/dl-image-families.dom.test.tsx`
  and `test/shell/dl-image-families.dom.test.tsx` check them in CI.
- The standard editor rig (`test/shell/support/standard-editor.tsx`) makes its blank document the
  shell's open document and can mount the Direct Layout workspace, so a tool's bar context is
  the one a designer sees.

## Amendment 2026-12-19 — the foot's targets, and what gives way in a short window

The rail's foot (fill and stroke, proof, screen mode) has one target of 28 px per control, 44 px
for a coarse pointer (ADR 294, amendment of the same day), in one column beside the single rail
and in two beside the expanded one. It is taller for it, so it gives way to the tools: they take
the height of all their slots up to seven tenths of the rail, and the foot scrolls in what is
left. The height the dividers take is that of the clusters drawn, so a short rail shows every
tool it has room for. Evidence: `apps/canvas/test/shell/tool-rail.dom.test.tsx`.

## Amendment (2026-12-19): a short rail keeps the tools of the context entered

On Direct Layout's one column, a 1280 × 720 window holds about eight slots. Filled in rail order,
they were the page's tools, so inside an image none of the image's was on the rail. Inside an edit
context that declares tools (`toolIds`), a short rail now keeps Selection and the tool in hand,
then Direct Selection and the slots whose face is one of the context's tools, then the others in
their order. A pinned rail stays the user's. Evidence: `packages/shell/test/chrome/rail/arrangement.test.ts`
and `apps/canvas/tests/e2e/edit-context-chrome.spec.ts`.

## Amendment 2026-12-19: the foot of the rail is the two wells and Settings (the brief's §03)

On Direct Layout the foot holds the fill and the stroke well, overlapping as the brief draws them,
and the gear that opens Settings, which stays at the bottom however short the window is. The wells
keep 28 px targets where they overlap. The swap in their corner is 16 px: `X` does the same, and the
picker that a well opens has it at full size beside the default colors, None, the last color and
gradient, what the colors affect, and the switch to the defaults of new objects. A "T" on the fill
well says the colors affect the text.

Screen mode and soft proof are no longer in the rail. Proof ▾ of the document row has them, says by
its color when the mode is not Normal, and the Zoom tool's bar has them as before.

## Amendment (2026-12-21): what this record still said was waiting

Three statements above no longer hold; they stay as written, and this says what changed.

- **The module families (10.07–10.21) are no longer a later track's.** Draw's and Image's own
  families came with the amendments of 2026-12-18 and 2026-12-19, and 10.07 (the point and the
  story before the click) with the engine moving a framed story (engine ADR 1398).
- **The tool preview vocabulary has a fill.** A closed preview path may carry one since extensions
  ADR 348, amendment 6 (10.09), and 09.29 is claimed: an oval or polygon frame carries the fitting
  rule and crops the picture by it (`test/tools/dl-frames-and-type.dom.test.tsx`, after engine ADR
  1398). The ramps are still named rather than painted.
- **Image's GPU-only families are gated.** 10.13 to 10.16, 10.18 and 10.20 run every night in the
  showcase's macOS job (`editor-showcase-nightly.yml`, real Chrome with WebGPU) with
  `PAGED_REQUIRE_GPU=1`, which fails a test that finds no WebGPU instead of skipping it
  (`gpuOrSkip`, `tests/journey/plugins/image-helpers.ts`). Elsewhere they still skip, saying so.

## Amendment (2026-12-29): the Page tool resizes from an edge or a corner

A drag anywhere on a page resized it, with the release as its new bottom-right corner, so a press
meant for something else changed the page. Now (item 16,
[ADR 1260](1260-live-selection-geometry-and-handle-rules.md)):

- **Within 6 screen px of an edge or a corner** the tool shows its resize cursor and a drag moves
  that edge by as much as the pointer moves. The opposite edges stay; no side gets shorter than
  72 pt. A page placed on the canvas keeps its content where it lies, as with the Artboard tool.
- **A drag inside the page changes nothing.** A click still makes the page the target, and Alt-click
  still inserts one after it, both on a page only.
