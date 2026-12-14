# CLAUDE.md — apps/desktop (Paged for macOS)

`apps/desktop` of the monorepo `paged-media/paged`: the Electron shell that ships the editor and
the native `paged` as one universal `Paged.app` (docs/adr/PM-0024). Private workspace package
`@paged-media/desktop`; dual-licensed AGPL-3.0-only OR PMEL like the rest of the repository.
Read `README.md` and `docs/release-checks.md`.

## Rules

- **The identity is a stored-data contract.** `src/identity.ts` (scheme `app`, host `paged`,
  product name `Paged`, bundle id `media.paged.paged`) keys every user's library, recovery
  journal, settings and updates. Never change a value there without a migration and a new
  record; `test/identity.test.ts` pins them.
- **The page is the web editor, unchanged.** Sandboxed, context-isolated, no Node, no preload.
  The shell adds nothing to the editor's build and the editor knows nothing of the shell.
  A capability the editor needs from the app (opening a file from Finder, say) is a decision
  recorded first, then a narrow bridge, never a general one.
- **Headers come from the build's `_headers`.** Never copy a header into the shell: the
  editor's `vite.config.ts` and `public/_headers` own them, for the playground and the app
  alike (`src/headers.ts`).
- **The editor build is the production build** (`bun run --filter paged-canvas build`), never
  the playground's demo build: its wasm lives on the module host and it carries test hooks.
  `scripts/package.mjs` refuses a build with a `_redirects`.
- **Updates are decided at build time.** Only the release builds with
  `--update-feed=public`; a run-time switch for the feed must not exist.
- **Electron is never automerged** (`.github/renovate.json5`): it is the Chromium and Node
  every user runs. Keep it within Electron's supported majors.
- The main process is bundled into one file (`scripts/build.mjs`); the packaged app has no
  `node_modules`. A runtime dependency is bundled, so it is a `devDependency` here.

## Commands

```bash
bun run typecheck && bun run test     # no Electron, no editor build needed
bun run --filter paged-canvas build   # the editor's dist/ (needs the engine and module wasm)
bun run start                         # development run on that dist/, profile "Paged Development"
bun run start --smoke=/tmp/smoke.json # the start checks, then quit (status 0 = passed)
bun scripts/package.mjs --editor=<dist> --cli-arm64=<paged> --cli-x64=<paged> --version=<X.Y.Z>
bun scripts/verify.mjs out/Paged-mac-universal.zip --version=<X.Y.Z> --run
```

CI: `.github/workflows/desktop.yml` (typecheck and tests),
`.github/workflows/desktop-macos.yml` (package, sign, notarize, verify on arm64 and Intel),
called by `release.yml` on a tag and by `release-dry-run.yml` nightly (unsigned).
