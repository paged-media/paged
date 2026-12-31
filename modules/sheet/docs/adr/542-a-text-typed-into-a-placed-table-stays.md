# ADR 542 — A text typed into a placed table stays until the workbook's own value changes

- **Status:** Accepted 2026-12-30. Extends ADRs 505, 522, 534 and 537.
- **Scope:** `sheet-file/src/page/{edits,place,doors,refresh}.rs`, `paged-host/src/workbook/refresh.rs`,
  `sheet-bundle/src/{lower,chain-lower,chain-reflow,page-reads,session}.ts`.

## Context

A placed range is a table of the document's: the Type tool, a script, Find and Replace or a person's `paged set` can
change its text. Its frame's binding records the hash of what the workbook wrote, and the document keeps that content
(ADR 537), but nobody compared the page with it. A refresh took the page for what it had written:

- a cell changed on the page and in the workbook lost as many bytes as the old value had, so the rest of a longer
  text stayed in front of the new value, or half a letter was asked for and the whole refresh was refused;
- a cell changed on the page only stayed as it was, and nothing said that page and workbook differ;
- in a chain of frames, a header row the document had added above the workbook's was not counted, so every
  text went one row too high.

After an undo the editor compared the restored page with what it had written last instead of with what the
restored binding names.

## Decision

1. **The page is read before it is written.** The table is compared with the content its binding names: its header and
   footer bands, its rows and columns, the text of every cell. What differs was changed in the document. The native
   host reads it at every refresh, the editor when the document changed since its own last write.
2. **A changed text stays while the workbook's own value in that cell stays**, wherever the cell's row moves: down the
   table, or into the next frame of a chain. An emptied cell stays empty the same way.
3. **It gives way, whole, when that value changes or its row goes.** The workbook is the source; the document's change
   was made against a value that is no longer there.
4. **Both are said.** The native host reports them with the run (`changed on the page and kept`, `… now replaced by the
   workbook`, with the texts). The editor shows a notice for what was replaced, with Undo as the way back, and logs what
   stays.
5. **A table with other rows or columns than the workbook wrote is replaced by a new one**, as before, and that is said
   too: what someone put among the workbook's rows cannot be told from them.
6. **The binding goes on recording what the workbook wrote**, never the document's text, so the next refresh finds the
   same differences again.

## Consequences

- Formatting was the document's already (ADR 537) and stays with the text. Text formatting of a cell whose text the
  document changed is written over the whole text, not by the workbook's runs.
- A window that scrolls a changed cell out of its frame drops the change, like a row that goes.
- A refresh of a table the document may have changed reads all its cells once; the read replaces the one that
  counted its rows.

## Alternatives considered

- **Overwrite the page at every refresh.** One rule less, and every correction made on the page is lost with the next
  unrelated edit of the workbook, without a word.
- **Write the page's text back into the workbook.** The page shows formatted text; `1.234,50 €` is not the value
  `1234.5`, and a formula has no text to take back.

## Evidence

- `sheet-file/tests/it/page_edits.rs`: kept, replaced, moved with its row, bands, reshaped, moved to another table of a
  chain.
- `paged-host/tests/it/sheet.rs`: typed through a script, kept through an insertion of rows, replaced with its own value,
  undone; and every workbook of the test set, whose untouched tables are not said to be changed.

## Amendment 2026-12-31 — a change made while a refresh is under way

A refresh of the editor measures texts and reads pages before it writes. The session took every change it saw in that
time for its own, so a header row added then was not counted, and the texts of this refresh and of all later ones went
one row too high.

1. **A change is the session's when its reply says so.** An event arrives before the reply of the write that made it:
   events seen while a write is on its way are kept until the reply names its step. All others are the document's, at
   once (`own-writes.ts`).
2. **The table is read last**, right before the change is worked out, and a refused change is worked out again when the
   document changed meanwhile. Before, it was repeated for the old table, without its text formatting.
3. **The table of a binding without ids is asked of the document** (`story > table`), as the native host does. A hit
   test down the frame's first column found it only on a page that had been laid out where the test looked.

Tests: `sheet-bundle/test/own-writes.spec.ts`, `session-wave9.spec.ts` (a header band added while a refresh is under
way).
