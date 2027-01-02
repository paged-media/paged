# ADR 1267 — An application's document in the engine

- **Status:** Accepted 2027-01-02. Amends [ADR 1266](1266-a-document-kind-owns-the-files.md)
  and ADR 311 (shared tools and panels).
- **Scope:** `platform/extensions/packages/plugin-api` (`host-files.ts`, `viewport.revealText`),
  `packages/shell/src/state/{documents/document-kind,commands/application-files,recovery,import-source}.ts`,
  `apps/canvas/src/panels/canvas/empty-canvas.tsx`, `apps/canvas/src/document/session-continuity.ts`.

## Context

ADR 1266 gave an application's module the files, and described two cases: a document the module keeps
itself (a workbook), and one that is pages in the editor's engine (a Word document, a deck). The second
was written down and not used. With the Word and the deck kind it is, and these things were missing:

- A format that does not save was always read as a template. A rich text letter is not one: it keeps its
  name and is saved as `.docx`.
- `.docm` was offered for every Word document, also for one without macros.
- After New the caret was nowhere. Typing did nothing until the person found the Type tool.
- The editor took the pages for a document of its own: it put a copy in the library, offered to open it
  again at the next start, and recovered it after a crash as a `.paged`.
- With nothing open, the centre showed the publishing editor's start screen.

## Decision

1. **A format says whether it is a template** (`DocumentFormat.template`). Absent, a format that does not
   save is one, as before. `save: false, template: false` opens under its name and saves in the first
   format that holds it; its first save asks where.
2. **A kind says what the open document can be saved as** (`savesAs(format)`). Save, Save as and a copy
   offer only those.
3. **A kind says where typing begins** (`startAt()`). The editor stands the caret there after New and
   Open. Where the document's context is entered with a tool, it takes that context's first tool, so the
   next key is text.
4. **The pages of a kind's document are not a document of the library.** They take the file they came from
   as their source, are not remembered as the last open document, and an application neither reads nor
   changes what the publishing editor remembers.
5. **A recovery copy of such a document is its pages**, with the format it is saved in. They hold all of
   it, and a copy is wanted most when the module cannot write its own file. Restored, it is an unsaved
   document of the application without a file.
6. **A document on its way counts as open.** The blank document of the start never takes the place of one
   that is loading or that a link opened. An `open` that put no new document on screen is a failure, and
   the document that was open stays.
7. **The start screen in the centre is the application's** for these too.
8. **`viewport.revealText` can leave the view where it is** (`move: false`, `viewport.revealText@2`). Going
   into the text of a selected placeholder selects it; the slide does not move.
9. **The application offers what its file can hold.** The Doc application has the Type tool and none to
   draw with, and no effects, transparency or appearance panel: what they make has no place in the Word
   file (doc ADR 633). This amends ADR 311, which gave every focused editor the shared tools and panels;
   the picker, Picture adjustments and History stay in all of them. Each application's menus are in
   `apps/canvas/src/solo/{doc,slide}.ts`. The preset guard checks that a row that shows a panel names one
   the preset has.
10. **The chrome around its pages has no layout in it.** With a caret the control bar names no target: what
    one types in is the document, so there is no Frame | Text switch and no "Local" chip. The bar has the
    module's groups where a layout has its page, new frame and proof groups, and the document row offers the
    page views the application's own menus name, or none. In every editor the Type tool's groups ("how it
    starts a text", "new text") are there only while no text is selected.
11. **Such a document says where it came from as any other does.** A new one, and one from a template, reads
    "Not saved yet"; an opened file reads "No changes". The pages carry a name either way, and the name was
    taken for a file.
12. **The text can be the document** (`ApplicationSpec.text: "document"`; Doc). What one types in is then
    not a text in a frame on a page:
    - A press beside the text, in the margin or off the page, is the nearest line's (`pressHit`). A drag
      with the Type tool selects and never pulls out a frame.
    - A click enters no context and selects no frame. Escape leaves a header, a note or a table cell, and
      the caret goes back to where it was; in the text itself Escape is not the text's.
    - The page opens at its top, as large as it is on paper where the window is wide enough.
    - On a Mac the caret has the Mac's keys: Option and an arrow a word, Command and an arrow the line's end.
      An application whose text is in frames asks for them alone (`caretKeys: "system"`; Slide), and switches
      off the editor's leading and tracking on the same keys.
13. **A profile without a tool rail keeps the tools it names.** `"tool:<id>": true` keeps a tool registered
    where the rail is off: Doc has no tool to choose and still types and selects with the Type tool.
14. **The pages of an application's own files carry no marks of production.** They are drawn as a proof is:
    no edge, and no colour behind a text whose font is replaced. Activity and errors names the font.
    Nonprinting items have their own switch and still show.
15. **A module's bar formats at a caret as the editor's own does.** What is chosen between words is held for
    the text typed next (ADR 1262), and the module's controls read it back (`TextSelectionBackend.hold`).
16. **Where the text is the document, Enter in an empty list item ends the list**, its hanging indent
    included, as a word processor does. In the page editor Enter stays InDesign's.
17. **There the page is the one the caret is on**, while the caret is in the window: the status bar says the
    page one writes on. Scrolled away from the caret it is the page in view, as elsewhere.
18. **A save that fails is said in a notice**, in every editor (`app/file-failure.ts`). It stays until it is
    closed or the document is saved. Before, only the save status changed and Activity and errors kept the
    reason, which an application has no count for.

## Consequences

All members are optional, so a kind written for ADR 1266 reads as before. An application's documents are
found under Open recent and in the recovery list, never in the publishing editor's library.

## Evidence

`test/unit/app/application-pages.test.ts`, `test/unit/app/session-continuity.test.ts`,
`test/embed/nothing-open.dom.test.tsx`, `test/shell/application-shell.dom.test.tsx`, the shell's
`test/chrome/control-bar/bar-model.test.ts`, `test/state/{text-hit.test.ts,sub-context.dom.test.tsx,
view-settings-sync.dom.test.tsx}`, the tools' `test/pen-pencil-type-tools.test.ts`, plugin-sdk's `test/reveal-text.spec.ts`; over the real engine,
the headless tests of the Word and the deck kind and the two journeys
`tests/journey/focused/solo-{doc,slide}.journey.spec.ts`.

## Related

- [ADR 1265](1265-a-profile-names-an-application.md), [ADR 1204](1204-recovery-journal.md)
