# CLAUDE.md — packages/paged (@paged-media/paged)

The published engine package (PM-0008, amendment 3; PM-0021). This directory holds its
`package.json`, README, licence files, `bin/` and `scripts/`; everything else here is
build output (`.gitignore`), assembled by `bun run build` (`scripts/assemble.mjs`) from two
private workspace packages:

- the engine wasm of `engine/core/packages/canvas-wasm` (build it first:
  `moon run core:wasm-pkg`), copied unchanged;
- the `paged-node` bin, `apps/cli` bundled into `dist/paged-node.js`, with the JavaScript
  notices in `dist/THIRD-PARTY-NOTICES.md`;
- the default face, `fonts/Inter.ttf` with its licence;
- `THIRD-PARTY-NOTICES.md`, the Rust crates in the wasm with their licence texts
  (`scripts/third-party-notices.mjs`, from the engine's `Cargo.lock`; needs cargo).

The `paged` bin is `bin/paged.js`, committed: a launcher that runs the native `paged`
(`engine/core/crates/paged-cli`) of the platform package npm installed,
`@paged-media/paged-<platform>` in `packages/paged-<platform>`, one of this package's
`optionalDependencies`. `bin/native.js` beside it finds and starts that binary; `paged-node`
uses the same file (`apps/cli/src/native.ts`). The release builds those binaries per platform
(`.github/workflows/paged-binaries.yml`) and `scripts/assemble-platforms.mjs` puts each in its
package with its notices.

## Rules

- A file the package ships is listed in `package.json` `files`; `assemble.mjs` fails when one
  is missing, and `tooling/release/verify-tarballs.mjs` checks the tarball.
- The committed version is `0.<protocol>.0-dev`, held to the engine's `PROTOCOL_VERSION` with
  the platform packages'; a release tag sets the published version of all of them
  (`tooling/release/stage.mjs`).
- It depends on no private package.
- The platforms are `scripts/platforms.mjs`. Adding or dropping one changes, in one commit,
  the table, `packages/paged-<platform>/`, `optionalDependencies`, the table in `bin/native.js`, the
  matrix of `paged-binaries.yml`, release.yml's `PACKAGES` and
  `engine/core/scripts/check-wasm-package-versions.mjs`; `tooling/ci/paged-platforms.test.mjs`
  fails until they agree.
- `bin/native.js` is the one lookup of the native binary (`PAGED_BINARY_PATH`, else the platform
  package). It and `bin/paged.js` are plain Node: `node:` builtins only, no build step. The
  launcher does nothing but run the binary. `bin/native.d.ts` types it for `apps/cli` and is
  not shipped.

## Commands

```bash
moon run core:wasm-pkg && bun run build         # assemble
bun scripts/third-party-notices.mjs --list      # the crates the wasm is built from
bun scripts/assemble-platforms.mjs <dir>        # the platform packages, from paged-cli-<platform>/ binaries
PAGED_BINARY_PATH=<paged> node bin/paged.js --version   # the launcher over a local build
```
