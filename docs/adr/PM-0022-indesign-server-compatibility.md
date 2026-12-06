# PM-0022 — paged serves InDesign Server's clients and scripts

- **Status:** Accepted 2026-12-06 (the owner's decision). The programme's progress is in
  [engine/core/docs/automation/status.md](../../engine/core/docs/automation/status.md).
- **Scope:** new engine crates: the generic `paged-host-api`, `paged-host`, `paged-serve`,
  `paged-jobs`, and the adapter crates `paged-compat-ids-*`; `paged-cli` (`serve`, `jobs`, and
  the adapter's `ids` subcommands); `tooling/oracle/indesign/scripting/`; engine records from
  1317 on.

## Context

Server-side publishing is commonly built on Adobe InDesign Server: a client sends a script to
the server over SOAP, the script opens a template, fills it, and exports PDF or images. Those
deployments hold years of scripts and client code. paged composes the same documents (IDML)
but offers none of InDesign Server's surfaces: no SOAP endpoint, no InDesign scripting object
model, and scripts that cannot open, save or export a document.

## Decision

### 1. Four surfaces, unchanged for the client

paged can stand in for InDesign Server, so existing clients and scripts work without changes:

1. **SOAP.** The `RunScript`, `BeginSession` and `EndSession` operations, on the port the
   server is started with, with InDesign Server's session semantics (a session is bound to its
   connection) and its result typing.
2. **ExtendScript.** `.jsx` scripts run unchanged against an InDesign-compatible scripting
   object model: `app`, documents and their collections, text, styles, find/change, place,
   export with PDF presets, `app.scriptArgs`, `File`/`Folder` over a sandboxed file system,
   `#include`.
3. **UXP scripts.** `.idjs` scripts reach the same object model through
   `require("indesign")`, and return through `require("uxp").script.setResult`.
4. **The cloud REST surface.** The job-based HTTP API of Adobe's hosted InDesign APIs
   (rendition, data merge, link remapping, document info, custom script bundles), served by
   paged.

One object model serves 2, 3 and the custom scripts of 4; one application host serves all four.

### 2. A generic core, InDesign compatibility as an adapter

The compatibility must not shape paged around one vendor's server. What InDesign Server's
clients need is built as paged's own capability first, under paged's names, for every paged
surface; the InDesign surfaces are an adapter that maps onto it.

- **The generic core** is a document host that keeps several documents open, saves, closes,
  exports by named export profile, resolves links and fonts, and gives scripts a sandboxed file
  system; a server runtime with instances, sessions, isolation and supervision that protocols
  plug into; and an asynchronous job model with assets in and out by URL. paged's own surfaces
  use them: the CLI, MCP, a paged HTTP API, and `paged.*` scripts.
- **paged's own object model.** paged scripting gets an object model of its own, in paged's
  vocabulary: documents opened, saved, exported and closed from a script; object references and
  collections; operations over every item of a collection; properties read and written as a
  whole; values in a chosen measurement unit. It is generated from the scripting catalog's object
  kinds and property schemas, so it grows with paged's capabilities, and the same model reaches
  plug-ins through plugin-sdk and `paged-node`.
- **The CLI and scripting are one surface.** Every document-level capability of the `paged` CLI
  (open, render, export, package, place, template fill, data apply, the reads) is reachable
  from a paged script, and every document capability a script gains has its CLI command. Both
  call the same `paged-host` functions; options are defined once in `paged-host` and both the
  CLI's flags and the scripts' option objects are derived from that one definition, so names,
  defaults and validation cannot drift; errors are the same errors, mapped to the CLI's exit
  codes. A generated table pairs every command of `cli.json` with its scripting counterpart and
  fails CI when one has none without a recorded reason (the process modes, such as `serve`,
  `mcp` and `session`, are the recorded exceptions). Conformance tests run each pair through
  both doors on the same fixtures and compare the outputs byte for byte. This extends the
  surface-parity programme of `docs/development/surface-parity.md` from the catalog's operations
  to the CLI's commands, and the InDesign adapter inherits it: what a script can do through the
  adapter, paged's CLI and paged's scripts can do too.
- **The adapter** (`paged-compat-ids-*`) holds only what is InDesign's alone: the mapping of
  InDesign's class, member and enumeration names onto paged's object model, the ExtendScript
  extras (`$`, `File`/`Folder`, `#include`) and the UXP entry points, the SOAP protocol, the
  cloud REST routes and schemas, Adobe's preset names and `.joboptions`, InDesign's text
  indexing and ruler origin, its enumeration and error numbers, object specifiers and its GREP
  dialect.
- **Dependencies point one way.** The adapter depends on the core, never the reverse; a CI check
  fails when a crate outside `paged-compat-*` depends on one inside it.
- **Capability first.** When the adapter needs something paged cannot do, the capability is added
  to paged's generic API (the host, the wire mutations, the scripting catalog) with paged's
  semantics, documented and usable by paged's own scripts, plug-ins and CLI; the adapter only maps
  names, units, offsets and numbers onto it. The adapter reaches documents through these public
  surfaces only.
- Another product's compatibility could later be added as a further adapter on the same core.

### 3. IDML, never INDD

paged reads IDML and its own `.paged`, not the binary `.indd`. `paged ids converter` emits a
script customers run in their own InDesign to convert their templates once. Opening an `.indd`
or `.indt` path opens a sibling IDML (`<name>.indd.idml`, then `<stem>.idml`) under the
requested name, or fails with an error that names the converter. Saving to an `.indd` path
writes `.paged` bytes, which paged reopens.

### 4. Where it lives

All in `engine/core`'s workspace.

| Crate | Layer | Role |
|---|---|---|
| `paged-host-api` | core | The document-host interface (wasm-clean): open several documents, save, close, export by profile, assets, fonts, a sandboxed file system, console. |
| `paged-host` | core | Its native implementation, which the CLI, MCP, the servers and paged's scripts use, so every surface opens, links and exports through one path. |
| `paged-serve` | core | The one HTTP server and runtime: listening, keep-alive, chunked bodies, connection identity with per-connection state, instances, sessions, queues, child-process isolation, supervision, logs. Protocols plug in as services (a plain request, connection-context and response interface) and never open a socket of their own. It is the only crate that uses an async HTTP stack (hyper 1 with tokio); a CI check keeps it out of the wasm builds. |
| `paged-jobs` | core | Asynchronous jobs: submit, status, assets in and out by URL, a working folder per job. |
| `paged-compat-ids-dom` | adapter | InDesign's scripting object model as a mapping onto paged's, with the ExtendScript and UXP layers, in `paged-script`'s sandbox. |
| `paged-compat-ids-soap` | adapter | The SOAP protocol as a service of `paged-serve`: the codec, the WSDL, the result typing, InDesign Server's sessions bound to their connection, and its command-line flags mapped onto the server's settings. No HTTP code of its own; the codec is fuzzed. |
| `paged-compat-ids-cloud` | adapter | The cloud REST routes and schemas, a service of `paged-serve` mapped onto `paged-jobs`. |
| `paged-compat-ids-census` | adapter | The tool that measures which parts of the object model scripts use, and the coverage ratchet. Never linked into a product. |

paged's own surfaces are `paged serve` (paged's HTTP API, successor of `engine-serve`'s `/run`)
and `paged jobs serve`; the adapter adds `paged ids serve` (InDesign Server's command line and
SOAP), `paged ids run`, `paged ids wsdl`, `paged ids converter`, and the cloud routes on the job
server. All are subcommands of the native `paged`, so they ship in the platform packages of
[PM-0021](PM-0021-the-native-paged-on-npm.md).

### 5. Compatibility without copying

- Product names are used nominatively only: paged is "compatible with InDesign Server scripts
  and clients"; no binary, package or product is named after Adobe's.
- The repository holds no Adobe file: no WSDL, SDK header, sample script, scripting dictionary
  dump or documentation copy. The WSDL and the object model's description are written by us
  from public documentation and from behaviour observed in InDesign; element and member names
  appear because interoperability requires them.
- `.jsxbin` is not decoded; AppleScript, VBScript and CORBA are refused with a clear error.

### 6. Coverage is measured, by use

The scripting object model has about a thousand classes. It is built in the order real scripts
use it: a census of openly licensed public scripts (only derived counts are committed, never
the scripts) and the owner's production scripts (in the private corpus, reached through
`PAGED_CORPUS_DIR`; without it the lanes report `unavailable`, never pass) weight the members.
Coverage and conformance are ratchets that only rise. A member paged does not support throws an
error shaped like InDesign's and is counted; nothing is a silent no-op.

### 7. InDesign desktop is the oracle

The same script runs in InDesign desktop (driven as in `tooling/oracle/indesign/`) and in paged;
the return value, console output, a state dump taken by the same script in both, and the
exported PDFs (through `paged-fidelity`'s thresholds) are compared. CI replays the committed
recordings; recording, and the private corpus, run locally.

## Consequences

- The work is phased in [engine/core/docs/automation/status.md](../../engine/core/docs/automation/status.md);
  each phase lands on main on its own, with its tests.
- paged itself gains a multi-document host, links resolved from disk, system and per-document
  fonts, named export profiles, JPEG export, a server runtime, a job API and a Rust data merge:
  capabilities of every paged surface, which the adapter merely maps.
- `paged-script` turns on Boa's Annex B (web-legacy syntax), which ExtendScript relies on
  (amends engine ADR 001).
- Non-goals: reading or writing INDD, `.jsxbin`, AppleScript and VBScript, CORBA, InDesign
  plug-ins, EPUB and HTML export, books (`.indb`), byte-identical PDFs.
