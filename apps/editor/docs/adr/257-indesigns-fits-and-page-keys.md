# ADR 257 — InDesign's fit commands and page keys, in the registry

- **Status:** Accepted 2026-10-20; amended 2026-11-13 (ADR 1211) and 2026-12-19 (whole spreads).
- **Scope:** `apps/canvas/src/app-commands.ts` (the `paged.view.fit*` and page commands, their
  menu entries and `APP_KEYBINDINGS`), `apps/canvas/src/ui/fit-views.ts`, the handlers in
  `apps/canvas/src/main.tsx`, `packages/shell/src/chrome/ZoomControl.tsx` and
  `state/zoom-range.ts` (`ZOOM_PRESET_SCALES`, `zoomCameraTo`), the command palette's right
  column, the Keyboard shortcuts panel, `registries/keybinding.ts` (`codeMatches`).
  Supersedes the Cmd+0 binding of ADR 246 and ADR 237's "Fit whole document stays on Cmd+0".

## Context

UX audit F-31: Cmd+0 fitted the whole document where InDesign fits the page; there was no Fit
spread and no Fit selection, and the zoom drop-down had four entries. F-16: the page keys
(Home, End, PageUp, PageDown) lived in a canvas hook, so no menu showed them and no bundle
could rebind them; the palette's right column showed command ids where chords belong; the
shortcuts panel listed one chord twice with no context.

## Decision

- **The fits, on InDesign's chords and names.** View ▸ Fit page in window (Cmd+0), Fit spread
  in window (Alt+Cmd+0), Fit selection in window (Alt+Cmd+=), Fit document (Alt+Shift+Cmd+0,
  the chord InDesign gives its whole-pasteboard view), each with its Ctrl twin. The current
  page is the one at the viewport's centre; a spread is every page with that page's
  `spreadId`; the selection's box is its items' page boxes (a group's through its leaves) moved
  by their pages' place in the layout. All of them go through the one zoom range (ADR 246).
- **The zoom drop-down** lists the four fits, the zoom steps and presets (25 % to 800 %); a
  preset zooms about the viewport's centre.
- **The page keys are commands** (`paged.view.firstPage`, `previousPage`, `nextPage`,
  `lastPage`) bound to Home, PageUp, PageDown and End and listed in Layout, as InDesign's Layout
  menu lists them. A text caret keeps Home and End: the text editor takes them first. The
  canvas hook is deleted.
- **An Alt chord on `=` or `-` also matches by the physical key**, as letters and digits do:
  Option changes the character on a Mac (Option+= types "≠").
- **The palette shows chords, never ids**, through the menus' formatter (this platform's
  twin); a command with no binding shows nothing on the right.
- **The shortcuts panel is grouped by context**: one section per command category, so a chord
  two contexts share (Cmd+D: Place, and Fill down in a sheet) reads as two contexts.

## Consequences

- F-31 and F-16 close (`test/unit/fit-views.test.ts`, `test/unit/keybindings.test.ts`,
  `packages/shell/test/chrome/command-palette.dom.test.tsx`,
  `test/panels/keyboard-shortcuts-panel.dom.test.tsx`).
- Ruler label thinning at low zoom, also named in F-31, is not part of this record.

## Amendment 2026-11-13 (ADR 1211)

The current page is the shell's one rule (`currentPageIndex`,
[ADR 1211](1211-navigation-history-and-one-current-page.md)): the page containing the viewport's
centre, rotation included, else the nearest by distance to its rectangle, ties to the first in
document order; the control bar, the fits, the page keys, the insert verbs and the active page
agree. The fits and the page keys are explicit navigations: each records the place it leaves for
Layout ▸ Go back (Cmd/Ctrl+PageUp) and Go forward (Cmd/Ctrl+PageDown). The zoom drop-down is the
zoom field's menu, with Actual size and Calibrated size beside Zoom to 100 %.

## Amendment 2026-12-19: a spread is framed whole

The pages of a spread sit side by side on the canvas (engine ADR 1011, amendment 2), so Fit spread
frames them as one. What jumps to a spread does the same, where it used to fit the spread's first
page to stay off the gap between two stacked pages: the page thumbnails, the document map and a
spread named by its range. A jump to one page still fits that page. The opening view is the first
spread ([ADR 237](237-a-document-opens-on-its-first-page.md)). With a spread framed the viewport's
centre is on the spine; the current page is then the left one, within a rounding of a few
thousandths of a point.
