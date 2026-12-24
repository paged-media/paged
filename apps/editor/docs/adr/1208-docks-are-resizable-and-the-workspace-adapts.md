# ADR 1208 — Docks are resizable and the workspace adapts

- **Status:** Accepted 2026-11-13. Superseded in part 2026-12-19 by
  [ADR 1251](1251-direct-layout-shell.md): the three workspace classes, the mode bar and the
  header's controls went with the cockpit; the dividers, the camera anchor, the loading stages,
  the Focus workspace and the adaptive switch stand as the amendments below describe them.
  Amended 2026-12-24: the canvas's working minimum is 700 px.
- **Scope:** `packages/shell/src/cockpit/` (`CockpitLayout.tsx`, `DockSplitter.tsx`,
  `dock-sizing.ts`, `workspace-class.ts`, `focus-workspace.ts`, `cockpit-persistence.ts`,
  `drop-zone.tsx`, `canvas-frame/LoadingStatus.tsx`), `packages/shell/src/state/camera-context.tsx`
  (`anchorViewportResize`), `packages/shell/src/state/document-loader.ts` and
  `document-context.tsx` (`LoadingState.stage`), the header (`chrome/Header.tsx`,
  `CollabCluster.tsx`), the mode bar (`chrome/ModeSwitcher.tsx`, `ModeContribution.placeholder`),
  the Window menu (`PagedShell.tsx`'s `windowMenuGroup`, `PanelContribution.windowCategory`,
  `apps/canvas/src/panels/window-categories.ts`), `apps/canvas/src/ui/ViewportCanvas.tsx` (the
  resize anchor, the developer readout).
- **Implements:** the interaction contract's UXI-CAM-003, UXI-PNL-007 and UXI-PRF-003
  ([ADR 1200](1200-the-interaction-contract-is-adopted.md)); the redesign strategy's §2.1–2.4 and
  §9.1. Closes UX audit F-17, F-18, F-21, F-23, F-24, F-53 and F-55.

## Context

The cockpit had three fixed columns: a 262 px left dock, the canvas and a 320 px right dock
(a form column of 340 px in the fill profiles), the same at every width. A 1280 × 720 window left
the canvas a quarter of the screen and an 800 × 600 window 64 px, with the page scrolling sideways
(F-55). Opening, closing or hiding a dock moved the document on screen by the dock's width,
because the camera is relative to the canvas's left edge. A large document opened onto an empty
dark canvas for 15–21 s (F-53); `LoadingState` existed and nothing read it. The header showed the
disabled Share as its loudest control and the tab title never named the document (F-24); the
developer readout sat over every canvas (F-21); two of the six modes were mostly "coming soon"
(F-23); the Window menu grew from the dock groups, with Title and sentence case mixed and one
panel under two names (F-17, F-18).

## Decision

**Resizable docks.** Each dock has a divider (`DockSplitter`): a WAI-ARIA window splitter — a
focusable `separator` whose value is the dock's width — dragged with the pointer, moved with the
arrows (Shift for 40 px), Home and End to the bounds, Enter or a double-click back to the default.
A dock is 240–480 px; the defaults are the old columns, 262 / 320 / 340. The widths are remembered
per workflow mode (`paged.cockpit.docks.v1`, scoped like the tabs' blob). Docked columns give way,
the left dock first, so the canvas keeps its working minimum (`CANVAS_MIN_WORKING_PX`, 640); a
divider cannot be dragged past it.

**An adaptive workspace.** The layout follows the width the cockpit is GIVEN — its own element,
measured by a `ResizeObserver`: what remains after the host page, the header and the editor's two
rails, never the window. Three classes (`workspaceClassOf`), derived from canvas budgets beside
the default docks:

- **wide** (≥ 1442 px of work area — a comfortable 860 px canvas beside both docks): both docks
  docked.
- **laptop** (≥ 960 px — the working minimum beside the right dock): the left dock collapses to a
  40 px rail whose button opens it as a flyout over the canvas; the pin docks it again (remembered
  per mode).
- **narrow**: both docks are overlays, the left a flyout, the right a drawer that a panel rail
  button, the Window menu or any newly opened panel opens; the next press on the canvas closes
  them, and so does Escape inside them.

With a full-window editor and its rails the thresholds fall at about 1575 px and 1095 px of
window, the strategy's 1600 / 1100. Edit ▸ Settings ▸ "Adapt the workspace to the window"
(`paged.adaptiveWorkspace`, on by default) turns it off: the fixed layout at every width, both
docks docked at their chosen widths and nothing given way. A flyout or a drawer is the docked column restyled, so its
panels are not mounted again (ADR 240), and it does not resize the canvas. The header's menus
scroll inside their zone and the mode bar drops its labels and its zoom slider when narrow, so
nothing scrolls sideways. The fill shapes keep their own layout below 720 px of editor
(`state/compact.ts`, ADR 294). The class is published per editor (`useWorkspaceClass`) for the
chrome around the cockpit.

**A camera anchor on resize.** When the canvas's viewport changes size — a dock opens, closes, is
dragged, the window changes, the Focus workspace hides the chrome — the document point at the
viewport's centre stays where it was (`cameraKeepingCentre`: a translation by half the change,
right at any zoom and view rotation). The canvas's `ResizeObserver` reports the change
(`ViewportCanvas`'s `onViewportResize`) and the camera context applies it through `setCamera`.
Nothing re-fits, nothing changes the zoom, the selection or the history (UXI-CAM-001,
UXI-PNL-007). The anchor is the viewport's centre; a caret or a selected target as the anchor
(UXI-CAM-003's alternatives) is not taken yet.

**The Focus workspace.** `paged.view.focusWorkspace` (Cmd/Ctrl+., View ▸ Focus workspace, and the
context toolbar's Focus pill, which used to run the Tab toggle) hides everything but the canvas
and the tool rail: header, context toolbar, docks, panel rail, mode bar, title bar, page strip and
status bar. It is a flag over the layout, not a change to it, so the same command (or the
"Leave Focus workspace" button over the canvas) brings back exactly what was there, the Tab
toggles' state included. The header bars and the docks stay mounted, hidden (the bars by style, so
a menu that ran the command still closes); the rails and the mode bar are drawn again. The Tab and Cmd+\ toggles (ADR 234) are
unchanged.

**Progressive loading.** A load reports real stages (`LoadingState.stage`): `recognized` (the
file's name and size), `geometry` (the page count, sizes and places), `firstPaint` (the first page
composed) and `refining` (the other pages prepared, `pagesReady` of `pageCount`); ready ends the
load. The canvas shows the stage in words and real counts, never a percentage, and until the
first page is composed outlines every page where it will be; the header shows the short form
beside the document's name. The pill comes in after 300 ms, so a document that opens at once
does not flash it. The viewport carries `data-loading-stage` (`ready` when done). The first open
still fits page 1 (ADR 237).

**The header and the chrome.** The save status after the menus is
[ADR 1203](1203-save-status-says-what-is-saved-where.md)'s; the menus beside it scroll in their
zone. The browser tab reads "<document> — paged" when the editor is the page
(never an embedding host's tab). The disabled Share is a ghost button. A mode whose surfaces are
mostly seams declares `placeholder: true` and the mode bar does not offer it, unless it is the
active one (Review; Content now leads with Character and Paragraph). The developer readout
(`ViewportHud`) shows only with `?debug=hud`. The Window menu lists each editor panel once, under
InDesign's categories (Color, Styles, Type & Tables, Object & Layout, Interactive, Output,
Utilities) with eight panels one click deep (`windowCategory`, set from
`apps/canvas/src/panels/window-categories.ts`); panel names are sentence case and one name per
thing ("Bullets and numbering", "Numbering and section options", Draw's "Type on a path", "Color"
in paged.image and the host); a plugin's panel row that its own menu row already opens ("Data
query" beside "Data query…") is dropped; Insert ▸ "Web frame" lost the ellipsis of a dialog it
never opened. The renamed menu ids are deprecated aliases until 0.80.0
(`apps/canvas/deprecated-ids.json`, PM-0013 amendment 2).

## Consequences

- UXI-T50 and UXI-T49 are asserted on the camera, the selection and the history
  (`apps/canvas/tests/e2e/uxi-workspace.spec.ts`), F-55 at 1280 and 800 px there too; the DOM
  tests mount the shell at each class (`apps/canvas/test/shell/workspace.dom.test.tsx`); the
  sizing rules, the anchor and the settings have unit tests (`packages/shell/test/cockpit/`,
  `test/settings/cockpit-docks.test.ts`); the Window menu's rules are INV-REG-4
  (`tests/e2e/registry-invariants.spec.ts`).
- The canvas and the overlays move together when a dock changes, so a spec that reads a screen
  position after a layout change reads the camera after it.
- The browser suite's window is 1280 px, a laptop width. `openCanvas` boots with the adaptive
  workspace off unless a spec passes `adaptiveWorkspace: true`, so the specs about panels read
  the docked layout they were written against; the workspace's own specs run at 1600 px with it
  on and step down to 1280 and 800.
- A dock's divider is a tab stop between the dock and the canvas.
- File ▸ "New document…" keeps its ellipsis: the New document dialog of the interaction plan
  (DF5) is what it opens.

## Amendment 2026-11-14 (engine ADR 1314): a provisional composition

A file opened in the editor is loaded progressively: the engine composes its first page first
and answers a provisional document (`DocumentHandle.provisional`, `composedPages`), and the
worker composes the rest a step at a time, the pages in view first, the last step being the
whole document's build (engine ADR 1314). The loading stages show it, in real counts: after
`firstPaint`, `refining` carries `provisional` and the pages composed so far ("Composing pages ·
3 of 12 · provisional"; the header's short form "Composing 3 of 12"), the pages not composed yet
stay outlined where they will be (`LoadingState.composedPageIds`), and the canvas draws them as
outlines, never as blank pages. The thumbnails of pages 2 onward are taken once the composition
is final, then "Preparing pages" counts them as before. A document whose first spread is the
whole document is never provisional, and loads without `firstPages` (a plugin's, a test's) are
built whole as before.

## Amendment 2026-11-14: the document is editable before the load ends

The canvas takes edits from the `geometry` stage on, while the first page is painted and the other
pages are composed and pictured; nothing waits for `ready`. An edit made before `ready` is the
user's, and an open that marks the file it opened as saved leaves it edited
([ADR 1203](1203-save-status-says-what-is-saved-where.md), amendment 2).

## Amendment 2026-12-17 (Direct Layout, SH-2): the responsive allocator

In the Direct Layout workspace ([ADR 1251](1251-direct-layout-shell.md)) one
pure function, `allocateWorkspace` (`packages/shell/src/layout/direct/allocator.ts`), replaces
the three classes ([ADR 1248](1248-direct-layout-decisions.md),
the 1208 row). It is given what the editor root measures, never the window: its width and height
from a `ResizeObserver` (the browser's zoom is already in them), the root's font size (large
interface text), the density factor, the rows as drawn, and each dock's open groups with their
pins. It hides, in this order:

1. the bar's optional samples and readouts, in their order;
2. the bar's groups, through the bar's own allocation, whole groups into More, the lowest
   priority first (the control bar's `bar-layout.ts`; until it lands the bar hands in nothing);
3. per dock, the bottom-most group that is not pinned, holds no focus and was not opened by the
   user while hidden: it becomes a labelled row (its header only), until the groups' working
   minimum (a 38 px header and 150 px of content at Standard, scaled by the density and the font)
   fits the dock's column; a dock keeps one group open;
4. the file switcher condenses when the document row cannot hold it (MD's);
5. a dock becomes a drawer, the left first, while the canvas is under its working minimum (640 px
   times the font scale); the drawer opens over the canvas, Escape closes it, and "Keep docked"
   keeps it docked for the session.

On the brief's laptop table (ch03) at Standard density and English: 1680 × 1050 hides nothing;
1440 × 900 sends kerning and OpenType to More; 1366 × 768 adds Swatches as a labelled row;
1280 × 720 adds Fill to More and condenses the file switcher. German labels, longer, reach each
step at a wider window. What the allocator hides is in memory only (`autoCollapsed`), never
stored; it returns by itself when the room does, and what the user collapsed stays collapsed. A
group or dock the user opens while hidden is kept open until the allocator would no longer hide
it. Opening a panel into a hidden group or dock opens it, and a closed or hidden dock becomes a
transient drop destination while a tab is dragged. "Adapt the workspace to the window" off hides
nothing. The Fit menu of the shelf adds "Return to previous view" beside "Fit selection in
window"; in a manual zoom a resize keeps the document point under the canvas centre, as decided
above.

## Amendment 2026-12-18: the canvas keeps a floor, and the least essential dock goes first

Step 5 above no longer takes the left dock first by position. A dock becomes a drawer in the order
of how little it holds of what the user is doing: a dock with no pinned group and no focus first,
then one with a pinned group, then the one that holds the focus or the active edit; between equals
the left before the right; a dock the user keeps docked never. "Adapt the workspace to the window"
off still hides nothing of steps 1 to 4, but a canvas squeezed to no width is no arrangement anyone
chose: the docks become drawers, in the same order, while the canvas would be narrower than its
floor (`CANVAS_FLOOR_PX`, 320 px times the font scale). At 1280 × 720 with 200 % zoom (640 CSS px)
the docks had left the canvas 12 px; both now become drawers and the canvas keeps 508 px. Tests:
`packages/shell/test/direct-layout/allocator.test.ts`, the 200 % cell of
`apps/canvas/tests/e2e/direct-layout/menus/release-checks.spec.ts` (RC5, back to the caret).

## Amendment 2026-12-17: the Focus workspace in the Direct Layout body (the brief's 07.12)

In the Direct Layout body ([ADR 1251](1251-direct-layout-shell.md)) Focus clears the regions the
user chose instead of everything but the canvas and the tool rail. The header and the document row
always clear; the context toolbar, the tools on the left, the panel docks and the shelf's page and
zoom controls each stay or clear by a preference, the brief's defaults keeping the context toolbar
and the page controls (`layout/direct/focus-regions.ts`, `paged.workspace.focusRegions`, read field
by field). View ▸ Focus workspace options… chooses them and enters Focus; the Focus command still
toggles at once. The regions are hidden by style, never unmounted, so the docks return at their
widths with their panels. Entering records the keyboard focus's owner and leaving hands it back
once the regions are drawn again (`useFocusOwnerReturn`, `focus/focus-return.ts`); the exit control
names the shortcut this platform runs Focus with, read from the keybindings
(`useFocusWorkspaceKey`). Preview (W), print simulation, the proof profile and the fit stay
independent of Focus. Tests:
`apps/canvas/test/shell/direct-layout-focus.dom.test.tsx` (DL-07.12),
`packages/shell/test/direct-layout/focus-regions.test.ts`.

## Amendment 2026-12-19: the document row and the shelf belong to the canvas

In the Direct Layout body the tool rail and the left dock run from the bar to the foot of the
window. The document row stands over the canvas alone, and the shelf under the canvas and the right
dock, whose last 40 px are All panels at the dock's own width (the brief's reference scene). In the
form workspace, where the form comes first, the row stays on top of both.

The allocator follows. A dock's column is what stands beside it: the left dock's reaches the foot,
the right dock's ends at the shelf. The document row has the canvas's width, so the docks decide
first: step 4 is now the drawers, and step 5 condenses the document tabs. A group's working minimum
is a 38 px header and 160 px of content at Standard.

## Amendment 2026-12-24: the canvas's working minimum is 700 px

At 640 px the minimum never applied to a common laptop: a 1280 px window with both docks left the
canvas 644 px, half of the window. `CANVAS_WORKING_MIN_PX` is now 700 (times the font scale, as
before). At 1280 px the left dock becomes a drawer and the canvas has 858 px; at 1366 (730 px of
canvas) and 1440 (804 px) both docks stay. This departs from the brief's laptop table (ch03), whose
1280 × 720 row keeps both docks and condenses the file switcher: the row over the wider canvas now
has room for the tabs. "Keep docked" and the adaptive switch work as before. Tests:
`packages/shell/test/direct-layout/allocator.test.ts`.
