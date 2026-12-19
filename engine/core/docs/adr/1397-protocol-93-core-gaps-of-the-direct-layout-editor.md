# ADR 1397 — Protocol 93: core gaps of the Direct Layout editor

- **Status:** Accepted 2026-12-18.
- **Scope:** `paged-model` (a group's text wrap, the bounds of a group), `paged-mutate` (a spread
  copied whole, the text defaults' leading and columns, a group's wrap, `characterFillTint`),
  `paged-wire` (the mutations), `paged-renderer` (the wrap a group makes, a master's items on
  the page that shows them, the session's hidden text), `paged-canvas` (the lowerings, the
  view flag, the reads, the lookup, the links), `paged-script` (the `paged.*` functions),
  `paged-cli` (`read story-content --cell`), `paged-introspect` (the catalog). Bumps the
  protocol to 93.

## Context

The Direct Layout editor's tracks wrote down what each study needed of the engine and did
not find. Each gap left a control out, or made the editor work something out from partial
reads:

- No operation took a picture out of a frame and kept the frame (Remove picture, 08.14).
- `fitFrame` was a script function that read the scene, so a batch could not place a picture
  and fit it in one undo step; and a frame set to auto-fit kept its picture as it was when
  the frame was resized.
- The text defaults (ADR 1389) had no leading and no column count, so a new text frame could
  not start in two columns or at a set leading.
- Show hidden text was only the document preference, an undoable write saved with the
  document: a view toggle that put a step in the history and changed the file (Word editing,
  09.60).
- A group had no text wrap of its own: the wrap paths answered for frames only, so Text wrap
  showed nothing with a group selected (08.04).
- A table cell's text could not be read as a story's content, and a range inside a cell could
  not be read or written as `content`.
- The Links list and `placedAssetBytes` did not see a master's pictures, and nothing said
  which master items a page shows, so an editor could not tell a page's own item from one it
  inherits (11.22).
- A spread could be copied only a page at a time (11.12, Duplicate spread).
- `effectivePpi` came only from the import's link metadata: a picture placed or replaced in
  the session read as unknown.
- A text frame's text paint could be set only through a range of its story, and a character's
  fill tint was not readable.

## Decision

1. **Remove picture.** `removePicture { elementId }` empties a graphic frame (a rectangle,
   oval or polygon, or a picture anchored in text) of its picture: the link, the bytes, the
   image element and the picture's transform go, and the frame keeps its box, path, paint and
   text wrap. It lowers when it applies to the relink operation without a source, so its undo
   brings the picture back as it was, crop included. A frame that shows no picture refuses
   it.
2. **Fit as a mutation.** `fitFrame { elementId, fit }` is a wire mutation that lowers, when
   it applies, to the fit `paged.fitFrame` computes (ADR 1341): in a batch it fits the picture
   a step before it placed, so place and fit are one undo step. `paged.fitFrame` applies it.
   A rectangle set to auto-fit (`frameAutoFit`) refits its picture by its fitting
   (`frameFittingType`) whenever its box is set — a resize by handles, a field, a script — in
   the same step as the resize; a frame without a fitting or without a picture of known size
   keeps its picture as it is. The refit is the author's own fitting, so it needs no grant of
   its own: the session's policy is checked on the resize as asked, and a session granted
   `item.resize` without `image.crop` resizes the frame, by the operation or a drag. A crop
   such a session asks for itself is refused, in the same batch too.
3. **Text defaults.** `setTextDefaults` takes `leading` (points) and `textColumnCount`; a new
   text frame takes the column count (more than one) and its story's first run the leading.
   `DocumentMeta.textDefaults` reports both.
4. **Hidden text as a view.** `setHiddenTextView { show }` shows or hides hidden text for this
   session; `show` absent returns to the document's preference (`documentShowHiddenText`). The
   layout honours the session's view over the preference (`PipelineOptions.showHiddenText`).
   It is view state, as the proof setup is: no undo step, nothing in the saved document, and
   `ViewSettings.showHiddenText` carries it (a `setViewSettings` without it keeps it). The
   `doc` path `hiddenTextShown` reads the view (else the preference) and writes it through
   this mutation.
5. **A group's text wrap.** A group keeps a text wrap of its own (`Group.text_wrap`, written
   and read by the `frameTextWrap*` paths on the group's address, in its inspector rows and in
   the `wrapContour` lookup). The text around it wraps around the union of its members'
   bounds, each through its transform and a clipping member's box only; the members keep
   their own wraps.
6. **A cell's content.** `RequestStoryContent { storyId, cell? }` reads a table cell's
   paragraphs (`cell: { tableId, row, col }`), and `paged read story-content --cell` does from
   the CLI. A story range inside a cell (`storyRange:<story>@<table>/<row>,<col>@<s>..<e>`)
   reads and writes `content`.
7. **Masters.** The Links list names a master's pictures too, with `LinkSummary.master`, and
   `placedAssetBytes` finds a picture on a master. The lookup `masterItems { pageId }` answers
   the master items a page shows: each item's address (`master:<id> > rectangle:<id>`), its
   master, its bounds on the page and whether the page overrides it. A master item belongs to
   the page of a multi-page master whose box holds its centre, else the one it overlaps most;
   the renderer draws it by the same rule, so the lookup and the page agree.
8. **Duplicate spread.** `duplicateSpread { spread }` (a spread's id, or one of its pages')
   copies the whole spread, every page with its items, stories and hyperlinks, right after
   itself, in one undo step. A spread whose story has a table is refused, as `duplicatePage`
   refuses it.
9. **Effective resolution.** A picture with no link metadata has its `effectivePpi` worked out
   from its pixel size and its placed size (72 over the points one source pixel covers), so a
   picture placed or replaced in the session reads its resolution.
10. **Frame text paint and tint.** `frameTextFillColor` and `frameTextFillTint` are paths of a
    text frame: they read and write the fill of all the frame's text (the story range the frame
    shows), the frame's own paint untouched. `characterFillTint` (0–100) is a readable and
    writable path of a text range.
11. **Doors.** Every new op is a wire mutation, so it reaches the editor's typed commands, the
    plug-in SDK (`host.document.mutate`), `editor.*` (`editor.mutate`, `editor.batch`), the
    CLI (`paged invoke <doc> <op>`) and MCP (`run_script`). Named script functions:
    `paged.removePicture`, `paged.setHiddenTextView`, `paged.duplicateSpread`;
    `paged.fitFrame` and `paged.setTextDefaults` take the new forms. The lookup rides
    `paged.lookup`, `paged read lookup`, `host.document.lookup`, `editor.lookup` and the
    client's `lookup`; the new paths ride `paged.get`/`paged.set` and the object model.

## Consequences

- Protocol 93: new mutations an older worker cannot apply. Reply fields and the lookup kind are
  additive.
- A group's wrap goes around a box (the union of its members), not a contour. It is not read
  from or written to IDML yet (a group's `TextWrapPreference`); a `.paged` keeps it.
- An auto-fit refit applies to rectangles; ADR 1398, which gives ovals and polygons a fitting
  rule, refits them too.
- `duplicateSpread` refuses a spread whose text holds a table, as `duplicatePage` does.
- The session's hidden-text view is not saved; reloading a document returns to its
  preference.
