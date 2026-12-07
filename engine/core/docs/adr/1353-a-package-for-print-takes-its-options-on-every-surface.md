# ADR 1353 — A package for print takes its options on every surface

- **Status:** Accepted 2026-12-07. Amends
  [ADR 1323](1323-scripts-open-save-and-export-documents-on-the-application-host.md) §4.
- **Scope:** `paged-host-api` (`PackageOptions`: `noIdml`, `noLinks`, `noFonts`, `noReport`,
  `pdf`); `paged-host` (`package::build` and `into_folder` with the operator's profiles);
  `paged-cli` (`paged package --no-idml --no-links --no-fonts --no-report --pdf` with the PDF flags;
  `paged serve`'s `package`). Phase 5 of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md).

## Context

`paged package` collected the document (IDML and `.paged`), its links, its fonts, instructions
and a report into a folder, and a script reached it as `doc.package(folder, { instructions,
noPaged })`. InDesign's Package for Print chooses what to collect — fonts, linked graphics, a
report, an IDML, a PDF by a preset — and a server packages from scripts and over HTTP.

## Decision

`PackageOptions` gains InDesign's choices in paged's terms: `noIdml`, `noLinks` (the links are
listed, `notCollected`), `noFonts` (likewise), `noReport`, and `pdf`, the PDF options an export
takes (`PdfExportOptions`: a profile — paged's `standard`, `print`, `print-marks`, `print-x1a`,
`print-x3`, `screen`, or an operator's, which the application host resolves — a standard, the
flattener, …), one type on every surface, that writes `<name>.pdf` into the package. The
command line's flags fill the type (`--pdf` with `paged export`'s PDF flags; a PDF flag without
`--pdf` is refused) and a script's object deserialises into it; `paged serve`'s `package`
packages a call's document and answers every file of the folder.

## Evidence

- `crates/paged-cli/tests/it/script_conformance.rs`: `package_folder` — a package with a PDF, no
  fonts, no report and no `.paged` through both doors, file for file (the PDF compared by name:
  it carries its creation date).
- `crates/paged-cli/tests/it/engine_serve.rs`: a call that merges, preflights and packages.
- ADR 1354's `package` conformance case against InDesign's `packageForPrint`.

## Consequences

- The report's JSON names the PDF (`pdf`) and the IDML may be `null`.
