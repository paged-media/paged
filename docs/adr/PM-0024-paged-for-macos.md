# PM-0024 — Paged for macOS: the editor and the native `paged` in one app

- **Status:** Accepted 2026-12-14 (the owner's decision, from the release brief of that day).
- **Scope:** `apps/desktop` (new), `.github/workflows/desktop.yml` and `desktop-macos.yml`
  (new), `release.yml` (the `macos` and `macos-attach` jobs), `release-dry-run.yml`,
  `.github/renovate.json5`, the root `package.json` workspaces.

## Context

The editor ships as the hosted playground (play.paged.media) and as the embeddable
`@paged-media/editor`, which has no local library (PM-0013 §9). The native `paged` ships on npm,
one optional package per platform (PM-0021). Someone who wants to edit documents on a Mac
without a browser tab and a network, and run `paged` without Node and npm, has nothing to
install.

## Decision

### 1. One universal app per stable release

`Paged.app` is an Electron app (`apps/desktop`) for Apple silicon and Intel, on macOS 13 and
later (Electron 45's `LSMinimumSystemVersion`; the native `paged` alone runs on macOS 11). It
contains:

- **the editor's production build** (`bun run --filter paged-canvas build`, with the module
  door's host unset, so every module's wasm is in the build), in `Contents/Resources/editor`;
- **the native `paged`**, the `paged-cli-darwin-arm64` and `-x64` builds of `paged-binaries.yml`
  merged with `lipo`, in `Contents/Helpers/paged`;
- the main process, bundled into one file in `app.asar`;
- the licences in `Contents/Resources`: the app's `LICENSE.md`, Electron's `LICENSE.electron.txt`
  and `LICENSES.chromium.html`, and `THIRD-PARTY-NOTICES.md` (`scripts/third-party.mjs`). That file
  covers the editor's bundled data and fonts (`apps/editor/NOTICE`) and PDFium. It lists the npm
  packages that the editor's chunks inline (read from their source maps) and that the main process
  inlines, with the writer `paged-node`'s bundle uses (`tooling/js/npm-notices.mjs`). It lists the
  Rust crates of the engine's wasm, of each module's wasm and of the native `paged`, with the
  crate walk of the npm packages. A `.wasm` in the build that the notices do not name stops the
  build, and a signed build without the notices is refused.

Each stable tag `vX.Y.Z` attaches `Paged-mac-universal.zip` to its GitHub release, and the same
ZIP serves first installs and updates. The app's version is the tag's, like every package of
the release (PM-0008).

Chromium is the reason for Electron: the editor is tested on Chrome with Metal (WebGPU), and it
needs OPFS, Web Locks, SharedArrayBuffer under cross-origin isolation, Trusted Types and COEP
`credentialless`.

The packaging is `@electron/packager`, the core of Electron Forge, driven by
`scripts/package.mjs`. Forge itself would add about 145 packages to the root lockfile (node-gyp,
`@electron/rebuild`, a terminal UI toolkit) for an app that has no native module. The packager
adds about 55 packages and the same signing, notarization and universal-merge tools.

### 2. The editor runs as it does on the web, at `app://paged/`

The editor is served from a privileged scheme registered as standard and secure, with the
response headers of the build's own `dist/_headers`: the file Cloudflare Pages serves the
playground with, which carries cross-origin isolation, the network wall, Trusted Types and the
resource policy. The app reads that file, so it has no copy of the headers to drift.

The page is the web editor, unchanged: sandboxed, context-isolated, no Node, no preload. What a
browser does with the user's say, the app does the same way:

- Open uses the File System Access picker, a native dialog, and saves write back through the
  handle.
- Save As and every export are anchor downloads, which become the native save dialog.
- The editor's `beforeunload` guard for unsaved work arrives as `will-prevent-unload`, and the
  app asks before discarding.

The permissions granted, to the editor's origin only, are persistent storage, the clipboard,
the File System Access write grant and fullscreen. Links leave in the default browser, https
only.

The editor's same-origin endpoints that the app has no backend for answer what the editor reads
as "not here": `/api/ai` and `/api/ml` answer 503 (the editor shows AI and the local image model
as unavailable), and `/api/csp-report` answers 204. Any other missing path is a 404, never
`index.html`.

### 3. The identity is a stored-data contract

The editor keeps its document library and recovery journal in OPFS, file handles in IndexedDB
and its settings in localStorage, all keyed by origin, inside the profile Electron names after
the product. The scheme `app`, the host `paged`, the default session, the product name `Paged`
and the bundle identifier `media.paged.paged` therefore never change without a migration and a
new record. `apps/desktop/test/identity.test.ts` pins them. A development run uses its own
profile, `Paged Development`.

### 4. The command line: a link into the app

**Paged ▸ Install Command Line Tools** links `/usr/local/bin/paged` to the app's
`Contents/Helpers/paged`:

- It asks for an administrator only when `/usr/local/bin` is not writable, and passes the paths
  to the privileged script as arguments, never as script text.
- It re-points a link to another `Paged.app`, and leaves anything else (npm's `paged`, a
  script) untouched and says so.
- It asks to move an app that runs from a translocated or non-Applications path first.

Because the link names the app's path, an update that replaces the app in place gives the next
`paged` the new binary. A user who only runs the command line gets updates by opening the app.

### 5. Signing, notarization and the release

`.github/workflows/desktop-macos.yml` is one reusable workflow for three callers: the release, the
nightly dry run (unsigned) and a dispatch from a work branch (signed, artifact only).

1. The editor is built on Linux from the tag's sources.
2. The app is packaged on Apple silicon:
   - every Electron fuse is decided (no `ELECTRON_RUN_AS_NODE`, no `NODE_OPTIONS`, no
     inspector, asar integrity, the app only from its asar);
   - it is signed with Developer ID Application and the hardened runtime (the native `paged`
     with no entitlement, Electron with `allow-jit` only);
   - it is notarized with an App Store Connect API key and stapled.
3. `scripts/verify.mjs` checks the ZIP on Apple silicon and on Intel: versions, architectures,
   signatures, Gatekeeper, the native `paged` making, exporting and rendering a document, and
   the app's own start checks (`--smoke`).

`release.yml` calls it for every tag, independently of the npm job, and attaches the verified
ZIP only for a stable tag. A prerelease keeps it as a workflow artifact, because the drafts that
`release-notes.yml` creates are not marked prerelease and the update service would offer the
build to everyone. `release-notes.yml` stays the one workflow that creates a release. The attach
job waits for that draft and never replaces an asset of a published release. The owner
publishes the draft after the release checks pass (`apps/desktop/docs/release-checks.md`).

The signing secrets are organization secrets for this repository:
`APPLE_DEVELOPER_ID_P12_BASE64`, `APPLE_DEVELOPER_ID_P12_PASSWORD`, `APPLE_API_KEY_P8_BASE64`,
`APPLE_API_KEY_ID`, `APPLE_API_ISSUER_ID` and `APPLE_TEAM_ID`.

### 6. Updates

The app asks Electron's public update service (update.electronjs.org) for this repository every
hour, through `update-electron-app`:

- The service matches `Paged-mac-universal.zip` (`-mac`, `-universal`) and gives it to arm64 and
  x64 requests alike.
- It skips drafts and prereleases.
- Squirrel.Mac downloads in the background, accepts only an update signed by the same team, and
  swaps the app when it quits.
- The person chooses **Restart and Update** or **Later**. Unsaved work goes through the same
  unsaved-changes guard as any quit, and the update waits.

The feed is compiled in (`scripts/build.mjs --update-feed`): only the release asks the public
service. A local, dry-run or test build asks nothing, or a local feed for the staged-update
check, and no run-time setting can change that.

### 7. Electron is part of the product

Electron's Chromium and Node are what every user runs. Renovate proposes its updates but never
merges them itself. A release ships a supported Electron major: Electron supports its newest
three majors, about eight weeks apart. A release cadence slower than that leaves users on an
unpatched Chromium, so Electron's end of support is a reason to release.

### 8. Not in this version

- **AI and the local image model.** The playground proxies AI through a Pages Function. A later
  version can proxy from the main process with the person's own key in the Keychain.
- **Opening files from Finder**: file associations, `open-file` and dropping on the Dock icon.
  These need a narrow bridge into the page, recorded first.
- `paged update` for command-line-only users, Windows and Linux builds, and a download link on
  the website and in the documentation.

## Evidence (2026-12-14, Electron 45.7.0, Apple silicon)

The spike served the editor's build at `app://paged/` with its `_headers`:

- `crossOriginIsolated` is true and SharedArrayBuffer works.
- `navigator.gpu` gives a Metal 3 adapter.
- The OPFS library and recovery journal start, `navigator.storage.persist()` is granted and Web
  Locks exist.
- The editor and every module start with no console warning and no policy report.
- An anchor download reaches `will-download`, and a `beforeunload` guard keeps the window open
  through `will-prevent-unload`.

`--smoke` checks the same on every packaged build.

Sizes:
- The universal app is about 870 MB unpacked: Electron's frameworks 478 MB, the native `paged`
  242 MB and the editor 153 MB.
- The native `paged` is 117 MB (arm64) and 125 MB (x64) per architecture.

## Consequences

- The repository gains a fourth kind of release artifact (npm, the playground, the binaries of
  the npm packages, the app), and with it Apple signing secrets and a notarization step that
  can fail for reasons outside the code (Apple's service, an expired certificate).
- The editor's build has a second home. A change that needs a backend endpoint, a new file type
  in the build, or a header outside `_headers` must answer for the app too: `scripts/package.mjs`
  refuses a build with a file type `src/serve.ts` does not name, and `--smoke` fails on a policy
  report or a missing file.
- The app's identity values are permanent (§3).
