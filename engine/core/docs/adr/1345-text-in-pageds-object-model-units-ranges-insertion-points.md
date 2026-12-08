# ADR 1345 — Text in paged's object model: units, ranges, insertion points, a frame's text written

- **Status:** Accepted 2026-12-07.
- **Scope:** Phase 3B, core track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md): `paged-canvas`
  (`model/text_units.rs`: `TextUnit`, `TextSpan`, `CanvasModel::text_units`,
  `frame_text_units`; `model/content_span.rs`: `content_span_in`, `story_text` moved here;
  `model/object_rows.rs`: `resolve_frame_text`), `paged-introspect` (`frame.frameText` written,
  `PropertySchema::written`), `paged-script` (`text_ops.rs`: `paged.textUnits`,
  `paged.textRange`; `object_model.rs`/`.js`: the `text` kind, the unit collections, `Source::Units`,
  `story.range`), `docs/reference/object-model.json`, protocol 86. Builds on
  [ADR 1322](1322-pageds-object-model-references-collections-every-item-units.md); closes
  [ADR 1327](1327-indesign-documents-are-pageds-own-objects.md)'s "writable `frame.frameText`".

## Context

paged's object model (ADR 1322) had a story's `content` and its `paragraphs`; a script could not
take a story's words or lines, a range by offset, an insertion point, or the runs of one
formatting, and a frame's text (`frame.frameText`) was read-only, so the InDesign adapter located
a threaded frame's share of its story itself. InDesign's scripts reach text through exactly these
units (the census, ADR 1321: `characters`, `insertionPoints`, `texts`, `lines`, `words`,
`textStyleRanges`), and PM-0022 §2 has the adapter map onto paged's model, never implement it.

## Decision

1. **A text is a story range.** The kind `text` (and `paragraph`, the same members) is a
   `storyRange:<story>@<start>..<end>` address: story characters, paragraph marks not counted, as
   every story range counts (ADR 1322). Its properties are the story's character and paragraph rows
   and `content`, read and written for the range, resolved on every access.
2. **Units.** `paged.textUnits(address, unit)` answers a story's, a range's or a text frame's (the
   text it shows) `characters`, `words`, `lines`, `paragraphs`, `textStyleRanges`,
   `insertionPoints` or `texts` (the whole) as story ranges, in story order:
   - characters and insertion points inside the range; words, lines and paragraphs it touches,
     whole (an insertion point touches only the word it stands inside); style ranges cut to it;
   - **words** run between word separators — white space but the ideographic space, the em and en
     dash, the zero-width space — punctuation included (`"Héllo,"`, `"e-mail@x.com"`), as
     InDesign 20.0.1 counts them (observed);
   - **lines** are the layout's composed lines (overset text the layout did not set has none),
     each running to where the next starts in its paragraph, so they partition the text;
   - **style ranges** are runs of one formatting, the characters' and their paragraph's, across
     paragraphs when both agree;
   - **insertion points**: every place a caret stands — between two paragraphs one at the end of
     the first and one at the start of the second, each naming its model paragraph (`@17..17#0`,
     `@17..17#1`; the address's paragraph qualifier, ADR 1098), since the offset alone does not
     tell them apart.
   The object model's text, paragraph, story and frame kinds have them as collections
   (`Source::Units`).
3. **Ranges by offset.** `paged.textRange(storyId, start, end?)` (`story.range(start, end)`): the
   characters `[start, end)`, kept inside the story; an insertion point when they are equal.
4. **Writes.** A range's `content` is replaced as before (one `deleteRange` + `insertText`, one undo
   step); written at an insertion point that names its paragraph it goes into that paragraph
   (`content_span_in`), so text put at the end of a paragraph and at the start of the next lands
   where each says. Formatting rows write over the range (ADR 1098).
5. **A frame's text is written.** `frame.frameText` takes writes: the frame's share of its thread is
   replaced as its story range's `content` is, the rest of the thread kept; a frame no line reached
   takes the text where its share would start. A derived row that writes is `written()` in the
   catalog and reads and writes (`readWrite`).

## Evidence

- `crates/paged-script/tests/it/object_model_text.rs`: a story in every unit (multilingual words,
  emoji, an empty paragraph, the line count), a range's units, contents and formatting, insertion
  points on both sides of a paragraph mark, a threaded frame's share written and the thread
  reflowing.
- `crates/paged-script/tests/it/host_functions/text.rs`: `text_units`, `text_range`.
- `crates/paged-canvas/tests/it/virtual_paths.rs`: a written derived row takes its own value back.
- plugin-sdk `test/model-parity.spec.ts`: units, a range written and formatted, a frame's text,
  through a script and `host.model`.

## Consequences

- The adapter maps InDesign's text classes onto these units (ADR 1349) and binds `TextFrame.contents`
  to `frame.frameText`; its own locating of a frame's range is gone.
- Anchored objects and tables have no character in paged's text (they stand at offsets, ADR 1348),
  so a story holding one counts one character fewer per object than InDesign does after it.
- Protocol 86: `frameText` takes a write an older worker refuses.
