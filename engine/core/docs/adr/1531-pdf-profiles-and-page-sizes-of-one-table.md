# 1531. PDF profiles and page sizes of one table

- Status: Accepted (2026-12-29)
- Applies PM-0026; extends 1323, 1327 and 1328

## Context

- The engine has ten PDF profiles (`paged_host_api::profiles`), which the command line, scripts,
  jobs and MCP name. The Export dialog had four presets of its own. "Press" was PDF/X-4 with marks
  there and PDF 1.4 converted to the output intent everywhere else.
- A preset saved in the dialog held the dialog's fields and never left the browser.
- Page sizes were listed five times, A4 as 595, 595.276, 595.28 and 595.3 points wide.

## Decision

1. **The engine's tables are written out for TypeScript.** `emit-host-tables` prints the PDF
   profiles with what each sets, the names of every PDF option, and the page sizes, into
   `platform/shared/helpers/src/host-tables.json`. A test of `paged-host-api` fails when the file
   is behind. A dialog reads it before the engine has started.
2. **The dialog offers the engine's profiles, by name.** Choosing one fills the fields the dialog
   shows, and what it sets beyond them (JPEG quality, the PDF version, thresholds) goes along into
   the export. Changing a field by hand drops what the profile had set with that field.
3. **A preset of the user's is a profile file.** The dialog saves and opens `<name>.json`, the
   JSON of `PdfExportOptions`, and `--profile <file>.json` reads the same file, a profile it starts
   from (`"profile": "print"`) included. An option the engine does not know is refused on both
   sides. `platform/shared/helpers/test/pdf-profile-files.json` holds both readers to the same
   cases.
4. **Only the command line reads a path.** A script, a job, a service call and MCP name a profile;
   they never open a file through `profile`.
5. **Every page-size list reads the table.** A2 joins it, for the poster preset.

## Consequences

- "Press" in the dialog is now PDF 1.4 converted to the output intent. What it was is "Print with
  marks" (`print-marks`), with colour bars and page information.
- `print-coated` names PSO Coated v3 as its output intent. Where that profile is not loaded the
  dialog says so and does not export with another.
- The dialog also offers PDF/X-1a, PDF/X-3 and sRGB, which the profiles use.
- Presets saved before this keep working: their fields are read as options.
