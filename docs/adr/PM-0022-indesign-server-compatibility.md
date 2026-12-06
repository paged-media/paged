# PM-0022 — paged serves InDesign Server's clients and scripts

- **Status:** Accepted 2026-12-06 (the owner's decision). The programme's progress is in
  [engine/core/docs/automation/status.md](../../engine/core/docs/automation/status.md).
- **Scope:** new engine crates `paged-host`, `paged-ids-dom`, `paged-ids-census`, `paged-soap`,
  `paged-automation`, `paged-jobs`; `paged-cli` (the `ids` and `jobs` subcommands);
  `tooling/oracle/indesign/scripting/`; engine records from 1317 on.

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

### 2. IDML, never INDD

paged reads IDML and its own `.paged`, not the binary `.indd`. `paged ids converter` emits a
script customers run in their own InDesign to convert their templates once. Opening an `.indd`
or `.indt` path opens a sibling IDML (`<name>.indd.idml`, then `<stem>.idml`) under the
requested name, or fails with an error that names the converter. Saving to an `.indd` path
writes `.paged` bytes, which paged reopens.

### 3. Where it lives

All in `engine/core`'s workspace:

| Crate | Role |
|---|---|
| `paged-host` | The application host: several open documents per instance, the file-system policy, links, fonts, presets, export, place, package, merge. `paged-cli` uses it too, so every surface opens, links and exports through one path. |
| `paged-ids-dom` | The scripting object model and its ExtendScript and UXP layers. Wasm-clean: all I/O goes through the session trait it defines, which `paged-host` implements. |
| `paged-ids-census` | The developer tool that measures which parts of the object model scripts use, and the coverage ratchet. Never linked into a product. |
| `paged-soap` | The SOAP codec and the WSDL. Pure; fuzzed. |
| `paged-automation` | The server process model: command-line flags, configurations, instances, sessions, supervision, logs. The only crate that uses an async HTTP stack (hyper 1 with tokio); a CI check keeps it out of the wasm builds. |
| `paged-jobs` | The cloud REST adapter. |

The surfaces are subcommands of the native `paged` (`paged ids serve`, `paged ids run`,
`paged ids wsdl`, `paged ids converter`, `paged jobs serve`), so they ship in the platform
packages of [PM-0021](PM-0021-the-native-paged-on-npm.md).

### 4. Compatibility without copying

- Product names are used nominatively only: paged is "compatible with InDesign Server scripts
  and clients"; no binary, package or product is named after Adobe's.
- The repository holds no Adobe file: no WSDL, SDK header, sample script, scripting dictionary
  dump or documentation copy. The WSDL and the object model's description are written by us
  from public documentation and from behaviour observed in InDesign; element and member names
  appear because interoperability requires them.
- `.jsxbin` is not decoded; AppleScript, VBScript and CORBA are refused with a clear error.

### 5. Coverage is measured, by use

The scripting object model has about a thousand classes. It is built in the order real scripts
use it: a census of openly licensed public scripts (only derived counts are committed, never
the scripts) and the owner's production scripts (in the private corpus, reached through
`PAGED_CORPUS_DIR`; without it the lanes report `unavailable`, never pass) weight the members.
Coverage and conformance are ratchets that only rise. A member paged does not support throws an
error shaped like InDesign's and is counted; nothing is a silent no-op.

### 6. InDesign desktop is the oracle

The same script runs in InDesign desktop (driven as in `tooling/oracle/indesign/`) and in paged;
the return value, console output, a state dump taken by the same script in both, and the
exported PDFs (through `paged-fidelity`'s thresholds) are compared. CI replays the committed
recordings; recording, and the private corpus, run locally.

## Consequences

- The work is phased in [engine/core/docs/automation/status.md](../../engine/core/docs/automation/status.md);
  each phase lands on main on its own, with its tests.
- The engine gains a multi-document host, links resolved from disk, system and per-document
  fonts, PDF presets, JPEG export and a Rust data merge, which the CLI and the editor's
  headless paths share.
- `paged-script` turns on Boa's Annex B (web-legacy syntax), which ExtendScript relies on
  (amends engine ADR 001).
- Non-goals: reading or writing INDD, `.jsxbin`, AppleScript and VBScript, CORBA, InDesign
  plug-ins, EPUB and HTML export, books (`.indb`), byte-identical PDFs.
