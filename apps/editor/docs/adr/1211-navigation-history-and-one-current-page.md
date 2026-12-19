# ADR 1211 — Navigation history and one current page

- **Status:** Accepted 2026-11-13; amended 2026-11-15 (a resize does not stop a tween) and
  2026-12-17 (a place is a location: Back restores the selection left there).
- **Scope:** `packages/shell/src/state/current-page.ts` and `use-current-page.ts` (the one current
  page), `navigation-history.ts` and `camera-context.tsx` (Back and Forward, `peekCamera`,
  `cameraRevision`), `zoom-range.ts` (Actual size, the calibrated scale, the zoom field's text),
  `zoom-calibration.ts` (`paged.view.calibration`), `chrome/ZoomControl.tsx` (the editable zoom
  field and its menu), `chrome/ModeSwitcher.tsx` (Back and Forward, the slider's range);
  `apps/canvas/src/ui/useAnimatedCamera.ts` (reduced motion, interruptible tweens, recorded
  jumps), `ui/layout.ts` (`fitCamera`, `zoomAt`), `ui/fit-views.ts`, `app/mount.tsx` (the fits,
  the page keys, the jumps, the named views, Back and Forward), `app-commands.ts`,
  `insert-commands.ts` (`pageTargetFor`), `cockpit/control-bar.tsx` (the page readout),
  `panels/zoom-navigator-panel.tsx`, `plugin-pages.ts`, `panels/screen-calibration-dialog.tsx`.
- **Implements:** the interaction contract's UXI-CAM-004, -005, -007, -015 and -016 and §13.2's
  zoom field and Actual size ([ADR 1200](1200-the-interaction-contract-is-adopted.md)); D-12 of
  [ADR 1201](1201-interaction-decisions.md); the redesign strategy's §4.2. Amends
  [ADR 246](246-one-zoom-range.md) and [ADR 257](257-indesigns-fits-and-page-keys.md). Closes UX
  audit F-52.

## Context

ADR 246 gave the camera one range, 5 % to 4,000 %, applied in `CameraProvider.setCamera`, but two
inputs still computed with bounds of their own: the Zoom tool's click asked `zoomAt` for 1 % to
6,400 %, and `fitCamera` stopped at 1 %. The provider's clamp then corrected them about the
viewport's centre, so a Zoom click at the top of the range jumped away from the point clicked,
and Fit document on a long document asked for a scale the range refused. The bottom bar's slider
ran from 1 % to 800 %.

The camera's tweens (220 ms, cubic ease-out) ignored `prefers-reduced-motion` (F-52), and a tween
kept writing its frames after the user had taken the camera: a wheel zoom during a fit was
overwritten by the next frame of the fit.

Nothing remembered where an explicit jump came from: after a fit, a page key or a jump from a
search, a preflight finding or Go to page, the only way back was to find the place again.

"The page the user is on" was computed in four places, four ways: the control bar's readout
(the page nearest the viewport's centre, by distance to its edge, the later page on a tie), the
insert verbs and the active page plugins read (the containing page, else the nearest, the earlier
on a tie), the fits and the page keys (the page whose centre was nearest, ignoring the view's
rotation), and the Navigator panel (a fifth copy, also ignoring rotation). In a turned view or
over a gap they could disagree: the readout named one page while Fit page fitted another and an
insert landed on a third. The developer readout over the canvas keeps a sixth copy.

The zoom readout was a drop-down showing a percentage; it could not be typed into, and ADR 1201
D-12 asked for Actual size and a calibrated size as named views beside 100 %.

## Decision

**One current page.** `currentPageIndex(rects, camera, viewport)` in
`packages/shell/src/state/current-page.ts` is the rule, and every reader asks it: the control
bar's page readout and its arrows, Fit page and Fit spread, the page keys, the insert and object
verbs' "this page" (`pageTargetFor`), the active page a plugin reads (`client.setActivePage`,
`host.viewport.activePage`), and the Navigator. `useCurrentPage()` gives a component the same.
The rule:

1. No pages: −1.
2. An unmeasured camera or viewport: page 0, the page a document opens on.
3. The point judged is the viewport's centre, mapped into document points through the camera,
   **rotation included**.
4. The page whose rectangle contains it (edges included); when several do (pages touching at a
   spine, overlapping artboards), the first in document order.
5. Else the page nearest to it, by distance to the rectangle (not to its centre); on equal
   distances, the first in document order.

**One zoom range, every route.** `fitCamera` clamps its scale with `clampScale`, so a fit that
would need less than 5 % stops at 5 %, centred (Fit document on twenty Letter pages). `zoomAt`
holds its result inside the range for every caller and ignores the bounds a caller passes, so the
Zoom tool's click stops at 4,000 % about the point clicked; its last caller drops the argument
(the Zoom tool's `zoomAt(…, 0.01, 64)` in `ViewportCanvas.tsx`, which the interaction-core track
owns). `plugin-pages`' width fit and the bottom bar's slider use the range too (the slider maps
5 %–4,000 % on a log scale).

**The zoom field.** The bottom bar's zoom readout is an editable field: a typed percentage ("150",
"150 %", "33,5") zooms about the viewport's centre on Enter or blur, clamped to the range, and the
field then shows the normalised result (9,000 % reads 4,000 %); text that is not a positive number
changes nothing; Escape restores the live value. Its menu lists Fit page, Fit spread, Fit
selection and Fit document; Zoom to 100 %, Actual size and Calibrated size; Zoom in and out; the
presets; and Calibrate screen size…. Each entry but the presets runs its registered command.

**The named views (D-12).** 100 % stays a camera scale of 1: a point per CSS px, an inch as 72
CSS px, as in InDesign; no percentage changes meaning. **Actual size**
(`paged.view.actualSize`) shows an inch of the document as 96 CSS px, the browser's reference
inch (`ACTUAL_SIZE_SCALE`, about 133 %). **Calibrated size** (`paged.view.calibratedSize`) shows
an inch as an inch on this screen, from a calibration: View ▸ Calibrate screen size… asks the user
to hold a ruler to the screen and stretch a bar to 10 cm or 4 in. The bar's length in **device**
pixels over its length in inches is the screen's density, remembered as `paged.view.calibration`
(`{devicePxPerInch}`, 40–1,200, shape-checked as ADR 247 asks); the scale is that density over
`devicePixelRatio` over 72. Device pixels belong to the monitor, so the calibration holds when the
browser's zoom or the system's display scaling changes (both change `devicePixelRatio`); a window
moved to another monitor needs another calibration. Without one, Calibrated size opens the
calibration and applies the view when it is saved. Both are zooms about the viewport's centre,
not navigations. All three are in View, after Zoom to 100 %.

**Navigation history.** The camera context keeps, per editor, a Back and a Forward list of
camera places (`createNavigationHistory`, at most 50 places). An **explicit navigation** records
the place it leaves: the four fits, the page keys (First, Previous, Next, Last page), a page jump
from the document map, the thumbnails, the page list, the artboards, the outline, the stories, a
preflight finding or a separation (the cockpit's page navigator and the panels' jumps through
`useAnimatedCamera`), Go to page and a search hit (`host.viewport.goToPage` and `revealText`,
which plugins use too). A **free** move records nothing: the wheel, the Hand, the Navigator's
drag, the zoom keys, Zoom to 100 %, the presets, the field, the slider, Actual size, the
calibrated size and Rotate View. Back returns to the place the last navigation left, keeping the
live camera — wherever the user has panned to since — for Forward; a new navigation forgets the
Forward places, as a browser does. A navigation that does not move the view records nothing, and
two jumps in quick succession record where the first was going, not a frame of its tween. The
places are cameras (scale, translation, rotation): going back never changes the selection (D-15)
or the document, and is not an undo step. The lists empty when another document opens.

The commands are `paged.view.navigateBack` and `paged.view.navigateForward`, Layout ▸ Go back and
Go forward (InDesign's names and place, after the page keys), on InDesign's chords: Cmd/Ctrl+PageUp
and Cmd/Ctrl+PageDown (Fn+Cmd+↑ / ↓ on a Mac keyboard without page keys). The bare page keys
keep paging; Alt+← / → stays tracking in text and Cmd+[ / ] Arrange. Each command is disabled
while its list is empty, and the bottom bar shows a Back and a Forward button before the zoom
field, disabled the same way.

**Tweens.** With `prefers-reduced-motion: reduce` (read at each jump) a tween writes its target
in one step: the same final view, no motion (UXI-CAM-005). A tween yields to whoever moves the
camera next (UXI-CAM-004): `setCamera` counts its writes, and each frame of a tween checks the
count against the one after its own last write; a wheel step, a pan, a resize anchor or another
command in between owns the camera, and the tween stops where that write left it. A tween starts
from the camera last written (`peekCamera`), not from the last rendered one.

## Consequences

- UXI-T48 (the fits' bounds and the shared range, the field and the wheel at the limits), UXI-T53
  (reduced motion: one write, the animated jump's final view), UXI-T54 (the readout and the active
  page follow a pan by the rule, in a turned view too) and UXI-T55's navigation half (a Go to page
  and a Fit selection, Back and Forward by the buttons and the chords, the target still selected)
  are asserted on the camera, the selection and the history in
  `apps/canvas/tests/e2e/uxi-navigation.spec.ts`; the field's typed zoom in
  `packages/shell/test/chrome/zoom-field.dom.test.tsx` (UXI-T48); the rule, the history and the
  named views in `packages/shell/test/state/current-page.test.ts`, `navigation-history.test.ts`
  and `zoom-views.test.ts`; the chords in `apps/canvas/test/unit/keybindings.test.ts`. UXI-T55's
  issue markers (navigate from a publication issue, select, fix, return) are track DF's (DF7) on
  this history. F-52 closes.
- The developer readout (`ViewportHud` in `ViewportCanvas.tsx`, behind `?debug=hud`) still
  computes its running-header page on its own; it moves onto `currentPageIndex` with the
  interaction-core track, which owns that file, as does the Zoom tool's now-ignored bounds
  argument.
- The unused `apps/canvas/src/ui/ZoomField.tsx` (a NumberInput nothing mounted) is gone; the
  field is the shell's.
- A comment card does not move the camera, so it records nothing; a jump that does (DF7's issue
  markers, the page lenses) goes through the same recorded tween.
- Plugins see the history only through the commands; the contract is unchanged.

## Related

- [ADR 246](246-one-zoom-range.md), [ADR 257](257-indesigns-fits-and-page-keys.md) — amended.
- [ADR 287](287-view-modes.md) — the camera's rotation the rule and the fits honour.
- [ADR 1208](1208-docks-are-resizable-and-the-workspace-adapts.md) — the resize anchor, a
  camera write that moves a tween's path and does not stop it (amendment 2026-11-15).
- [ADR 247](247-stored-settings-are-shape-checked.md) — the calibration's shape check.
- [ADR 1251](1251-direct-layout-shell.md) — the Direct Layout shell, whose shelf opens Locations
  (amendment 2026-12-17).
- [ADR 1248](1248-direct-layout-decisions.md) — the Pages module's named page and Previous view
  (amendment 2026-12-18).

## Amendment 2026-11-15 — a resize moves a tween, it does not stop it

The decision above counted the resize anchor (ADR 1208, UXI-CAM-003) among the writes that take
the camera from a tween. The chrome comes back while a jump is still running, and the jump
stopped half way. paged.slide's slide show (slide ADR 716) asks for the slide it ended on as Esc
ends it, which is the moment the menus, rulers and docks return and the canvas shrinks from the
whole window. In CI the editor was left at 59 % on slide 2, or at 5 % on slide 10, instead of on
slide 4.

A resize moves the view, it does not take it. `anchorViewportResize` writes the camera without
counting the write (`cameraRevision` counts the writes of someone who takes the camera), and adds
its translation to `anchorShift`, the sum of every anchor's shift so far. A tween reads the sum
when it starts and on every frame, and moves its whole path, start and target, by the shift since
it started. It arrives at its target, moved as the view was. `destination()` is that moved target,
so a page key pressed during the tween steps from where the tween is now going. A wheel step, a
pan or another command still takes the camera, and the tween stops where that write left it.

The page a plugin asks for (`host.viewport.goToPage`) is fitted to the viewport once its layout
holds still, not to the size the door's closure was created with. `settledViewportSize` in
`apps/canvas/src/plugin-pages.ts` waits two frames, then returns the size that two consecutive
frames agree on, or the last size read after 300 ms. It reads the size through the camera
context's `peekViewportSize`.

Tests: `apps/canvas/test/shell/camera-tween-resize.dom.test.tsx` (a resize during a jump moves the
jump, and the jump arrives; a pan during a jump still takes the camera; the size reads at once),
`apps/canvas/test/unit/ui/settled-viewport.test.ts`, and the slide show journey
(`tests/journey/plugins/slide-show.journey.spec.ts`, Esc ends on the right slide).

## Amendment 2026-12-17 — a place is a location

The Direct Layout brief's Locations study (07.10) asks Back to return to the object, the
selection and the view the user left, not only to the camera. The places stay where the decision
puts them: only an explicit navigation records one, a free move records nothing, and Back and
Forward still neither change the document nor make an undo step. What a place holds grows.

**A place carries its location.** Beside its camera, each entry of `navigation-history.ts` holds
a `Location`: the document, the current page by the one rule above (`currentPageIndex`), the
pages the navigation showed (a spread's two, from the arrival), the zoom strategy that led there
(`fitPage`, `fitSpread`, `fitSelection`, `fitDocument`, or `manual`), the zoom, the document
point at the centre of the view, the group the user was working inside, the selection (page
items and a table cell), the query that led there, and a label in words ("p. 9 · Final frame ·
125%"). The navigation says how it arrives (`Arrival`, the second argument of the canvas app's
`navigateCamera` and the `arrival` option of `useCameraTween`'s `animateTo`); the shell's
location trail (`state/location-trail.tsx`, mounted in `ShellServices`) captures the rest
through the door it attaches to the history (`LocationDoor`). Without a door the history is
the camera-only list it was.

**Back restores the selection, and is still not an undo step.** D-15 said going back never
changes the selection. It now restores the selection recorded with the place: the page items
still in the document, and the table cell when its table is. Selection is view state; it writes
nothing to the document, and the undo list is unchanged. A table cell belongs to the page it is
on: a cell left selected elsewhere is no part of a place and is not selected again on return.
A selection made in the moment before a navigation (a reveal selects its target, then fits it,
within 400 ms and with no camera write between) is the arrival's, not the place's: the place
keeps the selection before it.

**Free moves are one return point.** Wheel steps, drags and zoom ticks after a navigation never
record; the next navigation records the view they reached as one place, so a minute of panning
is one step back, not many.

**A place whose page is gone.** A return to a place whose page has since been deleted fits the
nearest surviving page instead (the page before it, else the first) and says so in a notice
("Page 9 no longer exists. Showing page 8."); page items that are gone are left out of the
restored selection, with a notice when nothing of it remains. Another document's place restores
the camera only.

**Locations.** The Direct Layout shelf has a Locations button beside the page navigator
(`layout/direct/LocationsPopover.tsx`): the current view, the places Back and Forward reach,
nearest first, and "Back to …". A row goes straight to its place (`navigation.travel(steps)`),
and the places it passes stay for the way back, as a browser's history list does. Back and
Forward (`paged.view.navigateBack`, `navigateForward`) travel the same way when the trail is
attached. The study's "Save view…" is left out: the editor keeps no saved views for it to write.

Tests: `packages/shell/test/state/navigation-history.test.ts` (the location trail),
`packages/shell/test/state/location-trail.test.ts` (labels, the reveal rule, the nearest page),
`apps/canvas/test/shell/direct-layout-locations.dom.test.tsx` (the study's acceptance over the
real engine: from table cell B3 at 180 % to the last frame of an overset story and spread 6–7;
Back twice restores B3 at 180 %, Forward the same frame, with the undo list and the tabs
unchanged; a deleted page's place).

## Amendment 2026-12-18 — the Pages module's named page and Previous view

Direct Layout PN-2 ([ADR 1248](1248-direct-layout-decisions.md), studies 15.01, 18.18 and 18.21)
keeps the three concepts apart in the Pages module: the page in view (the one current page of this
ADR, an eye in the List), the pages picked (the page selection, a checkbox in the List, a pressed
tile in the Thumbnails) and the object selection. Scrolling the canvas moves only the eye. The page
verbs — Insert after, Duplicate, Move, Delete, Start section — act on the NAMED page: the last page
picked, else the page in view, and say which ("Insert after 7", "Actions on page 8"). Layout ▸ Add
page, its key (Cmd+Option+P, Ctrl+Alt+P) and the Thumbnails' footer are one command
(`paged.insert.newPage`, a `{ count, master }` payload) inserting after the named page with that
page's master; the menu row names its page ("Insert page after 7"). A refused verb says why in the
engine's words and leaves the page selection as it was. A jump from the module (a page, a spread
fitted whole, a search hit) is a recorded navigation through `useAnimatedCamera`; the Spreads
view's Previous view goes back through this history (`travel` when locations are attached, else
`back`) to the exact former zoom and position.

## Amendment (2026-12-18): the text range is part of a place (Direct Layout 18.14)

Amended 2026-12-18: a location's selection also records the text range being edited (story,
start, end), and a return gives it back after the page items, so Previous view after a keyboard
pan of Overview and zoom (the Navigator, `paged.navigator`) restores the position, the zoom and
the text selection. The Navigator offers the View menu's fits (page, spread, selection) and
Previous view as their commands; the Direct Layout shelf opens it as a popover (Overview and
zoom), which Escape dismisses, the focus returning to its button. See ADR 1248.

## Amendment — 2026-12-19: a reveal says that it is one

A reveal selects its target and then fits it, and the place it leaves keeps the selection from
before. The trail told a reveal from a user's own selection by time: a selection change within
400 ms of the navigation. An engine that answers slowly takes longer, and Back then gave back
the reveal's selection instead of the user's.

A reveal now runs inside `revealing(scope, …)` (`packages/shell/src/state/location-trail.tsx`),
which keeps the selection it began with for the place it leaves, however long it takes: the
issues, links, comparisons and checks (`issues/reveal-targets.ts`), the document map's lenses, a
story's frames and the form's "Show on page". The time window remains for a navigation that does
not say so, such as a plugin's. `host.viewport.revealText` moves the view before it selects and
needs neither. Evidence: `apps/canvas/test/shell/direct-layout-locations.dom.test.tsx`.
