# ADR 1515 — An export's name says its format

- **Status:** Accepted 2026-12-25.
- **Scope:** `paged-cli` (`paged export`: `cli.rs`, `export.rs`).

## Context

`paged export book.idml -o book.idml` replaced the document with a PDF: `--format` had the default
`pdf` and nothing compared it with the output's name. The PDF flags were accepted for IDML and
`.paged` outputs and did nothing.

## Decision

1. `--format` has no default. The format is the one given, else the one the output's extension names
   (`.pdf`, `.idml`, `.paged`), else PDF.
2. A `--format` that contradicts a known extension is refused before the document is opened. An output
   with another extension, or none (`/dev/stdout`), takes any format.
3. A PDF flag given for an IDML or `.paged` output is refused by its name. A flag at its default value
   is not told from one that was not given.

## Consequences

- `paged export a.idml -o b.paged` writes a `.paged`; it wrote a PDF.
- A script that named a PDF `.idml` fails with an error instead of writing it.
