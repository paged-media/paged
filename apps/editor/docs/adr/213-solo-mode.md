# ADR 213 — Solo mode is a filter over the same app

- **Status:** Accepted. Recorded retroactively on 2026-10-02 from the code at `28dc764`.
- **Scope:** `apps/canvas/src/solo/`, the solo wiring in `apps/canvas/src/main.tsx`, `packages/shell/src/state/chrome-storage-scope.ts`, `scripts/solo-profiles-guard.mjs`

## Context

A plugin can be offered as an application of its own: the drawing plugin as an illustration
program, the document plugin as a word processor. Commit `97333d0` (2026-08-25) introduced
this for six plugins under the name solo mode.

The header of `apps/canvas/src/solo/profiles.ts` records the assumption that was dropped. It
had been expected that such an application needs a document model of its own: one artboard
or one canvas in place of a run of pages. A scoping note of 2026-08-25, which the comment
names, found that a blank document created at 2000 by 2000 points already has one page of
that size, accepts inserts and renders. The comment concludes that a one-page document is an
artboard, and that the constraint "lived in the DEFAULTS and the FURNITURE"
(`profiles.ts:22-29`). The commit message adds that the plugin contract does not change: the
host declares the profile, and the plugin does not know it is hosted solo.

## Decision

`?solo=<name>` starts the ordinary editor with one plugin bundle activated and an allow-list
of host surfaces. A profile is configuration, resolved once at module scope before React
renders. There is no second entry point, no second build and no second document model.

- A `SoloProfile` names one bundle id, a title, a document size, the host panels, tools and
  top-level menus it keeps, the cockpit slots, the rail entries and the palette suggestions.
- Six profiles exist: `paged.draw`, `paged.image`, `paged.sheet`, `paged.doc`, `paged.web`
  and `paged.data`. An absent, empty or unknown name resolves to `null`, and the ordinary
  editor starts.
- `main.tsx` filters `BUILT_IN_PANELS`, `BUILT_IN_TOOLS`, `PANEL_RAIL` and the host menu
  items by the profile. Panels named by the profile's slots and rail survive, the tools in
  `ALWAYS_IN_PALETTE` are always kept, and a menu disappears when none of its items remains.
- Only the profile's bundle is passed to `loadGuarded`; the other seven are never activated.
- The profile registers one workflow mode under the existing id `design`. The mode switcher
  is not rendered for a single mode.
- The shell creates one blank document of the profile's size at start, when none is open.
- `setChromeStorageScope` appends `.solo.<bundle id>` to the `localStorage` keys of the
  cockpit layout and the workflow mode, before their first read.

## Evidence

- `apps/canvas/src/solo/profiles.ts:18-45` — what solo is and is not; allow-list and not deny-list
- `apps/canvas/src/solo/profiles.ts:49-79`, `:466-502` — the profile shape, the six profiles, total resolution
- `apps/canvas/src/main.tsx:1884-1947`, `:1755-1760`, `:1839-1849` — resolution at module scope, the storage scope, the filters, the props handed to `PagedShell`
- `apps/canvas/src/main.tsx:1302-1341` — one bundle activated; "NOT a download win", because the eight imports are static
- `apps/canvas/src/solo/mode.ts:26-37`, `:44-58` — the single mode and why its id is `design`
- `packages/shell/src/PagedShell.tsx:457-479` — the document created at start
- `scripts/solo-profiles-guard.mjs:2-32`, `.github/workflows/tests.yml:173-180` — the id check and its CI step

## Alternatives considered

A separate document model per product: dropped for the reason given in Context. A deny-list:
rejected in the comment, because every new host panel would then appear in every profile
without anyone deciding so (`profiles.ts:34-39`).

Profiles for the PDF and IDML format bundles: not offered. Between them they contribute one
importer and one exporter and no command, panel, tool or edit context (`profiles.ts:475-482`).

## Consequences

A plugin needs no code to be hosted solo. Its own panels, tools and menus arrive with the
bundle; the profile lists only host surfaces.

The allow-list has the opposite failure: a renamed host panel or tool drops out of a profile
without an error. `scripts/solo-profiles-guard.mjs` resolves every id against the code that
registers it and runs in the `checks` job. Where a bundle's manifest cannot be read it checks
the host ids only and prints which profiles went unchecked; the script states that this is
the case for `@paged-media/doc` in that job (`scripts/solo-profiles-guard.mjs:63-79`).

Solo saved no download when this was written: all eight bundle modules were imported
statically and evaluated, and only the `activate()` of the other seven was skipped. Since
[ADR 222](222-code-split-plugin-bundles.md) the bundles are separate chunks, and solo fetches
only its own. The mode id `design` is reused because
`WorkflowMode` is a closed union; the id is also a storage key, which is why the storage
scope exists (`packages/shell/src/state/chrome-storage-scope.ts:16-40`).
`apps/canvas/tests/journey/focused/solo-mode.journey.spec.ts` starts every profile and
checks its page size, its own panels and its menus.

Two comments do not match the code. `profiles.ts:42-44` says `profiles.spec.ts` resolves the
ids; no such file exists, and the check is the guard script. `profiles.ts:54` says
`File ▸ New` creates a document of the profile's size; the command is registered without a
default size (`packages/shell/src/PagedShell.tsx:857-862`) and falls back to Letter
(`packages/shell/src/state/commands/file-commands.ts:91`), so only the start document has it.

## Related

- [ADR 201](201-plugins-as-pinned-packages.md) — why all bundles are compiled in
- [ADR 203](203-shell-is-a-registry-host.md) — the registries the filtered lists are handed to
- [ADR 002](002-cockpit-over-dockview.md) — the fixed workflow modes whose id solo reuses
- [ADR 216](216-test-tiers.md) — the `checks` job and the journey tier

## Amendment — 2026-10-22

Solo mode is now the presets `solo:<name>` of the editor profile
([ADR 274](274-the-editor-profile-is-runtime-data.md)). `?solo=<name>` still accepts exactly
the six names and boots the same surfaces, which a unit test holds every preset to.
`resolveSoloProfile`, `solo/mode.ts` and the `SOLO_SURFACES` block of `main.tsx` are gone;
`solo/profiles.ts` keeps the profile data, from which the presets are built. Mode ids are open,
so the reason given above for reusing `design` no longer binds; the presets keep it so stored
layouts are unchanged. `scripts/solo-profiles-guard.mjs` is replaced by
`scripts/profile-presets-guard.mjs`, which reads the presets as data and checks them against
the surface inventory, including the bundle whose manifest the old guard could not read.

## Amendment (2026-10-25): a seventh profile

`paged.slide` joins the six: PowerPoint's Normal view at the deck's size, with the deck's
keys scoped to its document context ([ADR 307](307-the-slide-profile.md)).

## Amendment 2026-12-19: the solo presets in the Direct Layout workspace

The panel rail is deleted ([ADR 1251](1251-direct-layout-shell.md)), so a preset's `panelRail` list
went too: a panel it named is registered through the preset's panels, and the All panels picker,
the Window menu and a group's "+" offer it.

## Amendment 2026-12-24: paged.draw finishes a job

The draw preset takes the PDF module beside its own bundle (`alsoBundles`): Illustrator files and PDF pages
are read by it, and without it the importer could only refuse. It also takes the surfaces an illustration is
finished with: Artboards and the Artboard tool, the Mesh tool, Character and Paragraph, Asset export, Export
center, Outputs, Preflight and Separations. Pages, masters, stories and styles stay out. The journey
`draw-artboards.journey.spec.ts` runs one job of three artboards in the preset and in the full editor.

## Amendment (2027-01-02): an application owns its first screen and its files

Solo is still the same app and the same build, but no longer only a filter. A preset may name an
application ([ADR 1265](1265-a-profile-names-an-application.md)): its own menu table, its own first
screen, and a document kind ([ADR 1266](1266-a-document-kind-owns-the-files.md)) that answers New,
Open, Save and Undo. `solo:sheet` is the first whose document is no page; in a host that stores
`.paged` files it stays the sheet on a page it was. The conclusion above that
a one-page document is an artboard holds for drawing; it was never true of a workbook.

File ▸ New now makes a document of the profile's size, which the Evidence above notes it did not.
