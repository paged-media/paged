# ADR 539 — The workbook's objects and commands are Rust

- **Status:** Accepted 2026-12-30. Implements
  [PM-0026](../../../../docs/adr/PM-0026-one-host-for-every-surface.md) for this module's objects and
  commands, on engine ADR 1539 (modules' commands without an editor) and the object model of extensions
  ADR 323.
- **Scope:** `sheet-file/src/objects`, `sheet-js/src/wasm_objects.rs`, `sheet-bundle/src/object-model.ts`,
  `declared.ts`, `layout-commands.ts`.

## Context

A script, a panel or an assistant names the workbook's objects (`plugin:media.paged.sheet/cell/Costs!B4`) and runs its
typed commands. What a property holds, what a write does and what a command changes was written in the editor's
bundle, in TypeScript, over about sixty engine calls. A host without JavaScript could not answer one of them.

## Decision

1. **What the objects are and what a write does is Rust** (`sheet_file::objects`), a set of functions over the session:
   `read`, `list`, `write`, `command`, `place`. The editor asks through `sheet-js`, every other surface through
   `paged-host`. Both give the same values, the same refusals and the same words.
2. **A write is planned before it is carried out.** Every operation is checked against the workbook first. One that
   fails while it is carried out leaves the workbook half written, and the refusal says so (`halfDone`): the host goes
   back to the bytes it held before.
3. **The answer says what the host has to follow**: the cells touched, sheets renamed or gone, charts gone, the
   workbook's new name, what was created. Stored versions, the undo step and the refresh of the pages stay the
   host's.
4. **What only the document knows is asked for.** A chart style names swatches and colour groups; `needs` lists them
   and the host brings each with the colour the document shows it in.
5. **The manifest is the one declaration.** The bundle reads its kinds, schemas, titles and commands from
   `manifest.json` and the schema files, as `paged-host` does. The test that compared two copies now checks that every
   declared command has a handler and nothing else is registered.
6. **A stored version is named by what the workbook holds**: the hash of its parts, unpacked, and of what is
   said about it. The browser packs the same workbook into other bytes than `paged` does, and one workbook had
   two names.
7. **Published ranges and commands that open something on screen stay in the editor**: a published range lives as long
   as its session, the others act on the grid's selection.

## Consequences

- Creating a sheet, a name, a table or a chart answers its address.
- A refused write goes back to the workbook as it was, edits made in the grid since the last version included. The
  first write of a workbook can be taken back too.
- Deleting a sheet through the object model moves what is placed of the sheets after it, as deleting it in the grid
  does.
- A chart created with `roles` or `seriesColorGroup` gets the document's colours, as one changed later did.
- Renaming a defined name to another case keeps it.
- `lowerToFrame` takes a range without its sheet and means the first one.
- When another workbook takes the place of the document's in the editor, what the tables of the former one show stays
  recorded: they are still on the page, and an undo or a later session finds them by it.
- Known difference: a table of the former workbook whose sheet name the new one has too is bound to the new one. The
  editor leaves it as it is until the document is opened again; `paged` brings it up to date with the next change to
  the workbook. A binding does not say which workbook it was placed from.

## Evidence

- `sheet-file/src/objects/tests.rs`: every kind and command, refusals included.
- `sheet-bundle/test/object-model.spec.ts` and the headless suites run unchanged on the new functions, through the
  built engine.
