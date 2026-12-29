# ADR 236 — A caret holds the character style chosen at it

- **Status:** Accepted 2026-10-19.
- **Scope:** `packages/shell/src/state/content-selection-context.tsx` (`typingStyle`,
  `heldTypingStyle`), `apps/canvas/src/panels/character-styles-panel.tsx`,
  `apps/canvas/src/panels/style-apply.tsx` (`caret`), `apps/canvas/src/ui/useTextEditing.ts`
  (`insertAt`). No engine or wire change.

## Context

Choosing a character style with a collapsed caret sent a write on the empty range; the engine
stores no style on an empty range, so nothing was kept and the list showed nothing applied
(finding PN-152). In InDesign a character style chosen at an insertion point applies to the
text typed there, and the Character Styles panel marks it.

## Decision

1. **The caret holds it.** At a collapsed caret the Character Styles panel hands the chosen
   style to the content selection (`setTypingStyle`) instead of writing, and marks it applied
   while the caret stays where it was chosen.
2. **The next insert carries it.** An insert at that caret (typing, a glyph, a paste through
   `insertAt`) is one batch: the text, then `set appliedCharacterStyle` on the inserted range.
   One undo step. The text typed after it extends that run.
3. **Any new selection drops it.** Moving the caret, selecting, or leaving the text clears it,
   as in InDesign. A caret in a table cell holds nothing yet (cell ranges have their own
   address form).

## Consequences

PN-152 closes; the Character Styles panel's finding test and "text typed at that caret
carries the held style" hold it. Paragraph styles need no hold: a caret applies them to its
whole paragraph.

Amended 2026-12-18 (Direct Layout 16.02), see [ADR 1248](1248-direct-layout-decisions.md): the
held style is one state for every surface. The shell's `useCharacterStyleProperty` is
`appliedCharacterStyle` of the text selection, held at a caret: the control bar's character
style reads and chooses through it, as the Character Styles panel does, so a choice made on
either is the one the other shows and the one the next insert carries. Choosing at a caret
writes nothing. The panel's "Next text" line names the held style ("Only characters typed from
this point take Emphasis."), and over a range Clear style sets `[No character style]` on the
selected characters alone. Evidence: `character-styles-browser.dom.test.tsx` (DL-16.02).

Amended 2026-12-18 (Direct Layout 09.21): a caret in a table cell holds a style too. The held
style records the cell (`TypingStyle.cell`; one comparison, `heldStyleAt`), the bar and the
Character Styles panel hold at a cell's caret, and `insertAt` sets the style on the characters
typed in the cell's own text (`typedTextAddress`, the address grammar's cell part), in the
insert's one undo step. The cell's offsets become characters as the body's do, over the cell's
own text (`cellText`, engine ADR 1348), so the style lands on the typed characters past an
umlaut or a paragraph break too. Evidence: `table-text.dom.test.tsx` (DL-09.21).

Amended 2026-12-29 ([ADR 1262](1262-text-is-edited-as-in-indesign.md)): the caret holds local
formatting too. Bold, a size or any other character format chosen at a caret outside a word is kept
in the same place (`TypingStyle.formats`) and carried by the next insert.
