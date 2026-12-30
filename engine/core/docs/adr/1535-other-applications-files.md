# 1535: Other applications' files on every surface

- Status: Accepted 2026-12-29
- Extends: engine ADRs 1317 (one host), 1331 (fonts), 1526 (an output's name says its format), 1534
  (one table of formats); applies PM-0026

## Context

A module's importer ran in the editor. The command line, scripts, jobs, `/run` and MCP opened IDML and
`.paged` only, and wrote PDF, IDML, `.paged` and images. The importers were mostly Rust already; the
host did not link them. A document made from such a file also depended on what the editor did next:
its embedded fonts were handed to the session and were gone on any other surface.

## Decision

1. **`DocSession::open` picks the reader by content** (`paged_sniff::office`), never by the file's
   name. The module's crate reads the file into a whole `.paged` container, the one the editor's
   File ▸ Open makes, and the load after it is every document's.
2. **Such a document has no file of its own.** Saving it names a path; the source file is never
   written over. A template opens as a new, untitled document.
3. **`ExportFormat` in `paged-host-api` is the table of document formats**: `pdf`, `idml`, `paged`,
   and the Office formats, each its files' extension and media type. Every surface takes the same
   names. An Office format is written for a document opened from one of its files; any other document
   is refused with that reason.
4. **What a reader or writer could not carry is a notice** (`FileLoss`), said where every other notice
   of the host is: standard error, an export's report, a job's result.
5. **A document carries its fonts.** `paged/core/fonts/` holds the faces the source file embedded and
   its licence lets an editable document use: one file per face, named by its content, and
   `fonts.json` with the family and style each serves. The engine registers them when it loads the
   container, on every surface. A face the host registered goes before the document's copy; the
   document's copy goes before a font folder or an installed font, so the text is set alike on every
   machine. `paged fonts` reports them as the document's own, and a package collects them.

## Consequences

- Clearing or replacing the session's fonts leaves the document its own.
- The native binary links the modules' readers and grows with them; the engine's wasm does not.
- An IDML export names the faces in `Resources/Fonts.xml` as before and does not contain them.

## Amendment (2026-12-30): Word files, placing, and faces that come with a paste

- `.docx`, `.dotx`, `.docm`, `.dotm`, `.rtf`, `.odt` and `.ott` open on every surface (doc ADR 631),
  and `docx` and `docm` are written. Any document with text can be written as a new `.docx`; decision
  3's refusal holds for the PowerPoint formats and for a `.docm` without macros.
- **`paged place` puts such a file where a frame is**, through the snippet a paste takes. A snippet
  may carry faces under `paged/core/fonts/`; the document takes those it lacks and keeps its own.
- A binary `.doc`, `.ppt` or `.xls` is refused with what to do.

## Amendment (2026-12-30): workbooks

- `.xlsx`, `.xlsm`, `.xltx`, `.xltm`, `.ods`, `.ots`, `.csv` and `.tsv` open on every surface, `paged place`
  takes their cells and charts, and `xlsx`, `xlsm`, `csv` and `tsv` are written (sheet ADR 538). A CSV or TSV is the one
  file told by its name, because its content has no mark.
