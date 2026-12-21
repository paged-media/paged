# ADR 1011 — A page has a place on the canvas (artboards)

- **Status:** Accepted 2026-10-25; amendment 1 2026-11-13 (a marquee is a rectangle on the canvas); amendment 2 2026-12-19 (the pages of a spread sit side by side); amendment 3 2026-12-21 (across the spreads: a drag moves an item to another, a guide of the spread, the CPU lane's spine).
- **Scope:** protocol v77 (one new Mutation kind, rides v77 — see Consequences).
  `paged-model` (`Page::canvas_origin`, `canvas_layout`, `CANVAS_PAGE_GAP_PT`);
  `paged-mutate` (`PropertyPath::PageCanvasOrigin`, the copy of a placed page in
  `apply/duplicate_page.rs`); `paged-wire` (`Mutation::PlacePage`); `paged-renderer`
  (`BuiltPage::canvas_origin`); `paged-canvas` (the handle, the pages collection, the
  reply grid, the IDML loss); `paged-canvas-wasm` and `paged-sdk` (the presenters);
  `paged-script` (`paged.placePage`); `paged-introspect` (`pageCanvasOrigin`). Gap D-45.

## Context

Every presenter stacked the pages down the canvas with a hard-coded 24 pt gap: the
editor canvas's GPU pass (`paged-canvas-wasm` `present_frame`), the viewer session
(`paged-sdk` `page_layout` / `present`) and every editor surface that maps a pointer to a
page (`layoutPages`, mirrored in the shell). The model stores IDML's own placement
(`Page::item_transform` inside its spread, `Spread::item_transform` on the pasteboard),
but each page is built as its own display list in page coordinates, and InDesign's
spreads are constrained anyway: the pages of a spread sit side by side and the spreads
stack. Illustrator-style artboards — boards anywhere on the canvas, moved, resized and
exported one by one — had nowhere to live.

## Decision

**A page has a canvas origin.** `Page::canvas_origin: Option<[f32; 2]>` is the page's
top-left on the canvas in document points. It is NATIVE: IDML import leaves it `None`,
the `.paged` model part stores it only when set (`skip_serializing_if`), so a document
nobody arranged is byte- and hash-identical to before and no `PGM_FORMAT_VERSION` step is
needed.

**The default slot.** `paged_model::canvas_layout` resolves every page: a placed page
sits at its origin; an unplaced one at `x = 0`, `y =` the heights of the pages before it
plus one `CANVAS_PAGE_GAP_PT` (24) each — the stack every presenter drew. The slot does
not depend on where other pages were placed, so placing one page never moves another,
and an imported document looks exactly as it did.

**The build carries it.** `BuiltPage::canvas_origin` is resolved once per build
(`build_engine`, generated pages included). Display lists stay page-relative; the
presenters place each page at its origin: the canvas GPU pass (its visibility cull and
per-page transform), `pageInfo` (`[id, w, h, x, y]`, the CPU lane), the viewer session's
`PageRect.xPt`/`yPt` and its `present`.

**Placing is a mutation.** `placePage { page, originPt? }` lowers to
`set(page, page.canvasOrigin)` (`Value::Lengths([x, y])`, `[]` = the default slot; a
non-finite or malformed value is refused). One undo step; a `batch` of them (rearranging
every board) is one too. It is a page-structure change: `mutationApplied`,
`undoApplied` and `redoApplied` carry `pageOriginsPt` beside `pageSizesPt`, the
`DocumentHandle` carries `pageOriginsPt`, and the pages collection carries
`canvasOriginPt`, `canvasPlaced` and `boundsPt` (the page's own `GeometricBounds`, so a
host resizing from any edge writes the edges it means). The page ORDER stays
`movePage`'s; a board is resized with `resizePage` (its content keeps its coordinates)
plus a `placePage` that moves its top-left by the same amount, so the content stays where
it is on the canvas. A placed page's `duplicatePage` copy lands one gap to its right.

**IDML has no free placement.** The export keeps the spreads and the page order as they
are — a board alone in its spread stays its own spread, pages sharing a spread stay
adjacent — and the measured loss list (`export_losses.rs`) names every placed page:
"IDML has no free page placement … opens in its default slot". InDesign stacks the
spreads; re-imported, the pages take their default slots.

**Editor.** The Artboard tool (`shift+o`, the one free key) selects, moves (snapping to
the other boards' edges, centres and default-gap neighbours), Alt-drag duplicates
(`duplicatePage` with the copy's `placePage` amended into the same step, ADR 1004),
resizes from eight handles and nudges; the Artboards panel lists, renames (page metadata
`x-paged:paged.artboard`, which travels with the page and through IDML as a Label),
reorders, deletes, sets size presets and orientation, rearranges every board into a grid,
and exports each board as a PNG or PDF named after it. Every editor surface that mapped a
point to a page reads the origins (`layoutPages(sizes, origins)`).

## Alternatives considered

- **Spread placement** (the spread's `ItemTransform` translation): InDesign ignores it
  for layout and every page of a spread would move together; a board is a page.
- **Materialising every origin on the first move**: it would make an unrelated insert or
  delete restack nothing, but every arranged document would store every page's origin and
  a newly inserted page would land on top of a moved one at the old stack's end anyway.
  The independent default slot keeps unplaced pages exactly where they always were.
- **A native artboard name field**: the page Label already round-trips through `.paged`,
  IDML and duplicate, and needs no wire or format change.

## Consequences

- Objects spanning pages keep working: each page draws its part of them, in spread space,
  wherever the page is placed.
- The protocol step was taken from a v76 base while another unpublished v77 was being
  integrated; `placePage` rides that v77 (governance rule 4) and the merge reconciles the
  number.
- A placed document opened by an older editor shows its pages stacked (the extra fields
  are additive and ignored).

## Amendment 1 (2026-11-13): a marquee is a rectangle on the canvas

Protocol 79; editor ADR 1201, decision D-01; task EN2: `UXI-SEL-008`, `UXI-SEL-009`,
`UXI-HIT-004`.

`RequestMarqueeHits` took a page-local rectangle and tested it against the items of that page's
spread only, in spread space; the editor clamped it to the page, so a marquee could neither start
on the pasteboard nor reach another page.

- **The rectangle is on the canvas**, measured from `pageId` and not clamped. Every page sees it
  through its own place: an item is tested against the part of the rectangle that covers a page
  drawing it (every page it overlaps; for an item on the pasteboard, the nearest page of its
  spread — the renderer's routing), in that spread's space. A marquee takes what the user sees
  under it, on any page and on the pasteboard, across spreads.
- **Mode.** `mode: intersect` (the default: what it touches, as before) or `contain` (what lies
  wholly inside it). The editor chooses by the drag's direction (task IC6).
- **Scope.** Absent, the answer is the leaves, as before. `{ kind: "document" }` answers as a
  click at the top level does: each leaf as its outermost group. `{ kind: "group", id }` answers
  inside an entered group: only its members, each as the child of `id` that holds it. In
  `contain` mode a group is taken when every member the marquee may take lies inside.
- The gates are a click's: a hidden or locked layer, and what the session may not select, are
  never taken (`UXI-SEL-009`).

## Amendment 2 (2026-12-19): the pages of a spread sit side by side

Protocol 93 (no new message; `pageInfo` answers four more numbers); editor ADR 263, amendment 2
(the rulers) and ADR 257 (the fits); Direct Layout, track SP. The default slot above drew one page
under the other, so a facing document never showed a spread: a picture across the spine came in two
halves one above the other, and "Fit spread" framed a column.

**The default slot is the page's place in its spread.** `paged_model::canvas_layout` stays the one
function that decides where a page lies; every reader (the GPU and CPU lanes, `pageInfo`, the
handle and the replies, the pages collection, scripts, the CLI and MCP server, hit testing,
marquees and snapping) takes what it says. What it says now:

- Spreads stack down the canvas with `CANVAS_PAGE_GAP_PT` between them. The pages of a spread touch
  side by side, their tops where the file has them (equal in almost every file).
- **Facing** (`DocumentPreference@FacingPages`; a file that does not say faces when it has a spread
  of several pages): the spine is the canvas's `x = 0`. Page 1 stands to its right, pages 2 and 3
  meet at it, a left page alone at the end stands to its left.
- **Not facing:** a spread starts at `x = 0`, whatever its place on InDesign's pasteboard. A document
  of one-page spreads has exactly the slots it always had (a test compares the two layouts).
- **The file's placement wins** where it has one that keeps the pages apart: an object across the
  spine is drawn by each page from spread space, so the pages have to lie where that space puts
  them. A spread without one (a native document, a slide) sets its pages in their order; a
  right-to-left binding mirrors the pair. Pages a document grows by composition take the side their
  template page has.
- **Placing a page moves no other.** A placed page leaves its slot empty; its neighbour keeps its own.

**Where two pages touch there is one sheet.** `PageJoins` names the stretch of a page's left and
right edge another page of its spread runs along. There the page has no edge line and no shadow, and
it draws at most `JOIN_OVERLAP_PT` past the edge, cut at the edge by the page drawn over it. Without
the cut, artwork bled over the spine by one page would lie on the other; without the overlap, two
antialiased edges at a fractional zoom would let the pasteboard through as a hairline.

- The GPU lane clips each page's scene to that shape. The CPU lane sets the meeting edge on a whole
  device pixel and runs the lower page's paper one pixel under the upper one; in a turned view it
  has no whole pixel to meet on and may show the hairline a turned page edge always had there.
- Pages of unequal height keep an edge line where nothing stands beside them.
- Exports, thumbnails, tiles of one page and the fidelity renders are per page and have no joins:
  they are unchanged.

**The viewer asks for it.** `@paged-media/viewer` and `paged-sdk`'s `page_layout` keep one page under
the other as their default, since hosts scroll by it. A host that wants spreads asks for the layout
`"spreads"` (`setPageArrangement(true)` on the session); both end in the same function with
`PageArrangement`.

**A snap meets the page the item is on.** The pages of every spread share one space, so a place alone
does not name a page. A snap now looks at the pages of the item's own spread that the item meets at
its moved place: an item dragged over the spine snaps to the facing page's edges, margins, guides and
items, and never to another spread's. An item that hangs off the page snaps to that page's lines while
any of it lies on the page, as InDesign's smart guides do (before, one whose centre was off every page
snapped to nothing). A drag from one spread to another stays what it was, an item of its own spread.

**Guides at the IDML boundary.** With the pages side by side a guide's count matters. InDesign counts
the `Location` of a vertical guide from the left edge of the SPREAD and `PageIndex` from the spine
(-1 left of it, 1 right of it), with the `<Guide>` inside its `<Page>`; the importer read both as if
they were the page's, so a guide of a right-hand page lay a page width too far right. The model keeps
the page and the place on it; `idml_import::ruler_guide` translates on the way in and out, and a guide
that did not move keeps its bytes. A guide an older Paged wrote (its `Self` is `Guide/…`) is still
read as that version counted. Guides for a whole spread (`FitToPage="false"`) are drawn on the page
they stand in, as before: the model has no guide of a spread.

### Considered

- **Deciding the spreads in the editor.** The engine draws, hits and snaps by the origins; two owners
  would have to agree to a fraction of a point at every edit.
- **A gap or a line at the spine.** It would cut every picture across it, and the reference has none.
- **One layout for the viewer too.** A published default is a contract; a page column is also what a
  reader on a narrow screen wants.

## Amendment 3 (2026-12-21): across the spreads

Direct Layout, track SP, the ends amendment 2 left open; editor ADR 263, amendment 3. No new message
and no new protocol: `insertGuide` takes an optional `spread`, the guide summaries report it, and
`screenExtent` takes an optional tile width.

**A drag onto another spread moves the item there.** Amendment 2 kept a dragged item on its own
spread. Now a drag (or an Alt-drag copy) let go over a page of another spread, or nearest one when it
is let go on the pasteboard, hands the item to that spread: `CanvasModel::drop_target` names the page
under the pointer, and the commit moves the item by the drag plus the difference of the two pages'
places, then re-parents it with `MoveNode` at the top of the new spread's order. It is one undo step,
and the item stays where it was let go. Across the spine of one spread nothing changes, and a page
turned by its own transform keeps the old behaviour.

- `MoveNode` of a group, or of an item that holds others (pasted-in content, an opacity mask), moves
  the whole unit with its members (`apply::move_group`); its inverse restores the spreads it touched
  exactly. A group member, a pasted-in item or a mask alone is refused, as `Duplicate` refuses them.
- One undo puts an item back exactly: a lone item's inverse now restores its place in the order too.
- A selection moves when all of it is on one spread and every held item's holder moves with it. A
  threaded frame keeps its thread, whose links name frames and stories, not spreads.

**A guide of the spread.** `RulerGuide.spread` marks a guide of the whole spread: InDesign's
`FitToPage="false"`, read and written back, or one made with `insertGuide { spread: true }` (the
editor's Cmd-drag from a ruler, `paged.insertGuide(…, true)` in a script). It keeps a home page and a
place on it, as every guide does; `RulerGuide::on_pages` gives its place on each page of the spread,
so a snap meets it on both pages. The editor draws it across the spread and out onto the pasteboard.
Amendment 2's "drawn on the page they stand in" holds for page guides only.

**The CPU lane meets at the spine without a seam.** The page drawn over its neighbour used to lay its
paper and then its tile, each antialiased against the page under it at a spine that seldom falls on a
pixel edge. That let the page under show through as a 1 px blur, and the whole-pixel snap meant
against it had no pixel to snap to in a turned view. Now the engine cuts that page's tile at the trim
on its joined side, on the tile's own pixel grid counted from the trim (`paged_gpu::screen::tile_extent`,
which `screenExtent(page, width)` reports). The worker lays the paper under the tile into one bitmap
and draws it whole, so the spine is antialiased once, level or turned, and there is no snap. The page
under still runs its paper one device pixel on. The worker also took the page before in the document
for the neighbour, so the first page of a spread below a single page counted as "over" too and
neither page ran on under the other; it now takes the page that touches it. The GPU lane is
unchanged. Measured on the CPU lane (a black frame across the spine of a facing A4 spread, the
largest stray of the 9 device pixels across the spine from black on it and from white on the paper
below it, 0 to 255): level, at four zooms each panned off the pixel grid, 0 before and after; turned
15°, 30° and 45°, 44, 59 and 65 before, 0, 0 and 1 after.

Tests: `paged-mutate` `tests/it/move_to_spread.rs`; `paged-canvas` `tests/it/drag_to_spread.rs` and
`spread_guides.rs`; `paged-model` `tests/it/guides_on_pages.rs`; `idml-export` `guide_roundtrip.rs`;
`paged-gpu`'s screen tests;
the editor's `test/unit/worker-render-extent.test.ts` and
`tests/e2e/direct-layout/across-spreads.spec.ts`, which also measures the spine.
