# ADR 210 — One token file bridges the brand system to the UI substrate

- **Status:** Accepted. Recorded retroactively on 2026-10-02 from the code at `28dc764`.
- **Scope:** `packages/shell/src/styles/`, `packages/shell/tailwind.config.ts`,
  `packages/shell/src/components/ui/`, `packages/shell/src/icons/`, and every panel and
  chrome component that takes its colours from them

## Context

The editor's colours, type and spacing come from a design system kept in a separate brand
repository. The token file's header names that system's `colors_and_type.css` as "the source
of truth" and says a design refresh edits only this one file
(`packages/shell/src/styles/theme.css:20-24`).

The shell's widgets were set up on Tailwind and shadcn-style primitives over Radix on
2026-05-27 (commit `7acb799`). The repository does not record why. The commit message does
say what the token file is for: a bridge to the shadcn variable names, so that one
semantic-token edit propagates through every primitive.

Dark is the default theme. The theme provider gives the reason: dark is the primary surface
for "long design sessions", and light is the toggle for colour and proof judgement
(`packages/shell/src/state/theme-context.tsx:30-32`). A later commit (`46483fe`) records
what literal colours cost: components that still hardcoded light-theme colours were broken
on the dark default.

## Decision

`packages/shell/src/styles/theme.css` is the one file that carries the design tokens;
chrome and panels are to take colour, type and rhythm from it.

- Each theme has two layers. The first is `--paged-*` HSL channels, bridged onto the shadcn
  variable names (`--background`, `--primary`, `--border` and the rest). The second is
  resolved tokens for chrome, status signals, canvas overlays, fonts, spacing and motion
  (`--pg-*`, `--chrome-*`, `--status-*`, `--overlay-*`).
- `:root` holds the light theme and `.dark` the dark one. `ThemeProvider` toggles the `dark`
  class on `<html>`, defaults to dark, and stores the choice under `paged.theme`.
- The shell's Tailwind config maps its colour and font names to those variables; the app's
  config spreads the shell's.
- The widget substrate is ten primitives in `packages/shell/src/components/ui/` over Radix
  packages, with `cmdk`, `class-variance-authority` and `tailwind-merge`.
- Fonts are three `@fontsource` packages imported by `globals.css`. Icons are glyphs in
  three in-repo registries, resolved by name and drawn in `currentColor`.
- Chrome and panels do not hardcode colours. Colours that are document content (a swatch
  chip, an ink) stay literal.

## Evidence

- `packages/shell/src/styles/theme.css:20-36` — the header: source of truth, two layers, dark
  default; `:38-81` — channels and the shadcn bridge; `:160` — the `.dark` block
- `packages/shell/tailwind.config.ts:40-110`, `apps/canvas/tailwind.config.ts:28-33` — font
  and colour names read the variables; the app spreads the shell's config
- `packages/shell/package.json:24-44`, `packages/shell/components.json:1-21` — the Radix,
  `cmdk` and fontsource dependencies; the shadcn configuration
- `packages/shell/src/state/theme-context.tsx:39-49`, `:62-67` — storage key, default, toggle
- `packages/shell/src/styles/globals.css:25-37`, `:110-113` — font imports; the rules that
  re-apply overlay tokens, because an SVG presentation attribute cannot resolve `var()`
- `packages/shell/src/icons/Icon.tsx:26-29` — an icon is a name resolved to an original glyph
- `apps/canvas/tests/styleguide-panels.spec.ts:20-28`, `apps/canvas/tests/theme.spec.ts:20-24`
  — tests of the no-literal-colour rule and of the dark default
- `CLAUDE.md:113-137` — the rules as stated for contributors

## Alternatives considered

A third-party icon set was used and removed: commit `46483fe` replaced the `lucide-react`
icons in the primitives with the in-repo registry and dropped the dependency from the shell.
The same commit replaced Tailwind palette classes in panels with token classes.

## Consequences

A new chrome colour is added as a token in both `:root` and `.dark`, not as a literal. The
token set is a copy: nothing in this repository compares `theme.css` with the brand system's
file.

The no-literal-colour rule is tested by sample: the spec opens six panels, one per panel
archetype, and scans inline styles. `apps/canvas/tests/styleguide-icons.spec.ts` checks the
glyph registries, and `apps/canvas/tests/overlay-tokens.spec.ts` the overlay tokens. Literals
remain as `var()` fallbacks, as in `packages/shell/src/chrome/EditContextBreadcrumb.tsx:75`.

Some text names things that are gone. `packages/shell/src/styles/theme.css:23` and
`CLAUDE.md:126` refer to a dockview theme bridge; there is no `dockview-theme.css` and no
dockview dependency
([ADR 002](002-cockpit-over-dockview.md)). `packages/shell/components.json:20` still says
`"iconLibrary": "lucide"`, which the shell no longer depends on; `apps/devtools/package.json:28`
still lists `lucide-react`.

## Amendment 2026-11-13

The token file also carries the interface's sizes: control and row heights, icon size, panel
padding, section spacing and the chrome bars' heights, as Professional in the default block and
re-pointed by `[data-paged-editor][data-density="comfortable" | "compact"]`; the chrome reads them
instead of numbers. `docs/theme-tokens.json` lists each one's value per preset
([ADR 1209](1209-density-presets.md)).

## Amendment 2026-11-18

Document content that a panel shows with its own colours sits on paper, as it does on the
page. Such content mixes the document's literal colours with what has no colour of its own,
and on the dark chrome a stored dark ink could not be read: paged.sheet's Grid panel drew a
workbook's body cells (Excel's default font is "Text 1", stored black) near-black on
`--pg-bg`. The token file now carries `--paper`, `--paper-fg`, `--paper-rule`,
`--paper-selection` and `--paper-selection-wash`: the same in every theme (`.dark` does not
redefine them), with a darker ink and rule in high contrast. The panel kit exposes them as
`paper`. The content's own colours stay literal; its unstyled text, rules and selection take
these. `test/styles/theme-contrast.test.ts` holds the ink and the selection to the text
ratios on `--paper`, and the rule to 4.5:1 in high contrast.

## Amendment (2026-12-17): the interface accent is blue; the Direct Layout roles

Amended 2026-12-17 by the Direct Layout decisions, see [ADR 1248](1248-direct-layout-decisions.md)
(DL-D1, and the row "ADR 210, editor `CLAUDE.md` design system").

1. **The Direct Layout roles are tokens.** The brief's semantic roles (§04, "Depth and color";
   reference values in [`tokens.css`](../design/direct-layout/tokens.css)) are resolved tokens of
   both themes, with their exact light and dark values: `--pg-dock-bed`, `--pg-panel`,
   `--pg-panel-header`, `--pg-bar`, `--pg-text-primary`, `--pg-text-secondary`, `--pg-field`,
   `--pg-field-outline`, `--pg-group-perimeter`, `--pg-focus`, `--pg-link`, `--pg-selected-ref`,
   `--pg-selected-ref-fg`, `--pg-tool-active`, `--pg-tool-active-fg`, `--pg-warning-fg`,
   `--pg-warning-bed`, `--pg-success-fg` and `--pg-success-bed`, and the two depths
   `--shadow-contact` (a docked group; none in dark) and `--shadow-floating`. theme.css lists the
   mapping from each role to its token. Each has a high-contrast value in both variants
   ([ADR 1231](1231-high-contrast-and-aa.md)): text 7:1, the field outline, the group perimeter
   and the focus ring 4.5:1.
2. **The interaction accent is the brief's blue.** The focus ring (`--paged-ring`, so `--ring`),
   the primary action and links (`--paged-primary`, `--pg-primary` and its hover), the selection
   in the chrome (`--pg-primary-soft`, so `--selected-bg`, is the selected-reference tint), the
   active tool (`--chrome-slot-active`) and the selection on paper (`--paper-selection`) take the
   focus, selected-reference and selected-tool roles in both themes and in high contrast. Light
   draws the active tool as a filled blue target with a white glyph, where it was gray-800.
3. **What stays violet.** The brand violet stays with the brand's marks and the website. The
   canvas overlays keep their print cues (selection magenta, guides violet): §04 keeps paper,
   imagery and print values independent of the interface palette and asks nothing else of the
   overlays. `--status-progress` stays violet too: it is one hue of the status palette, whose
   blue is already `--status-info`.
4. **The token contract grows by additions only.** `docs/theme-tokens.json` gains the 21 tokens
   above; no token is renamed or removed, and a host's overrides keep working. Values change for
   the re-pointed accent tokens.
5. **Tests.** `test/styles/theme-contrast.test.ts` holds the roles to the brief's values in both
   themes and holds the role pairs (text 4.5:1, 7:1 in high contrast; the focus ring and the field
   outline 3:1, 4.5:1 in high contrast; the group perimeter 4.5:1 in high contrast) on the
   surfaces they are drawn on; `test/styles/panel-kit-tokens.test.ts` holds the panel kit's
   fallbacks to the new values.

## Amendment (2026-12-17): the theme follows the platform until the user chooses

Amended 2026-12-17 by the Direct Layout decisions, see [ADR 1248](1248-direct-layout-decisions.md)
(DL-D4).

1. **Three preferences.** `paged.theme` is System, Light or Dark. System follows the platform's
   `prefers-color-scheme` as it changes and is the default for a new user; Dark is no longer the
   default. A saved Light or Dark is kept, so a user who had the earlier default keeps Dark.
2. **Only a choice is saved.** The provider wrote its default on every mount; now nothing is
   written until the user chooses, so a new user keeps following the platform. The preference is
   per editor, in its storage (`state/storage.ts`), like the density and the contrast.
3. **Where it is chosen.** Edit ▸ Settings ▸ Appearance (As the system, Light, Dark;
   `paged.view.theme.system`, `.light`, `.dark`), and the header's toggle, which steps System →
   Light → Dark → System with the next one as its name. An embedding host still sets Light or
   Dark through `setTheme({ mode })`.
4. **Tests.** `test/settings/theme.dom.test.tsx` (the default, the live follow, a kept choice,
   reload, blocked storage, the commands and the menu's tick, the toggle's steps, two editors);
   `tests/e2e/uxi-accessibility.spec.ts` drives the menu under an emulated colour scheme. The
   Playwright suite runs as a dark platform (`playwright.config.ts`), the theme its specs were
   written against.

## Amendment (2026-12-17): values in the interface face; a fallback with Plex Sans's metrics

Amended 2026-12-17 by the Direct Layout decisions, see [ADR 1248](1248-direct-layout-decisions.md)
(DL-D3, "values are set in Plex Sans with tabular figures"; it withdraws the "mono tabular values"
rule of the editor's `CLAUDE.md`).

1. **Values.** A value (a number in a field, a measure, a count, a readout) is set in IBM Plex
   Sans with tabular figures: the new token `--font-value` (the interface face) with
   `font-variant-numeric: tabular-nums`, or the `.pg-value` class. The rulers, the precision
   magnifier, the new-document sizes, the list rows' secondary line, the colour wheel and mixer
   read it. The numeric field and the smart dial draw their value inline in `var(--font-mono)`; a
   rule in `globals.css` re-points that token to the value face inside them, until the field kit
   reads `--font-value` itself. Plex Mono stays for code: scripts, the REPL, the journal, paths,
   XML and error details.
2. **A fallback with matching metrics** (the brief, §04). `--font-sans` names
   `"IBM Plex Sans Fallback"` after Plex Sans: Arial (or Liberation Sans) with `size-adjust`,
   `ascent-override`, `descent-override` and `line-gap-override` measured from the two fonts'
   tables, so text set before the face loads, or in a glyph it lacks, takes the same room. Both
   shipped locales are Latin and Plex Sans covers them; a locale in another script adds its own
   measured face to the stack.
3. **Tests.** `test/styles/value-face.test.ts` holds the token, the class, the inputs' rule, the
   readouts and the fallback face; `apps/canvas/tests/theme.spec.ts` reads a value's computed face
   and figures in the browser.

## Related

- [ADR 002](002-cockpit-over-dockview.md) — the layout substrate that replaced dockview
- [ADR 204](204-declarative-property-panels.md) — the catalog leaves drawn with these tokens
- [ADR 207](207-honest-seams.md) — the disabled, neutral rendering of an unbacked control

## Amendment (2026-12-30): a host's brand colour is the interface's accent

1. **One token colours the interface.** `setTheme({ tokens: { "--paged-primary": … } })` set the
   one token it was given, and the interface paints its accent with sixteen others
   (`--pg-tool-active`, `--pg-link`, `--pg-focus`, `--pg-selected-ref`, `--chrome-slot-active`,
   `--paper-selection` and theirs), so a brand colour changed almost nothing. They are now
   derived from it (`packages/shell/src/styles/brand.ts`, pure) and set beside it on the editor's
   root (`state/host-tokens.ts`).
2. **The brand's exact colour where it fills, its hue where it is ink.** The filled button and
   the active tool are the colour itself, with white on it, or black where white does not reach
   4.5:1. Links, the focus ring and outlines take the hue, darkened (light) or lightened (dark)
   until they read at 4.5:1 on the surfaces they are drawn on; 7:1 in high contrast.
3. **What the host sets wins.** A token the host names itself is never derived; `null` gives it
   back to the brand, and `--paged-primary: null` gives every derived token back to the theme.
   They are derived again when the theme or the contrast changes.
4. **Values.** `--paged-primary` takes hex, the `H S% L%` channels or `hsl()`; another
   `--paged-*` colour given as hex is read as its channels.
5. **Tests.** `test/styles/theme-contrast.test.ts` holds ten brand colours, yellow, black and
   white among them, to the same pairs and bars as the editor's own themes;
   `test/settings/host-tokens.dom.test.tsx` holds the rest.
