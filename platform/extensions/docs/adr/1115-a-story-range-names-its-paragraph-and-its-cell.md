# ADR 1115 — A story range names its paragraph and its cell; its content counts story characters

- **Status:** Accepted 2026-12-18.
- **Scope:** `packages/plugin-api/src/object-model.ts` (`ParsedAddress`'s `storyRange`:
  `cell?`, `paragraph?`); `packages/plugin-sdk/src/object-address.ts` (`parseAddress`,
  `formatAddress`, `toElementId`, `fromElementId`), `text-selection.ts` (`storyRangeText`,
  `storyRangeContentSpan`, internal) and `core-objects-v70.ts` (the `content` read and write of
  the pre-71 table). In the editor: the shell's object-model target of the text selection
  (`catalog/object-model.tsx`), the action recorder (`actions/actions-context.tsx`) and the
  generated `paged.*` script of an action (`actions/actions-door.ts`, editor ADR 1240).
  plugin-sdk and plugin-api move to 0.74.3-canary.169, `API_VERSION` to 0.2.613. Follows engine
  ADRs 131 (one address grammar), 1098 (a cell's text takes direct properties) and 1390 (a story
  range counts story characters).

## Context

Two offset spaces meet at a text selection. The editor's selection counts content offsets: UTF-8
bytes, one per paragraph break. A story range counts story characters with no break (engine ADR
1390). The engine's grammar has two parts the object model's did not: a caret's paragraph
(`#<paragraph>`), so a caret at a paragraph's end names that paragraph and not the next one,
whose first character it also is; and a table cell (`@<table>/<row>,<col>`), so a cell's own
text is addressed. Without them the editor gave a cell selection no object-model target and
wrote a caret at a paragraph's end to the next paragraph.

Three more places counted the wrong space. The pre-71 table read a range's `content` by slicing
the story's text joined with "\n" at character offsets, so each paragraph break shifted the
read by one; its write passed characters to `deleteRange` and `insertText`, which count content
offsets. And an action's generated script built its text selection's story range from
`paged.contentSelection()`, whose offsets are content offsets.

## Decision

1. **A paragraph part.** `storyRange:<story>@<n>..<n>#<paragraph>`: a caret names the paragraph
   it stands in. `parseAddress` takes `#` followed by an unsigned integer and refuses anything
   else after `#`; `formatAddress` writes it whenever it is there; the engine reads it for a
   caret only.
2. **A cell part.** `storyRange:<story>@<table>/<row>,<col>@<start>..<end>`: the range counts
   the cell's own text. The table id escapes `@` and `/` as the story id escapes `@`.
   `toElementId` and `fromElementId` carry both parts (`cell` as the wire's `TextCellAddr`,
   `paragraph`). Additive: an address without them reads and writes as before.
3. **The editor's target.** A content-scope schema field and the action recorder target the
   text selection's story range with both parts: a cell selection is a target, a caret at a
   paragraph's end writes its own paragraph.
4. **Pre-71 `content` counts what the engine counts.** The read answers the engine's
   `story_text`: the characters `[start, end)`, a "\n" wherever the range crosses into the next
   paragraph. The write reads the story and sends `deleteRange` and `insertText` over the
   engine's `content_span_in`: a caret with a paragraph stands in it. A cell range's `content`
   is refused as `unmapped` (decision 6).
5. **Scripts convert beside `paged.contentSelection()`.** It keeps answering content offsets: it
   is the engine's script function, the selection as the editor holds it. The generated script
   converts next to it, in the script: it reads `paged.get("story:<id>", "content")`, whose "\n"
   between paragraphs lays the content offsets out byte for byte, and counts the characters and
   the breaks before each offset. The text selection a script hands on is a story range in story
   characters, a caret's with `#<paragraph>`, the same address the engine and the bindings use.
   A cell selection keeps its offsets, in the cell form.
6. **The gap (engine track EN-3): no read gives a table cell's own text.** `StoryContent`
   (`paged-canvas` `channel.rs`, the answer to `RequestStoryContent { story_id }`) carries the
   story body's paragraphs only, and no request reads a cell's paragraphs. Core's `content` path
   reads and writes a story range with `cell: None` only (`virtual_set.rs`: the `content` read
   and `resolve_content`). So a cell selection's content offsets cannot be turned into the cell's
   characters: the editor and scripts pass them as they are, exact for a cell's first paragraph
   of ASCII text only, and the pre-71 table refuses a cell's `content`. It closes with a `cell`
   on `RequestStoryContent` answering the cell's paragraphs, or `content` on a cell range.
