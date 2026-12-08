# ADR 1331 — One lazy, shared font registry, and a report of what serves a document's fonts

- **Status:** Accepted 2026-12-07.
- **Scope:** `paged-renderer` (`AssetSource::font`, `asset::style_weight`; the resolver asks the
  source after the registry, and the fallback face serves its own family first), `paged-canvas`
  (`CanvasModel::font_asks`, `default_font_bytes`; `fonts()`'s `isMissing` counts a sourced
  face), `paged-host` (`fonts`: `FontRegistry`, `shared()`, `FontSources`,
  `system_font_folders`, `index_file`, `pick`; `links::fonts`; `DocSession::register_face`; the
  open options' faces through the registry's buffers), `paged-host-api` (`DocumentFont`,
  `FontStatus`, `FontOrigin`; `OpenOptions.fontFolders`, `noSystemFonts`;
  `DocumentHost::document_fonts`), `paged-script` (`paged.documentFonts`, `doc.fonts`),
  `paged-cli` (`paged fonts`; `--font-folder`, `--no-system-fonts`; `paged serve` and `paged ids
  serve` read a home's `fonts/` lazily), plugin-sdk (`document.fonts`). Phase 3A of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md); builds on
  [ADR 1318](1318-a-font-is-one-buffer-and-reloading-holds-no-more.md) and
  [ADR 1330](1330-links-are-read-from-disk-when-a-document-draws.md).

## Context

A headless document was set in the faces its open options registered (`--fonts`,
`--font-family`, `--font`), every file of a `--fonts` folder read and registered before every
load, or else in the bundled fallback face. The system's fonts were never consulted, a document's
own `Document fonts/` folder (the one a package writes) was not either, and a configuration home's
`fonts/` (ADR 1328) was registered whole into every document. Nothing said which font a document
used, which face set it and from where.

## Decision

### 1. One registry, indexed lazily, shared by the process

`paged_host::fonts::shared()` is the registry every document of a process reads faces through.
Its sources, asked in order: the document's `Document fonts/` folder (beside it), the open
options' `fontFolders` (a home's `fonts/` among them), then the system's font folders (macOS:
`/System/Library/Fonts`, its `Supplemental`, `/Library/Fonts`, `~/Library/Fonts`; Windows:
`%WINDIR%\Fonts`, the user's; elsewhere `/usr/share/fonts`, `/usr/local/share/fonts`,
`$XDG_DATA_HOME/fonts` or `~/.local/share/fonts`, `~/.fonts`, their subfolders), which
`noSystemFonts` leaves out. A folder is indexed the first time a lookup reaches it: each face of
each `.ttf`, `.otf`, `.ttc` and `.otc` file (a collection's every face) by its family and style
names, weight (its `wght` axis or its one weight) and slant, read from its `name`, `OS/2` and
`fvar` tables alone. An index is kept while its folder's modification time holds; the system's
once per process. A face's file is read the first time a document is set in it, and kept while
its file holds: one buffer per face file for every document of every application host (ADR
1318's rule, across documents).

A lookup picks, among the faces of the family (case-insensitive, any of its names): the face of
the asked style (by its own style name, or a weight it covers with the slant it has), else the
nearest weight of the asked slant, else the nearest weight.

### 2. The resolver asks it on demand

A document's `HostAssets` (ADR 1330) answers `AssetSource::font` from the registry. The resolver
asks it after the registered faces and before the fallback; a face it answers is the family, not a
substitute. The fallback face serves its own family before the sources, so a document set in the
bundled face draws alike on every machine. Faces are asked while the document lays out — a
family a script applies is found as the text is set — and none is registered: the worker's
registry holds what the options name, as before, now through the registry's buffers
(`DocSession::register_face`, without the wire's copy before the first load).

### 3. The missing-font report

`links::fonts` lists, for every family the text is set in and each style it asks of it (text no
font names, under the fallback face's family), what serves it: a face the options registered, a
face of a source, the fallback face, or nothing; its status — `installed` (a face of the family
sets the asked style), `substituted` (the fallback, or the family's face of another style, sets
it), `missing` (nothing does: the text is not drawn) —, its origin (`registered`, `document`,
`folder`, `system`, `fallback`), the face's file and its PostScript name, and how many runs ask
for it. Scripts read it as `paged.documentFonts()` and `doc.fonts`, the command line as `paged
fonts [--json]`, `paged serve` with `reports: true`, plug-ins as `document.fonts`.

## Evidence

- `crates/paged-host/tests/it/fonts.rs`: a document set in a family nothing serves is set in the
  fallback (`substituted`); without a fallback, nothing (`missing`, no glyph); a font folder
  serves it (`installed`, `folder`, its file and PostScript name); the document's own `Document
  fonts/` comes first; a registered face before every source. Eight loads, each in a session of
  its own, of a document set in faces of its `Document fonts/`: every load after the first holds
  exactly what the second did (the font-id memo and the registry's files and bytes).
- `paged-host` unit tests: a file indexed from its naming tables alone (a static and a variable
  face, a non-font file); a style picks its face, then the nearest; sources asked in order; one
  buffer per file, an equal read the held buffer.
- `crates/paged-host/tests/it/font_soak.rs` (ADR 1318) unchanged.
- `crates/paged-cli`: `paged fonts`' goldens; `script_conformance.rs::fonts`;
  `engine_serve.rs`: a server's font folder serves a call's document lazily and the report says so.

## Consequences

- A document set in a family the machine has installed draws in it on every headless surface;
  `--no-system-fonts` (`noSystemFonts`) is the switch for a reproducible render on any machine.
- A configuration home's `fonts/` is read when a document asks for one of its families, no longer
  registered whole; IDML export's `Fonts.xml` lists the registered faces, not the sourced ones.
- WOFF and WOFF2 files and fonts of the platform's font services (fontconfig, CoreText's
  activated fonts) are not indexed.
