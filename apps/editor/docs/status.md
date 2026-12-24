# Status

> Status as of 2026-12-19 (engine protocol 93). The live, tested state of every capability is
> the capability record, [docs.paged.media/state](https://docs.paged.media/state/); this page
> is the short summary beside it. Until 2026-12-17 this page was a long inventory (last brought
> up to date on 2026-11-22 at engine 0.66); it is in the repository's history.

What the editor ships, what is under way and what it does not do. How the parts fit is in
[`architecture.md`](architecture.md); each decision is an ADR in [`adr/`](adr/README.md).

## Shipped

- **One editor, many surfaces.** The React shell, the engine in a worker (WebGPU with a CPU
  fallback) and the engine's wasm built from the same checkout
  (`@paged-media/canvas-wasm`, protocol 93).
- **Direct Layout.** One workspace ([ADR 1251](adr/1251-direct-layout-shell.md)): the header with
  ten menus, search and a workspace selector, a control bar that follows the selection, the tool
  rail, grouped docks, the document row with a tab per open document, and the shelf. Six workflow
  modes and the user's own named workspaces. It implements the
  [Direct Layout brief](design/direct-layout/README.md) ([ADR 1247](adr/1247-direct-layout-is-adopted.md),
  decisions in [ADR 1248](adr/1248-direct-layout-decisions.md)); every study is claimed by a test
  (`scripts/dl-coverage.mjs`, [ADR 1249](adr/1249-direct-layout-coverage.md)).
- **Documents.** Open `.idml`, `.paged` and every format a module's importer claims; New
  document; Save as `.paged` and Export IDML copy; exports through the export dialog and every
  module's exporter. The save status, the recovery journal, drop intent and the compatibility
  report follow the interaction contract (ADRs 1203–1205, 1222).
- **Built-in modules.** Nine bundles (`apps/canvas/src/plugins/plugin-bundle-table.ts`): draw, web,
  data, sheet, image, publish, pdf, doc and slide, consumed from the workspace. Their panels,
  tools, commands, importers, exporters and edit contexts appear in the same chrome.
- **The interaction contract.** Adopted in [ADR 1200](adr/1200-the-interaction-contract-is-adopted.md)
  and complete: every `UXI-T` acceptance test of the
  [specification](specs/paged_interaction_specification.md) is claimed by a test
  (`scripts/uxi-coverage.mjs`). The decisions are ADRs 1200–1242.
- **Embedding.** `@paged-media/editor` ([PM-0013](../../../docs/adr/PM-0013-editor-package.md))
  mounts an editor with a runtime profile (`full`, `template-fill`, `form`, `viewer` and one
  per solo module), feature gates over the ids in `apps/canvas/feature-ids.json`, templates
  with fields, and roles ([`composable-editor.md`](composable-editor.md)). Paged for macOS
  (`apps/desktop`) ships the same editor.
- **Automation.** `paged.*` scripts in the engine's interpreter (the script editor and REPL
  panels), recorded actions, and the automation handle of the development and `demo` builds
  ([ADR 212](adr/212-one-automation-surface.md)).

## Limits of what is shipped

- **Browser.** Chrome is the browser the editor is tested in; Edge shares its engine, and Firefox
  runs without a test lane of its own. The application needs cross-origin isolation,
  `SharedArrayBuffer`, `OffscreenCanvas` and a module worker. Safari, and every browser on iPhone
  and iPad, does not isolate the page as the editor is served, so they get a page that says which
  browser to use ([ADR 1257](adr/1257-an-unsupported-browser-is-told-so.md)). Saving to a file needs the File System Access API;
  without it a save is a download.
- **Open.** Two importers may claim one extension; the first registered wins
  (`packages/shell/src/registries/document-io.ts`).
- **Seams.** A surface without engine support is left out of a production build, never
  fake-interactive ([ADR 207](adr/207-honest-seams.md), amendment of 2026-12-17); the capability
  record lists them.

## Not built

- Sharing and real-time collaboration: the editor draws no Share button; a host that has a
  collaboration service provides it. Documents are local files
  ([ADR 211](adr/211-no-backend.md)).
- Loading a third-party plugin at run time, and isolation between a bundle and the
  application ([plugin-sdk ADR 319](../../../platform/extensions/docs/adr/319-trust-line.md)).
