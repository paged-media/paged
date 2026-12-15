# Paged for macOS

One universal `Paged.app` for Apple silicon and Intel Macs: the full editor, which works
offline, and the native `paged` command line (docs/adr/PM-0024). Each stable release attaches
`Paged-mac-universal.zip` to its GitHub release, and the same file serves first installs and the
app's automatic updates.

## What a person gets

1. Unzip the download, move `Paged.app` to Applications and open it. Editing, saving `.paged`
   documents, importing IDML and exporting PDF all work without a network.
2. **Paged ▸ Install Command Line Tools** links `/usr/local/bin/paged` to the `paged` inside
   the app (`Contents/Helpers/paged`). It asks for an administrator only when
   `/usr/local/bin` is not writable, and it never replaces a `paged` it did not make, such as
   one installed by npm. Because the link names the app's path, it keeps working across
   updates.
3. While the app runs it checks for updates every hour and downloads them in the background.
   **Restart and Update** installs one. If a document has unsaved changes, the editor asks
   first, and cancelling keeps the window open. A command-line-only user gets updates by
   opening the app now and then.

## How it is built

| Part                                                                                                                           | Where                         |
| ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| The shell: Electron, one window, the menu, the command line link, updates                                                      | `src/`                        |
| The editor: the production build of `apps/editor/apps/canvas`, served at `app://paged/` with the headers of its own `_headers` | `Contents/Resources/editor/`  |
| The native `paged` of `engine/core/crates/paged-cli`, the arm64 and x64 builds of `paged-binaries.yml` merged with `lipo`      | `Contents/Helpers/paged`      |
| The main process, bundled into one file                                                                                        | `Contents/Resources/app.asar` |

`scripts/package.mjs` drives `@electron/packager` (the packaging core of Electron Forge, without
Forge's build tooling). For a universal app it builds one app per architecture and merges them
with `@electron/universal`. It sets Electron's fuses (no `ELECTRON_RUN_AS_NODE`, no
`NODE_OPTIONS`, no inspector, asar integrity checked, the app loaded only from its asar). With a
Developer ID it signs with the hardened runtime and notarizes. Then `scripts/verify.mjs` checks
the result and `ditto` writes the ZIP.

## Local builds

```bash
bun install                                           # at the repository root
moon run core:wasm-pkg                                # the engine wasm (and each module's: moon run <m>:wasm)
bun run --filter paged-canvas build                   # the editor's dist/
cd apps/desktop
bun run start                                         # a development run (profile "Paged Development")
```

To package an app, give `scripts/package.mjs` the native `paged` of each architecture: a local
`cargo build -p paged-cli --profile cli-dist --target aarch64-apple-darwin` (and
`x86_64-apple-darwin`), or the `paged-cli-darwin-*` artifacts of a `paged-binaries.yml` run. Use
`--arch=arm64` with a single slice. A local package is signed ad hoc and never updates itself.

```bash
bun scripts/package.mjs --editor=../editor/apps/canvas/dist \
  --cli-arm64=<paged> --cli-x64=<paged> --version=0.0.1-local
```
