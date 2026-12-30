# 1539: The modules' commands and objects without an editor

- Status: Accepted 2026-12-30
- Extends: engine ADRs 131 and 132 (addresses, values), 187 (typed core commands), 1317 (one host);
  extensions ADR 323 (the script host bridge); applies PM-0026

## Context

A module declares its objects and typed commands in its manifest, and the plug-in host's registry
answers for them in the editor: `paged.invoke("media.paged.sheet.command.sortRange", …)`,
`paged.set("plugin:media.paged.sheet/cell/Sheet1!B4", …)`. A script on the command line, in a job, on
`/run` or in MCP had no registry. The same call threw `noHost`, and so did `core.<op>`, although the
engine is all it needs.

## Decision

1. **`paged-host` has the registry** (`paged-host/src/modules`), with the names, argument types, codes and
   results of the plug-in host's. `DocumentHost::object_call` is its door. Scripts reach it through
   the bridge they already use, the command line through `paged invoke`, `get`, `set`, `query` and `ops`.
2. **The manifest is the one declaration.** The host builds the bundle's `manifest.json` and its schema files
   in and checks every argument and value against them, defaults included. The value types have two readers,
   this one and the plugin SDK's; one file of cases (`value-type-cases.json`) holds both, reasons included.
3. **`core.<op>` is one table** for both registries, generated from the wire's schema by the extensions'
   `gen-core-commands.mjs`: arguments, what is no command, and what a command makes.
4. **A module answers with its Rust.** It implements `Module`: read a property, list a kind, carry out a list
   of writes, run a command. The editor's bundle calls the same functions through its wasm. What needs
   only the document is an engine operation instead (engine ADR 1529) and belongs to no module.
5. **A call is one undo step and all or nothing.** The registry groups what a module's call changed, and
   takes it back when the call fails.
6. **What only the editor can do says so.** A command that opens a panel or acts on what is selected
   on screen is listed by its module with the reason, `paged ops` prints it, and calling it is refused
   with the code `unmapped`. `paged_host::modules::register` lists every declared command and kind
   as answered here or not, with the reason; a test compares it with
   `docs/reference/module-commands.json`.

## Consequences

- A script gives the same result in the editor and on every headless surface, or a stated reason.
- `noHost` is left for a script the engine runs with no host at all (`ExecuteScript` without `hostObjects`).
- Bytes in arguments and results are base64 text; on the command line `"@path"` reads a file and
  `--result-out` writes one.
- A selector may filter a module's objects by their properties (`plugin:…/cell[value="7"]`).
