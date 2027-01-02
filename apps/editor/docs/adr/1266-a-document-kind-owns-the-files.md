# ADR 1266 — A document kind owns the files

- **Status:** Accepted 2027-01-02. Amends [ADR 1203](1203-save-status-says-what-is-saved-where.md)
  and [ADR 1221](1221-guided-export.md) (Print).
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
   - `unfinished()`: whether there is such an edit, for the question on leaving the page, which
     cannot wait for `finishEdit`;
   - `serialize(format)`: the bytes and the `losses`, what this format cannot hold;
   - `savedAs(name)`: a first save or Save as… gave the document this file, so that what names it by
     its file (an export, a field) follows;
   - `revision` and `onDidChange`: a number that grows with every change, undone ones too;
   - `undo`, `redo` and `history()` (what each would take back or bring back), where the kind keeps
     its own history;
   - `print()`, where it has pages of its own to show before they are printed;
   - `takes`, the files that go into the open document when they are dropped on it (a picture on a
     worksheet), and the words the pointer shows for it (ADR 1205). What is dropped on pages, the
     host places as before.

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
   it. Its save then names the format it hands over. A workbook is in a `.paged` only in a frame on a
   page, so `solo:sheet` is that page for a host that stores `.paged`, and a worksheet everywhere else
   (`PAGED_FILE_PRESETS`, `src/profiles/presets.ts`).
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

11. **Print… asks the kind first.** A kind with `print` shows its pages and their settings in the
    place of the document and hands a finished PDF to `host.shell.printPdf`, the one way to the
    browser's print dialog; where the browser shows no PDF there, the file is downloaded and the
    person is told. Any other document is printed from the PDF the editor exports. Cmd/Ctrl+P and
    Cmd/Ctrl+O are the editor's in every profile: the browser would print the window, and open a
    file in place of the editor.
12. **The keys go back to what shows the document.** A module marks the element that takes the
    document's keys with `data-document-field`, and focus returns there when a menu or a dialog
    closes. What lies under another view of the document, such as its pages before they are
    printed, is `inert` and gets none; that view marks an element of its own.
13. **The control bar is the kind's.** While the module has no edit context, the bar is empty: an
    application's document has no page whose controls could stand in.
14. **A save belongs to the document it began with.** Saves of a document run one after the other, and
    New, Open and Close wait for them before they ask. A host's `load` asks nobody and waits for
    nothing: a save that finds another document in its place writes nothing and says so, and its file,
    its host and its state never become the next document's. This holds for Paged documents too.
15. **Saved is measured against the file, not against the opening.** Once a document was saved, going
    back past that point with Undo is a change like any other.
16. **The embedding API speaks of the application's document.** With `files: "application"`,
    `handle.save()` answers that file, in the document's format, after the question about losses;
    `change` is heard for every change of it; and a second `load` opens it without a trial in the
    engine, which cannot read it. One that does not open leaves the open document.

## Alternatives considered

Widening importer and exporter: rejected, because both are actions on the document that is open, and
what is missing is the document. Keeping the workbook inside a hidden page: rejected, because the
page is laid out, saved, and counted as edited for nothing.

## Consequences

The contract gains two doors, probed with `supports("contribute.documentKind@1")` and
`supports("shell.printPdf@1")`. A module written
for an older host still registers its importer and exporter; the full editor uses those, and the
application uses the kind.

## Related

- [ADR 1265](1265-a-profile-names-an-application.md), [ADR 1250](1250-multi-document-editing.md),
  [ADR 1259](1259-nothing-is-saved-without-saying-what-is-missing.md)
