# ADR 1394 — Protocol 92: edits and reads for the Direct Layout panels

- **Status:** Accepted 2026-12-18.
- **Scope:** `paged-model` (a character style's export tags, a cell style's insets),
  `idml-import` and `idml-export` (reading and writing them),
  `paged-mutate` (Replace Font, a bookmark re-aimed, articles, a hyperlink to a text anchor, a
  frame anchored, a style's export tag), `paged-wire` (the mutations), `paged-renderer` (the wrap
  outline, the list labels it prints, the fields each line prints), `paged-canvas` (the lookups,
  the undo entries, the font faces, the style paths), `paged-script`
  (the `paged.*` functions), `paged-introspect` (the catalog). Builds on
  [ADR 1390](1390-protocol-92-lookups.md) (the lookups) and rides protocol 92 before its release.

## Context

[ADR 1390](1390-protocol-92-lookups.md) gave the Direct Layout panels their lookups and left a
list out: the undo entries' story, page, snippet and time; wrap contour geometry; the writes the
panels need (font replace, articles, re-aiming a bookmark, a hyperlink to a text anchor,
anchoring an existing frame, character-style export tags); the styles a table cell's text holds;
and a cross-reference list. The Type panels then found four reads that answered something other
than the page: a list continued across stories counted each story from 1, a text variable on a
master said the text stored in the file rather than what each page prints, a table cell's text
was not given, and a cell style's insets could not be set. Each panel would otherwise work these
out from partial reads, or not offer them.

## Decision

1. **Fonts.** A face of `FontSummary.faces` (EN-1 gave it the face asked for, the face that
   answered and whether it is a substitute) gains `pages` — the pages its text is set on, in page
   order — and `firstUse` (`{ storyId, offset }`, a story-range character), so the Fonts panel
   names where a missing face is used and opens it there. `replaceFont { family, style?,
   withFamily, withStyle? }` replaces every use of a family (of its face `style` only, when given)
   in one undo step: the paragraph and character styles whose own font is the face, then the
   runs (table cells and footnotes included) whose face, as the cascade resolves it, is still the
   old one. `withStyle` absent keeps each use's style. Refused when nothing asks for the face.
2. **Undo entries.** `UndoLogEntryWire` gains `storyId`, `pageId`, `snippet` and `at`: the story
   a text edit, a range write or a text frame's step edited; the page its paragraph is set on (the
   nearest laid-out paragraph before an empty one), else the page of the item it changed; the text
   it typed, deleted or formatted, whitespace collapsed, at most 40 characters and an ellipsis;
   and when it was written (milliseconds since the Unix epoch, the host's clock, stamped as the
   step is logged). A step undone and redone keeps its time; a folded script or amend step takes
   the latest of its parts'. A batch says what its first telling child says.
3. **Bookmarks and articles.**
   - `setBookmarkDestination { bookmarkId, page? | destination? }` re-aims a bookmark at a page
     (through a page destination of its own, as `createBookmark` makes one) or an existing
     destination. Its name, place and children stay, so a bookmark whose destination went
     missing is repaired without losing what stands under it; the page destination nothing goes
     to any more is dropped. Create, rename, move and delete were already ops (ADR 173).
   - `createArticle { name, members?, index? }` (the model mints `Article/<id>` and reports it),
     `renameArticle`, `deleteArticle` (its members stay on their pages), `addArticleMember
     { articleId, item, index? }` (refused for a member twice or a non-page item),
     `removeArticleMember` and `moveArticleMember { articleId, item, index }` (clamped). Each is
     one undo step with a `RestoreArticles` inverse that puts the articles back as captured. The
     `articles` collection reads them.
4. **Hyperlinks.** `insertHyperlink` and `editHyperlink` take `anchor`, a text anchor's id
   (`HyperlinkTextDestination/…`), which wins over `page` and `url`: the link goes to the anchor
   and makes no destination of its own. An anchor made in paged (`insertTextAnchor`, held by its
   story only) is registered as a text destination the first time a link goes to it, as import
   registers every anchor it reads, and the undo unregisters it. Removing a link never removes an
   anchor (the delete rule already kept text destinations; `RemoveHyperlink` now keeps them too).
   An edit away from a URL or page destination drops it by the delete rule. Editing and deleting
   were already ops (ADR 164).
5. **Anchoring an existing frame.** `anchorFrame { frameId, storyId, offset, paragraph?,
   position?, xOffset?, yOffset? }` makes a text or graphic frame on a page an anchored object of
   a story: inline (the default, a character of its line) or `custom` (InDesign's `Anchored`
   position, placed from the anchor by the offsets). The frame keeps its id, every property the
   page item and the anchored frame share by name (fill, stroke, effects, object style, picture,
   fitting, corner and path data), its text wrap and insets and, for a text frame, its story; its
   size is its bounds (an anchored frame is placed by its anchor; a rotation is not kept). The op
   is `RemoveNode` and `InsertAnchoredFrame { restore }` applied in order, its inverse theirs
   reversed, so undo puts the page item back in its z-order and on its layer. Refused for a
   threaded text frame, a group's member, a text frame in its own story and other item kinds.
6. **Lookups.** Three kinds join `requestLookup`, and the table answer grows:
   - `wrapContour { itemId }`: a page item's text wrap in force (its own, else its object
     style's: mode, side, offsets, invert) and the outline it keeps text out of, in its page's
     coordinates — a box's four offset corners, or a contour's item paths flattened with the
     reach past them (the top offset and half a visible stroke), built by the composer's own
     wrap code (`paged_renderer::pipeline::wrap_outline`);
   - `crossReferences { storyId? }`: per cross-reference its source (story, story-range start and
     end, page), its format, its destination (id, story, page id and page name), the text it
     says now (its page number as the destination's page), `outOfDate` — Update would write
     other words — and `unresolved` (no destination or format to write from);
   - `exportTags`: each paragraph style's PDF tag and each character style's tags by export type
     (`PDF`, `EPUB` for EPUB and HTML) with an EPUB class, by `style:` address;
   - `table`'s cells gain `paragraphStyles` and `characterStyles`: the styles the cell's text
     holds as object-model addresses (`style:paragraph/ParagraphStyle/Body`), each once, in text
     order — one is the cell's style, more are mixed — what the table text bar shows and
     `paged.get`/`set` address; and `text`, the cell's plain text, its paragraphs joined by `\n`
     as a story's text reads;
   - `numbering` answers the label the page prints: a list that continues across stories
     (`ContinueNumbersAcrossStories`) counts on from the placed stories before the story in
     document order, as the build's ledger counts it
     (`paged_renderer::pipeline::printed_list_labels`), where it counted each story from 1. The
     cross-references' paragraph numbers, read and written, take the same labels;
   - `textFields`' occurrences gain `printed`: every page the field prints on, with the text it
     prints there. The build records it: each laid-out line keeps the variables and fields that
     start on it with the text it set for them (`LineLayout::fields`), so a variable on a master
     reads as many entries as pages show the master, and a running header or a page count says
     each page's own value. A field the build sets no text of its own for prints its stored
     text.
7. **Cell style insets.** A cell style keeps its `TextTopInset` … `TextRightInset` (read on
   import, written on export), and `cellInsetTop`, `cellInsetLeft`, `cellInsetBottom` and
   `cellInsetRight` are paths of a cell style: `set` writes them through `SetStyleProperty`, `get`
   and the style's inspector rows read them, `clear` removes them. A cell's text is still set by
   the cell's own insets, which every `<Cell>` spells; applying a style does not copy them.
8. **Export tags.** A character style keeps its `<StyleExportTagMap>`s (`export_tags`, read on
   import). `setStyleExportTag { styleId, exportType, tag?, class? }` writes one: a character
   style's for either type, a paragraph style's PDF tag (its `pdf_export_tag`, the property
   `paragraphStylePdfExportTag` writes too); neither tag nor class removes the mapping. One undo
   step; nothing on the page changes.
9. **Doors.** Every op is a wire mutation, so it reaches the editor's typed commands
   (`core.<op>`), the plug-in SDK (`host.objects.invoke`, `host.document.mutate`), `editor.*`
   (`editor.batch`, `editor.mutate`), the CLI (`paged invoke <doc> <op>`) and MCP (`run_script`).
   Named script functions: `paged.replaceFont`, `paged.setBookmarkDestination`,
   `paged.createArticle`, `paged.renameArticle`, `paged.deleteArticle`, `paged.addArticleMember`,
   `paged.removeArticleMember`, `paged.moveArticleMember`, `paged.anchorFrame`,
   `paged.setStyleExportTag`; `paged.insertHyperlink` takes `anchorId` and `paged.editHyperlink`
   `anchor`. The lookups ride `paged.lookup`, `paged read lookup`, `host.document.lookup` and the
   client's `lookup`; the undo entries and font faces ride the replies they extend. The editor's
   automation gains `editor.lookup` and `editor.pageDeleteConsequences`, so ADR 1390's reads reach
   `editor.*` as well.

## Consequences

- Protocol 92 grows before its release; no bump. New mutations, lookup kinds and reply fields
  are additive: an older reader ignores the fields, an older worker refuses the kinds.
- A character style's export tags and a paragraph style's PDF tag are not written back to IDML
  yet (the export never wrote the paragraph's either); a `.paged` keeps them.
- Anchoring keeps a frame's size but not its rotation; an anchored group is not made from a page
  group.
- A list's printed label is counted over every paragraph of the stories before it; the build
  stops counting at a story's overset text, so a list continued past an overset story can read
  higher than the page shows.
- Not in this ADR: a page diff between two versions of a document (the Library's Compare and the
  variants' previews with differences), which needs a second document's layout beside the first
  on every door; its own change.
