# ADR 315 — Footnotes, destinations, cross-references and index entries are host commands

- **Status:** Accepted 2026-11-11. Amended 2026-12-18: the Index panel's form is a topic path, one
  field per level (Main topic, Subtopic, up to four), and "Mark reference" calls the same
  `insertReference` over the same door; Generate updates an existing generated index instead of
  making a second one, see ADR 1248. Amended 2026-12-18 by Direct Layout track PN-3 (20.03): the
  Cross-References panel lists every source with its state and its Update is one undo step over
  both kinds of source, see ADR 1248 and the amendment below.
- **Scope:** `apps/canvas/src/reference-commands.ts` (the commands, the Type menu rows, the door
  over the live text selection), the typed twins registered in `apps/canvas/src/app/mount.tsx`, the
  Cross-References and Index panels' forms; the shared insert in `platform/shared/helpers`
  (`text-references.ts`); paged.doc's References dialogs (`modules/doc`, doc ADR 612 amended).

## Context

Inserting a footnote or an endnote, a named destination (InDesign's hyperlink text destination,
Word's bookmark), a cross-reference and an index entry existed only as paged.doc commands and its
References panel, writing the engine's own ops (`insertFootnote`, `insertEndnote`,
`insertTextAnchor`, `insertCrossReference`, `insertIndexMarker`). Nothing about them is Word's: an
InDesign or a slide story takes them the same way, and the host's Cross-References and Index panels
only listed what exists.

## Decision

- **One insert, in helpers.** `insertReference(door, insert)` builds the one op at the caret (a
  note at the character offset, the others at the content offset); a door is the text selection,
  the character range and `mutate`. `referenceTypedCommands(door)` makes the five typed commands.
- **Host commands.** `paged.insert.footnote`, `endnote`, `bookmark`, `crossReference` and
  `indexEntry` run it over the live text selection, one undo step; a refusal (no cursor, no name, a
  topic of more than four levels) lands in the Problems panel. Run bare, the bookmark and
  cross-reference commands open the Cross-References panel and the index entry the Index panel,
  where their forms are. The Type menu has Insert footnote, Insert endnote, Insert bookmark…, Insert
  cross-reference… and New index entry….
- **Panels.** The Cross-References panel has a destination name with "New destination at the
  cursor" and "Insert cross-reference" (its text, its page number, or above / below). The Index
  panel has a topic (`Main:Sub`) with "New page reference".
- **Typed twins.** The same five are typed commands (`paged.insert` in the object registry), which
  scripts, the CLI and paged.doc's Word-styled References dialogs call by id. Doc keeps its
  dialogs and keys (Cmd+Alt+F, Cmd+Alt+D); they call the host commands, and on a host without them
  (the headless harness) run the same shared insert through `host.text`.

## Consequences

- Every kind of document inserts footnotes, destinations, cross-references and index entries from
  the host, the same way.
- A text-anchor destination does not appear in the Bookmarks panel (PDF bookmarks); it is the
  destination a cross-reference names.

## Amendment 2026-12-18: the sources and their states, and one Update for both kinds

Amended 2026-12-18 by Direct Layout track PN-3 (the brief's 20.03), see
[ADR 1248](1248-direct-layout-decisions.md).

A cross-reference is one of two things in the model. An imported InDesign one is a
`CrossReferenceSource` with a format, and the `crossReferences` lookup (engine ADR 1394) gives
its page, the text it reads now, whether that text is out of date and whether its destination
is gone. The one this panel inserts is a Word field (`PAGEREF _RefN \h` or `REF _RefN`, engine
ADR 1022) over a hidden `_Ref` anchor at the heading, and the `textFields` lookup gives its
result and page. The panel lists both under the form (`panels/structure/references/cross-reference-sources.tsx`):
the source's page and the words it reads, where it points (the heading and its page, through the
anchor and the resolver's numbering), and a badge for "Out of date" or "Destination missing". A
hidden `_` anchor is not offered as a target of its own.

**Update** sends `updateCrossReferences` for the InDesign sources and `updateFields` for each
field reference, under one coalesce key: one undo step, whatever it rewrote. A field that
already shows its result is not a failure; when nothing changed the panel says the references
are up to date.

Evidence: `DL-20.03` in `apps/canvas/test/panels/references.dom.test.tsx` (preview page 6,
insert on page 3, move the heading's page to 8: the row reads "Out of date", Update makes the
text "(see page 8)" with the prefix and the sentence kept, in one undo step).
