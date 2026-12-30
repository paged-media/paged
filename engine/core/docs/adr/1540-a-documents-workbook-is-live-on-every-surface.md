# 1540: A document's workbook is live on every surface

- Status: Accepted 2026-12-30
- Extends: engine ADR 1539 (modules' commands without an editor); sheet
  ADRs 505, 510, 522, 530, 537, 539, 540; applies PM-0026

## Context

A document made from a workbook, or with cells placed in it, carries the workbook. ADR 1539 gave scripts,
jobs and the command line the registry of module commands, and sheet ADR 539 put the workbook's objects
and commands into Rust. Between the two something has to hold the workbook while a document is open, store
what a call changed and bring the pages after it: in the editor that is the workbook's session.

## Decision

1. **`paged-host` holds the workbook of an open document** (`paged-host/src/workbook/live.rs`), read from
   the document's own parts at the first call that needs it. The document is the truth: after an
   undo, a redo or any other change of the workbook's part the next call reads it again.
2. **A write is one undo step of three parts**: the workbook, a stored version of it, and the pages. The parts
   are the editor's, name by name and byte by byte, so a document moves between the two. A write that
   changes nothing leaves no step.
3. **The pages follow** (`workbook/refresh.rs`): every table, chain and chart that shows the
   workbook is compared with what it would show now and brought up to date by the same functions the
   editor uses (`sheet_file::page`). Its table, and what the document added to it, stays. One that cannot
   be brought up to date is named in a notice, with the reason.
4. **Without a selection there is a rule**: what a command places goes to the first page. A command that
   means the cells selected on screen is the editor's and says so (ADR 1539, 6).
5. **A frame more off its page than on it** is on no page for the engine. It is refreshed all the same, placed
   from the first page of its spread; the editor does likewise.

## Consequences

- `paged.set("plugin:media.paged.sheet/cell/Costs!B4", "value", "1200")` recalculates the workbook and
  redraws its tables and charts in a job, on `/run`, in MCP and on the command line as in the editor.
- `CanvasModel::paged_part` reads a part without copying it.
- `publishDataset`, `unpublishDataset` and `sheetFromDataset` stay in the editor. A published range is an offer one
  module of an open editor makes to the others while it is open; it is not kept in the document, so a run without
  the editor would publish to nobody. A data source reads the workbook itself (sheet ADR 541).
- A frame resized by a script shows its new window at the next write to the workbook, not at once.

## Evidence

- `paged-host/tests/it/sheet.rs`: writes, undo and redo, a saved and reopened document, bars and icons, a table
  hanging over its page, chains, charts, sheets renamed and deleted, CSV.
- `sheet-bundle/test/headless/native-document.headless.test.ts`: the editor goes on with a document a script edited,
  and draws nothing twice.
