# ADR 1251 — The Direct Layout shell: its regions, grouped docks and layout model v2

- **Status:** Accepted 2026-12-17. Implements the plan's W0.5 (the flag) and SH-1 (the first
  half of the new shell) of [`direct-layout-plan.md`](../direct-layout-plan.md). Since
  2026-12-19 Direct Layout is the editor's only workspace: the flag (decision 1) and the
  cockpit body (decision 2) are gone; see the last amendment. Amended 2026-12-18: a removed
  lock target.
- **Scope:** `packages/shell/src/layout/direct/` (the body, its header, document row, docks and
  shelf, the flag, the layout model and its store), `packages/shell/src/layout/ShellServices.tsx`
  and `packages/shell/src/cockpit/CanvasColumn.tsx` (shared by both bodies), the region ids
  (`profile/types.ts`, `@paged-media/editor`'s `RegionId`), `apps/canvas/src/app/mount.tsx`.
  Supersedes ADRs 002, 265 and 271; amends ADR 274. Brief: ch03, ch07 (07.01–07.04,
  07.10–07.12).

## Context

ADR 1247 adopts the Direct Layout brief and lands it behind the profile feature
`workspace.directLayout`; ADR 1248 resolves its conflicts with the accepted records: grouped
docks with their own tabs replace the one tab strip per dock and the panel rail (ADRs 002, 265,
271), the document row and the shelf join the regions (ADRs 259, 274), and the arrangement is
stored per workspace. The new shell has to run beside the cockpit, over the same document, until
the flip.

## Decision

1. **One flag, read once.** The body is chosen when the shell mounts (`layout/direct/flag.ts`).
   A host profile's own `chrome:workspace.directLayout` decides in every build (the profile
   grammar's `<kind>:<id>` for `workspace.directLayout`; its `false` wins); it is opt-in, so a
   glob such as `chrome:*` never starts it. A development or test build (`TEST_AFFORDANCES`,
   `DIRECT_LAYOUT_PREVIEW`) also honours `?workspace=direct` when no host profile is given and
   Edit ▸ Settings ▸ "Direct Layout workspace (preview)", stored per editor through the
   StorageAdapter as `paged.workspace.directLayout`. A production build ignores both and does not
   offer the toggle (ADR 207, amendment of 2026-12-17; ADR 1248, DL-D6). The canvas hands its
   surface to the worker once, so the toggle applies at the next start.
2. **Two bodies, one editor.** `ShellChrome` renders `CockpitBody` or `DirectBody` with the same
   `ShellBodyProps`. Both use the same canvas column (`CanvasColumn`), notices and services
   (`ShellNotices`, `ShellServices`: palette, dialogs, controllers, toasts). There is no second
   document model. Each body binds the editor's panel placement (`cockpitActionsOf`): the
   Direct Layout provider opens a panel in its group, in the group it was closed from, or as a
   temporary tab on the side it asks for, and bridges the cockpit state the context toolbar and
   the Properties panel read.
3. **The regions.** At Standard density:

   | Region | Size | Landmark | Holds |
   |---|---|---|---|
   | `header` | 48 px (`--chrome-header-h`) | banner | brand, the MenuBar, search (opens the palette), workspace selector, Export split button, theme |
   | `document-row` | 36 px | group, with a breadcrumb `nav` | document tabs slot, document › page › selection, SaveStatus, Undo and Redo, Proof ▾ |
   | `bar` | the context toolbar's height | — | the context toolbar, until the control bar (CB) |
   | `tool-rail` | the rail's width | navigation | the tool rail |
   | `left-dock` | 246 px | complementary | [Pages, Masters] over [Layers, Stories] |
   | `canvas` | the rest | main | rulers, viewport, controllers, status items |
   | `right-dock` | 314 px | complementary | [Styles, Library], [Paragraph, Text wrap], [Swatches, Color, Stroke] |
   | `shelf` | 40 px | contentinfo | drawers (Preflight with its state, Links, Data, Find results), page ‹ n / total ›, Fit ▾, zoom, full screen, All panels |

   Each carries `data-dl-region`; a panel's tab and content carry `data-dl-id`, its
   registration id. `shelf` and `document-row` join `REGION_IDS` and the public `RegionId`. For
   the deprecation window `mode-bar` stays an alias of the shelf and `panel-rail` of the groups'
   tab strips: a profile that removes either removes its Direct Layout counterpart.
4. **Grouped docks.** A group is a panel on the dock bed's gutter (`--pg-dock-bed`,
   `--density-dock-gutter`) with `--shadow-contact` on `--pg-group-perimeter`; its header (38 px,
   `--pg-panel-header`) is a tablist with one tab stop, the arrows, Home and End, Delete closing
   the tab; the active tab has a 2 px underline and no bevel. "+" adds a panel to the group, the
   pin keeps the shown panel open, "⋯" closes it. Contents render through the panel registry
   (`PanelHost`) and stay mounted in a hidden `<Activity>` (ADR 240). A tab whose panel is not
   registered or not offered is not drawn, and stays in the stored layout.
5. **Layout model v2.** `paged.layout.v2` in the editor's StorageAdapter, scoped like the
   cockpit's blobs:
   `{schemaVersion: 2, workspaces: {<name>: {docks: {<side>: {width, groups: [{id, active, tabs:
   [{id, order, height, pinned, temporary}]}]}}, lastGroup}}, barPins, toolPins, collapsed,
   autoCollapsed}`. A workspace is named by the workflow mode until named workspaces exist. It is
   read field by field: unknown ids and fields are kept, a panel lives in one group, and what is
   not a v2 layout falls back. Without one, `paged.cockpit.v1` and `paged.cockpit.docks.v1` are
   migrated by panel id on a copy: each mode becomes a workspace with the brief's groups, the
   mode's open tabs without a home join one restored group in their order, the active tab is
   raised, widths and the left pin are kept. The v1 blobs are never written or deleted while both
   shells exist. Auto-collapse is never stored.
6. **The workspace's own history.** Adding, closing, pinning and moving a tab are undo steps of
   the workspace, apart from the document's (Window ▸ Undo workspace change,
   `paged.workspace.undo` and `.redo`); showing a tab, opening a panel from a command and resizing
   a dock are not. A storage that refuses a read or a write is reported once; the arrangement
   stays for the session.

## Consequences

- The cockpit is unchanged for every user until the flip; the Direct Layout body runs in
  development and test builds and for a host that opts in.
- The responsive collapse rule of ADR 1208's amendment is not part of SH-1, so ADR 1208 is not
  amended yet; the Direct Layout docks open at the brief's 246 and 314 px and their dividers
  restore those widths.
- What SH-2 builds on this: responsive allocation (bar groups to More, then labelled rows;
  `autoCollapsed`), docking by drag or keyboard, Move panel…, the All panels picker with owner,
  location and aliases (the shelf's list and the group's "+" are plain lists today), Locations,
  the Focus workspace's per-region preferences, Lock to object, and named workspaces (07.04).
- Studies DL-07.01 to DL-07.04 and DL-07.10 to DL-07.12 are not claimed: their acceptance tests
  need SH-2. The configuration ids `DL-C-paged.cockpit.v1` and `DL-C-paged.cockpit.docks.v1` are
  claimed by `packages/shell/test/direct-layout/layout-store.test.ts`.

## Evidence

`apps/canvas/test/shell/direct-layout.dom.test.tsx` (the flag in each build, the regions and
landmarks, the groups with a missing panel absent, the tab strip's keys, workspace undo and
redo, the editor's panel placement, the aliases, the shelf's drawers);
`packages/shell/test/direct-layout/` (`flag.test.ts`, `layout-model.test.ts`: the migration
table, unknown ids and fields, the round trip, auto-collapse; `layout-store.test.ts`: storage,
scope, refusal, the v1 blobs untouched); `packages/editor/test/conformance.ts` (`RegionId`).

## Amendment 2026-12-17 (SH-2): the interactive half

SH-2 builds the interactive half of the shell on SH-1's regions and store, behind the same flag.

1. **Docking (DL-07.02).** A tab dragged past 6 px previews its place with an insertion line and
   a label over every destination: a tab strip's gap, above or below a group, the bed below the
   last group, and a closed or empty dock, which opens a transient destination while the drag
   lasts. Escape restores and adds nothing; a drop is one workspace undo step that focuses the
   moved tab and offers Undo. Window ▸ Move panel… (`paged.workspace.movePanel`) and the tab's ⋯
   menu offer the same destinations as a form. Between two open groups a separator resizes the
   upper one (role `separator`, its value, the arrows, Home, End, Enter), never under the group's
   working minimum; the height belongs to the tab on show and is stored in v2. Undo of a step
   keeps the sizes set since (`carryUnrecorded`): sizes stay no steps, as in SH-1.
2. **The responsive allocator.** One pure function on the root's measurements (ADR 1208,
   amendment of 2026-12-17); what it hides is memory only. A dock that is closed or a drawer
   keeps its panels mounted in one tree, so a panel's own state survives it.
3. **All panels (DL-07.01).** One picker (`chrome/PanelPicker.tsx`) from Window ▸ All panels…,
   the shelf and a group's "+": profile-filtered before ranking, with each panel's owner and
   location; an open panel's existing tab is shown and focused, never duplicated.
4. **Named workspaces (DL-07.04).** Saved in v2's `workspaces` under their names, with their mode
   and the pins they include; `selected` records which one each mode shows. Save as, Rename,
   Delete and Reset (with a preview of what changes) are workspace undo steps, from the header's
   selector and Window ▸ Workspace; choosing a workspace is not. A taken name offers Replace,
   with what replacing changes, or another name. A mode's own id never becomes a named workspace.
5. **Lock to this object (DL-07.03),** per panel and per session, through
   `state/target-identity.ts`, which also guards a late answer against a target that changed.
6. **Locations (DL-07.10),** the navigation history's entries as locations (ADR 1211, amendment
   of 2026-12-17), and the three concepts (the viewed spread, the page selection and the object
   selection) with their own marks and names.
7. **The Focus workspace (DL-07.12)** keeps the regions chosen, and the shelf says what the
   layout checks found and when (DL-07.11 waits for PN-1's results tied to a job).

The Direct body's own menu rows (Window ▸ All panels…, Move panel…, Workspace ▸ …, View ▸ Focus
workspace options…) are registered by the body with their paths, as SH-1's Window ▸ Undo
workspace change: a placement table's row would be an orphan in the cockpit body, whose menu
tree the snapshot test reads. They move into the placement tables at the flip. Studies DL-07.01,
DL-07.02, DL-07.03, DL-07.04, DL-07.10 and DL-07.12 are claimed by their component tests in
`apps/canvas/test/shell/direct-layout-*.dom.test.tsx`.

## Amendment 2026-12-18: undoing a reset brings its widths back

Sizes stay no undo steps: undoing a move keeps the widths and heights set since
(`carryUnrecorded`). A workspace reset is the exception, because it sets the sizes itself: the
history records that the step set them (`record(before, label, sizes)`), and Undo or Redo of such
a step brings back the sizes it replaced or set, with the tabs and the pins (the brief's 08.09:
"Undo a workspace reset and confirm pins and widths return"). Evidence:
`apps/canvas/test/shell/direct-layout-picker.dom.test.tsx` ("DL-08.09") and
`packages/shell/test/direct-layout/docking.test.ts`.

## Amendment (2026-12-18): a lock whose target is removed (Direct Layout §32, Removed target)

Amended 2026-12-18 by the Direct Layout decisions, see [ADR 1248](1248-direct-layout-decisions.md):
the strip names the missing target in its heading; the locked panel's controls sit in a
disabled, inert fieldset, so nothing is written and no other object takes the edit; it offers
Follow selection, the page that held the target ("Show page N"), and Copy value where a value is
known. Tests: `apps/canvas/test/states/action-removed-target.dom.test.tsx` (`DL-S-removed-target`).

## Amendment 2026-12-19: a cockpit profile's regions, and the publication's readiness

1. **`header` set to null hides the document row too.** The cockpit's header holds the
   document's name and its save state, which the document row holds here, so a host that
   removed one means the other. `document-row` set to null hides only the row.
2. **Undo and Redo stand once.** A header list that names `paged.editor.undo` or
   `paged.editor.redo` takes it out of the document row.
3. **The page strip** (`canvas.thumbnails`) shows where the profile has neither the left dock
   nor the shelf: nothing else shows the pages there (the `viewer` and `template-fill`
   presets). With either, the Pages group and the shelf show them, and there is no strip.
4. **The form region** of a fill profile is drawn as in the cockpit
   ([ADR 294](294-the-fill-presets-on-phones-and-tablets.md), amendment of 2026-12-19).
5. **The publication's readiness** ([ADR 1236](1236-the-publication-contract.md)) follows the
   save status in the document row when the document carries a contract.

Evidence: `apps/canvas/test/shell/regions.dom.test.tsx`.

## Amendment (2026-12-19): a mode's workspace opens with the mode's panels

Until now every workflow mode opened with the same docks, so choosing Check showed none of its
panels. A workspace that was never changed now opens with the panels its mode names
(`ModeContribution.slots`, the cockpit's own list, so both bodies agree):

- A panel the reference groups hold is shown where it is (Content shows Stories in the Layers
  group). The others lead their dock in one group of the mode's, `left.mode` and `right.mode`:
  Check has the Check panel on the left and Output readiness on the right, above the reference
  groups. A short window closes the lowest group first, so the mode's stays.
- Design is the reference composition alone (`ModeContribution.referenceDocks`). A host
  profile's own modes have no such mark: their panels lead.
- A panel only one workspace shows stays mounted, hidden, once that workspace has been on show
  (ADR 240, as the cockpit keeps the left panels of the modes visited): a query typed in Check
  is there on the way back.
- Reset, Undo and the Replace preview go back to what the mode opens with. A workspace already
  stored stays as it is. The migration of the cockpit's blobs gives a mode its left panel; its
  right tabs are the ones the user had.

Evidence: `packages/shell/test/direct-layout/layout-model.test.ts` ("what a workflow mode's
workspace opens with"), `apps/canvas/test/shell/direct-layout-mode-docks.dom.test.tsx` and
`apps/canvas/tests/workflow-mode.spec.ts`.

## Amendment (2026-12-19): the docks in the brief's geometry

The docks had the right panels and the wrong hierarchy: every control stood in the first view, and a
panel without a size of its own drew at the page's 16 px. The brief's reference workspace (§03, §04)
decides what shows first.

- **One base.** A dock's panel body sets the type once: 14 / 18 px (`--dock-text`, `--dock-line`),
  a secondary label 13 px (`--dock-text-2`), raised with the interface's text size. The parts panels
  share (a section heading, a footer, a switch, a row, a field's name, a button that shows a glyph)
  are classes of `packages/shell/src/styles/docks.css`; a panel names the part and gives no size.
- **The group's header.** Tabs are 14 px and begin at the panel's 12 px inset; the shown one is
  primary text over a 2 px underline as wide as its words. "+" and "⋯" always show. The pin shows
  while it holds, else with the pointer or the focus; the collapse chevron is a command of "⋯" and a
  button that shows with its own focus; both show always without hover. A group that is a labelled row
  begins with its chevron.
- **A tab may be shorter than its panel's title** (`PanelContribution.tabTitle`): Styles, Masters,
  Library. The tooltip, the menus and the messages keep the title.
- **A panel's own menu.** What a panel keeps out of its first view goes into its group's "⋯", above
  the group's own entries (`PanelMenu`, `packages/shell/src/layout/panel-menu.tsx`). Where no group
  hosts it (a drawer), the panel draws the same menu behind a "⋯" of its own.
- **Room.** While nobody sized a group it has its own height (`DefaultGroup.height`), and what the
  dock has over or under is shared as in the reference (`share`): a list takes the room and gives
  it, a page of fields keeps what it shows. Styles and Paragraph also say the least they are worth
  showing open (`min`: two styles with the footer, Indents and spacing whole). The allocator folds
  the lowest group where those do not fit, so on a laptop Swatches is a labelled row and Styles
  keeps its list; in a low dock the panels' rows stand closer.
- **Pages.** The section in view heads the panel, with Thumbnails and List beside it; the spreads are
  facing miniatures two to a row over their folios, and the one in view is a tinted row of its own
  with its heading. A low dock (a laptop's) shows every spread that way, one to a row. The footer
  steps through the spreads, duplicates the one in view and opens Insert (its count, its master,
  Append and Insert after). The Spreads, Artboards and Variants views, Find, the thumbnail size,
  Group facing pages and Delete pages are in the panel's menu.
- **Layers.** A row is an eye, its disclosure, the glyph of its kind and its name; the layer of the
  selection is bold and the selected object is tinted with a square at its end. The layer's colour
  and count, an item's folio and appearance target, the open lock and the row's menu come with the
  pointer or the focus; a lock that holds stays. The row's menu hides, shows, locks and unlocks too.
  The footer names what the tree lists (all layers, this spread, text, pictures, locked or hidden
  objects), groups the selected objects, makes a layer and deletes. Filter by name and Layer options
  are in the panel's menu; the options open over the footer.
- **Styles.** One browser of every kind of style: Paragraph, Character and Object are a switch, Table
  and Cell styles are in the panel's menu, and each kind shows in the tab of the one before it
  (`replaceTab`: same place, height and pin; `FamilyTabs` use it too). A row is the kind's glyph, the
  name in the style's own face, weight and slant (its size kept within 14 to 23 px, the interface's
  face when the font is missing), a "+" where the text differs from it, and its uses; the applied one
  is tinted. Under the list "Only this selection" says the style's value and the local one, with its
  reset; the footer goes to the pages the style is used on and edits it. New, Redefine, Delete, Clear
  and Style Options are in the panel's menu, Find too while the list is short or the dock is low.
- **Paragraph.** Sections in sentence case, one open: Indents and spacing holds the two indents, the
  two spaces and Hyphenate, its labels over the fields, two fields a row, and a pin that keeps the
  four on the control bar. Keep options, First and last line, Rules and drop caps, Span columns and
  Justification are closed and say in the heading what differs from the usual ("With next 2 lines",
  else Off, None, Standard); the full list of values is the heading's description. A low dock has the
  alignment as a menu beside Hyphenate, a tall one the row of four under the style's name, the first
  and last line's indents drawn, and a footer with Check breaks and Edit style; both are in the
  panel's menu always. Align to baseline grid has no path on the wire and is not shown.
- **Swatches.** The destination's colour heads the panel: its chip, its name (which opens its
  definition) and the tint of a frame's or a text's fill, 100 % while there is none. Under it one line
  of words says where a press goes (Text or Frame, Fill or Stroke, New object default). The swatches
  are chips, as many a row as fit, the current one ringed, with the arrow keys going to the chip
  beside, above and below; a double press opens a chip's definition. The footer narrows them to
  colors, gradients or one color group, makes a group and a swatch, and deletes what is picked after
  asking. Find and the choice of chips or list stand over them in a tall dock; a low one has both in
  the panel's menu, with Swatch Options and Libraries and import.
- **Fields.** A panel's number field has the control bar's geometry: the number with its unit at the
  start, the steppers (which also take the scrub) at the end, and no other face for an inherited
  value. A field too narrow for both leaves the steppers out; the way to the definition an inherited
  value comes from shows on hover and focus. A field with nothing to read is muted by its text's
  colour, which keeps 4.5:1 in every theme, never faded.
- **What a first view does not show loads when it is asked for:** the insert form, the page search,
  the Delete pages confirmation, the layer options, the local differences, the Style Options form and
  every kind of style but Paragraph. The editor's entry stays within its JavaScript budget.

Evidence: `apps/canvas/test/shell/direct-layout-dock-header.dom.test.tsx`,
`apps/canvas/test/panels/pages-*.dom.test.tsx`, `apps/canvas/test/panels/layers-panel.dom.test.tsx`,
`apps/canvas/test/panels/*-styles-browser.dom.test.tsx`,
`apps/canvas/test/panels/paragraph-section.dom.test.tsx`,
`apps/canvas/test/panels/swatches-panel.dom.test.tsx`,
`packages/shell/test/direct-layout/allocator.test.ts`,
`packages/shell/test/components/apply-list.dom.test.tsx`,
`apps/canvas/tests/batch-minted-pages.spec.ts` and `apps/canvas/tests/e2e/layers-retarget.spec.ts`.

## Amendment 2026-12-19: Direct Layout is the workspace, and the cockpit is deleted

The reference scene, the stop-release tests R01 to R10 and the release checks pass, so the
default changed and the first body left in the same release.

1. **One body.** `PagedShell` mounts `DirectWorkspace` itself. `CockpitBody`, `CockpitLayout`,
   `RightDock`, `ModeSwitcher`, `PanelRail`, `ContextToolbar`, `EditingAidsControl`,
   `CollabCluster`, `DocTitleBar`, `flag.ts`, the semantic-group registry and the application's
   `cockpit/` bars are deleted. The `cockpit/` folder of the shell keeps its name; it holds what
   the workspace uses: the canvas column, the dock divider and its bounds, the Focus workspace,
   the adaptive switch and the panel placement.
2. **No flag.** `?workspace=direct` and the preview toggle mean nothing any more, and a stored
   `paged.workspace.directLayout` is not read. `chrome:workspace.directLayout`,
   `command:paged.view.directLayoutWorkspace`, `chrome:title-bar` and the toggle's menu id are
   filed as deprecated (0.93.0, gone in 0.95.0, no replacement): a host profile that still names
   one mounts, with `idDeprecated`. A profile with `chrome:workspace.directLayout: false` gets
   Direct Layout too; there is nothing else to give it.
3. **Stored layouts.** `paged.cockpit.v1` and `paged.cockpit.docks.v1` are read once, when an
   editor has no v2 layout, and never written or deleted. An earlier version of the editor over
   the same storage therefore finds the arrangement it left, which is the way back.
4. **What only the old bars had.** The Check and Export workspaces' bars (studies 09.71 to 09.74)
   are contributions to the control bar (`apps/canvas/src/control-bar/modes/`). With nothing
   selected the Properties panel shows the viewed page's setup and a way to change it (15.07).
   The theme is in Settings ▸ Appearance and Edit ▸ Settings ▸ Appearance. Screen modes are in the
   document row's Proof ▾. The old rail's steering of the Properties panel has no successor: the
   panel follows the selection. Share is not drawn; Settings ▸ Collaboration says who provides it.
5. **The regions of older profiles** keep decision 3's aliases for the deprecation window.
   `panels` named in a profile's `panel-rail` stay registered. `canvas.titleBar` is accepted and
   has no effect.
6. **The tests.** Browser and component tests run on the one workspace; the Playwright project
   pair and the second menu snapshot are gone.
7. **The first load.** The workspace is part of the editor's first load now. To keep that within
   its budget (`scripts/js-budget.json`, not raised), a dialog's store, command and gate stay
   there and its form does not: New document, All panels, Move panel, the workspace dialogs,
   Focus workspace options, Find and replace, Go to page, the typed command form and six
   smaller ones load with their first use (`lazyPart` inside `Deferred`). They are fetched three
   seconds after the editor is up, when it is idle (`useWarm`), so the first use does not wait
   and needs no connection. The recovery and save-failure prompts stay in the first load.

Evidence: `apps/canvas/test/shell/` (`direct-layout`, `direct-layout-workspaces`, `regions`,
`features`, `keyboard-focus`, `menu-tree`), `apps/canvas/test/unit/profiles/apply.test.ts`,
`packages/shell/test/settings/cockpit-{docks,layout}.test.ts` (the migration).

## Amendment 2026-12-23: the breadcrumb's page is the selection's

With a picture on page 7 selected and pages 6–7 in view, the document row read "Page 6 ›
1 object": the page crumb named the page in view, and a breadcrumb reads as what holds what. The
brief's trail is the document, the page the selection is on and the selection ("Issue 04 →
Page 7 → Paper fold", study 07.08). With objects selected the page crumb names the pages they lie
on (`placedGeometry`, so a pasteboard item counts on the page nearest it), "Page 7" or
"Pages 6–7", without the eye, titled "Selected objects: page 7"; with nothing selected it is the
page in view, with its eye, as before. The shelf's navigator still shows the viewed spread. The
pages picked in the Pages panel are not where the selection is: their crumb follows the trail,
after a divider, instead of standing between the page and the selection. Evidence:
`apps/canvas/test/shell/direct-layout-concepts.dom.test.tsx`.

## Amendment 2026-12-29: one look inside every panel

The rule of 2026-12-19 (text 14 px, a label 13 px, the 12 px inset) held for the docks and the
panels built with them. Measured over all 136 panels, the rest showed 22 text sizes from 9 to
34 px, some 19 kinds of section heading and buttons of 21 heights, because each panel drew its
own rows. Every panel, a module's included, now uses the same parts, and a browser test holds
them to it.

| Part | The rule | Drawn by |
|---|---|---|
| Text | 14 px (`--dock-text`) for values and rows, 13 px (`--dock-text-2`) for labels and notes; 12 px (`--dock-text-3`) only in a badge, a shortcut's keys and the attribution of the assistant. A token, never a number. | `docks.css` |
| Section | A 14 px bold heading in sentence case, its chevron before it. A panel does not repeat its tab's name: its title is there for screen readers only. | `.pg-section*`, `.pg-panel-heading`, `CockpitSection`, `PanelHeader` |
| Field | The label above the control; two short fields share a line. A field is 32 px high (`--control-h`) and as wide as its column. | `.pg-fields`, `.pg-field`, `data-short`, `LeafRow` |
| Dropdown | One look, the browser's own list. | `KitSelect`, `FieldSelect` |
| Button | Three kinds: the main one of a form, a normal one, a quiet one. A long name wraps. | `.pg-primary-button`, `.pg-outline-button`, `.pg-text-button` |
| On or off | A switch at the end of its row; a checkbox in a list of choices. | `SwitchRow`, `Checkbox` |
| One of a few | A value: joined segments. What a list shows: the look of tabs. Names that do not fit take a second line; none is cut. | `Segments`, `TabList` |
| Empty panel | One sentence and, where it helps, one button. | `.pg-panel-note` |
| Space | 12 px at the sides, 8 px between fields, 16 px between sections. | `.pg-panel-body` |

- The shared controls live in `platform/shared/panel-kit` and their styles in the shell's
  `docks.css`, so a module's panel gets the look without a dependency on the shell.
- `TogglePill` is gone (`SwitchRow`), as are the panels' own heading, label and button styles.
- What a document or a drawing owns keeps its own size: a font's sample, a style shown in its
  own look, a page's miniature (`data-look-content`).
- **The check.** `apps/canvas/tests/e2e/panel-look.spec.ts` opens every registered panel over a
  real document and measures the size of each text, the style of each heading, the height of
  each field and button, and the inset of each control. It has no list of exceptions: a finding is
  mended in its panel. With `PANEL_LOOK_OUT` set the test also writes a picture of each panel.
