# ADR 1254 — The Direct Layout control bar: controls per layout context, a pure allocator, one reference point

- **Status:** Accepted 2026-12-17. Implements CB-1 of
  [`direct-layout-plan.md`](../direct-layout-plan.md) (§3 "Bar contract", "Reference point",
  "Field semantics", "Target identity"; contract batch C1 of §5). Since 2026-12-19 it is the
  editor's only bar ([ADR 1251](1251-direct-layout-shell.md)). Amends ADRs 1217 §5, 256, 295, 298 and 1215 §6.
- **Scope:** the contract's controls and groups (extensions ADR 348, amendment 2;
  plugin-sdk and plugin-api 0.74.3-canary.166, API_VERSION 0.2.610);
  `packages/shell/src/chrome/control-bar/` (the allocator, the bar, its fields, target chip,
  contexts and stored arrangement, `bar-arrangement.ts`),
  `packages/shell/src/registries/controls.ts`, `packages/shell/src/state/reference-point.ts`;
  `apps/canvas/src/control-bar/` (the host's controls and the fields both bars share) and the
  `paged.control` panel. Brief: ch05; ch07
  (07.05, 07.06); ch09 (09.01, 09.03, 09.75, 09.77); ch02 task 1; R04.

## Context

The control bar was one hand-written row per selection type (`cockpit/control-bar.tsx`), with
module groups added per edit context (ADR 298). A group was one opaque component, so the host
could show it or hide it and nothing else: on a narrow window controls fell off the end, and
"More…" (ADR 1217 §5) only opened Properties. Three surfaces had their own pivot: the bar had
none (X and Y were the left and top edges, W and H kept the left edge), each geometry panel kept
an anchor in local state, and Free Transform had its own setting (ADR 295). The brief asks for a
bar the host lays out in a stable order, label over field, that gives way by whole groups, keeps
a route to every displaced control, lets the user pin and order per context, names its target,
and survives a control that fails.

## Decision

1. **Controls and groups are contributed per layout context.** A `ControlContribution` has a
   stable id, label, contexts, group, one canonical door (an object-model `property` or a
   `command`), a type, a unit policy, availability with a reason, a minimum width, a priority,
   aliases and an optional specialised render; a `ControlGroupContribution` a label, contexts,
   order and the layout fields every group has (`priority`, `collapse`, `detail`, `compact`).
   The host's contexts are `paged.layout.{empty, opening, document, object, locked, text, cell,
   loaded, tool:<id>}`; a module's edit context comes first when one is active. They are
   resolved from the editor's state, most specific first (`resolveBarContexts`, pure); the
   first is the one whose arrangement is kept. A `ControlBarGroupContribution` of the first
   version is laid out as one custom control in a group of its own.
2. **The allocator is pure** (`bar-layout.ts`, `allocateBar`): given the measured width, the
   entries in order and what each needs, it returns what the bar shows, in which form (full,
   compact, label) and what goes to More. When the entries do not fit it gives way one entry at
   a time, lowest rank first: optional parts to More; a `label` group to its label, a `more`
   group to More whole; a label to More; then overflow, which only `never` groups and the active
   one reach. Rank is the user's explicit order when there is one (the last entry goes first),
   else the host's priorities with pins above every unpinned group; the entry being edited goes
   last. Priority 0 is offered in More, search and Customize without being placed. More keeps
   the bar's order and counts its controls. While a pointer is down, a field is typed in or a
   popover is open, the bar keeps the layout it drew as long as it still fits. At 1680 px the
   text bar shows everything; at 1440 and 1366 tracking and kerning, text fill and OpenType are
   in More; at 1280 alignment is also a label (measured with the German labels).
3. **The bar** (`ControlBar`): the target chip first (the object's name or kind, a text range's
   words "Headline · 4 words", with a Frame | Text switch for a text frame), then the groups,
   label over field, a ↗ to the group's inspector section, then More and Customize. A property
   control without its own render is the shell's bar field over the inspector's door, draft and
   provenance: one operation, one draft across bar, More and inspector. A local value offers
   Reset through the engine's `clearProperty` when the client has it; otherwise the field says
   why there is no Reset, rather than faking one. The field being edited that no longer fits
   moves into More with its draft and focus; Escape reverts it and leaves More open with the
   focus on its trigger; More stays open while a field in it holds an invalid value. Each
   control renders in its own boundary: one that throws is replaced by "Reload controls", and
   the rest of the bar stands.
4. **Customize** sits at the end of the bar: search pins a control without applying it, entries
   move up and down by keyboard, and Reset forgets one context's arrangement only. The
   `paged.control` panel is the same Customize (`CustomizeBar`, study 22.05). The arrangement (`{ pins, order? }` per context) is
   stored per editor under `paged.barPins.v1` through the StorageAdapter. Migration: on first
   read, when that key is absent, the bar seeds it from layout v2's `barPins` (ADR 1251); there
   is no older bar arrangement to migrate. Layout v2's `barPins` becomes the store once the
   Direct Layout state can write it; the key is then read once more and dropped. Search's
   "Pin to bar" (the pin door, `state/bar-pins.ts`) lands in the same arrangement: while
   mounted the bar registers the door's handler; a path a control is contributed for pins that
   control, any other path pins the inspector's field for it (`property:<path>`, its editor
   chosen from the path's schema, named by the label it was pinned under). A pin keeps the
   features it names; one the editor does not offer is refused, and a stored one whose feature
   is forbidden later leaves the bar until it is allowed again.
5. **One reference point** (`state/reference-point.ts`): one of nine origins per editor,
   resolved on one item's own turned box (a mirror undone, the engine's decomposition) or, for
   several items, a group or a shear, on the selection's page box. X and Y read where the point
   is and move the selection rigidly; W and H resize about it, linked when proportions are.
   The bar, the inspector's Object section, the Transform panel and the Free Transform tool all
   read and write it, through one grid component.
6. **The host's controls** (`apps/canvas/src/control-bar/contributions.tsx`) re-express today's
   bar: Start (New document, Open, Open recent, Shortcuts); Opening (the file and the load's
   stage); Pages (‹ n / N ›, Go to by folio, Page setup from the size) and View (Bleed,
   Preview); Transform, rotation and opacity, Stroke (its ↗ the Stroke panel, where the dash,
   the gap's colour and the arrowheads are), Align for two or more, Arrange; Locked (Unlock all
   on spread); paragraph and character style, font, size and leading, tracking and kerning,
   alignment, text fill, OpenType (Ligatures on the bar; Fractions and Ordinals offered at
   priority 0, each a tag in `characterOtfFeatures` through the table the Character panel's
   chips share, `panels/type/opentype-features.ts`); Placing (the hint and Cancel); Free
   Transform's options. A field both bars show is one component, split out of
   `cockpit/control-bar.tsx`. More draws a group's offered controls in the group's own
   section when both are in More.
7. **One bar.** The workspace mounts `ControlBar` in its bar region; the one-row
   `ContextToolbar` before it was deleted with the cockpit on 2026-12-19, and the Check and
   Export workspaces' bars became contributions to this one
   (`apps/canvas/src/control-bar/modes/`).
8. **The bar loads on demand.** The bar, its
   model (allocator, contexts, entries, stored arrangement, the workspace bar), its words and
   the shared style preview are the shell's subpath `@paged-media/shell/control-bar-ui`, which
   only modules that load on demand import: the Direct Layout body, the Control panel and the
   host's controls, which register once their module has loaded
   (`apps/canvas/src/control-bar/host-controls.tsx`). The Transform panel, in no default
   layout, loads when first shown. What stays in the first load is what the cockpit draws
   too: the shared X / Y / W / H fields, the reference point and the SDK's control doors.

## Consequences

- A module can contribute property controls the host draws, moves into More and lets the user
  pin, without writing a bar of its own; an old group keeps working through the adapter.
- The study claims of this change: DL-09.01, DL-09.03, DL-07.05 and DL-07.06
  (`apps/canvas/test/control-bar/control-bar.dom.test.tsx`) and DL-R04
  (`apps/canvas/test/panels/reference-point-r04.dom.test.tsx`: the nine origins upright,
  turned, mirrored, turned and mirrored, free and linked, one undo step per edit). The brief's
  slice-2 test (`apps/canvas/test/control-bar/cross-surface.dom.test.tsx`) has no inventory
  id: one stroke weight typed in the bar, the inspector, a dialog and an embedded editor
  sends the same `set` at full precision, with one undo step and the same Mixed.
- Seams for the studies that build on this:
  - PN 18.16 (Transform): the panel already reads the one point and link
    (`useReferencePoint`, `SharedReferencePointGrid`, and `commitAxis`, `axisValue` and
    `LinkControl` from `apps/canvas/src/control-bar/geometry.tsx`), so its aspect lock works;
    the name and the inner and page-aligned labels are the study's.
  - PN 22.05 (Control): `CustomizeBar` is the panel under Direct Layout; the study's claim
    needs no further host change.
  - FC 11.22 (read-only and unavailable): the geometry fields are `NumField`s (`fieldState`,
    read-only without a commit); a lock reason or an inherited position goes through the
    field's state, not through the reference point's maths.
  - CB-2 (09.xx bars and the tool rail): a tool's options are controls in
    `paged.layout.tool:<id>` (`toolContext`), and the contract's `when`, `readout`, `preset`,
    `hints` and `expandedSurface` are there for the host to use.
- Left for CB-2: the Opening bar's cancel and late-event acceptance (09.02), the Page and
  Artboard tools' bars (09.04, 09.05), the nested-selection trail in the chip (09.10), the
  host's use of the tool options' `when`, `readout` and `preset` and of gesture `hints`,
  `expandedSurface`, the `host.widgets` Checkbox, Select and Slider with field states, the
  recovery of an image session through Reload controls (09.77), Library and Import on the
  empty bar, and drag to reorder.

## Amendment (2026-12-18): Rotation turns about the reference point; Customize quick controls

Amended 2026-12-18: the bar's Rotation (`paged.layout.rotation`, and the cockpit bar's angle)
is one field, `RotationField` (`apps/canvas/src/control-bar/geometry.tsx`), that turns one item
about the shared reference point as the Transform panel does (ADR 256, amendment of the same
date). The Control panel is titled Customize quick controls (Control stays a finder alias): its
body under Direct Layout is this bar's Customize, the one arrangement the bar reads (22.05); see
ADR 1248.

## Amendment (2026-12-18): the Prepress and Export bars' check and targets (09.72–09.74)

Amended 2026-12-18: the Prepress bar says Check failed and offers Retry when the job's check
fails, and names a report that no longer holds as the last result (its revision, job, standard
and pages), never as current (09.72). The Export bar exports what its target pills choose:
for the PDF job its main action is the next step, Review issue while a finding of a current
check stands, else Export PDF…, and switching targets writes nothing and keeps the job (09.73);
for page images it states the files, their pixel size and whether their names are unique before
the batch is enabled, with the Export inspector's settings, plan (`imageExportPlan`) and run, and
a name two pages share refuses the batch, named (09.74). See ADR 1248.

## Evidence

`packages/shell/test/chrome/control-bar/bar-layout.test.ts` (the four widths, German labels,
priority 0, pins, explicit order, the active entry, freeze); `bar-model.test.ts` (the contexts,
the group views, the adapter, path pins, the stored arrangement and its feature filter);
`packages/shell/test/state/reference-point.test.ts`;
`apps/canvas/test/control-bar/control-bar.dom.test.tsx` (each context over the real engine,
More and its draft, Customize with Fractions, the pin door, the boundary, the target chip);
`apps/canvas/test/panels/reference-point-r04.dom.test.tsx`;
`apps/canvas/test/control-bar/cross-surface.dom.test.tsx`;
`apps/canvas/test/panels/control-panel.dom.test.tsx`;
`apps/canvas/test/panels/transform-pivot.dom.test.tsx` (DL-18.16, DL-22.05);
`apps/canvas/test/panels/check-results.dom.test.tsx` (DL-09.72);
`apps/canvas/test/panels/export-bar.dom.test.tsx` (DL-09.73, DL-09.74);
`packages/tools/test/free-transform-tool.test.ts`;
`platform/extensions/packages/plugin-sdk/test/control-doors.spec.ts`.

## Amendment 2026-12-18 (CB-2a: the object and selection contexts)

- **One module per context.** The host's page-item controls leave the one contribution list
  for `apps/canvas/src/control-bar/contexts/`: the selection (`selection.tsx`), several
  objects (`multiple.tsx`), a group and a nested selection (`group.tsx`), a locked selection
  (`locked.tsx`), a placed picture and its placement (`picture.tsx`), Free Transform
  (`free-transform.tsx`) and the new objects' defaults (`defaults.tsx`), with what they share
  (`kit.tsx`, `reads.ts`, `messages.ts`). `registerHostControls` registers them beside the
  text, document and placing controls; they load with it, on demand.
- **Qualifier contexts.** What the one selected item is follows `paged.layout.object` as a
  context of its own, never first: `rotated` (its transform turns it; a mirror alone does
  not), `group`, `nested` (inside an entered group), `picture` and `textFrame`. The primary
  stays `object`, so the object bar's pins and order serve every qualifier; a control that only
  a turned item or a group has names its qualifier.
- **Locked** is read from the engine's lock facts (`client.explain`'s LockFacts: the item's
  own lock, its group's, its layer's, a parent page's or the session role's), no longer from
  `elementLocked` alone, so a locked layer selects the locked bar. The bar says the source,
  the layer, the owner and where to see it before its action: Unlock layer (the layer only),
  Unlock (the object or its group), or, where the role forbids the change, the review route
  (Comments). Unlock all on spread stays, in More and search.
- **One spacing model.** Align's spacing (`useSpacing`, `spacing`) moves into the shared
  `ALIGN_SCOPE` store the Align panel and the bar both read; `keyObjectPaused` and
  `alignSpacingOf` are the shared reads. A key object that leaves the selection pauses the
  bar's align buttons until another is chosen.
- **A scrub previews.** The bar's X, Y, W and H scrub with a preview on the page, about the
  reference point, coalesced into one undo step (`page-position.ts`'s writes take a
  `coalesce` key); Escape puts the geometry back.
- **Free Transform's amounts are previewed.** Scale (one field, or width and height when the
  reference point's W/H link is off), Rotate and Shear by drive the engine's own arms
  (`packages/tools` `previewTransform`): begun and updated, the amount shows on the page;
  Apply commits it (one undo step) and Cancel or Escape cancels it. An applied amount is
  relative: its field reads the identity again and the amount is announced beside it, so the
  tool reopened never applies it twice. Leaving the tool or the selection cancels an amount
  on show.
- **The placement.** Inside a picture frame (`paged.imageContent`) the bar edits the picture,
  not the frame: its scale and its offsets from the frame's edge in the frame's own space
  (`imageContentTransform`; none reads as the identity, as the engine's content gestures read
  it), the focal point (`frameFittingReferencePoint`), the resolution and Replace this
  placement, which counts the other frames that keep the link (`LinkFacts.sameLink`). Enter
  Placement enters the Content level the way Adjust crop does.
- **New objects' defaults** are said as such ("New objects") before their wells and are
  written through `host.objects` (the `doc` defaults' virtual paths: one undo step each).
  Restore puts back the defaults from before the last change made on the bar as a step of
  its own, so what was drawn in between keeps its paint.
- **Recovery (09.77).** Inside an edit context a failed control also says the context's edits
  are kept and offers "Review changes": the shell's way out through the context's exit
  resolver (ADR 1214), whatever the failed strip was.
- **Not built here.** The resolution reads `LinkFacts.effective_ppi`, which the engine fills
  only from the import's link metadata: a picture placed or replaced in the session reads
  "—". Table text and cell ranges (09.21, 09.22), the place cursor (09.25) and the fill
  target (09.27) are not part of this amendment.

Evidence: `apps/canvas/test/control-bar/object-contexts.dom.test.tsx` (DL-09.06, 09.07,
09.08, 09.09, 09.10, 09.11, 09.12, 09.23, 09.24, 09.26, 09.77).

## Amendment 2026-12-18 (CB-2a: the loaded place cursor and the cell range)

- **The loaded place cursor (09.25)** is the `loaded` context's module,
  `contexts/placing.tsx`, in place of the two placing controls in the contribution list. The
  pending placement (`pending-placement.ts`) carries what is loaded, the file names, and
  where a click would put it. Over the canvas the cursor asks the engine what is under it
  (`placementDestinationAt`: the drop target and the drop intent the drag-and-drop path
  resolves), and the bar and the page show the answer before the click: "Empty frame", a
  picture frame (the verb reads Replace), "New frame" on a page, the pasteboard, and the
  page number. Over a picture, New frame is the explicit other answer, a new frame with the
  picture kept. A click on an empty frame fills it; one on a picture asks the Replace
  question; one on a page makes a frame. Escape, or the bar's Cancel, puts the files down
  and restores the tool, the selection and the artwork. Several files load in turn, one
  placing each.
- **Placing is one undo step.** A new frame with its picture is one batch: `insertFrame`,
  `bindCreated` and `replaceImageBytes` on the bound handle. A picture the importer must
  decode first (PSD, say) is still two steps, rolled back together when the second fails.
- **The cell range (09.22).** The shell's table cell selection is a rectangle: its cell is
  the anchor, `focus` the far corner, and one cell is the degenerate range, so every reader
  of the cell keeps working. Shift-click on another cell of the table and Shift+arrows (four
  commands that outrank the object nudge only while cells are selected) grow it. Cells
  selected as cells are their own context, `paged.layout.cellRange`, apart from the table
  text's `paged.layout.cell`, which keeps a caret in a cell (09.21, CB-2b). Its module,
  `contexts/cell-range.tsx`, names the range in A1 terms, reads the cell style, and sets the
  fill, the vertical alignment and the stroke weight of the chosen edges (all, outside,
  inside or one side). The chosen edges are drawn on the page before the weight is written.
  Merge goes through the Table panel's merge mutation and names the order the populated
  cells' contents join in before it runs. Each edit is one batch over the range's cells, one
  undo step.
- **Not built here.** Fit on the place bar: the engine fits a frame's content only through
  the script call `paged.fitFrame` (`CanvasModel::fit_frame_mutation`), its own undo step.
  No wire mutation fits, and `placeImage`'s `fit` sets only the empty-frame fitting option.
  So a fit cannot join the placing batch, and the bar does not offer one.

Evidence: `apps/canvas/test/control-bar/place-cursor.dom.test.tsx` (DL-09.25),
`apps/canvas/test/control-bar/cell-range.dom.test.tsx` and
`apps/canvas/test/tools/cell-range.dom.test.tsx` (DL-09.22).

## Amendment 2026-12-18 (MC-g: the workspaces' bars and the module bars)

- **A workspace's context.** A workflow mode other than Design adds `paged.layout.mode:<id>`
  as the LAST context while a document is open (`modeContext`, `useBarContexts` reads
  `useOptionalWorkflowMode`). It is never primary: the selection's bar keeps its pins, order
  and target chip in every workspace, and the mode's controls join it. Their place among the
  selection's groups is their `order`; a control that applies only before a caret, or only
  with one, says so with `availability` over the contexts (the bar drops an unavailable
  control). Design adds nothing.
- **The workspace's arrangement.** The mode context keeps its own pins and order
  (`BarContexts.mode`, `BarOffer.secondary`): its groups and pins (`keptIn`) take that order
  within the places the host's order gives them, and the primary's order sorts the rest
  within theirs. Customize offers both: the primary context's arrangement first, the
  workspace's ("Content workspace") beside it; Reset clears only the one chosen.
- **Content (09.58, 09.59).** Before a caret: Story (Choose story… opens the Stories list;
  with one text frame selected, Edit <its story> places the caret at its start), Browse (the
  stories with a frame, counted), Find (Edit ▸ Find) and Manage (Paragraph styles) come
  ahead of the selection's groups; Navigation (the story before or after, its first frame
  revealed as the Stories panel reveals it) and View (Focus) follow them. No type setting is
  offered without a caret. With a caret or a range the text bar is as it is in Design (the
  same fields, order, target and range), and Story after it says whether the story fits or
  the page it runs over on, from the last composition (`StorySummary.overset`, `pages`).
- **Review (09.62).** Scope (This spread, the spread of the current page; or Document, where
  threads on text count too), Filter (Open, All, Resolved), the thread in focus ("2 of 4")
  with ‹ ›, Show pin (the camera goes to the pin's page; the selection stays), Reply (the
  Comments panel on that thread), Resolve or Reopen (one undo step; a thread the filter no
  longer keeps hands the focus to the next one) and Return (the Design workspace). The
  thread in focus is the editor's one (`focusThread`), shared with the pins and the Comments
  panel. No approval is offered: the editor has nowhere to store a decision, so the cockpit
  Review toolbar's disabled Approve, Request changes and Compare versions chips are gone.
  Review stays a placeholder mode (off the mode switcher and the workspace chooser): the
  brief's workspace chapters (03, 07) list no Review workspace.
- **A module's controls take the bar inside its context.** The Direct body's bar is the
  control bar inside an entered edit context whose module contributed controls
  (`ControlContribution`s for that context); the older context toolbar remains for a context
  without any, until each module moves (tool options inside such a context are the tool
  options track's).
- **A module's own strip is the one text bar there.** Inside an edit context whose module
  brought a strip through the older group door (ADR 298: the strip was the whole toolbar of
  its context, its type controls included), a caret adds no `paged.layout.text`
  (`moduleStrip`): Word's Home group is the text bar inside a Word document (09.60's Style,
  Font, Size, Emphasis, Lists and Paragraph), not the host's text groups beside it. A context
  without such a strip (a slide deck) keeps the host's text bar. A module that moves its
  strip to controls needs a way to say the same, which the contract does not have yet.
- **Module bars.** Word (doc ADR 613 amendment), and the other modules' amendments, record
  their own groups.

Evidence: `apps/canvas/test/control-bar/mode-bars.dom.test.tsx` (DL-09.58, 09.59, 09.62);
`apps/canvas/test/control-bar/context-bars.dom.test.tsx` (the workspace's arrangement in
Customize; the strip as the text bar); `packages/shell/test/chrome/control-bar/bar-model.test.ts`
(the mode context's place, the strip rule, the two arrangements).

## Amendment (2026-12-18): the fill target of a text frame (09.27)

Amended 2026-12-18 by the Direct Layout decisions, see [ADR 1248](1248-direct-layout-decisions.md)
(EN-3a, on engine ADR 1397). A text frame selected as an object (`paged.layout.textFrame`) brings
the group Fill target (`src/control-bar/contexts/text-frame.tsx`): "Apply to" names the paint a
colour change acts on, the text inside the frame or the frame (the fill and stroke cluster's J
state, `useFormattingAffects`); Text fill (`frameTextFillColor`: all the text the frame shows,
one write), Frame fill and Frame stroke each have a chip of their own, so the frame's stroke is
never taken for the text's; J · <other target> switches; Swap trades the frame's fill and stroke
in one step and, with the text as the target, is unavailable and says to switch first (the text
has no stroke there). At 1680 px the group stands beside Text frame, its Frame stroke in
More; with less room it gives way before Text frame and shrinks to its label, which opens the
group. In raster editing J stays the Healing tool's: a frame tool's key outranks
the host's inside its context (IMG-3, `packages/shell/test/registries/keybinding.test.ts`).

Evidence: `apps/canvas/test/control-bar/fill-target.dom.test.tsx` (DL-09.27).

## Amendment 2026-12-18 (CB-2b: the text contexts)

- **One module per text context.** The host's text controls leave the one contribution list
  for `apps/canvas/src/control-bar/text/`: a caret or a range (`range.tsx`, with `styles.tsx`,
  `font.tsx`, `ink.tsx`, `leading.tsx` and the shared `select.tsx`), one text frame and its
  overset (`frame.tsx`) and a loaded thread (`thread.tsx`), built with the object contexts'
  builders. The opening bar is `apps/canvas/src/control-bar/opening.tsx`. They register with
  the host's controls, on demand. The cockpit's one-row bar draws the same paragraph style,
  character style and family pickers.
- **Contexts.** `paged.layout.caret` follows `text` at a caret: Next text (the style held
  for the typing, `useCharacterStyleProperty`) takes the character style's place, which is a
  range's only. `paged.layout.overset` follows `textFrame` when the frame's story runs past
  it (the engine's flow facts, `useFrameFlow`). `paged.layout.thread` is the whole bar while
  a story's out-port is loaded, with `document` after it so Pages stays.
- **Three readings, kept apart.** A bar field reads unresolved ("…", read-only, nothing
  written) while its target or value is still being read, Mixed when the runs differ (by
  the field's read or the provenance read: a range whose runs differ reads null from the
  engine), and Auto when the value is computed. A local override carries a Local badge that
  clears that one property (`clearProperty`); the bar's fixed part names every local
  override of a text control (over its style; an item's geometry is always its own) however
  narrow the bar is, and a group shrunk to its label reads its values
  ("112 / 106 pt").
- **Leading's bracket.** While leading is focused, an overlay (`paged.layout.baselineBracket`)
  brackets the two baselines it spaces, from the engine's line evidence, naming the
  inherited value of a local override.
- **A missing font** is named as the text asks for it, never as its stand-in, with the face
  the engine sets it in meanwhile (`FontSummary.faces`) and Review uses (Fonts).
- **Into a frame's text.** Edit text and the target's Text level put the caret at the start
  of that frame's own text (`frameTextRange`, shared with the Character panel), not at the
  story's start.
- **Table text (09.21).** A caret or text in a table cell keeps the `cell` context (the cell
  range's, `paged.layout.cellRange`, is CB-2a's). Its module, `text/cell.tsx`, comes first:
  the cell's A1 name (the table commands' `tableCellLabel`) and Select cell, the table's own
  `paged.table.selectCell` (the caret leaves, the cell is selected and the cell range's bar
  follows). Every text group applies in a cell, Next text included (ADR 236, amended). The
  target chip's level switch reads Cell | Cell text there: Cell runs Select cell, Cell text
  the table's Edit cell text (`paged.table.editCellText`, a caret at the start of the cell's
  text); with one cell selected as a cell it reads Cell. The editor's story range conversion is
  exact in a cell: it counts the cell's own text (`cellText`, engine ADR 1348), and a caret
  there names its paragraph as one in the body does.
- **Opening.** The loading state counts the font alerts of its own load and, while the
  composition runs, offers `cancelDocumentLoad`: the engine stops (`cancelLoad`) and the
  editor forgets the document; a step of another document is not the load's.
- **A loaded thread's destination.** While loaded, the threading controller hit-tests the
  canvas under the pointer and publishes whether the frame there can take the story (not
  its source, not one that continues a story, not one with text of its own).
- **Replacing a missing font** is the Fonts panel's: Review uses opens it, and its Replace…
  names the pages it sets anew and any story it would leave overset before the one
  `replaceFont`.
- **Not built here.** The engine names no fallback face for a document opened without
  a default font (`FontFaceResolution.resolvedFamily` is null): the bar then says the
  fallback is not named. Preview — First spread on the opening bar is not built.

Evidence: `apps/canvas/test/control-bar/text-contexts.dom.test.tsx` (DL-09.13, 09.14, 09.16,
09.17, 09.18, 09.19, 09.75), `apps/canvas/test/control-bar/table-text.dom.test.tsx` (DL-09.21), `packages/shell/test/stores/document-load-cancel.test.ts`
(DL-09.02), `packages/shell/test/cockpit/loaded-thread.dom.test.tsx` (DL-09.15).

## Amendment 2026-12-19: a bar drawn wider than its estimates allocates again

The bar decides what goes to More from estimated widths. Where the drawn controls were wider (a
long readout, a coarse pointer's 44 px targets), More and Customize were pushed past the edge of
the window, at 1440 px too. The bar now compares what it drew with its room and, when it runs
over, takes the shortfall off the room and allocates once more, until the target or the width
changes. Evidence: "the chrome's pointer targets" in
`apps/canvas/tests/e2e/direct-layout/matrix/matrix.spec.ts`.

## Amendment 2026-12-19: the bar's geometry is the brief's

The bar is drawn as the brief's reference scene and its 77 toolbar pictures show it.

- **Two rows in one sheet.** `control-bar.css` holds the geometry: a label row over a 32 px control
  row, for the host's and the modules' controls alike. A local value says so beside its label and
  resets there. The ↗ to a group's inspector section ends its first label. The target names itself
  over its levels (Frame | Text), or stands alone, with its sign, when it has none.
- **A number is its outline, its value, its unit and two steppers.** The steppers are the handle of
  the drag too, so the field's text stays the keyboard's. A colour's chip and a missing font's sign
  stand inside their chooser.
- **Widths are measured.** An estimate stands only until an entry is drawn; then the bar allocates
  with what it took, and again when a value read later makes it wider. This replaces the shortfall
  rule of the amendment above.
- **A summary holds values only**, with a chip for a colour, up to 200 px. A label and a value
  together could be wider than the group they stood for.
- **Room freed by a later step goes to the highest-ranked group in More**, and no further than the
  first that fits in no form, so narrowing the bar never brings a group back.

## Amendment 2026-12-21: the OpenType controls write one feature

`characterOtfFeatures` became the engine's tag view onto a run's discrete OpenType features
(engine ADR 134, amendment 2026-12-21): what Fractions, Ordinals and the Character panel's chips
set now prints and exports. Each control writes one edit, `+frac` or `-frac`
(`featureEdit` in `panels/type/opentype-features.ts`), not the tag list with its tag added or
taken out, so a control over mixed text turns its feature on and leaves the text's other features
as they are, and one over text whose style sets other features does not spell those on the run.
A read lists the features on, ligatures and contextual alternates included, so the Ligatures chip
shows plain text as set with ligatures.

## Amendment 2026-12-29: paint and Align before rotation, and a name once

At 1440 px two objects had about 380 px free beside More while Align, which needs more in full and
had no shorter form, was in it; and turning an object put Fill and Stroke in More, because the two
sizes of a turned object outranked them. The allocator is unchanged; the declarations are:

- **Ranks of the object groups:** Fill 59, Stroke 58, Align 57, Rotation and opacity 56, a turned
  object's sizes 50. They stay under what a workspace, a picture or a text frame brings (60 and
  up).
- **Align has three forms:** in full; without the key object, which is in More; its name.
- **A name is on the bar once.** Where a control draws its own label (the Bleed switch), the row
  above it stays empty, as over a command's button; a section of More that holds one field of the
  section's name has no heading of its own.

Tests: `apps/canvas/test/control-bar/object-contexts.dom.test.tsx` ("at 1440 px …") and
`control-bar.dom.test.tsx` ("a name is on the bar and in More once").
