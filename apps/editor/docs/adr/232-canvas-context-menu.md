# ADR 232 — The canvas context menu is made of commands

- **Status:** Accepted 2026-10-19. Amended 2026-12-17: target-typed menus, see
  [ADR 1248](1248-direct-layout-decisions.md). Amended 2026-12-29: the order of the rows and
  where the menu opens, see [ADR 1242](1242-every-object-answers-the-same-verbs.md).
- **Scope:** `packages/shell/src/chrome/CanvasContextMenu.tsx`, `apps/canvas/src/canvas-context-menu.tsx`,
  `packages/shell/src/registries/keybinding.ts` (Alt chords by physical key).

## Context

A right-click on the canvas opened no editor menu; a browser showed its own page menu (UX audit
F-27). The audit asks for the frequent commands at the pointer, fed by the command registry and
the same `when` predicates as the menus.

## Decision

1. **Rows are commands.** Each row names a command id; the menu shows its title, greys it by its
   own `when` against the live editor, and shows its chord from the keybinding registry. A row
   whose command is not registered is left out. The canvas rows: Cut, Copy, Paste, Paste in
   place · Duplicate · Bring to front, Bring forward, Send backward, Send to back · Group,
   Ungroup · Delete · Select all.
2. **A right-click selects first**, as in InDesign: the menu acts on the item under the pointer
   when it is not already selected; on empty canvas the selection stays. Right-clicks outside
   the viewport keep the browser's menu.
3. **Keyboard:** Shift+F10 and the context-menu key run `paged.edit.contextMenu`, which opens the
   menu at the selection's centre (or the view's). Radix's menu gives roles, focus, arrows,
   Enter, Escape and typeahead.
4. **Alt chords match the physical key** for letters and digits: Option changes `event.key` on a
   Mac, so ⌥⇧⌘V and ⌥⇧⌘D would never have matched.

## Consequences

- Lock and Hide rows came with object lock (F-41, ADR 251); Fitting and Effects rows wait for
  commands that open them. No module contributes a context menu today (none existed inside raster frames
  either); a contribution type for plugin rows is a later, contract-level decision.
- Panel row context menus are not added: the audit asks for the canvas one.

## Amendment (2026-12-17): a menu for each target

Amended 2026-12-17: the menu is built for what it is about, see
[ADR 1248](1248-direct-layout-decisions.md) (the brief's 08.13–08.18 and 07.09; Direct Layout
track MN-3). The rows stay commands (§1).

- **Targets.** `apps/canvas/src/commands/context-menus.ts` holds the rows of six targets: a text
  range (08.13), a placed picture (08.14), the selected objects, with their count in Delete
  (08.15), a table cell, its row and column named (08.16), an empty page, its number named
  (08.17), and the pasteboard, which only changes the view (08.18). A module adds rows under
  `Context/<target>/…` (the reserved addresses of ADR 1218 as amended); a toggle shows the menu
  bar's check.
- **§2 as amended.** A right-click selects what it lands on first, as before. In the text being
  edited it keeps the text and opens the text's (or the cell's) menu. On an empty spot of a page
  it opens THAT page's menu (`pagePointAt` names the page) and the selection stays as it was;
  outside every page it opens the pasteboard's.
- **§3 as amended.** Shift+F10 builds the menu for the selection's target: for text or a cell it
  opens below the start of the range (or at the caret), so the menu leaves the text in view
  (anchored to the line: a menu taller than the room below scrolls there, and with too little
  room for a few rows it opens above the line, never over it; `context-menu-placement.ts`);
  otherwise at the selection's centre; with nothing selected, the page in view's menu at the
  view's centre. Every opening builds its own rows, and one a newer opening overtook shows
  nothing.
- **Select object here** (07.09). Over objects the menu leads with a chooser of the objects
  under the pointer, front to back, each by its name, its layer and its type, or "Locked"
  ("Headline · Type · Text frame"), with "Open Layers · N matches". Hovering or focusing a row
  outlines that object on the canvas (`PICK_PREVIEW`, drawn by `overlays/hover-preselect.tsx`);
  choosing one reads the objects under the point again and selects it only if it is still there.
  An answer a newer press or document change overtook is dropped (UXI-OWN-008).
- **A row that does not apply.** Its state is its command's applicability, the menu bar's verdict
  (`entryApplicability`): greyed, it says why (`data-why`) and runs nothing. A row whose command
  is not registered is left out, never shown dead.

Tests: `apps/canvas/test/unit/commands/context-menus.test.ts`,
`packages/shell/test/chrome/context-menu-placement.test.ts` and the release check RC3 under
`apps/canvas/tests/e2e/direct-layout/menus/`.
