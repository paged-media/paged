# ADR PM-0013 — A fourth public package: `@paged-media/editor`

- **Status:** Accepted 2026-10-23; amended 2026-11-02 (amendments 4 and 5: the `dist/` budget is 73 MiB)
  and 2026-11-08 (amendment 6: 74.25 MiB) and 2026-11-11 (amendment 7: 74.6 MiB) and 2026-11-14
  (amendment 8: 75.25 MiB; amendment 9: 100 MiB, the owner's decision) and 2026-12-18 (amendment 10:
  `./iframe` 22 KiB).
- **Amends:** [PM-0008](PM-0008-npm-packages-and-release.md) (three public packages since its
  amendment 3; four from here).
- **Scope:** `apps/editor/packages/editor`, `tooling/release/*`, `.github/workflows/release.yml`
  (the `npm` job), `.github/workflows/editor-tests.yml` (the package's build check),
  `engine/core/scripts/check-wasm-package-versions.mjs`.

## Context

The editor can be embedded: `createEditor(element, config)` mounts it into any element and
resolves to a handle (`apps/canvas/src/embed`, editor ADRs 277–279), and `connectEditor(iframe,
config)` drives one in a frame. Both exist only inside the editor application, which is a Vite
app over private workspace packages consumed as source: the shell, the client, the UI, the
tools, the catalog, the module bundles, the shared packages. Nothing a host can install carries
them. PM-0008 keeps every one of those packages private and forbids a public package to depend on
a private one, and its release scripts named exactly three public packages.

The engine is already on npm as `@paged-media/paged` (its wasm is 28 MiB). The editor runs it in a
worker, and it is useless without it.

## Decision

1. **`@paged-media/editor` is a fourth public package**, built from `apps/editor/packages/editor`,
   under `AGPL-3.0-only OR LicenseRef-PMEL` like the others.

   | Entry | What it is |
   |---|---|
   | `.` | `createEditor`, `mountEditor` and every public type. Small: the editor loads on the first call. |
   | `./iframe` | `connectEditor` and `BRIDGED_METHODS`: the host side of the frame bridge, no React, no engine. |
   | `./presets` | `PRESETS`, the preset profiles as data, for host-side tooling. |
   | `./style.css` | the editor's stylesheet, imported by the host. |
   | `./feature-ids.json`, `./theme-tokens.json` | the feature ids a profile names and the design tokens `setTheme` takes. |

2. **The package is a build target over the editor's sources, not a copy.** The embedding API stays
   in `apps/canvas/src/embed`; the package's build (`vite.config.lib.ts`) compiles it, with every
   private package it reaches **bundled**: the shell, UI, client, tools and catalog, the module
   bundles and the shared packages, and plugin-sdk, which hosts the bundles inside the editor (a
   copy the editor owns; no extension crosses this package's boundary). The React Compiler
   compiles the bundled code as it does the app's (`tooling/js/react-compiler.mjs`).

3. **The engine is a dependency, not a copy.** `@paged-media/editor` depends on
   `@paged-media/paged` at exactly its own version, so npm carries one copy of the engine and one
   version to keep in step. The worker bundles the engine's wasm-bindgen glue (generated with the
   wasm, so the two must match, which the exact version guarantees) and is told the wasm's URL in
   its first message (`worker.ts`, `engineWasm`). The package entry names it as
   `new URL("../../paged/paged_canvas_wasm_bg.wasm", import.meta.url)`: the dependency beside the
   package, where npm's flat tree and the isolated stores of pnpm and Bun all put it. A host's
   bundler copies it from there; `engineWasm` or `assetBase` overrides it.

4. **React and react-dom are peer dependencies, `>=19.3`**, as for extensions (PM-0008,
   amendment 2): the editor renders with the host's React.

5. **Files are found relative to the module that names them.** The build is an application build
   with script entries, not Vite's library mode, which inlines every asset as base64. Its output
   writes every file reference as `new URL("./file", import.meta.url)` and every worker as
   `new Worker(new URL("./file", import.meta.url), { type: "module" })`, the forms bundlers read,
   so a host that bundles the package (Vite, webpack 5, Rollup with an asset plugin) copies the
   chunks, workers, module wasm and fonts into its own output, and a host that serves the package
   as it is finds them beside the modules. `assetBase`, a URL where the host serves a copy of
   `dist/`, overrides the engine's wasm, the default faces, paged.data's `bin/` and the locales,
   for hosts whose bundler does not copy files.

6. **paged.data's engines are hosted, not shipped.** The data engine and DuckDB (36 MiB) come from
   the module host through the module door (editor ADRs 220 and 223), and only when a profile
   activates paged.data. The package ships the bundle's JavaScript, DuckDB's worker and its
   extensions in `dist/bin/`, found beside the data chunk or under `assetBase`. The release hosts
   the two engines (`scripts/host-modules.mjs`) before it publishes the package that names them.
   Every other bundle's wasm ships in `dist/assets/`: it is small enough, and a host without the
   module host still works.

7. **The public types are written out.** `src/types.ts` is the whole contract, and the published
   declarations import nothing but it and `@paged-media/paged`'s wire types, so no private package
   name reaches a host's type checker. `test/conformance.ts` checks at typecheck that the
   implementation's handle, config, events, presets and bridge fit those types, so the two cannot
   drift silently.

8. **The version is held to the protocol** like the engine's: `0.<protocol>.0-dev` in the tree
   (`check-wasm-package-versions.mjs`), the tag's version at release (`stage.mjs`).

9. **What stays private:** every package the editor bundles, the editor application itself
   (`paged-canvas`), and the local library (the repository wasm and its worker are left out of the
   package: an embedded editor runs with `library: false`).

## Release

`stage.mjs` packs four packages (the editor after `paged`, which it depends on), and
`verify-tarballs.mjs` checks the editor's tarball: dependencies exactly `@paged-media/paged` at the
release version, React a peer, and the package's own `scripts/check-dist.mjs` over the packed
`dist/` (no private `@paged-media/*` import, every named file present, workers in the bundler
form, no engine wasm, no paged.data engine, no source map, no path of the build machine, and the
size budget: 73 MiB for `dist/` (amendment 5), 16 KiB for the `.` entry, and for `./iframe` with what it
imports 16 KiB, 22 KiB since amendment 10). `consumer-test.sh` installs it with React in clean projects under npm and Bun,
imports `.` and `./iframe`, finds the engine's wasm where the package points, type-checks an
embedder under `nodenext` and `bundler` with TypeScript 7 and 5.9, and builds a host page with
Vite that must carry the engine's wasm from `@paged-media/paged`, the faces, the stylesheet and
the workers. `release.yml` builds the module wasm the editor compiles, builds the package, hosts
paged.data's engines, and publishes four packages. `editor-tests.yml` builds the package and runs
the same check on every change to the editor.

At `0.75.0-rc.1` (2026-10-23) the tarball was 17.5 MiB packed, 51.6 MiB unpacked, 758 files; the
largest are the module wasm (web 9.1 MB, doc 6.8 MB, pdfium 5.2 MB, image 3.5 MB, sheet 2.7 MB,
slide 1.7 MB).

## The first publish

npm takes a Trusted Publisher entry only for a package that exists, so the release that first
carries `@paged-media/editor` publishes it with a token, as PM-0008's amendment 3 did for `paged`
and `viewer` ([the runbook](../development/npm-release-runbook.md), step 1a): the owner sets a
short-lived granular `NPM_TOKEN` (read and write on `@paged-media`), cuts the tag, and once the
package is on npm registers its Trusted Publisher on npmjs.com (organization `paged-media`,
repository `paged`, workflow `release.yml`, no environment), then deletes the secret and revokes
the token. The three existing packages keep publishing through OIDC in that run.

## Consequences

- A host embeds the editor with `npm i @paged-media/editor react react-dom`, an import of
  `style.css`, and a cross-origin isolated page (COOP `same-origin`, COEP `credentialless` or
  `require-corp`: the engine shares memory with its worker). A host that cannot isolate its page
  uses `./iframe`.
- A change to the embedding API changes `src/types.ts` in the same commit, or the editor's
  typecheck fails.
- The release now builds the module wasm and needs the module host's credentials in its `npm` job.
- A layout that does not put `@paged-media/paged` beside the package (npm nesting it under a
  conflicting version, Yarn Plug'n'Play) needs `engineWasm` or `assetBase`; `consumer-test.sh`
  checks the npm and Bun layouts.

## Amendment (2026-10-24): one data engine

paged.data's engine is one wasm (data ADR 561, [PM-0015](PM-0015-data-and-actions-are-platform-layers.md)):
there is no DuckDB, no worker and no extension directory in `dist/bin/`. The data engine is
still hosted, as item 6 says.

## Amendment 2 (2026-10-24): no degraded mode, and ids leave through a deprecation window

Two of the composable editor's open questions were decided on 2026-10-24
([concept §12](../../apps/editor/docs/composable-editor.md), items 1 and 2). Both are promises of
this package to its hosts.

### No degraded mode without cross-origin isolation

`createEditor` and `mountEditor` on a page that is not cross-origin isolated
(`crossOriginIsolated !== true`) load nothing, mount nothing and reject with an `EditorError`
whose `code` is `notCrossOriginIsolated`. Its message names both ways out: the page's own headers
(COOP `same-origin`, COEP `credentialless` or `require-corp`), and the iframe path
(`connectEditor` from `./iframe`, the editor's `embed.html` on its own deployment, which sends its
own headers; the host page sends COOP `same-origin` and COEP `credentialless`, which asks nothing
of the page's other resources, and the iframe allows `cross-origin-isolated`). `connectEditor`
rejects with the same code when the frame cannot be isolated. There is no single-threaded
fallback: the engine shares memory with its worker. `isEditorError(value)` tells the error apart
structurally, so it holds for one that crossed a frame. The check is in the editor
(`apps/canvas/src/embed/errors.ts`), and the package's entry runs it before it loads the editor.

### Ids leave through a deprecation window

`feature-ids.json` is the public list of the ids a profile and `handle.features` name (commands,
panels, tools, menus, keybindings, chrome). An id leaves it only through a deprecation:

1. **An alias for a window.** `apps/editor/apps/canvas/deprecated-ids.json` lists each old id with
   its replacement (or null when nothing replaces it), the release that deprecated it
   (`deprecatedIn`) and the first release without the alias (`removeIn`), at least two minor
   releases later. The package's `feature-ids.json` mirrors the list as `deprecated`.
2. **An old id keeps working.** The editor reads an old id in a host's profile (its feature
   switches, panels, regions and region edits, and its modes' slots) and in `handle.features` as
   its replacement; one with no replacement is ignored. It reports each old id once per editor:
   a console warning and an `idDeprecated` event on the handle, delivered to every listener, also
   for ids met before it subscribed.
3. **A guard holds it.** `apps/editor/scripts/feature-ids.mjs` treats the committed
   `feature-ids.json` as the ledger. Writing or checking it fails when an id disappears without a
   deprecation entry; when an entry is removed before its window ends; when an entry outlives its
   window (the tree's version, `0.<protocol>.0-dev`, names the release it builds, and that
   release is `removeIn` or later: the alias goes in the release `removeIn` names, no later);
   and when an old id is still live, a replacement is not, or a window is shorter than two minor
   releases. The release runs the same check against the tag's version
   (`--check --release <version>`).
4. **The release notes list them.** `bun apps/editor/scripts/feature-ids.mjs --release-notes`
   prints the deprecations as a Markdown table; a release's notes carry it, with the aliases that
   release removes ([the runbook](../development/npm-release-runbook.md)). The package README says
   where a host finds them.

Presets are the editor's own and never name an old id (`profile-presets-guard.mjs`).

Amended 2026-12-18: the menu ids have their own file, `apps/editor/apps/canvas/deprecated-menu-ids.json`
(the Direct Layout menus moved some five hundred rows, each an alias). Only a host names a menu id,
so `createEditor` loads that file before it mounts the editor and the page entry does not load it;
the other ids (panels, regions, commands) stay in `deprecated-ids.json` and load with the page,
because a saved layout needs its panel renames before the first render. `feature-ids.mjs` checks
both files as one list, and files a menu id only in the menu file.

Amended 2026-12-19: the window counts releases a host could install. The protocol, and with it the
tree's version, can move several times between two releases: 0.91 and 0.92 were never published, so
an alias kept "from 0.91 to 0.93" would have left in the very release that first carried it. An
entry's `deprecatedIn` is the next release, and it moves with `removeIn` when the tree passes that
number unpublished. The entries written for 0.91 and 0.92 are 0.93.0 to 0.95.0.

## Amendment 3 (2026-10-28): a 72 MiB budget for `dist/`

The budget for `dist/` goes from 64 to 72 MiB. Two features of 2026-10-28 grew the module wasm the
package carries: placing a PDF or Illustrator page as native vectors brings the engine's PDF
interpreter into the PDF bundle (3.75 MB, from 0.56; publish ADR 658), and slide's output work
brings MP4 export (5.5 MB, from 3.1; slide ADR 720). `dist/` measured 65.0 MiB. The budget catches
an accidental gain, so it sits about a tenth above what the package measures; a feature that
passes it raises it here, with its size. The entry budgets stay at 16 KiB.

## Amendment 4 (2026-11-02): a 72.25 MiB budget for `dist/`

The budget for `dist/` goes from 72 to 72.25 MiB (75,759,616 bytes, from 75,497,472). The engine now
carries the theme model (engine ADR 1056: the theme operations, the `theme` collection, swatches that
follow a slot) and the colour-arithmetic crate it resolves them with, in every module's wasm that links
the engine; `dist/` measured 75,509,437 bytes, 11,965 over. The margin is the next slice's headroom (font
references on styles, doc and sheet lowering). The precedent is the app-wide wasm budget, which moved to
140 MB for the ML worker's runtime. The entry budgets stay at 16 KiB.

## Amendment 5 (2026-11-02): a 73 MiB budget for `dist/`

The budget for `dist/` goes from 72.25 to 73 MiB (76,546,048 bytes, from 75,759,616), on the owner's
decision to give the following slices room instead of amending it each time: font references on styles,
doc and sheet lowering onto the theme model, and the PDF annotation reader. Amendment 4's reasons stand;
the entry budgets stay at 16 KiB.

## Amendment 6 (2026-11-08): a 74.25 MiB budget for `dist/`

The budget for `dist/` goes from 73 to 74.25 MiB (77,856,768 bytes, from 76,546,048), together with
the doc wasm's ceiling (doc ADR 627, amendment: 9 MiB, from 8 MiB), on the owner's decision of
2026-11-08 to make room in the one doc wasm for charts and SmartArt instead of a second artifact.
Word's charts (doc ADR 628) and SmartArt with every Annex D preset (doc ADR 629, which links
`dml-geom`'s 526 KB of preset definitions) grow `docx_js_bg.wasm` from 8,379,940 to 9,117,827 bytes
(CI's `doc / rust` builds; 8,533,653 with charts alone). CI's check-dist measured `dist/` at 72.6 MiB
on main before them and 77,460,009 bytes (73.9 MiB) with them on main of the same afternoon, which
had grown on its own as well. The new budget keeps a margin of about 0.35 MiB, as amendment 4 kept
about a quarter. The entry budgets stay at 16 KiB.

## Amendment 7 (2026-11-11): a 74.6 MiB budget for `dist/`

The budget for `dist/` goes from 74.25 to 74.6 MiB (78,223,769 bytes, from 77,856,768). Engine ADR
1037's amendment of 2026-11-11 makes the image filter stack one evaluator (`paged-image-adjust`) that
paged.sheet's in-frame grid and paged.image's `actions@1` `adjust` run in their own wasm, so a picture
correction is the same operation in every module: `sheet_js_bg.wasm` grows from 5,294,828 to 5,408,042
bytes and `image_js_bg.wasm` from 9,172,336 to 9,263,276 (CI's builds); with DrawingML's picture
write-back in the doc and slide wasm, CI's check-dist measured `dist/` at 74.4 MiB against 74.1 MiB on
main of the same day. The new budget keeps a margin of about 0.2 MiB. Taken by the consolidation track
that made the change and recorded for the owner's confirmation; reverting it means dropping the
evaluator from the sheet and image wasm. The entry budgets stay at 16 KiB.

## Amendment 8 (2026-11-14): a 75.25 MiB budget for `dist/`

The budget for `dist/` goes from 74.6 to 75.25 MiB (78,905,344 bytes, from 78,223,769). The growth is
the editor's own code: the interaction programme (the interaction contract's coordinator, Escape
arbiter, cursor controller and adapters; the workspace, camera and navigation history; the save
states, recovery, drop intent, import report, new-document dialog and guided export; the numeric
field and the inspector; the edit contexts and module UX; accessibility, touch and pen; and Phase 3:
X-Ray, the typography debugger, design constraints, actions, layout variants, the assistant's
proposals, checkpoints, the publication contract and the shared verbs) added about 44,500 lines to
the editor's sources between main of 2026-11-13 morning and of 2026-11-14 afternoon, and no
dependency. CI's check-dist measured `dist/` at 73.3 MiB on main of 2026-11-13 (ca8774c6e, the last
green run) and at 78,393,443 bytes (74.8 MiB) on main of 2026-11-14 (bb18f87fd); the difference is
JavaScript and CSS, by chunk: `presets` +720 KB, `embed` +585 KB, `src` +166 KB, `style.css` +10 KB,
`library-worker` +10 KB, `worker` +6 KB. The module wasm did not change. A local build of main of
the evening adds about 26 KB more. The new budget keeps a margin of about 0.45 MiB for the
programme's last landings before its final CI pass. Recorded for the owner's confirmation; reverting
it means taking that code out of the package or splitting it from the first load. The entry budgets
stay at 16 KiB.

## Amendment 9 (2026-11-14): a 100 MiB budget for `dist/`

The owner decided the budget for `dist/`: 100 MiB (104,857,600 bytes, from 78,905,344). This
confirms amendments 7 and 8, which were recorded for the owner's confirmation, and ends the step by
step raises: with every built-in module shipping in the package (each with its wasm) and the
interaction programme's code in the editor, a budget a few hundred KiB above the last build failed
CI at each feature landing without saying anything a reviewer did not already know. At 100 MiB the
check still catches a real regression (a duplicated wasm, a source map or an unminified chunk in the
package, a dependency pulled in whole), and growth past it is again a decision recorded here. The
entry budgets stay at 16 KiB.

## Amendment 10 (2026-12-18): a 22 KiB budget for `./iframe`

The budget for `./iframe` with what it imports goes from 16 to 22 KiB (22,528 bytes, from 16,384).
The bridge grew with the embedded jobs of editor ADR 1253: tagged replies, checked bridge messages,
the bridge's diagnostics and error codes, and host-provided settings (`connect.ts`, `protocol.ts`,
`diagnostics.ts` and `errors.ts` under `apps/canvas/src/embed`, about 470 lines). CI's check-dist
measured it at 20,156 bytes; the package is not minified (the host's bundler minifies), so that is
source size, comments included. It still imports no React and no engine, which check-dist keeps
checking. The budget sits about a tenth above the measurement, as amendment 3 set for `dist/`.
Recorded for the owner's confirmation; reverting it means taking the job messages out of the
bridge or splitting them from its first load. The `.` entry stays at 16 KiB.

## Amendment 11 (2026-12-30): the package in a page that is not ours

The first check of the built package in a plain host page showed what no test of the sources can: the
page's button and input rules restyled the editor, classes such as `hidden` reached the page's own
elements, every mount asked the host's origin for an assistant and a model host, and a second mount
into the same element silently took the first one's place. Decided:

- **The stylesheet is scoped at build time.** `scripts/scope-styles.mjs`, the last PostCSS step of
  the library build, puts every rule under `[data-paged-editor]`, prefixes keyframes with `pg-`, and
  opens with a guard: the root starts from the initial values and every element in it from the
  browser's own, so a page's rules for element names stop at the editor. One attribute is added to
  every selector, so the rules keep their order among themselves. `check-dist` fails on a selector
  outside the scope. What still arrives is a page's `!important`, and only the frame
  (`connectEditor`) separates completely; the documentation says so. A shadow root was not taken:
  `@font-face` rules and view transitions belong to the document. The editor's own app is
  built without the step.
- **The host names the services its origin offers.** `services: { assistant, models }`, both off when
  absent. An embed asks for neither by itself, and an assistant counts as there only when its proxy
  answers as one, not when a site answers 404. The editor's own app keeps both on.
- **One editor per element.** A later mount into the same element replaces the earlier one, which
  rejects with `replaced` and ends its engine (React's StrictMode runs every effect twice).
- **The built package has a browser test** (`bun run test:page`, `e2e/`): installed as npm unpacks it,
  bundled by Vite into a plain page and driven in Chrome, with foreign styles both ways, self-hosted
  files, a page without the isolation headers, a small box in a long page, two editors, and one whole
  order. `editor-tests.yml` runs it after the build.
- **The README's samples are type-checked** against the published types with every `typecheck`
  (`scripts/readme-samples.mjs`): four of them had an outdated `submit`.
