# Status

> Status as of 2026-10-28, commit `cfb27e921`: the last time this page was brought up to date. The
> live, tested state of every capability is the capability record,
> [docs.paged.media/state](https://docs.paged.media/state/).

What the plugin contract ships and what it does not, read from the code on `main`
(2026-10-18): `@paged-media/plugin-api` and `@paged-media/plugin-sdk` 0.2.63-canary.0,
`@paged-media/plugin-cli` 0.1.6, `@paged-media/ai` 0.1.0-canary.4, `@paged-media/cli`
0.1.0-canary.0, API version 0.2.0. The engine wire types and the capability catalog are
vendored from `@paged-media/canvas-wasm` and `@paged-media/introspect-wasm` 0.73.4
(protocol 73). How the parts fit is in
[`architecture.md`](architecture.md).

## Shipped

- **One public package since PM-0008 amendment 3 (2026-10-19):** `plugin-sdk`, with the
  contract as its type-only `./api` (inlined from the private `plugin-api` at build), and
  `paged-plugin init`; the contract guard moves plugin-sdk's version for a change under either
  `src/`, with plugin-api's in lockstep.
- **Four packages, two of them public on npm** (PM-0008, 2026-10-18). `plugin-api` and
  `plugin-sdk` are published by `.github/workflows/release.yml` from a `v0.<protocol>.<patch>`
  tag, at the tag's version; `plugin-sdk` carries the `paged-plugin` bin, which was
  `@paged-media/plugin-cli` (0.1.6, deprecated). `ai` and `cli` are private workspace
  packages. The notes below about the canary lane describe the state before the change.
- **The contract** (`plugin-api`, types only): the manifest types and their JSON Schema
  (exported as `./manifest.schema.json`), `PagedBundle`, `BundleHost` with 31 members, the
  contribution shapes, the panel schema, binding providers, the object-model types, and the
  engine's wire types.
- **The loader.** `loadBundle` checks trust, id and `apiVersion`, builds the host, calls
  `activate` inside a guard, and returns a handle whose `dispose` removes what the bundle
  registered, its data providers, its diagnostics and its tool preview included.
  `defineBundle`, `API_VERSION` and `satisfiesApiVersion` come with it.
- **The host adapter.** `createBundleHost` implements every door in the table in
  `architecture.md`, with the namespace rule and the capability gate (`enforce` by
  default). `supports()` knows 47 names that are always true and 42 that depend on what
  the host wires or, for `gpu@1`, on the manifest. In groups:
  - contributions: tools, React and schema panels, commands, key bindings, menu entries,
    overlays and tool previews, edit contexts with enter, exit, pointer, key, wheel, commit,
    cancel and undo/redo hooks, object types, binding providers, importers, exporters,
    scene layers and an object model;
  - document access: typed reads, one write path with engine-owned undo, the plugin's own
    metadata on an element and on the document, parts inside the document file, the
    engine's native document parts, the engine's point snapper, a page rendered as a PNG
    (`host.render.snapshot`), and change and open events;
  - services that are live when the host app passes a backend: file pick and save, a byte
    store, the clipboard, network consent, the data-provider registry, workers, credentials
    by reference, font and image bytes, image tiles, text measurement (one string or a
    batch) and the text caret, diagnostics, the journal, a code-editor, a colour-picker and
    a schema-driven property-field widget, the save hook, programmatic entry into the
    bundle's own edit context and the entering point of a pointer entry, its tools' option
    values, retained overlay layers, page navigation, taking the user to a range of text,
    exporting the document and opening one the bundle built, and the module door;
  - the binary lanes of protocol 66 for scene images and parts, with a JSON fallback the
    SDK keeps for older hosts ([ADR 320](adr/320-binary-lanes-for-scene-images-and-parts.md)).
- **The object model** ([ADR 329](adr/329-plugins-contribute-a-typed-object-model.md),
  DESIGN.md §21; on npm since 0.2.45-canary.0).
  `host.contribute.objectModel` and `host.objects`: one
  `query/get/getAll/set/batch/schema/kinds/commands/invoke/onDidChange` over core
  addresses and every plugin's contributed kinds, a batch landing as one engine mutation
  and one undo step. The address and selector grammar is a TypeScript mirror of core's,
  with core's protocol-71 escaping rules; a caret is an address (`storyRange:<id>@n..n`).
  On an engine at protocol 71 the core seam sends address strings straight to core's
  `Set` / `RequestGet` / `RequestQuery` (core evaluates selectors), its rows are the
  vendored catalog's `propertySchemas`, and core objects are created and deleted inside
  the same one-undo-step batch (swatch, gradient, colour group, the five style families,
  text variable, layer, page, text frame, rectangle, oval). Below 71 (feature-detected) the
  interim per-kind table over the protocol-70 wire still answers; there tables and cells
  need `noteTableStory`, and core creates answer `unmapped`. Creates report their new
  addresses in `created[]`, plugin creates included. Core's content and structure
  operations are 140 typed commands (`core.<op>`), generated from the vendored wire, that
  share a batch's single undo step; eight wire operations are excluded, each with a reason.
  The fix-ups from the first consumers (DESIGN.md §21.8) are in: a plugin-level `batch`,
  one label per plugin per host with merged sub-keys, page and document label hosts,
  optional and defaulted struct fields, heavy rows, indexed paths, async `hostOf`,
  container-scoped plugin selectors, and core rows typed by meaning. The host half of the
  script bridge (`runScriptWithObjects`) answers a suspended `paged.*` script's `get`,
  `batch`, `query`, `schema`, `invoke` and `commands` calls through the same registry and
  reports the engine writes it made (`committed`), so they join the script's undo step.
  Every first-party bundle manifest (nine) contributes an object model. Panel property
  rows (DESIGN.md §12.7, §12.8): a schema-panel row may be an object-model property field
  (`{ field: "property", address, path }`) the host renders with its `PropertyField`,
  list and struct values included; `host.widgets.PropertyField` / `PropertyFrame` for React
  panels; `validatePanelSchema` for bundle tests; `publishObjectList` feeds a list row from
  a selector.
- **paged's object model for plug-ins (0.74.3-canary.120, API 0.2.565,
  [ADR 1112](adr/1112-plugins-hold-pageds-object-model.md)).** `host.model` is the
  object model of `paged.*` scripts (engine ADR 1322): documents, references,
  collections, `everyItem()`, `properties`, units and origin, each kind's methods. Every
  call is one script run through the host-object loop, so the engine's `object_model.js`
  is the one implementation; references cross runs as their JSON (`paged.object`). The
  types and the runtime's table are generated from the engine's `object-model.json`
  (`scripts/gen-object-model.mjs --check`); `test/model-parity.spec.ts` runs the same
  operations through a script and through `host.model` and compares every read and the
  document digest. `paged-node` plug-ins have it, and `paged-node run` modules as
  `paged.model`.
- **Every committed change is reported (0.2.55-canary.0,
  [ADR 327](adr/327-every-committed-change-is-reported.md)).** `document.onDidChange`
  reports a canvas gesture's commit (`gestureCommitted`) and a script run (`scriptResult`,
  pages unknown) as well as mutations, undos and redos; the parent index, the core object
  model and the headless client follow the same set (`document.onDidChange@2`).
- **The event follows what the reply says (0.2.58-canary.0, engine 0.71.13, core
  [ADR 159](https://github.com/paged-media/paged/blob/main/engine/core/docs/adr/159-what-a-committed-change-reports.md)).**
  A gesture that resized one frame by its handles carries its `reflow`; a script that only
  read (`writes: 0`) is no change; a script that wrote reports the reply's `pageIds`.
  Keyed off presence: a reply without the fields (an older engine) keeps `pagesUnknown`
  (`document.onDidChange@3`, ADR 327 amended).
- **The 0.73.3 re-sync (0.2.62-canary.0, protocol 73).** `ExportPdfWireOptions.tagged` asks the
  PDF export for Create Tagged PDF (stories and paragraphs, `/MarkInfo`, `/Lang`). The catalog
  is unchanged.
- **The 0.73.1 re-sync (0.2.61-canary.0, protocol 73).** Two property paths reach a table row
  through any cell of it: `rowStartRow` (where the row starts, the IDML spelling of
  `StartParagraph`) and `rowKeepWithNext`. No new operations.
- **The 0.73.0 re-sync (0.2.60-canary.0, protocol 73).** The vendored wire and catalog follow
  engine 0.73.0: the endnote ops are typed commands — `insertEndnote` (the first endnote also
  makes the endnote story on a page of its own), `deleteEndnote` and
  `convertFootnoteToEndnote`; the `endnotes` collection reads (`EndnoteSummary`, rows keyed
  `id`). No new property paths.
- **The 0.72.0 re-sync (0.2.59-canary.0, protocol 72).** The vendored wire and catalog follow
  engine 0.72.0: ten operations are typed commands — `generateIndex`, `updateCrossReferences`,
  the editorial-note ops (`insertNote`, `editNote`, `deleteNote`, `convertNoteToText`) and the
  bookmark ops (`createBookmark`, `renameBookmark`, `moveBookmark`, `deleteBookmark`); the
  `notes` collection reads, a bookmark summary carries its `parent`, and a PDF export can
  write the document's bookmarks (`ExportPdfWireOptions.bookmarks`). No new property paths.
- **The 0.71.13 re-sync (0.2.58-canary.0).** The vendored wire and catalog follow engine
  0.71.13: five operations (footnotes inserted and deleted, hyperlinks edited and deleted,
  the table of contents updated) are typed commands; the twelve document footnote options
  are rows on the `doc` address; a table's `tableHeaderRowCount` and `tableFooterRowCount`
  read beside `tableRowCount` (read-only, typed by the SDK); a page summary may carry its
  `pageOrigin` and `spreadId`. A cell's fill tint is a writable row again: the engine stores
  it since 0.71.11, so the SDK no longer marks it read-only (`CORE_UNSTORED_ROWS` is empty).
- **A face for the document where it has none (0.2.55-canary.0,
  [ADR 328](adr/328-a-face-for-the-document-where-it-has-none.md)).**
  `host.assets.registerDocumentFont` puts a face in the document registry when the document
  holds none for the family and style; it never replaces one (`assets.documentFont@1`).
- **A document face lives as long as its document (0.2.57-canary.0,
  [ADR 330](adr/330-a-document-face-lives-as-long-as-its-document.md)).** The face is
  dropped before the next document loads and no other document lays out with it; the bundle
  gives it again on open. The client owns the lifetime (`PagedClient.registerDocumentFont`,
  implemented by the editor's client and the headless one; `assets.documentFont@2`).
- **Page navigation and page images (0.2.43-canary.0,
  [ADR 323](adr/323-page-navigation-and-page-images.md)).** `host.viewport.goToPage`,
  `activePage` and `onDidChangeActivePage` over a host `pages` backend (`viewport.pages@1`);
  `host.render.snapshot` renders a page to a PNG through the engine, optionally with items
  hidden (`render.snapshot@1`). `host.viewport.revealText` takes the user to a range of text
  where the host wires it (`viewport.revealText@1`), and with `move: false` selects it where it stands
  (`viewport.revealText@2`).
- **Items render to pixels (0.74.3-canary.17,
  [ADR 338](adr/338-items-render-to-pixels.md)).** `host.render.snapshot` draws a region
  (`clip`), the named items alone (`only`), raw straight-alpha pixels (`format: "rgba"`), on a
  transparent ground cropped to what was drawn (`trim`); `host.render.element` and
  plugin-sdk's `rasterizeElements` draw items cropped to them at a resolution
  (`render.snapshot@2`). paged.draw's Object ▸ Rasterize… is the first consumer.
- **Presentations, module views and page layers ([ADR 345](adr/345-presentations-and-module-views.md),
  [ADR 346](adr/346-page-layers.md); unreleased, the version moves with the next contract
  bump).** `contribute.presentation` + `host.shell.present` show a bundle's DOM surface on the
  editor's screen (browser full screen), in a window of its own, or as a console with an audience
  window synced over a BroadcastChannel (`shell.present@1`, `shell.present.secondary@1`);
  `contribute.view` + `host.shell.showView` put a bundle's view in the canvas's place
  (`shell.views@1`); `host.render.layers` draws a page's background and items as layers at one
  scale (`render.layers@1`), and a text frame's paragraphs as layers of their own
  (`render.layers.paragraphs@1`, C4, unreleased). paged.slide's slide show, presenter view, slide
  sorter and animation builds are the first consumers.
- **Selection.** `host.selection.set` writes the engine's geometry for the applied ids to
  the host's selection mirror, so the selection box follows a selection a bundle makes
  (0.2.54-canary.0).
- **The gesture test kit (0.2.73-canary.0; its own entry point `@paged-media/plugin-sdk/gesture-kit`
  since 0.2.77-canary.0):** `createFakeEditor` (a recording `PagedEditor`), the gesture DSL
  `gestures()` with its unit backend (a tool's handler driven in document points, against the
  fake or the headless engine), pointer tapes (`parseTape` / `replayTape`) and the invariants
  (`expectOneCommit`, `expectNoCommit`, `checkUndoRedo`, `checkCancel`, `engineModelChannel`).
- **Test doubles beside the harness (0.2.80-canary.0, ADR 331):** `mapBacking()` and
  `silentConsole` for a host under test, and `createFakeEditor().ids(registry)`; the harness's
  hosts share one in-memory `host.storage` unless `storage` is given (finding HOST-1 fixed).
- **For bundle authors:** `DisposableStore`, the page-drag gesture helpers, the wasm
  fallbacks `resolveWasm` / `fetchWasm`, the object-model helpers (`applyDefaults`,
  `findRow`, `rowPathOf`, `ROW_PATH`), and `createHeadlessHost`, which runs bundles in Node
  against the real engine. The headless host loads several bundles at once (one per id),
  injects shared object, data-provider and binding-provider registries, runs `paged.*`
  scripts through the object bridge (`runScript`), opens a blank document (`newBlank`) and
  exports `.paged`, IDML and PDF (`exportDocument`).
- **Manifest validation.** `paged-plugin validate` checks the schema rules, the namespace
  rule, that `*.panel.json` files exist, wasm names, paths, sizes and integrity stamps, and
  `contributes.objectModel` (a kind with no rows, a row whose type is not a value type, or a
  typed command without `args` fails). Untyped commands are a shrink-only baseline shipped
  with the CLI (`untyped-commands.baseline.json`: draw 10, sheet 8, data 9; doc, image and
  web 0), so a plugin's `validate` fails a new one; `paged-plugin untyped` prints a
  baseline. `paged-plugin integrity` stamps sha384 into the declared wasm artifacts;
  `paged-plugin modules-upload` puts them on the module host
  ([ADR 326](adr/326-wasm-resolved-through-the-host.md)).
- **The module door.** `host.modules` resolves a declared wasm artifact to a URL the host
  serves, with Subresource Integrity; `resolveWasm` / `fetchWasm` fall back to the
  bundle-relative URL on a host without it (`modules@1`,
  [ADR 326](adr/326-wasm-resolved-through-the-host.md)).
- **The Node CLI** (`apps/cli` since wave C, bin `paged-node`,
  [ADR 324](adr/324-node-cli-over-the-headless-host.md), DESIGN.md §22). A host over
  `createHeadlessHost` on the canvas-wasm it finds (protocol 70 or later), with its own
  driver bundle and the plugin bundles asked for (`--plugins`, `PAGED_PLUGINS`). Verbs from
  one table: `get`, `set`, `query`, `schema`, `batch`, `create`, `delete`, `commands`,
  `invoke`, `run`, `export`, `data`, `apply`, `merge`, `generate`, `preflight`, `package`,
  `plugins`, `ai`, `ml`, `describe`, `template` and `mcp`. The ones the native `paged` has run
  there when no plug-in is asked for; with plug-ins it writes every PDF, IDML, package and
  preflight report from the document they leave ([ADR 1119](adr/1119-the-native-paged-does-paged-nodes-work.md)).
  Values are typed by their schema row before they are sent. The data verbs drive paged.data
  through its typed commands only (amendment of 2026-10-23). The bin is
  `paged-node`, not `paged`, which core's Rust CLI installs (ADR 324, amended 2026-10-16).
- **The model package** (`platform/shared/ai` since wave C,
  [ADR 325](adr/325-claude-agent-package.md)): the model and a per-mode table, the system
  prompt (an authoring guide and the engine catalog), the tools `run_script`, `lookup_api`
  and `render_page`, the loop, a direct and a proxy transport, the proxy's server half, the
  catalog as `./catalog`, and `paged.ai.complete`, a typed command a host registers so
  scripts can ask for text through the script bridge. The CLI's `paged-node ai` uses it.
- **Guards in CI:** the vendored wire types and catalog must match the published engine at
  the stamped version; a source change in `plugin-api` or `plugin-sdk` must carry a version
  bump; the untyped-command baseline may only shrink; the schema, the TypeScript unions
  and the CLI must agree on the closed vocabularies; the generated core commands must match
  the vendored wire, and every catalog operation must be a command or an exclusion with a
  reason; the built `plugin-sdk` must contain no static and no awaited import of React.

## Limits of what is shipped

- **In-process, first-party only.** `loadBundle` accepts no `trust` other than
  `"first-party"`. The code states that the capability gate prevents accidents and is not a
  security boundary, because `host.editor` hands a bundle the raw editor handle
  (`packages/plugin-sdk/src/host-impl.ts:315-317`). In `warn` mode a violation is logged.
- **Scope values are not interpreted.** The gate tests whether `document.read` and
  `document.write` are declared; the adapter treats `"scoped"` and `"broad"` alike. In
  `apiVersion` a range is `*`, an exact version or a caret; a caret on `0.x` fixes the minor.
- **Validated, but acted on by nothing in this repo:** `capabilities.editContext`, the
  `priority` of an edit-context declaration, `contributes.partTypes`, the `bakedFallback`
  of an object type, and `*.panel.json` panel paths (the CLI checks that the file exists).
- **One declared entry gesture.** An edit-context declaration's `entry` has the single value
  `"doubleClick"`. A bundle enters its own context from code through
  `host.shell.enterEditContext`, where the host wires it.
- **`host.parts` is scoped by path.** The adapter confines a bundle to
  `paged/<manifest.id>/` and, on a write, names the caller to the engine.
- **`loadBundleWasm` has no caller** in the editor or in any first-party plugin. Each plugin
  loads its wasm with its own generated glue, so the host grant, the load-time budget and
  the memory ceiling apply to no shipped module. The byte ceilings here are 100 MB each; the
  sum for the whole app is checked in the editor.
- **The headless host** wires no scene-layer or tile channel, and no shell, consent,
  worker, native-document, journal, widget, diagnostics, module, page-navigation, text-reveal
  or caret backend. It draws on no canvas, and writes a bundle's own pages into a PDF
  (`contribute.viewPdf`). The engine text shaper is opt-in (`engineShaper`). Gestures replay through the gesture test kit's DSL against
  `host.editor` (0.2.73-canary.0); the headless host itself drives no pointer.
- **Two packages are not on npm, by decision.** `@paged-media/ai` and `@paged-media/cli` are
  private workspace packages (PM-0008); `release.yml` publishes only `plugin-api` and
  `plugin-sdk` of this directory.
- **Gaps in the test and version gates.** The version-bump guard covers `plugin-api` and
  `plugin-sdk` only, so a change to `plugin-cli`, `ai` or `cli` without a bump publishes
  nothing. `vitest.yml` runs the `plugin-sdk` and `ai` suites on every pull request; the
  `cli` suite runs only in `publish.yml`, after a merge.
- **Doors without a first-party user.** None of the nine first-party bundle manifests
  declares `secrets`. The editor passes no `journal` option to `loadBundle`
  (`editor: apps/canvas/src/main.tsx:1579-1626`), so `host.journal` records nothing there.
- **Present but unused.** `PluginApiNotImplemented` is exported and never thrown. (The
  unused `scripts/assert-dist-tags.mjs` is gone; `tooling/release/assert-dist-tags.mjs` runs
  in `release.yml`.) The `paged-plugin` bin has no test suite of its own; specs in
  `plugin-sdk` run it as a subprocess. The vendored `catalog.json` is not
  in the published `plugin-api`; the `plugin-sdk` build inlines its `propertySchemas` and
  `pathAliases`.
- **Text in this repo that lags the code.**
  - The code under `packages/*/src`, the tests, the CLI's untyped baseline (`"adr": "323"`),
    `packages/plugin-sdk/bin/paged-plugin.mjs`, two scripts and a `contract-guard` step name
    cite the object model as "ADR 323", its proposal number. The record is
    [ADR 329](adr/329-plugins-contribute-a-typed-object-model.md); 323 is page navigation
    and page images. A comment change under `packages/*/src` needs a version bump, so these
    change with the next contract release. Their "ADR 324" citations already name the CLI's
    record.
  - `docs/architecture.md` describes the code at `d90f727` apart from its package list and
    its decision-record citations: its door table counts 27 `BundleHost` members (31 now),
    and it counts 35 spec files in `packages/plugin-sdk/test` (66 now).
  - `DESIGN.md` §4 and `CLAUDE.md` say reserved members throw `PluginApiNotImplemented`,
    and the header of `packages/plugin-sdk/src/harness.ts` says so of edit contexts and
    object types; both doors register.
  - `DESIGN.md` §4.3a and §4.3c describe a wire stamped 0.51; it is 0.71.13 and has every
    operation listed there.
  - `DESIGN.md` §13.4 says the editor serves no font bytes; it answers from the engine
    (`editor: apps/canvas/src/plugins/plugin-asset-source.ts`).
  - `docs/reference/wasm-packaging.md` gives `engine` modules a 64 MiB ceiling in §1 and
    calls the loader `host.loadBundleWasm`.

## Not built

- A second host implementation. `createBundleHost` is the only one: there is no RPC or
  isolate proxy, no code that loads a bundle from a URL, and no signature check
  ([ADR 319](adr/319-trust-line.md)).
- Restriction of `mutate` to the subtree of the active edit context, in this adapter.
- The bake loop. `ObjectTypeBaker` and `BakeContext` are types; nothing registers or calls
  a baker ([ADR 316](adr/316-native-content-and-baking.md)).
- A GPU device door: `capabilities.gpu.realm: "shared"` is rejected. `DESIGN.md` §17.
- `secrets.get` and a host-side fetch, both absent on purpose (`DESIGN.md` §16, §4.6b).
- A packaging step in the CLI: `integrity` stamps checksums and `modules-upload` hosts the
  wasm, but `validate` / `integrity` / `modules-upload` are run by each plugin's own publish
  workflow, not by a `paged-plugin package`.
- A host-side loader for wasm-bindgen modules, and a `wasm.load@1` feature name.
- A release lane other than `canary`: `publish.yml` publishes with `--tag canary` only.
