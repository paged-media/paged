# ADR PM-0026 — One application host for every surface

- **Status:** Accepted 2026-12-29. Carried out in phases; the table says where each surface is.
- **Scope:** every surface that opens, changes or writes a document: the editor, the native
  `paged` (command line, `serve`, `jobs`, `mcp`, `session`), scripts, SOAP and the cloud routes,
  `paged-node`, `apps/server`, the viewer. Builds on PM-0014 (placement) and engine ADR 1317.

## Context

Layout, the display list, the PDF writer, the mutation door, data merge, barcodes and colour
exist once, in the engine. The way to them did not. The command line, scripts, `serve` and jobs
share `paged-host`; the MCP server, the NDJSON session, `paged-node` and the viewer each opened,
configured and wrote documents their own way, and modules read and wrote their file formats in
JavaScript only. The same job came out differently from two doors, or was missing behind one.

## Decision

1. **`paged-host` is the one application host.** A surface maps its names onto the host's
   operations and options. It opens, renders, exports, packages, fills and checks nothing itself.
2. **In the browser** the same functions live in crates the wasm engine links. What needs the
   file system, the network or installed fonts is given to them.
3. **A capability is written once**, at the lowest layer every consumer reaches (PM-0014). A
   TypeScript version of something the engine does is removed, not kept in step.
4. **Options have one type and one spelling.** An unknown option is refused.
5. **A surface that lacks a capability says so**, in its report, until it has it.
6. **Checked mechanically**: a table of capability × surface runs on shared fixtures and compares
   bytes or digests. An empty cell needs a recorded reason.
7. **What stays in the user interface:** tools, handles, panels, previews of a gesture. A command
   that writes to the document is an engine operation with a `paged.*` name.

## State

| Surface | Its way to the engine | Still to do |
|---|---|---|
| `paged` commands, `paged script`, `serve`, `jobs`, SOAP, cloud routes | `paged-host` | page rendering, template fill, data runs and fetch policy in one place each |
| `paged mcp`, `paged session` | the engine's messages | run on the host |
| `paged-node` | its own TypeScript | shared commands run the native `paged`; JavaScript only for plug-ins |
| Editor | the engine in a worker | composites, find and replace, presets and checks from the engine |
| Viewer | the engine session | fallback face, profiles, diagnostics as the host has them |
| Modules' files and operations | JavaScript bundles | readers, writers and actions in crates the host links |
| `apps/server` | the engine lane of ADR 953 | the shared store tools |
