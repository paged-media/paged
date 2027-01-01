# ADR 543 — What is placed stays with its workbook until it is relinked

- **Status:** Accepted 2027-01-01. Extends ADRs 522, 537, 538 and 539, and ends the known difference of ADR 539.
- **Scope:** `sheet-file/src/page/{binding,shapes,doors}.rs`, `sheet-file/src/session/ops.rs`,
  `paged-host/src/workbook`, `sheet-bundle/src/{relink,former,session,workbook-part,lower-chart,activate}.ts`.

## Context

A document has one workbook at a time; another one that is opened, imported, started blank or sourced from a dataset
takes its place. What the pages already show carried only the name of a sheet and a range, or `chart:<number>`. So the
new workbook took it over wherever a name or a number happened to agree: `paged` with its next change to the workbook,
the editor when the document was opened again. A finished page could show other figures without anyone having asked for
it, and deleting chart 0 of the new workbook removed the former one's chart from the page.

## Decision

1. **A placement belongs to the workbook it was placed from.** It stays as it is when another takes that one's place,
   through later edits, a save and a reopening, until someone relinks it.
2. **Workbooks are told apart by a number.** The first of a document has none. One that takes another's place gets the
   number above every one the document had and the pages show (`next_workbook`). The binding of a table, a chain and a
   chart carries it (`data.workbook`), and so does the stamp of a shape, the meta of a stored version, and a part beside
   the workbook, `workbook.number`. A document that never replaced its workbook has none of them: its bytes are as
   they were, and an older document needs no migration.
3. **The same file again is the same workbook.** Its bytes are compared with the ones the document keeps. A file that
   was changed in Excel meanwhile is another one: what it changes on a finished page is the author's decision too.
4. **Only what the workbook's own placements show is its own**: for a refresh, `deleteChart`, a shape's preset, a
   comment's frame, a template's fields, and entering a frame. In the editor a former workbook's table is a plain table.
5. **`media.paged.sheet.command.relink` binds what is left to the workbook the document has**, on every surface: the
   same range of the sheet with the same name, the chart with the same number on that sheet. All of it, or the `items`
   named. It is one undo step, and answers what it `relinked` and what it `left` because the workbook has no such sheet
   or chart.
6. **The author is told.** After an import that leaves something the new workbook could show, the editor says so and
   offers Relink; the Workbook panel keeps the line and the button while it is so. `paged` says it as a notice.
7. **Undo decides.** An undone relink gives the page back to the former workbook, and a version of a former workbook
   that an undo brings back makes what is placed of it live again.

## Consequences

- A number that an older version of the editor does not know is dropped by it when it writes the binding again: the
  table then is one of the first workbook's, as all were before.
- The number of a workbook says nothing about its file. Two documents number their workbooks independently.
- An import reads what the pages show once, for the number and for the notice; placing and refreshing read no more than
  before.
- A workbook with the same sheets, changed elsewhere and imported again, asks for one click more than before.

## Alternatives considered

- **Take everything over, as before, and say so.** The page has changed by the time the message is read.
- **Ask at each import.** A question in the way of every import, also where nothing is placed; a script and a job have
  no one to ask.
- **A hash or a random id instead of a number.** The same commands would write other bytes in the editor and in
  `paged`, and every existing document would need one.

## Evidence

- `paged-host/tests/it/relink.rs` and `sheet-bundle/test/headless/relink.headless.test.ts`: the same cases on both
  hosts: a table, a chain and a chart stay, are relinked, undone and redone; a document reopened; a third workbook;
  what has no sheet of that name.
- The editor's `tests/headless/surface-commands.test.ts`: the same calls in the editor and in `paged` give the same
  answers and the same document, part by part.
- `sheet-host-model/test/binding-corpus.json`: the number, read by both readers of a binding.
