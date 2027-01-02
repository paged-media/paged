# ADR 633 — A Word document of its own

- **Status:** Accepted 2027-01-02.
- **Scope:** `doc-file` (`blank`, `formats`), `docx-export` (`para_format`, `numbering`), `docx-js`,
  `packages/doc-bundle` (`word-kind.ts`, `headings-panel.tsx`, `word/commands.ts`). On editor ADRs 1265,
  1266 and 1267 (an application owns its kind of file) and ADR 631 (`doc-file` is the one door). Amends
  ADR 608 (list indents).

## Context

The Doc application opened on a blank publishing page where typing did nothing, and Save wrote `.paged`.
A word processor begins in a blank Word document and saves that document. Two things stood in the way.
There was no blank Word document to begin in. And a save kept what was typed and the character formatting,
but not what was set on a paragraph: alignment, indents, spacing and lists were lost without a word.

## Decision

1. **A blank Word document is made in Rust.** `doc_file::blank(paper, language)` writes a `.docx` through
   the writer a new file already had: one section, Word's margins, Calibri 11, and the styles a writer
   expects by their Word names. The paper follows the region of the language (Letter where it is the
   custom, else A4). It opens through the same path as any file, so there is one way in.
2. **The bundle offers a document kind, `media.paged.doc.documentKind.word`.** Its documents are pages in
   the editor's engine, so it says nothing of revisions or undo: the editor's own hold. It opens `.docx`,
   `.docm`, `.dotx`, `.dotm`, `.rtf`, `.odt` and `.ott`. A template makes an untitled document.
3. **It saves `.docx`, or `.docm` for a document that has macros.** Rich text and OpenDocument save as
   `.docx` under the same name.
4. **A save that fails is a failure.** The exporter of the full editor answers the file as it was opened
   when it cannot write the edited one, and says so. The kind rejects, the document stays unsaved, and the
   file it came from is its own command, *Export the original file…*.
5. **What is set on a paragraph is saved** (`docx-export/src/para_format.rs`). The save compares each
   paragraph's own formatting with the formatting the Word paragraph was opened with, and writes only what
   differs into its `w:pPr`: alignment, indents, spacing, line spacing, its list, shading and borders. The
   rest of the paragraph's properties stays as it was. An added paragraph is compared with the neighbour
   whose properties it takes.
6. **Lists are Word's own.** A list made in Paged becomes an instance in `word/numbering.xml`, which is
   made when the file has none. Neighbouring items share one; numbers that start again get a new one. An
   item that stays in a Word list and moves a level keeps that list. New files and saved ones write their
   lists with the same code (`docx-export/src/numbering.rs`).
7. **Bullets and Numbering indent as Word's do**, half an inch a level with the marker a quarter inch
   before the text, where the text has no indent of its own. Tab and Shift+Tab move the indent along.
8. **What cannot be written is said.** Links, pictures and tables put in on the canvas, paragraph
   formatting set in a table's cell, and the settings the writer does not know (tab stops, drop caps,
   hyphenation, lines kept together, highlighting, hidden text, underline styles, character scale and
   the like) are counted among the losses of the save, and named in Activity and errors.
9. **The outline of the application lists the headings as they are now**, read from the text after each
   edit. What the other outline says (which frame holds the file, what an export writes) has no meaning
   where the file is the document.
10. **The application's bar has what a writer uses and what a save keeps.** Styles, font and size, bold to
    strikethrough with the text colour, lists and indents, alignment and line spacing; the rest is under
    More. Left out are the controls whose result the writer drops (decision 8) and the kinds of list, which
    the Format menu has. The colours are Word's standard ones and the document's own; a standard colour
    becomes the document's swatch with the first text that takes it. The fonts are the document's and the
    three every Word file has here (Arial, Calibri, Calibri Light; engine ADR 1585). The status bar says the
    page and the number of words.
11. **A script can have the file a document was opened from.** *Export the original file…* saves it where a
    person says; called as a typed command it answers the bytes and the name.
12. **A blank document has an empty header and footer.** The writer saves the headers a file has and adds
    none, so one written in a new document would have been lost.
13. **After a heading comes the style Word names** (`w:next`): the importer reads it, and Enter at the end of
    the heading uses it (engine ADR 1018). A style that names none, or itself, goes on.
14. **An empty line has its look in the file**, on its paragraph mark, as Word keeps it. The importer reads
    the font and the size of a mark and nothing else, so what is typed there after opening the file anew
    has those two.

## Consequences

- A document from the full editor gains the same save: it is one writer.
- A save builds the as-opened document once more to compare with. It did so already for a deleted section.
- Shading and borders set in Paged are in the file, and Word shows them. The importer still does not show
  a paragraph's `w:shd` and `w:pBdr`, so Paged does not show them again after the file is opened anew.
- Another font than the document's and those three comes in through the Fonts panel first.
- The application's menus leave out what the writer leaves out: Insert ▸ Table, Picture and Link, Text
  highlight color, Hidden text, Double underline. A row comes with its writer.

## Evidence

- `doc-file/tests/blank.rs`: the blank file opens without a loss on both papers and round-trips.
- `doc-file/tests/formats.rs`: each format, lists in a file without any, a list of several levels, Word's
  own list moved, turned off, and what is said to be lost.
- `test/word-kind.spec.ts`, `test/headless/word-kind.spec.ts`: new, type, save, open again; a template,
  macros, rich text, OpenDocument, a damaged file, a save that fails.
