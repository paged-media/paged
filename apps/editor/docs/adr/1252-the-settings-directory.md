# ADR 1252 — The Settings directory is generated from the settings inventory

- **Status:** Accepted 2026-12-17.
- **Scope:** `packages/shell/src/state/stored-setting.ts` (one reader for a stored setting),
  `packages/shell/src/settings/` (the directory, its window, the host's settings policy and the
  reset contract), `scripts/settings-inventory.json` and `scripts/settings-directory.mjs`, the
  `raw-localstorage` rule of `tooling/single-owner.json`. Direct Layout track ST
  ([ADR 1248](1248-direct-layout-decisions.md); the brief's chapter 12 and the reset contract of
  chapter 34).

## Context

Before this decision every setting had its own reader: about thirty hand-written
`getItem`/`setItem` pairs over the StorageAdapter, each with its own shape check (ADR 247) and its
own idea of what a blocked storage means. Settings were reached only through the rows of
Edit ▸ Settings ▸ and through the panels that own them. Nothing listed them, nothing could undo a
preview, and nothing said which values a reset would touch. The brief asks for one Settings
window (12.01) whose search, changed view and resets are generated from the configuration
inventory, and for a reset contract (ch34) that shows its scope and keys first, keeps user data
and keeps what the host decided.

## Decision

1. **One reader.** `storedSetting(key, defaults, checks, { codec })` reads, validates, writes
   and clears one key over the editor's StorageAdapter. A storage that throws reads as the
   default, and a write returns false. `liveSetting(setting)` adds a per-editor value store and
   binds the setting for the directory. Every reader in the editor uses one of the two. The
   single-owner rule `raw-localstorage` (baseline 0) keeps Web Storage out of every file but
   `state/storage.ts`.
2. **The inventory names each setting's place.** Every entry of
   `scripts/settings-inventory.json` has `scope` (app, workspace, publication, session or host),
   `section` (the Settings page), `label`, `resetGroup` and `protected`. The inventory test
   requires all five. Protected entries (recorded actions, export presets, the library, recovery
   drafts and the models' licences) have no reset group. `scripts/settings-directory.mjs` writes
   them into `packages/shell/src/settings/directory.json`, and the test fails when the two
   differ.
3. **A binding is the only way in.** The directory never reads storage. A setting's owner binds
   `{ get, set, reset, subscribe, defaults }` under the inventory id (`bindSetting`), so the
   window changes the same value the menu tick, the header toggle and the canvas read.
4. **One window, a session snapshot.** Edit ▸ Settings…, ⌘, and command search open the same
   `ModalDialog`. On open, it takes a snapshot of every bound setting. A change previews at
   once. Done keeps it. Revert changes, Escape and a press outside put back each value as the
   snapshot held it, a stored choice as the choice and an unstored one as unstored. Escape
   reaches the window through the arbiter's modal tier (ADR 1207). No setting is an undo step.
5. **Search and the changed view.** Search matches a setting's name, its aliases, its value and
   its owner. It also finds the document's own settings (Document setup for "bleed"), which only
   open their editor. A result deep-links to its control, and a cleared query returns to the page
   and scroll offset that were showing before the search. The changed view lists what differs
   from the defaults. It offers a named Restore on each row and a section restore per reset
   group. Restored rows stay in place until the window closes.
6. **The reset contract.** `planReset` lists what a reset would cover:
   - its scopes;
   - each setting and storage key;
   - the protected data it keeps;
   - the host's values it keeps.

   The preview shows that list before anything runs, with Cancel focused. `applyReset` restores
   only the listed rows and then applies the host's policy again.
7. **The host's policy.** `setHostSettingsPolicy(scope, { provided, managed, collaboration })`
   is the one channel an embedding host uses to provide a value, lock it (the row says "Provided
   by the host" and offers no control) and say what it manages. A StorageAdapter with
   `persistent: false` (memory, none) makes the window say once that changes last only for this
   session. The header's Share shows only when the policy says the host provides a collaboration
   service (`collaboration: true`); without one, Settings ▸ Collaboration explains that and
   offers Export PDF and Save a copy.
8. **Fields check in place.** A page's numeric field reads a length in any unit with the
   editor's decimal separator and commits on Enter or blur. An invalid entry stays in the field
   with its reason (`role="alert"`) and changes nothing. The shortcut lookup records a chord
   without running it: the first Escape stops the capture (the arbiter's menu tier), the second
   leaves the window.
9. **Pages belong to their owners.** The directory names the pages and their order. A page's body
   is registered by the owner of its settings (`registerSettingsPage`): the shell for most, the
   app for the interface language. A page with no registered body lists its settings with their
   values.

## Consequences

The Edit ▸ Settings ▸ rows stay as shortcuts. A new setting needs an inventory entry (its five
fields) and a binding before the window can show it, and the inventory test says which is
missing. Pages for settings that live in SH-2's Direct Layout state (Reset workspace with its
undo) and in the history panel (Undo history, Shorten history now) are listed but have no body
until those owners register one. Browser zoom and Tab traversal cannot be exercised in the
DOM tests, so the 200 % parts of 12.01 and 12.05 wait for the Playwright lane.

## Amendment (2026-12-18): every stored choice is bound, and the configuration inventory is tested entry by entry

Amended 2026-12-18 by Direct Layout track ST-2 (chapter 12 and the configuration inventory of
chapter 34), see [ADR 1248](1248-direct-layout-decisions.md).

- **Stored-only settings are bound too.** A setting with no per-editor store (the workflow mode,
  the tool rail's faces, the PDF and new-document choices, the last document, the demo guide,
  the inspector's disclosure, the image export) is bound with `bindStoredSetting`: Stored
  choices and the named resets reach it like any other. A stored setting signals its writes and
  clears per editor, so the workflow mode and the tool rail follow a reset while they are on
  screen. The screen mode is a per-editor store with a binding, chosen on Page display.
- **Each inventory entry has its test.** `DL-C-<key>` tests assert where each entry is stored
  (through the StorageAdapter, never Web Storage), its scope, what its reset clears and leaves,
  and that a launch parameter refuses what it does not know: `?debug=` takes only the declared
  flags (`hits`, `hud`, `panels`, `chaos`), `?script=` only an example's lower-case id, checked
  before anything is fetched, and a configured documentation origin that is not an https origin
  (http only on localhost) falls back to the default.
- **What the pages now do.** The header's theme switch names the preference and, under System,
  the theme it gives now (12.04). Workspace behavior previews each Direct Layout dock as the
  allocator draws it, docked at its width, a drawer from its rail or closed, as the window
  changes (12.06). A workspace reset records the workspace it sized, so Undo brings its widths
  and heights back with its groups (12.07). Units and measurement shows the conversion and what
  stays in points (12.13). The screen calibration measures the bar as drawn, refuses a bar cut
  off by the window and offers the shorter reference; its record names the display in device
  pixels and does not apply on another one (12.16). The capture distance is 1–20 px in storage
  as in the field (12.19). Pixel preview's Show at 600 % keeps the view and offers the way back
  (12.20). The soft-proof switch turns the proof back on with its paper white and intent (12.23,
  12.26). Export PDF names the choices kept from the last export.
- **Second round (same day).** Density and contrast previews an inspector dock 280 px wide
  (a selected title, a field pair, a read-only field, a section to restore) whose labels wrap
  rather than clip, and says that the document's zoom stays (12.05, a Playwright spec at 200 %
  browser zoom in German). View scale lists 100%, Standard size and Print size under the names
  View and the zoom menu now share (ADR 1201 D-12, amendment of 2026-12-18), opens the ruler
  first where Print size has no measurement, and Cancel returns to the previous view (12.15).
  Undo history compares the chosen depth with the steps the open document keeps: a shallower
  depth is kept for the documents opened next, or also shortens this one after a confirmation
  with Cancel first that reads the history again before it removes a step; the preference
  moves only to a depth the engine applied, and the reset of `paged.history.depth` gives the
  worker the deepest history and removes no step (12.27, 12.28). Models and processing leads
  each model with its task and where it runs, names the files the local image model needs,
  and says the storage the browser's models take before one is installed; a variant downloads
  nothing and no reset acknowledges a licence (12.29).
- **Third round (same day).** Tool options (12.12) is a page of the workspace group: one set of
  options per settings key, the set the rail's popover and the contextual bar edit, read as the
  defaults its tools declare while unset (the tools package's `TOOL_OPTION_DEFAULTS`, handed to
  the shell's store by the app). It names the tools that share a set (Polygon frame uses
  Polygon's), the range of each number, that existing objects stay unchanged, and Reset this
  tool forgets what the user set. Numeric entry (12.14) is a practice field over the one numeric
  field, which now writes the UI locale's decimal separator and offers both readings of an
  ambiguous paste (ADR 1216, amendment of 2026-12-18). Publication settings (12.25) says which
  scope each row's editor will edit ("Page 7 of 8" for Margins and columns, opened on the page in
  view); a page deleted from another view while a value is staged leaves Apply disabled with an
  alert until another page is chosen, the staged value moves to it, and the page that took the
  deleted one's number is not edited.

## Amendment (2026-12-24): a press outside keeps the changes

A press outside the window closes Settings and keeps the changes, as Done does. Every change is
already on screen by then, and people who clicked away lost what they had set without a word.
Escape and Revert changes still put back what the session found. This replaces "a press outside"
in decision 4, and in [ADR 287](287-view-modes.md)'s amendment of 2026-12-17. The Direct Layout
brief's 12.01 had both revert.

Test: `packages/shell/test/settings/settings-directory.dom.test.tsx`.

## Related

- [ADR 247](247-stored-settings-are-shape-checked.md): the shape checks `storedSetting` runs.
- [ADR 287](287-view-modes.md): amended 2026-12-17 for the preview and revert of view
  preferences.
- [ADR 1207](1207-one-escape.md): the Escape tiers.
- [ADR 1249](1249-direct-layout-coverage.md): the claims.

## Amendment 2026-12-29: one Settings menu, and what counts as changed

- The Edit menu listed both "Settings…" and "Settings ▸". It has the submenu alone now, and the
  window is its first entry, **All settings…** (⌘, as before). The rows below it stay shortcuts to
  the same values.
- A fresh profile read "Changed from defaults · 4", because the editor counted what it remembers
  from use: the tools and commands last used, the open inspector sections, the last library file,
  the last export's choices, how often a tool's hints were shown. Nobody chose these, so they are
  no change (`REMEMBERED` in `settings/use-bindings.ts`). Their pages still show and clear them.
- A page is not called like its group: *Appearance* in "Appearance and language", *Units* in
  "Units and measurement".
