# ADR 1213 — Page lenses and semantic zoom

- **Status:** Accepted 2026-11-13. Amended 2026-12-18: one Pages module; the headings go by their
  anchors; the document map is one host for its views, see [ADR 1248](1248-direct-layout-decisions.md).
- **Scope:** `apps/canvas/src/panels/cockpit/document-map-panel.tsx` and `page-lenses.tsx` (the
  lenses and the search), `panels/layer-objects.tsx` (the object tree, with names, shared with the
  Layers lens); `packages/shell/src/state/semantic-zoom.ts` (the tiers), `state/editing-aids.ts`
  and `overlays/overlay-host.tsx` (the overlay rule gains the tier), `overlays/page-decorations.tsx`
  (page names placed and translated), `overlays/selection-chrome.tsx`,
  `cockpit/canvas-frame/Rulers.tsx` and `ruler-marks.ts` (minor ticks).
- **Implements:** the redesign strategy's §4.3 (navigation lenses) and §4.4 (semantic zoom); the
  interaction contract's UXI-CAM-016 and UXI-CAM-017
  ([ADR 1200](1200-the-interaction-contract-is-adopted.md)). Amends
  [ADR 263](263-ruler-labels-thin-as-you-zoom-out.md). Closes UX audit F-57.

## Context

The Design mode's left panel, the document map, listed spreads with thumbnails, the sections as
chips and a search over spread names and page ranges. Finding a heading, a story, a named object
or the page an overset story ends on meant other panels, each with its own way of moving the
camera (or none: the Layers panel selects without showing). The canvas drew the same overlays at
every zoom: at 8 % a selected 72 pt frame was buried under its eight handles and its ports, and
the "page N" captions, drawn under each page, sat on the next page's content once the 24 pt gap
between stacked pages was 2 px on screen (F-57). Zoomed in to place something exactly, the rulers
showed only their labelled marks.

## Decision

**Lenses.** The document map has five lenses on one tab strip (roving arrows) and one search
field over all of them:

- **Pages** — the spreads and their pages, as before; the search also matches page names
  (folios).
- **Structure** — the sections (to their first page), the headings the resolver numbered
  (indented by level, to their page), the bookmarks with a page destination, and the stories
  (to their first frame, selected; an overset story marked).
- **Layers** — each layer (its colour, hidden and locked states) with its page items, a group's
  members indented, by the name the user gave them (Object options ▸ Name) or else their kind and
  id; a click selects the item and brings its page into view. The object tree is the Layers
  panel's (`useObjectTree`, now exported and reading `itemName`).
- **Issues** — one row per page with problems: missing links and images under 150 effective ppi
  (by their host frames), overset stories (by their last frame) and the last preflight's findings
  with a page; a click selects the problem's page items and shows their page (a page with only
  preflight findings is fitted). Missing fonts, which belong to no page, are one Document row; a
  preflight that has not run says so. This is the data DF7's issue markers will draw on the
  canvas.
- **Data** — shown only while the document has a data binding: the records its placements show,
  one row each; a click selects the page items the record landed in.

Every jump is an explicit navigation: it records the place it leaves for Back
([ADR 1211](1211-navigation-history-and-one-current-page.md)); a click never changes the
document. A lens reads only while it is shown.

**Semantic zoom.** Three tiers by the camera's scale (`semantic-zoom.ts`): **overview** below
15 % (a 72 pt frame is then under 11 CSS px, smaller than its handles), **page** up to 400 %,
**detail** from 400 %. In an overview the overlay host does not draw the resize and rotate
handles, the threading ports, the live-shape widgets, the content grabber or path points; the
selection's outline, the markers and the page names stay, at their screen size. In detail the
rulers draw minor ticks between their labelled marks (a tenth, a fifth or a quarter of the step
for steps of 1, 5 and 2, no closer than 4 px). The baseline grid is not drawn once its lines would
be closer than 3 px (ADR 1212). The tiers change what the overlays and the rulers draw, never the
selection, the tool or the document, and never the result of a click: a click in an overview
selects as it does at any zoom.

**Page names stay off the pages.** A page's caption ("Page 3", translated) sits under the page
while there are 18 px of pasteboard below it, else beside its top-left corner, outside the page,
so at no zoom does it cover the next page's content (F-57). Its anchor (`data-caption-place`) says
which. Where a facing page touches its left side (since 2026-12-19) the caption goes to its right
side; a page between two others has none at that zoom.

## Consequences

- `apps/canvas/tests/e2e/page-lenses.spec.ts`: the Layers lens finds an object by the search,
  selects it and Back returns the view with the selection kept; Structure selects a story's
  frame; Issues lists the page with the overset story and selects its frame; the history and the
  document unchanged; zoomed to 8 % the handles go and the outline and the side-placed page names
  stay, at 800 % the rulers have minor ticks, and the selection and the tool are as they were. The
  lenses' helpers (search, headings, link problems, issues by page, records) in
  `apps/canvas/test/unit/page-lenses.test.ts`; the tiers and the overlay rule in
  `packages/shell/test/state/semantic-zoom.test.ts`; the minor ticks in
  `test/chrome/rulers.test.ts`.
- F-57 closes (its ruler half closed with ADR 263).
- Not taken: a heading's exact place on its page (the resolver gives its page only), the stories'
  names (a story has none; rows read "Story n"), unplaced data records (nowhere to go), and a
  zoom-dependent hit test.

## Amendment (2026-11-14): a document names its pages

The lenses, the document map's rows and search, and the captions beside the pages say the noun the
open document declares for its pages (extensions ADR 1111): in a deck "Slides" (the Pages lens),
"Slide 1" (no "Cover"), "Slides 2–3", "Search slides", "Slide 4" in the Structure and Issues
lenses, "Slide 3" beside a slide on the canvas. A document without a declared noun reads as
before.

The Pages module says it too (2026-12-19): its tiles, rows, verbs and search read "Slide 4", "Go to
slide 4", "Delete slide 4…". Its strings come from `usePageStrings` (`panels/pages/module/page-words.ts`),
which fills the word for a page into a message; "spread", "section" and "facing pages" keep their
names.

## Related

- [ADR 263](263-ruler-labels-thin-as-you-zoom-out.md) — amended: minor ticks in detail.
- [ADR 1211](1211-navigation-history-and-one-current-page.md) — the lenses' jumps are recorded.
- [ADR 1248](1248-direct-layout-decisions.md) — Direct Layout; the Pages module (amendment
  2026-12-18).
- [ADR 1212](1212-editing-aids-and-proof-view.md) — the overlay rule the tiers join.

## Amendment (2026-12-18): one Pages module; the Outline is the Structure lens

Direct Layout PN-2 ([ADR 1248](1248-direct-layout-decisions.md)) leaves one surface for the
document's pages. The Pages panel (`paged.pages`) is the Pages module
(`panels/pages/module/`): one page map (pages with their folios, sections, spreads and masters,
read from the engine's collections) with the views Thumbnails, List, Spreads, Artboards and
Variants, and one search that finds a page by its folio ("F–1"), its position ("+6") or a range,
a section by its prefix and a heading by its words. The Page list (`paged.pages-list`) and
Spreads (`paged.spreads`) panels are its List and Spreads views; the Outline panel
(`paged.outline`) is this map's Structure lens, which already lists the headings. The three ids
are deprecated aliases (`deprecated-ids.json`): a saved layout opens the survivor, and a search
for the old names finds it (`PanelContribution.aliases`, carried by the show command's keywords).
The canvas filmstrip shares the page selection and the viewed spread with the module; in Direct
Layout the left dock's Pages group shows the module, and the canvas shows no filmstrip.

## Amendment (2026-12-18): the headings go by their anchors (ADR 1248)

The Direct Layout brief's 22.14. The Structure lens's headings show their level (indent,
`data-heading-level` and the accessible name "Level 2 heading In the studio, in Printmaking,
page 24"), their title and the folio of their page ("p. 24", the page's printed name). A search
keeps a repeated title's section: the row sits under its section's row, named with it (the
headings tree of the next amendment). A heading goes by
its anchor, not by the page it was listed on: a click looks the anchor up in the resolution of
that moment, fits the page it is on now and puts the caret at the start of its paragraph, so a
page inserted before it moves the destination with it; the row gone to is marked
(`aria-current`). Without headings the lens says how a paragraph becomes one (a paragraph style
whose name says Heading or Title, the number at its end the level). Claimed by DL-22.14 in
`test/panels/headings-lens.dom.test.tsx`.

## Amendment (2026-12-18): the document map is one host for its views (ADR 1248)

The Direct Layout brief's 15.04. The map's views are Pages, Structure, Stories, Layers, Issues
and, with a binding, Data, over one search; with a search, the other views are offered under
it ("Search in Pages · Stories · …"), and a click runs the same search there.

- **Stories and Layers are the panels' own views, hosted.** The Stories view is the Stories
  panel's (`StoriesView`) and the Layers view the Layers panel's one tree of layers and their
  objects (`LayersView`), each taking the map's search as its own (no second field). The
  map's separate rendering of the layers is gone. Two Layers views can be mounted at once
  (the dock's and the map's): the layer commands are registered while any is, and act
  through the one last used, so a delete that asks asks where it was chosen.
- **Structure's headings are a tree of their top level.** A top-level heading opens and
  closes what is under it, in a search too (what the reader closed stays closed; the branch
  row stays as the place a match is under). An overset story sits under the last heading on
  or before its first page, with its overset words and last frame ("23 words overset · Last
  frame p. 9"); a click selects that frame and opens the story in the Stories view on its
  detail.
- **Back returns as it was.** The map holds the Structure view's closed branches and current
  heading; a reveal remembers the view it left, its search and its scroll, and the detail's
  Back ("‹ Structure") returns to all of them, the focus on the story's row. The scroll and
  the focus are set again as the view's rows arrive (`map-return.ts`). A view chosen by hand
  drops the way back.
- **A problem shows where it is.** An overset story is on the row of the page its text runs
  out on (the publication issues of ADR 1223); a missing font, or an overset story with no
  page, is on no row: the publication summary, one line at the foot that opens ("Publication
  summary · 2 issues"), holds it ("Location unknown"). The "doc-level" seam chips are gone. A
  row names its master only where it differs from the master most pages show ("B master"),
  and the margins are no longer repeated on every row.

The Document map: Headings and Objects commands (MN-3) open the map on Structure and Layers.
Claimed by DL-15.04 in `test/panels/document-map-host.dom.test.tsx`.

## Amendment 2026-12-19: the rulers always have minor ticks

The brief's rulers have ticks between their labels at every zoom, so the fifths and quarters of a
step are drawn in every tier where they stay 3 px apart. What the detail tier adds is the tenths
(`data-ruler-minor="fine"`). The corner between the rulers names the unit, and the vertical ruler's
labels are turned.

## Amendment 2026-12-23: a page's name is nearer its page than the next one

At 81 % the 24 pt between two stacked spreads are 19.4 px, over the 18 px the decision asked for,
so the captions went under their pages: their baseline 14 px down, their type from about 6 px to
17 px, 2 px from the next spread. The caption over pages 6–7 then read "Page 4 · Page 5", the
names of the spread above. A caption under its page hangs from it now: its baseline 11 px down
(`CAPTION_BASELINE_PX`), its type from about 3 px to 14 px, and it goes there only while 22 px
of pasteboard are free below the page (`CAPTION_ROOM_PX`), which leaves the next page 8 px clear
of it, more than twice its distance from its own page. With less room it goes beside its page's
top, as before. At 100 % (24 px) it is under the page; at 81 % and 89 % it is beside it.
Evidence: `packages/shell/test/state/semantic-zoom.test.ts` ("a caption under its page is
nearer that page than the next one").
