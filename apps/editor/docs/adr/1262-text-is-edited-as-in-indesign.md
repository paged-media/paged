# ADR 1262 — Text is edited as in InDesign

- **Status:** Accepted 2026-12-29.
- **Scope:** `apps/canvas/src/ui/useTextEditing.ts` and `ui/text-editing/`,
  `commands/text-format-commands.ts`, `commands/clipboard-commands.ts`,
  `app/integration/use-caret-in-view.ts`; `packages/shell/src/state/selection-ends.ts`,
  `text-turns.ts`, `history-caret.ts`, `focus/key-ownership.ts`, `registries/keybinding.ts`;
  `platform/shared/panel-kit/src/field-keys.ts`; `modules/doc` (Word's keys). Engine:
  [ADR 1517](../../../../engine/core/docs/adr/1517-text-is-stepped-copied-and-undone-as-a-writer-sees-it.md).
  Amends [ADR 1232](1232-performance-budgets.md) decision 6,
  [ADR 234](234-keyboard-focus-and-text-input.md) decision 5 and
  [ADR 236](236-a-caret-holds-its-character-style.md) decision 3.

## Context

A check of the running editor before version 1 found that everyday typing could lose text. After an
undo the caret stood past the end of the story and new letters were refused. Backspace after "ü"
deleted the wrong letter. One undo took back one letter. There were no keys for a word or a
paragraph, the Edit menu greyed Cut, Copy and Paste while text was selected, and most of it did not
work in a table cell.

## Decision

1. **The keys are InDesign's.** On Windows and Linux Ctrl takes the place of ⌘.

   | Key | Alone | With ⌘ |
   | --- | --- | --- |
   | ← → | a character | a word |
   | ↑ ↓ | a line | a paragraph |
   | Home, End | the line's ends | the story's ends |
   | ⌫ ⌦ | a character | a word (⌥ too) |

   Shift extends the selection from the end that stays. ← and → without Shift leave a selection at
   its own edge. ⌥ with an arrow keeps changing leading and tracking (F-34).
2. **The engine knows where a step ends**, never the editor: a letter of several bytes, an emoji
   and the text's ends are its business.
3. **One undo takes back what belongs together**: a word with the spaces after it, or the letters
   deleted one after the other. A new word, a paragraph break, a pause of a second, a caret put
   elsewhere and any other change start the next step.
4. **The caret follows the history.** After an undo or redo it stands at the end of the text that
   changed, and it is always inside its text.
5. **Cut, Copy and Paste have one implementation** for the keys, the Edit menu and the context
   menu (`TEXT_CLIPBOARD`). Text pasted from the editor keeps its formatting; from another
   application it is plain. A cut takes nothing out until the text is on the clipboard.
6. **A table cell is text like any other.** Click, drag, copy, bold and the rest work in it. Tab
   goes to the next cell and Shift+Tab to the one before; Tab in the last cell adds a row.
7. **A format chosen at a caret is held for the text typed next.** Inside a word it formats the
   word, as before. What was pressed first takes effect first: a command on the caret's formatting
   takes its turn among the keys (`text-turns.ts` of the shell, a module's through
   `host.text.inTurn`), so ⌘B between two words typed quickly stands between them. So does a press
   that puts the caret or ends a drag over text: what is typed next goes there. Enter carries a held
   format to the next line. What was pressed in a document is not done to another one.
8. **The view follows the caret** when a key takes it out of the window, just far enough. A press
   or a scroll on the canvas stops that until the next key.
9. **A field keeps its own keys and lets the shortcuts through.** Save, Search and Find work with
   focus in any field, and while a sheet cell or a web text is edited, unless the module takes
   the key itself. A text field keeps copy, paste, select all and undo for its own text; a
   dropdown, a checkbox and a slider have none, so ⌘Z undoes the document there. On a Mac a
   character typed with Option is text, not a shortcut.
   A choice made in a dropdown with the pointer hands the keyboard back to the text or the
   canvas, when the user came from there, as a tool or a menu does (ADR 234 decision 2); changed
   with the keys, or in a dialog, a dropdown keeps it (`focus/dropdown-return.ts`).
10. **Every Word shortcut has a Ctrl version** (without it Ctrl+R reloads the page). The indents
    are Word's own on each platform: Ctrl+Shift+M and ⌘⇧M on a Mac, Ctrl+M and Ctrl+Shift+M on
    Windows.

## Consequences

- An edit's undo step is chosen in one place, `ui/text-editing/typing-runs.ts`.
- The caret's column is not remembered over a short line: ↓ then ↑ can end elsewhere. Unchanged.
- Text copied here and pasted into another application is plain text.
