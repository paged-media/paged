# 1542: Every surface writes the same files, and a table says where not

- Status: Accepted 2026-12-30
- Extends: engine ADRs 1322 (CLI and scripts), 1523 (`/run`), 1525 (the faces a document opens with),
  1535–1540 (other applications' files); applies PM-0026 §6

## Context

The gates compared operations (the parity matrix), command names (the CLI and script table) and, form by
form, single pairs of surfaces. No gate took one document through every surface and compared the files.
Doing it once found six defects:

- the `.paged` of a document with several master pages differed from run to run: the masters were
  written in the order of a hash map;
- `paged session` opened documents without the bundled face, so the text of a missing font was absent
  from its files, while every other surface set it in the stand-in;
- `/run` had no name for its document, so a package and its report were called `in`, and a file known by
  its extension alone (CSV) could not be sent;
- `paged mcp` opened a library document from a scratch file, and a reader named what it made after that
  file: `Name="local-…"`, another one each time, in every file it wrote;
- `--fonts`, `--font-folder` and `--link-folder`, and a script's options of the same names, took a path
  that is not there without a word, and the document was set in other faces;
- the digest of a page with a colour in sRGB was another one natively than in the browser: the power function
  of the operating system and the one of the wasm build differ in the last digit of some colours. No
  file shows it.

## Decision

1. **One table, surface × form**, `docs/reference/surface-outputs.json`: a file of each kind Paged opens,
   through every surface, each form compared with what the `paged` command writes of it. A cell is `same`
   (the same bytes, for every file) or names what it is and why. A difference without a reason
   fails.
2. **The native surfaces are measured** by `paged-cli`'s `tests/it/surface_outputs.rs`, the editor's
   engine by `apps/editor/apps/canvas/tests/headless/surface-outputs.test.ts`. Each writes its own rows.
   Where the two builds pack their streams with different code, the test unpacks them and compares
   the content: a PDF by its objects, an archive by its files.
3. **A document is written in a fixed order.** The model's maps are serialized sorted by key
   (`paged_model::order::sorted`), the masters like the maps that already were. The same document gives
   the same `.paged`, whatever opened it.
4. **`paged session` opens a document as the command does**: with the bundled face for a missing font and
   for a run that names none. `noDefaultFont: true` is `--no-default-font`.
5. **`/run` takes `name`**, the document's file name. Its links resolve beside it, the package is named
   after it, and the format of a file without a signature is read from it. Without one the name stays
   `in`. A name with a folder in it, or one of `files`' own names, is refused.

6. **`paged mcp` opens a document under its library name**, and paged.server names it so to its engine. A
   workbook under a name of another kind is called by what it is (`book.paged` holds `book.xlsx`).
7. **A font file, font folder or link folder that is not there is refused** on every surface: by the
   flag's parser on the command line, as `NotFound` in a script or a job, on opening in a session.

8. **What is stored in a document is computed by `libm`** on every target: the sRGB transfer curve
   (`paged-colour-math`), arcs (`paged-geom`), the guides of a preset shape (`paged-preset-geom`) and the
   place of a turned shape (`dml-geom`). A quarter turn a rounding error too long stays one curve. A colour
   of a PDF taken over as page items is converted in floating point: the fixed-point arithmetic of the
   colour library is another one on every processor, up to 3 of 255 apart.
   Angles met only while drawing still go through the platform's functions: where an effect turns, two
   machines' digests can differ while their files are the same.

## Consequences

- A new surface or form is a row or column of the table, with its reason where it lacks something.
- A document written by an earlier version keeps its bytes until it is saved again.
- An archive fetched from a library (`paged mcp`, `paged jobs`) holds the same files as the command's and is
  packed by the library.

## Evidence

- `paged-cli`: `tests/it/{surface_outputs,other_files}.rs`.
- The editor: `tests/headless/surface-outputs.test.ts`, and `surface-sources.test.ts` for the files of other
  applications.
