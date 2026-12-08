# ADR 1349 — InDesign's text, styles, find/change and GREP dialect map onto paged's model

- **Status:** Accepted 2026-12-07. Amends
  [ADR 1327](1327-indesign-documents-are-pageds-own-objects.md) (`TextFrame.contents` binds to
  the written `frame.frameText`; the adapter's own locating of a frame's range is gone) and
  [ADR 1344](1344-indesigns-page-items-and-rulers-map-onto-pageds-model.md) (the census coverage).
- **Scope:** Phase 3B, adapter track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md): `paged-compat-ids-dom`
  (`src/dom/text.rs`, `find.rs`, `grep.rs`, `layout.rs`, `tables.rs`, `footnotes.rs`; `mod.rs`,
  `doc.rs`, `coll.rs`, `items.rs`, `convert.rs`; `src/model.js`; `dom/classes/`: Text,
  Character, Word, Line, Paragraph, InsertionPoint, TextStyleRange, TextFramePreference,
  TextWrapPreference, AnchoredObjectSetting, Find/ChangeGrepPreference,
  Find/ChangeTextPreference, FindChangeGrepOption, FindChangeTextOption,
  Paragraph/CharacterStyleGroup, Table, Row, Column, Cell, Footnote and new members of Story,
  TextFrame, Document, DocumentPreference, Application, PageItem and the styles; `dom/enums/`:
  SpecialCharacters, Justification, VerticalJustification, AutoSizingTypeEnum,
  AutoSizingReferenceEnum, Leading, Capitalization, Position, FirstBaseline, ContentType,
  TextWrapModes, AnchorPosition; `dom/errors.toml`), the conformance cases, the GREP comparison
  (`tests/grep.rs`, `tests/grep/`, `tooling/oracle/indesign/scripting/record-grep.mjs`),
  `docs/reference/ids-dom.json`, `ids-conformance.json`.

## Context

ADRs 1345–1348 gave paged's object model text in units, ranges and insertion points, a frame's
text written, find and change with a `pattern` mode and a range scope, special characters by name,
and the tables, footnotes and anchored frames of a text. InDesign's scripts reach text through
its own classes, indexes and GREP dialect; PM-0022 §2 lets the adapter map names, numbers, its
text indexing, special characters and the GREP dialect, and nothing else.

## Decision

### 1. InDesign's text indexing

An InDesign index is a code-point offset into a story's `content` (paragraphs joined by one `\n`):
every paragraph mark is one character, an emoji one character (two UTF-16 units in `contents`),
as InDesign 20.0.1 counts (observed). The adapter's `StoryText`, built from the story's `content`
and its paragraphs, converts an index to paged's story-range offsets (an insertion point at a
paragraph boundary naming its paragraph, ADR 1345), to caret offsets (for `insertText` /
`deleteRange`) and back from paged's units, adding the marks InDesign counts (a paragraph's and a
line's trailing `\r`, a style range's). Characters and insertion points are index arithmetic;
words, lines, paragraphs and style ranges are paged's. A range's contents are written as the
story range's `content`, or through `deleteRange` and `insertText` when a paragraph mark is part
of it. paged's markers read as InDesign spells them (page numbers U+0018, the section marker
U+0019, a footnote reference U+0004); a single special character reads as its
`SpecialCharacters` value, as InDesign answers.

### 2. The classes and members

Text and its kinds (`contents`, `index`, `length`, the unit collections, `parent`,
`parentStory`, `parentTextFrames`, `itemByRange`, `getElements`, specifiers as InDesign writes
them), the formatting (`pointSize`, `leading`, `tracking`, `appliedFont`, `fontStyle`,
`fillColor`, `baselineShift`, `horizontalScale`, `verticalScale`, `capitalization`, `position`,
`underline`, `strikeThru`, `justification`, the indents and spacing) over paged's text rows; the
styles (`appliedParagraphStyle`, `appliedCharacterStyle`, `applyParagraphStyle`,
`applyCharacterStyle`, `basedOn`); `TextFrame.contents` on `frame.frameText`;
`textFramePreferences`, `textWrapPreferences`; tables (rows, columns, cells, contents, merge),
footnotes (`contents`, `footnotes.add`), anchored-object settings (position, offsets); `filePath`,
`pageWidth`/`pageHeight`, `contentType`; the aliases InDesign has (`NothingEnum.nothing`,
`SaveOptions.no`). Every enumeration value is the number InDesign 20.0.1 answers.

### 3. Find and change; the GREP dialect

`app.findGrepPreferences`, `changeGrepPreferences`, `findTextPreferences`,
`changeTextPreferences`, `findChangeGrepOptions` and `findChangeTextOptions` are the session's
state (ADR 1327); `NothingEnum.nothing` resets them. `findGrep`, `changeGrep`, `findText` and
`changeText` on the application, a document, a story, a text frame or any text call paged's
`find` and `change` on the matching paged object, the receiver as the scope. `grep.rs` translates
InDesign's GREP dialect onto the `pattern` mode (ADR 1346): `\r` and `~b` the paragraph
separator, `\n` the forced line break, `.` no break, `^`/`$` at paragraph starts and ends and
around forced line breaks, Unicode `\w` `\d` `\l` `\u` `\b` `\<` `\>`, POSIX and equivalence
classes, `\K` as a lookbehind, the inline modes, the `~` metacharacters onto paged's characters,
`$0`…`$9` and the `~` metacharacters in the change string. The text search's metacharacters
(`^p`, `^n`, `^t`, `^?`, `^9`, `^$`, …) translate the same way. What InDesign answers is kept:
an invalid GREP pattern finds nothing; an empty `findWhat` is 33794; hits are Character, Word,
InsertionPoint, TextStyleRange or Text by InDesign's rule; `changeGrep` answers InDesign's stale
texts (each hit's start moved by what the earlier hits lost against the last replacement's
length, and that length); `findGrep(true)` and `searchBackwards` answer in reverse. Find
criteria and change formatting beyond the two styles are read and written on the hits through
paged's rows.

### 4. What is refused, counted (55)

`clearOverrides` (paged has no clearing of a range's overrides), `tables.add` anywhere but the
story's end, a frame's `contentType` changed, a header row removed, the special characters paged
stores nothing for (directional marks, indent to here, end nested style, text variables), a GREP
construct with no ECMAScript counterpart, the auto-size reference point and "no line breaks"
(no frame rows yet), style groups' names; a non-default find option paged cannot honour is
counted without throwing.

### 5. Conformance and the GREP comparison

Nine cases recorded with InDesign 20.0.1 — `text-ranges`, `text-formatting`, `find-change-text`,
`find-change-grep`, `special-characters`, `copy-fit`, `tables`, `footnotes`, `anchored-objects` —
pass on every dimension: the ratchet rises from 26 to 35 of 35. `tables` adds a table at a story's
end, writes and reads cells, merges two (the merged cell holds the text of the cells it covers, as
InDesign merges) and unmerges them; `footnotes` adds two at insertion points and reads them;
`anchored-objects` anchors a rectangle at an insertion point (`insertionPoints[i].rectangles.add`
onto paged's `insertAnchoredFrame`, inline by default as IDML's default position reads now) and
reads and writes its anchored-object settings. The copy-fit case shrinks a frame's point size by 0.5 and tightens its
tracking by −5 until the frame no longer overflows, as production scripts do; paged takes the
same number of steps as InDesign.

The GREP comparison (`tests/grep.rs`) runs one script (`tests/grep/script.jsx`, ES3) over a
multilingual text — accented Latin, ligature-prone words, Greek, Cyrillic, a CJK sample,
Arabic-Indic digits, an emoji, numbers, mail- and URL-like tokens, tabs, forced line breaks, an
empty paragraph and the special spaces, dashes, quotes and markers — for 333 patterns
(`patterns.json`: literals, classes, anchors, POSIX and equivalence classes, metacharacters,
quotes, lookarounds, `\K`, groups, modes, 29 change cases), recorded with InDesign 20.0.1
(`record-grep.mjs`). Through the adapter 318 of 333 are identical (95.5 %: every hit's index
and contents, every change's answered texts and the story after it); the test holds the share at
95 % or more and the differing patterns to `differences.json`, each with its reason:

| Patterns | Why they differ |
|---|---|
| `anchor-empty-matches`, `word-starts`, `word-b-digit`, `word-b-runs` | InDesign's search does not start a match at some word starts after a hyphen, a symbol or an apostrophe that follows a word (`2026-12` gives no `\b` before `12`), and drops the empty match at the story's start; no rule was found that reproduces every case, so paged's boundaries are the plain ones |
| `quote-double-open`, `quote-double-close`, `quote-single-open`, `quote-single-close`, `change-quotes` | `~{ ~} ~[ ~]` follow the text's language in InDesign (a German text's opening quote is „); paged translates them as the English quotes |
| `unsup-conditional`, `unsup-G`, `unsup-branch-reset` | conditionals, `\G` and branch resets have no ECMAScript form: refused with 55, counted |
| `change-case-change`, `change-column-break` | a case change in the replacement and a column break: paged's replacement cannot put them in; refused with 55, counted |
| `change-backslash` | InDesign answers the changed text of an escaped backslash one character longer than it wrote |

Recording showed that `findGrep` with `\B` alone never returns in InDesign (its memory grows
without bound) and that a pattern that can only match empty text misbehaves there (`\<`, `\A`
alone find nothing, `\>` only its first hit); the recorded set leaves those out.

## Evidence

- `crates/paged-compat-ids-dom/tests/conformance/`: 35 of 35 (`ids-conformance.json`).
- `crates/paged-compat-ids-dom/tests/text.rs`: indexing round trips, marks, insertion points on
  both sides of a mark, special characters read and written.
- `crates/paged-compat-ids-dom/tests/grep.rs` and `tests/grep/`: the recorded patterns.
- `src/dom/grep.rs`: each construct translates and compiles with `regress`.

## Consequences

- The census's weighted coverage (`weightedMembers`) rises from 65.5 % to 74.1 %, and to 75.4 %
  with Phase 3A's links and fonts (engine ADR 1333). The rest of the most used members are
  ScriptUI's dialog members (`show`, `text`, `value`, `onClick`, …), the windows a server does
  not have and the general preferences: the phase's 80 % is not reached through the object model,
  and the gap is recorded in `status.md`.
- `appliedFont` (text, story, paragraph and character styles) answers the document's `Font`
  (engine ADR 1333's `document.fonts`) whose family and style it is set in, and the font's name
  (family and style joined by a tab) when the report does not list it, as InDesign answers a font
  it lacks; it is written as a `Font`, that name or the family alone.
- Left, with what paged should gain: a style's rows read through its `basedOn` (InDesign reads
  the effective value), auto leading told apart from "the style's", clearing a range's overrides,
  a table put in at an insertion point and text converted to a table, a footnote's text as rows of
  its own, the anchored-object reference points and `insertAnchoredObject`, the auto-size
  reference point, deleting an anchored frame (paged's `deleteFrame` reaches only the spreads'
  items), a character for tables and anchored objects (indices after one differ by one per
  object).
