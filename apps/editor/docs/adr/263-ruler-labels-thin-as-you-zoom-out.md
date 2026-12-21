# ADR 263 — Ruler labels thin as you zoom out

- **Status:** Accepted 2026-10-20; amended 2026-11-13 (ADR 1213) and 2026-12-19 (amendment 2: the
  spread in view, the display unit) and 2026-12-21 (amendment 3: guides of the spread).
- **Scope:** `packages/shell/src/cockpit/canvas-frame/ruler-marks.ts`, `ruler-frame.ts` and
  `Rulers.tsx`; `GuideDragController.tsx`.

## Context

UX audit F-31: at low zoom the ruler numbers overlapped into an unreadable band, and the
leftmost label dropped its minus sign ("300" for −300). The step between labelled marks came
from a fixed list ending at 5,000 and only aimed for 60 px between marks, without regard to how
wide the numbers are. InDesign thins its ruler numbers as you zoom out so they never touch.

## Decision

- The labelled step is the smallest number in the 1-2-5 progression (1, 2, 5, 10, 20, 50, …,
  without an upper end) whose marks leave room for the widest label in view (9 px monospace at
  0.6 em per character) plus a 12 px gap, and are at least 48 px apart.
- A negative label is written with a real minus sign (U+2212).
- A mark whose label would start before the ruler's left edge keeps its tick but shows no
  label, instead of a number cut to its last digits.

## Consequences

- F-31 closes (`packages/shell/test/chrome/rulers.test.ts`, `rulers.dom.test.tsx`,
  `apps/canvas/tests/e2e/ux-audit-open.spec.ts`).
- Minor (unlabelled) ticks between the labelled ones are not drawn yet.

## Amendment 2026-11-13 (ADR 1213)

[ADR 1213](1213-page-lenses-and-semantic-zoom.md): zoomed in to the detail tier (from 400 %) the
rulers draw minor ticks between the labelled marks (a tenth, a fifth or a quarter of the step for
steps of 1, 5 and 2), and the page captions move beside a page when the gap under it is too small
to hold them (the rest of F-57).

## Amendment 2 (2026-12-19): the rulers count from the spread in view, in the display unit

Direct Layout, track SP; engine [ADR 1011](../../../../engine/core/docs/adr/1011-a-page-has-a-place-on-the-canvas.md),
amendment 2 (the pages of a spread sit side by side).

The rulers counted canvas points: on page 7 of a document the vertical ruler read some five
thousand, in points whatever Settings ▸ Units said. They count what a layout is measured by now, as
InDesign's spread rulers do.

- **Zero is the top left corner of the spread in view** (`ruler-frame.ts`, `spreadZeros`). Across,
  the ruler counts from the left edge of the viewed spread (the one the current page is on) over
  both its pages, so the spine of a facing A4 spread reads 210 mm and its right edge 420. Page 1 of
  a facing document counts from its own left edge. Down, the ruler starts again at the top of every
  spread in view, each number true for the page beside it. A page somebody placed away from its
  spread (an artboard) counts as a spread of its own; of two that lie beside each other the viewed
  one's zero holds.
- **The unit is the display unit of Settings ▸ Units** (mm, cm, in, pt, pc, px), named in the
  corner and followed at once when it changes. The labelled steps are round in it: 1-2-5 for points,
  pixels and centimetres; 1, 2, 5, 10, 25, 50, 100, 250 and so on for millimetres, as the design
  draws them; eighths, quarters and halves of an inch, then 1-2-5; points and dozens of picas (a
  part of a pica reads `1p6`). A decimal takes the reader's separator. The
  minor ticks divide the step the same way, at every zoom where 4 px fit between them.
- **An edit context's rulers stay its own** (extensions ADR 340): zero at the picture's corner, in
  its unit. Their page is found at its place on the canvas, which the side-by-side pages needed.
- **A guide lands where the ruler says.** A guide dragged out of a ruler, or moved, goes to the
  nearest place the ruler names at this zoom (whole millimetres, points and pixels, tenths of a
  centimetre, sixteenths of an inch, points of a pica; finer once the ruler draws finer ticks), on
  the page under the pointer: dropped on the right page it is that page's guide, at the reading less
  the spine's. Moved over the spine or onto another spread it changes pages in one undo step. Past
  the edge of the last page it stops at the edge. Create guides and scripts place a guide exactly.
- **What was considered.** Counting from each page (InDesign's other origin) would give the right
  page a zero at the spine and leave a guide across both pages with two readings; it can become a
  choice when somebody asks. A draggable zero point waits for the same.

The decorations that met a neighbour for the first time: a page's caption beside it (zoomed out)
keeps to the outside of the spread (ADR 1213); Proof view shows one sheet, with no bleed and no crop
marks at the spine (ADR 1212); the corners of the spread's bleed are drawn around its outline while
the document has one; the markup balloons of a left page stand on its left (ADR 300).

Tests: `packages/shell/test/chrome/rulers.test.ts` and `spread-rulers.dom.test.tsx`,
`packages/shell/test/state/spread-view.test.ts`, `apps/canvas/tests/e2e/direct-layout/spreads.spec.ts`.

## Amendment 3 (2026-12-21): guides of the spread

Engine ADR 1011, amendment 3. A guide of the spread (InDesign's `FitToPage="false"`) used to be drawn
on its home page only, the same as a page guide.

- **It is drawn across its spread:** over every page and out onto the pasteboard, by half the gap
  between spreads for a vertical guide and by a page's width on each side for a horizontal one. A
  page guide is drawn on its page only. One rule, `guideSpan` in `page-layout.ts`, decides the
  stretch for the ruler guides, the guide overlay and its hit lines, and the drag preview.
- **It is made with Cmd (Ctrl) held,** as in InDesign: a guide dragged out of a ruler with the key
  down when it is let go is a guide of the spread (`insertGuide` with `spread: true`).
- **Moved, it stays one:** it moves along its own spread, held within the spread's pages, and keeps
  its home page; a page guide still changes page or spread where it is let go.

Tests: `apps/canvas/tests/e2e/direct-layout/across-spreads.spec.ts`.
