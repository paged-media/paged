# paged.doc — status

> Status as of 2026-12-30: the last time this page was brought up to date. The
> live, tested state of every capability is the capability record,
> [docs.paged.media/state](https://docs.paged.media/state/).

## A Word document of its own (2027-01-02, ADR 633)

- **The Doc application** (`?solo=paged.doc`) begins in a blank Word document, types at once, and opens and
  saves Word files: `.docx`, and `.docm` for a document with macros. Templates open as new documents;
  rich text and OpenDocument save as `.docx`.
- **Paragraph formatting is saved:** alignment, indents, spacing, line spacing, bullets, numbering, list
  levels, shading and borders. What was not changed stays byte for byte.
- **Said to be lost in a save:** links, pictures and tables put in on the canvas, paragraph formatting set
  in a table's cell, and the settings the writer does not know: tab stops, drop caps, hyphenation, lines
  kept together, highlighting, hidden text, underline styles, character scale.
- **Not shown when a file is opened:** a paragraph's own shading and borders. They stay in the file.

## Word documents edited on every surface (2026-12-30, ADR 632)

- **One model.** `doc-model` answers the document, block, run and merge field objects and the commands
  that need no caret, for the editor and for `paged`, scripts, the MCP server, jobs and `/run`.
- **Breaks, page setup and the header and footer options** are engine operations, so a Word document
  that was saved as `.paged` keeps its header editing when it is opened again.
- **Only in the editor:** the commands on a text selection, going to a change or a comment, a new
  comment at the caret, the panels and the Story view. A script edits text, comments and changes by
  their place or id.
- **Only in the editor and `paged-node`:** the template field kinds.

## Word files on every surface (2026-12-30, ADR 631)

- **One door.** `doc-file` opens a `.docx`, `.dotx`, `.docm`, `.dotm`, `.rtf`, `.odt` or `.ott` as a
  whole `.paged` document, places one as page items and writes a `.docx` or `.docm` from a document.
  The editor, the command line, scripts, the MCP server, jobs and `/run` call the same functions.
- **Every document is built natively.** The TypeScript pour, the placement batch and the bundle's own
  read-back are deleted. What the model has no place for is left out and reported (`docx.*`).
- **Paragraphs typed or removed find their place.** They are written beside or taken out of the
  neighbours they have in the document; before, the text after them moved into other paragraphs.
- **Not written back:** links, pictures and tables made on the canvas; a table or a section deleted in Paged keeps its Word text, and the save says so.
- **Not placed with an inserted document:** headers, footers, endnotes and further pages.

## Written files checked; wrappers in every place (2026-11-28)

- **Package check.** Every `.docx` the round-trip tests write goes through a structural check
  (`docx-conformance/tests/it/written.rs`, the check itself shared with paged.slide in
  `modules/slide/pptx-export/tests/support/package_check.rs`): every XML part parses, the content
  types cover every part and name none that is missing, every relationship target and every
  relationship id a part uses exists, the main part is there with its type, and no comment, note,
  drawing object or bookmark id occurs twice. A saved file is held to what the writer added: a
  fault the fixture already has stays the fixture's.
- **Word open-check lane** (`tests/it/word_opencheck.rs`, `scripts/word-opencheck.sh`, recording
  `docx-conformance/oracle/word/recorded/opencheck.tsv`). Word 16.115.2 (macOS) opened twelve
  written files with no prompt (re-recorded 2026-11-30): text edits saved back into a Word-saved
  document, into the structure, headers, content-control, hidden-text, tracked-changes and theme
  fixtures and into the two smart tag fixtures, a paragraph removed, and the two whole-package
  writers (a document from the editor's model, a re-written import). The replay test fails when a
  case's bytes are no longer the ones Word opened, and when Word refused a case's fixture and the
  case is not a recorded ruling. Halving the fixtures Word had refused found three causes, none
  in what Paged writes (the prompt's text could not be read from the script): the theme package
  named no content type for its unknown part, which Word refuses; the tracked moves wrote the
  moved-away text as `w:delText`, where Word writes `w:t` (a move across two paragraphs with
  `w:delText` is refused too, so it was not the distance of the two ends, as doc ADR 613 had
  it); and custom XML markup (`w:customXml`), which Word answers with a prompt in any document.
  The first two are fixed in the builders. Custom XML is a ruling: the two wrappers fixtures keep
  it for the importer's tests, their two cases are recorded and do not gate, and the lane writes
  the same fixtures with smart tags in place of custom XML for cases that do. The broken control
  is now cut from a fixture Word opens.
- **Smart tags and custom XML in every place.** The typed DOM has no `w:smartTag` child for
  `w:dir`, `w:bdo`, `w:hyperlink`, `w:fldSimple` and `w:sdtContent`, and no `w:smartTag` or
  `w:customXml` child for a tracked change; their text was dropped. The story parts are now read
  from a view (`docx-import/src/wrappers.rs`) in which such a smart tag reads as custom XML and
  such an element in a tracked change is taken away with its content left; the package keeps the
  part's own bytes. The wrappers are counted and reported with the others, and a direction
  wrapper still says that its direction is not applied. Not covered: the same elements inside
  ruby text.
- **Run alignment is bounded.** The save-back diff aligned a paragraph's runs with a full table
  (quadratic in the run count); it now uses the block alignment's bounded paths.

## Story view and Story Map (2026-11-14, ADR 630)

- **Story view** (Type ▸ Stories ▸ Story view): the story of the caret as continuous text in place of the
  canvas, written straight into the engine's story (no second text model): headings and list
  items set as such, a Headings list to jump, Show in layout on every paragraph, a word count, the
  overset paragraphs marked; Enter splits, Backspace joins, one undo step per run of typing;
  Layout view gives the canvas back where it was.
- **Story Map** (Type ▸ Stories ▸ Story map): every story's thread as frame chips by page, Overset and Not
  placed first; a chip goes to its frame (Go back returns). **Go to next overset story** walks the
  overset stories.
- The References panel's page setup uses the host's numeric field.

## Wasm size (measured 2026-10-24)

`docx_js_bg.wasm` as `scripts/build-wasm.sh` builds it (the `wasm-doc` profile,
then `wasm-opt -Oz`):

|                                                           | bytes                                       |
| --------------------------------------------------------- | ------------------------------------------- |
| raw (2026-12-30, the object model in Rust, ADR 632)       | 11,615,787 (11.08 MiB)                      |
| raw (2026-12-30, every Word file built natively, ADR 631) | 11,313,172 (10.79 MiB)                      |
| raw (2026-11-08, SmartArt and Annex D, ADR 629)           | 9,105,328 (8.68 MiB)                        |
| raw (2026-11-08, charts, ADR 628)                         | 8,529,596 (8.13 MiB)                        |
| raw (2026-10-30, W4)                                      | 7,721,704 (7.36 MiB)                        |
| raw (2026-10-29, W4a)                                     | 7,686,229 (7.33 MiB)                        |
| raw (2026-10-25, W5)                                      | 7,321,347 (6.98 MiB)                        |
| raw                                                       | 6,879,227 (6.56 MiB)                        |
| gzip -9                                                   | 1,876,393 (1.79 MiB)                        |
| brotli -q 11                                              | 1,070,924 (1.02 MiB)                        |
| manifest `maxBytes`                                       | 12,582,912 (12 MiB, ADR 632; 11 MiB before) |

That leaves 0.92 MiB of headroom under the 12 MiB ceiling. The 8.64 MB in the editor's
panel audit (2026-10-11) was measured before the `wasm-release` profile existed.
That profile landed on 2026-10-14 and uses size-first codegen for `ooxmlsdk` and the
engine model crates. The build also enforces `maxBytes`.

What the wasm is made of: on the 10.2 MB module before wasm-bindgen and wasm-opt,
`ooxmlsdk` is 6.8 MB. Most of that is the generated readers for WordprocessingML
(2.1 MB), DrawingML (1.1 MB), charts (0.6 MB), PresentationML (0.5 MB; a Word file never
contains it, and what links it in has not been traced yet), OMML (0.36 MB) and VML (0.29 MB). The plugin's own
crates are about 0.3 MB.

ooxmlsdk 0.12 has no per-schema cargo features (only `parts`, `mce`, `validators`
and `flat-opc`). So dropping schemas the plugin never reads means forking the
crate. That is the next lever if later waves outgrow the headroom.
`opt-level = "z"` for the whole build is only about 1 % smaller and loads about a
fifth slower (see `Cargo.toml`).

## W4b: right-to-left and East Asian text, content controls (2026-10-30)

Doc ADRs [620](adr/620-right-to-left-and-east-asian-text.md) and
[614](adr/614-floating-objects-and-content-controls.md) (content controls), on engine ADRs 1051
(paragraph direction, script font slots) and 1052 (content controls).

| Area             | Built                                                                                                                                                                                                                                                                                                           |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Direction        | `w:bidi` → `paragraphDirection` (alignment, indents, tabs and the list marker from the right edge); `w:rtl` → `characterDirection` (the run's neutrals embedded, complex script throughout)                                                                                                                     |
| Script fonts     | `w:rFonts` eastAsia / cs / hint, `w:szCs`, `w:bCs`, `w:iCs`, `w:cs` → the engine's script slots; East Asian and complex-script characters drawn in their faces, an unset slot in the run's own                                                                                                                  |
| Content controls | Inline `w:sdt`: plain / rich text, checkbox, drop-down, combo box, date read with tag, alias, id, lock and placeholder; poured as the engine's controls; the Content control panel (caret-opened) toggles, chooses, sets; a changed value saved into its `w:sdt`, `w:sdtPr` byte for byte but the changed state |
| Save-back        | Edited script properties written as Word's `w:rPr`; a style's direction as `w:bidi`; zero-edit saves byte-identical                                                                                                                                                                                             |

Evidence: `docx-conformance/tests/it/w4b.rs`, `docx-export/src/controls.rs`,
`doc-host-model/test/controls.spec.ts`, `doc-bundle/test/content-controls.spec.ts`; the engine's
`word_direction.rs` (renderer, IDML), `content_controls.rs` (canvas), `word_model.rs` (mutate).

Word's answers (Word 16 for Mac, 2026-10-31; `tooling/oracle/office/word/word-objects-probe.sh <out> w4b-scripts
w4b-controls`, recorded as `fixtures/w4b-*.word.json`): in a `w:bidi` paragraph `w:jc` and
`w:ind` are logical (`left` against the right margin, a left indent off the right margin,
`right` against the left margin), as the lowering and the engine read them; every inline control
draws as text of its line (the checkbox glyph, the shown item, date and placeholder). Word opened
the saved files of a script edit and of changed control values (`W4B_DUMP`) without a repair
prompt (their PDFs are the evidence). Tests: `w4b.rs`
`right_to_left_alignment_and_indents_are_logical_as_in_word`,
`controls_draw_as_text_of_their_line_as_in_word`.

Not yet: a paragraph's own `w:bidi` changed on the canvas is written back only through its
style; Word's `w:b`-not-for-complex-script rule; mirrored neutral glyphs; controls in headers,
footers, notes and text boxes edited; data-bound controls; PDF form fields.

## W4: the engine's floats, text boxes, nested tables and Word tables (2026-10-30)

Doc ADR [614](adr/614-floating-objects-and-content-controls.md) amendment 1, on engine ADRs
1050 (anchored objects that wrap, anchored text frames, tables and objects in cells) and 1025
(Word tables), riding protocol 78.

| Area          | Built                                                                                                                                                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Floats        | Every float that is not a page item is an anchored object at Word's position with Word's wrap (bounding box, contour on `wp:wrapPolygon`, jump object), behind the text, kept clear of other floats; no band |
| Text boxes    | A box with no known page is an anchored text frame of its paragraph with its own story, poured in the same batch; its edits are not saved back yet                                                           |
| Nested tables | Native tables in their cells, on the one empty held paragraph that stands for each; unedited saves are byte-identical; edits inside them are not saved back yet                                              |
| Cells         | Pictures in cells are shown (inline ones grow their row; floats stand against the cell)                                                                                                                      |
| Tables        | Word's layout on every table: rows split across pages (`cantSplit` holds), autofit columns from `tblW` / `tcW`, `tblInd`, exact rows; the tall-row fallback that poured a table as paragraphs is gone        |

Tests: `docx-conformance/tests/it/{objects,floats,tall_rows}.rs` (updated to the new contract),
`doc-host-model/test/mutations.spec.ts` (Word layout, exact rows),
`doc-bundle/test/headless/objects.spec.ts` (an anchored text box's story, a nested table in its
cell, unedited saves byte-identical).

Pagination acceptance (round 16 of `reference/acceptance-real-docx.md`, 2026-10-31, against
Word's PDFs of 2026-10-02): page starts 13.1 % (parentinvguid), 2.0 % (Bug50936_3); bug59058 lays
out 31 of Word's 52 pages and has no page starts the method can name now that its tables are
native. The 95 % target is not met. The run found and fixed an engine id clash that refused a
table's pictures in cells.

## W3 (files): tracked changes and comments read and saved back (2026-10-29)

[Doc ADR 613](adr/613-tracked-changes-and-comments.md), over engine ADRs 1040 and 1020:

- **Read.** `w:ins` / `w:moveTo` runs carry an insertion, `w:del` / `w:moveFrom` runs a
  deletion (their `w:delText` shown), `w:rPrChange` a format change with the look before, a
  mark's `w:ins` / `w:del` and `w:pPrChange` the paragraph's changes; a paragraph whose mark
  is deleted stays a paragraph. `comments.xml`, `commentsExtended.xml` and `commentsIds.xml`
  are read as threads (replies, resolved, durable ids) over the runs between
  `w:commentRangeStart` and `w:commentRangeEnd`. `w:trackRevisions` is read. W0's "shown as
  accepted" warning is now an info line counting the changes read.
- **Pour.** After the text, one review step: `recordChange` per run, mark, property and cell
  change (Word's ids as `docx-r<w:id>`, its authors and dates), `insertComment` /
  `replyComment` per thread (`docx-c<w:id>`), then `documentTrackChanges` on when Word tracked.
- **Save-back.** A body paragraph whose review markup changed in paged (accept, reject, a
  change recorded, a thread added, answered or removed) is written whole from the read-back
  runs with Word's markup (`docx-export/src/review.rs`); a tracked Enter splits it, an accepted
  deleted mark or a rejected inserted one joins it to the next. The comment parts are rewritten
  from the read-back threads (unchanged comments byte for byte) and made, with their
  relationships and content types, when missing. A zero-edit save stays byte-identical.
- **Word opens what paged saves**: `tooling/oracle/office/word/word-review-probe.sh` →
  `docx-conformance/fixtures/review.word.json`.
- Tests: `docx-conformance/tests/it/review.rs` (read, zero-edit identity, accept/reject,
  format and property changes, recorded changes, split and join, reply/resolve/remove, a first
  comment making the parts, a refused paragraph); the W0 tests restated in `w0_losses.rs`.
- Not yet: a cell's accept or reject is not saved; moves, and paragraphs holding a field, note,
  picture, link or content control, are refused on save (named in the save-back ledger);
  `settings.xml` keeps Word's `w:trackRevisions`; comments in headers, footers and notes are
  kept, not read.

## W3 (UI): the Review panel and the markup margin band (2026-10-29)

Doc ADR 613's chrome over engine ADRs 1040 (change tracking) and 1020 (range comments), contract
C5 (extensions ADR 349 amendment 1) and editor ADR 300 (`src/word/review.tsx`,
`src/word/review-model.ts`):

- **Review panel** (`media.paged.doc.panel.review`): Track Changes on/off and the reviewer's
  name, the markup view (Simple / All / No markup / Original), Previous / Next change, Accept
  All / Reject All, accept or reject all by one author, each change with Accept / Reject, the
  comment threads with reply, resolve / reopen and delete, New Comment.
- **Margin band**: in All Markup a balloon per deletion, formatting change and comment thread
  beside the page (insertions stay inline); in Simple Markup the threads only; none in No
  markup and Original. Balloons carry their author's colour and the same buttons.
- **Status bar**: "Track Changes: On/Off", a click toggles it.
- **Keys** (scoped to `wordDocument`): Cmd+Shift+E toggles tracking, Cmd+Alt+M adds a comment
  (a collapsed caret comments the word at the caret; an empty comment opens its balloon for
  typing). Accepting or rejecting one change moves on to the next, as Word does.
- **Commands**: 18 `media.paged.doc.command.review.*` commands, each with a typed twin in
  `contributes.objectModel.commands` (ids, authors, text and `resolved` as typed arguments;
  result `{ applied, id? }`).
- Tests: `test/review.spec.ts` (the model, the band per view, every command's mutation),
  `test/panels/review.dom.test.tsx` (the panel, the status item, a balloon's reply).
- Not yet: a comment's text cannot be edited after its balloon closes (the engine's
  `editComment` is wired for the new-comment balloon only); the author colours of the balloons
  are the bundle's order of appearance and need not match the engine's text colours.

## W4a: floating objects, text boxes, nested tables, table look, language (2026-10-29)

Doc ADR [614](adr/614-floating-objects-and-content-controls.md). Plugin only: Word mapped onto
what the engine's wire already makes; no engine change.

| Area          | Built                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Floats        | A float anchored in a section's first paragraph, and every float of a header or footer, is a page item (written by the skeleton) at Word's position with Word's wrap: square → bounding box, top and bottom → jump object, tight / through → contour, behind the text under the page's frame. Elsewhere an anchored object of its paragraph: top and bottom (or no room beside it) above the line, aligned in the column; square / tight / through / in front / behind custom at Word's position (page, margin, column, character, paragraph, line, margin bands, align, offset, percent, `simplePos`) |
| Text boxes    | `wps:txbx` (the `mc:Choice`; its VML fallback not read again) and legacy `v:textbox` read with extent, position, wrap, insets and look; placed as text frames with their own stories where the page is known (as floats), poured; edits spliced into their `w:txbxContent` and the fallback's copy                                                                                                                                                                                                                                                                                                     |
| Nested tables | Read whole (`TableCell::nested_tables`), shown as their paragraphs in the cell, held; the cell's own paragraphs keep their patcher ordinals; round-trip untouched                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Table look    | Every cell edge from `w:tcBorders` / `w:tblBorders` / the table style chain (the default table style too), fills from `w:shd`; `w:jc` centre / right through the table's paragraph's style; `hRule="auto"` ignores the height; `tblLayout`, `tblW`, `tcW`, `tblInd`, `cantSplit` and exact rows carried in `LoweredTable::layout`                                                                                                                                                                                                                                                                      |
| Language      | `w:lang` per run, style and defaults; the Latin tag becomes `characterLanguage` in InDesign's names (en/de/fr/es/it/nl/pt hyphenate, others keep their name and are not hyphenated as English); `eastAsia` / `bidi` and `rFonts` `eastAsia` / `cs` read, not lowered                                                                                                                                                                                                                                                                                                                                   |

Word's answers (`tooling/oracle/office/word/word-objects-probe.sh`, Word 16 for Mac, 2026-10-29):
`fixtures/objects-{floats,text-boxes,nested-tables,table-look,languages}.word.json`. Every
page-item float stands at Word's picture box (±1.5 pt); the text boxes' first lines stand
where Word draws them (FA at 288/144, FB at 432/108; TB1, the header box and the legacy box
inside their frames past the insets); the centred table's first cell text at Word's x. Word
opened every fixture and every saved output (zero-edit and with a text box edit) without a
repair prompt (the PDF is the evidence).

Not yet (engine work, ADR 614 residuals): wrap on anchored objects (a square float past a
section's first paragraph has text under it; a top-and-bottom one starts at its anchor line);
anchored text frames (a text box past a section's first paragraph is not shown, with a
warning); a table inside a cell; fixed-height rows; table indent; a custom wrap contour;
pictures in cells.

Pagination acceptance (`docs/reference/acceptance-real-docx.md`'s three real documents, Word 16's
PDFs of 2026-10-29, measured headless with `test/headless/real-docx-measure.spec.ts` and Word's
faces; "before" is the same tree with the docx-js wasm of the base commit): page starts
13.1 % → 13.1 % (parentinvguid, 60 of Word's 61 pages), 2.0 % → 2.0 % (Bug50936_3, 48 of 50),
3.8 % → 3.8 % (bug59058, 33 of 52). Unchanged: none of the three has a float or text box the
lowering can place as a page item (their floats are VML top-and-bottom pictures, already set in
their band), and their tables' borders do not move a page start.

Hyphenation: Word 16 on the probe machine set no hyphen in any paragraph of
`objects_languages_docx()` (automatic hyphenation on, `de-DE`, `fr-FR` and `en-US` runs): an
over-long German word is split hard, as on a machine without the language's proofing tools. The
fixture records that; the lowering's applied language is tested against the engine's names.

Tests: `docx-conformance/tests/it/objects.rs` (16), `floats.rs` (updated),
`doc-host-model/test/objects.spec.ts` (4), `doc-bundle/test/headless/objects.spec.ts`.

## W2: document structure (2026-10-28)

Doc ADRs [611](adr/611-headers-footers-and-notes-placed.md) and [612](adr/612-fields-and-toc.md),
on engine ADR 1022 (protocol 77 with a story-read rider), contract C6 (extensions ADR 349) and
editor ADR 301.

| Area              | Built                                                                                                                                                                                                                                                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Headers / footers | One master per distinct header/footer pair a section shows (first page, even pages, link to previous = the same master), written into the skeleton with header and footer frames; each story's grow rule names its masters and odd/even start; parts poured with live fields; page-numbering sections for restarts and formats |
| In place          | Double-click in a page's header or footer band edits its master's story with the body dimmed; bar: Different first page, Different odd & even, Link to previous, page number, number of pages, date, Close; Esc returns                                                                                                        |
| Notes             | Footnotes and endnotes inserted at their references with their text; the document's footnote numbering from the first section; Cmd+Alt+F / Cmd+Alt+D; inserted documents leave references out                                                                                                                                  |
| Fields            | Every field the engine can hold is a live Word field with Word's result; bookmarks as text anchors; F9 (caret's story), Shift+F9 / Alt+F9 field codes; Insert page number / page count / date / any field                                                                                                                      |
| TOC, references   | Word's TOC entries poured with live PAGEREFs; Insert table of contents from heading styles, Update table; cross-reference to a bookmark or heading; bookmark; index entry                                                                                                                                                      |
| Save-back         | Header/footer edits spliced into their parts; note text edits, new and removed notes (with new parts, rels, content types); F9 results; new fields as complex fields; new bookmarks; zero-edit identity per part (ADR 610 amendment 1). A TOC made in paged is not written as a TOC field                                      |
| Layout            | Page break (Cmd+Enter), section breaks (next/odd/even/continuous as break rules); Page setup (size, orientation, margins, columns) in the References panel                                                                                                                                                                     |

Word's answer: `fixtures/structure.word.json` (`tooling/oracle/office/word/word-structure-probe.sh`, Word 16 for
Mac, 2026-10-28) — the masters print Word's header and footer on every page with PAGE / NUMPAGES
at Word's numbers, each footnote on its reference's page. `headers.word.json` (both variants)
matches the planned masters page by page.

Not yet (ADR 611 / 612 residuals): header height does not push the body; pictures and tables in
headers; note text is plain and cannot be edited in place; endnotes are a page of their own,
numbered from 1 (Word: after the text, lower roman); the bar's toggles are not written back into
`w:sectPr`; a Word TOC is not an engine TOC (Update table rebuilds only one made in paged);
fields in cells stay text; section breaks are break rules, not new sections. Pagination
acceptance was not re-measured: the headless host grows pages only as they are requested.

Tests: `docx-conformance/tests/it/structure.rs` (6), `headers.rs` (+2), `docx-skeleton` (+1),
`docx-lower` structure units (3), `doc-host-model/test/structure.spec.ts` (11),
`doc-bundle/test/structure-commands.spec.ts` (12), `test/headless/word-structure.spec.ts` (5),
`test/headless/word-structure-commands.spec.ts` (7), `test/panels/references-panel.dom.test.tsx`
(5).

## W1 (UI): Word editing chrome on the engine's E1 model (2026-10-25)

Doc ADR 608 amendment 1, on engine ADRs 1018 / 1021, extensions ADR 348 amendment 1 and editor
ADR 303. What the Word context (`wordDocument`, Open and Insert mode alike) now offers:

| Area           | Built                                                                                                                                                                                                                                                                                 | Engine / door                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Find & Replace | Cmd+F (the host's Find results panel), Cmd+H and Cmd+Alt+F (the host's dialog), Cmd+G (Go To); match case, whole word, wildcards, regex, `^p` `^t` `^l` `^m`, find and replace by style; Replace All one undo step                                                                    | `RequestFindText`, `findReplace`; `host.text.find` / `replace`                                         |
| Styles gallery | Styles menu beside the style box: Update style to match selection, Modify… (the host's Style Options on the style), New style from selection ("Style N", based on the paragraph's style, then its options), Apply styles (focus to the style box); Based on editable in Style Options | `setStyleProperty` batch, `createParagraphStyle`, `setStyleBasedOn`; `shell.openPanel(id, { target })` |
| Lists          | Tab / Shift+Tab at the start of a list paragraph (or over a range) as one `setListLevel`; Restart / Continue numbering; multilevel presets `1. a. i.`, `1. 1.1. 1.1.1.`, `• ◦ ▪` as `NumberingListDef` levels                                                                         | `setListLevel`, `restartNumbering`, `createNumberingList { levels }`; `host.text.characterRange`       |
| Character      | Highlight (button: last colour, else the document's Yellow, made once; colour menu; No colour), double underline (Cmd+Shift+D), hidden text (Cmd+Shift+H)                                                                                                                             | `characterHighlightColor`, `characterUnderlineType`, `characterHidden`                                 |
| Paragraph      | Shading (black 15 % or a chosen swatch), borders (bottom = the rule below, box = the paragraph border, none), Clear paragraph formatting (drops the alignment, indent, spacing and line-spacing overrides)                                                                            | `paragraphShading*`, `paragraphRuleBelow`, `paragraphBorder*`                                          |
| View           | Show hidden text (¶)                                                                                                                                                                                                                                                                  | `documentShowHiddenText` on `doc`                                                                      |

Not yet: double strikethrough has no button (the path is there); a bottom border is InDesign's
rule below, not Word's `w:pBdr/w:bottom` (no per-side border in the engine); Clear paragraph
formatting cannot drop a paragraph's own shading, border or list (booleans have no "inherit"
write); the style box is focused, not a searchable Apply Styles pane. Tests:
`test/headless/word-w1.spec.ts` (every new command over the real engine), `word-commands.spec.ts`
(each command's write), `test/panels/home-group.dom.test.tsx`, and the `doc-word-editing`
journey (Cmd+H → Replace All → one undo; Tab demotes a list item; highlight via the button).

## W5: files (2026-10-25)

Word-parity wave W5 ([ADR 616](adr/616-files.md)). The engine decides the format by the
bytes (`DocSession::open_file`) and turns each into the `.docx` the session works on:

- **`.dotx` / `.dotm`** open as a new untitled document (`Untitled.docx` / `.docm`): only
  the main part's content type changes; the panel says it came from the template and
  that saving writes a new document (editor ADR 293's rule).
- **`.docm`** keeps `vbaProject.bin` and its relationships byte for byte through
  save-back, saves as `.docm`, and says the macros are never run.
- **`.rtf`** (also RTF named `.doc`) is read by the new `docx-rtf` crate and written as
  a new package (`docx_export::write_docx`).
- **`.odt` / `.ott`** are read by the `docx-odt` crate (behind a flag until 2026-12-30). They save
  as `.docx`.
- **`.doc`** is refused at the door: "save it as a Word Document (.docx)".
- **"Save as .docx"** for a document not from Word: the exporter and
  `media.paged.doc.command.saveAsDocx` write a new package from the stories, the styles
  they use, their colours and the first page (`docx_export::native_document`). Not
  written: tables, pictures, frames (not in the story read).
- **Styled paste**: `media.paged.doc.command.pasteRtf` puts RTF at the caret, with its styles. Paste from
  the system clipboard needs contract C8 (`host.clipboard` carries text and tabular data
  only); that is a follow-up.
- **Tagged PDF:** the two gaps found here are closed by [ADR 621](adr/621-word-headings-tag-a-pdf.md)
  (2026-11-01): Word `heading 1`–`6` styles (and styles based on them) carry the PDF export tag,
  so a tagged PDF writes `H1`–`H6`, and "Outline from headings" in Export PDF writes the outline
  from them (engine ADR 1054).
- Wasm: 6.98 MiB raw (+0.43 MiB).
- Tests: `docx-rtf` (8), `docx-odt` (4), `docx-conformance/tests/it/files.rs` (8),
  `packages/doc-bundle/test/headless/files.spec.ts` (7).
- Word open-check (Word 16, macOS, `tooling/oracle/office/word/word-pagination-probe.sh`, 2026-10-25): the
  packages written for `memo.rtf`, `minutes.odt`, `template-letter.dotx` and a native
  document (heading, bold red run, bullet item) open in Word and save as PDF with their
  text (`Memo` …, `Minutes` …, `Quarterly letter` …, `Plan` / `Ship it now` / `• One`).

## Text after native tables (2026-10-25)

A `.docx` opened standalone or placed lost ALL text after its first table when
that table followed an empty paragraph (or opened a section): the pour moved its
`insertText` offset one past every table, but `insertTable` sets a table into the
story's last paragraph when that is empty, so the offset ran past the story's end
and every later insert was refused ("offset N past end (length N−1)"). Where the
offset did fit, the text after a table went INTO the table's paragraph, which
the engine draws before the table (a table without `table_anchor` stands after
its paragraph's text, ADR 136), and two Word paragraphs shared one native one.

Every Word block now pours into native paragraphs of its own (`TableLayout`
`"own"`, `buildStoryBlocks`): a native table stands in a paragraph that holds
only the table. The text after a table starts with a break (a new paragraph
after the table's); a table after an empty Word paragraph gets an empty
paragraph inserted for it first; only a table that opens the story takes the
fresh story's empty paragraph. A table step moves the `insertText` end by 1
(0 for that first table). The blank-line carets name the right paragraphs.
Save-back maps a native table onto its own read-back paragraph
(`overlay_story_content_in`, `TableParagraphs::Own`), and `nativePlaces` /
`pouredParagraphCount` count it. The label records `tableParagraphs: true`;
documents poured before (no flag) keep the old mapping for save-back and
object-model writes.

Tests: `test/headless/pour-after-table.spec.ts` (real engine): para / table /
para / blank / table / table / para, and a table that opens the document with a
blank line after it, opened standalone and placed; the story's paragraphs,
cells and blank-line styles; save-back of edits after the second table and
between the tables; zero-edit export keeps `word/document.xml` byte-identical.

Found while testing, not fixed: a blank Word paragraph (no `w:r`) that gets
text on the canvas exports without it, and no save-back diagnostic says so.

## W1 (plugin): Word theme and save-back completeness (2026-10-24)

Word-parity wave W1, the plugin's part ([ADR 609](adr/609-styles-and-theme.md),
[ADR 610](adr/610-save-back-across-sessions-and-new-parts.md)):

- **Theme colours and fonts.** `word/theme/theme1.xml` is read with
  `settings.xml`'s `w:clrSchemeMapping`. `w:color` / `w:shd` theme references
  (with `w:themeTint` / `w:themeShade`) and `w:rFonts` theme fonts resolve to
  concrete values on every run, style and the defaults, the reference kept
  beside them (`RunProps::theme_color`, `font_theme`; East Asian and
  complex-script faces and run shading are read, not lowered). The lowering
  mints a "Word theme" colour group: the twelve scheme colours as named
  swatches (`Accent 1`, `Dark 1`, `Hyperlink`, …) and every tint, shade and
  text/background reference the document uses (`Accent 1, Lighter 40%`).
  Tints and shades are swatches of their own: the engine's swatch tint is
  spot/CMYK only and a shade has no tint. Theme fonts lower as their families.
- **Theme references are written back.** An untouched run keeps its
  `w:color` bytes; a written run in a theme swatch that still shows its import
  colour gets `w:themeColor` (+ tint/shade) again, any other colour plain hex.
  A theme swatch edited in paged (its display colour moved) writes its runs as
  the new hex. A family equal to the theme's body or heading face is written
  with `w:asciiTheme`.
- **The paragraph style applied on the canvas is saved** (the overlay used to
  drop it), when the lowering knows it or it is a style made in paged.
- **`styles.xml` is spliced.** A Word style modified in paged (the properties
  the import maps) has only the changed elements of its `w:rPr` / `w:pPr`
  rewritten; a paragraph or character style made in paged is appended with its
  `w:basedOn` and named by the paragraphs and runs in it. The bundle reads the
  styles with `document.styleProperties`.
- **A note reference, drawing or field character inside a run's text** stays
  in place when the run is edited or split (it was refused).
- **A paragraph added in a table cell** takes its own paragraph style, not its
  neighbour's.
- **Reopen-then-splice.** Export of a saved `.paged` reopened in another
  session reads the stored original `.docx` part back (`host.parts.read`) and
  splices as the importing session does; a headless test now covers canvas
  edits after a reopen (the object-model path was already covered).
- `numbering.xml` is never written.
- Tests: `docx-conformance/tests/it/theme_saveback.rs` (builders
  `theme_docx`, `completeness_docx`; fixture
  `packages/doc-bundle/test/fixtures/theme-styles.docx`),
  `packages/doc-bundle/test/headless/theme-saveback.spec.ts`.

## W0: tracked changes, content controls, hidden text (2026-10-24)

The import no longer loses content silently (Word-parity program, wave W0;
save-back rules in [ADR 602](adr/602-save-back-is-a-byte-splice.md), amendment
of 2026-10-24):

- **Tracked changes are shown as accepted.** Runs inside `w:ins` and
  `w:moveTo` show as plain text, runs inside `w:del` and `w:moveFrom` are not
  shown, a run's `w:rPrChange` and a paragraph's `w:pPrChange` show the new
  formatting. This also applies inside hyperlinks, simple fields and content
  controls. A paragraph whose mark is a tracked deletion and that has nothing
  left is not shown; one that keeps content stays its own paragraph (accepting
  would join it to the next). Diagnostic (warning): "N tracked change(s) shown
  as accepted; review them in Word". The markup stays in the `.docx`.
  Recording, accept and reject are W3. (Superseded by W3: tracked runs are
  shown with their changes, see "W3 (files)".)
- **Content controls keep their content.** Run-level (`w:sdt` in a
  paragraph), block-level (in the body and in table cells), row-level and
  cell-level controls show their content as plain paragraphs, runs, rows and
  cells. A Word table of contents, which is a block control, shows its cached
  entries. Diagnostic (info): "N content control(s) kept as plain content".
  Editable controls (checkbox, dropdown, date) are W4.
- **Hidden text (`w:vanish`) is not shown**, as in Word with hidden text off:
  the run's own `w:vanish`, or its character style's (through `basedOn`);
  `w:vanish w:val="0"` on the run shows it again. Diagnostic (info): "N hidden
  run(s) not shown". The engine has no hidden flag yet (W1). Leaving the run
  out was chosen over rendering it, because save-back can keep it safely: the
  run keeps its ordinal, so the runs around it stay addressable, and its
  bytes are never addressed.
- **Save-back keeps everything the canvas does not show.** Runs inside a
  tracked change or a content control, and every paragraph inside a block
  content control, are locked (`RunSource::Tracked` / `ContentControl`,
  `ParagraphHeld`). An edit that reaches a locked run is refused for its whole
  paragraph, so Word's paragraph never holds half of a canvas edit. Deleting a
  paragraph that holds tracked deletions or hidden text is refused (the user
  never saw what would go with it), and so is rewriting a `w:pPr` that
  records a tracked change. Row and column edits are refused on a table with
  row or cell controls. Every refusal is named in the save-back ledger. Edits
  beside these constructs land on their own `<w:r>`. A table inside a body-level
  block control is counted like any body table and stays editable.
- **The patcher's locator is stricter**, matching what the import counts.
  Body runs, hyperlinks and `w:pPr` are addressed only as direct children of a
  `body › p`; cell runs only under a `tc › p`; wrapper runs only as direct
  children of a wrapper there; tables only at body level (in the body or in a
  body-level block control). Before this, the runs of a paragraph in a text box
  or a content control advanced the enclosing body paragraph's run count, so an
  edit after an inline text box could land inside the text box. Empty `<w:r/>`
  elements count in cells and wrappers too, as they do in the import. A target
  the pass never meets is reported instead of being dropped.
- Tests: `docx-conformance/tests/it/w0_losses.rs` (builders
  `tracked_changes_docx`, `content_controls_docx`, `hidden_text_docx`) cover
  import, diagnostics, zero-edit identity (EditSet and story read-back),
  edits beside and inside each construct, and the refusals.

## Pagination steps 1–3 (doc ADR 617, engine ADR 1016, 2026-10-24)

- Every Word paragraph composes with the engine's Word first-fit composer
  (`paragraphComposer = "Word First-fit"`), not InDesign's Single-line Composer: no compressed
  justified line, Word's hyphenation zone, a hyphen as an ordinary break, an over-wide word
  split on its own line.
- A picture paragraph's text lines keep Word's pitch (auto leading at Word's pitch over the
  size); the picture's line grows to the picture as before. Fonts registered after the open
  re-measure (engine, already in place).
- Measured headless on two real documents with Word's faces: paragraphs with Word's line count
  796 → 801 of 813 and 605 → 605 of 624; page starts unchanged at 2 % and 13.1 %
  (`docs/reference/acceptance-real-docx.md`, round 14). Line breaking is no longer the gap.
- `first_fit_docx()` and `tooling/oracle/office/word/word-first-fit-probe.sh` ask Word the breaking and picture
  questions; Word's answer is committed (`fixtures/first-fit.word.json`, 2026-10-25) and the
  engine matches it: every case's words per line (33 of 33, 27 before), a justified line
  compressed by up to one word space, breaks after en and em dashes, and a picture's line at
  Word's height under single, 1.5-line and at-least spacing (ADR 617 and engine ADR 1016
  amendments). Not matched: the step into a paragraph from one in another line spacing.
  Tests: `docx-conformance/tests/it/first_fit.rs`, `test/headless/first-fit.spec.ts`.
- Found, not fixed: the pour refuses all text after a table on current main (round 14).

## Object model and merge fields (ADR 605, `om/object-model` branch, plugin-api 0.2.43)

- `MERGEFIELD` parsed in both field forms (name, switches, instruction), carried on runs and
  through the lowering.
- `host.objects` kinds `docxDocument`, `block`, `run`, `mergeField`; `run.text` (body) and
  `mergeField.value` writable as one undo step (save-back patch + poured text + label).
  Typed commands `placeDoc`, `exportDocx`, `fillMergeFields`.
- The bundle runs in the SDK's headless host (`test/conformance/`, real engine + real
  docx-js); a 10-op batch costs 1 commit, 2 engine boots and 3 host reads.
- Table cells are writable (editor plan G4): `run.text`, `block.text` (a cell paragraph is the
  block `b<i>/c<k>/p<m>`, listed within its table) and `mergeField.value` in a cell, so
  `fillMergeFields` and the `blockText` / `mergeField` template kinds reach cells. Save-back
  takes `cell`/`para` on `ObjectEdits` and patches a run inside a cell's `w:fldSimple` or
  `w:hyperlink` (the wrapped cell run was the last non-patchable cell run). The native write
  finds the story's n-th table (`story:<id> > table`) and checks the cell's live text (the
  engine's `cell` `text` read) before it writes. The native paragraph a body paragraph was
  poured into is now replayed as the engine places tables (`nativePlaces`), so a body write
  after a table no longer refuses as "edited on the canvas" (since 2026-10-25 each table has
  a paragraph of its own; see "Text after native tables"). Anchors also take `{ heading: n }`.
- Canvas edits in table cells are saved back (editor plan G4): the export reads each native
  cell's `text` (`src/save-cells.ts`; the story read-back holds no table) and docx-js patches
  the changed span into the cell paragraph's runs, keeping the runs, their properties and
  fields (`overlay_cells`). Runs the engine read back joined (one style) are patched in place
  the same way, which fixes the duplicated text on export of a document with coalesced runs
  (it was pinned as an expected failure).
- Structural cell edits are saved back too: a cell whose paragraph count changed on the canvas
  is aligned paragraph by paragraph by text (`align_cell_paragraphs`, shared by the overlay and
  the differ). An added paragraph becomes a new `<w:p>` cloned from its neighbour — the
  paragraph before it, or after it at the cell's start: its `<w:pPr>` verbatim and the
  `<w:rPr>` of the run it continues (`CloneCellParagraph`); a removed one is dropped
  (`DeleteCellParagraph`). A cell's last `<w:p>` is never removed (Word requires a `<w:tc>` to
  end in one): when the last paragraph goes, the last `<w:p>` takes the last text and the
  paragraph that held it is removed. Text typed into a Word paragraph with no text run gets a
  run (`InsertCellRun`). Every other byte stays; an empty `<w:p/>` in a cell now counts in the
  patcher's cell locator as it does in the import.
- Run structure and character formatting made on the canvas are saved back, in body
  paragraphs and table cells alike (editor plan G4). The overlay takes a paragraph's runs as
  read back — text, character style and the direct formatting the engine reports (`font`,
  `fontStyle`, `pointSize`, `fillColor`, `underline`, `strikethru`, `capitalization`,
  `baselineShift`, `position`) — and a directly formatted run gets an edit style
  (`CharacterStyle/docx-edit-N`, based on its character style). The differ maps the edited
  runs onto the Word runs character by character (`plan_runs`: common start and end, then a
  longest common subsequence, new text going to the run it replaces or the neighbour whose look
  it has): an untouched run is not addressed (its bytes stay), a run whose text took one other
  look is edited in place, and a run part of which took another look is split
  (`SplitRun` / `SplitCellRun`): each piece is a copy of the `<w:r>` with its text, the pieces
  in the run's own look keep its `<w:rPr>` bytes, the others get only what differs rewritten in
  it (`merge_rpr`: `<w:b/>` added beside a run's `<w:lang>`, say). A changed look of a whole
  run is merged the same way rather than replacing the run's `<w:rPr>`. Runs the engine joined
  map back onto their Word runs; nothing is merged. Cells are read with the engine's cell
  `paragraphs` (the story read's shape, as JSON text; engine `virtual_set.rs`) next to their
  `text`. Tracking is written as Word's character spacing at the run's size (`w:spacing`,
  twentieths of a point; the import reads it back as the same tracking, so a document's own
  spacing now shows on the canvas). A colour the canvas made, which is not a swatch of the
  import, is written from the colour the host displays for it (`swatchDisplay`, sent with the
  read-back as `colors`). A run holding more than text keeps what it holds once: a drawing, a
  field character or a note reference before the run's text goes with the first piece of a
  split, one after it with the last; one between two texts of the same run (Word writes such
  children in runs of their own, so only another producer's file has it) cannot be placed in
  an edited text, and that split is reported. A paragraph added in a cell takes the runs read
  back: its words' own looks, merged into the copied run's `<w:rPr>`. A run all of whose text
  was removed is removed, in body paragraphs and cells alike, unless it holds more than text
  (a drawing, a field character, a note reference): then it is emptied and keeps that, so a
  note's reference survives its number's deletion (a run in a body hyperlink was left unchanged
  before). A cell emptied on the canvas whose styled read holds no paragraph follows its text
  read (it was left as it was).
- Native tables are found again by signature, not by their ordinal in the story
  (`doc-file/src/tables.rs`): the live tables of the document's
  stories are read (`tableRowCount`, `tableColumnCount`, each cell's `text`) and paired with
  the poured ones of the same shape, most unchanged non-empty cells first, then the same story
  and the nearest ordinal; a table every cell of which was edited pairs by its place between
  its matched neighbours. A placed document whose story gained, lost or reordered tables still
  saves and writes its cells. Rows added or removed on the canvas are saved too: the save-back
  pairs a table of the same columns and another row count by the poured texts it still holds
  anywhere (rows shift), else by its place, reads it whole, aligns its rows with Word's by
  text (`overlay_tables`, the differ's own alignment), and writes `InsertRow` (before the first
  kept row too) and `DeleteRow`, the kept rows' cells as cell edits. What stays reported: a
  table deleted on the canvas; a table whose columns were added or removed (a row of texts
  does not say which column is new; the column ops need a uniform grid and the column's
  identity, which only a canvas column read would give); and rows added or removed in a table
  with merged cells, since a span crosses the rows the alignment moves. The object model's
  cell writes locate tables by their poured shape, since they address a cell by its poured
  row and column.
- A `.docx` opens standalone headless: the SDK's headless host has the native-open door, so
  `paged-node` opens it as its own document as the editor does, and saves or exports it as
  `.docx` through the exporter.
- Open: the embedded place needs engine 0.70
  (`insertTextFrame` is `notImplemented` on 0.69, so "Place Word document…" fails there).

## This pass: M0 (foundation) + M1 Tier-0 read path

**DONE + verified (all green):**

- **DOC-02 `ooxmlsdk` → wasm32 spike — GREEN.** `ooxmlsdk` 0.12 (+ `zip`,
  `quick-xml`, `bytes`, `flate2`) compiles to `wasm32-unknown-unknown`; the
  foundation is safe to build on the typed DOM.
- **`paged-ooxml`** — OPC container over `zip` + `quick-xml`, `[Content_Types].xml`
  - `_rels` graph, verbatim carry-through preservation, `ooxmlsdk` typed-DOM bridge.
- **Tier-0 read path** — `docx-import` (WordprocessingML body + styles + section →
  `docx-core`) → `docx-lower` (→ `LoweredDoc` IR with synthesized direct-format
  styles + minted swatches) → `docx-js` (one wasm module).
- **`@paged-media/doc-host-model`** — pure IR → `Mutation[]` (styles, swatches,
  offset-tracked pour), unit-tested.
- **`@paged-media/doc` bundle** — manifest (`media.paged.doc`, CLI-valid),
  `activate` registering importer/exporter/objectType/editContext/command/panel,
  wasm boot, embedded placement wiring.
- **Conformance** — a real in-memory `.docx` imports + lowers correctly, and the
  OPC package round-trips **byte-identical** including an unknown part; malformed
  input errors without panicking.

**Verification gates, all green:** `cargo build/nextest` (11 tests),
`cargo clippy -D warnings`, `cargo fmt --check`, `cargo deny check`, the wasm
build (7.5 MiB, under the 100 MB app wasm budget — unoptimized; CI runs `wasm-opt -Oz`),
`pnpm typecheck`, `pnpm test` (host-model), the contract-import lint, and
`paged-plugin validate`.

## Tier-1a (added after the initial pass)

- **`docDefaults`** — the document-wide base run/paragraph properties become a
  `docx-Default` base paragraph style that every un-based style + un-styled
  paragraph inherits (closes the "font/size falls back to engine default" gap).
- **Tab stops** — `w:tabs` → `paragraphTabStops` (position pt + alignment; `clear`
  stops dropped; leader glyphs are a later refinement).
- **keep-with-next / keep-lines-together** — `w:keepNext`/`w:keepLines` lowered.
- **Underline correctness** — `w:u w:val="none"` now lowers to `underline:false`
  rather than being read as "on".

All Tier-1a lowering is verified through the real wasm artifact (the `tier1_docx`
conformance fixture).

## Tier-1b — lists / numbering

- **Bullet + numbered lists** — `w:numPr` (numId/ilvl) is resolved through
  `numbering.xml` (numId → abstractNumId → level → numFmt/lvlText) at import, then
  lowered to native list paragraphs: `paragraphListType` (`BulletList`/
  `NumberedList` — the field the renderer gates marker emission + auto-numbering
  on), `paragraphBulletCharacter` (Wingdings/Symbol glyphs normalized to Unicode,
  e.g. F0B7 → •), `paragraphNumberingFormat` (Word `numFmt` → the IDML sample
  string the engine's `format_number` reads: decimal/upper-lower Roman/alpha), and
  a per-level left indent. Identical list paragraphs share one synthesized style.
- **No core change was required** — the `paragraphListType` PropertyPath already
  existed; the engine already renders bullets + auto-counts numbered lists. So
  lists lower fully plugin-side (isolation-clean) and render through the existing
  renderer. Verified end-to-end through the real wasm artifact (`list_docx`).
- Not yet: multi-level list indent metrics from the list definition (a fixed
  18 pt/level default is used), list continuation/restart nuances, and bullet
  leader/suffix text.

## Tier-2 — tables

- **`w:tbl` → native tables.** The grid (`w:tblGrid/w:gridCol` widths), rows, and
  cells are parsed; `gridSpan` (horizontal) and `vMerge` (vertical) are resolved
  into positioned cells with row/col spans (a `vMerge`-continue cell is absorbed
  into its restart cell above and not emitted). The story IR is now
  **block-structured** (`LoweredBlock` = paragraph | table) so tables interleave
  with body paragraphs in document order.
- **Lowering → mutations.** `doc-host-model` emits `insertTable` (grid + column
  widths), then per cell an `insertText` addressed by `TextCellAddr{tableId,row,
col}` and a `setCellSpan` for merged cells — mirroring the proven `sheet`
  table lane. Because `insertTable`'s outcome mints the table id, the host-model
  exposes a **phased story plan** (`buildStory`): text steps + table steps
  (`{insert, cells(tableId)}`), which the bundle executes in order.
- Verified end-to-end through the real wasm artifact (`table_docx`): block order,
  grid, widths, gridSpan, and vMerge all lower correctly.
- **Cell-internal styling — CLOSED (core door, protocol 55).** `applyStyle` used
  to carry no cell qualifier, so cell text could only pour at the default
  formatting. `Mutation::ApplyStyle` (and `Operation::ApplyStyle`) now take an
  optional `cell` address, and the appliers walk that cell's own paragraph stream
  instead of the story body; `buildTableCells` emits cell-qualified `applyStyle`
  ops for each cell run/paragraph, offsets cell-local. A host below v55 rejects
  the op and cell text keeps its default formatting (honest degrade — never wrong
  styling).
- **Blank cell lines are styled (core `65cf615`).** An empty Word paragraph in a
  cell is styled by a cell-addressed caret (`applyStyle`, `start == end`) in the
  cell's own offset space, last one per cell offset (`buildTableCellCarets`),
  applied in the story's final caret step after every cell is poured, so a
  refusing engine costs no cell its text. A cell of ONE empty paragraph gets no
  `insertText` and no caret (the engine has no paragraph there to name), and
  keeps the default style. Blank lines of one cell that share an offset with
  different Word styles are diagnosed by `docx-lower`.
- The story offset past a table is exact since 2026-10-25 (see "Text after native
  tables"); it was a constant (`TABLE_FOOTPRINT`) before.

## Tier-2 — inline images (with a core door)

- **`w:drawing` inline images → native anchored frames.** A drawing run is parsed
  (typed: `wp:inline`/`wp:anchor` → `a:graphic` → `graphicData` → `pic:pic` →
  `blipFill` → `blip@r:embed`), the `r:embed` rel resolved to its `word/media/…`
  bytes, and the intrinsic `wp:extent` (EMU) converted to points. `docx-lower`
  emits a per-paragraph image placement with a self-contained `data:<mime>;base64`
  URI; `doc-host-model` turns each into an **`insertAnchoredFrame`** at the
  paragraph's story offset. Verified end-to-end through the real wasm artifact
  (`image_docx`).
- **This required a core door (opened): `InsertAnchoredFrame`.** The anchored-image
  model, inline render path (`paged-renderer` `anchored.rs`), and property edits
  already existed, but there was no _mutation to create_ an anchored frame —
  `InsertFrame` is page-positioned only. Added `InsertAnchoredFrame` /
  `RemoveAnchoredFrame` (paged-mutate + wire + protocol **51 → 52**): it pushes an
  image-bearing anchored Rectangle onto the paragraph at a story offset
  (`setting: None` ⇒ the renderer's default `InlinePosition`), so the frame draws
  inline via the existing path — no renderer change. (This is a cross-repo change;
  `plugin-doc` stays isolation-clean, `core` carries the door.)
- **Honest limitations:** large images embed as inline base64 (a part reference is
  the later refinement); anchored frames position at the paragraph level (not a
  precise intra-paragraph offset — the renderer's own current behavior).

## Tier-3 — hyperlinks (now native clickable, with a core door)

- **`w:hyperlink` → native clickable link.** A hyperlink's `r:id` is resolved
  through the document rels to its external URL (or `#anchor` for an internal
  bookmark) and carried on the run. Two things happen at lowering: (1) the
  conventional _look_ — blue (`0000FF`) + underline — rides on a synthesized
  character style (unless the run sets those directly); (2) the external URL is
  carried on `LoweredRun.hyperlink_url`, and `doc-host-model` emits an
  **`insertHyperlink`** over the run's story range so the span is genuinely
  clickable. Verified end-to-end through the real wasm artifact (`hyperlink_docx`:
  the linked run carries the URL + the diagnostic reports it became a native link).
- **This required a core door (opened): `InsertHyperlink`.** The IDML hyperlink
  model — a `HyperlinkTextSource` run tag + a designmap `Hyperlink{source,
destination}` + a `HyperlinkURLDestination` — parsed and rendered
  (`links.rs`), but had no _create_ mutation. Added `InsertHyperlink` /
  `RemoveHyperlink` (paged-mutate + wire + protocol **52 → 53**): it splits runs
  over `[start, end)`, tags the middle `hyperlink_source`, and registers the two
  designmap resources; the engine mints the three cross-referencing ids so the
  wire stays `{storyId, start, end, url}`. (Cross-repo, like the anchored-frame
  door: `plugin-doc` stays isolation-clean, `core` carries the door.)
- **Both of Word's hyperlink forms.** Word writes links two ways: the
  `w:hyperlink` element (above) AND a `HYPERLINK` _field_ — either the complex
  `fldChar begin / instrText / separate / result / end` run sequence (instruction
  may be split across several `w:instrText` runs) or the one-shot `w:fldSimple`.
  docx-import runs a field state machine over the paragraph's runs: control runs
  (`fldChar`/`instrText`) carry no display text and are dropped; result runs of a
  `HYPERLINK` field inherit the URL. Both forms then flow through the SAME
  `hyperlink_url` → `insertHyperlink` path — **no docx-lower / host-model / core
  change, purely a parse addition.** Verified through the real wasm (`fieldlink`
  fixture: two field links, one with a split instruction, both native-clickable).
- **Honest limitations:** internal `#anchor` / `HYPERLINK \l` bookmark targets
  keep the blue+underline look but are not yet native links (the core door
  registers URL destinations, not text anchors, and the renderer resolves a
  text-destination best-effort to the story's first page — useless for a
  multi-page story's mid-doc jumps; both are labelled, not faked). The diagnostic
  reports how many became clickable vs styled-only.

## Offset convention (correctness note)

Story character offsets in `doc-host-model` are **contiguous** across paragraphs:
the engine consumes the paragraph-break `\n` on `insertText` split — it is not a
stored character — so `applyStyle` / `insertAnchoredFrame` / `insertHyperlink`
ranges must NOT count it. (Fixed a latent off-by-one where the pour advanced the
offset past the separator; it was invisible in IR/wasm tests and would only have
bitten a live multi-paragraph apply.) NB: this matches core's range-styling apply
ops (`apply::character`/`paragraph`/`hyperlink`, all char-contiguous); it is
deliberately NOT the `mutate::locate`/`InsertText` byte+`\n` address space — those
two conventions diverge inside core today (a pre-existing split worth an RFI note).
paged.doc issues a single `insertText` at the base offset then contiguous-char
range ops, so it sits entirely on the contiguous side.

## M2 — edited save-back, Increment 1 (the targeted-patch spine)

- **The engine exists and is proven.** `docx-js` `save_edited(EditSet)` writes run
  edits back into the retained `.docx` as a **byte-level targeted patch**: only the
  changed `<w:t>`/`<w:rPr>` subtrees are rewritten; every other part AND every
  untouched subtree of `word/document.xml` stays **byte-identical**. New crate
  `docx-export` (`splice.rs`) uses quick-xml purely as a _locator_ — it computes
  the source byte ranges to replace, raw-copies everything outside them, and splices
  hand-built fragments into the holes (byte-identity by construction). It never
  calls the ooxmlsdk serializer (`build-wasm.sh` guards this — linking `write_to`
  would blow the budget; wasm is 8.12 MiB / 100 MB app wasm budget).
- **Provenance.** `docx-import` stamps each run's source `<w:r>` ordinal
  (`Run.source`) and each paragraph's body ordinal (`Paragraph.source_para_ord`);
  `docx-export::build_bindings` projects them onto lowered story `(block, run)`
  coordinates (replaying lowering's empty-run filter — a conformance test guards
  against drift). `DocSession` now retains the `OpcPackage` + bindings.
- **Style round-trip.** A synthesized `docx-auto-cN` style projects back to a
  **direct `<w:rPr>`** on save (so Word gets no synthetic-style clutter);
  `rpr.rs` renders `RunProps → <w:rPr>` as the exact inverse of the import parse.
- **The differ (`diff.rs`).** `diff(base, edited) → EditSet` — the seam the live
  readback door will target (it will re-lower the edited native model to a
  `LoweredDoc` and diff it against the import baseline). Runs are compared on their
  RESOLVED effective formatting, not lowered style-id strings (synth `docx-auto-cN`
  ids are positional and renumber between two lowerings); it inverts a synth style's
  props back to `RunProps` and recovers a real `<w:rStyle>` via an import-built
  `token → styleId` map. Structure-preserving edits only (count mismatch → skipped).
- **Verified end-to-end** (`docx-conformance/tests/it/save_back.rs`): import the memo
  fixture, change one run's text + toggle bold off another, save, and assert the
  targets changed, every other part + untouched subtree byte-identical, and the
  edits survive a re-import round-trip. Plus `splice`/`rpr` unit tests (exact
  byte-identity) and the drift guard.
- **Covered (Increment 1):** run text change + run property change on direct
  `<w:r>` children.
  **Deferred (labelled):** table structure;
  editing hyperlink/field runs and table-cell content (non-patchable bindings);
  and — the one platform seam —
  the LIVE editor wiring (below).

## DOC-03 — structured read + the LIVE save-back path (built; awaits the wasm publish)

The live path now exists end-to-end in code. **Core** (branch) ships a structured
read — `RequestStoryContent` → `StoryContent` (protocol 54): a story's paragraphs →
runs → text + applied styles + direct overrides, `CanvasModel::story_content`.
**paged.doc** consumes it: `docx-export::overlay_story_content` overlays the
read-back onto the import baseline lowering (a run's `characterStyle` IS the
plugin's own `char_style_id` token, since paged.doc created every style via
`applyStyle`), then `diff → EditSet → save_edited`.
`DocSession::save_edited_from_content(json)` + the wasm shim expose the one-call
live path. **Verified end-to-end with a MOCK read** (`doc03_read_overlay_diff_save_
round_trips`): read → overlay → diff → save → re-import reflects the edits; an
identity read is a verbatim no-op.

The one remaining seam is a RELEASE step, not code: core publishes
`@paged-media/canvas-wasm` v54, plugin-sdk `sync-wire.mjs` pulls the new wire types
and exposes `host.document.storyContent()` + `supports("document.readStory@1")`, and
the bundle calls it → `save_edited_from_content`. Until then the SDK method is a
reserved seam and the bundle degrades honestly (as it does for `openNative`).
Structure-preserving edits only; table-cell content not yet round-tripped.

**That release step is pre-verified (2026-07-25).** canvas-wasm was built locally
from the core DOC-03 branch (`sync-wasm.sh`'s path, the documented tool for
unpublished engine changes) and the generated `.d.ts` was checked to carry
`requestStoryContent`/`storyContentResult` with `selfId`/`characterStyle`/
`fontStyle`/`pointSize` — **matching both the hand-written plugin-api contract and
paged.doc's serde twin** (the real cross-layer drift risk, since three layers are
hand-maintained). The vendored `wire.d.ts` was then temporarily synced from that
build and the SDK adapter's reserved throw swapped for the real
`requestStoryContent` forward: **both packages typecheck**. Both changes were
reverted (a wire sync from an unpublished build must never be committed — the gate
compares against the published package), so the shipped state stays honest. Net:
when v54 publishes, the adapter is a proven ~6-line swap.

**The bundle is wired for it.** The exporter now attempts the live path: probe
`supports("document.readStory@1")` → `host.document.storyContent(storyId)` →
`engine.saveEditedFromContent(content)` (the storyId is captured at placement and
carried on `LastDoc`). It degrades honestly at every step — no read door, no story
id, or a failing save all fall back to the verbatim source rather than exporting
something wrong. (The `storyContent` call goes through a narrow cast until the
plugin-api canary carrying it publishes — the same pattern the v52/v53 mutation
ops use.)

## Deferred (labelled, never faked)

- **Edited save-back — LIVE editor run**: the full chain is built and wired; the
  engine side is verified with a mock read and the SDK adapter swap is
  pre-verified against a local v54 build. The in-browser round-trip lands with the
  canvas-wasm v54 publish + SDK sync (a release step, not code).
- **Standalone true-open** — degrades to embedded placement + a diagnostic when
  `document.openNative@1` is unwired; the editor and the SDK's headless host
  (`paged-node`) both wire it.
- **Constructs still past the tier line** — floating (anchored-with-wrap)
  images and internal `#anchor` links (a renderer door) → surfaced as honest
  ADR-007 diagnostics on open, not silently dropped. (Tracked changes were
  listed here, but until W0 nothing reported them: inserted text vanished
  without a word. They were shown as accepted with a diagnostic in W0 and are read as
  changes since W3, see "W3 (files)".)
  (Page/column breaks, `w:pageBreakBefore` and odd/even sections now lower to
  the engine's break-before rule `paragraphStartParagraph`, core protocol 64,
  matched against Word's own page map `docx-conformance/fixtures/
breaks.word.json`; an older engine refuses the rule and loses only the
  breaks, with a warning. `continuous` / `nextColumn` sections now join the
  story of the page they continue, matched against Word's page map
  `docx-conformance/fixtures/continuous.word.json` (rules in
  `docx-lower/src/sections.rs`): same geometry joins invisibly; other
  left/right margins join as paragraph indents; other top/bottom margins join
  with a diagnostic (later pages keep the earlier margins); another page size
  is Word's own new page. A COLUMN change mid-page (count or gap) lowers to
  the engine's span/split columns (IDML `SpanColumnType`, core protocol 64),
  matched against Word's maps `continuous.word.json` and
  `columns.word.json`: a story whose last section Word leaves unbalanced keeps
  the frame's columns and its one-column sections span them; every other
  story keeps one column and its multi-column sections split it. A
  multi-column section right after another with another count or gap is a
  second split block (core `d4311c7` ends a block where the count or a gutter
  changes), balanced on its own as Word does. Still different from Word: two
  multi-column sections in a row with the SAME count and gap share one column
  flow (Word balances each; the engine has no boundary there, warned);
  unequal columns are laid out equal; a split section that ends its story is
  balanced where Word is not.
  An engine that refuses the properties is detected by the refused style
  batch on open; the bundle then lowers with a page break per column change
  and reopens.)
  (Numbering/lists, tables, inline images and hyperlinks have SHIPPED — see
  the tier sections above. Footnotes and headers/footers are PARSED, carried
  in the IR and diagnosed, not placed.)
- **Headers, footnote numbering, floating drawings (RFI DOC-05/06/07,
  ADR 033/034/035)** — every section's header/footer references are
  read (default/first/even, `titlePg`, `evenAndOddHeaders`, `pgNumType`,
  header/footer distances) with Word's inheritance, checked page by page
  against Word's PDF (`fixtures/headers.word.json`, which also found Word's
  blank page before a numbering restart under even/odd headers). Footnote
  numbering (`w:footnotePr`) is parsed per section and from `settings.xml`;
  Word numbers by the section's own settings alone, which
  `NoteProps::note_number` reproduces for every mark in
  `fixtures/footnote-numbering.word.json`. Floating drawings (`wp:anchor`)
  carry their position and wrap in the IR (`LoweredImage.float`), stay
  placed inline, and each gets a warning; every drawing in a run is kept.
  None of the three is placed on the page yet: that needs core (ADR 033
  work item 6 / C-36, ADR 034 C-43, ADR 035 C-47/C-48).
- **In-editor live render / real `host.nativeDocument`** — the bundle is written to
  the shipped contract and exercised to the seam; full end-to-end is
  host-integration-verified in a later milestone (needs the editor checkout + a
  wired `NativeDocumentBackend`).

## Platform doors (RFI)

- **DOC-01** `host.nativeDocument.open(bytes)` and **DOC-03**
  `readModel/readComposition/listParts` now **exist** in the SDK contract
  (conditional — live only when the editor injects a `NativeDocumentBackend`). The
  concept paper (`concept.md`) listed them as missing; they landed after it was drafted. The importer
  declares `openNative`/`readNative` and probes `host.supports(...)`.
- **DOC-03 — structured whole-document read (NEW ask, M2 blocker).** `readModel`
  returns the core-owned `.pgm` model bytes, which an isolation-clean plugin cannot
  parse or diff. Edited save-back needs the edited stories' **text + styles** back
  in a structured form (JSON, or re-lowered to the plugin's `LoweredDoc`), so the
  plugin can diff against its import baseline and produce an `EditSet`. Until then
  the save-back engine (proven) runs test-driven only.
- **DOC-04** (Word-reference fidelity harness), **DOC-05** (ratify embed-or-open as
  a platform pattern), **DOC-06** (C-1 per-glyph faithful text) remain open.

## M2 Increment 2 — structural edits (insert / delete)

Save-back is no longer limited to in-place edits. `EditSet` gains a `structural`
lane — `DeleteRun`, `InsertRun` (after a run, or at the paragraph start),
`DeleteParagraph`, `InsertParagraph` — and the splicer grew the matching
byte-level moves: dropping a `<w:r>`/`<w:p>` subtree (skip its byte range) and
emitting a rendered fragment at an anchor. All coordinates address the BASELINE,
so ops never shift each other's addresses; one pass over the unmodified source
applies them all, and untouched bytes stay verbatim as before.

`diff` derives them automatically: when a paragraph's run count changes it runs an
**LCS alignment** over the runs' `(text, style)` identity — matched runs are left
alone, unmatched baseline runs become `DeleteRun`, unmatched edited runs become
`InsertRun` anchored after the preceding match. Paragraph count changes map to
`DeleteParagraph` / `InsertParagraph`. The DOC-03 overlay now replaces a
paragraph's run list wholesale when it changed, so the live editor path drives
structural edits too. (Superseded for paragraphs with runs: the runs are now mapped
character by character, `plan_runs`, and split rather than replaced; see the object
model section above. The LCS over runs remains for a paragraph that had no run.)

Verified: splice unit tests (delete run, insert-after, prepend, paragraph
delete+append) and two end-to-end conformance tests — one through the DOC-03
overlay (delete a run + append a run, other parts byte-identical), one via a
hand-authored `EditSet` (delete the heading, append a paragraph).

**Still deferred:** table STRUCTURE (rows/cells), and a paragraph↔table swap.

## Table-cell round-trip

Cell content is no longer non-patchable. `docx-import` stamps each cell paragraph
with a **`CellPath`** (`w:tbl` / `w:tr` / `w:tc` / `w:p` ordinals);
`docx-export::build_bindings` projects those onto lowered cell coordinates,
replaying `lower_table`'s emission order exactly (a vMerge-continue cell is
absorbed, not emitted) so cell indices line up with `LoweredTable.cells`. The
splicer gained a second locator path — `tbl → tr → tc → p → r` counters that run
alongside the body-paragraph counters (each ignores the other's runs) — and
`EditSet.cells` carries `CellRunEdit { block, cell, para, run, … }`. `diff` emits
them automatically when a table's cell text or style changes.

Verified: a direct cell text edit and a diff-driven one both round-trip, with the
other cells, the row/column spans, the grid widths, and every other part
unchanged.

**Nested tables:** the locator is depth-aware (see Increment 3g) — a nested
table's rows/cells never affect the outer table's addressing. Nested-table CONTENT
is still not itself addressable (the bindings only model top-level tables).

## Read-path fidelity — footnotes / endnotes

`w:footnoteReference` / `w:endnoteReference` runs were silently dropped (they fell
into the importer's catch-all with no diagnostic). Now they are modelled:
`docx-import` resolves the `footnotes`/`endnotes` parts through the document rels,
parses each note's body paragraphs into `docx-core::Note` (skipping Word's
`separator` / `continuationSeparator` pseudo-notes), and stamps the referencing
run with `note_ref` (the `w:id`).

Lowering emits an **honest diagnostic** naming the footnote/endnote counts and the
number of in-text references, and states plainly that the note text is preserved
in the source `.docx` (so it round-trips on save) but is **not placed on the page**
— the native model has no footnote construct and there is no "insert footnote"
mutation. Note text is deliberately NOT inlined into the flow; a conformance test
asserts it never appears there, so the gap stays visible rather than faked.

Verified through the real wasm artifact (`footnote` fixture).

## M2 Increment 3 — paragraph properties (`<w:pPr>`)

Increment 1 noted `<w:pPr>` edits as a fast-follow and Increment 2 did not land
them, so a paragraph's own formatting never round-tripped — and the differ did not
even LOOK at paragraph styles (it compared runs only, so repointing a paragraph at
a different style produced an empty EditSet).

- `EditSet.paragraphs` (`ParaEdit { block, new_props, pstyle }`), the paragraph
  twin of the run lane: a synthesized paragraph style is projected into direct
  `<w:pPr>` formatting, and a REAL Word style id is recovered through a new
  `para_token_to_style_id` map (the lowered token is lossy, exactly as for runs).
- `rpr.rs::render_ppr` emits `<w:pPr>` in WML `CT_PPr` child order, packing the
  indents into one `<w:ind>` and before/after into one `<w:spacing>`, and emitting
  a hanging indent as `w:hanging` rather than a negative `firstLine`.
- The splicer replaces a targeted paragraph's `<w:pPr>`, or INSERTS one before the
  first run when the paragraph has none.
- `diff` now compares each paragraph's effective style + direct formatting and
  emits a `ParaEdit`, so the live DOC-03 path carries paragraph changes too.

Verified: a paragraph gains a centred `<w:pPr>` where it had none, a heading's
`pStyle` is dropped, run text is untouched, every other part stays byte-identical,
and the differ detects a paragraph-style repoint end-to-end.

## M2 Increment 3b — hyperlink / field runs are editable

Runs inside a link or field were marked non-patchable outright, on the assumption
that editing them would desync the target. That was too broad — in every form the
target lives somewhere OTHER than the run being edited:

- `<w:hyperlink>` — the `r:id` is on the WRAPPER, so the run's `<w:t>`/`<w:rPr>`
  are free to change. `RunSource::Hyperlink` now carries `{link_ord, run_ord}` and
  the splicer counts `<w:hyperlink>` children + the runs inside the open one,
  exactly as the table-cell path does.
- `w:fldSimple` — the instruction is a wrapper ATTRIBUTE; same treatment
  (`RunSource::Field { field_ord, run_ord }`).
- the complex `fldChar` **result** run — a plain direct `<w:r>` child whose URL
  lives in a separate `instrText` run. It was already addressable; only an
  over-broad `hyperlink.is_some()` check was rejecting it.

Verified: editing the display text of all three forms keeps the link target
(`https://paged.media/`, `…/complex`, `…/simple`) and leaves siblings untouched.

**Multi-`<w:t>` runs were never actually a limitation** — a run whose text is split
across several `<w:t>` children (Word does this after edits) already collapses
correctly into one on a text replacement, because `LoweredRun.text` is the
concatenation. A unit test now pins that, and the stale "deferred" claim is gone.

Still deferred: nested tables and paragraph↔table swap. (A wrapped run INSIDE a table
cell is patched since editor plan G4: the cell locator counts the cell paragraph's
wrappers and the runs inside the open one.)

## M2 Increment 3c — table row structure

Rows can now be added and removed, not just re-texted. `StructuralEdit::DeleteRow`
/ `InsertRow` address `(block, row)`; bindings carry the table's `<w:tbl>` ordinal
so a row resolves to `(table_ord, row)`, and the splicer drops a `<w:tr>` subtree
or emits a rendered one after a given row's `</w:tr>` — the same byte-splice
machinery as paragraphs, so untouched bytes stay verbatim. `render_table_row`
emits one `<w:tc>` per cell, each with the `<w:p>` a cell is required to contain.

`diff` derives them: a table whose row count shrank yields `DeleteRow` for the
trailing rows, one that grew yields `InsertRow` carrying the new rows' cell text
(superseded — rows are now identity-aligned too, see Increment 3e).

Verified on the table fixture — which has both a `gridSpan` header row and a
`vMerge` pair — that deleting the merge-continue row and inserting a fresh 2-cell
row leaves the spanning row, the surrounding body paragraphs and every other part
untouched; plus a diff-derived deletion end-to-end.

**Cell-level** add/remove within a row is not a coherent operation on its own —
see Increment 3f, which does it as a COLUMN op.

## M2 Increment 3d — block alignment (a preservation fix)

The structural diff paired story blocks BY INDEX, which quietly violated the
preservation invariant on a very ordinary edit. Deleting a paragraph in the
MIDDLE of a document produced the right text but kept the wrong `<w:p>`: with
`[Plain, Heading, Mix]` → `[Plain, Mix]`, it deleted the trailing paragraph and
rewrote the _heading's_ node with Mix's runs — so the surviving paragraph still
carried `<w:pStyle w:val="Heading1"/>`, and the third paragraph's own node (its
`<w:pPr>`, rsids and any unmodelled children) was destroyed.

Blocks are now aligned by an **LCS over a block identity key** (a paragraph's
style + full text; a table's shape) rather than by position, so a deletion deletes
that block and the survivors keep their own nodes. One post-pass matters: an
adjacent Del+Ins is coalesced into a MATCH — without it, _editing_ a paragraph's
text changes its key and the pair would be reported as delete-then-insert,
destroying the very `<w:p>` we want to patch in place. Coalescing keeps an edit an
edit and leaves a true deletion a deletion.

Regression-tested by the case that exposed it (the survivor must NOT inherit the
deleted heading's style), and every pre-existing save-back test still passes.

## M2 Increment 3e — row alignment (the same preservation fix, one level down)

Rows had the defect the block alignment had just fixed: the row diff deleted
TRAILING rows and let the cell comparison rewrite the rest by index. Deleting a
MIDDLE row therefore produced the right text while destroying the wrong `<w:tr>`.

Rows are now aligned by an LCS over a row identity key (its cells' text), reusing
the same `lcs_align` (including the Del+Ins→Match coalescing that keeps an edit an
edit). Cell content is compared only within MATCHED row pairs, so an edit can
never land on a row that is about to be deleted.

The regression test is the interesting part: the fixture gives each row a distinct
**unmodelled** `w:trHeight`. paged never reads it, so it is the only thing that can
prove WHICH node survived — asserting on cell text alone passes even when the
wrong row is kept. The test now asserts row 2's marker (`w:val="102"`) is intact
and the middle row's (`101`) is the one that went.

## M2 Increment 3f — table columns

"Add/remove a cell" turned out not to be a well-defined operation: a table's
columns are declared by `<w:tblGrid><w:gridCol>`, and each row's cells must sum to
that width, so inserting a bare `<w:tc>` leaves the row inconsistent with the
grid. The coherent operation is a **column** — grid entry and every row's cell
together — and that is what shipped.

- `StructuralEdit::DeleteColumn { block, col }` removes the `<w:gridCol>` and each
  row's matching `<w:tc>`; `InsertColumn { block, after_col, text }` duplicates the
  reference `<w:gridCol>` (so the new column keeps a sensible width) and appends a
  fresh `<w:tc>` per row.
- **Guarded, not guessed.** Both are applied only when the table's grid is
  UNIFORM (no `gridSpan`), which `build_bindings` records per table. With a span
  present, whether a new column widens the span or splits it is genuinely
  ambiguous, so the op is SKIPPED — a test asserts the `gridSpan` fixture comes
  back byte-identical rather than subtly corrupted.
- At most one column action per table per save: two would shift each other's
  indices and the second would need re-resolving against the patched grid.

Verified: inserting after column 0 of the 3x2 fixture yields `cols == 3` with
`["R0C0", "NEW", "R0C1"]`, deleting column 1 yields `cols == 1` with column 1 gone
from every row, and the span table is refused untouched.

## M2 Increment 3g — nested tables (a cross-table corruption fix)

The locator counted `<w:tr>` by parent element, so a NESTED table's rows — which
sit under their own `<w:tbl>` — were counted against the OUTER table. An edit
aimed at an outer row therefore landed INSIDE the nested table, silently
overwriting its content. The docs called nested tables "unsupported"; they were
actually a corruption hazard in a perfectly valid Word document.

The locator now tracks `<w:tbl>` nesting depth and addresses only depth 1, so
nested rows, cells, cell paragraphs, cell runs and `<w:gridCol>` entries no longer
disturb the outer table's counters. Regression-tested with a new
`nested_table_docx` fixture: editing the outer table's second row patches that
cell and leaves the nested table's `INNER` text intact.

Nested-table CONTENT is still not addressable (the bindings model only top-level
tables) — but it is now safely ignored rather than accidentally rewritten.

## M2 Increment 3h — the table footprint was in the wrong address space

An audit of the doc's remaining prose-only claims found the admitted fudge
(`TABLE_FOOTPRINT = 1`, "a conservative constant refined during editor
integration") was not conservative — it was in the wrong space, and one counter
was serving two.

`insertTable` pushes a host paragraph carrying the table with **no runs**
(`Paragraph { table: Some(..), ..Default::default() }` in core's
`apply_insert_table`). The contiguous style space counts only `CharacterRun`
text, so a table contributes **0** there — every `applyStyle` /
`insertAnchoredFrame` / `insertHyperlink` range after a table was shifted by one
per preceding table. In `insertText`'s space it does contribute 1 (the synthetic
inter-paragraph break the host paragraph still has).

So `place.ts` now tracks the two spaces separately (`styleOffset` / `textOffset`,
footprints 0 and 1), and `buildTextPour` takes both bases and reports `byteLength`
(UTF-8, because insertText's space counts BYTES) alongside the contiguous
`length`. Pinned by vitest: distinct bases land on the right ops, and `"é\nb"` is
2 contiguous code points but 4 bytes.

Honest note: the contiguous side is proven by unit test and by reading core's
apply path; the exact byte-space arithmetic across many steps is still only
verifiable against a live host, so it stays flagged for the in-editor run.

## Tier-3b — headers / footers + non-HYPERLINK fields

Two more silent drops closed. Both were consumed by the importer with no model
and no diagnostic, so a reader could not tell they had been lost.

- **Headers / footers.** `sectPr`'s `headerReference` / `footerReference` are
  resolved through the document rels and their `w:hdr` / `w:ftr` parts parsed into
  `docx-core::HeaderFooter` (kind + paragraphs). They are NOT placed — the native
  model has no header/footer story — and the diagnostic says exactly that. Their
  text is deliberately kept OUT of the body flow; a test asserts it never leaks in.
- **Non-HYPERLINK fields.** A field's name (the instruction's first token:
  `PAGE`, `DATE`, `REF`, …) is now carried on the result run, for both the
  `fldSimple` and complex `fldChar` forms. Word stores the value it last computed
  as the field's RESULT, and that text is preserved — so the document still reads
  correctly — but the diagnostic names the kinds and says plainly that the value is
  a FROZEN snapshot nothing recomputes.

Why not lower `PAGE` to the native `insertField(PageNumber)`? The door exists, but
a field marker occupies one character in the story, which would fragment the pour
into several `insertText` ops and complicate the offset lanes — and in real
documents `PAGE` lives overwhelmingly in headers/footers, which are not placed
anyway. Recorded as the natural follow-on once headers/footers can be poured.

Verified through the real wasm (`headerfield` fixture): flow reads
`"Printed on 23 July 2026, page 7."`, both diagnostics precise, header/footer text
absent from the body.

## HOST INTEGRATION — the round-trip runs in the editor (2026-07-26)

The plugin had never been loaded by the editor. Everything above was verified in
Rust against in-memory packages and, for save-back, a MOCK story read. This pass
wired `@paged-media/doc` into `apps/canvas` and drove the whole chain — importer
→ native lowering → engine mutation → DOC-03 structured read → diff → byte-splice
patch → exporter — in a real browser, against a locally built canvas-wasm at
protocol 55.

**It did not work.** Three defects, none of which any Rust test could have caught,
because each lives exactly at the host seam:

1. **Nothing was ever placed.** `placeEmbedded` read `pages[0].id`, but the pages
   collection carries `selfId`. The id was `undefined` on every real host, so
   placement bailed with "no page to place into" — on the FIRST line of the first
   host call. Now resolves `meta.activePage ?? pages[0].selfId`, the same way
   paged.web and paged.sheet do.
2. **`hitTest` was undeclared.** The manifest never listed
   `capabilities.rendering: ["hitTest"]`, and manifest capabilities are ENFORCED
   (trust-line W0.11) — so resolving the frame's story threw
   `PluginCapabilityError`. Declared.
3. **The text pour was rejected, silently.** The engine answered
   `notImplemented: Mutation::Batch`: text ops and element ops live in two lanes,
   and `Batch` only translates the element one (RFI **C-14**). The pour now runs
   op-by-op — which costs atomicity and one-undo-step, and says so — and a
   rejected op is now reported instead of leaving an empty frame that looks
   placed.

With those fixed the round-trip is REAL, and pinned by a DTP journey in the
editor (`tests/journey/plugins/doc.journey.spec.ts`): open `doc-memo.docx`
(docx-conformance's `memo_docx()`, dumped by the new `dump-fixture` example),
assert it lowers into a native story (66 characters, 3 paragraphs) and paints,
edit it with a real `insertText` engine mutation, save it back through the host
exporter, and assert BOTH halves of the promise —

- the edit reached `word/document.xml`, and the heading, the direct-formatted
  bold-red run and `<w:sectPr>` are all still there, and
- `customXml/unknown.txt` and `word/styles.xml` are **byte-identical** to the
  source: the preservation invariant, measured rather than asserted.

The journey was mutation-tested (drop `document.readStory@1` from the SDK's
feature set → the exporter degrades to verbatim → the test goes red), so it is
proving the save-back rather than passing by construction.

STILL LOCAL, not committed: the editor wiring depends on two publishes — the
canvas-wasm v55 release (DOC-03 read + cell-qualified applyStyle) and a
`@paged-media/doc` canary. Until both land, this runs only under
`sync-wasm.sh` + `link:` overrides.

## Save-back: tabs, non-breaking hyphens and run content the text cannot place

The import turns these run children into a character of the run's text:
`<w:tab/>` and `<w:ptab>` → `\t`, `<w:noBreakHyphen/>` → U+2011,
`<w:softHyphen/>` → U+00AD, a plain `<w:br/>` / `<w:cr/>` → U+2028, and a
`<w:sym>` → its Unicode equivalent (`docx-core::symbols`: Word's `symbol.ttf`
through its Adobe glyph names; the unambiguous part of `Wingdings.ttf`; where
Word's own PDF names a glyph, that name). An edited run writes each character
back the way the source run wrote its k-th one (the element bytes verbatim,
or a literal character inside `<w:t>` where the source had one); a new one is
Word's element (a new symbol character is text). The text goes where the
run's first text-bearing child was. A `<w:sym>` with NO Unicode equivalent
(Wingdings' Windows logo, an unknown symbol font's private code) has no
character in the text: it is not shown (a warning names its font and code),
and an edit to its run is refused into the skip ledger (the run keeps its
bytes), as is an edit to a run with any other child (a page break, a
footnote reference, a drawing) BETWEEN its pieces of text, which would move
behind the edited text. Word opened the edited save without repair and put
every piece of text after a tab at its tab stop
(`fixtures/run-specials.word.json`, `tooling/oracle/office/word/word-run-specials-probe.sh`).

On open (`fixtures/symbols.word.json`, `tooling/oracle/office/word/word-symbols-probe.sh`):

- **Optional hyphens.** Word breaks a long word at one and draws a hyphen
  there; elsewhere nothing shows. The engine's composer takes U+00AD as the
  only break its word gets and shapes a hyphen at it (core `paged-text`
  `hyphenate.rs`), but only in a paragraph whose hyphenation is on. The
  lowering never turns it off, so it is; but that also means the engine
  hyphenates every other word by its dictionary, which Word (automatic
  hyphenation off by default) does not: Word breaks an over-long word with no
  optional hyphen where the line is full, with no hyphen. Not modelled yet.
- **Absolute-position tabs.** Word puts the text after a ptab at the
  left/centre/right of the margins or of the indents. A paragraph whose only
  tab is one ptab gets exactly that tab stop (with its leader). Other tabs in
  the paragraph, a table cell, or a multi-column section: it stays a plain tab
  to the next stop, with a diagnostic.
- **Empty table cells.** Word lays a cell of one empty paragraph on that
  paragraph's line height. `insertTable` mints its cells with NO paragraph, so
  a caret there is refused (`caret offset 0 addresses no paragraph (story
length 0)`); the pour seeds the paragraph with an empty `insertText` and
  then styles it with the cell caret.

Editing several adjacent paragraphs in one save now patches each in place: the
block diff pairs a stretch of deleted keys with the stretch of inserted ones
that follows it, where it used to pair only the last with the first and
delete-then-insert the rest.
