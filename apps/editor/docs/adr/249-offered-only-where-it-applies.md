# ADR 249 — A control is offered only where it applies: the command's `when`, the field's kind

- **Status:** Accepted 2026-10-19. Amended 2026-12-17: the menus offer a command only once
  it exists, see [ADR 1248](1248-direct-layout-decisions.md). Amended 2026-12-18: Remove picture
  stands greyed in the picture's menu and says why, see ADR 1248. Amended again 2026-12-18: Remove
  picture is not registered until the engine empties a frame, see ADR 1248. Amended a third time
  2026-12-18: Remove picture is registered and offered, on the engine's `removePicture`. Amended
  a fourth time 2026-12-18: Select › row, column or table select cell ranges.
- **Scope:** `packages/shell/src/registries/types.ts` (`entryApplies`), `chrome/MenuBar.tsx`,
  plugin-sdk's `contribute.menu`, `apps/canvas/src/object-commands.ts`,
  `catalog/object-model.tsx` and `object-field.tsx` (not applicable), `catalog/leaves.tsx` and
  `@paged-media/ui` `NumberInput.unsetText` (an unset length), and the panels with stale seams.

## Context

The command registry refuses a command whose `when` is false, silently. A menu entry asked
only its own `when`, so it was offered where its click would be refused: the Object verbs with
nothing selected (SH-8, UX F-14), a bundle's workbook verbs with no workbook (MNU-1, the SDK
built an entry's `when` from its scope only), an entry onto a command the bundle never
registered (HOST-7), the workbook verbs after a failed import (SHT-3), New colour group with no
document (PN-157). Fields did the same: core's "this kind has no such entry" showed as mixed
and the field stayed live, sending a write the engine refused (PN-3, PN-200, PN-253, PN-257);
an unset length showed as 0 (auto leading 0 pt, an untouched opacity 0 %, an untinted swatch
0 %: PN-21, PN-250, PN-164). Panels kept seams for reads and writes the engine had gained
(PN-23, PN-101, PN-111, PN-258, PN-302). InDesign greys what does not apply and names Auto.

## Decision

- An entry applies when its own `when` holds, its command is registered, and the command's
  `when` holds (`entryApplies`); the menu greys it otherwise. The SDK refuses a menu entry onto
  a command the bundle has not registered and folds the command's `when` into the entry's.
  Each Object verb's `when` asks for a selection; a sheet verb's for an open workbook (an
  engine and an active sheet, what its handler asks).
- A field whose every target answers `absent` (the kind carries no such entry) reads as not
  applicable and has no commit, so it sends nothing. A list row is the exception: there
  `absent` is the empty list, which can grow.
- An unset length reads as the property's schema default (the catalog's `default`: opacity,
  scale, tint and alpha 100 %), else as 0, the InDesign default of most lengths; a field whose
  unset state has a name says it (`unsetText: "Auto"` on leading) and stays editable.
- A seam is removed when the engine has the read or the write it waited for.

## Consequences

SH-8, MNU-1, HOST-7, SHT-3, PN-157, PN-3, PN-200, PN-253, PN-257, PN-21, PN-164, PN-250, PN-23,
PN-101, PN-111, PN-258 and PN-302 close. A bundle that registers a menu entry before its
command now fails at activation in enforce mode; every built-in bundle registers its commands
first. A mixed selection (a rectangle and an oval) stays live; a write that reaches the oval is
refused as one batch and said in words (PN-4).

## Amendment 2026-11-13

[ADR 1218](1218-commands-say-why-they-do-not-apply.md) keeps `when` as the yes/no adapter and adds
the reason: a command answers `applicability(state)` (a state and, when it is not `here`, why in
words), the registry's `applicability(id)` is the one answer `invoke`, the menus and the palette
use, and an entry that does not apply stays greyed but tells why (its tooltip in the menus, a
"Not available here" row in the palette instead of being hidden).

## Amendment (2026-12-17): the chapter 33 rows that wait

Amended 2026-12-17: the menus of the brief's chapter 33, see
[ADR 1248](1248-direct-layout-decisions.md). A row the chapter names whose command does not exist
yet is not offered as if it did (ADR 207 as amended): no route, no seam that looks enabled. The
row keeps its old place until its command does: Layout ▸ Delete page and Object ▸ Generate
image… were the moves the migration table still listed (both made on 2026-12-18: Delete pages…,
below, and Generate image…, [ADR 313](313-generate-image-fills-any-image-frame.md) as amended)
(`apps/canvas/src/commands/menu-migration.ts`, `hostMenuMoves`). File ▸ Package for handoff… came
back once its command worked (`paged.file.package`, the brief's 13.22), at chapter 33's address. A context-menu row
whose command is not registered is left out (ADR 232 §1), so a target's menu names only what
runs. The rows chapter 08 names that wait on engine or editor support are not offered:

- Remove picture (08.14): no operation takes the picture out of a frame and keeps the frame
  (amended 2026-12-18, below: the row stood greyed with its reason; the second amendment of
  that day takes it out again).
- Select › row, column or table (08.16): neither the engine nor the editor selected more than one
  cell or a whole table; Select cell stayed (amended 2026-12-18, below: offered on the cell
  range).
- Edit ▸ Settings ▸ Customize quick controls as a Settings page: the Settings window has none; the
  row opens the Control panel, as the migration table says.

A panel's row at its point of use applies where the panel does, and a Window row of the same
panel stays one click from Find panel….

## Amendment (2026-12-18): Layout ▸ Delete pages…

Amended 2026-12-18: Layout ▸ Delete page moved to Layout ▸ Delete pages… (the brief's 08.06), see
[ADR 1248](1248-direct-layout-decisions.md). Its command, `paged.insert.deletePage`, now acts on
the pages highlighted in the Pages panel, else the page in view; the row names them ("Delete pages
6–7…") and the Pages panel's confirmation asks about exactly those pages before anything is
deleted. An editor that mounts no confirmation (a headless one, a script's) deletes at once.

## Amendment (2026-12-18): Remove picture says why it waits

Amended 2026-12-18: Remove picture (08.14), see [ADR 1248](1248-direct-layout-decisions.md). The
row stands in the picture's menu, between Lock frame and Delete frame, where the brief puts it, as
a command that never applies (`paged.picture.remove`): on one picture it is greyed with the
reason, that taking the picture out while keeping the frame is not possible yet and that Replace
image… changes it and Delete frame removes both ([ADR 1218](1218-commands-say-why-they-do-not-apply.md));
elsewhere it says what to select. It runs nothing, so no row looks enabled without a command
behind it. Once an operation empties a frame, the command applies and the brief's acceptance can
be claimed.

## Amendment (2026-12-18, second): Remove picture waits unregistered

Amended 2026-12-18: Remove picture (08.14) again, see [ADR 1248](1248-direct-layout-decisions.md)
(DL-D6: a surface without engine support is not offered in production) and ADR 207 as amended.
The greyed row of the amendment above is withdrawn: `paged.picture.remove` is not registered, so
the picture's menu, the palette and search do not offer it, as the amendment of 2026-12-17 had it.
A command that can never apply is a seam, however honestly it explains itself. The engine has no
operation that empties a graphic frame and keeps it: `placeImage` needs a source,
`replaceImageBytes` without bytes clears only the embedded bytes and keeps the link and the image
element, `relinkImage` keeps the image element, and `deleteFrame` resolves page items only, which
a placed picture is not. Remove picture comes with an operation that takes out the frame's link,
bytes, image element and its transform in one undo step, the frame's box, path and text wrap
kept; the brief's acceptance (crop, enter the image, return, remove, undo restores the cropped
picture) is claimed then.

## Amendment (2026-12-18, third): Remove picture is offered

Amended 2026-12-18: Remove picture (08.14), on the engine's `removePicture` (engine ADR 1395),
which empties a graphic frame of its link, bytes, image element and transform in one undo step
and keeps its box, path, paint and text wrap. `paged.picture.remove` ("Remove picture, keep
frame") is registered on the selected frames that show a picture (one batch, one undo step, for
several) and stands in the picture's menu right before Delete frame, so the last two rows tell
the empty frame that survives from the frame deleted. On a frame without a picture it says what
to select. Select › row, column or table (08.16): the amendment below.

- Tests: `apps/canvas/tests/headless/commands-targets.test.ts` (`DL-08.14`: crop, enter the
  image, return, remove; the bounds and wrap kept; one undo brings the cropped picture back),
  `apps/canvas/test/unit/commands/context-menus.test.ts`.

## Amendment (2026-12-18, fourth): Select › row, column or table

Amended 2026-12-18: the cell's Select › submenu (the brief's 08.16). The editor selects a range of
cells now (Direct Layout 09.22: an anchor and a far corner), so Select row, Select column and
Select table need no engine support: `paged.table.selectRow`, `paged.table.selectColumn` and
`paged.table.selectTable` read the table's size (`tableRowCount`, `tableColumnCount`) and make the
cell selection the range from the row's first cell to its last, the column's top to its bottom,
or the table's first cell to its last; the caret leaves, nothing is written. A size that cannot
be read is said and nothing is selected. The cell's menu offers them with Select cell as one
submenu, Select › Cell, Row, Column, Table.

- Tests: `apps/canvas/test/unit/commands/target-commands.test.ts`,
  `apps/canvas/test/unit/commands/context-menus.test.ts`,
  `apps/canvas/tests/headless/commands-targets.test.ts` (the ranges on a real table).
