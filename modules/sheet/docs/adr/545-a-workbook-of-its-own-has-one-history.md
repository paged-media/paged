# ADR 545 — A workbook of its own has one history

- **Status:** Accepted 2027-01-02. Extends ADRs 012 and 539, and editor ADR 1266.
- **Scope:** `sheet-bundle/src/{edit-journal,workbook-steps,session,data-tools,object-bridge,object-model}.ts`.

## Context

A session keeps a journal of what was typed and formatted. A change that moves cells had no step in it: inserting a
row, deleting a sheet, a chart, a filter, a validation rule. Some of them emptied the journal, because its entries name
cells by position; the others left no trace in it. For a workbook placed in a document the document's own history
covers the changes made through the object model, each a stored version (ADR 539). A workbook that is a document of its
own (editor ADR 1266) has no such document: after an inserted row nothing before it could be undone.

## Decision

1. **A workbook of its own has one journal, and every change is a step in it**: what is typed, formatted, sorted and
   filtered, a sheet added, renamed or deleted, rows and columns, charts, rules and settings, and what a script or an
   agent does through the object model. Nothing empties it but another workbook.
2. **A change with an inverse uses it** (a sheet added, a sheet's name, the iteration setting). Any other keeps the
   workbook from before it, in the form a stored version has (ADR 539: the file, and what the file does not hold).
   The workbook from after it is taken when the step is undone, so a change that is never undone costs one version.
3. **A step brings the person back too**: the sheet and the selection they had.
4. **What fails halfway leaves the workbook as it was**, and no step.
5. **The workbooks kept in the steps hold 128 MB at most.** Past it the oldest steps go, and everything before them.
   The newest step always stays.
6. **A write of the object model commits nothing to a document** in a workbook of its own: no version, no label. It
   answers as before, with no undo step of the document's.
7. **A placed workbook keeps what it had.** Its page shows it, and the document's history takes both back together.

## Consequences

- A change without an inverse writes the workbook once, which takes as long as saving it.
- An undone deletion gives a formula its reference back; an inverse in cells could not, because the reference is gone.
- Adding a chart now counts as a change of the workbook, in a placed one too: it was not saved until the next edit.

## Alternatives considered

- **Move the addresses of older entries along.** It covers rows and columns, and neither a deleted sheet's content nor
  the references that became `#REF!`.
- **A version for every step.** Typing would write the whole workbook at each entry.
- **The history in the engine.** It is the better end state for every surface, and a larger change than this needs.

## Evidence

`sheet-bundle/test/workbook-history.spec.ts`, over the real engine: an entry from before an inserted row undone and
redone, a deleted sheet back with its cells and the formulas that read it, a name, a sheet and a setting, a chart, and a
batch, a command and a typed entry in one history.
