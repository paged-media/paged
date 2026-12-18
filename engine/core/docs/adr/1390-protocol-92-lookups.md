# ADR 1390 — Protocol 92: lookups

- **Status:** Accepted 2026-12-17.
- **Scope:** `paged-canvas` (`lookup`, `channel`, the story summary, find), `paged-canvas-wasm`
  (`dispatch`), `paged-wire` (`FindHit`), `paged-script` (`paged.lookup`,
  `paged.pageDeleteConsequences`), `paged-host` (reads), `paged-cli` (`paged read lookup`,
  `paged read page-delete-consequences`). Builds on [ADR 1389](1389-protocol-91-revisions-provenance-and-dry-run-reads.md)
  (protocol 91) and find ([ADR 1021](1021-find-and-replace.md)).

## Context

The direct editor's panels and dialogs show facts before they change anything: the stories a
Story list offers and where each is set, which find hits a change takes, which glyphs a face
lacks, how a paragraph is numbered, a table's shape for the Table panel and the control bar,
how often a condition, a swatch or a gradient is used, which text variables are set where, and
what deleting a spread takes with it. The editor worked these out from partial reads (counts,
property snapshots) or not at all, and each surface (script, CLI, plug-in) would have needed
its own walk.

## Decision

1. **One lookup message.** `RequestLookup(LookupQuery)` answers `Lookup(LookupAnswer)`. The
   query is tagged by `kind`; the answer carries the same `kind` and its `answer`:
   - `glyphCoverage { family, style?, text }`: the face the build sets `family`/`style` in (the
     asked one or the fallback, `substituted`), the characters it covers and those it has no
     glyph for, each once in text order;
   - `numbering { storyId, start?, end? }`: per paragraph the range touches (story characters,
     no paragraph separators, as every story range counts) its list type, `NumberingList`,
     level and the label the composer sets (`story_list_labels`);
   - `table { tableId, storyId? }`: rows, columns, header, footer and body rows, the table
     style, and per cell (a merged cell once, at its top-left position) its spans, its own cell
     style, the region cell style the table style gives it (the renderer's order: header and
     footer rows, left and right columns, body) and the properties set on the cell itself (the
     fields that differ from a blank cell, camelCase);
   - `conditionUsage`: per condition (defined or used) its visibility, runs, characters and
     stories, table cells included;
   - `swatchUsage`: per color, gradient and reserved swatch its references from page items
     (spreads and parent spreads), text, styles and gradient stops. The count reads the string
     values of the serialised model, so a field added later is counted without a change here; it
     serialises through the compact JSON writer the snippet clipboard already links, so the read
     adds no second serialiser of the whole model to the wasm;
   - `textFields { storyId? }`: the text variables, Word fields and placeholders in the text,
     each with its field address (`field:<story>@<offset>`), length, source, name, the value the
     text holds (for a variable, InDesign's baked result, which may be empty) and the page it is
     set on.
2. **What deleting pages takes.** `RequestPageDeleteConsequences { pageIds }` answers
   `PageDeleteConsequences { pagesLeft, textFrames, threads, pictures, bookmarks,
   hyperlinkDestinations }`, the shape the Delete spread dialog reads. A thread is a story in two
   frames or more with a frame on the pages (a story in one frame counts as a text frame). It
   names its story, its frames removed and left, `continuesOnPage` — the 1-based position, in the
   document as it stands, of the page of the first frame left after the first one removed, else
   of the last one left before it; `null` when no frame of the story stays — and an excerpt: the
   text where the story resumes, from the start of the first frame removed as it is laid out now.
   A picture is a rectangle with a link or a placed PDF, named by its address (`rectangle:<id>`)
   and its name, else its link's file name. A destination is on the pages when a page destination
   names one or a text destination's paragraph is set on one. Unknown ids are ignored.
3. **Facts on existing replies.** `StorySummary` gains `excerpt` (the first 60 characters,
   whitespace collapsed, the markers of special characters left out), `frames` (its text frames on the document's spreads, in thread order;
   a parent spread's story lists none) and `pages` (the pages those frames are on, in page order,
   from the geometry read, so the same before the text is composed as after). `FindHit` gains
   `pageId`, `frameId` and `skip` (`locked`, `hidden`, `parent`, `overset`): its frame or the
   frame's layer locked or hidden, its frame on a parent spread, or the hit past the laid-out end
   of an overset story. `findReplace` keeps its behaviour; the editor decides what it skips.
4. **Doors.** `paged.lookup(query)` and `paged.pageDeleteConsequences(pageIds)` (scripts, and
   MCP through `run_script` and the catalog); `paged read lookup <doc> <json>` and `paged read
   page-delete-consequences <doc> <page>…`; `host.document.lookup` and
   `host.document.pageDeleteConsequences` in the plug-in SDK (`document.lookup@1`,
   `document.pageDeleteConsequences@1`); the client's `lookup` and `pageDeleteConsequences`.
   All are reads: `paged-host` lists both kinds, and none changes the document or its revision.

## Consequences

- New message kinds an older worker cannot answer: protocol 92. The CLI reaches 49 of 102 kinds.
- The canvas wasm grows by about 180 kB (0.35%): the lookups and their answers' serialisers on
  the wire and the script door. Its size budget is raised in the same change, as the size
  ratchet's rule says.
- `textFields` reports the value the text holds. A variable the renderer resolves per page (a
  running header, a page number) is set differently on each page; that per-page value is not
  reported yet, and an occurrence's address moves with edits before it (no stable occurrence id).
- Not in this protocol: the separations plate renderer (its own track), the undo entries'
  story, page, snippet and time, wrap contour geometry, a library version's page diff, and the
  writes of the Direct Layout engine list (font replace, articles, anchoring an existing frame,
  character-style export tags, cell-range style addresses).
