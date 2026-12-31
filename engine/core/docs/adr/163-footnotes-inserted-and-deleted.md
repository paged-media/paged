# ADR 163 — Footnotes inserted and deleted, over the wire and through a save

- **Status:** Accepted 2026-10-16.
- **Scope:**
  - `paged-wire`: `Mutation::InsertFootnote`, `Mutation::DeleteFootnote` (`v0.71.13`, on protocol 71).
  - `paged-mutate`: `Operation::InsertFootnote`, `Operation::RemoveFootnote` (`apply::footnote`),
    and footnote ids in the id scan.
  - `paged-canvas`:
    - the `footnotes` collection (`FootnoteSummary`);
    - a text delete that covers a reference takes its note;
    - a merge of two paragraphs keeps the end paragraph's notes, table and anchored frames.
  - `paged-script`: `paged.insertFootnote`, `paged.deleteFootnote`.
  - plugin-publish `idml-export`: a run's footnotes follow the model through a save.

## Context

The model carries a footnote as InDesign writes it:
- a reference character in its host paragraph's text, where the note's number prints;
- the note itself on that paragraph, whose own text opens with the same character (its number)
  and the separator.

The engine rendered imported notes (ADRs 156, 160, 161), but nothing could add or remove one.
Text edits did not know about them either:
- Deleting a reference left its note behind. The renderer, finding fewer references than notes,
  fell back to the notes' recorded anchors and still printed it.
- Merging two paragraphs dropped the second paragraph's notes after the deletion.

The IDML writer replayed a run holding a `<Footnote>` verbatim, so neither change could have saved.

## Decision

**`InsertFootnote { storyId, offset, paragraph?, text }` adds both parts.**
- It writes the reference at a story character offset, in the same contiguous address space as
  `InsertHyperlink` and `InsertAnchoredFrame`.
- It writes the note: its number, the document's separator (`SeparatorText`, a tab by default),
  then `text`. The model mints the note's id.
- Every anchor after the reference in its paragraph moves on by one character.
- `paragraph` names the paragraph outright where an offset is ambiguous: the end of one paragraph
  and the start of the next share an offset.
- The inverse is `RemoveFootnote`.

**`DeleteFootnote { storyId, footnoteId }` removes both parts.**
- The reference is found as the renderer finds it: the paragraph's k-th reference character for
  its k-th note when the paragraph holds one per note, the note's anchor otherwise.
- Its inverse puts the note back as it was: its paragraphs travel as a JSON blob on the inverse,
  as table deletes carry theirs. The paragraph is named in the inverse.

**A note goes with its reference in a text edit, as in InDesign.**
- `DeleteRange` drops the notes whose references it deletes.
- When a delete merges two paragraphs, what follows the deletion in the second paragraph moves into
  the first with its text: its notes, its table and its anchored frames.
- Undo restores the paragraphs from the delete's snapshot, notes included.

**The `footnotes` collection lists every note:** its id, story, reference offset, the label it
prints and the page it is set on (from the last layout), and its text.

**A save writes what the model holds** (plugin-publish).
- A `<Footnote>` is the reference character in its run's text, as the parser reads it.
- An unchanged run replays byte for byte.
- A changed run writes its text around each reference and, at each, its note. A note the run held
  already keeps its own bytes. A new one is written as InDesign writes a note:
  `<Content><?ACE 4?>⇥text</Content>`.

## Result

- `footnote_ops` covers:
  - a note inserted mid-story, which numbers in its place and undoes;
  - a note deleted, which takes its reference, and undo restores both exactly;
  - a text delete over a reference, which takes its note;
  - a save that writes both an inserted and a deleted note.
- The render-effect sweep covers both ops.
- The script surface reaches 131 of 132 wire ops.

## Not yet

- **Editing a note's own text.** A note's paragraphs are not addressable by the text ops yet.
- **Endnotes** (L-02).
- **Frame-level footnote options.** A frame's own footnote override has no property path (ADR 160).

## Amendment (2026-12-31): a story with no source part writes its notes

"A save writes what the model holds" was true of a story read from IDML only. The writer of a new story
(text typed or placed in Paged, a Word file) knew no footnotes: it left an empty range where the reference
was. The next save matched ranges to runs by their order, so the note took the place of the text after it.
IDML exports had that text missing; a `.paged` file did not, since it opens from the native model.

- One function writes a run's text with what stands at its markers (`emit::write_run_text`), for a whole
  run and for a stretch of one cut at a page number or an object.
- A note is written with its paragraphs' properties, its fonts, its links and its empty lines.
- The three exceptions for stories with footnotes are gone: paragraphs are paired by what they say, a story
  that lost one is written fresh, and an object anchored since is added. The count of a story's paragraph
  ranges no longer takes in those of its notes.
- A part saved with the note missing is repaired: when a story with footnotes would read as other text than
  the model's, it is written fresh.
- `idml-export` `footnotes_written_fresh` and `paged-host` `words` hold this.
