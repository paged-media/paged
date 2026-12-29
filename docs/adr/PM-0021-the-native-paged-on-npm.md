# PM-0021 — `paged` on npm is the engine's native command line

- **Status:** Accepted 2026-11-29 (the owner's decision). Amended 2026-12-29: `paged-node` runs
  the native `paged` for what both do (the last section).
- **Amends:** [PM-0008](PM-0008-npm-packages-and-release.md) (amendment 3: "the `paged` bin: the
  Node CLI of `apps/cli` … the Rust CLI is not on npm"; four public packages become nine),
  [extensions ADR 324](../../platform/extensions/docs/adr/324-node-cli-over-the-headless-host.md)
  (its amendment of 2026-10-19: on npm the Node CLI's bin was `paged`).
- **Scope:** `packages/paged` (`bin/paged.js`, `package.json`, `scripts/platforms.mjs`,
  `scripts/assemble-platforms.mjs`), `packages/paged-<platform>/`,
  `.github/workflows/paged-binaries.yml`, `release.yml`, `release-dry-run.yml`,
  `tooling/release/*`, `tooling/ci/paged-platforms.test.mjs`, `engine/core/Cargo.toml` (the
  `cli-dist` profile), the release version of `paged-cli` and `paged-mcp`.

## Context

Two programs were called `paged`. npm's `@paged-media/paged` set `bin.paged` to
`dist/paged.js`: the TypeScript CLI of `apps/cli` (`paged-node` in the repository), which runs
the engine's wasm through plugin-sdk's headless host. The engine's Rust CLI
(`engine/core/crates/paged-cli`, with `paged-mcp`) has more commands, its surface is the
committed `cli.json` the docs generate their reference from, its golden transcripts are the
CLI's conformance layer, and the parity matrix's "CLI `paged`" column runs it
([surface-parity.md](../development/surface-parity.md)). `release.yml` never built it. So the
`paged` an npm user ran was not the `paged` the repository measured.

## Decision

### 1. `paged` is the Rust CLI

`npx paged …` (and `npx -y @paged-media/paged mcp` in an MCP client's configuration) runs the
native `paged` of `engine/core/crates/paged-cli`, built for the user's platform by the release.
Nothing about the program changes: the same commands, options, output and exit codes (0 done;
1 an error, or a check that failed, such as `diff` or `template check`; 2 a usage error).
`paged --version` prints `paged <release version>`, and `paged mcp`'s `serverInfo` carries it
too: the build sets `PAGED_RELEASE_VERSION`, which `paged_cli::VERSION` and
`paged_mcp::SERVER_VERSION` read (a build without it reports the crate's `0.0.0`, which the
golden transcripts mask).

### 2. One package per platform, an optional dependency of `@paged-media/paged`

| Package | `os` / `cpu` | Rust target | Built on | The binary |
|---|---|---|---|---|
| `@paged-media/paged-darwin-arm64` | darwin / arm64 | `aarch64-apple-darwin` | `macos-latest` | macOS 11+, system libraries only |
| `@paged-media/paged-darwin-x64` | darwin / x64 | `x86_64-apple-darwin` | `macos-15-intel` | macOS 11+, system libraries only |
| `@paged-media/paged-linux-arm64` | linux / arm64 | `aarch64-unknown-linux-musl` | `ubuntu-24.04-arm` | static (musl) |
| `@paged-media/paged-linux-x64` | linux / x64 | `x86_64-unknown-linux-musl` | `ubuntu-latest` | static (musl) |
| `@paged-media/paged-win32-x64` | win32 / x64 | `x86_64-pc-windows-msvc` | `windows-latest` | static C runtime, 8 MiB main stack |

Each is `packages/paged-<platform>` (a committed `package.json` and README; the binary, the
licence files and the notices are build outputs): `bin/paged` (`bin/paged.exe`), the notices
of the crates the binary is built from for its target (`THIRD-PARTY-NOTICES.md`), no
dependency, no bin, no install script. `os` and `cpu` sit under `publishConfig` so the
workspace links every platform's package; `tooling/js/pack.mjs` moves them up in the packed
manifest. `@paged-media/paged` lists the five as `optionalDependencies` (`workspace:*` in the
tree, the release version when packed), and npm, pnpm, Yarn and Bun install only the one whose
`os` and `cpu` match.

Its `bin.paged` is `bin/paged.js`, a launcher with no dependency: it resolves
`@paged-media/paged-${process.platform}-${process.arch}/package.json` from itself, runs its
`bin/paged` with the process's arguments and standard streams, forwards SIGINT, SIGTERM and
SIGHUP, and ends with the binary's exit status or signal. `PAGED_BINARY_PATH` runs another
binary instead. A platform with no package, or an install without optional dependencies
(`--omit=optional`, an install copied from another machine), ends with exit 2 and a line that
says which and what to do.

The other shapes, and why not:

- **A `postinstall` that downloads the binary** (from GitHub releases or a CDN): it fails under
  `--ignore-scripts`, behind registry mirrors and proxies that only proxy npm, and offline; the
  file it fetches has no npm provenance; and an install would reach a second host.
- **Every binary in the one package**: each install would download five binaries to run one
  (95 to 134 MiB each unpacked, section 6).
- **The CLI as `wasm32-wasip1` under Node's WASI**: one artifact for every platform, but no
  sockets (`paged engine-serve`) and no network client (`data apply --allow-origin`), no
  threads, slower, and Node's WASI is experimental.
- **Per-platform optional packages**, the shape esbuild, Biome, SWC and Rollup ship: what npm's
  `os`/`cpu` filter is for, works with `--ignore-scripts`, each binary published with provenance
  from this repository. Chosen.

### 3. Linux is musl and static

One binary per architecture that runs on every distribution: any glibc version (a glibc build
needs at least the glibc of the machine it was linked on: `ubuntu-latest`'s would exclude RHEL 9
and Debian 12), Alpine's musl (the `node:*-alpine` images), and distroless or scratch
containers. The C the binary carries is Little CMS (lcms2-sys `static`, as everywhere: engine
ADR 003) and ring's; both are compiled by `musl-gcc` against musl's headers. TLS is rustls on
ring with the platform's trust store, so nothing links OpenSSL, and the AV1 decoder is built
without assembly (no nasm). The cost is musl's allocator, slower than glibc's under contention;
a command is mostly one thread, and a global allocator is the lever if a measurement says
otherwise. npm's `libc` field is not needed: the one binary serves both.

macOS targets 11 (the oldest Apple silicon runs) on both architectures, and the darwin-x64
binary is built on an Intel runner so it is run where it was built. Windows links the C runtime
statically (`+crt-static`: no Visual C++ redistributable) and reserves the 8 MiB main-thread
stack Linux and macOS give (Windows' default is 1 MiB). Not shipped: 32-bit Arm Linux, Windows
on Arm (npm's `cpu` filter would not install the x64 package for an arm64 Node), FreeBSD; there
the launcher says so and names `paged-node` and `PAGED_BINARY_PATH`.

`packages/paged/scripts/platforms.mjs` is the table; `binaryFormat` reads a binary's header
(Mach-O, ELF, PE) and says what it is, including what a shipped binary must not be: a Mach-O
that loads a library from outside `/usr/lib` and `/System` (Homebrew's lcms2, say), an ELF with
an interpreter, a PE that imports `VCRUNTIME140.dll`. The build job, `assemble-platforms.mjs`
and `verify-tarballs.mjs` each hold the binary to its row; `tooling/ci/paged-platforms.test.mjs`
holds the launcher, the manifests, the optional dependencies, the build matrix, the publish
order and the version guard to the table.

### 4. The Node CLI stays, as `paged-node`

`@paged-media/paged` keeps shipping the TypeScript CLI, unchanged, as its second bin:
`paged-node` (`dist/paged-node.js`, the bundle of `apps/cli` with its notices beside it), the
name it has always had in the repository (ADR 324, its amendment of 2026-10-16). It is what a
native binary cannot be: a host of JavaScript. `paged-node --plugins <a,b>` loads extension
bundles through plugin-sdk's headless host, so a plugin's object kinds, typed commands and
exporters are reachable from the command line; `paged-node ai` runs Claude over the Anthropic
SDK; `paged-node ml` talks to the local image model; `run` runs a Node module over
`host.objects`.

`paged` does not forward to it. The two grammars overlap in names and differ in meaning
(`invoke` takes a typed command id in one and a wire operation's tag in the other; `run` runs a
Node module, `script` a Boa `paged.*` script), so forwarding by verb would make one name answer
in two dialects. Instead, when the native binary ends with a usage error and the command was a
verb only `paged-node` has, or carried `--plugins`, the launcher adds one line naming
`paged-node`. The list of those verbs is in `bin/paged.js`; `apps/cli/test/npm-bundle.spec.ts`
holds it to the Node CLI's verb table minus `cli.json`.

### 5. The two surfaces

| Node CLI (`paged-node`) | Native `paged` | Where it stands |
|---|---|---|
| `get`, `set`, `query` (selectors, a selector sets every match, `--json`, `--label`, `--no-save`, `query --limit`) | `get <doc> <target> <path>`, `set … -o`, `query` (one canonical address per line); every property of one object is `read element-properties` | both; the object-model niceties stay `paged-node`'s |
| `invoke <doc> <commandId>` (typed commands, plugin commands included) | `invoke <doc> <op> <args>` (a wire operation by its tag), `ops` | both, different doors |
| `create`, `delete`, `batch` (object-model verbs, ObjectOps JSON) | `invoke` of the wire operation, or `script` | `paged-node` |
| `run <doc> <script.js>` (a Node module) | `script <doc> <script.js>` (Boa `paged.*`, the editor's API) | both, different runtimes |
| `schema`, `commands`, `describe` | `describe` (the capability catalog), `ops` | both, different shapes |
| `export` (core, or a plugin exporter, `--via`) | `export` (IDML, `.paged`, PDF; PDF/X, marks, bookmarks, tagged PDF, comments) | both; plugin exporters stay `paged-node`'s |
| `package` (`-o x.zip` for an archive; `--pdf`: also the document as PDF) | `package` (a folder; no `--pdf`) | both; the archive and `--pdf` are open |
| `template fields / fill / check / kinds / ingest` | `template fields / fill / check` | both; `kinds` and `ingest` stay `paged-node`'s |
| `data`, `apply`, `merge`, `generate` (through the paged.data bundle, which npm does not carry: they reported it missing) | `data bindings`, `data apply`, `data batch` (the engine's bindings, ADR 1014) | the native ones work from npm now; Data Merge stays `paged-node`'s |
| `preflight` (paged.publish's typed preflight, likewise not on npm) | none | `paged-node` |
| `plugins`, `--plugins`, `PAGED_PLUGINS` | none: a native binary cannot host JavaScript | `paged-node` |
| `ai`, `ml` | none | `paged-node` |
| `mcp` (the same tools over the wasm engine) | `mcp` (the original: `paged-mcp`) | both; `paged mcp` is the native one now |
| `--text`, `--format text`, `--engine-from`, `--ml-host`, `--debug` | per-command `--json`, `--fonts`, `--font-family`, `--font`, `--no-default-font`, `--cmyk-profile` | each its own |
| none | `render`, `inspect`, `new`, `gen`, `diff`, `read …` (the engine's diagnostic reads), `place`, `parts`, `comments`, `digest`, `session`, `engine-serve`, `library` | native only, now on npm |

Closed in the Rust CLI for this: the release version in `--version` and in MCP's
`serverInfo`. Nothing else was ported; `package`'s archive and `--pdf`, `template kinds` and
`template ingest` are the gaps a later change can close natively.

### 6. Release

`.github/workflows/paged-binaries.yml` (a reusable workflow, dispatchable on its own) builds
the five on runners of their platforms, with the `cli-dist` profile (release's code, stripped)
and nothing from a cache, runs each where it was built (`--version`, a document made, exported
and rendered, `paged mcp`'s initialize and tools/list, the header check) and uploads it.
`release.yml`'s `binaries` job calls it on a tag, and the `npm` job, after it, downloads the
binaries, assembles the platform packages (`assemble-platforms.mjs`), stages nine tarballs
(`stage.mjs`: the five platform packages, then `paged`, the editor, the viewer, plugin-sdk),
verifies them, runs the clean-room consumer test (which installs the linux-x64 package beside
`@paged-media/paged` and runs `paged`, `paged mcp` and `paged-node`), and publishes the platform
packages before `@paged-media/paged`, so it never names an optional dependency npm does not
have. `release-dry-run.yml` runs the same every night with all five platforms.

The versions are one: the five carry the tag's version, as `paged`'s optional dependencies do.
In the tree they are `0.<protocol>.0-dev`, held to `PROTOCOL_VERSION` by
`check-wasm-package-versions.mjs` with the others.

npm takes a Trusted Publisher entry only for a package that exists, so the release that first
carries the five publishes them with a token, as the earlier new names did
([the runbook](../development/npm-release-runbook.md), step 1b); then the owner registers each.

Measured on 2026-11-29, the first build of the five (`release / dry run` on a work branch, at
`0.84.0-dryrun.5`):

| Platform package | Binary | Tarball |
|---|---|---|
| darwin-arm64 | 96.5 MiB | 38.3 MiB |
| darwin-x64 | 103.8 MiB | 40.7 MiB |
| linux-arm64 | 94.6 MiB | 38.4 MiB |
| linux-x64 | 112.7 MiB | 42.3 MiB |
| win32-x64 | 133.7 MiB | 43.2 MiB |

An install downloads one of them beside `@paged-media/paged` itself (24.6 MiB). A cold build
took 11 to 20 minutes on the Linux and Apple silicon runners and 32 to 35 on Windows and Intel
macOS, before the `npm` job starts. Link-time optimisation is the lever left for the size.

## Consequences

- An npm user runs the `paged` the golden transcripts, `cli.json` and the parity matrix
  measure, with the native commands that were not on npm (`render`, `inspect`, `script`,
  `read`, `engine-serve`, …), and `paged mcp` is the native server.
- What changes for a user of the old npm `paged`: a command that used a Node-only verb or
  `--plugins` runs as `paged-node`; `paged --version` prints `paged <version>`, not JSON; an
  input error exits 1, not 2; output is the native command's.
- A release runs five more jobs, two of them on macOS and one on Windows, and so does the
  nightly dry run.
- Before the first release with the five: the owner's steps in the runbook (a short-lived
  `NPM_TOKEN`, then one Trusted Publisher entry per new name).

## Amendment — 2026-12-29: `paged-node` runs the native `paged`

[Extensions ADR 1119](../../platform/extensions/docs/adr/1119-the-native-paged-does-paged-nodes-work.md)
replaces the comparison of §5 and the word "unchanged" of §4. A verb both programs have is the
native one's, from either name, unless a plug-in is asked for; `paged-node mcp` is `paged mcp`;
with plug-ins the native program writes the PDF, the IDML, the package and the preflight report.
`paged` still does not forward to `paged-node`. The lookup of the binary moved from
`bin/paged.js` to `bin/native.js`, which both import, so `paged-node` takes `PAGED_BINARY_PATH`
too and needs the platform package for those verbs.
