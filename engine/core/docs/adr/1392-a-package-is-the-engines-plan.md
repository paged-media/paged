# ADR 1392 — A package is the engine's plan, written by its host

- **Status:** Accepted 2026-12-17.
- **Scope:** `paged-canvas` (`package_plan`, `CanvasModel::package_plan`, `font_embedding`,
  `channel`: protocol 92's `RequestPackagePlan` and `PackagePlan`), `paged-canvas-wasm`
  (`dispatch/package.rs`, the detached door), `paged-host` (`package`), the editor's client
  (`packagePlan`) and its File ▸ Package… (Direct Layout 13.22). Builds on the package entry point
  ([ADR 1317](1317-paged-host-the-application-host-every-surface-uses.md), engine ADR 1323) and the
  detached reply bytes.

## Context

`paged package` collected a document into a folder: the IDML with its links pointed into
`Links/`, the `.paged`, the linked files, the faces the document was opened with (not those whose
licence says Restricted), `Instructions.txt` and a report. The deciding and the writing were one
function of `paged-host`, which reads and writes a disk. The editor needed the same package and has
no disk: the browser hands it a folder handle. Its first draft collected the package in TypeScript
from the engine's exports, which made the folder's layout, the file names, the licence rule and the
report a second implementation of the first.

## Decision

1. **The engine decides the package.** `paged_canvas::package_plan::plan` takes what the engine
   reads (the IDML export with its links, the `.paged`, the module parts, the `fonts` and `inks`
   collections, the IDML losses) and what the host offers, and answers a `PackagePlan`: every
   file by its path in the folder, in the order it is written, the report as JSON and as the text
   of `<name> Report.txt`. The safe file names, the font licence rule (OS/2 `fsType`,
   `font_embedding`, one reader for the package and the font scan) and the report's wording live
   there only. It does no I/O.
2. **One message for every host.** `RequestPackagePlan` (protocol 92) carries the name, the
   options `paged package` has (`noIdml`, `noPaged`, `noLinks`, `noFonts`, `noReport`,
   `instructions`) and what only a host can hand over: `linkBase`, `faces` (the files the document
   was opened with, with their names), `linkSources` (files beside the document a link resolves
   to; the plan names them `copyFrom`, the host copies) and a `pdf`. Without `faces` the engine
   offers the faces registered with it (`RegisterFont`), named after their family and style;
   without `linkBase` the links point at `Links/`, relative to the IDML.
3. **The bytes travel as one buffer.** A file is an `offset` and a `size` in `PackagePlan.bytes`,
   which the detached door hands over whole, so a package's files never become JSON text in the
   browser. A native host reads the plan in process.
4. **The host writes.** `paged package` (`paged-host`) asks for the plan, writes its files into
   the folder, copies the `copyFrom` files and names the package's files in the report by their
   path on disk: its folder is the one it wrote before. A link the export writes and the `links`
   collection does not list is asked for again with its file, once. The editor writes the plan
   into the folder the user picked (`showDirectoryPicker`); a link the document holds no bytes for
   is missing there, and the editor offers to relink it first.

## Consequences

- `paged package` sends `RequestPackagePlan`; its folder and report are unchanged (the CLI's
  package tests).
- The editor's File ▸ Package… writes the same folder as `paged package` for the same document and
  faces, with the IDML's links relative to it.
- A new rule for the package (a file, a status, a line of the report) is made in `package_plan`
  and reaches every host at once.
- The size of one buffer, measured on the generated sample `fieldwork-issue-04` with its face
  (an unoptimised development build): six files, 965 KB of bytes and 1.2 KB of JSON, answered in
  90–145 ms. A package travels whole; the editor fetches no chunks.
- The doors: the CLI's is `paged package`, the editor's File ▸ Package… and its client's
  `packagePlan`. A package is a folder a host writes, so a script, the MCP server and a plug-in
  have none of their own: they reach the CLI's through the host they run in, and a plug-in has no
  folder to write into.
