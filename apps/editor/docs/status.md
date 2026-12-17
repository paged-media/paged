# Status

> Status as of 2026-12-17 (engine protocol 91). The live, tested state of every capability is
> the capability record, [docs.paged.media/state](https://docs.paged.media/state/); this page
> is the short summary beside it. Until 2026-12-17 this page was a long inventory (last brought
> up to date on 2026-11-22 at engine 0.66); it is in the repository's history.

What the editor ships, what is under way and what it does not do. How the parts fit is in
[`architecture.md`](architecture.md); each decision is an ADR in [`adr/`](adr/README.md).

## Shipped

- **One editor, many surfaces.** The React shell, the engine in a worker (WebGPU with a CPU
  fallback) and the engine's wasm built from the same checkout
  (`@paged-media/canvas-wasm`, protocol 91). The fixed cockpit layout: tool rail, left
  panel, canvas, right dock, panel rail and six workflow modes.
- **Documents.** Open `.idml`, `.paged` and every format a module's importer claims; New
  document; Save as `.paged` and Save As IDML; exports through the export dialog and every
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

## Under way

- **Direct Layout.** The redesign of the shell, the chrome, the panels and the modules' edit
  contexts, adopted on 2026-12-17 ([ADR 1247](adr/1247-direct-layout-is-adopted.md),
  decisions in [ADR 1248](adr/1248-direct-layout-decisions.md)) and planned in
  [`direct-layout-plan.md`](direct-layout-plan.md). Nothing of it ships yet; its coverage is
  ratcheted by `scripts/direct-layout-inventory.mjs` and `scripts/dl-coverage.mjs`
  ([ADR 1249](adr/1249-direct-layout-coverage.md)).

## Limits of what is shipped

- **Browser.** The application needs cross-origin isolation, `SharedArrayBuffer`,
  `OffscreenCanvas` and a module worker. Saving to a file needs the File System Access API;
  without it a save is a download.
- **Open.** Two importers may claim one extension; the first registered wins
  (`packages/shell/src/registries/document-io.ts`).
- **Seams.** Surfaces without engine support ship visible and disabled, never
  fake-interactive ([ADR 207](adr/207-honest-seams.md)); the capability record lists them.

## Not built

- Sharing and real-time collaboration: the header's Share button is a disabled seam
  (`packages/shell/src/chrome/CollabCluster.tsx`); documents are local files
  ([ADR 211](adr/211-no-backend.md)).
- Loading a third-party plugin at run time, and isolation between a bundle and the
  application ([plugin-sdk ADR 319](../../../platform/extensions/docs/adr/319-trust-line.md)).
