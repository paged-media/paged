# ADR 1347 — Special characters and breaks have paged's names

- **Status:** Accepted 2026-12-07.
- **Scope:** Phase 3B, core track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md): `paged-script`
  (`object_model.rs`: `SPECIAL_CHARACTERS`, `BREAKS`; `object_model.js`: `paged.specialCharacters`,
  `paged.breaks`), `docs/reference/object-model.json` (`text`).

## Context

A script that writes text needs the characters a keyboard does not type: page-number and section
markers, the fixed-width spaces, dashes, discretionary hyphens, quotes, a forced line break, and the
breaks. paged stores some as Unicode (the spaces, dashes), some as its own private-use characters
(the markers, `paged_model::AUTO_PAGE_NUMBER_MARKER` and its siblings), a forced line break as
U+2028, and a column, frame or page break not as a character at all but as where the next paragraph
starts (`paragraphStartParagraph`). Nothing named them for a script, and the InDesign adapter needs
something to map its `SpecialCharacters` enumeration onto.

## Decision

- `paged.specialCharacters` names each special character paged stores — `paragraphBreak`,
  `forcedLineBreak`, `tab`, `autoPageNumber`, `nextPageNumber`, `previousPageNumber`,
  `sectionMarker`, `footnoteReference`, the spaces (`emSpace`, `enSpace`, `flushSpace`, `hairSpace`,
  `nonbreakingSpace`, `fixedWidthNonbreakingSpace`, `thinSpace`, `figureSpace`,
  `punctuationSpace`, `thirdSpace`, `quarterSpace`, `sixthSpace`), the dashes and hyphens, the
  zero-width characters, the symbols and the quotes — as the text paged stores for it: what
  `content` reads and what a write puts in. A frozen object, defined once (`SPECIAL_CHARACTERS`)
  and described in `object-model.json`.
- `paged.breaks` names the breaks — `columnBreak`, `frameBreak`, `pageBreak`, `oddPageBreak`,
  `evenPageBreak` — as the `paragraphStartParagraph` the paragraph after a paragraph break takes:
  a break is a paragraph break plus that row, written as one step.

## Evidence

- `crates/paged-script/tests/it/object_model_text.rs`:
  `special_characters_and_breaks_have_paged_s_names` (a marker, a dash and a forced line break
  written and counted; a page break as a paragraph break whose paragraph starts on the next page).

## Consequences

- The InDesign adapter maps `SpecialCharacters` onto these names (ADR 1349); a member paged stores
  nothing for (end nested style, indent to here, right indent tab, text variables, the
  directional marks) is refused there with 55, counted.
