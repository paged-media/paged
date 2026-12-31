# The headless editor and cross-surface parity

Two test layers of the surface conformance programme
([surface-conformance.md](../../apps/editor/docs/reference/surface-conformance.md)):
the **headless editor** (layer 3), and **cross-surface parity** (layer 5),
which runs on it.

## The headless editor

The editor's shell, its client and the real engine under `bun test`, with no
browser. Tests live in `apps/editor/apps/canvas/tests/headless/**/*.test.ts`
and run with `bun run test:headless` (from `apps/editor/apps/canvas` or
`apps/editor`); CI runs them in the "headless editor" step of
`editor / tests`. They need the engine's wasm packages
(`moon run core:wasm-pkg`).

```ts
import {
  covers,
  gestureFixture,
  GESTURE_TARGETS as T,
} from "@paged-media/test-kit";
import { dumpDiff } from "@paged-media/test-kit/headless";
import { createHeadlessEditor } from "./harness";

const ed = await createHeadlessEditor({ idml: gestureFixture("targets") });
const before = await ed.dump();
await ed.select([T.frame.id]);
await ed.invoke("paged.object.delete");
covers("command:paged.object.delete");
expect(ed.problems()).toEqual([]);
await ed.invoke("paged.editor.undo");
await ed.idle();
expect(dumpDiff(before, await ed.dump())).toEqual([]);
await ed.dispose();
```

What is real, what stands in, what is off:

| Part                                                                                                                          | Headlessly                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Engine                                                                                                                        | Real: the editor's canvas-wasm, instantiated once per process (`@paged-media/test-kit/headless` `headlessEngineModule`), a fresh engine object per editor.                                                                                                                                                                                                                                                                                  |
| Render worker                                                                                                                 | In process: `createEngineWorker` mirrors `apps/canvas/src/worker/worker.ts` message for message (the JSON channel, the binary load and v66 doors, the measure shortcuts, the gesture SAB drain, the resolver). It paints nothing. Two deliberate differences: a load that throws answers `loadFailed`, and after an engine trap (a Rust panic) every request is refused at once (`ed.worker.poisoned`), so a test fails instead of hanging. |
| Client                                                                                                                        | Real `CanvasClient`, through its `workerFactory`.                                                                                                                                                                                                                                                                                                                                                                                           |
| Shell registries                                                                                                              | Real (`createShellRegistries`), with the app's command, menu and keybinding sets and their real runners, registered as `main.tsx` registers them (keep the two in step), plus the shell's exported file commands.                                                                                                                                                                                                                           |
| Object registry                                                                                                               | The app's own (`src/object-model.ts`), re-armed per editor.                                                                                                                                                                                                                                                                                                                                                                                 |
| Scripts                                                                                                                       | Boa `paged.*` through `ed.script(src)` (the host-object bridge armed); `editor.*` / `demo.*` through `ed.automation` and `ed.runDemo(src)`, over a `__canvas`-shaped handle (`ed.canvas`, also on `globalThis.__canvas` while the editor is live).                                                                                                                                                                                          |
| Plugin hosts                                                                                                                  | `ed.host(manifest?)` and `ed.loadBundle(bundle)` (`createBundleHost` / `loadBundle` over the headless `PagedEditor`).                                                                                                                                                                                                                                                                                                                       |
| Keyboard                                                                                                                      | `ed.press("cmd+z")`: the real keybinding registry resolves the key against the live editor and runs the winner.                                                                                                                                                                                                                                                                                                                             |
| Shell state (document, selection, camera, tool, content selection, tool settings, screen mode, overlay signals, edit context) | Stand-ins with the same members (`ed.state`); a test sets `ed.state.editContext` to be inside a plugin content type.                                                                                                                                                                                                                                                                                                                        |
| Rendering, panels, dialogs                                                                                                    | Off. A command that opens a dialog, a picker or the assistant records it in `ed.opened`.                                                                                                                                                                                                                                                                                                                                                    |

`ed.dump()` is the canonical model dump (`modelDump`): the document meta, the
scene tree, every element's properties and path anchors, the document
collections, every story's content, every object address the engine lists,
and optionally every listed object's object-model properties. Equal models
dump to equal JSON (`canonicalJson`); `dumpDiff(a, b)` says where two differ.

## Cross-surface parity

`apps/editor/apps/canvas/tests/headless/parity/` performs every capability it
has a case for through every surface that reaches it, from the same
precondition, and asserts identical model dumps.

- **Capabilities** are the catalog's operations
  (`engine/core/crates/paged-introspect/catalog.json` `operations`, the wire's
  `Mutation` variants). `cases.ts` holds a case per operation it performs:
  the wire arguments that apply it to the parity fixture (`fixture.ts`), the
  setup that makes it applicable, the Boa named-function call, and, where an
  editor command performs the same edit from a selection, that command.
- **The reference** is the wire: `client.mutate({ op, args })`.
- **Surfaces and their doors** (`doors.ts`). A door is _named_ (the surface
  names the operation), _typed_ (the surface's typed-command door, arguments
  checked against the operation's schema) or _generic_ (the surface's raw
  door for any mutation):

  | Surface       | named                                                         | typed                                                                                                           | generic                |
  | ------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------- |
  | Editor UI     | a command run from a selection (`paged.object.group`)         | the typed-command dialog submitting `core.<op>` (`paged.core.<op>` entries, the `paged.core.runCommand` picker) |                        |
  | Plugin API    |                                                               | `host.objects.invoke("core.<op>")`                                                                              | `host.document.mutate` |
  | Boa `paged.*` | `paged.<op>(…)`                                               | `paged.invoke("core.<op>")`                                                                                     | `paged.batch([…])`     |
  | `editor.*`    | `editor.runCommand(id)`                                       | `editor.batch([{ op: "invoke" }])`                                                                              | `editor.mutate`        |
  | CLI `paged`   | `paged script` (the named function, natively)                 | `paged invoke <doc> <op> <args>`                                                                                |                        |
  | MCP           | the `run_script` tool of `paged mcp` (stdio, a local library) |                                                                                                                 |                        |
  | Viewer SDK    | none: it links no mutation crate                              |                                                                                                                 |                        |

- **In process**, every door starts from the fixture plus the case's setup
  and is compared with the reference dump. **The CLI** runs the real `paged`
  binary on the precondition saved as `.paged`, and its saved result is
  compared with the reference saved and reloaded. **MCP** is `paged mcp` over
  stdio, as a model drives it: the precondition imported into a local
  library, `open_document`, `run_script` with the case's Boa call,
  `save_document`, and the saved version fetched through `download_link`. Without a binary
  (`PAGED_CLI_BIN`, or `engine/core/target/{release,debug}/paged`, built with
  `cargo build -p paged-cli`), the CLI doors report
  `unavailable: paged-cli: …` (`PAGED_REQUIRE_PAGED_CLI=1` turns that into a
  failure). CI measures them on every run of `editor / tests`: its `paged-cli`
  job builds the binary once (`.github/actions/paged-cli`), the `checks` job
  runs the suite with it and requires it. It is the `paged` users install: since
  [PM-0021](../adr/PM-0021-the-native-paged-on-npm.md) npm's
  `@paged-media/paged` runs it (one platform package per OS and architecture,
  built from the same crate), so the CLI and MCP columns measure the shipped
  command line, and `PAGED_CLI_BIN` may name an installed one
  (`node_modules/@paged-media/paged-<platform>/bin/paged`). The Node CLI
  (`paged-node`, in the same package) is not a column of its own: what the
  native `paged` does too, `mcp` included, it hands to that binary, which
  `apps/cli/test/cli-native.spec.ts` checks, and for plug-ins it drives the
  engine through plugin-sdk's headless host, the Plugin API's doors
  ([extensions ADR 1119](../../platform/extensions/docs/adr/1119-the-native-paged-does-paged-nodes-work.md)).
- **Findings.** A door that disagrees with the reference is a finding,
  recorded in `findings.ts` (`<case> <door>` → id, what happens, what should).
  A defect runs as `test.failing`: it fails for the finding's reason today,
  and when the product is fixed the test passes, `test.failing` fails, and the
  entry is deleted with the fix. None is left. A difference an ADR decided
  (`decided`) is held as decided: its test passes on exactly the differences
  the entry lists. A disagreement not on record fails the suite. The findings
  so far:

  | Id    | What happens                                                                                                                                                      | Test                                   |
  | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
  | PAR-1 | each load with a fallback font keeps about 0.9 MB of wasm memory (a copy of the font)                                                                             | `tests/headless/engine-memory.test.ts` |
  | PAR-2 | **Fixed 2026-10-19 (`9e1659754`, editor ADR 248).** every document opened grows memory by about 4 MB: the client registers the default faces again                | `tests/headless/engine-memory.test.ts` |
  | PAR-3 | **Fixed 2026-10-20 (`df421f77e`, extensions ADR 332).** `paged.schema` answered the catalog's row shape, `host.objects.schema` and `editor.schema` another        | `parity/findings.ts`                   |
  | PAR-6 | **Decided 2026-10-20 (editor ADR 261): a documented difference.** Insert ▸ Rectangle and Insert ▸ Ellipse stroke the frame; every other surface's insert does not | `parity/findings.ts`                   |

  They sit with every other layer's in
  [conformance-findings-2026-10.md](conformance-findings-2026-10.md).

- **Engine traps.** A case that makes the engine panic poisons its wasm
  instance; the suite records the trap and continues on a fresh editor.
- **Gaps** (a surface with no door to an operation) and operations with no
  case are rows of the matrix, never test failures.
- **Reads.** The catalog's read functions (`reads.ts`: the collections,
  `documentMeta`, `tree`, `inspect`, `query`, `get`, `schema`) are asked
  through Boa, the plugin API, `editor.*` and the CLI and compared with the
  wire's answer (`paged.schema`, which has no wire read, with the plugin
  API's). Two representations are the same value by design and are unwrapped
  first: a wire `Value` (`{ type, value }`) and an object-model read
  (`{ kind: "value", value }`); a Boa function's JSON text is parsed.
- **paged's object model** (engine ADR 1322) has one implementation, the
  engine's `object_model.js`; plug-ins reach it as `host.model`, every call a
  `paged.*` run ([extensions ADR 1112](../../platform/extensions/docs/adr/1112-plugins-hold-pageds-object-model.md)).
  plugin-sdk's `test/model-parity.spec.ts` performs the same operations
  through a script and through `host.model` and compares every read and the
  document digest; the headless editor's `harness.test.ts` reaches it through
  the editor's client.
- **Fonts.** The suite's editor loads no default font and the CLI runs with
  `--no-default-font`: a font changes layout, never which surface reaches
  what, and the default faces cost memory on every load (findings PAR-1 and
  PAR-2, `tests/headless/engine-memory.test.ts`). Some 1,500 loads run in one
  process; the suite moves to a new wasm instance
  (`rebootHeadlessEngine`) before the 4 GB address space fills, and after
  an engine trap.

### The matrix

The run builds the matrix, operation × surface, and checks it against the
committed artifact: [surface-parity-matrix.json](surface-parity-matrix.json)
(what the check compares) and [surface-parity-matrix.md](surface-parity-matrix.md)
(what people read). A cell is the most specific door the surface has and what
the run measured through it:

| Symbol | Meaning                                                                  |
| ------ | ------------------------------------------------------------------------ |
| `=`    | parity: the model dump is identical to the wire reference's              |
| `≠`    | differs: a finding (its id beside it)                                    |
| `·`    | reachable but not run: no case for the operation yet, or (CLI) no binary |
| `–`    | no door: a gap                                                           |
| n t g  | the door kind measured: named, typed, generic                            |

A case marked `(no-op)` applied without changing the dump; its parity is weak
evidence. The summary table counts each surface's door kinds and statuses;
below it, the second axis: how many of the engine's message kinds the CLI
sends (the CLI's own gate, `paged-cli/tests/it/cli_surface.rs`).

Regenerate after a change that moves a cell:
`PARITY_WRITE=1 bun run test:headless` (from `apps/editor/apps/canvas`, with
the `paged` binary built, so the CLI column is measured). The check compares
everything else when the binary is missing.

### Adding a capability or a surface

- **A new catalog operation** appears as a row with no case (`·` on every
  surface that reaches it, `–` where none does) at the next regeneration, and
  the matrix check fails until the artifact is regenerated. Give it a case in
  `cases.ts`: wire args on the fixture (extend `fixture.ts` if it lacks the
  object), a `setup` when it needs one, and the `boa` call.
- **A new door** of an existing surface is an entry in `IN_PROCESS_DOORS` or
  `CLI_DOORS` (`doors.ts`) with its kind, `reaches` (derived from the
  surface's own list: the object registry's commands, the catalog's host
  functions, `paged ops --json`, the registered editor commands; never a hand
  list) and `run`; give it its `covers()` ids in `renderCovers` (`matrix.ts`).
- **covers()**: the gate reads string literals only, so the suite's ids are
  a GENERATED literal table, `parity/script-door.covers.generated.ts`,
  written with the matrix from the cases and doors the run executed
  (`PARITY_WRITE=1`). Regenerate it in the same commit as a case or a door.
- **A new surface** is a `SURFACES` entry (`matrix.ts`) and its doors.

## What every surface writes

The matrix compares edits. What a surface makes of a document is compared by a
table of its own (PM-0026 §6),
[`engine/core/docs/reference/surface-outputs.json`](../../engine/core/docs/reference/surface-outputs.json):
surface × form. The files are one of each kind Paged opens (IDML, `.paged`,
PowerPoint, Word, Excel); the forms are PDF, a page as PNG and SVG, `.paged`,
IDML, the file's own format, the package, the preflight report and the page
digests. The reference is the `paged` command. A cell is `same` (the same
bytes, for every file) or says what it is and why.

| Surfaces                                                                  | Test                                                             |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `paged script`, `paged serve`, `paged mcp`, `paged session`, `paged jobs` | `engine/core/crates/paged-cli/tests/it/surface_outputs.rs`       |
| the editor                                                                | `apps/editor/apps/canvas/tests/headless/surface-outputs.test.ts` |
| `paged-node`: it starts `paged`                                           | `apps/cli/test/cli-native.spec.ts`                               |
| the viewer: page digests                                                  | `engine/core/web/idml-viewer/test/bundle.test.ts`                |

Another application's file has a test before that one:
`apps/editor/apps/canvas/tests/headless/surface-sources.test.ts` opens Word,
PowerPoint, Excel, RTF, OpenDocument and CSV files with the module's bundle and
with `paged`, and holds the two documents, and the files written back from
them, to each other part by part.

A difference without a reason fails the test that measures it. Each of the
first two writes its own rows: `PAGED_UPDATE_GOLDEN=1 cargo nextest run -p
paged-cli --test it -E 'test(surface_outputs)'`, and `PARITY_WRITE=1` with the
second. A new surface or a new form gets its row or column there, and a surface
that lacks a form says so with the reason.

## What a module's commands do

[`module-commands.json`](../../engine/core/docs/reference/module-commands.json) lists the typed commands of the
built-in modules: `everywhere`, or that one stays with the open editor and why. (`paged-host`'s
`tests/it/modules.rs` writes it.) `apps/editor/apps/canvas/tests/headless/surface-commands.test.ts` holds the
first kind to one behaviour: chains of calls (`module-chains.ts`) run as the same script in the editor's
modules and in `paged script`, on the same document. Every answer, refusals and their codes included, and
the document left behind are compared, part by part. A command that runs everywhere and that no chain gets an
answer from fails the last test, unless its list names what holds it instead. A chain may also be a script the
native host's own test runs (`paged-host/tests/scripts/<module>`), as the drawing commands' are.

Left out of the comparison: times of the moment and ids made from them, how a zip or a PDF is packed, and the
earlier versions a workbook or a data session keeps beside the one the document names.

A new command of a module joins a chain. One that writes to the document and stays with the editor needs its
reason in `paged-host`.

The template fields of the modules are held the same way: `surface-fields.test.ts` fills every kind of field
(`module-fields.ts`) with fitting and unfitting values in the editor and with `paged`, and compares what the field
then says, the problem of a refused value and the saved document. A new field kind joins that list, or its last test
fails.

## The command line and scripting

The matrix above measures the catalog's operations through every surface. The
command line's commands are a second axis, held the same way (PM-0022 §2,
engine ADR 1323): **the command line and scripting are one surface.** A command
and the `paged.*` script that does the same call the same `paged-host`
function with the same option types (`paged-host-api`'s `OpenOptions`,
`PdfExportOptions`, `RenderOptions`, `PackageOptions`, `PlaceOptions`,
`NewDocument`), so their outputs are the same bytes.

The table is
[`engine/core/docs/reference/cli-script-parity.json`](../../engine/core/docs/reference/cli-script-parity.json),
generated from `paged-cli/src/parity.rs`
(`cargo run -p paged-cli --example emit-cli-script-parity`); its `summary` counts
each kind. It holds:

- **every command** of `cli.json` with its scripting counterpart —
  a `paged.*` function of the catalog or a member of the object model
  (`docs/reference/object-model.json`) — or the recorded reason it has none:
  a process mode or tool (`script`, `session`, `mcp`, `serve`, `ids …`,
  `jobs …`, `library …`, `gen …`, `diff`, `comments`, `describe`, `ops`), or
  pending with what closes it (`parts write` and `parts delete` are the
  modules' door);
- **every document-lifecycle function** of the catalog (`kind: document`)
  with its command, or why a command line has none (one document per command;
  a command's document closes when it ends);
- **every flag that fills a host option type**, mapped onto the type's fields
  and back, with the fields no flag fills and the flags that are no option
  (the document, the output, how a command prints) each with its reason.

`paged-cli/tests/it/cli_script_parity.rs` fails on a command or a function
with no counterpart and no reason, on a counterpart that does not exist, on a
pair with neither a conformance test nor a written reason, on a flag and a
field that do not map, and while the JSON is stale. The conformance tests are
in `tests/it/script_conformance.rs` and `script_conformance_pairs.rs`: each
runs its pair through the `paged` binary and through `paged script` on the
same fixture. Files are compared byte for byte and a `paged read … --compact`
with `paged.read(request)` as the same text; a report whose numbers crossed
JavaScript is compared as JSON.

### Adding a command or a lifecycle function

- **A new command** fails the parity test until it has a row in `parity.rs`: a
  scripting counterpart with a conformance test (or, in `UNTESTED` of
  `cli_script_parity.rs`, the reason it has none), or a process or pending
  reason. Then regenerate the JSON.
- **A new flag** that fills a host option type is mapped onto its field; a new
  field of an option type gets its flag or a recorded reason.
- **A new `paged.*` function of kind `document`** gets its command or a reason
  in `CAPABILITIES`.
