# ADR 1251 — The Direct Layout shell: its regions, grouped docks and layout model v2

- **Status:** Accepted 2026-12-17. Implements the plan's W0.5 (the flag) and SH-1 (the first
  half of the new shell) of [`direct-layout-plan.md`](../direct-layout-plan.md). The cockpit
  stays the default until the flip (ADR 1247).
- **Scope:** `packages/shell/src/layout/direct/` (the body, its header, document row, docks and
  shelf, the flag, the layout model and its store), `packages/shell/src/layout/ShellServices.tsx`
  and `packages/shell/src/cockpit/CanvasColumn.tsx` (shared by both bodies), the region ids
  (`profile/types.ts`, `@paged-media/editor`'s `RegionId`), `apps/canvas/src/app/mount.tsx`.
  Supersedes in part ADRs 002, 265 and 271; amends ADR 274. Brief: ch03, ch07 (07.01–07.04,
  07.10–07.12).

## Context

ADR 1247 adopts the Direct Layout brief and lands it behind the profile feature
`workspace.directLayout`; ADR 1248 resolves its conflicts with the accepted records: grouped
docks with their own tabs replace the one tab strip per dock and the panel rail (ADRs 002, 265,
271), the document row and the shelf join the regions (ADRs 259, 274), and the arrangement is
stored per workspace. The new shell has to run beside the cockpit, over the same document, until
the flip.

## Decision

1. **One flag, read once.** The body is chosen when the shell mounts (`layout/direct/flag.ts`).
   A host profile's own `chrome:workspace.directLayout` decides in every build (the profile
   grammar's `<kind>:<id>` for `workspace.directLayout`; its `false` wins); it is opt-in, so a
   glob such as `chrome:*` never starts it. A development or test build (`TEST_AFFORDANCES`,
   `DIRECT_LAYOUT_PREVIEW`) also honours `?workspace=direct` when no host profile is given and
   Edit ▸ Settings ▸ "Direct Layout workspace (preview)", stored per editor through the
   StorageAdapter as `paged.workspace.directLayout`. A production build ignores both and does not
   offer the toggle (ADR 207, amendment of 2026-12-17; ADR 1248, DL-D6). The canvas hands its
   surface to the worker once, so the toggle applies at the next start.
2. **Two bodies, one editor.** `ShellChrome` renders `CockpitBody` or `DirectBody` with the same
   `ShellBodyProps`. Both use the same canvas column (`CanvasColumn`), notices and services
   (`ShellNotices`, `ShellServices`: palette, dialogs, controllers, toasts). There is no second
   document model. Each body binds the editor's panel placement (`cockpitActionsOf`): the
   Direct Layout provider opens a panel in its group, in the group it was closed from, or as a
   temporary tab on the side it asks for, and bridges the cockpit state the context toolbar and
   the Properties panel read.
3. **The regions.** At Standard density:

   | Region | Size | Landmark | Holds |
   |---|---|---|---|
   | `header` | 48 px (`--chrome-header-h`) | banner | brand, the MenuBar, search (opens the palette), workspace selector, Export split button, theme |
   | `document-row` | 36 px | group, with a breadcrumb `nav` | document tabs slot, document › page › selection, SaveStatus, Undo and Redo, Proof ▾ |
   | `bar` | the context toolbar's height | — | the context toolbar, until the control bar (CB) |
   | `tool-rail` | the rail's width | navigation | the tool rail |
   | `left-dock` | 246 px | complementary | [Pages, Masters] over [Layers, Stories] |
   | `canvas` | the rest | main | rulers, viewport, controllers, status items |
   | `right-dock` | 314 px | complementary | [Styles, Library], [Paragraph, Text wrap], [Swatches, Color, Stroke] |
   | `shelf` | 40 px | contentinfo | drawers (Preflight with its state, Links, Data, Find results), page ‹ n / total ›, Fit ▾, zoom, full screen, All panels |

   Each carries `data-dl-region`; a panel's tab and content carry `data-dl-id`, its
   registration id. `shelf` and `document-row` join `REGION_IDS` and the public `RegionId`. For
   the deprecation window `mode-bar` stays an alias of the shelf and `panel-rail` of the groups'
   tab strips: a profile that removes either removes its Direct Layout counterpart.
4. **Grouped docks.** A group is a panel on the dock bed's gutter (`--pg-dock-bed`,
   `--density-dock-gutter`) with `--shadow-contact` on `--pg-group-perimeter`; its header (38 px,
   `--pg-panel-header`) is a tablist with one tab stop, the arrows, Home and End, Delete closing
   the tab; the active tab has a 2 px underline and no bevel. "+" adds a panel to the group, the
   pin keeps the shown panel open, "⋯" closes it. Contents render through the panel registry
   (`PanelHost`) and stay mounted in a hidden `<Activity>` (ADR 240). A tab whose panel is not
   registered or not offered is not drawn, and stays in the stored layout.
5. **Layout model v2.** `paged.layout.v2` in the editor's StorageAdapter, scoped like the
   cockpit's blobs:
   `{schemaVersion: 2, workspaces: {<name>: {docks: {<side>: {width, groups: [{id, active, tabs:
   [{id, order, height, pinned, temporary}]}]}}, lastGroup}}, barPins, toolPins, collapsed,
   autoCollapsed}`. A workspace is named by the workflow mode until named workspaces exist. It is
   read field by field: unknown ids and fields are kept, a panel lives in one group, and what is
   not a v2 layout falls back. Without one, `paged.cockpit.v1` and `paged.cockpit.docks.v1` are
   migrated by panel id on a copy: each mode becomes a workspace with the brief's groups, the
   mode's open tabs without a home join one restored group in their order, the active tab is
   raised, widths and the left pin are kept. The v1 blobs are never written or deleted while both
   shells exist. Auto-collapse is never stored.
6. **The workspace's own history.** Adding, closing, pinning and moving a tab are undo steps of
   the workspace, apart from the document's (Window ▸ Undo workspace change,
   `paged.workspace.undo` and `.redo`); showing a tab, opening a panel from a command and resizing
   a dock are not. A storage that refuses a read or a write is reported once; the arrangement
   stays for the session.

## Consequences

- The cockpit is unchanged for every user until the flip; the Direct Layout body runs in
  development and test builds and for a host that opts in.
- The responsive collapse rule of ADR 1208's amendment is not part of SH-1, so ADR 1208 is not
  amended yet; the Direct Layout docks open at the brief's 246 and 314 px and their dividers
  restore those widths.
- What SH-2 builds on this: responsive allocation (bar groups to More, then labelled rows;
  `autoCollapsed`), docking by drag or keyboard, Move panel…, the All panels picker with owner,
  location and aliases (the shelf's list and the group's "+" are plain lists today), Locations,
  the Focus workspace's per-region preferences, Lock to object, and named workspaces (07.04).
- Studies DL-07.01 to DL-07.04 and DL-07.10 to DL-07.12 are not claimed: their acceptance tests
  need SH-2. The configuration ids `DL-C-paged.cockpit.v1` and `DL-C-paged.cockpit.docks.v1` are
  claimed by `packages/shell/test/direct-layout/layout-store.test.ts`.

## Evidence

`apps/canvas/test/shell/direct-layout.dom.test.tsx` (the flag in each build, the regions and
landmarks, the groups with a missing panel absent, the tab strip's keys, workspace undo and
redo, the editor's panel placement, the aliases, the shelf's drawers);
`packages/shell/test/direct-layout/` (`flag.test.ts`, `layout-model.test.ts`: the migration
table, unknown ids and fields, the round trip, auto-collapse; `layout-store.test.ts`: storage,
scope, refusal, the v1 blobs untouched); `packages/editor/test/conformance.ts` (`RegionId`).
