# ADR 1209 — Density presets

- **Status:** Accepted 2026-11-13.
- **Scope:** `packages/shell/src/styles/theme.css` (the density tokens and the
  `[data-density]` presets), `packages/shell/src/state/density.ts` (the preference, the commands,
  Edit ▸ Settings ▸ Interface density), `packages/shell/src/state/editor-root.tsx`
  (`data-density`), the chrome that reads the tokens (header, context toolbar, the dock's tab
  strip, the document title bar, the mode bar, the cockpit kit), `scripts/theme-tokens.mjs` and
  `docs/theme-tokens.json`.
- **Implements:** the redesign strategy's §2.5.

## Context

Every bar of the chrome had its height written in its own inline style — the header 46 px, the
context toolbar 44, the dock's tab strip 36, the document title bar 34, the mode bar 48 — and the
kit's panel padding, section spacing and button heights likewise. A user could not make the
interface denser for long sessions or roomier on a touch-capable screen, and a design change meant
finding each number.

## Decision

Three presets, chosen in Edit ▸ Settings ▸ Interface density (`paged.view.density.comfortable`,
`.professional`, `.compact`) and remembered as the preference `paged.density`:

| Token                   | Comfortable | Professional (default) | Compact |
| ----------------------- | ----------: | ---------------------: | ------: |
| `--density-control-h`   |       36 px |                  30 px |   26 px |
| `--density-row-h`       |       34 px |                  28 px |   24 px |
| `--density-icon`        |       20 px |                  18 px |   16 px |
| `--density-pad`         |       18 px |                  14 px |   10 px |
| `--density-section-gap` |       18 px |                  12 px |    8 px |
| `--chrome-header-h`     |       52 px |                  46 px |   40 px |
| `--chrome-toolbar-h`    |       50 px |                  44 px |   36 px |
| `--chrome-tabstrip-h`   |       40 px |                  36 px |   30 px |
| `--chrome-titlebar-h`   |       38 px |                  34 px |   28 px |
| `--chrome-modebar-h`    |       54 px |                  48 px |   40 px |

The default block of `theme.css` holds Professional, which is the interface as it was; the other
two are `[data-paged-editor][data-density="…"]` blocks that re-point the tokens. The editor's root
element carries `data-density` (like the theme's class, never the page's `<html>`), so two
editors on a page keep their own. The chrome's bars, pills and the cockpit kit's padding, section
spacing and buttons read the tokens instead of numbers.

Density is the interface's size only. The canvas's zoom, the document's geometry and the
overlays drawn over the document read none of these tokens, and a switch is no undo step.

`docs/theme-tokens.json` lists each density token's value per preset (`densities`), generated
by `scripts/theme-tokens.mjs`; a host that sets a token through `setTheme` overrides it in every
preset.

## Consequences

- The presets and the preference are tested on the root element and in storage
  (`packages/shell/test/settings/density.dom.test.tsx`); the e2e test switches each preset
  through the menu and asserts the header's height, the unchanged zoom, page sizes and history
  (`apps/canvas/tests/e2e/uxi-workspace.spec.ts`).
- A new bar or kit control takes its height and spacing from these tokens.
- Panels outside the kit keep their own spacing until they move onto it.

## Amendment (2026-12-17): Standard is the Direct Layout reference density

Amended 2026-12-17 by the Direct Layout decisions, see [ADR 1248](1248-direct-layout-decisions.md)
(DL-D3, and the rows "ADR 1209, 1212, 1219" and "ADR 1209, editor `CLAUDE.md` mono rule").

1. **Professional is Standard.** The default preset is labelled Standard. Its stored value
   (`professional`), its command (`paged.view.density.professional`) and its menu id
   (`menu:Edit/Settings/Interface density/Professional`) keep the old name, so a saved choice, a
   host's profile and a shortcut survive; the row shows Standard through its computed label and
   the command's title is "Density: standard".
2. **Standard takes the brief's geometry** (§04; [`tokens.css`](../design/direct-layout/tokens.css)):
   header 48, bar 76, control 32, panel header 38, field radius 4, panel radius 5, dock gutter 6,
   inset 12, gap 8, pair gap 10. Seven tokens are new: `--density-bar-h`,
   `--density-panel-header-h`, `--density-field-radius`, `--density-panel-radius`,
   `--density-dock-gutter`, `--density-gap` and `--density-pair-gap`. The brief's header is
   `--chrome-header-h`, its control `--density-control-h` and its inset `--density-pad`; the right
   dock's tab strip, the current shell's panel header, follows the panel header to 38.
3. **The current cockpit's bar keeps its height.** Its context toolbar is one row, so
   `--chrome-toolbar-h` stays 44 in Standard. The 76 px two-row bar is the Direct Layout shell's
   (`--density-bar-h`, built by track CB). The row height, icon size, section gap, title bar and
   mode bar have no value in the brief and keep theirs.
4. **Compact and Comfortable are derived.** Every length is Standard's times 7/8 (Compact) or 9/8
   (Comfortable), rounded to the nearest pixel, a half up:

| Token                      | Comfortable | Standard (default) | Compact |
| -------------------------- | ----------: | -----------------: | ------: |
| `--density-control-h`      |       36 px |              32 px |   28 px |
| `--density-row-h`          |       32 px |              28 px |   25 px |
| `--density-icon`           |       20 px |              18 px |   16 px |
| `--density-pad`            |       14 px |              12 px |   11 px |
| `--density-section-gap`    |       14 px |              12 px |   11 px |
| `--density-bar-h`          |       86 px |              76 px |   67 px |
| `--density-panel-header-h` |       43 px |              38 px |   33 px |
| `--density-field-radius`   |        5 px |               4 px |    4 px |
| `--density-panel-radius`   |        6 px |               5 px |    4 px |
| `--density-dock-gutter`    |        7 px |               6 px |    5 px |
| `--density-gap`            |        9 px |               8 px |    7 px |
| `--density-pair-gap`       |       11 px |              10 px |    9 px |
| `--chrome-header-h`        |       54 px |              48 px |   42 px |
| `--chrome-toolbar-h`       |       50 px |              44 px |   39 px |
| `--chrome-tabstrip-h`      |       43 px |              38 px |   33 px |
| `--chrome-titlebar-h`      |       38 px |              34 px |   30 px |
| `--chrome-modebar-h`       |       54 px |              48 px |   42 px |

5. **Tests.** `packages/shell/test/settings/density.dom.test.tsx` holds Standard to the brief's
   values, every preset to the derivation and the relabelled row and command;
   `apps/canvas/tests/e2e/uxi-workspace.spec.ts` asserts the header's 42, 54 and 48 px.
   `docs/theme-tokens.json` gains the seven tokens with their values per preset.
