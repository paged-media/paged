# ADR 1526 — An output is written under the name of its format

- **Status:** Accepted 2026-12-29.
- **Amends:** [ADR 1515](1515-an-exports-name-says-its-format.md) §2: a name with an extension
  nothing here writes is refused, where it took any format.
- **Scope:** `paged-host` (`output`, `ErrorKind::Output`, `ExportFormat::for_output` and
  `check_name`, `ImageFormat::of`, `package::check_folder`, `App::export_file` and `save_file`), `paged-cli`
  (`paged export`, `paged new`, the exit status).

## Context

`paged export book.idml -o c.docx` wrote a PDF called `c.docx`, `paged package -o x.zip` a folder
called `x.zip`, `paged new -o x.idml` a `.paged` container and `paged render --format jpeg -o p.png`
a JPEG called `p.png`; all four ended with exit 0. A script's `doc.save("x.pdf")` wrote a `.paged`
container. ADR 1515 had compared the name with the format in
`paged export` alone, and only against the three formats it writes, so a script, a job and the MCP
server did not compare them at all.

## Decision

1. **The rule is in `paged-host`, where every file is written.** The command line, scripts, the
   NDJSON session, MCP and jobs reach it there. `/run` answers bytes and names no file.
2. **Without a format,** the output's extension names it: `.pdf`, `.idml` or `.paged` for a document,
   `.png`, `.jpg` or `.jpeg` for an image. A name without an extension (`book`, `/dev/stdout`) takes
   the default. Any other extension is refused, and the message lists the ones that are written.
3. **With a format,** a name whose extension is another file format's is refused. The list
   (`output::FILE_FORMATS`) holds paged's own and those of the files that sit beside a publication.
   An extension not on it (`book.v2`) is part of the name.
4. **A document is saved** as `.idml` or `.paged`, or under InDesign's own `.indd` and `.indt`, the
   names an InDesign script saves under
   ([PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md) §3), under the same rule:
   not as `x.pdf`.
5. **A package is a folder.** A new folder is not called as a file is; one that is there keeps its
   name.
6. **On the command line this is a usage error,** exit 2, as an argument the parser refuses. The
   other surfaces answer it as an invalid request.
7. `paged new --format` has no default: the name says `.idml` or `.paged`, else `.paged`.

## Consequences

- A command that relied on one of the four fails where it ended with exit 0. `--format pdf -o
  report.v2` still writes.
- `paged export --format docx` ends with exit 2; it was 1.
