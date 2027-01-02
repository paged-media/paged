# ADR 1266 — A document kind owns the files

- **Status:** Accepted 2027-01-02. Amends [ADR 1203](1203-save-status-says-what-is-saved-where.md).
- **Scope:** `platform/extensions/packages/plugin-api` (`host.contribute.documentKind`),
  `packages/shell/src/state/documents/`, `state/commands/file-commands.ts`,
  `apps/canvas/src/app/save-paged.ts`, `apps/canvas/src/embed/`.

## Context

The editor knows one kind of document: pages in the engine, kept as `.paged`. A workbook is not one.
It lives in the Sheet module's engine, it is saved as `.xlsx`, and it needs no page. Today a module
can add an importer and an exporter, and neither owns a document: New cannot make a workbook, an
edit in a workbook that is not placed on a page never reads as unsaved, and Save stores the page
around it.

## Decision

1. **A module contributes a document kind**, and an application's profile names it (ADR 1265). It
   answers:
   - `formats`: what it opens and what it saves, the first saved one being the default;
   - `newDocument(template?)` and `open(file)`, which resolve when the document is on screen and
     reject when it could not be read, leaving the open one as it was;
   - `finishEdit()`: put the edit in progress into the document, or say why it cannot be;
   - `serialize(format)`: the bytes and the `losses`, what this format cannot hold;
   - `savedAs(name)`: a first save or Save as… gave the document this file, so that what names it by
     its file (an export, a field) follows;
   - `revision` and `onDidChange`: a number that grows with every change, undone ones too;
   - `undo`, `redo` and `history()` (what each would take back or bring back), where the kind keeps
     its own history.

   A kind whose document is the editor's engine's (a Word file opened as a story) leaves out
   `revision` and what comes with it: the engine's own revision, save state and history stand.
2. **Every door asks the active kind.** New, Open, Open recent, a dropped file, Save, Save as, Close,
   the unload question, and a host's `load` and `save`. A file the kind does not open is refused with
   the formats it does, and the open document stays.
3. **Save writes the default format, or the one the file has.** When the format cannot hold
   something, the person is told what and chooses; nothing is dropped without a word.
4. **"Saved" means the destination confirmed that revision.** Serialising is not saving: the save
   state moves when the file, the library or the host has taken the bytes of a revision, and an edit
   made meanwhile leaves the document edited. A cancelled or failed write leaves it unsaved.
5. **A Paged document is the kind the host has itself**, so the full editor runs the same doors.
6. **An embedding host keeps receiving `.paged`** until it asks for the kind's own format with
   `files: "application"` in `createEditor`'s options. What a host stores today does not change under
   it. Its save then names the format it hands over.
7. **The module hears whose files they are.** Registering a kind answers `active`: this editor keeps
   the kind's files. The module then restores nothing by itself and stores nothing in the browser,
   since a document of it lives nowhere but in its file and its recovery copy.
8. **One document to start with.** An application opens with a new, untitled document, which never
   takes the place of one that is opening. After Close, or when its module did not load, the centre
   shows the start screen: New, Open and the formats.
9. **Questions come before the write.** Losses are asked once per document and format. Where the
   browser has no save dialog, the editor asks for the name and the format itself.
10. **The recovery copy is a file of the kind**, in the document's own format when that loses
    nothing, else in the kind's first. Only the same application offers it, and it comes back as an
    unsaved document without a file.

## Alternatives considered

Widening importer and exporter: rejected, because both are actions on the document that is open, and
what is missing is the document. Keeping the workbook inside a hidden page: rejected, because the
page is laid out, saved, and counted as edited for nothing.

## Consequences

The contract gains one door, probed with `supports("contribute.documentKind@1")`. A module written
for an older host still registers its importer and exporter; the full editor uses those, and the
application uses the kind.

## Related

- [ADR 1265](1265-a-profile-names-an-application.md), [ADR 1250](1250-multi-document-editing.md),
  [ADR 1259](1259-nothing-is-saved-without-saying-what-is-missing.md)
