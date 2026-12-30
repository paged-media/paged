# ADR 1517 — Text is stepped, copied and undone as a writer sees it

- **Status:** Accepted 2026-12-29.
- **Scope:** `paged-canvas` (`caret_step.rs`, `text_clip.rs`, `model/text_history.rs`,
  `undo_label.rs`, `RequestCaretNav`, `ExportText`, `UndoApplied`, `RedoApplied`), `paged-wire`
  (`Mutation::FormatInsertedText`). Riding the v93 bump. The editor's half is
  [editor ADR 1262](../../../../apps/editor/docs/adr/1262-text-is-edited-as-in-indesign.md).

## Context

The engine counts text in UTF-8 bytes, and the editor counted characters by itself: it took one
byte off for Backspace. After "ü" the engine refused that offset twice, and the third press took
the letter before. The right arrow walked past the end of the text, where typing is refused. An
undo did not say what it had changed, so the caret stayed where the undone text had ended. Every
typed letter was a step of its own, and copied text had no way to carry its formatting.

## Decision

1. **The engine answers every step of the caret.** `RequestCaretNav` takes `previousCharacter`,
   `nextCharacter`, `previousWord`, `nextWord`, `previousParagraph`, `nextParagraph`,
   `storyStart` and `storyEnd` beside `up` and `down`, in a story's body or in a table cell. A
   character is a grapheme cluster and a word is Unicode's (UAX #29). There is no step past either
   end: the answer is `null`. `storyEnd` also takes an offset past the text, which is how a caller
   brings a caret back inside it.
2. **A step of the history names the text it changed.** `UndoApplied` and `RedoApplied` carry
   `textSelection`: the range as it reads after the step, or none when the step changed no text or
   more than one text.
3. **A typed run is stored as one insert.** A coalesced run (ADR 1304) of adjoining inserts becomes
   one `InsertText`, so its undo and redo are one edit and name one range. A paragraph break ends
   what can be joined.
4. **Copied text carries its formatting.** `ExportText` answers the letters and an opaque
   `formatting`. `formatInsertedText`, sent in one batch after the `insertText`, puts it on them.
   - The letters take the copied runs' formatting, plain ones included: they do not take on the
     formatting around them.
   - A paragraph takes the copied paragraph's attributes only when its end was copied too.
   - A style the document does not have is left out.
   - Formatting that does not fit the text it is applied to is refused, and with it the batch.
5. **It needs the permission of a text style.** A session that may write text but not format it is
   refused `formatInsertedText`; the caller then sends the plain text.
6. **Steps of text have their name.** A batch of text operations reads "Typing" or "Paste" in the
   history, not "Multiple changes".

## Consequences

- `formatting` is written and read by the same engine. It is not a file format: a copy that a
  later engine cannot read is pasted as plain text.
- What is copied is text. An anchored object or a table inside the range is not in the copy.

## Amendment (2026-12-30): text from another application's file

The text copy is `paged_store::TextClip`, which a file reader can fill as well. The styles such a text
names come as a snippet of styles alone (`pasteElements` takes a snippet without items), sent before
the text in the same batch: a style the document lacks arrives, one it has stays its own.
