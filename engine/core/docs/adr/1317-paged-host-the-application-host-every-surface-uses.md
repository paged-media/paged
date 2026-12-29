# ADR 1317 — `paged-host` is the application host every surface uses

- **Status:** Accepted 2026-12-06.
- **Scope:** new crate `crates/paged-host`; `paged-cli` (`engine.rs`, `options.rs`, `export.rs`,
  `render.rs`, `place.rs`, `package.rs`, `script.rs`, `session.rs`, `engine_serve.rs`, `mcp.rs`;
  `link.rs` moved whole). No wire, model or protocol change; `cli.json` and the command line's
  output are unchanged. Phase 0 of [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md),
  whose rule "the CLI and scripting are one surface" this record carries out for the host.

## Context

Everything a paged surface does with a document besides parsing its own requests lived in
`paged-cli`: the engine session (`Session`, the dispatch through `WorkerCore`), opening a document
in the one order that works (fonts registered before the load, the CMYK profile resolved
`--cmyk-profile` → `PAGED_CMYK_PROFILE` → the declared profile and made the working space after
it), link resolution, embedding a script's links, placing a file in a frame, export, render and
package. The NDJSON session, `engine-serve` and the MCP server reached them because they live in
the same crate; a surface outside it (a server, a script that opens and exports documents) would
have had to copy them.

Two copies had already grown inside the crate. Link resolution was written twice, with different
rules: `link.rs` (a script's links) tried every base and returned only files that exist, and
sliced a `str` at a byte index, so a `%` before a multi-byte character panicked; `package.rs`
refused non-`file` schemes and returned paths unchecked. The NDJSON session carried its own copy
of the IDML, `.paged` and PDF exports and of the page render.

And the options were clap's: the PDF standard's default, the render resolution's, the page range
and transform grammars and their checks were flag attributes or lived next to the flags, where a
script could not reach them.

## Decision

### 1. One crate, the generic host

`paged-host` is the generic application host every surface uses: the command line and its NDJSON
session, `engine-serve`, the MCP server, and paged's own scripts as they come to open, render and
export documents. It speaks paged's vocabulary (documents, fonts, link resolution, export options)
and nothing else; compatibility adapters, crates named `paged-compat-*`, build on it and do not
shape it. It defines no host trait: the document-host trait every surface programs against lives
in its own wasm-clean crate (`paged-host-api`), which `paged-host` implements in a later phase.
Native only (it reads and writes files); no clap.

Its public surface:

| Module | Items |
|---|---|
| root | `DocSession` (`new`, `with_sink`, `send`, `model`, `run_script`, `open`, `open_bytes`, `register_fonts`, `registered_fonts`, `warn_if_nothing_shaped`, `notice`, `take_notices`); `Notice`, `NoticeSink`; `OpenOptions`, `FontBinding`, `BUNDLED_FONT`, `check_cmyk_icc`; `Error`, `ErrorKind`, `Result`, `ResultExt`; `expect_reply!` |
| `link` | `LinkResolution` (`new`, `beside`, `resolve`), `link_path`; `PlaceOptions`, `parse_transform`, `frame_address`, `check_placeable`, `place` → `Placed`, `place_bytes`, `place_svg`, `place_psd_layers` → `PlacedItems`, `frame_box`; `embed_links` → `EmbeddedLinks` |
| `export` | `ExportFormat` (`parse`, `for_path`), `PdfExportOptions` (`wire_options`), `DEFAULT_PDF_STANDARD`, `parse_page_range`; `export`, `export_idml` → `IdmlExport`, `export_paged`, `export_pdf` → `PdfExport` |
| `render` | `RenderOptions`, `DEFAULT_DPI`, `DEFAULT_PAGE`, `resolve_page`, `snapshot`, `render_pages` → `RenderedPage` |
| `package` | `PackageOptions`, `build` → `Packaged` (the report as JSON and as text), `FONTS_DIR`, `LINKS_DIR` |

A `DocSession` is one document's session: one `WorkerCore` on one thread (`CanvasModel` is not
`Send`). A later phase adds the application object that holds several of them; it is not built
here.

### 2. Options are defined once

`OpenOptions`, `PdfExportOptions`, `RenderOptions`, `PackageOptions` and `PlaceOptions` are plain
structs with serde (camelCase keys, defaults for absent keys, an unknown key refused), their
defaults and their checks in the host. The command line's flags fill them (`DocumentOptions::host`,
`PdfOptions::host`); a script's or a request's option object deserialises into the same types.
The clap attributes name the host's constants (`DEFAULT_PDF_STANDARD`, `DEFAULT_DPI`,
`DEFAULT_PAGE`), so the defaults exist once and `cli.json` does not move. The clap structs stay,
mapped field for field rather than generated from the host's: their doc comments are the help
text `cli.json` and the golden transcripts record, word for word. The checks keep the
command line's words (`--bleed wants four lengths in points`, `--cmyk-profile … is neither a file nor an
installed profile`), the flags being the options' documented spelling. `PdfExportOptions` also
carries the bleed, the downsampling resolution and the colour policy, which no flag sets yet.

The NDJSON session's `export` took `ExportPdfWireOptions` until ADR 1518; it takes the options above.

### 3. One error type

The host answers with `paged_host::Error`: a kind (`Invalid`, `Io`, `Engine`), the message, and
the causes under it. `Display` is the outermost sentence and `source()` walks the causes, so a
caller that reports the chain prints what the command line always printed. The command line maps
every kind to its error status (1), as before; a script maps a kind to an exception, a service to a
status. `expect_reply!` answers `Engine` errors in the engine's words.

### 4. Notices

What the host says while it works without failing — a profile `PAGED_CMYK_PROFILE` overrode, a
declared profile no installed one matches, text no font answered for, what IDML could not carry,
the PDF writer's lines — is a `Notice`, delivered to the session's `NoticeSink`: standard error at
the moment it arises (the command line, between the engine's own lines, word for word as before),
or kept on the session for a service to answer with its result.

### 5. One link rule

`LinkResolution` holds the folders a relative link is tried against, in order (`beside`: the
folders of the given files, then the working directory). A link is a path, or a `file:` URI read as
the path after its scheme; percent escapes are decoded byte-safely; a link with another scheme
names no file; an absolute path must exist; a relative one is the first base that holds it.
`embed_links` and `package::build` both resolve through it.

### What stays in `paged-cli`

The clap types (`DocumentOptions`, `PdfOptions`, `ScriptOptions`, the package command's
`PackageOptions` with `--json`), the subcommands and their printing, the NDJSON protocol,
`engine-serve`'s HTTP, the MCP server, the script budget, and the subcommands no script calls yet
(template fill, data apply, the reads); they move to the host when scripts call them.

## Evidence

- `crates/paged-cli/cli.json` is byte-identical (`cli_json_artifact_is_current`, and the example's
  output compared with the committed file); every `paged-cli` test passes, the golden transcripts
  of every command among them, unchanged. `cli_surface`'s kind scan reads `paged-host`'s source
  as well as the CLI's, since the CLI sends those kinds through it: 44 of 97, as before.
- `crates/paged-host`'s unit tests: an `Error` wrapped in anyhow prints the chain an anyhow chain
  built in place prints; a notice reads as the command line's line; each option type reads from a
  script's object, takes its defaults from `{}` and refuses an unknown key; the link rule (`file:`
  forms, another scheme, a `%` before a multi-byte character, bases in order); the page and
  transform grammars.

## Consequences

- Three differences, all on paths no test or transcript covered: the NDJSON session's PDF export
  names its last step `finish pdf export` in an error, as the command line did (the session said
  `finish pdf`); `paged script` no longer tries a link with a non-`file` scheme as a relative path
  before reporting it missing; a `%` before a multi-byte character in a link no longer panics.
- `paged-cli` no longer depends on `idml-import`, `paged-svg` or `paged-canvas-wasm`; `paged-color`
  is a dev-dependency of its tests.
- A surface that opens documents opens them through `DocSession::open`; one that needs a new
  capability adds it to the host with its options, and the command line's flag maps onto them.
