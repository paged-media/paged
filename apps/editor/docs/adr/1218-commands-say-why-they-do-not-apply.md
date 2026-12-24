# ADR 1218 — Commands say why they do not apply

- **Status:** Accepted 2026-11-13. Amended 2026-12-17: §5, one command with several named
  routes ([ADR 1248](1248-direct-layout-decisions.md)). Amended 2026-12-17: the menus of the
  brief's chapter 33, see ADR 1248. Amended 2026-12-18: a row's reason is its description.
  Amended 2026-12-18: search loads the other shipped languages when it is first used.
  Amended 2026-12-24: what needs a document says so; Undo and Redo follow the timeline.
- **Scope:** `packages/shell/src/registries/command.ts` (`applicability`, on the contribution
  and the registry), `registries/command-reasons.ts` (new: `commandNeeds`, `whenNeeds`),
  `registries/types.ts` (`entryApplicability`), `chrome/applicability.ts` (`CommandState`,
  `CommandApplicability`), `chrome/MenuBar.tsx`, `chrome/CommandPalette.tsx` (the reasons, "Go
  to page …"), `apps/canvas/src/app-commands.ts` (`paged.view.goToPage`, the "Help: …"
  topics), the canvas command families that declare their needs (object verbs, arrange,
  insert, find, reflect, star, corner, appearance, pathfinder, barcode, stroke dashes),
  `scripts/applicability-guard.mjs`, and paged.draw's menu (one home per command). The
  interaction specification's `UXI-CMD-001`, `UXI-CMD-002`, `UXI-PNL-004` and decision D-16
  ([ADR 1201](1201-interaction-decisions.md)); the UX strategy's §5.7; task FI4 of
  [`interaction-plan.md`](../../../../docs/archive/editor/interaction-plan.md). Amends
  [ADR 249](249-offered-only-where-it-applies.md). Closes UX audit F-19.

## Context

ADR 249 made every entry onto a command ask the command's `when`, so the menus grey what the
registry would refuse. A `when` answers yes or no: the menus greyed a no with nothing to say,
the palette hid it (a user searching for "Group" with nothing selected was told "No
results"), and a key went quiet. The applicability vocabulary (`chrome/applicability.ts`)
named states for surfaces but not for commands. The palette could not navigate ("Go to page
14") or point to help, and paged.draw's menu repeated three host commands under other names
(F-19: Close path, Outline stroke, Type on path).

## Decision

1. **A command answers `applicability(state)`**: a state of the vocabulary (`here`,
   `elsewhere`, `absent`, and for commands `disabled`) and, when it is not `here`, a reason in
   words. The registry's `applicability(id)` is the one answer: unknown or not offered by this
   editor is `absent`; then the command's own applicability; then its `when`, which stays as
   the yes/no adapter (false without a reason reads "Does not apply here"). `invoke` runs only
   what reads `here`.
2. **Needs give the common reasons.** `commandNeeds(...)` builds an applicability from what a
   command needs, checked in a fixed order so the reason names the real obstacle: an open
   document ("Open a document first."), being outside an edit context (`elsewhere`: "Not
   while editing the web frame: press Esc to leave it."), no text caret, no point editing, a
   selection ("Select an object first."). The Object verbs, Arrange, Insert, Find, Reflect,
   Star, Corner, Appearance, Pathfinder, Barcode and Stroke dash commands declare theirs.
3. **Menus grey with the reason.** An entry that does not apply stays focusable and
   hoverable (`aria-disabled`, `data-disabled`, the reason as its tooltip and `data-why`);
   choosing it runs nothing and keeps the menu open. A seam stays the menu's `disabled`, with
   "soon".
4. **The palette lists a match it cannot run, with why** ("Not available here", greyed, the
   reason beside it), instead of hiding it. It navigates: "go to page 14", "page B-3" or "p4"
   (localized prefixes) offers "Go to page …" for a page by its name (folio) or its position,
   through the command `paged.view.goToPage` (`{ page }`), and says so when there is no such
   page. "Help: …" entries (scripting, templates, the built-in modules, keyboard shortcuts) are
   commands with keywords the palette also matches ("how do I script").
5. **One home per command** (F-19). paged.draw's menu no longer repeats Close path, Outline
   stroke and Type on path: they are the host's (Object ▸ Path, Object ▸ Type on a path); the
   draw commands stay for the palette and scripts. paged.image's Edit entries stay where they
   are: outside an image they raise the Image panel, which is an action, not a dead entry.
6. **The guard** (`scripts/applicability-guard.mjs`) counts the menu bar and the palette as
   participating surfaces, and fails when either renders commands without reading their
   reason.

## Consequences

- A plugin's command keeps `when`; its menu entries grey with "Does not apply here" until the
  contract carries a reason (a later contract change, not this record's).
- Tests: `packages/shell/test/registries/command-applicability.test.ts` (the registry's
  answer, the needs' order, `invoke` refusing), `packages/shell/test/chrome/command-why.dom.test.tsx`
  (the palette's reasons, "Go to page", the menu's tooltip), the canvas command families'
  reasons in `apps/canvas/test/unit/commands/command-reasons.test.ts`, and
  `tests/e2e/uxi-commands.spec.ts` in the running editor.

## Amendment (2026-12-17): §5, one command with several named routes

[ADR 1248](1248-direct-layout-decisions.md) amends "one home per command" (Direct Layout track
MN-1 of [`direct-layout-plan.md`](../direct-layout-plan.md)). A menu row is a command's
**route**: the command, a route name and an address, the path the row sits at and its label
(`RouteContribution`, `packages/shell/src/registries/menu.ts`). A route's identity is its
command and its name (`menu` for the menu bar, `context` under `Context/`, a family's own:
`window`, `plugins`), so one command may have several named routes, the menu bar's and a
context menu's, while a command has one route of a name and an address is one route's. The
address stays the public `menu:` id ([ADR 275](275-features-gate-what-is-offered.md)). What §5
removed stays removed: one command filed twice in the same menu under two names is two routes
of one name, which the registry refuses. A row registered the old way (`path` ending in its
label) is named by its address, so a plug-in that offers one command at two paths still
registers both.

The editor's own rows sit in one placement table per menu root
(`packages/shell/src/chrome/menu/placement/`, data only); a module asks for its row by command
and adds its behaviour (`placed(command, { when, checked, labelFor })`). A route may carry a
heading for its group (`groupLabel`), a tri-state check (`checked`: true, false or `"mixed"`,
shown as `aria-checked="mixed"`), a computed label (`labelFor`), search aliases (`aliases`) and
the addresses it had (`formerPaths`); the extension contract carries the same fields (C2 of ADR
1248, plugin-sdk `0.74.3-canary.157`). `Context/<target>/…` addresses for the targets `text`,
`picture`, `objects`, `cell`, `page` and `pasteboard` are reserved for the target-typed context
menus of MN-3; the frame-surface context menu skips them.

Where each row goes in Direct Layout is the migration table
`apps/canvas/src/commands/menu-migration.ts`, seeded from the brief's chapter 33. A row that
moves records its old address in `formerPaths`, and `scripts/feature-ids.mjs --deprecate-moved`
files the old id as a deprecation (PM-0013, amendment 2). Tests:
`packages/shell/test/registries/menu.test.ts`, `packages/shell/test/chrome/menu/placement.test.ts`,
`apps/canvas/test/shell/menu-tree.dom.test.tsx` (the rendered menu tree, unchanged by the move
into the tables), `apps/canvas/test/unit/commands/menu-migration.test.ts` and
`scripts/menu-moves.test.mjs`.

## Amendment (2026-12-17): command search finds more than commands

[ADR 1248](1248-direct-layout-decisions.md) makes the palette the editor's command search
(Direct Layout track MN-2 of [`direct-layout-plan.md`](../direct-layout-plan.md); the brief's
chapter 02, task 2, and studies 08.10, 11.37 and 13.05). The reasons above stay as decided; what
the palette finds and what a row shows grow:

- **Search providers.** Everything the palette finds besides commands comes from a search
  provider (`packages/shell/src/registries/search.ts`, `registries.searchProviders`): a heading,
  the results asked for each time the palette opens, and words a command is also found by. The
  editor registers the inspector's fields ("Reveal control" focuses the field in Properties
  through `focusInspectorField`, its value untouched; "Pin to bar" goes through the control
  bar's pin door, `state/bar-pins.ts`, and is offered only while a bar takes pins), the
  document's paragraph, character and object styles (applied where the user is, saying what
  they change), named glyphs, the Help commands, the Edit ▸ Settings rows (the shell's), and the
  menu migration table's old paths (`apps/canvas/src/search/`). A result that names its command
  stands for it and takes its row. Providers are the editor's own surface, not the extension
  contract; a plug-in's provider would be a contract change of its own.
- **Rows.** A row shows its route in the menus in the editor's language ("View ▸ Editing aids ▸
  Text threads"), its chord for this platform as the menus spell it (only a binding the host
  offers), and, where it cannot run, its reason. "Show in menu" (a button on the row and
  Shift+Enter) closes the palette and asks the menu bar to open the row's menu and submenus,
  focus the row and mark it (`chrome/menu/reveal.ts`); nothing is chosen. Rows that can run
  rank above rows that cannot, and the groups are ordered by their best match.
- **Old paths.** An address the migration table moves a command away from finds the command, in
  English and in German ("Window ▸ Utilities ▸ Scripts", "Fenster ▸ Hilfsprogramme ▸ Skript");
  a plural or an inflected ending still matches.
- **What the host offers.** A result whose features or command the host does not offer is not
  found, as a command is not (ADR 275); the same holds for recents and for a result's further
  actions (a style's "Style options…"). A pin keeps the features its field needs, and
  `pinOffered` gives the control bar the same test for the pins it stores.
- **Behaviour.** Escape closes the palette, focus goes back to the opener and the selection to
  what it was when the palette opened. Asking the assistant is the footer's explicit action
  (Mod+Enter), never a result and never what "No results." falls back to; "No results." offers
  "Clear search". Enter inside an input method's composition completes it and runs nothing (R10).
  "Clear recents" (and the command `paged.palette.clearRecents`) removes the one key
  `paged.palette.recents.v1` from the editor's storage.

Tests: `packages/shell/test/chrome/command-search.dom.test.tsx`,
`apps/canvas/test/panels/command-search.dom.test.tsx` (DL-11.37 over the real inspector and
engine), `apps/canvas/test/shell/command-search.dom.test.tsx` (DL-08.10 over the real menus) and
`apps/canvas/test/unit/search/menu-paths.test.ts`.

## Amendment (2026-12-17): the menus of chapter 33

Amended 2026-12-17: the menu tables follow the brief's chapter 33, see
[ADR 1248](1248-direct-layout-decisions.md) (Direct Layout track MN-3 of
[`direct-layout-plan.md`](../direct-layout-plan.md)). §5 as amended above holds: a command keeps
one route of a name, and its other routes have other names (Place image… has the menu bar's
route in File and the route `insert` in Insert; a panel's Window row and its row at its point of
use, Edit ▸ Settings ▸ Shortcuts or Object ▸ Align, are two routes of one command).

- **Ten roots.** File, Edit, Insert, Object, Type, Layout, View, Plugins, Window, Help, each from
  its placement table (`packages/shell/src/chrome/menu/placement/`; Insert and Window have
  tables of their own now). The submenus the chapter names are there: File ▸ Open by format,
  Import artwork, Other formats, Automate; Insert ▸ More shapes, Story elements, Links and
  references, Fields and data; Object ▸ Arrange, Select, Appearance, Masks, Paths, Constraints;
  Type ▸ Character formatting and Paragraph formatting (one section each, under one heading);
  View ▸ Preview options, Physical size, Grids and snapping, Diagnostics; Help ▸ Guides and
  Diagnostics.
- **Sections.** A route may name the group its OUTERMOST submenu takes in its menu
  (`outerGroup`), so a submenu sits in the section the table gives it while its rows keep their
  own sections and headings inside (Edit ▸ Settings ▸ Appearance under Application). A route
  that opens another site says so (`external`: a ↗ after the label, "Opens another site" to a
  screen reader).
- **The Direct Layout body's rows are table rows.** Window ▸ Find panel…, Window ▸ Workspace ▸ …,
  Window ▸ Reset current workspace…, View ▸ Focus workspace options… and the preview toggle are
  placed (`body: "direct"`, `preview: true`), registered only while their body or build is.
  Window ▸ Workspace lists the workspaces, the current one checked (`paged.workspace.choose.<name>`).
- **Window.** Its categories are Color, Styles, Type and tables, Pages and layout, Objects and
  images, Interactive, Data and automation, Output and review, Diagnostics; Utilities is gone,
  its panels in those. A panel used at its point of use (`pointOfUse`: Control, Keyboard
  shortcuts, Info, the inspectors, the AI assistant) has no Window row; Find panel… finds every
  panel. Plugins ▸ lists each built-in module by what it opens (Presentations, Documents,
  Spreadsheets, PDF, Data, Draw, Image, Web).
- **Help.** About Paged… opens the version details with Copy version details; Report an issue…
  opens a report the user writes and reviews first, and nothing leaves the editor unless the
  user opens the issue form from it (the summary and the details go into the form's address,
  never sent by the editor).
- **A narrow editor** keeps six menus and nests the rest, whole and in order, under More; a
  narrower one nests all of them under Menu (`chrome/menu/more.ts`). The contextual menus stay
  beside More.

Every old address is a `formerPaths` of its route and a deprecated id
(`scripts/feature-ids.mjs --deprecate-moved`), and the migration table
(`apps/canvas/src/commands/menu-migration.ts`) sends every brief path and every old one to where
the row is. Tests: `packages/shell/test/chrome/menu/tree.test.ts`, `more.test.ts`,
`apps/canvas/test/shell/menu-tree.dom.test.tsx`, `direct-layout-menus.dom.test.tsx` and
`apps/canvas/test/unit/commands/menu-migration.test.ts`.

## Amendment (2026-12-18): Go to page from search is one Back step

Amended 2026-12-18 by Direct Layout track DG-3 (13.05), see
[ADR 1248](1248-direct-layout-decisions.md). Search's "Go to page …" goes through the editor's one
page go-to, the Go to page dialog's (`pageDoorsOf(scope).pages.goToPage`): it fits the page and
records the place it leaves, so Back returns to the spread and the zoom the search started from.
It used to tween the camera without a history entry. Test:
`apps/canvas/test/panels/search-go-to-page.dom.test.tsx` (DL-13.05: offline, nothing asks the
network).

## Amendment (2026-12-18): a greyed palette row is reachable

A palette row that cannot run where the user is (a command's or a result's, §4) is greyed by
style (`data-palette-greyed`), never cmdk's `disabled`: that sets `aria-disabled`, which takes the
row out of the arrows' reach, and with it Show in menu from the keyboard and from a screen reader.
The arrows walk onto it, Enter runs nothing and keeps the palette open, Shift+Enter shows it in the
menu, and its description (`aria-describedby`) is the footer's Shift+Enter hint. The palette's
highlighted row is a controlled value of cmdk, which reports the row it moves to only to a
controlled value; until then Shift+Enter and the hint had no row to act on. Tests:
`packages/shell/test/chrome/command-search.dom.test.tsx`, `command-why.dom.test.tsx`.

## Amendment (2026-12-18): the reason is reachable without a pointer (Direct Layout §32)

Amended 2026-12-18 by the Direct Layout decisions, see [ADR 1248](1248-direct-layout-decisions.md)
(the brief's "Temporarily disabled": "verify the reason without relying on pointer hover"): a
menu-bar or context-menu row that does not apply stays focusable and is described
(`aria-describedby`) by its reason, a note beside the row (`chrome/menu/why.tsx`), not only by
its title. Tests: `apps/canvas/test/states/action-temporarily-disabled.dom.test.tsx` (`DL-S-temporarily-disabled`).

## Amendment (2026-12-18): the other languages load when search first asks

The editor's German is no longer part of its first load: each package registers a loader for its
catalogue (`defineTranslationsLoader`, `@paged-media/strings`) and a start in German awaits them
all before the first paint (`loadLocale`). An English editor therefore holds no German until
something asks for it. Old menu paths and the reuse keywords are still found in English and in
every shipped language (§ "Old paths" above): the providers ask for the shipped languages the
first time search runs (`apps/canvas/src/search/languages.ts`) and find the words of each once
its catalogue is in; until then, the words of the languages already loaded. Tests:
`apps/canvas/test/unit/search/menu-paths.test.ts`, `apps/canvas/test/shell/german-start.dom.test.tsx`.

## Amendment (2026-12-24): what needs a document says so, and Undo and Redo follow the timeline

With nothing open, Undo, Redo, Unlock all on spread, Show all on spread, the page keys, the zoom
and fit rows, Export PDF…, Export IDML copy… and every row that writes one typed core operation
(Move pages…, New master…) looked available and did nothing. Each now declares
`commandNeeds("document")`, so the menus, the palette, the header's Export and the document row's
Undo and Redo give the reason "Open a document first." Rows that open a panel (Object ▸ Align) stay
available: the panel is there without a document.

A route may carry a state of its own (`RouteContribution.applicability`), asked once its command
applies. Edit ▸ Undo and Redo use it: "Nothing to undo." once the document's timeline has been
read and holds no step, or once the edit context that owns undo says so. It greys the row and the
document row's button, never the command: ⌘Z right after an edit runs before the timeline is read
again, and a timeline that cannot be read greys nothing. The document row's buttons and the
header's Export stay focusable while greyed (`aria-disabled`, the reason as their description), so
undoing the last step from the keyboard keeps the focus. Window ▸ Undo workspace change has a
history of its own and is untouched. Tests:
`apps/canvas/test/unit/commands/{command-reasons,undo-label}.test.ts`,
`apps/canvas/test/shell/document-actions.dom.test.tsx`.
