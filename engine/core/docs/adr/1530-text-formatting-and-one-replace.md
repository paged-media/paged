# ADR 1530 — Text formatting and one replace are the engine's

- **Status:** Accepted 2026-12-29.
- **Scope:** `paged_wire` `find.rs` and `composite_ops.rs`, `paged-canvas` `model/structure.rs`,
  `model/composite_ops/text.rs` and `model/properties.rs`, `paged-script` `text_ops.rs` and
  `composite_ops.rs`, the editor's Find and text commands, and plugin-sdk's `host.text`. Applies
  PM-0026; extends ADRs 1021 (find) and 1529 (composites).

## Context

Two things a person does to text had a second implementation outside the engine.

- **Replace.** `findReplace` replaced the first hit or every hit. Find's Replace button takes the
  selected hit, and Replace All passes by locked, hidden, parent-page and overset text (ADR 1390),
  so the editor spelled out `^p`, `^&` and `$1` itself and sent deletions and insertions. The two
  spellings had drifted: an unknown `^x` was an error in one and text in the other.
- **Formatting a selection.** A selection counts bytes and paragraph breaks, a property is written
  to a range of characters, and at a caret the word or the paragraph is meant. The editor and
  plugin-sdk each converted the offsets, looked for the word and split the writes; scripts and MCP
  had to do it by hand.

## Decision

1. **A find says what each hit becomes.** `FindSpec.replace` fills `FindHit.replacement`: the text
   `findReplace` would put there, or none when it cannot be put in (`^m`).
2. **`findReplace` takes the hits a person means.** `at { storyId, start }` replaces that hit and
   no other; `eligibleOnly` passes by the hits that name a `skip`.
3. **`formatText { storyId, start, end, cell?, writes }`** is a composite. Offsets are caret
   offsets, `insertText`'s. A write is a path, a value and an optional `extent`:
   - a character property goes on the selected characters, or at a caret on the word it is in, else
     the word that ends there, else the one that starts there. A caret that touches no word is
     refused;
   - with `extent: "paragraphs"` it goes on every touched paragraph whole (a leading, say);
   - any other property goes on every touched paragraph, and a caret names its own, so an empty
     paragraph is reached too.
4. **What is held for the text typed next stays the editor's.** At a word's edge a person chooses
   the format of what they type next, and nothing in the document changes. `WordBounds.word` tells
   it whether the caret is in a word.
5. **A caret reads one character, by one rule**: the one before it, and at a paragraph's start the
   one after. The engine read the previous paragraph's last character there, so the editor and
   plugin-sdk had corrected the address before asking.
   A paragraph without text has no such character: the caret reads its empty run, or its style, and
   in a story with no paragraph yet what the first one will be set in. It read "mixed" before, so a
   new document showed no font. One rule, `paged-canvas/src/caret_run.rs`, serves the values and the
   facts that explain them.

## Consequences

- `paged.formatText` and the options of `paged.find`, `paged.findReplace` and `paged.findChange`
  give scripts, the command line, MCP, jobs and plug-ins the same edits.
- The editor's and plugin-sdk's word, paragraph and replacement code is deleted. plugin-sdk keeps
  `wordAroundCaret` as a public helper for reading.
- Replace All over text with nothing to change is refused with "nothing matches", as before.
