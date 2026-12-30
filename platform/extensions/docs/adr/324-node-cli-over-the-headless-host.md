# ADR 324 — A Node CLI, `@paged-media/cli`, over the headless host

- **Status:** Accepted. Recorded retroactively on 2026-10-15 from the code at `0dab296`. The
  package is `packages/cli` at 0.1.0-canary.0; it is not on npm yet (see Consequences). The
  design notes are [`DESIGN.md`](../../DESIGN.md) §22. Amended 2026-10-16: the bin is
  `paged-node` (see the amendment below; it supersedes §5). Amended 2026-11-28: plugin bundles
  load only on request (it supersedes the discovery rule of §2). Amended 2026-11-29: on npm too
  the bin is `paged-node`; npm's `paged` is the Rust CLI (PM-0021). Amended 2026-12-29 by
  [ADR 1119](1119-the-native-paged-does-paged-nodes-work.md): the native `paged` runs the verbs
  both have and writes every PDF, IDML, package and preflight report, `mcp` is its own, and a
  verb writes only with `-o`. Where a section below says otherwise, ADR 1119 holds.
- **Moved (wave C, 2026-10-19):** the package is `apps/cli` now, outside the community-facing
  tree; the paths below are as recorded.
- **Scope:** `packages/cli` (`src/session.ts`, `src/plugins.ts`, `src/verbs.ts`,
  `src/values.ts`, `src/errors.ts`, `src/data.ts`, `src/node-shims.ts`, `src/main.ts`,
  `src/bin.ts`), `HeadlessHost.exportDocument` in `packages/plugin-sdk/src/harness.ts`, and the
  package's entry in `.github/workflows/publish.yml`.

## Numbering

This record keeps the number its proposal had, and the code cites it by that number and by
section (§1 to §3 below). The object model it serves was proposed as "ADR 323" and is recorded
as [ADR 329](329-plugins-contribute-a-typed-object-model.md).

## Context

- The engine's Rust command line (core `crates/paged-cli`) cannot load plugins: it has no bundle
  host, so plugin objects such as image layers, sheet cells and draw symbols are out of its
  reach.
- `createHeadlessHost` in plugin-sdk already boots the published canvas-wasm in Node and loads
  bundles; plugin repositories test their bundles with it
  ([ADR 309](309-conformance-against-real-engine.md)).
- `host.objects` ([ADR 329](329-plugins-contribute-a-typed-object-model.md)) gives core and every
  plugin one typed read and write surface. A command line that injects it can get and set any
  property by address, with the same validation and the same undo step as the editor.

## Decision

### 1. The CLI is a host, and it lives in plugin-sdk

`@paged-media/cli` (bin `paged`) is the third host that injects `host.objects`, after the
editor and the headless harness. It reuses `createHeadlessHost` instead of copying it. It lives
in this repository so that a host change and its use in the CLI land in one commit, and it
publishes from the same workflow as the contract packages. A separate repository would pin
plugin-sdk by version and turn every host change into a cross-repository change.

### 2. Boot and bundle discovery

- `openSession` reads the canvas-wasm it finds (protocol 70 or later; the session's handshake
  follows that engine, not the vendored wire stamp), boots `createHeadlessHost`, opens the
  document (`.paged`, `.idml`, or none) and loads its own driver bundle, `media.paged.cli`,
  with broad document read and write. The driver is loaded first, so the doors the CLI uses do
  not depend on which plugins load.
- The CLI never depends on a plugin at build time. It finds bundles at run time: `--plugins
  a,b` loads exactly those (a miss is a usage error); otherwise it loads every first-party
  bundle resolvable from the working directory (`@paged-media/draw`, `image`, `sheet`, `data`,
  `web`, `doc`, `slide`, `publish`, `pdf`) and every dependency whose `package.json` carries a
  `"paged": { "manifest": … }` entry, and a miss is silent; `--no-plugins` loads none.
- The CLI registers `paged.ai.complete`, a typed command scripts can call to ask Claude for text
  ([ADR 325](325-claude-agent-package.md)); the client is built on the first call, so a run
  that never asks needs no key.

### 3. Verbs, values, output and exit codes

- The verbs come from one table, which also generates `--help`, checks arguments and feeds a
  spec that fails when a `host.objects` member is reached by no verb: `get`, `set`, `create`,
  `delete`, `query`, `schema`, `batch`, `commands`, `invoke`, `run`, `ai`, `export`, `apply`,
  `merge`, `plugins` and `describe`.
- A value on the command line is text until a schema row types it (`coerceValue`, then
  `validateValue`); a failure names the path and the expected type. `--json` parses the value
  as JSON instead. With no row, the text passes unconverted and its owner decides.
- `run` executes a JavaScript module with `paged` bound to `host.objects` plus the typed
  commands. It is not Boa; Boa scripts stay in core and reach plugin objects through the
  protocol-71 script bridge.
- Output is JSON on stdout unless `--text`; engine logs go to stderr.
- Exit codes: 0 ok, 1 a refused write or a failed check, 2 a usage or IO error.

### 4. Saving and export

- A write verb saves the document when it wrote, to `-o <file>` or back to the input; the
  format follows the extension. `--no-save` applies the change and writes nothing.
- `paged`, `idml` and `pdf` go through the engine's export (`HeadlessHost.exportDocument`);
  before `paged` and `idml`, the bundles' will-save hooks run, as File ▸ Save does. Any other
  format goes to a contributed exporter, chosen by id or extension. `export --format pdf`
  prefers a typed `exportPdf` command when one is installed and passes only the options given.
- `apply` and `merge` run the installed paged.data session in-process, with DuckDB-WASM's Node
  build as an optional peer dependency and narrow shims for the browser APIs the bundle expects.

### 5. The binary name

The npm bin is `paged`. The Rust binary is also named `paged`; the proposal renames it
`paged-core` at a later core release. That rename has not happened.

## Evidence

- `packages/cli/src/session.ts:19-23` — the CLI is a host; `:165-186` — boot on the engine it
  finds; `:208-224` — the driver bundle; `:269-300` — export and save
- `packages/cli/src/plugins.ts:19-28` — discovery; `:36-46` — the first-party bundles
- `packages/cli/src/verbs.ts:799` — the verb table; `:359-366` — `run` is a JavaScript module;
  `:488-504` — `export`
- `packages/cli/src/values.ts:79` — values typed by their schema row
- `packages/cli/src/errors.ts:19-21` — the exit codes
- `packages/cli/src/data.ts:78`, `:196` — the paged.data session and `apply`
- `packages/cli/package.json` — bin `paged`, Node 22 or later, `@duckdb/duckdb-wasm` an optional
  peer
- `packages/cli/test/cli-core.spec.ts:268-276` — every `host.objects` member is reached by a verb
- `.github/workflows/publish.yml` — `packages/cli` is in the publish loop

## Consequences

- The CLI reaches every property the object model publishes, for core and for every installed
  plugin, with the same validation and undo step as the editor.
- The CLI is not on npm. A package's first publish cannot go through trusted publishing, so it
  needs one manual publish. In `publish.yml` the loop reaches `@paged-media/ai` before
  `@paged-media/cli`, fails there on the same first-publish rule, and never attempts the CLI.
- The CLI's tests run in `publish.yml` only, after a merge to `main`; `vitest.yml` does not run
  them on pull requests.
- The version-bump guard covers `plugin-api` and `plugin-sdk` only
  ([ADR 306](306-canary-releases.md)), so a change to the CLI without a version bump publishes
  nothing.
- The Rust CLI stays for core-only work and CI.

## Amendment — 2026-10-16: the bin is `paged-node`

§5 is superseded. The npm bin is `paged-node`, and core's Rust CLI keeps the name `paged`; the
`paged-core` rename §5 recorded for core is withdrawn. Both commands install a binary, and one
`PATH` that holds both would run whichever comes first under the name `paged`. Renaming the Node
command touches one package that has never been published; renaming the Rust one would break
the scripts and CI that already call it.

- `packages/cli/package.json` — `"bin": { "paged-node": "./dist/bin.js" }`.
- `packages/cli/src/errors.ts` — `BIN`, the one place the name is spelled. The help text, a
  verb's help, the usage and error lines and the hints that name another verb read it.
- `packages/cli/test/cli-core.spec.ts` and `test/bin.spec.ts` — the bin key, the help text,
  the usage line and the error prefix, in-process and through the built `dist/bin.js`.

Every verb, option, output and exit code is unchanged: `paged get …` is now `paged-node get …`,
and `paged ai …` is `paged-node ai …` ([ADR 325](325-claude-agent-package.md)). The package is
still `@paged-media/cli` at 0.1.0-canary.0, and the `media.paged.cli` driver bundle keeps its
id. Text that names the Rust CLI keeps `paged`: `paged script`, and `paged describe` for the
engine's catalog (the Node CLI's own `describe` verb is `paged-node describe`).

## Related

- [ADR 329](329-plugins-contribute-a-typed-object-model.md) — the object model the CLI hosts
- [ADR 309](309-conformance-against-real-engine.md) — the headless host on the real published
  engine
- [ADR 325](325-claude-agent-package.md) — `paged ai` and `paged.ai.complete`
- Core [ADR 113](https://github.com/paged-media/core/blob/main/docs/adr/113-one-typed-door.md) —
  one typed door for wasm, CLI, session and scripts

## Amendment — 2026-10-19: on npm the bin is `paged`, in `@paged-media/paged`

[PM-0008, amendment 3](../../../../docs/adr/PM-0008-npm-packages-and-release.md) publishes this
CLI, as the `paged` bin of `@paged-media/paged` (`packages/paged`), the engine package. The
2026-10-16 amendment holds in the repository and is narrowed on npm:

- In the workspace the package stays `@paged-media/cli` (private, `apps/cli`) and the bin
  stays `paged-node`, so a checkout with core's Rust `paged` on its `PATH` runs either by name.
- `apps/cli/scripts/bundle.mjs --bin paged` bundles `src/bin.ts` into one file that imports
  only `node:` builtins, with every first-party module and the third-party code it uses inlined
  (their licences in `THIRD-PARTY-NOTICES.md` beside it), and defines `__PAGED_CLI_BIN__`, so
  `BIN` (`src/errors.ts`) and every help, usage and error line say `paged`. React stays
  outside, optional, as plugin-sdk loads it. The Rust CLI is not on npm, so the npm `paged`
  shadows nothing an npm user installs.
- The engine the bundled CLI boots is its own package's wasm: plugin-sdk's headless loader and
  `--engine-from` resolve `@paged-media/paged` first, then the workspace's
  `@paged-media/canvas-wasm`.
- `apply` and `merge` need paged.data, which is built into the editor and runs on DuckDB-WASM
  (34 MiB; its own engine wasm is 1.4 MiB), so the npm package does not carry it, and the verbs
  say so.

## Amendment — 2026-10-20: a default face, a CMYK profile, and a merge that fails out loud

Checking the CLI as a headless production surface (the role InDesign Server fills) found
three silent failures and one missing flag. Each is now a decision:

- **A default face.** Without a face the engine sets no text, so a PDF exported without
  `--font` had blank text and said nothing. The CLI now does what core's Rust `paged` does:
  a run that names no `--font` sets text in **Inter** (SIL Open Font License 1.1), the face
  the Rust CLI bundles. `@paged-media/paged` ships it as `fonts/Inter.ttf` with its licence
  in `fonts/OFL-inter.txt` (0.84 MiB, 0.44 MiB gzipped, about 2 % of the 45 MiB package). A
  font is not wasm, so the app-wide wasm budget does not move. In a checkout the CLI reads
  the engine's own copy (`engine/core/corpus/fonts/Inter.ttf`). `--no-default-font` goes
  without a fallback, to see what a document is missing, and says on stderr that text may
  not be set; a CLI whose face is missing says the same. The flags are the Rust CLI's.
- **`--cmyk-profile <file.icc>`** (every verb, the Rust CLI's name): the ICC file every load
  uses as its CMYK working space, and so the output intent of `export --pdf-standard pdfx4`.
  A file that is not an ICC profile, or not a CMYK one, is a usage error. Unlike the Rust
  flag it takes a file only: the Node CLI has no registry of installed profiles to resolve a
  name against. It reaches the engine through `HarnessOptions.cmykProfile` (plugin-sdk),
  the load's `cmykIccProfile`.
- **The bin outlives its verb.** `merge` (with or without `--query`) exited 0 having written
  nothing. The cause was not the query: `bin.ts` let the verb's promise alone keep the process
  alive, and while paged.data booted DuckDB the verb awaited the compilation of its 35 MiB
  WebAssembly module, which holds no event-loop handle. With nothing else pending the runtime
  found the loop empty and exited early, with code 0, before the merge had run. It is an early
  exit, not a random one. The bin now holds the loop open with a timer until the verb
  settles, for every verb, and a process that ends before then (something calling
  `process.exit`) says so and exits 70.
  `test/fixtures/late-plugin.mjs` reproduces it every time: a bundle whose module finishes
  loading on an unreferenced timer.
- **`merge` never exits 0 with nothing written.** A query that selects no records, and a
  merge that places none (a template page without `<<field>>` placeholders), are failures
  (exit 1) that say which.
- **Field text as written.** paged.data's merge reads a CSV's fields as the file has them
  (`9.90`, `01/02/2026`), the way InDesign's Data Merge does, where the typed table the
  sniffer makes holds `9.9` and a date (paged.data's oracle defect DM-8, closed for the
  merge in `modules/data`). A value is typed only where the query asks for one: a `CAST`,
  or a computation.

## Amendment — 2026-10-23: data through typed commands, `generate`, `preflight`, `package`

The editor's module-coverage audit (`docs/archive/editor/composable-editor-plan.md`, G4) found
the data verbs reaching into paged.data's session object and the PDF of `merge` and
`template fill` bypassing the typed exporter. Decided:

- **Data through typed commands only.** `apply`, `merge` and the new `generate` call what a
  script calls: `media.paged.data.importSource` (a file's bytes as a source), a `query`
  object through `host.objects`, `previewQuery`, `defineBinding` (a session binding kind,
  as the Bindings panel defines it), `apply`, `merge` (which now takes `imageBase` and
  `imageFields`, and answers the undo steps it took) and `planBatch`. Nothing in
  `apps/cli/src/data.ts` touches `sessionFor`.
- **`generate <template>`**: a batch, one document per record (`--per record`) or per group
  of records with the same `--by` values (`--per group`), planned by paged.data's
  `planBatch`; each unit is a Data Merge of its records, written and undone.
- **Every PDF through the typed exporter.** `session.exportBytes("pdf")` routes through
  paged.publish's `exportPdf` (or another `*.exportPdf`) when one is installed, so
  `template fill -o x.pdf`, `merge --format pdf`, `generate`, `package --pdf` and `-o x.pdf`
  on a write make the PDF the editor's Export dialog makes. `export --core` keeps core's door.
- **`preflight <doc>`** runs paged.publish's typed `preflight` with the PDF options given
  (`--pdf-standard`, `--pages`, `--option key=value`) and exits 1 when a finding is an error.
  Without paged.publish it is a usage error naming the bundle.
- **`package <doc> -o <dir|x.zip>`** is InDesign's File ▸ Package, laid out as the Rust
  `paged package`: `<name>.idml` with its links rebased into `Links/`, every linked file
  (the engine's bytes, else the file the link names, relative to the document), the
  document's fonts in `Document fonts/`, `Instructions.txt` and `<name> Report.txt`; `--pdf`
  adds a PDF. A `.zip` unpacks into `<name>/` beside it, and its links point there. An IDML
  carries no font binaries, so a face is collected only from the faces the engine holds for
  the family and from the files `--fonts <dir|file>` names. A face whose OS/2 `fsType` says
  Restricted Licence embedding is not copied, and the report says so; a family no face
  answers for is reported missing. Whether a font's licence lets it be handed on otherwise
  is the user's question: the report lists what was copied.
- **The package carries the `.paged` too** (decided the same day, after the first cut wrote
  the IDML alone). Beside the IDML, `<name>.paged` is the whole document, with the module
  content IDML cannot carry: the container's `paged/` parts (a sheet, a drawing, a web
  frame, the data session). It is written by default, because a package is the document's
  archive and a package without the only lossless copy turns the report's "not carried"
  list into a loss; `--no-paged` leaves it out for a printer who wants the IDML alone. The
  report names the file (`paged`) and lists the module parts (`moduleParts`, everything
  under `paged/` but the engine's own `paged/core/` model part), and its text says they are
  in the `.paged`, or that `--no-paged` left them out. The `.paged` keeps the document's own
  link spelling; the IDML's links are the ones pointed into `Links/`. The Rust `paged
  package` writes the same file with the same flag and report fields.
- **Expression property bindings in `apply`.** A `property` binding with an `expr` goes
  through paged.data's typed `defineProperty` and is applied by `apply` with the session
  bindings: the engine evaluates the expression and types the value by the property's schema
  row (ADR 558). A binding with a `field` instead stays the CLI's shorthand (the record's text
  for the field, typed as `set` types a value, all such bindings in one `host.objects.batch`);
  giving both is a usage error. The "needs Wave 5" refusal is gone.

## Amendment — 2026-11-28: plugin bundles load only on request

§2's discovery rule is superseded. It loaded, by default, every first-party bundle resolvable
from the working directory and every dependency whose `package.json` carries a
`"paged": { "manifest": … }` entry. A bundle is code that runs with the caller's rights, so
that default let the directory a command happened to run in decide what code ran.

- **Default, and `--no-plugins`:** no bundle is loaded (core objects only).
- **`--plugins a,b`:** exactly these, by package name or path; a miss is an error.
- **`--plugins auto`:** the discovery §2 describes, now asked for by name; a miss is silent.
- **`PAGED_PLUGINS`** in the environment takes the same values and is the default when
  neither flag is given.

The rule is in `apps/cli/src/plugins.ts`, and `paged --help` states it. The published
`@paged-media/paged` describes it in its README.

## Amendment — 2026-11-29: on npm too the bin is `paged-node`

[PM-0021](../../../../docs/adr/PM-0021-the-native-paged-on-npm.md) makes the engine's Rust CLI the
`paged` of `@paged-media/paged`, as native binaries in one package per platform. The amendment of
2026-10-19 is superseded where it named the bin: the package ships this CLI as `paged-node`, the
name the 2026-10-16 amendment gave it in the repository, bundled into `dist/paged-node.js`
(`apps/cli/scripts/bundle.mjs --bin paged-node`, now the default). Its verbs, options, output and
exit codes are unchanged, and so is the engine it boots (the package's own wasm). It stays the
one command line that hosts JavaScript: `--plugins`, `plugins`, `ai`, `ml`, `run`, and the
object-model verbs. The native `paged` names it in one line when it refuses one of those verbs
or `--plugins` with a usage error; `test/npm-bundle.spec.ts` holds that list to `VERBS` minus the
Rust CLI's `cli.json`.
