# CLAUDE.md

Orientation for Claude sessions in **`platform/extensions`** of the monorepo
`paged-media/paged` (the `paged-media/sdk` repository until 2026-10-18) — the
plugin contract + tooling. Public; dual-licensed AGPL-3.0-only OR PMEL,
like the rest of the repository (ADR PM-0001; it was MPL-2.0 OR PMEL before).

## What this is

Two packages of the repository's root Bun workspace (see README for the tier
table): `packages/plugin-api` (the contract, **type-only**, private) and
`packages/plugin-sdk` (public: the runtime — in-process `BundleHost` adapter,
loader, gesture kit, object registry, headless host; `bin/paged-plugin.mjs`, the
zero-dep ESM manifest CLI with no build step, which was `packages/plugin-cli`,
PM-0008; and the contract itself as the type-only `./api` entry, which its
build inlines from plugin-api, PM-0008 amendment 3). The first-party `@paged-media/cli` (bin `paged-node`, ADR 324) and
`@paged-media/ai` (ADR 325) lived here until wave C; they are `apps/cli` and
`platform/shared/ai` now, outside the community-facing tree; their ADRs stay
in `docs/adr`. **`DESIGN.md` is the deliberation record** — when code and
DESIGN.md disagree, fix one of them in the same change. Decision records
are in `docs/adr/`; the object model is ADR 329, though the code still
cites its proposal number, "ADR 323".

## Hard rules

- **One public version: plugin-sdk's.** Any edit under
  `packages/plugin-api/src` or `packages/plugin-sdk/src`, comments included,
  bumps plugin-sdk's version, and plugin-api's private version moves to the
  same value (`scripts/assert-contract-bumped.mjs`, the `extensions /
contract-guard` workflow). Check origin/main right before bumping and take
  the next free canary. The same change raises `API_VERSION` in
  `plugin-sdk/src/version.ts` (`0.<generation>.<revision>`: the revision with
  every change, the generation with a breaking one; ADR 304, amendment
  2026-11-28). The guard checks that too.
- **The published plugin-sdk depends on nothing private.** Its `./api` is
  plugin-api's declarations, copied in by `scripts/inline-api.mjs`; the build
  fails if any file in `dist/` still imports `@paged-media/plugin-api`.

- **`plugin-api` is type-only.** Every export is `export type`. A value
  export would drag host code (React, the wasm loader) into bundle module
  graphs and break host-free unit testing in plugin repos. Values reach
  bundles via `BundleHost` at activation.
- **No speculative surface.** A type joins the façade when a real bundle
  (paged.draw first) needs it. Gaps are recorded in
  the cross-repo RFI (the internal gap register), not pre-emptively "fixed" here.
- **This package OWNS its types (since the M1.1(a) vendoring pass,
  2026-06-06):** hand-written editor-contract shapes in
  `plugin-api/src/editor.ts` (handles NARROW, contributions 1:1) and
  the engine wire types VENDORED in `src/wire.d.ts` — synced from the
  **published `@paged-media/canvas-wasm` `.d.ts`** (Decision B,
  repointed 2026-06-07) via `scripts/sync-wire.mjs`. The script resolves
  that package from `apps/editor/packages/client` (the workspace's
  `canvas-wasm`; or
  `--source <path>` / `PAGED_CANVAS_WASM_FROM`), and EXITS NONZERO if
  neither resolves — no warn-skip. `wire.d.ts` carries a
  `// Synced from @paged-media/canvas-wasm@<version>` stamp; `--check`
  (a hard gate in CI: `extensions-vitest.yml` and `release.yml`) fails on content drift OR a
  stale stamp. The EDITOR asserts compat through its dev link
  (`apps/canvas/src/plugins/plugin-api-compat.ts`) — widen a handle type only
  with API review. Its shell extends the contribution types instead of
  copying them (editor ADR 226), so an editor-only field never needs to
  enter this package.
- **Naming:** the plugin runtime is `@paged-media/plugin-sdk`. The
  engine's WebGPU `ViewerSession` was `@paged-media/sdk` (deprecated) and
  is now `@paged-media/viewer/session` (PM-0008); neither is claimed
  here.
- **CLI stays dependency-free.** `paged-plugin.mjs` hand-mirrors
  `manifest.schema.json`; change them together.
- **The host adapter lives HERE, not in the editor.**
  `plugin-sdk/src/host-impl.ts` implements `BundleHost` as a pure
  function over `() => PagedEditor`; the editor's only job is one
  `loadBundle()` call per bundle. The isolate migration is a second
  implementation of the same interface (RPC proxy), never an editor
  refactor. Keep `HOST_FEATURES` in sync with what's actually
  implemented — `supports()` answers from it.
- **Reserved members throw `PluginApiNotImplemented`** with a pointer —
  visible seams, never fake-interactive (the brand honesty rule applied
  to API design).
- **React is optional at RUNTIME, and so is the top-level await that
  would resolve it.** `plugin-sdk/src/react-optional.ts` is the ONE
  place that touches React: a NON-awaited module-scope `import("react")`
  feeding a sync cache the render paths read. A static react import
  makes the barrel unloadable without React; a top-level `await` makes
  the published bundle un-pre-bundleable by Vite (its dep-optimizer
  floor is ES2020). Both have shipped and broken consumers. The
  declaration build compiles at `"module": "ES2020"` as the gate
  (TypeScript rejects a top-level await there) — do not raise it.
  DESIGN.md §5.1.

## Commands

```bash
bun install                      # at the repository root: one Bun workspace
moon run extensions:test         # also :check, :lint; or `bun run typecheck` / `bun run test` in a package
node packages/plugin-sdk/bin/paged-plugin.mjs validate <manifest.json>
node scripts/assert-contract-bumped.mjs [baseRef]   # the contract guard, over committed history
```
