# ADR 274 — The editor profile is runtime data

- **Status:** Accepted 2026-10-22. Amended 2026-11-18 (the rail decides the start tool, the
  modifier hints and the fill and stroke wells).
- **Scope:** `packages/shell/src/profile/` (the profile, its resolution, region edits, the shape
  check, the region filter), `packages/shell/src/state/chrome-regions.tsx`, the regions in
  `PagedShell.tsx`, `chrome/Header.tsx`, `chrome/MenuBar.tsx`, `chrome/ToolRail.tsx`,
  `chrome/PanelRail.tsx`, `chrome/RegionItems.tsx` and `cockpit/CockpitLayout.tsx`;
  `packages/shell/src/state/workflow-mode-context.tsx`; `apps/canvas/src/profiles/` and the
  profile wiring in `apps/canvas/src/main.tsx`; `scripts/profile-presets-guard.mjs`. Amends
  [ADR 213](213-solo-mode.md). Tasks A1–A6 of
  [the composable editor's plan](../../../../docs/archive/editor/composable-editor-plan.md).

## Context

Solo mode (ADR 213) showed that a different application on the same editor is configuration:
which bundle, which host panels, tools and menus, which mode, how big a new document is. It
was configuration the code could not hand around. A `SoloProfile` was TypeScript compiled into
the app and chosen by `?solo=`, `main.tsx` filtered by it in its own block, and the shell drew
every region of its chrome whatever the profile said: the header, the menu bar, the rails and
both cockpit columns were always there. The mode union was closed, so a solo app borrowed
`design`, and the guard that checked the profiles read their source with regular expressions.

An editor that a host embeds and shapes ([the concept](../composable-editor.md) §5) needs
the same idea as data: given at start, adjustable one entry at a time, and able to remove
parts of the chrome as well as filter registrations.

## Decision

An **editor profile** is data. A profile names a preset it `extends` and may set its title,
bundles, host panels, modes, regions, canvas furniture, start document size and storage scope,
and adjust regions by edits. `resolveProfile` expands the `extends` chain over a base that is
the editor as it was, layer by layer: a layer's field replaces its parent's, a region absent in
a layer inherits, `null` removes it, and the layer's edits (`remove`, `insert`, `set`, by exact
id, glob, `first`, `last` or index) apply after its regions. `validateProfile` reads a profile
from unknown data field by field, as stored settings are read (ADR 247). Neither throws: an
unknown preset, a cycle, a malformed field or an edit that cannot apply is a problem in the
result, and the editor still starts.

**Regions are optional.** `PagedShell` takes the profile's regions and canvas furniture and
publishes them through a `ChromeRegions` context. A removed region is not rendered and
reserves no space: the header, its menu bar and search, the context toolbar, the tool rail,
the left and right columns, the panel rail, the mode bar, the command palette, and the title
bar, rulers and thumbnail rail of the canvas column. Without a profile every region is there.
Tab and Shift+Tab still hide what a profile keeps.

**A region's list is an allow-list in order.** The menu bar keeps the top-level menus it
names, the tool rail the tools, the panel rail the launchers; a region that keeps everything
drops what it excludes. The entry `@bundles` keeps what the activated bundles contribute to
that region where it stands. A header list replaces the header's right-hand cluster, and the
new actions bar appears under the header when a profile gives it items; both render commands
as buttons that grey while they do not apply (ADR 249) and leave `host` slots for components
an embedding host supplies.

**The app applies the profile.** `main.tsx` resolves one profile at module scope from
`?profile=<preset>`, with `?solo=<name>` as the spelling of ADR 213, and `applyProfile`
decides which host panels, tools, rail launchers, modes and menus are registered and which
bundles are activated. The six solo profiles are the presets `solo:<name>`; `full` is the
editor. There is no solo-specific code outside the presets and the URL alias.

**Mode ids are open.** `WorkflowMode` is the six ids plus any string, so a preset declares its
own mode. The provider reads any stored id, and the shell falls back to the first registered
mode when the stored one is not this editor's. An editor with one mode shows no mode badge.

**The preset guard reads presets as data** and checks every id they name (bundles, panels,
mode slots and palette suggestions, rail tools and launchers, menus, header and actions-bar
commands) against the surface inventory of ADR 227, which reads plugin surfaces from each
bundle's manifest. It replaces the regular-expression guard.

## Evidence

- `packages/shell/test/profile/profile.test.ts`: resolution, edits, the shape check.
- `apps/canvas/test/unit/profiles/presets.test.ts`, `apply.test.ts`: every solo preset
  resolves to, and applies as, the surfaces its `SoloProfile` produced by hand.
- `apps/canvas/test/shell/regions.dom.test.tsx`, `modes.dom.test.tsx`: the shell mounted over
  the engine with regions removed, lists applied and open modes.
- `apps/canvas/test/unit/settings/url-flags.test.ts`: `url.solo` and the new `url.profile`.
- `scripts/profile-presets-guard.mjs`, run in the editor's `checks` job.

## Alternatives considered

A second entry point per shape, or a separate shell for the template shapes: rejected for the
reasons ADR 213 gave against a second document model. Hiding regions with CSS: rejected,
because a hidden region still registers, still takes keyboard focus and still reserves its
measured space. Deny-lists for presets: rejected for ADR 213's reason.

## Consequences

A host can describe an editor without code, and the template shapes of the concept (a canvas
with a form, a viewer) are profiles. Feature gates over the same ids come next (task B). The
`@bundles` entry is the one place where a list is not a pure allow-list; it exists so that a
solo preset need not know the menus and tools of its bundle.

## Related

- [ADR 213](213-solo-mode.md) — solo mode, now the presets `solo:<name>`
- [ADR 203](203-shell-is-a-registry-host.md) — the registries the region lists draw on
- [ADR 227](227-surface-conformance.md) — the surface inventory the guard checks against
- [ADR 247](247-stored-settings-are-shape-checked.md) — the shape check a profile follows

## Amendment — 2026-11-18: the rail decides the start tool, the hints and the wells

The viewer preset ([ADR 276](276-filling-a-template.md): "a hand and zoom rail, nothing else")
showed more than its rail. The tool provider started every editor on Selection, and the rail never
hides the tool in hand, so a viewer showed Selection, active, above Hand and Zoom. The modifier
hints followed the tool in hand, so its first-use strip (Shift, Alt, Cmd, Space) covered the
bottom of the stage. The rail's foot drew the fill and stroke wells in every editor that had a
rail. The docs' scripting lab mounts the viewer with `role: "editor"` so its scripts can write
([ADR 212](212-one-automation-surface.md), amendment 1), and it showed all three.

**What the rail offers is one question.** `ChromeRegions.offersTool(id)` answers it from the
profile's `tool-rail` region (`railOffersTool`: a list's ids and globs, `@bundles` for a tool the
host did not register, nothing when the region is removed). `PagedShell` passes the host's tools
to `chromeRegionsOf` for `@bundles`. The rail draws what it offers and the features allow, as
before. Three things now follow the same answer:

- **The start tool.** `ToolProvider` starts on the first of Selection, Hand and Zoom the rail
  offers (`startToolOf`): Selection in the full editor, the solo presets and `template-fill`, as
  before; the Hand in `viewer`. An editor whose rail offers none of them, or that has no rail
  (`form`), starts on the Hand: panning is the one thing every canvas does, and each of the
  three is registered in every editor (`ALWAYS_IN_PALETTE`).
- **The modifier hints.** The strip shows only for a tool the rail offers, and only such a tool
  counts a use. A tool the profile does not show is not one the user is learning: Selection
  reached by a shortcut in a viewer, Direct Selection spring-loaded on a rail that leaves it out,
  any tool in an editor without a rail. This rule was chosen over "no hints without a context
  toolbar or menu bar", which would be a proxy: the hints describe the tool in hand, and the rail
  is where the profile says which tools the user has. In the full editor every tool is offered, so
  nothing changes there.
- **The fill and stroke wells.** They colour what the rail's tools select and make (the
  selection, or the defaults of what is drawn next), so they follow the profile's rail, not the
  session's role: the foot draws them only while the rail offers a tool other than the ones you
  look with (`VIEW_TOOL_IDS`, Hand and Zoom). The role says what the engine permits; the regions
  say what the chrome shows. A viewer with an editing role (the lab) still has nothing on its rail
  to colour with. Soft proof and the screen mode stay at the foot: they are ways of looking. The
  wells came with the tool rail itself and no record chose them for a look-only rail.

The viewer preset keeps its page thumbnails (`canvas.thumbnails: true`). A host that wants the
canvas alone turns them off in the profile it passes:
`{ profile: { extends: "viewer", canvas: { thumbnails: false } }, role: "editor" }` (or
`features: { "chrome:thumbnails": false }` in the same profile object).

Evidence: `apps/canvas/test/embed/viewer-quiet.dom.test.tsx` mounts the app's canvas over the
engine as the lab does and finds Hand and Zoom on the rail with the Hand in hand, no hint strip
and no wells, with role `viewer` and with role `editor`, the thumbnails gone with
`canvas.thumbnails: false`, and the full editor unchanged; `packages/shell/test/stores/tool-state.dom.test.tsx`
(the start tool), `packages/shell/test/overlays/modifier-hints.dom.test.tsx` (the hints),
`packages/shell/test/profile/profile.test.ts` (`railOffersTool`); the journeys
`tests/journey/focused/demos.journey.spec.ts` (the lab's frame) and
`tests/journey/focused/template-fill.journey.spec.ts` (`?profile=viewer`).


## Amendment — 2026-12-17: an embed refuses an unknown profile

Resolution stays total, but an embed no longer starts on an unresolved profile. Before, a profile
whose `extends` named no preset (a misspelt `template-fil`) resolved to the base profile and
reported a problem that only reached the console: the host meant to hand a filler a form and
handed them the full editor, every panel and the role "editor". The safe default for an unknown
name was the least safe profile there is.

- **An embed refuses it before anything mounts.** `createEditor`, `mountEditor` with a `profile`
  and the iframe bridge (`embed.html`, which calls `createEditor`) reject with an `EditorError`
  of the new code `unknownProfile` when the profile's `extends` chain names no preset or returns
  to itself. The check runs after the isolation check and before the sample catalog is read or
  any element is created. The message names the preset, the closest one when there is a close
  one ("Did you mean "template-fill"?") and lists them all.
- **The closest preset** is the one at the smallest edit distance (Levenshtein, a swap of two
  neighbouring letters counting as one edit, letter case ignored), within a third of the name's
  length and never more than three edits; none, when nothing is that close.
  `packages/shell/src/profile/resolve.ts` (`closestPreset`) computes it, and each such
  `ProfileProblem` carries `code` (`unknownPreset` or `presetCycle`), `preset` and `suggestion`
  beside its message. `unresolvedPreset(problems)` picks the problem that leaves the profile
  unresolved; a malformed field is reported as before and is never a reason to refuse.
- **A development URL stays lenient, and says so.** The page entry's `?profile=` (and `?solo=`)
  still opens the full editor for a name that is no preset, so a typo in an address bar does not
  leave a blank page; the notice strip now says it in the editor ("No preset is named
  "template-fil", so the full editor is shown instead. Did you mean "template-fill"?"), with a
  Hide button, also under automation, since it reports the address and not the machine
  (`ProfileNotice`, `apps/canvas/src/panels/runtime-notices.tsx`).
- `@paged-media/editor`'s `EditorErrorCode` gains `unknownProfile` (`src/types.ts`, held to the
  embedding API by `test/conformance.ts`).

Evidence: `apps/canvas/test/embed/unknown-profile.dom.test.ts` (createEditor refuses a misspelt
preset and a profile object extending one, mounting nothing and reading no catalog; every preset
resolves; the bridge fails the init with the code; the URL stays lenient and reports the closest
preset), `apps/canvas/test/panels/runtime-notices.dom.test.tsx` ("the profile notice", in
English and German) and `packages/shell/test/profile/profile.test.ts` (the closest preset, the
problem codes).

## Amendment — 2026-12-17: the Direct Layout regions

Two region ids join `REGION_IDS` (`packages/shell/src/profile/types.ts`) and `@paged-media/editor`'s
`RegionId` (held to it by `test/conformance.ts` in both directions): `shelf`, the Direct Layout
workspace's bottom shelf, and `document-row`, its row above the canvas
([ADR 1251](1251-direct-layout-shell.md)). For the deprecation window two ids of the cockpit,
deleted on 2026-12-19, are aliases: `mode-bar` set to
null hides the shelf as well, and `panel-rail` set to null hides the groups' tab strips, each
group then showing its panel without tabs, so a profile written for the cockpit keeps its meaning
([ADR 1248](1248-direct-layout-decisions.md), the conflict row of ADRs 259, 274, 283, 284 and
213). Evidence: `apps/canvas/test/shell/direct-layout.dom.test.tsx` ("aliases").

## Amendment — 2026-12-17: an unknown profile is an error, and permissions are a ceiling

[ADR 1248](1248-direct-layout-decisions.md) (its row for ADRs 274, 276, 1225 and 294) makes an
unknown profile a restricted error: an embedding host's misspelt preset mounts nothing and
rejects with `unknownProfile` and the closest preset, as the amendment above already does for
`createEditor` and the frame bridge, before anything mounts. Lenient resolution stays for
development URLs, which show the full editor with the notice. The brief's 14.10 holds it:
`apps/canvas/test/embed/permissions.dom.test.tsx` ("DL-14.10").

A host's `permissions` (`export`, `open`, `place`) are feature DENIALS
([ADR 1253](1253-embedded-jobs.md)): the profile's feature rules still decide what is offered,
newest first, but a denied feature stays off whatever a later rule or an `enable` says. Every
door reads the same check, the command registry's `offered`.

## Amendment — 2026-12-18: two restricted presets, a bundle list's order, a panel's doors

The Direct Layout brief's release check 4 (chapter 33) names three hosts: the full workspace, an
anonymous embed and a constrained template. The two restricted ones are presets, so a host and a
test boot the same thing (`?profile=`, `createEditor`): `embed-anonymous` is the full workspace
without the picture editor (its generative tools need a model host) and without the assistant;
`template-constrained` is a filler's full workspace, menus and search kept, with the publication
and the picture editor only. Neither sets a storage scope: the recent commands and the stored
workspace are the full editor's, and what a preset leaves out stays stored for when it is there
again.

A profile's bundle list activates in the order it names (it activated in the table's order): a
host decides the order its modules load in, and the module directory does not depend on it (the
brief's 08.08). A panel the editor does not offer (`panel:<id>` off) takes its Show and Hide
commands with it, so the palette, the menus and the keys offer no door to it. Evidence:
`apps/canvas/tests/e2e/direct-layout/menus/profiles.spec.ts` ("DL-RC4", "DL-08.08"),
`apps/canvas/test/unit/profiles/apply.test.ts` and
`packages/shell/test/registries/command-applicability.test.ts`.

## Amendment — 2026-12-30: a host's configuration is checked before anything mounts

A check of the embedded editor found that a misspelt option handed a customer more than the host
meant to: `role: "Filler"` gave full rights, `{ profil: "viewer" }` and `{ extend: "template-fill" }`
opened the full editor, and an unknown region, panel or command was dropped without a word.
`validateProfile` existed and only its test called it. Now one check stands before `createEditor`,
`mountEditor` and the frame bridge (`apps/canvas/src/embed/config.ts`, `checkConfig`), with one rule:

- **What decides the customer's rights is refused.** An unknown role, an unknown preset, a profile
  object without a preset it extends: nothing mounts, and the promise rejects with a coded
  `EditorError` that names the closest valid word. `setRole` refuses the same way. In a frame the
  refusal is answered (`paged:failed`, with its code and problems); it no longer ends in the time
  limit.
- **Everything else is told and left out.** An unknown option, region, panel, command or value
  becomes a diagnostic with "Did you mean …" (the console, and `onDiagnostic` where the host
  listens), and the editor starts without it.

The words come from the registries and the committed `feature-ids.json`, so a new id needs no second
list. Evidence: `apps/canvas/test/embed/wrong-options.dom.test.ts`, a table of wrong options run
directly and through the frame: each is refused or told, and none hangs.

## Amendment — 2026-12-30: what a customer's editor shows

1. **No inventory of design tools, no settings.** `template-fill`, `form` and `viewer` switch two
   new features off, `chrome:all-tools` (the rail's All tools) and `chrome:settings` (the rail's
   settings button), with the settings' key and Save a copy's. `viewer` has no key for Save
   either. A host switches one on again by its id. The presets that edit a publication keep them.
2. **Tools and handles follow the role.** A tool contribution may say what it needs
   (`ToolContribution.needs`, a permission of the engine's). A session is offered the tools its
   role can use anywhere in the document: a filler has Selection, Type where a field takes text,
   Hand and Zoom, and no Pen or Rectangle, whichever preset it runs in; the tool's activation
   command goes with it (`packages/shell/src/state/role-tools.ts`). The resize and rotate handles,
   the live shape handles and the threading ports are drawn where the selected item may be
   changed that way, and not at all for a viewer (`state/item-permission.ts`).
3. **The header and the actions share a row** when the header is a list of commands and the
   actions bar holds only commands at its end; they wrap where the width ends. The host's Submit
   is the filled button. A button whose command does not apply is grey: Undo with nothing to undo.
4. **The document row says what it says in words.** Its parts are three groups, the state, the
   history and the views, with a divider only between two that show something. The save state and
   the readiness always read their words; beside the tabs of several documents, below 1100 px,
   the dot stands alone. The proof menu starts with Normal and ticks the current view.
5. **The page strip** shows for a document of two pages or more. Its thumbnails keep their
   proportions within the strip, the numbers are under them, and its arrows stand only while it
   scrolls.
6. **A filler's save asks nothing.** The first save of a document asks an editor where it goes
   ([ADR 1203](1203-save-status-says-what-is-saved-where.md)). In a filler's or a viewer's
   session it runs the host's `save` action, else it downloads the `.paged`
   (`SaveDoors.asksWhere`), from the button and from its key.
7. **The host brings the document.** On a slow connection a customer met the full editor's start
   screen before the document was there: New document, Open… and the sample publications, beside a
   form that said it had no fields and a Submit that did nothing. In an embedded `template-fill`,
   `form` or `viewer` the permission `open` is withheld unless the host sets it to true
   (`hostPermissions`), and the canvas with nothing open offers what the editor offers: there, a
   line that nothing is open. While `createEditor` starts, an editor whose document the host brings
   (in the config, as a sample or a seed, or in these presets) shows the first stage of a load,
   "Opening…" (`expectDocument`), which takes no document's place. Until a document is open the
   form says nothing about fields, and Submit and Save are grey. An editor that is the page keeps
   New and Open… in every preset.

Evidence: `apps/canvas/test/unit/profiles/presets.test.ts`,
`packages/shell/test/chrome/rail/rail-features.dom.test.tsx`,
`packages/shell/test/state/role-tools.dom.test.tsx`,
`packages/shell/test/overlays/role-handles.dom.test.tsx`,
`apps/canvas/test/embed/fill-chrome.dom.test.tsx`,
`packages/shell/test/cockpit/thumbnail-rail.dom.test.tsx`,
`apps/canvas/test/unit/app/save-paged.test.ts`,
`apps/canvas/test/embed/nothing-open.dom.test.tsx` and
`packages/editor/e2e/host-page.spec.mjs`.

## Amendment — 2027-01-02: `application`

A profile gains one field, `application` ([ADR 1265](1265-a-profile-names-an-application.md)): the
document kind, the menu table and the defaults of an editor that is one program. It resolves as the
other fields do. Two gaps in what the preset guard read are closed with it: a mode's centre slot
(`slots.canvas: "panel:<id>"`) is checked against the inventory as the docks' slots are, and search
lists only the menu routes the profile's menu bar has.
