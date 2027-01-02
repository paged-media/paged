# ADR 1536 — One set of PDF options and one page list on every native surface

- **Status:** Accepted 2026-12-29.
- **Scope:** `paged-host-api` (`PdfExportOptions`), `paged-host` (`export`, `render`),
  `paged-cli` (`export`, `serve`, `session`, `mcp`), `paged-jobs`. Amends ADR 1317.

## Context

The command line, scripts and jobs took `PdfExportOptions`. `paged serve`'s `/run` and the NDJSON
session took the engine's message instead, which spells three options differently and knows no
profile, marks set or output condition. `/run` answered a PDF without them and no error, so a
print job could come back without its marks. A page list had three parsers, and
`paged export --pages` counted from 0 while `paged render --pages` counted from 1.

## Decision

1. **Every native surface takes `PdfExportOptions`.** `ExportPdfWireOptions` is the engine's
   message and no surface's input. The old spellings (`outputIntentProfile`, `marksOffsetPt`,
   `bleedOverridePt`) are aliases.
2. **An unknown option is refused**, by name: 400 from `/run`, an error reply in the session.
   Options beside a format that takes none are refused too.
3. `title`, `headingOutline` and `restrictedFontPolicy`, which only the message had, are options
   of the type and flags of `paged export`.
4. **One page list**, `paged_host::render::parse_page_list`: `3`, `1-3, 5` or `all`, counted from
   1, inclusive, forwards, each page once. A PDF's `--pages` is one part of it. `pageFrom` and
   `pageTo` stay 0-based indices, as in the message. The three are one choice: the pages a
   caller names, `all` included, replace every page setting of a profile.

## Consequences

- `paged export --pages 0-9` is refused; the first ten pages are `1-10`.
- A client of `/run` that sent an option the server ignored now gets an error naming it.
