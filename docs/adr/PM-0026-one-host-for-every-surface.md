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
6. **Checked mechanically**: a table of surface × form runs on shared files and compares bytes
   ([surface-outputs.json](../../engine/core/docs/reference/surface-outputs.json); how, in
   [surface-parity.md](../development/surface-parity.md)). A cell that is not `same` needs a
   recorded reason. The modules' commands run as the same script in the editor and in `paged`, and their
   answers and documents are compared.
7. **What stays in the user interface:** tools, handles, panels, previews of a gesture. A command
   that writes to the document is an engine operation with a `paged.*` name.

## State

| Surface | Its way to the engine | Still to do |
|---|---|---|
| `paged` commands, `paged script`, `serve`, `jobs`, `mcp`, `session`, SOAP, cloud routes | `paged-host` | none known |
| `paged-node` | the native `paged` for what both do and for every file; a JavaScript host for plug-ins (extensions ADR 1119) | the plug-in host finds no font for a family set after the document was opened |
| Editor | the engine in a worker, which also has the composites, find and replace, the presets and the checks | none known; what a tool shows while it is dragged is drawn beside the engine |
| Viewer | the engine session, held to `paged render` by page digest (engine ADR 1525) | none known |
| Modules' files and operations | crates the host links and the bundles call, as wasm or through the engine | none known; a command that needs the open editor is named with its reason in `module-commands.json` |
| `apps/server` | the engine lane of ADR 953; the store tools of `paged mcp` (engine ADR 1524) | none known |

## Cost

What the modules' files and operations add where they now are (release builds on CI: before
the first phase, `1a8d36a2a`, and after the last):

| Artifact | Before | After |
|---|---|---|
| native `paged`, macOS arm64: the file / packed | 129.5 / 52.6 MB | 184.2 / 75.9 MB |
| the engine's wasm in the editor | 53.0 MB | 47.8 MB |
| introspection wasm | 24.6 MB | 26.2 MB |
| viewer wasm | 19.7 MB | 20.4 MB |

The native program carries the readers and writers of every module and a layout engine for HTML.
The engine's wasm is smaller although drawing's operations were added to it: the reader of an
editing operation is compiled once instead of six times.
The viewer's growth is its fallback face.
