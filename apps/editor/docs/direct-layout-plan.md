# Direct Layout — implementation plan

December 2026. Companion to the [Direct Layout brief](design/direct-layout/README.md), adopted by
[ADR 1247](adr/1247-direct-layout-is-adopted.md), with the decisions of
[ADR 1248](adr/1248-direct-layout-decisions.md). This plan says **what is built, where, in which
order, and how each step is proven**. When code lands, ADRs record the decisions and
[`status.md`](status.md) records what ships. This plan is then amended or retired; it never
overrides either.

**Status, 2026-12-20:** built and on main. Every entry of the inventory is claimed by a test, the
default changed and the workspace before it is deleted ([ADR 1251](adr/1251-direct-layout-shell.md),
last amendment). The final pass ran every workflow on main, the nightly showcase, perf and fuzz runs
included, and all of them are green. What follows is the plan as it was followed; its present tense
is of December 17.

Paths use these abbreviations where they are shortened: SH = `apps/editor/packages/shell/src`,
CV = `apps/editor/apps/canvas/src`, UI = `apps/editor/packages/ui/src`, ENG =
`engine/core/crates/paged-canvas/src`. Line numbers are as of revision 41efd74 and serve as
orientation only. `DL-07.01` is the brief's study 07.01; `R01`…`R10` its stop-release tests.

## 0. Where the editor stands

Read against the code at 41efd74, no study of the brief is met as specified. About four in five
have a capability whose surface or semantics differ; the rest are missing or need engine work.
Four stop-release tests fail today:

- **R01**: the write-back handle is bound at pick time, so Save in the replace prompt writes the
  open document's bytes into the new file.
- **R02**: the loaded-thread controller captures every pointer press.
- **R03**: the numeric grammar groups thousands.
- **R05**: preflight findings carry no run stamp.

R07 fails on every clause.

## 1. Programme shape

The phases follow the brief's six vertical slices (ch06). Tracks run in parallel inside a phase, each in its own worktree with its own Playwright port, and are cleaned up after landing.

| Phase                     | Brief slice    | Tracks                                            | Exit evidence                                                                                                                                                        |
| ------------------------- | -------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A · Ground**            | before slice 1 | W0, CL-1, PP                                      | Brief and ADRs on main. Inventory and ratchet live. Feature folders in place. R01/R02/R03/R05-interim pass on the **old** shell                                      |
| **B · Common controls**   | 2              | VS, FC, EN-1, MN-1, contract C1                   | A number field in bar, inspector, dialog and embed reaches one operation with identical precision and states (brief slice 2)                                         |
| **C · Reference scene**   | 3              | SH, CB, PN-1, MN-2, MD-0 spike                    | Flag-on workspace matches both reference renders at 1680×1050 and the three laptop sizes. Task 1 (local edit → shared preview → reflow visit → cancel → undo) passes |
| **D · Live surfaces**     | 4              | MN-3, ST, DG, PN-2, CB-2, CL-2, contract C2, EN-2 | Every core study (ch07–23) claimed. Ch33 release checks pass. Missing plug-ins keep their saved state                                                                |
| **E · Modules and hosts** | 5              | MC, EM, MD, EN-3, contract C3                     | ch24–31 and ch14 claimed. R06, R07, R08, R10 pass                                                                                                                    |
| **F · Release candidate** | 6              | AP, flip, CL-3 removal, final CI                  | All 388 + R01–R10 + RC1–RC5 claimed. Default flipped. Old shell deleted. Every workflow green                                                                        |

### Serialization points

Each of these has one owner at a time:

- the plugin-api/plugin-sdk canary bumps C1–C3 (`extensions / contract-guard`);
- protocol bumps, owned by EN (`channel.rs` `PROTOCOL_VERSION`, starting at 90);
- `feature-ids.json` and `deprecated-ids.json`;
- `theme-tokens.json`;
- `eslint-suppressions.json` and `compiler-coverage.json`;
- the inventory file.

### Hot-file ownership

- SH owns the shell layout files: `PagedShell.tsx` after its split, `cockpit/*`, `Header.tsx`.
- CB owns the control bar and `ToolRail.tsx`.
- MN owns `MenuBar.tsx`, `registries/menu.ts` and `CommandPalette.tsx`.

---

## 2. Wave 0 (W0): docs, decisions, inventory, harness, flag

### W0.1 · Import

1. `git fetch && git merge origin/main`.
2. Copy into `apps/editor/docs/design/direct-layout/`: README, `catalogue.json`, `acceptance-tests.csv`, `tokens.css`, `THIRD-PARTY-NOTICES.txt`, and an `ABOUT.md`.
3. Replace each image embed with a plain `screen: <file>.png (design archive)` line.
4. Scan for public-repo rule breaches (named people, private paths). The package's import notes and git bundle stay out.
5. The screens and the two single-file copies go to the design archive.

### W0.2 · Records

- **ADR 1247**, "Direct Layout is adopted": the brief is the editor's normative target, cited as "DL §n / DL-07.01".
- **ADR 1248**, "Direct Layout decisions": the owner table above, plus the conflict resolutions in §2.1.
- **ADR 1249**: the inventory and ratchet (mirrors ADR 1202).
- **PM-0025** opens new ranges once the current ones fill: editor 1400–1499, engine 1500–1599. The engine has only 1389–1399 left. Add the row to `docs/adr/README.md` and run `node tooling/docs/adr-numbers.mjs`.
- Write an in-repo programme plan, `apps/editor/docs/direct-layout-plan.md` (abbreviations SH/CV/UI/ENG as in `interaction-plan.md`), and later a `status.md` refresh.

### W0.3 · Inventory and ratchet

- `apps/editor/scripts/direct-layout-inventory.json` is synced with `--sync` from `catalogue.json` and the CSV, never by hand. It holds:
  - 388 studies `DL-<num>`;
  - `DL-R01…R10`;
  - `DL-RC1…RC5` (the ch33 release checks);
  - `DL-S-<state>` (the 26 ch32 states);
  - `DL-C-<id>` (the 57 ch34 configuration entries).
- Curated columns per entry: track, phase, owner files, engine gap, status (`legacy|partial|done`), exception.
- `scripts/dl-coverage.mjs` reuses `scripts/surface/covers-reader.mjs`, as `uxi-coverage.mjs` does. Tests claim an id in their title (`DL-07.01 — …`) or with `@dl:` tags.
- The ratchet works both ways (`dl-acknowledged.json`). It adds the moon task `editor:direct-layout-contract` and a step in the `surface` job of `editor-tests.yml`.
- A screenshot never counts as a pass (brief ch32 "Test record").

### W0.4 · Harness

- **Reference fixture.** "Fieldwork · Issue 04", a fictional 96-page `.paged` sample built by a script under `apps/editor/apps/canvas/src/samples/` (ADR 1243 sample route). It contains:
  - the four-word headline on p. 6;
  - Feature title used 12× on 8 pages, one with a preserved local leading;
  - a threaded story with overset;
  - a table with cell B3;
  - a placed `paper-fold.tif`;
  - locked Folio and Background layers;
  - sections; and masters A and B.
- Plus a second document, "Cover studies", for the multi-document and R01 tests.
- **Shell-agnostic Playwright drivers**: `tests/drivers/{menus,bar,docks,rail,panels,dialogs}.ts`. They address roles, accessible names and `data-dl-id` (study or registration id) only. This is the "rewrite DOM-pinned specs" extra; CL-2 migrates the existing specs onto them.
- **Matrix helpers**:
  - viewports 1680×1050, 1440×900, 1366×768, 1280×720, a short split window and 640×400;
  - browser zoom 125 % and 200 %;
  - locales de-AT, en-US, an RTL locale and a tall-mark script;
  - forced colors, reduced motion, coarse pointer;
  - two instances;
  - a restricted host profile.

### W0.5 · Flag

- The profile feature `workspace.directLayout`, set by `?workspace=direct` or a Settings toggle. `createEditor({profile})` can opt in.
- `PagedShell` mounts either the legacy cockpit or the new `DirectLayoutShell`. Both use the same registries, commands, selection and engine client. No second document model (ADR 213/274 spirit).
- Specs built on the drivers run on both shells (Playwright project `shell=legacy|direct`) until the flip.

### 2.1 ADR changes recorded in ADR 1248 (each landed by the owning track)

| ADR                                                                     | Change                                                                                                                                                                                                                                                                                                                         | Track |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----- |
| 002, 265, 271                                                           | Superseded. Grouped docks, drag and keyboard docking, Move panel…, no panel rail (`rail:true` becomes a default group membership), group tab strips                                                                                                                                                                            | SH    |
| 259, 274 (`REGION_IDS`), 283, 284, 213                                  | Amended. New landmarks and regions (shelf, document row) with aliases for `mode-bar` and `panel-rail`. Breadcrumb in the document row. Full-screen and solo use the new regions                                                                                                                                                | SH/MN |
| 1208                                                                    | Amended. Defaults 246/314. Collapse order: bar groups → More, then the least-essential unpinned group → labelled row. Bottom shelf replaces the mode bar                                                                                                                                                                       | SH    |
| 1209, editor `CLAUDE.md` mono rule                                      | Rebaselined (decision above)                                                                                                                                                                                                                                                                                                   | VS    |
| 210                                                                     | Blue interaction roles. `theme-tokens.json` additions only (public `setTheme` contract)                                                                                                                                                                                                                                        | VS    |
| 1211                                                                    | A location records and restores the selection (still not an undo step, D-15)                                                                                                                                                                                                                                                   | SH    |
| 1216                                                                    | No thousands grouping. Full precision until display. Adaptive digits. Explicit relative-entry mode. Mixed selects say "Mixed"                                                                                                                                                                                                  | FC    |
| 233 §1                                                                  | A destructive action is confirmed in a stable dialog with the safe choice focused, cancelled if the target changes (replaces the timed second click)                                                                                                                                                                           | FC    |
| 207 + editor `CLAUDE.md` "visible stubs"                                | Unsupported features are omitted in production. Planned tools move to "View available tools". Concept and stub panels are gated                                                                                                                                                                                                | CL/CB |
| 1217 §5, 256, 295, 298, 1215 §6                                         | More becomes an in-bar popover and ↗ opens the inspector. One reference point for bar, inspector, keys and drag. Host-owned bar slots. 76 px bar. The trail can fold                                                                                                                                                           | CB    |
| 1218 §5, 1242 §3, 232, 249                                              | One command, several named routes. Target-typed context menus (verbs stay a group). Page and pasteboard targets ignore the selection. Shift+F10 anchors at the text range                                                                                                                                                      | MN    |
| 1201 D-03                                                               | The panel-hide chord becomes configurable, with a host-reserved exception                                                                                                                                                                                                                                                      | SH    |
| 274, 276, 1225, 294                                                     | Unknown profile → restricted error (embeds). Preview-as-customer on a disposable copy. Progress counts only required fields. Four width bands                                                                                                                                                                                  | EM    |
| 230, 287, 1203, 1204, 1209, 1212, 1219, 1221                            | Cancel focused on risky prompts. Preferences preview and revert. A failed write never silently downloads and clears dirty. Discard takes two steps. "Standard" label. Ten aids. "Activity and errors". Review/Options/Checks with no "file written" claim for a download                                                       | ST/DG |
| A5 `writesBackTo` (no ADR)                                              | Save never overwrites an imported `.idml`/`.pdf`. The first save of an imported source asks for a `.paged` destination                                                                                                                                                                                                         | PP    |
| 266, 1223, 1236, 288, 309, 285, 1238 §5, 1241, 1230, 1235, E6           | Health issues first and job-tied. Badge shows checked revision. Asset name collisions flagged. Per-target transparency. History grouped and depth moved to Settings. Never widen scope silently. Deterministic checks live in publication issues. One tree, no raw ids. Variant wording. Dev panels out of palette and restore | PN    |
| 219, 231                                                                | Multi-document editing and cross-document paste                                                                                                                                                                                                                                                                                | MD    |
| 023, 024, 1214, image 462, ext 316, draw 368, doc 630, sheet grid, 1245 | Host-owned home slots. Visible-with-reason instead of hidden. Draft exit policy Apply / Save a copy / Discard. Failed apply keeps the draft. Inspect-first entry. Dim preview only. Story map folds into Stories. Sheet draft survives a cell switch. Data steps in the bar                                                    | MC    |

---

## 3. Cross-cutting models (build once, used by every track)

| Model                                                                                                                                                                                                                                                                                                      | Where                                                                      | Replaces / extends                                                           | Used by                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| **Document revision epoch** `{docId, revision}` on every mutation, undo, export and check reply                                                                                                                                                                                                            | ENG `channel.rs` (EN-1); client `epochs.ts` gains `revision`               | `applied_seq` only; `editMark` ad hoc                                        | PN, CB, EM, MC, MD                                                  |
| **CheckResult store** `{kind: layout\|pdf\|file, job{format, profile, range, dataset, linkState}, revision, at, findings[item]}`. "Changed since check" is computed. A late reply is dropped unless its job and revision match                                                                             | SH `state/check-results.ts`                                                | `preflight-findings.ts` last-writer-wins; ReadinessBadge                     | PN, CB (09.71–74), SH shelf                                         |
| **Layout model v2** `paged.layout.v2 {schemaVersion, workspaces{name → docks → groups → tabs{id, order, height, pinned, temporary}}, barPins, toolPins, collapsed, autoCollapsed}`. Migration by id on a copy, falling back to a default. Unknown ids and fields kept. Separate workspace undo stack       | SH `cockpit/layout-model.ts`                                               | `paged.cockpit.v1` and `.docks.v1` (migrated, kept readable during rollout)  | SH, CB, MC (temporary vs pinned tabs)                               |
| **Field semantics** `FieldState += inherited{source}, local{inherited}, bound{source, record}, unavailable{reason}, locked{owner}, mixed{count}`. `usePropertyProvenance(path)` over batched explain. Shared `field-draft.ts` (one draft across bar, inspector and popover; coalesce key; Escape restores) | SH `catalog/property-field-model.ts`, `catalog/field-draft.ts`             | none/value/mixed/absent/refused                                              | FC, CB, PN, MC                                                      |
| **Reference point** per selection (nine origins, rotation, mirroring), shared by bar, Transform, Free Transform and nudges                                                                                                                                                                                 | SH `state/reference-point.ts`                                              | three separate pivots (`page-bounds-leaf.tsx:62`, FT tool setting, bar none) | CB, PN (18.16)                                                      |
| **Target identity** `{docId, storyId, start, end, revision}` for ranges and `{docId, elementId}` for objects. A late async answer is checked against the target before it applies. "Review selection" or "Target removed" otherwise                                                                        | SH `state/target-identity.ts`                                              | ad hoc                                                                       | CB, PN (style impact), SH (lock to object), MN (select-object-here) |
| **Location trail** `{docId, pageId, zoomStrategy, anchor, scope, selection, query, label}`. Camera drags coalesce. Nearest-surviving fallback with a notice                                                                                                                                                | SH `state/navigation-history.ts`                                           | camera-only stack                                                            | SH, PN, MN                                                          |
| **Command routes** `RouteContribution {command, path, label, groupLabel, aliases[], formerPaths[], checked: tri-state, labelFor}`. The menu path is no longer the identity. A host migration table maps old paths to commands                                                                              | SH `registries/menu.ts`, CV `menu-migration.ts`                            | path = id + label                                                            | MN, CB, ST                                                          |
| **Bar contract** `ControlContribution {id, label, icon, contexts[], group, property\|command, type, unitPolicy, availability(), minWidth, priority, expandedSurface, aliases[]}`. Pure allocator `chrome/bar-layout.ts`, frozen while a pointer is down, typing or a picker is open                        | plugin-api (C1); SH `chrome/control-bar/`                                  | `ControlBarGroupContribution` (kept as an adapter)                           | CB, MC                                                              |
| **Module draft contract** `onCommit(): Promise<{ok, reason}>`, `exitPolicy: "draft"` (Apply to document / Save a copy / Discard), `entry: "inspect"` default, saved entry state (selection, camera, tab snapshot), "owner absent" host message                                                             | plugin-api (C3); SH `state/context-exit.ts`, `edit-context-controller.tsx` | void commit, commit-if-safe, `toolIds[0]` arming                             | MC, EM                                                              |
| **Settings directory** generated from `settings-inventory.json` with new `scope` (app\|workspace\|publication\|session\|host), `section`, `label`, `resetGroup`, `protected`. Every reader goes through the per-editor `StorageAdapter` (inventory test asserts it)                                        | SH `settings/`; `scripts/settings-inventory.json`                          | Edit ▸ Settings toggles; six direct `localStorage` readers                   | ST, EM                                                              |
| **State kit**: Empty collection, No results, Partial result, Stale, Conflicting change, Removed target, Inherited/Local badges, Refusal (what / unchanged / remedy / details), Destructive confirm with re-check                                                                                           | `platform/shared/panel-kit/src/states.tsx`                                 | ad hoc and `ComingSoon`                                                      | all panels                                                          |

**Surface parity rule.** Every new engine op or query gets its door on every surface: `paged.*` scripts, CLI, MCP, plugin-sdk. It also gets a parity-matrix entry. Examples: clearProperty, style impact, insert page after, page-delete consequences, package, relink preview. One implementation, reached identically everywhere.

---

## 4. Tracks

Each track names its studies, key files, deliverables and engine dependencies. "Delta" detail per study is in the inventory's `delta` column.

### PP · Protect the publication (slice 1; Phase A, on the old shell first)

- **R01.** The picked handle becomes _pending_ and is committed in `loadDocumentFile` after a successful load, beside `declareDocumentSource`. Fix `PagedShell.tsx:1106,1117,1139,1179` and `session-continuity.ts:256`. Test: a fake handle for B sees zero writes after cancel, failed load and Save-from-prompt.
- **R02.** `ThreadingController.tsx:435-536` accepts only canvas hits and lets chrome navigation through. Rewrite `pending-placement.dom.test.ts:120`. Status text: "Click a frame or draw one · Esc to cancel".
- **R03.** Remove thousands grouping from `ui/src/inputs/expression.ts` `readNumber`. Rewrite `expression.test.ts:210-223`. Arrow steps start from canonical data. Test in de-AT, en-US and with a pasted comma decimal.
- **R05, interim.** A run token plus `client.editMark` in `preflight-panel.tsx` and `preflight-findings.ts`. Drop late runs, mark stale on edit, and stop the dialog from overwriting a full check. Replaced by CheckResult in PN-1.
- **Storage bypass.** Route `document-unit.ts:51,73`, `view-preferences.ts:92,130`, `ml/service.ts:108`, `guide-prefs.ts`, the comments author and `mount.tsx:2400` through the `StorageAdapter`. Add an inventory assertion.
- **Data-loss bugs:**
  - history depth is written only after `setHistoryDepth` resolves (`history-panel.tsx:269`);
  - Layers delete asks when the object count is unknown (`layers-panel.tsx:346,628`);
  - fonts, text-variables and similar `useQuery` failures render Retry, not empty;
  - an imported source is never overwritten (A5);
  - `ink-manager-panel.tsx` no longer swallows errors;
  - the stale context-menu state on Shift+F10 is fixed (`CanvasContextMenuHost`).
- **Unknown profile.** An embed gets a restricted error; dev URLs stay lenient (R07 part, ADR 274 amendment).
- **Production hygiene:** gate dev panels by profile at registration (not only Window); drop the concept and stub panels (export tagging, components, story status) from production; move the sigmoid fixture out of `ml/models.json`.

### CL · Cleanup

- **CL-1 (Phase A, a single owner, before parallel tracks):**
  - Feature-folder move of `apps/canvas/src`: 73 loose files.
  - Feature-folder move of `panels/`: 138 files (§7).
  - Each package moves in one mechanical commit with no logic change, updating imports, `compiler-coverage.json`, `eslint-suppressions.json`, `single-owner.json` baselines and seam-guard paths.
  - Split the monoliths along their concerns: `PagedShell.tsx` (1,993 lines), `app/mount.tsx` (2,467), `object-commands.ts` (2,685), `insert-commands.ts`, `app-commands.ts`, `built-in-panels.tsx` (registrations per folder), and the shell barrel `index.ts` (1,663, split into subpath exports).
  - Delete proven dead code (CL inventory, §7).
  - Archive finished docs to `docs/archive/`: `interaction-plan.md`, `composable-editor-plan.md`, `specs/ideas/*`, and dated snapshots.
- **CL-2 (Phase D):**
  - Zero `eslint-suppressions.json` entries editor-wide (74 entries in 41 files), each fixed and pruned with `--prune-suppressions` in the same commit.
  - Zero compiler bailouts (canvas 2, shell 4), with the `--write` ratchet.
  - Migrate DOM-pinned specs onto the W0.4 drivers.
  - New single-owner ratchets: `raw-checkbox`, `raw-select`, `raw-range`, `raw-textarea`. Counts at 41efd74: 140 checkboxes in 68 files, 237 selects in 98 files, 32 ranges in 19 files, 30 textareas in 24 files. Each ratchet's baseline must reach zero by Phase F.
- **CL-3 (Phase F):**
  - Delete the legacy cockpit: `ModeSwitcher`, `PanelRail`, `RightDock`, legacy `ContextToolbar`/`DesignControlBar`, `paged.cockpit.v1` readers (after migration), the flag, the `ControlBarGroupContribution` adapter if no third party depends on it, expired `deprecated-ids`, and the `plugin-api-compat` shims past their window.
  - Refresh `status.md`.

### VS · Visual system (ch04 depth, color, type, geometry, icons; Phase B)

- **Theme roles.** `shell/src/styles/theme.css` gains `--dock-bed --panel --panel-header --bar --field --field-outline --group-perimeter --focus/--link --selected-ref --selected-ref-fg --tool-active --warn-fg/-bed --ok-fg/-bed`. Use the exact light and dark values from ch04 / `tokens.css`, plus high-contrast variants (ADR 1231 3:1 borders).
- `scripts/theme-tokens.mjs` regenerates `docs/theme-tokens.json`, additions only. Add the brand repo's "editor interface" role set.
- **System theme.** `theme-context.tsx` gets `"system"` via `matchMedia`, the default for new users; saved light or dark is preserved. The header toggle moves into Settings and the View menu.
- **Geometry.**
  - `state/density.ts` "Standard" (stored as `professional`): header 48, bar 76, control 32, panel header 38, field radius 4, panel radius 5, gutter 6, inset 12, gap 8, pair gap 10.
  - Compact and Comfortable are derived from it.
  - One contact shadow on docked groups; a higher one for floating surfaces; no input bevels; a 2 px active-tab underline.
- **Type.** Plex Sans 400/500/600, tabular figures for values (NumericField `--font-mono` → `--font-ui` with `font-variant-numeric: tabular-nums`). Localized fallback faces use `size-adjust` metric overrides. Document fonts never enter the UI.
- **Icons.**
  - Redraw the DTP glyph family in `ui/src/icons/*`: frame vs shape vs content target, caret, linked vs embedded, overset vs missing link, parent page vs instance.
  - Corner triangle = family, chevron = chooser, ↗ = detail, ellipsis = more.
  - Map every Lucide name the catalogue uses (`rows[...][3]`) to an in-house glyph, and fail the inventory guard on an unmapped name.
  - Every icon-only action has a stable accessible name and its live shortcut in the tooltip.
- **Tests.** `tests/theme.spec.ts` covers roles in both themes, high contrast and forced colors. Contrast matrix: 4.5:1 text, 3:1 control boundaries. A dual-outline canvas handle check. Reference-scene visual compare (informative only).

### FC · Fields and shared controls (ch11 11.01–11.36, 11.38; ch04 numeric/keyboard; ch32 states; Phase B)

- **NumericField** (`ui/src/inputs/NumericField.tsx`, `expression.ts`):
  - `role="spinbutton"` with value, min, max and valuetext; an IME `isComposing` guard.
  - Adaptive digits and full precision until display (ADR 1216 amendment); Unicode minus.
  - Explicit relative-entry mode with a preview and "N objects change"; skipped locked objects are named.
  - Divide-by-zero and range messages with "Restore x" (11.16).
  - Coalesced arrow steps into one undo step per burst.
- **New and extended kit components:**
  - Checkbox with indeterminate, apply-all and "Show differences" (11.07).
  - Slider plus value composite with one draft and one commit (11.20).
  - Link toggle and a responsive 4→2 layout for four-sided values (11.19).
  - Rotation dial that commits on focus only (11.18).
  - Kit Tab with roving focus and Home/End (11.10).
  - Dropdown with "Mixed" and option descriptions (11.05).
  - Linked collection with filter, group path and a preserved filtered-out value (11.06).
  - Code editor with focusable diagnostics (11.29).
  - Virtualized list and tree with treeitem semantics and orphan group (11.30).
  - Structured properties with stable item ids and per-member mixed (11.31).
  - Inherited/local badges with per-property reset (11.21).
  - Read-only, unavailable and locked with owner (11.22).
  - Action feedback carrying the source revision (11.32).
  - Refusal: what / unchanged / remedy / Details (11.33).
  - Destructive confirm (11.34).
  - Inspector layout stacking pairs by container query (11.01).
  - Closed-section value summaries (11.02).
  - Repeated-field names that include the inspector and object (11.03).
  - IME and failed-save draft kept in multiline fields (11.04).
- **Module reach.** Checkbox, select and slider become available to modules: move them into panel-kit, or add `host.widgets.{Checkbox, Select, Slider}` (C1).
- 11.08 Switches, 11.11 Choice rows, 11.17 Drag to adjust, 11.23 Bind, 11.25 Color value, 11.27 Color channels, 11.35 Popover and 11.36 Menu states are DONE in substance. They get verify-and-claim tests only (11.08's mixed announcement, 11.35's flip and isolation, 11.36's dark shortcut contrast).
- **Gate.** The slice-2 cross-surface test: one property edited in the bar, the inspector, a dialog and an embed gives the same operation, precision, states and one undo step. This also covers **R04**: nine origins × rotation × mirroring × linked proportions, bar vs inspector.

### SH · Shell and workspace (ch03, ch07 07.01–07.04, 07.10, 07.12; ch02 task 3; Phase C)

- **`DirectLayoutShell`** (SH `direct/`):
  - **Header:** brand, ten menus with a "More" root before clipping, search, workspace selector (replaces `ModeSwitcher` modes as named workspaces), Export split button.
  - **Document row:** breadcrumb, document tabs (MD), save state, Undo/Redo, Proof ▾.
  - **Rulers and canvas.**
  - **Left dock** with stacked groups [Pages, Masters] over [Layers, Stories].
  - **Right dock** with [Styles, Library], [Paragraph, Text wrap] and [Swatches, Color, Stroke].
  - **Bottom shelf:** Preflight state, Links, Data, Find results drawers that open upward; page ‹6–7 / 96›; Fit ▾; zoom; full screen; All panels.
- **Group header (panel-kit `GroupHeader`).** Tabs act as drag handles. "+" = Add panel to group, which opens the picker. A pin keeps the panel open. ⋯ offers Move panel… and Close. In-content creation becomes named actions ("New paragraph style").
- **Lock to this object.** `{docId, elementId}` per panel, with a lock glyph, "Target removed" and "Follow selection" (07.03). The draft is held against the locked target.
- **Docking.**
  - Drag threshold, insertion line plus label ("Right · below Styles"), Escape restores.
  - Move panel… dialog over the same destinations.
  - Inter-group vertical splitters with an accessible value; minimum sizes.
  - Workspace undo separate from document undo (07.02).
- **Persistence.** Layout model v2 (§3). Named workspaces with Rename/Replace preview (07.04). Never store auto-collapse. Storage-failure notice.
- **Responsive allocator** measured on the editor root (width and height, real fonts, locale, zoom). Order: optional samples → bar groups to More → least-essential unpinned group to a labelled row. Restore only what was auto-hidden. Matches the ch03 laptop table. "Fit selection" / "Return to previous view". In manual zoom, keep the page point fixed under the canvas point. Transient drop destination while a dock covers it.
- **All panels picker** (07.01, `chrome/PanelPicker.tsx`): one picker from Window, group "+" and the shelf. Shows owner and location. Profile-filtered before ranking. Reopening focuses the existing tab.
- **Three concepts** (viewed spread, page selection, object selection) get distinct glyphs and names. A delete confirmation pins the page range.
- **Locations popover** (07.10). **Focus workspace** with per-region visibility, the shortcut on exit and focus-owner restore (07.12). **Configurable panel-hide chord** (ADR 1201 D-03).

### CB · Control bar and tool rail (ch05 bar contract; ch09 09.01–09.36, 09.75, 09.77; ch10 10.01–10.06; ch07 07.05–07.07; ch02 tasks 1 and 3 bar parts; Phases C–D)

- **Bar shell** (SH `chrome/control-bar/`):
  - Two-row grammar: label over field, labelled groups with ↗.
  - Target chip first ("Headline · 4 words", Frame | Text switch; `BarTarget.tsx` extends FLC levels to text frames).
  - Local badge plus reset next to the field. Baseline bracket overlay while leading is focused (`overlays/baseline-bracket.tsx` from `lineEvidence`).
  - Allocator with More popover (count, search, the same field and draft keep focus, invalid stays visible). Customize at the end (07.06, replaces `paged.control`; per-context pins and order; Reset per context).
  - Freeze during interaction. Recovering contribution boundary with "Reload controls" (09.77).
- **Host groups re-expressed as `ControlContribution`s** scoped `paged.layout.{document, object, text, cell, tool:*, loaded, locked, …}`, from `control-bar.tsx` and `cockpit/toolbars.tsx`.
- **Studies 09.01–09.36:**
  - selection states: shape, rotated, multiple, group, nested, free transform, locked;
  - text: text frame, overset, loaded thread, next text, range, mixed, missing font, shared style preview, table text, cell range;
  - picture: placed frame, placement, place-a-picture loaded cursor;
  - defaults and fill target;
  - tool option bars: page, artboard, type, frame, polygon, pencil, gradient, eyedropper, measure, pan, zoom/proof.
  - Delta per study is in the inventory. Engine needs: overset lines, missing-font face, text defaults, table cell held style (EN-1/EN-2).
- **09.75 compact text controls** go through the allocator. **09.76** belongs to EM.
- **Tool options move onto the bar outside contexts** (`ToolOptionsInline`). `ToolOptionField` gains `when`, `readout` and `preset` (C1). `GestureHandler.hints(state)` gives phase-dependent instructions.
- **Tool rail** (`ToolRail.tsx`):
  - Single 54 px column by default; "Expanded" two-column preference.
  - Family cards: header with count, pin, ⋯, sub-sections, hint, Edit tools….
  - Pins; All tools; a temporary specialist slot.
  - Short windows keep Selection, the active tool, Insert and All tools within reach.
  - The family face must pass `features.allows` and availability.
  - `aria-haspopup`/`expanded` and `aria-keyshortcuts`; platform-correct shortcut text; viewport-clamped flyouts.
  - Settings at the foot.
  - Planned tools leave the rail for "View available tools" (10.06, ADR 207).
  - Core families 10.01–10.05.
- **Shared field draft** wired between bar and inspector. Reference point (§3) drives X/Y/W/H.

### MN · Menus, commands and search (ch08, ch33, ch02 task 2, 07.09, 11.37, 13.05; Phases B–D)

- **MN-1 (B): route model.** Command routes (§3) replace path-as-id. Add `menu-migration.ts` with old path → command and per-segment localized aliases. Generate `deprecated-ids.json` entries for every moved `menu:` id. Regenerate `feature-ids.json` (715 `menu:` ids). Codemod the 485 `covers("menu:…")` annotations in 34 test files, and update the `HOST_MENU` list in `shell-menu-matrix.spec.ts`.
- **MN-2 (C): search.**
  - Palette providers for fields (Reveal control via `inspector-focus.ts` `focusInspectorField`; Pin to bar), styles, glyphs, help topics and settings.
  - Results show the localized route, the live shortcut and the disabled reason, with "Show in menu" (MenuBar reveal API, controlled submenu open, no `onSelect`).
  - Old paths index as aliases. Host-forbidden commands are filtered from results, recents and pins. Escape returns the selection.
  - Explicit "Ask assistant" stays a separate route.
  - IME Enter guard (R10). Clear recents (12.30).
- **MN-3 (D): menus and context menus.**
  - Restructure all ten roots and the Draw and Image menus to the ch33 tables. New submenus: Open by format, Import artwork, Other formats, Automate, Insert ×6, Object Arrange/Select/Masks/Paths/Constraints, Type Character/Paragraph formatting (23 actions, tri-state checks), Stories, Table formatting, View Preview options/Physical size/Grids and snapping/Diagnostics, Draw Distort and warp/Perspective, Image (18 rows).
  - Plugins directory names: Presentations, Documents, Spreadsheets, PDF, Data, Draw, Image, Web.
  - Window: Find panel…, Workspace chooser, Reset current workspace…, new categories (Pages and layout, Objects and images, Data and automation, Output and review, Diagnostics), Utilities redistributed.
  - Help: Search commands, Guides, Keyboard shortcuts, Report an issue… (a user-reviewed report, never sent on selection), Diagnostics, About Paged… with Copy version details.
  - **Missing commands to build:** Clear local overrides; Explain formatting, selection or picture; Why this break?; Comment on text or page; Make text editable; Apply style ›; Apply cell style ›; Crop, Replace and Remove picture; Edit frame path; Show in Links; Fit image / Fill frame as commands; the `paged.table.*` cell, row and column command set; Apply master…; Add page after N; Back to frame; Settings section deep links; Document map › Headings and Objects deep links.
  - **Target-typed context menus** (08.13–08.18): text range (anchored at the range for Shift+F10), placed photograph, selected objects with count, table cell, empty page (`pagePointAt`, ignores the selection), pasteboard (view-only).
  - **Select object here** chooser (07.09): semantic name, layer and lock; hover or focus previews an outline via `hover-preselect.tsx`; the id is re-resolved on Enter; epoch-stale results are discarded.
  - Narrow editors nest menus under More.
- **RC1–RC5:**
  - snapshot offered command and panel ids per profile × language × context;
  - every old path through search reveals the same command and leaves toggles and selection unchanged;
  - Shift+F10 rebuilds per target;
  - anonymous embed, constrained template and full workspace each exclude what they should from search, recents, keys and layouts;
  - fit at 1280×720 in German with enlarged text.

### ST · Settings and stored choices (ch12, ch34; Phase D)

- **Settings directory** (12.01): Edit ▸ Settings opens a `SettingsDialog` on `ModalDialog`, generated from the extended inventory. A session snapshot means Escape reverts (ADR 287 amendment).
- Search with aliases, value and owner, deep-linking to the control; "bleed" goes to Document setup (12.02). Changed-from-default view with per-row and per-section reset (12.03).
- **Sections:**
  - Appearance with System (12.04).
  - Density and contrast with a text-size preference (12.05).
  - Workspace behaviour preview (12.06).
  - Reset workspace with diff and undo (12.07).
  - Language picker writing `paged.locale` and showing the browser and explicit sources (12.08).
  - Keyboard navigation (12.09).
  - Shortcut lookup with a key recorder, context filter and Show in menu (12.10).
  - Hints: Always / First five / Never, with per-tool reset (12.11).
  - Tool options shared with the bar (12.12).
  - Units through the adapter (12.13).
  - Numeric entry practice and ambiguous-paste chooser (12.14).
  - View scale 100 % / Standard size / Print size with aliases (12.15).
  - Calibration with clamp and per-display record (12.16).
  - Grid, smart guides, snapping and pixel preview with previews and validation (12.17–12.20).
  - Editing, text, production and inspect aids with Hide all (12.21–12.24).
  - Publication and proof rows that focus the owning editor (12.25–12.26).
  - Undo history split, plus Shorten history now with re-check (12.27–12.28).
  - Models: task-first, never accepting a licence on reset (12.29).
  - Stored choices with Clear recents (12.30).
  - Embedded settings: session-only and host-provided markers via a host-policy channel (12.31, with EM).
  - Collaboration: Share hidden without a service; Export PDF / Save a copy offered (12.32).
- **Reset contract** (ch34): preview of scope and keys. Protected: actions, export presets, recovery drafts, the library, licences. Host policy re-applied afterwards. `DL-C-*` claims per inventory entry.

### DG · Dialogs, files and recovery (ch13; Phase D)

13.01–13.25, with these new capabilities:

- **Save a working copy** (13.11): an FSA `showSaveFilePicker` door in `state/open-file-handle.ts`; the download fallback is named; the destination is committed only after a successful write.
- **Couldn't update file** (13.12): a conflict state comparing library revision, file revision and download request; Save a copy; Retry re-asks permission; on-disk change detected at save time.
- **Export IDML copy** (13.21): prepare, then a review of approximated vs omitted, then download.
- **Package for handoff** (13.22): a directory-handle capability over the existing `paged_host::package` / `paged.packageDocument` (engine ADR 1317), relink flow, fsType rule. Remove the `soon` seam.
- **Print**: generated PDF into a sandboxed print iframe. **Create guides…**: rows, columns and gutters via `insertGuide`. Both replace their seams.
- **Remove spread?** (13.16): engine page-delete consequence query for threads, links and bookmarks (EN-2).
- **Apply style changes?** (13.15) uses PN's style impact.
- **Recover unsaved work** (13.03): two-step Discard naming the change count.
- **Save before opening?** (13.14): Cancel focused; names edits, destination and next document (with R01).
- Compare versions synced and returning to position (13.17). Sign off with revision and approval count (13.18). Export PDF Review/Options/Checks with "download started" vs "file written" (13.19–13.20). Batch with one up-front replace prompt (13.23). Network consent with Deny focused and duration (13.24). Editing stopped with last confirmed recovery point and Copy report (13.25).
- Open recent with location, search and Locate file (13.02). Go to page section-aware (13.06). Find and replace extras and replace-all review (13.07–13.08). Place image and import artwork sheets (13.09–13.10). New document available-width readout (13.01). Open as template (13.04). Keep image changes (13.13, with MC).

### PN · Panels and output (ch15–23, 07.11, 09.71–09.74; ch02 tasks 1 and 5; Phases C–D)

- **PN-1 (C): style impact and output truth.**
  - "Edit style…" review (16.05/16.06, task 1): uses vs overriding uses counted separately; affected pages computed from composition ("Checking affected pages…", cancellable, revision-checked); Review page N; cancel restores document, page, zoom, words, tabs, scroll and pending field; Update style is one atomic batch and one undo step. Engine: `RequestStyleImpact`, `PreviewReport.changedPages` (EN-1). Shared style preview on the bar (09.20).
  - CheckResult store (§3) replaces findings, Health pill, ReadinessBadge and the export toast. Preflight runs the job's real standard (not `pdf17`), has a revision/range/run-time header, Recheck, Next issue and object names (21.09, 09.71–09.72).
  - Health issues first (21.06). Output readiness tied to the job (21.07). Status in the shelf (07.11). Export bar groups (09.73–09.74). **R05** final.
- **PN-2 (D): panel consolidation** per `place`, each panel migrated by stable registration id with its old name kept as a finder alias:
  - **Pages module:** Thumbnails (15.01 Insert after / Append), List (18.18), Spreads map (18.21), Masters with usage and Master details (18.12–18.13), Sections on the page row (18.15), Artboards map (18.04), Variants (18.10).
  - **Map:** Stories (15.02 plus doc Story map 26.06), Layers merged with the object tree (15.06/22.13, one `A11yObjectTree` model, no raw ids), Headings (22.14), Document map host (15.04).
  - **Properties** (15.07) as the following inspector, with tabs for Align, Anchor, Appearance (Effects, Stroke and Transparency share one target selector: 18.03, 18.06, 18.22, 18.24), Picture/Frame fitting (18.07), Transform (18.16, shared pivot), Wrap (18.23), Constraints (21.02), Output (22.03 Attributes) and All properties (22.09 Inspector); plus Selection details (22.08 Info).
  - **Styles browser:** paragraph, character, object, cell and table styles (16.01–16.07) with override badges, use selection, staged Style options. Components hidden until available (16.03).
  - **Type:** Character and Paragraph as Properties sections (17.02, 17.11); Lists = Bullets & numbering plus Named lists (17.01, 17.10); Tabs as a canvas ruler overlay (17.14); Glyphs (17.08); Fonts with resolved and substituted faces (17.07); Conditions with Editions and options (17.03–17.05); Find results with scope and eligibility (17.06); Index topic paths (17.09); Story fit (17.12); Table split into Table, Row/column, Cell and Text (17.13); Text fields and variables with occurrence ids (17.15, 17.17); Text frame (17.16).
  - **Swatches browser:** Swatches, Groups, Group drawer, Definition (19.02, 19.03, 19.09, 19.10). **Fill and stroke picker:** Color, Harmony, Gradients (19.01, 19.05–19.07). **Publication setup** wide dialog: Document setup, Margins (default to the viewed page), Color settings, Theme (18.05, 18.11, 19.04, 19.11). Ink manager and Separations go to the Check workspace (19.08, 21.11).
  - **References:** Bookmarks, Cross-references, Hyperlinks (20.02–20.04). Reading order: Articles (20.01).
  - **Check workspace** replaces Prepress: Overview, Findings, Rules (Contract 21.10), Plates, Inks, Import report (22.04). **Output job** wide view: Export center host, Outputs, Export settings from the dialog body, Requirements (21.03, 21.04, 21.07, 21.08). Asset export with collision flags (21.01). Export tagging gated until the engine supports it (21.05).
  - **Explain:** X-Ray, Typography debugger (22.20, 22.21). **Automation:** Actions, Script with a dry run (22.01, 22.17). Template and Template form (22.18, 22.19). Records table (22.06).
  - **Relocations:** Pathfinder to Draw, with four primary results and a gallery (18.19). Generate image to Insert (18.08). Guides to View (18.09). Navigator to "Overview and zoom" (18.14). Align (18.01). Anchored object (18.02). Picture adjustments append vs replace (18.20). Journal to Help ▸ Diagnostics (22.10). History grouped (22.07). Review to Comments plus Compare (22.16, 15.03). AI as an explicit Ask (22.02). Problems to "Activity and errors" (22.15). Keyboard shortcuts and Models to Settings (22.11, 22.12). Control to Customize (22.05, with CB). Links browser (15.05). Library → Document ▸ Versions (15.08).
  - **Developer surfaces** (23.01–23.05): profile-gated at registration and labelled; out of search and layout restore.

### MC · Module contexts, tools and panels (ch05 module table, 07.08, ch09 09.37–09.70, ch10 10.07–10.21, ch24–31, ch02 task 4; R06, R08; Phase E)

- **Contract C3:**
  - Draft exit policy with Apply / Save a copy / Discard. A failed apply re-pushes the context with the draft and original link intact.
  - Inspect-first entry (Draw no longer arms Add Anchor; Image no longer arms Brush). An explicit brush request still arms the brush.
  - Saved entry state restored on exit (selection, exact camera, tab snapshot). You can return into the outer context.
  - Temporary vs pinned dock tabs; reveal an existing pinned tab.
  - `PanelContribution.{contexts, home, aliases, priority, minWidth}`; host-owned home slots replace host-id naming (ADR 023/024).
  - "Owner absent" message naming the missing capability and what remains available, with raw content preserved.
  - Late async preview check (document, frame, target, request, revision).
- **Frame targets** (07.08, task 4): Frame / Placement / Edit image with distinct cursors, handles and breadcrumb. Relink with match preview. Locked-layer owner and Reveal layer.
- **Tool families:** regroup Draw 10.07–10.12 and Image 10.13–10.21 (new family, sub-section and hint fields, C1). Fix the image manifest gap: 12 tools missing from `toolIds` (`modules/image/glue/src/activate.ts:2275`). Distinct glyphs for tone and detail.
- **Module bars** 09.37–09.70: draw, image, doc, sheet cell and range formula bar, data connect and record preview, slide editing and placeholder, web frame, PDF vectors. Each becomes `ControlContribution`s.
- **Module panels** 24.01–31.04 (45 studies; delta per study in the inventory):
  - A **schema renderer v2** unblocks the 10 schema panels (24.01, 25.02, 26.02, 27.02, 28.03–28.06, 30.02, 31.04): list search and filters, changed-first ordering, sticky identity header, read-only and command rows, thumbnail pickers, seconds/ms units, nullable "Never".
  - Hand-written panels restructured per study: Draw 24.02–24.13, Image 25.01, 25.03–25.05, Doc 26.01, 26.03–26.06, Web 27.01, Slide 28.01–28.02, 28.07–28.12, PDF 29.01, Data 30.01, Sheet 31.01–31.03.
  - The raw `type="number"` baseline (27 files) is migrated to `host.widgets.NumericField`.
- **R06.** data-js returns `QueryResultRef {query, revision, keys[]}` with typed and as-written views from one snapshot. Preview, output scope, merge, batch and preflight take the ref and refuse a stale one. Merge labels carry record keys. Undo removes exactly the merged pages.
- **R08.** Pinned Layers and Stroke survive Draw → image draft → failed commit → return.
- **Module engine work** (EN-3): `.paged` container-part writes inside the mutate batch (draw libraries become undoable), live-paint gap and edge ids, blend spine and endpoint paint, PDF import preview raster, sheet RecordSet diff, image sample-stroke render.

### EM · Embedded editors (ch14, ch05 embed rules, 09.76, 12.31; R07, R10; Phase E)

- **Job model:**
  - `load({bytes, jobId})` returns a job token. Events and replies are tagged `{jobId, revision}`; stale ones are dropped. Separate ready, document, values and proof gates.
  - Rejected initial values mean no `ready`.
  - Proof id = document + revision + values hash + page set + product.
  - Submit payload `{jobId, requestId, proofId, quoteId}` with an idempotency key, no double submit, and status lookup before retry.
  - The receipt shows only for a matching acknowledgement.
  - Host action timeouts.
- **Validation and gating:**
  - Message shape validation per type.
  - Diagnostics message (14.11).
  - Unknown profile refused before mount with an edit-distance suggestion (14.10).
  - An export permission in `paged-template` `Permission` (EN-3).
  - Same permissions for shortcuts, context menus, drops, API, pins and search.
- **Customer states:**
  - Preview as customer on a disposable copy in a second instance (14.02).
  - Four width bands (ADR 294 amendment).
  - Form-first progress counting required fields only (14.03).
  - Crop sheet (14.04).
  - Per-target overset with approved remedies, which needs multi-target fields (14.05, EN-3).
  - Save-before-leaving guard for host Back and Close (14.06).
  - Review with host quote (14.07).
  - Basket status and receipt (14.08, 14.09).
  - Active-job verification (14.12).
  - Template field definition with several targets (14.01).
  - Copy-editor limits on the bar (09.76).
- `packages/editor/src/types.ts` and `test/conformance.ts` are updated together (public API).
- **R10:** IME, search focus, two sibling iframes, closing a panel inside a dialog.

### MD · Multi-document (ch03 middle row, ch02 R01; Phases C–E)

- **MD-0 (C):** spike and ADR (editor 1250 or later). Choose between one worker with N engine documents (shared fonts and wasm; preferred) and a worker per document (`compare/side-engine.ts` proves a second engine can run). Measure against the 150 MB app wasm budget. Decided in [ADR 1250](adr/1250-multi-document-editing.md): one worker and one engine instance hold N documents; its inventory lists the 58 kinds of state that move to a `DocumentSession`.
- **MD-1 (E):**
  - `DocumentSession` per open document: engine document, history, file identity and write-back handle (with R01), camera, selection, location trail, recovery journal, save state, CheckResults.
  - Tab row with dirty and save state, close with a save prompt, reorder, keyboard switching.
  - The active document drives every registry view.
  - Cross-document paste (ADR 231).
  - The embed handle keeps single-document semantics unless the host opts in.
  - Library and Open recent integration.
- **Tests:** two documents, edit both, undo is isolated, saving one never touches the other's handle, switching restores the exact view.

### EN · Engine and protocol (batched; owner of `PROTOCOL_VERSION`; Rust tests per crate; parity doors per §3)

- **EN-1 (protocol 91, Phase B–C):**
  - revision on `MutationApplied`, undo replies, `PdfExported` and the preflight result, with the job echoed;
  - `PreflightFinding.item`;
  - `clearProperty {address, path}` on ranges and styles;
  - provenance in object-model reads (batched explain by object path; mixed-range facts per run);
  - `RequestStyleImpact` plus `PreviewReport.changedPages` and page-count delta, cancellable;
  - overset line count and hidden-text preview;
  - missing font requested vs resolved face;
  - document defaults beyond fill/stroke, with undo;
  - load cancel and font alerts during load.
- **EN-2 (protocol 92, Phase D):**
  - `StorySummary` excerpt, frames, pages and overset;
  - `FindHit` page, frame and eligibility;
  - `FontSummary` resolved face, a font replace op and a glyph coverage query;
  - reads for applied numbering list, table spans and header/footer counts, and per-cell overrides;
  - condition usage counts; text-field occurrence ids; text-variable occurrences with resolved values; swatch and gradient use counts;
  - undo entries with story, page, snippet and time;
  - bookmarks and articles CRUD; hyperlink edit and delete; anchor an existing frame;
  - wrap contour geometry; page-delete consequence query; library version page diff;
  - export tagging for character styles plus a write route;
  - table-cell held-style addresses;
  - **separations plate isolation in the Vello renderer** (largest item; own sub-track with an engine ADR).
- **EN-3 (protocol 93, Phase E):**
  - template export permission; multi-target fields with per-target overset; author-approved overflow remedies; crop zoom constraint;
  - data-js `QueryResultRef` and merge record keys;
  - container-part writes inside the mutate batch;
  - live-paint edges; blend spine; PDF preview raster; sheet RecordSet diff; image sample stroke;
  - multi-document engine support (ADR 1250's message table: `doc` on the envelope, open beside, close, activate, documents, per-document faces and a binary font door, paste from an open source).
- Each bump rebuilds the wasm packages (`check-wasm-package-versions.mjs --write`, `bun.lock`) and updates the editor in the same commit.

### AP · Accessibility, i18n, performance and release candidate (ch06 evaluation matrix, R09; Phase F, with checks from Phase B on)

- **R09:** theme, density, interface locale, browser zoom and host accent change nothing in layout, pagination, swatch values or deterministic output bytes.
- **Matrix runs:** four viewports, short split, 125 % and 200 % zoom, coarse pointer, forced colors, reduced motion, en/de/RTL/tall marks, real localized shortcuts, long names, thousands of objects (perf budgets ADR 1232), missing fonts, offline, overset, unavailable plug-in, stale result, empty file.
- **Flip:** default `workspace.directLayout = on`. Migrate saved layouts by id on a copy. Rollback reopens the document and the previous arrangement. Then CL-3 removal.
- **Designer evaluation** (owner action): magazine, long threaded book, catalogue, customer template; counterbalanced order; the ch06 metrics. Mistakes are reviewed separately from aesthetic preference.

---

## 5. Contract and protocol batches

| Batch | Phase | plugin-api / plugin-sdk (one canary bump each, from 0.74.3-canary.155)                                                                                                                                                                               |
| ----- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1    | B–C   | `ControlContribution` and group priority/collapse/detail/compact; `ToolOptionField.when/readout/preset`; `GestureHandler.hints`; tool family/subsection/hint; `host.widgets.{Checkbox, Select, Slider}`; field states in `host.widgets.NumericField` |
| C2    | D     | Menu route fields (groupLabel, tri-state checked, labelFor, aliases, formerPaths, target-typed `Context/<target>/…`); `Diagnostic` locator; panel `contexts`, `home`, `aliases`, `priority` and `minWidth`                                           |
| C3    | E     | `onCommit` result; `exitPolicy:"draft"` + Save a copy; `entry:"inspect"`; saved entry state; temporary tabs; owner-absent message; embed job, proof and submission types (`@paged-media/editor` types)                                               |

Protocol 91, 92 and 93 = EN-1, EN-2 and EN-3 (§4 EN).

---

## 6. Verification

**Per landing (local checks; one full CI pass at the end):**

- `tooling/js/fmt.sh --check`, `tooling/js/bun-canary.sh lint`, `bun run --filter '*' typecheck`.
- The DOM and unit tests of the touched packages (`bun test --parallel`, plus `bun run test:dom:compiled` for canvas and shell).
- The Playwright specs that claim the landed `DL-*` ids, on both shells while the flag exists, each worktree on its own port.
- `cargo nextest run -p <crate>` for engine changes.
- `bun tooling/js/react-compiler-coverage.mjs`, `--prune-suppressions` when suppressions are fixed.
- `node apps/editor/scripts/dl-coverage.mjs`; the ratchet may only improve.
- `moon run editor:direct-layout-contract`.

**Phase exits** (§1 table):

- Phase C reference-scene check: Playwright at 1680×1050, 1440×900, 1366×768 and 1280×720, both themes, compared against the reference screens. Informative only; the pass is the task-1 journey asserting model, undo history and focus.

**Release gates:**

- `DL-R01…R10` as named specs under `tests/e2e/direct-layout/stop-release/`, each asserting the model and write counts, not screenshots.
- `DL-RC1…RC5` under `tests/e2e/direct-layout/menus/`.

**End of programme:**

- Dispatch every workflow on main, including the schedule-only `showcase-nightly` and the editor perf nightly. Fix forward until all are green.
- Then: `dl-coverage.mjs` reports 388/388 studies plus R01–R10 and RC1–RC5 claimed with an empty acknowledged list; zero suppressions, bailouts and raw-control baselines; old shell deleted; worktrees, branches and build directories cleaned up.
- Owner runs the designer evaluation sessions (ch06).

## 7. Cleanup inventory (CL detail, measured at 41efd74)

**Dead code (CL-1, delete):**

- `shell/components/ui/{separator,slider,tabs,tooltip}.tsx` and their `@radix-ui` deps. tooltip is used only by one test, so rewrite that test.
- `ui/inputs/ScrubField.tsx`.
- `shell/bundles/*` (~470 lines; becomes a test fixture).
- The non-cockpit branch in `PagedShell` (`cockpitActive`, lines 792/1733) and its "dockview" comments.
- The expired `paged.layout.*` cleanup in `cockpit-persistence.ts` and the stale alias comment in `tab-hides-panels.ts:51`.
- Old-engine fallbacks in `spreads-panel` (0.71.8), `pathfinder-panel:41` (0.64) and `object-commands:1381` (0.65).
- Retire in PN-2 when consolidated (medium confidence): `control-panel.tsx`, `inspector-panel.tsx`, `pages-list`/`spreads`/`outline` panels, schema demo panels (move to fixtures), `stub-panels.tsx`, `concept/*` (2,077 lines: anchored, bullets, tabs and glyphs become real panels in PN-2; export-tagging stays gated).
- Replace stale `pnpm` (28× in tests) and `dockview` wording (26× in src, 69× in docs, including editor `CLAUDE.md` lines 44 and 180).

**Barrels:**

- `shell/index.ts` has 1,224 exports, 772 unused outside the shell (437 of them values).
- Split it into subpath entries: `./registries`, `./chrome`, `./catalog`, `./overlays`, `./testing`.
- Un-export chrome internals that only `PagedShell` renders.
- Also the ui barrel: 29 of 86 exports are unused.

**Monolith splits (CL-1):**

- `object-commands.ts` → `object/{ids, plans/*, run, when, menu, keys}`.
- `mount.tsx` → `app/{plugin-bundles, integration/use*, register-commands, root, mount}`. Its 1,105-line `CanvasAppIntegration` has 15 effects.
- `PagedShell.tsx` → registration hooks + `window-menu.ts` + `layout/{CockpitBody, DirectBody}`. **The flag goes here.**
- `built-in-panels.tsx` → one contribution list per panel folder.
- `ToolRail.tsx` → `rail/{model, ToolRail, ToolSlot, FloatingPalette, RailTooltip, styles}`.
- `insert-commands.ts` → `insert/*`.
- `ExportPdfDialog.tsx` → `export-pdf/*`.
- `MenuBar.tsx` → `menu/{tree, accelerators, MenuBar}`.
- `app-commands.ts` → split by menu.
- `properties-panel.tsx` → `inspector/*`.
- Menu placement is today spread over 23 `*_MENU_ITEMS` modules (128 path literals). MN-1 centralizes it in one placement table.

**Feature folders (CL-1):**

- `canvas/src`: 73 loose top-level files go to `commands/` (≈30), `plugins/` (≈22), `document/`, `issues/`, `app/`.
- `panels/`: 138 top-level files go to `pages/ structure/ inspector/ type/ color/ appearance/ geometry/ tables/ data/(template) output/ review/ dev/`. The 10 `*-dialog.tsx` and 13 `*.composition.ts` files sit beside their panels.

**Duplicates to merge** (survivor in bold):

| Capability        | Implementations                                                                                                                                                                                                         | Survivor                                                                                                         |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Page navigation   | 7 surfaces                                                                                                                                                                                                              | **one Pages module** (document-map tree, pages-list verbs, thumbnails); the filmstrip is a view of it            |
| Object structure  | Layers vs Tree                                                                                                                                                                                                          | **Layers with `A11yObjectTree` semantics**                                                                       |
| Selection editing | properties, inspector, control-panel, control-bar                                                                                                                                                                       | **Properties + one bar**                                                                                         |
| Toolbars          | ContextToolbar, `cockpit/toolbars.tsx`, control-bar, ContributedBarItems, RegionItems, control-panel                                                                                                                    | **one bar host** on the bar contract                                                                             |
| Popovers          | 5 hand-rolled popovers                                                                                                                                                                                                  | **one Popover primitive**                                                                                        |
| Panel primitives  | `components/cockpit/kit.tsx` + `list-rows` + `concept-kit` vs panel-kit                                                                                                                                                 | **panel-kit** (ADR 233)                                                                                          |
| Swatch pickers    | FillStrokeCluster SwatchPicker vs swatch-row                                                                                                                                                                            | **one**                                                                                                          |
| Stored settings   | ~27 hand-rolled readers, 9 files on raw `localStorage` (`view-preferences`, `plugin-consent`, `ml/service`, `guide-prefs`, `comments-panel`, `view-preferences-dialog`, `mount.tsx`, `recovery-start`, `create-editor`) | **one `storedSetting(key, defaults, checks)`** over the StorageAdapter; new single-owner rule `raw-localstorage` |

**Public ids:**

- Moves and renames go through `deprecated-ids.json` (8 entries; its 0.91→0.93 window has not started) for:
  - `feature-ids.json`: 711 `menu:`, 153 `panel:`, 988 `command:` ids;
  - the profile's 13 `REGION_IDS` (header, menubar, context-toolbar, tool-rail, left, canvas, right, panel-rail, mode-bar, palette, context-menu, form, actions-bar), used in `profiles/presets.ts` and the public `packages/editor/src/types.ts`.
- `deprecations.ts` must learn region ids (MN-1/SH). The mode-bar and panel-rail regions become aliases of shelf and docks.

**Zero debt (CL-2):**

- 74 suppressions in 41 files. By rule: set-state-in-effect 47, refs 20, purity 4, rules-of-hooks 2, exhaustive-deps 1. Heaviest: shell catalog 16, ColorWheel 8, SmartDialMicro 4, mount.tsx 5.
- 6 compiler bailouts:
  - canvas: `mount.tsx` `PluginBundles`, `table-panel` `useAddressFields`;
  - shell: `useObjectBindings`, `ContentSelectionProvider`, `PagedEditorBinder`, `RegistriesProvider`.
- Remaining single-owner baseline `raw-number-input`: 27 files (1 in the editor, devtools; the rest are draw, image, slide and pdf modules → MC).

**Docs (CL-1):**

- Archive to `docs/archive/editor/`:
  - `composable-editor-plan.md` (all done; update 15 code citations);
  - `interaction-plan.md` (close its 2 open rows first; 7 refs incl. `moon.yml`);
  - `reference/panels.md`;
  - `design/{ux-audit-2026-10, panel-audit-2026-10, toolbar, panel-catalog}.md`;
  - `specs/ideas/paged_ux_ui_redesign_strategy.md`.
- **Keep** `specs/ideas/paged_interaction_specification.md`: it is normative and parsed by `interaction-inventory.mjs`. Rename it out of `ideas/` and update its 5 refs.
- Reduce `status.md` (engine 0.66 era) to a pointer to docs.paged.media/state plus a short current summary.
- ADRs superseded: 002, 265, 271, 1208. Amended: 259, 274, 298, 024, 1209, 1212, 1217, 283, 284, 213 (added to §2.1).

**Tests (CL-2, with the W0.4 drivers first):**

- 104 Playwright specs pinned to chrome regions. Heaviest: `tool-rail.spec` 103 uses, `workflow-mode.spec` 80, `uxi-workspace` 60, `chrome-navigation` 38, `host-panels-every-context` 36.
- 18 DOM tests mount `<PagedShell>` directly. They get a test mount helper so shell prop changes stop breaking them.
- 1,994 `data-*` selector uses across 296 test files.
- Existing helpers to grow into the drivers: `tests/e2e/harness/shell-surface.ts`, `tests/journey/driver/context*.ts`, `tests/plugin-surface/menu-driver.ts`.
- Re-check the 7 `test.fixme` (caret-nav ×3, character-ops ×3, paragraph-ops ×1) against the current engine.

**Leave alone:**

- `plugin-api-compat.ts` and `_schemaRendererCompat`: drift alarms (ADR 226).
- `LegacySelectionAdapter`: the live pointer path.
- The compatibility-report code.
- The `worker.ts`, `client.ts` and `ViewportCanvas.tsx` monoliths, outside the redesign's cut.
- The plugin-sdk `core-objects-v70` removal: an extensions follow-up, out of editor scope.
