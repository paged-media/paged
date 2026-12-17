# ADR 1247 — Direct Layout is adopted

- **Status:** Accepted 2026-12-17. This records the decision to adopt; nothing of the brief is
  implemented by it. What ships is in [`status.md`](../status.md).
- **Scope:** the editor (`apps/editor`): the shell, the chrome, the canvas, the panels, the
  settings, the dialogs, the embedding API and every built-in module's edit context, tools and
  panels, in every profile. The document adopted:
  [`design/direct-layout/README.md`](../design/direct-layout/README.md) ("Paged 1.0 · Direct
  Layout", cited here as "the brief, §n" or "DL-07.01" for a study), with its
  [`catalogue.json`](../design/direct-layout/catalogue.json) and
  [`acceptance-tests.csv`](../design/direct-layout/acceptance-tests.csv), kept as delivered. The
  decisions on it are [ADR 1248](1248-direct-layout-decisions.md); the work is planned in
  [`direct-layout-plan.md`](../direct-layout-plan.md); the coverage report is
  [ADR 1249](1249-direct-layout-coverage.md).

## Context

The brief is an illustrated design and implementation brief written against revision 41efd74.
It fixes one reference workspace, in light and dark, and derives everything else from it:

- **Regions.** A 48 px header holds the ten menus in their familiar order, search, a workspace
  selector and Export. Below it, a 76 px control bar that names its target first. A 54 px tool
  rail. A left dock with Pages over Layers and a right dock with Styles, Paragraph and Swatches,
  each a group with its own tabs, height and scroll. A document row with tabs, save state, Undo,
  Redo and Proof. A 40 px bottom shelf for Preflight, Links, Data, Find results, page
  navigation and zoom (§01, §03).
- **A visual system.** Semantic roles with light and dark values, type and geometry for the
  reference density, an icon grammar, numeric and selection behaviour, keyboard and feedback
  rules (§04).
- **Routes.** Where a capability lives: tool family, contextual bar, dock tab, details view, wide
  editor, Settings or staged decision. A contract for contributed bar controls. Rules for the
  rail, context menus and embedded editors (§05).
- **Delivery.** Six vertical slices, ten stop-release tests R01–R10 and an evaluation with
  designers (§06).
- **388 studies** in 25 chapters (§07–§31): workspace interactions, menus, 77 contextual bars,
  21 tool families, 38 shared controls, 32 settings, 25 dialogs, 12 embedded states, and 153
  panels of the core and the eight modules. Each study has an interaction rule and an acceptance
  test.
- **Appendices.** An interaction state matrix of 26 states (§32), the migration of all 287
  captured menu strings (§33), and the 57 entries of the configuration inventory (§34).

Read against the code at 41efd74, no study is met as specified. About four in five have a
capability whose surface or semantics differ; the rest are missing or need engine work. Four
stop-release tests fail today:

- **R01.** The write-back handle of a picked file is kept before the replace question, so Save in
  that prompt writes the open document's bytes into the new file
  (`packages/shell/src/PagedShell.tsx`, `apps/canvas/src/session-continuity.ts`).
- **R02.** The loaded-thread controller captures every pointer press, panels included, and a
  test asserts that a press outside the canvas cancels.
- **R03.** The numeric grammar groups thousands, so "8.268" typed in a German locale reads as
  8268, and a test asserts it.
- **R05.** Preflight findings carry no run, job or revision. A late result overwrites a newer
  state, and an edit never marks a clean result stale.

R07 (the customer job across two documents) fails on every clause.

## Decision

1. **The brief is the editor's normative design target.** Its study numbers, stop-release
   tests, release checks, states and configuration entries are stable ids: `DL-<number>`,
   `DL-R01`…`DL-R10`, `DL-RC1`…`DL-RC5`, `DL-S-<state>`, `DL-C-<source id>`. Where it
   conflicts with an accepted record, the record stands until amended. ADR 1248 decides each
   conflict and the owner's choices, and the record it changes gets a dated note pointing there.
2. **It lands behind a flag, then becomes the editor.** The new shell mounts under the profile
   feature `workspace.directLayout`. The current cockpit and the new shell share the registries,
   the commands, the selection and the engine client, with no second document model (ADRs 213,
   274). Both pass the same gates while the flag exists. The default flips once the reference
   scene and R01–R10 pass. The current cockpit is then deleted.
3. **The order is the brief's.**
   - Protect the publication.
   - Establish the common controls.
   - Deliver the reference scene.
   - Migrate the live surfaces by stable id, keeping aliases, menus, pins and keyboard routes.
   - Extend to the modules and hosts.
   - Release candidate.
   R01, R02, R03 and an interim R05 are fixed on the current shell first.
4. **A study is done when its acceptance test passes** in a working editor and asserts the
   model, the undo history and the focus. Image capture and layout measurements never count as a
   pass (the brief, §32, "Test record"). The coverage report of ADR 1249 counts the claims.
5. **Saved arrangements migrate by id.** A layout gets a schema version, is migrated on a copy,
   keeps unknown fields for inactive modules and falls back to a recoverable default. Preference
   migration stays separate from the publication format (the brief, §06).
6. **A moved command keeps its id and its shortcut.** Its old label and path stay searchable as
   localized aliases, filtered by the same permissions as the route (the brief, §33).

## Consequences

- A record that the brief supersedes or amends is changed in the same commit as the code that
  changes its behaviour, not before. ADR 1248 lists them.
- The public ids that move (`menu:`, `panel:` and region ids) go through `deprecated-ids.json`
  and its deprecation window.
- New capabilities that the brief needs from the engine are reached from every surface the
  engine serves: scripts, the CLI, plug-ins and the editor.
- The brief's "Soon" items (Package for handoff, Print, Create guides) are built, not dropped.
