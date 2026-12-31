# ADR 1323 — Scripts open, save and export documents on the application host; one budget mechanism; the CLI and scripting are one surface

- **Status:** Accepted 2026-12-06. Amended 2026-12-07 by [ADR 1327](1327-indesign-documents-are-pageds-own-objects.md):
  paged's export profiles are defined once in `paged-host-api` (`profiles.rs`), and the test host
  offers them.
- **Scope:** `paged-script` (`budget.rs`, `host.rs`, `documents.rs`, `outcome.rs`,
  `segment.rs`; `run_on_host`), `paged-action` (`evaluate_sliced`, `Deadline::passed`),
  `paged-host-api` (`options.rs`: the option types; `NewDocument.size`; the trait's `render`,
  `package`, `place`, `fill_template`, `read`), `paged-host` (`app/`: `App`, `MountFs`;
  `profiles.rs`, `template.rs`, `reads.rs`; `package::into_folder`, `link::place_file`),
  `paged-canvas` (`CanvasModel::digest_report`), `paged-canvas-wasm` (`ScriptBudget::from_wire`),
  `paged-cli` (`paged script` on `App`, `--mount`, `--mount-read-only`, an optional DOC; `--profile`,
  `--bleed`, `--downsample-ppi`, `--color-policy`; `paged new --pages`, `--facing`; `parity.rs`,
  `docs/reference/cli-script-parity.json`). Phase 1, core track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md) (§2: the multi-document
  host, "the CLI and scripting are one surface"); builds on
  [ADR 1317](1317-paged-host-the-application-host-every-surface-uses.md) and
  [ADR 1319](1319-scripts-share-one-sandbox-and-reach-documents-through-a-generic-host.md).

## Context

ADR 1319 gave the engine one sandbox and a generic document host, `DocumentHost`, with a test
implementation; ADR 1317 moved what every surface does with a document into `paged-host`. Three
things were left. `paged-script` still checked its wall clock only when a script called the host,
so a busy loop that called nothing ran until the loop budget stopped it, while `paged-action`'s
sliced run already read the clock between slices: two mechanisms for one budget. No real host
implemented `DocumentHost`, so a `paged.*` script could not open, save, export or close a
document; `paged script` authored the one document it was given. And PM-0022's rule — every
document capability of the command line reachable from a script, both through the same host
functions with the same options, held by a table and byte-for-byte tests — had nothing that held
it.

## Decision

### 1. One budget mechanism

A `paged.*` run evaluates through `paged_action::js::evaluate_sliced` (`run_sliced` split into the
parse and the sliced evaluation): in slices of Boa's instruction budget, the whole run held to the
work its loop budget buys, the host's clock read between slices. The same `Deadline` is asked at
every host-function entry, for what runs inside one instruction (a built-in's callback, a promise
job, which meet no slice boundary). A busy loop that never calls the host is stopped by the clock
(`WallClock`); nested loops that each stay under Boa's per-frame limit are stopped by the
whole-run budget (`Iterations`). The limits, their defaults and the budget-kind classification are
unchanged; `ScriptBudget::from_wire` is the one mapping of the wire's budget, which the dispatcher
had its own copy of.

### 2. The application host

`paged_host::App` implements `DocumentHost`: several documents open at once, one `DocSession`
(one `WorkerCore`) each, all on the thread that holds the `App`. It opens (with the host's assets
and what the call's options add), creates, saves (by extension: `.idml` IDML, anything else
`.paged`), saves a copy, closes, exports (PDF, IDML, `.paged`, PNG), renders, packages, places a
file and fills a template — each through the function the command line's command calls
(`export::export`, `render::render_pages`, `package::into_folder`, `link::place_file`,
`template::fill`), so a command and a script that does the same are one implementation. Files are
reached through `MountFs`: native folders mounted at sandbox paths, read-only or read-write, the
deepest mount serving a path; a path no mount holds does not exist, a write below a read-only
mount is denied. It keeps the console, the per-adapter state slot (`HostState`) and the documents
for the host's session.

The option types — `OpenOptions` (with `copy`), `PdfExportOptions` (with `profile`),
`RenderOptions`, `PackageOptions`, `PlaceOptions`, `NewDocument` (with `size`) — are plain serde
data defined once in `paged-host-api`, where the wasm-clean script runtime reaches them;
`paged-host` re-exports each where it always named it and keeps what reads files
(`OpenOptionsExt`). The command line's flags fill them; a script's option object deserialises into
them, an unknown key refused.

paged's export profiles are paged's own: `standard`, `print`, `print-marks`, `screen`
(`profiles.rs`), named by `PdfExportOptions.profile`, a field set away from its default winning
over the profile's. Another product's preset names are an adapter's to map onto them.

### 3. The document lifecycle in `paged.*`

`paged_script::run_on_host(host, source, budget, clock)` runs a script on a `DocumentHost`: every
`paged.*` call acts on the document an object reference selects (`paged.selectDocument`), else the
active one (kept in the host's state slot for the session); a document function with no document
throws. The run is one undo step per document it wrote. New functions, catalogued: `paged.open`,
`paged.create`, `paged.documents`, `paged.activeDocument`, `paged.activateDocument`,
`paged.selectDocument`, `paged.documentInfo`, `paged.saveDocument`, `paged.closeDocument`,
`paged.exportDocument`, `paged.renderDocument`, `paged.packageDocument`, `paged.placeFile`,
`paged.fillTemplate`, `paged.exportProfiles` (kind `document`), and the reads `paged.read`,
`paged.digest`, `paged.templateFields`. A host error throws with its kind as `.code`. Inside one
document (the editor's scripts) the one document is open as handle 0 and what needs a host throws
`noDocumentHost`.

`paged script` runs on `App`: DOC is optional (`paged script [DOC] <SCRIPT>`; a lone document
argument is still refused as a missing script); given, it is open and active when the script
starts, and `-o`/`--render` write it as before; without it they write the document the script
left active. `--mount VPATH=DIR` and `--mount-read-only VPATH=DIR` name the sandbox; without them
the working directory is `/`, read-write.

### 4. The CLI and scripting are one surface

`paged-cli/src/parity.rs` pairs every command of `cli.json` with its scripting counterpart (a
catalog function or an object-model member) or records why it has none: a process mode or a tool,
or a pending gap with what closes it. It pairs every lifecycle function with its command or a
reason, and maps every flag that fills a host option type onto the type's fields and back.
`docs/reference/cli-script-parity.json` is generated from it. Tests fail on a command or a
function with no counterpart and no reason, on a counterpart that does not exist, on a flag and a
field that do not map, and while the file is stale. The conformance tests run each pair that
names one through the `paged` binary and through `paged script` on one fixture and compare the
outputs byte for byte.

To make each pair one implementation: the engine's reads go through `paged_host::reads` (an
allowlist of the wire requests that only answer), which `paged read` sends its subcommands through
and the host's `read` door answers a script's `paged.read(request)` with — the same reply text
`paged read --compact` prints; the digest is `CanvasModel::digest_report`, for `paged digest`, the
NDJSON session and `paged.digest()`; a package into a folder (new or empty, made, taken back on a
failure) is `package::into_folder`; `paged new` creates through `App`.

## Evidence

- `crates/paged-script/tests/script_budgets.rs`: a busy loop with no host call (three shapes) is
  stopped by the clock within a few reads; nested loops are stopped by the whole-run budget; the
  existing budget tests unchanged but for the two whose loop now runs on a clock that stands still
  (a slow build could otherwise reach the 2 s deadline first).
- `crates/paged-host/tests/it/app.rs`: documents open, save and close through the sandbox (a
  read-only mount refuses a save in place, an untitled copy keeps no path, a path outside the
  mounts does not exist); exports go through the command line's functions (a PDF through the
  host equals one written by `export_file`; profiles; an unknown profile; PNG); a new document is
  sized; a script opens, exports, saves and closes documents; a script with no document says so;
  every document a run writes is one undo step. `app::mounts` unit tests: mounts map paths and
  guard writes, the deepest mount serves.
- `crates/paged-script/tests/it/host_functions/lifecycle.rs`: a row per lifecycle function, on
  the test host and inside one document.
- `crates/paged-cli/tests/it/cli_script_parity.rs` and `script_conformance.rs`: the table's gates;
  `export` (PDF, IDML, `.paged`, a profile), `render`, `package`, `new`, `place`, `set`,
  `template fill`, `template fields` and the reads (`read layers`, `collection`, `frame-chain`,
  `story-content`, `element-properties`, `element-geometry`, `digest`, `query`) byte for byte.
- `crates/paged-cli/tests/it/golden_document.rs`: `paged script` with no DOC creates, opens, saves
  and exports; a path that leaves the sandbox and a call with no document are refused. The
  goldens of the commands whose help gained flags were regenerated for those additions only.

## Consequences

- `cli.json` changes by additions (the new flags) and one documented change: `paged script`'s DOC
  is optional (`required: false`).
- `NewDocument`'s default is a Letter page, as `paged new`'s default size always was.
- `DocumentHost` gained `render`, `package`, `place`, `fill_template` and `read` with an
  `Unsupported` default; `PdfSettings::Options` carries `PdfExportOptions`. The test host refuses
  open options other than `copy` rather than ignoring them.
- `read` takes the request as JSON and answers the reply's JSON text: the host (de)serializes the
  wire's types. Typed, `paged-script` instantiated that code a second time in the engine's wasm
  (beside the dispatcher's), over a megabyte; the canvas wasm stays within its size budget.
- Five commands are recorded as pending in the parity table: `data batch`, `data bindings` and
  `data apply` (paged.data's session lives in `paged-cli` until the Rust data merge, PM-0022
  Phase 5) and `parts write`, `parts delete` (the modules' door).
- A wasm host (the editor's worker) keeps evaluating scripts on one model; a server keeps an `App`
  per session: `paged serve` one per call, its sandbox the call's scratch directory (engine ADR
  1324), and `paged ids` one per instance, its sandbox the working directory (engine ADR 1325).
  `AppOptions::console` says where what scripts print through the host goes: kept for a command,
  echoed or dropped by a server. `export::export_wire` is the export with the wire's PDF options,
  which `export` reaches after resolving paged's; `template::fill_as` the fill in a named role.

## Amendment (2026-12-13): a data apply is one step

A host session's data apply is one undo step, and an apply that stops on an error takes back what
it wrote ([ADR 1383](1383-a-data-run-is-released-whole-or-withheld.md)), as the XML import does.

## Amendment (2026-12-31): scripts write a document's parts; the table has no pending pair

`paged.writePart(path, content)` and `paged.deletePart(path)` (`document.writePart`,
`document.deletePart`) are `paged parts write` and `paged parts delete`: they write and delete a
part of the `.paged` container, under `paged/`. `content` is the part's text, or its bytes. As for
the modules, a part is not of the undo history. A part is its plug-in's state in the document, as
the plug-in's label is, and a script writes it under the label's rules: the session's role needs
`document.metadata` (a filler has it only where a field of that plug-in gives it), and a run that
acts for a plug-in (`paged.runAs`) writes that plug-in's parts only. A refusal throws.

With them every command has its scripting counterpart or is a process mode, so `Counterpart::Pending`
is gone from `parity.rs`: a new command is paired in the change that adds it.
