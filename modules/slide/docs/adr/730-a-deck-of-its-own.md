# ADR 730 — A deck of its own

- **Status:** Accepted 2027-01-02.
- **Scope:** `slide-file` (`blank`), `slide-resolve`, `slide-native`, `slide-js`, `packages/slide-bundle`
  (`deck-kind.ts`, `edit-text.ts`, `deck-export.ts`). On editor ADRs 1265, 1266 and 1267 (an application
  owns its kind of file) and ADR 728 (`slide-file` is the one door). Amends ADR 712 (empty placeholders).

## Context

The Slide application opened on a blank publishing page, and Save wrote `.paged`. A presentation program
begins with a title slide and saves that presentation. There was no blank deck to begin with, and a
placeholder nobody had typed into was left out of the slide when a deck was opened: a blank title slide
would have opened as an empty page.

## Decision

1. **A blank deck is made in Rust.** `slide_file::blank(language)` writes a `.pptx`: 13.333 by 7.5 inches,
   one theme, one master, the eleven layouts a presenter knows with their placeholders, and one title
   slide. It opens through the same path as any file.
2. **An empty placeholder that takes text is a text frame** on its slide: title, subtitle and body. It
   keeps the look and the bullet its text will have. Empty placeholders for pictures, tables and charts
   are still left out.
3. **The bundle offers a document kind, `media.paged.slide.documentKind.deck`.** Its documents are pages in
   the editor's engine, so it says nothing of revisions or undo. It opens `.pptx`, `.ppsx` and `.potx`,
   and saves `.pptx` and `.potx`. A template makes an untitled presentation; a show saves as `.pptx`.
   `.pptm` is not among them: its macros could not be kept.
4. **A save that fails is a failure.** The kind rejects with the reason, the deck stays unsaved, and the
   file it came from is its own command, *Export the original file…*.
5. **Typing needs no double-click.** A new deck begins with the caret in its title. Enter or F2 on a
   selected placeholder or text box selects its text, as in PowerPoint; the slide stays where it is
   (`viewport.revealText` with `move: false`, editor ADR 1267).
6. **In the application the Normal-view keys are PowerPoint's in text too.** PageUp and PageDown change the
   slide wherever the caret is, and the caret and the selection stay behind: every way to another slide goes
   through `go-to-slide.ts`. Cmd/Ctrl+D duplicates the slide while nothing is selected, else the selected
   object (the host's Duplicate), and does nothing in a text. Enter and F2 enter the text of the selected
   placeholder or text box; on a frame another module owns (a placed worksheet) they enter that module
   (editor ADR 282). For a deck in the full editor all of this is as it was: in a text PageUp and PageDown
   move the caret, going to a slide leaves the selection alone, a selected object keeps the host's key,
   Place (editor ADR 307), and Enter and F2 are the host's.
7. **The window is a presentation program's** (`apps/canvas/src/solo/slide.ts`). The thumbnails are open at
   the left, the slide's settings and its transition stand above its notes and comments at the right, and
   *Present* is a button in the header. The rail is Select, Type, the shapes and the line. Swatches, text
   panels, rulers and the path tools are not there at the start: the bar has the text, and the Window menu
   the panels. With a caret or a range the bar is font, size, larger and smaller, bold, italic and
   underline, lists, alignment, line spacing and colour (`bar/text-bar.tsx` on the editor's own text bar);
   with nothing selected it is *New slide*, the layout and the transition (`bar/deck-bar.tsx`). The row under
   the slide says which slide it is, and has the notes and the zoom (`bar/status-items.tsx`).
8. **The Slide and the Placeholder panel need no selection.** They are about the selected object's slide
   and placeholder, else about the slide on screen and the placeholder the caret is in. The Slide panel
   begins with the layouts, as pictures under their full names, which no longer list the slide master. All
   of it in the full editor too.
9. **In the application a slide has one place for its layout.** *New slide* stands above the thumbnails,
   with a menu of the layouts beside it; the layout of a slide that is there, and *Reset slide*, are in the
   Slide panel, which leaves the slide's number and *Move to…* to the thumbnails. The full editor keeps the
   layout list with *Change layout* in the Slides panel and the Position section in the Slide panel.

10. **A new slide has the layout of the slide before it; after a title slide it is *Title and Content*.**
    `slide-model`'s `newSlide` decides it from the layouts' types, for every surface. A layout that is named
    is taken as named.

## Consequences

- Notes are in the right dock: the editor has no bottom dock (editor ADR 307).
- A deck opened in the full editor shows its empty text placeholders too, as frames without text.
- What an empty placeholder asks for is drawn over the slide (ADR 731).
- **Open:** a slide's background is kept and shown, but nothing sets one, in the application or elsewhere.

## Evidence

- `slide-file/tests/blank.rs`: the blank deck opens without a loss, has its layouts, and keeps what is
  typed into its title.
- `test/deck-kind.spec.ts`, `test/headless/deck-kind.spec.ts`: new, type, save, open again; a slide added,
  a template, a show, a damaged file, a save that fails, Enter into a text.
