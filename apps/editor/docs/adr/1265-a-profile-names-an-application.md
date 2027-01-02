# ADR 1265 — A profile names an application

- **Status:** Accepted 2027-01-02. Amends [ADR 213](213-solo-mode.md) and
  [ADR 274](274-the-editor-profile-is-runtime-data.md).
- **Scope:** `packages/shell/src/profile/`, `packages/shell/src/chrome/menu/`,
  `chrome/CommandPalette.tsx`, `packages/shell/src/shell/`, `apps/canvas/src/solo/`,
  `apps/canvas/src/profiles/`, `apps/canvas/src/app/mount.tsx`.

## Context

A solo preset is the full editor with things taken away (ADR 213). That gives a drawing program,
because a drawing is a page. It does not give a spreadsheet: `solo:sheet` opens on an empty page
with the grid in a panel, its commands sit under Plugins ▸ Spreadsheets, and Save writes a
`.paged` file. What is missing is not a surface but an owner: nothing says what New makes, what
the first screen is, which menu a command belongs to, or what a saved file is.

## Decision

1. **`EditorProfile.application` names it.** An application has an `id`, a `documentKind`
   ([ADR 1266](1266-a-document-kind-owns-the-files.md)) or none for a Paged document, a `menus`
   table, and the defaults of a page that is the editor: `library` and `recovery`. A profile without
   it is the editor as it is. Resolution treats it as every other field: a layer's value replaces
   its parent's, `null` removes it.
2. **The `menus` table is the application's menu bar.** It lists the menus in order, and each holds
   rows that name a command by its id, whoever registered it: the host's and the module's commands
   stand in one File, one Insert and one Format menu. A row takes its words, its tick, its key and
   its state from the command's registered row. Where a table exists, what it does not name is not on
   the bar, and there is no Plugins menu. A row whose command is not registered is left out and
   reported as a profile problem; the preset guard fails on it.
3. **One resolver answers "which rows, where".** The bar, the compact More menu, search, "Show in
   menu" and the shortcut hints call `resolveMenus` with the profile, the features, the registries
   and where the user is. Search offers a command that no menu holds without a route, and never a
   route the bar does not have.
4. **The bottom row and the start screen do not depend on the page.** With a module's surface in
   `slots.canvas` the page is hidden; zoom, the save state and the module's status items stay in
   the row below, and with nothing open the application offers its own New, Open and recent files.
5. **Undo goes to the document on screen.** An open edit context answers first, then the document
   kind, then the engine's history.
6. **Standalone applications keep recovery on.** A preset with `recovery: true` runs the journal of
   [ADR 1204](1204-recovery-journal.md) when the editor is the page. An embedding host decides for
   itself, as before.

## Alternatives considered

A second shell for each application: rejected for ADR 213's reason, two of everything. Menu paths
per application in every module: rejected, because a module would have to know each application it may
appear in, and the host's own commands would still need a table.

## Consequences

`plain` keeps its meaning: an editor without an application, for which the library and the assistant
start. A command added to a module does not appear in an application until its table names it; the
preset guard lists the module's commands that no row names, so leaving one out is a choice.

## Related

- [ADR 1266](1266-a-document-kind-owns-the-files.md) — what New, Open and Save ask
- [ADR 1248](1248-direct-layout-decisions.md) — the menu paths of the full editor
- [ADR 1204](1204-recovery-journal.md), [ADR 1203](1203-save-status-says-what-is-saved-where.md)
