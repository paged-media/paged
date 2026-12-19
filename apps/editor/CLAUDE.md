# CLAUDE.md

Orientation for Claude sessions in the editor, `apps/editor` in the
monorepo **paged-media/paged** — the frontend for the `paged` IDML engine,
dual-licensed AGPL-3.0-only OR PMEL like the rest of the repository. Terse by design;
read the root `README.md` for the longer picture and
`apps/canvas/README.md` for canvas-app internals.

## What this is

Public, **dual-licensed AGPL-3.0-only OR PMEL** (And The Next GmbH). The editor
is a networked app, so the open side is **AGPL** (§13 network copyleft).
The engine is under the same terms since the monorepo relicense (ADR
PM-0001; it was MPL-2.0 OR PMEL before). (The editor was proprietary and private
until 2026-06-22, when it was opened; it joined the monorepo on 2026-10-18.)

- **License headers apply to every source file** (AGPL Exhibit-style notice
  - PMEL, pointing at LICENSE.md). New source files carry it — copy it
    verbatim from the top of any existing source file, or see `CONTRIBUTING.md`.
- The editor consumes the engine **across a package boundary** — the
  engine's wasm workspace packages (see below) — **never** a Rust path
  dependency, and never reaches into core's source tree.

## Workspace layout (Bun)

`apps/*` + `packages/*`, members of the repository's root Bun workspace
(`/package.json` `workspaces`, one `/bun.lock`). React 19 + Vite + TS +
Tailwind.

- `apps/canvas` (`paged-canvas`) — the editor app. React shell →
  Web Worker → engine wasm on `OffscreenCanvas` (Vello/WebGPU, `vello_cpu`
  CPU fallback — one rendering model on both). Owns `src/panels/*`, the REPL (`src/repl/`), the
  script editor, and the Playwright suite (`tests/`).
- `apps/devtools` (`paged-devtools`) — standalone scene-graph
  inspector over the engine's introspection wasm (`@paged-media/canvas-wasm/introspect`,
  from the workspace).
- `packages/client` (`@paged-media/client`) — **the only wasm/engine
  boundary.** `CanvasClient`, tsify wire types (`protocol.ts`), SAB
  primitives (`sab/camera`, `sab/gesture`). No React, no DOM beyond
  Worker + SAB.
- `packages/catalog` (`@paged-media/catalog`) — declarative
  command/panel catalog (bindings + composition nodes). Deps: client.
- `packages/shell` (`@paged-media/shell`) — editor shell: state
  contexts, registries, the workspace layout, overlays, command
  palette, `PagedShell`. Deps: client + catalog + ui, and the type-only
  `plugin-api`: its registry types extend the contract's contribution
  types instead of copying them (ADR 226).
- `packages/ui` (`@paged-media/ui`) — input primitives, the icon
  registry, the scrub gesture and the engine client's React context.
  Deps: client. Never the shell (the `bunfig.toml` boundary (e)): what
  both need lives here, and the shell hands down what only it has (its
  Escape arbiter, through `GestureEscapeProvider`).

Consumer→producer: `canvas → shell → catalog → client → [wasm]`;
`shell → ui → client`.

## Hard rules

### Workers must DEEP-IMPORT primitives — never the shell barrel

A web worker that imports through the `@paged-media/shell` barrel
**hangs at startup**: the barrel pulls in React, which a worker has no
business loading. This was a real bug. In worker code, import SAB /
protocol / primitive symbols directly from `@paged-media/client` (its
barrel is React-free by lint), or deep-import the specific module —
**never** route worker imports through `@paged-media/shell`.

### wasm / SDK boundary (workspace packages)

The engine's wasm packages are **workspace packages** of the root Bun
workspace: `packages/client` and `apps/canvas` depend on
`@paged-media/canvas-wasm`, `packages/repository` on its `./repo` entry and
`apps/devtools` on its `./introspect` entry, all through `workspace:*`
(`engine/core/packages/canvas-wasm`, engine/core ADR 185, PM-0008). Their generated files
(the glue, the `.d.ts`, the wasm) are gitignored and built from the engine
in the same checkout: `moon run core:wasm-pkg`, or
`bash engine/core/scripts/build-wasm-packages.sh --workspace`
(wasm-bindgen-cli at the Cargo.lock version and binaryen;
`tooling/bootstrap.sh` checks both). CI restores them with
`.github/actions/engine-wasm`. Locally, `moon run core:wasm-dev` builds canvas + repo
unoptimised in a fraction of the time, and `tooling/dev/shared-wasm.sh use`
copies a stored build of the same engine sources
(`docs/development/rust-builds.md`, "Fast local wasm builds").

- **Version convention**: the packages are versioned
  `0.<protocol>.0-dev`, with the protocol taken from
  `crates/paged-canvas/src/channel.rs`; `protocol.ts` READS
  `PROTOCOL_VERSION` from the package version's minor (no hand-kept copy).
  The worker handshake still refuses a wasm whose own protocol differs
  (`protocolMismatch`, fatal).
- **Engine changes** reach the editor in the same commit: change the
  engine, rebuild the packages, and the editor typechecks and runs against
  them. A protocol bump moves the package versions
  (`node engine/core/scripts/check-wasm-package-versions.mjs --write`)
  and `bun.lock`.
- **Plugin bundles** (`@paged-media/draw`, `image`, `sheet`, `data`,
  `web`, `doc`, `slide`, `pdf`, `publish`) and the contract
  (`plugin-api`, `plugin-sdk`) are workspace packages too, consumed from
  source. An edit under either contract package's `src/` bumps
  plugin-sdk's version, and plugin-api's moves with it to the same value
  (PM-0008, amendment 3: plugin-sdk is the one public package, with the
  contract as its `./api`). A bundle whose engine wasm is a build output (doc, slide, sheet,
  data, web) needs its module's `scripts/build-wasm.sh` before the app boots.
- The wasm asset loads in vite via explicit `?url` imports passed to
  the loader's `default({ module_or_path })` — don't revert to the
  bare loader default (it resolves relative to node_modules and
  breaks worker chunks).

### The React Compiler compiles everything (ADR 229)

The app, its packages and every module bundle ship compiled
(`tooling/js/react-compiler.mjs`). The compiler memoizes what a
component computes on the values it READS and treats them as immutable,
so:

- **Read a mutable source during render through a view.** A registry
  (`useRegistryView(registries.menus).list()`), a store, a session or a
  host surface (`useLive(source, subscribeOf)` from
  `@paged-media/react-live`), or a `useSyncExternalStore` snapshot.
  Never `registry.list()` on the registry object, a module variable, or
  a value beside a version counter that only triggers the render.
- **Name a component** with a declaration or a `const`: the compiler
  cannot see `return function Panel()`.
- **Write a "latest value" ref in a layout effect**, not during render
  (`useLayoutEffect(() => { ref.current = value; })`); a ref written in
  render keeps the whole component uncompiled. Inside a `try`, no
  `finally` and no conditional or `??`: move the work to a function
  that returns its outcome, or use a promise chain.
- **No new `useMemo` / `useCallback`.** The compiler memoizes compiled
  components with the dependencies it can prove. Keep one only where
  identity is the point (an effect dependency it stabilises, a value a
  caller or a context consumer compares, a component the compiler does
  not compile yet) and say so on the line above:
  `// eslint-disable-next-line no-restricted-syntax -- <reason>`
  (`bun lint` fails on one without it).
- `bun run test:dom:compiled` (canvas, shell) runs the DOM lane on
  compiled code; CI does too. Fixing a bailout, or adding a component,
  updates `compiler-coverage.json`:
  `bun tooling/js/react-compiler-coverage.mjs --write`.

### `paged.*` scripting global

The engine's `paged-script` crate registers a global `paged.*`
(`paged.set`, `paged.frame`, `paged.inspect`, …), evaluated inside the
worker's embedded **Boa** engine. Every script write lands as a
`Mutation` on the same Operation channel as gestures and panels, so
edits are undoable. The script-editor panel
(`apps/canvas/src/panels/automation/script-editor.tsx`) and
`tests/script-editor.spec.ts` drive it end-to-end.

## Tests

Playwright lives in `apps/canvas/tests/`: per-panel behaviour specs +
an end-to-end **fidelity** suite (per-page PNG diff, ΔE2000/SSIM,
against InDesign reference PDFs).

```bash
cd apps/canvas                  # after `bun install` and `moon run core:wasm-pkg`
                                # (the engine wasm is built from the tree)
bun run test:fidelity              # full gate
BACKEND=gpu bun run test:fidelity  # WebGPU/Vello path (headed; CPU fallback)
```

The Vite dev server (spawned/reused by Playwright) sets the COOP/COEP
headers `SharedArrayBuffer` needs.

## Design system (Direct Layout)

The visual + UX source of truth is the **`paged-media/brand`** repo
(a local design-source checkout): tokens (`colors_and_type.css`),
content rules (sentence case, **no emoji**), the clean-room icon
system, and the editor's UI kit (`ui_kits/editor/`). The Direct Layout
brief (`docs/design/direct-layout/`, ADRs 1247 and 1248) is the
normative target and amends it where they differ. In this repo:

- **Tokens** live in `packages/shell/src/styles/theme.css` — the
  `--paged-*` shadcn channels plus resolved layers (`--chrome-*`,
  `--status-*`, `--overlay-*`, `--pg-*`, rhythm/motion). Never
  hardcode hexes in chrome/panels; swatch/ink CONTENT colours stay
  literal by design. The theme is **System** for a new user (it
  follows `prefers-color-scheme`); a saved Light or Dark is kept
  (`state/theme-context.tsx`, `paged.theme`; ADR 1248 DL-D4).
- **Direct Layout roles** (ADR 1248 DL-D1, ADR 210 amendment of
  2026-12-17): `--pg-dock-bed`, `--pg-frame`, `--pg-panel`, `--pg-panel-header`,
  `--pg-bar`, `--pg-text-primary`/`-secondary`, `--pg-field`,
  `--pg-field-outline`, `--pg-group-perimeter`, `--pg-focus`/`--pg-link`,
  `--pg-selected-ref`(`-fg`), `--pg-tool-active`(`-fg`),
  `--pg-warning-*`, `--pg-success-*`, `--shadow-contact`/`-floating`.
  The interface accent is their **blue**: the focus ring, links, the
  primary action, the selection in the chrome and the active tool. The
  brand violet is for brand marks only. `docs/theme-tokens.json` (the
  public `setTheme` contract) takes additions only.
- **SVG overlays** author `stroke="var(--overlay-*)"` attributes;
  presentation attributes can't resolve `var()`, so globals.css
  re-applies each token through attribute-selector rules
  (`overlay-tokens.spec.ts` guards this). Selection = magenta,
  guides = violet — the DTP cues.
- **Fonts**: IBM Plex Sans/Mono self-hosted via fontsource;
  Newsreader Semibold for the `Paged.` wordmark (`.pg-wordmark`).
  **Values** (a number in a field, a measure, a count, a readout) are
  Plex Sans with **tabular figures**: `--font-value` with
  `font-variant-numeric: tabular-nums`, or the `.pg-value` class (ADR 1248
  DL-D3; the old "mono tabular values" rule is withdrawn). Plex Mono
  (`--font-mono`) is for code: scripts, the REPL, the journal, paths,
  XML. Plex Sans falls back to a metric-matched Arial
  (`"IBM Plex Sans Fallback"`, globals.css).
- **Density**: Standard (stored `professional`) is the brief's reference
  geometry — header 48, bar 76, control 32, panel header 38, radii 4/5,
  dock gutter 6, inset 12, gap 8, pair gap 10 (`--density-*`,
  `--chrome-*-h`); Compact and Comfortable are × 7/8 and × 9/8 (ADR 1209,
  amendment of 2026-12-17).
- **Icons**: three registries (`tool-`/`panel-`/`ui-*`) in
  `packages/ui/src/icons/` (the shell re-exports them) — 24×24 line SVG, currentColor,
  1.5–1.9 stroke. Author new glyphs to those rules; never emoji or
  third-party sets. The `ui-*` registry spreads in `ui-glyphs-actions.tsx`
  and `ui-glyphs-grammar.tsx` (the brief's §04 object grammar: frame,
  shape, content, caret, text selection, frame/content paint,
  linked/embedded, overset/missing link, parent page/instance, the
  tool-family corner triangle, the ↗ detail arrow). `catalogue-icons.ts`
  maps every icon name of the Direct Layout catalogue to a glyph id; a
  study resolves its icon there (`catalogueIcon`), and
  `test/icons/catalogue-icons.test.ts` fails on an unmapped name.
- **The workspace** (ADR 1251): `layout/direct/DirectBody.tsx` is the one
  body: header, document row, control bar, tool rail, two docks of
  grouped tabs, shelf. The arrangement is layout model v2
  (`paged.layout.v2`), per workspace. The bar's controls are
  contributions per layout context (`apps/canvas/src/control-bar/`,
  ADR 1254); a surface never draws its own bar.
- **Workflow modes**: six, registered through `registries/mode.ts`
  (`apps/canvas/src/app/cockpit-modes.ts`); a mode names the panels its
  workspace opens with (`slots`). A product
  surface without engine support is omitted in production, never
  fake-interactive: a stub (`ComingSoon` in `components/cockpit/kit.tsx`)
  is marked `unbacked` and registered in development builds only
  (ADR 207, amendment of 2026-12-17; ADR 1248, DL-D6).

## Conventions

- **Don't loosen fidelity thresholds to hide a regression.** Thresholds
  (`corpus/config/canvas-fidelity-thresholds.json`) are sized to
  measurements + headroom. Fix the regression; tighten after, never
  before.
- **`bun fmt` formats everything; CI checks it.** Run
  `tooling/js/fmt.sh` (or let the pre-commit hook format what you stage);
  `/.prettierignore` lists what it leaves alone, with the reasons.
- **Comments earn their place** — narrate the WHY for a non-obvious
  IDML/wasm/SAB constraint or a worked-around upstream bug; otherwise
  let the code speak.
