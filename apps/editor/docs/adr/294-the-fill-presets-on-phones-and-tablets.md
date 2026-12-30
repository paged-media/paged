# ADR 294 — The fill presets on phones and tablets

- **Status:** Accepted 2026-10-24.
- **Scope:** the profile's `compact` and `canvas.preview` (`packages/shell/src/profile/`),
  `packages/shell/src/state/compact.ts`, `cockpit/CockpitLayout.tsx` and `cockpit/TouchZoom.tsx`,
  the header and region buttons; `apps/canvas/src/ui/ViewportCanvas.tsx` and `ui/pinch.ts`
  (touch pan and pinch), `panels/canvas-panel.tsx`, `panels/template/form-panel.tsx`,
  `overlays/template-fields.tsx`; the `template-fill` and `form` presets
  (`apps/canvas/src/profiles/presets.ts`). Follows [ADR 276](276-filling-a-template.md) and
  decision 3 of the composable editor's concept (§12, "Decided on 2026-10-24").

## Context

The person who fills in a template is often on a phone: a business card ordered from a shop,
a postcard sent from a trip. The `template-fill` preset was a desktop layout (a tool rail, the
form as a 320 px column on the right) and the canvas answered a finger as it answers a mouse: a
drag on a field tried to move it and was refused, a drag on the page drew a marquee, and two
fingers did nothing useful. The `form` preset of the concept (§5.4) did not exist. The full and
focused editors are desktop editors and stay so; only the fill shapes are made for touch.

## Decision

**A breakpoint, measured on the editor.** Below 720 CSS px (`COMPACT_MAX_WIDTH_PX`) a fill
shape uses its compact layout. The width is the editor root's, not the window's, so an editor
embedded in a narrow column is narrow. 720 puts every phone on the compact layout and keeps a
tablet in portrait (768) on the desktop one.

**The profile says what compact means.** `EditorProfile.compact` is `form-first`,
`field-sheet` or `null` (the desktop layout at every width), resolved through the preset chain
and shape-checked. A profile without it, the full and focused editors among them, never
changes layout. A host turns it off with `compact: null`.

- `template-fill` is `field-sheet`: the canvas takes the screen, the tool rail gives way, and
  the form region becomes a sheet under the canvas that shows the field selected on the
  canvas, with Done to put it away and All fields to list every field.
- The new `form` preset is `form-first`: the form takes the width, and the preview is folded
  away behind a Show preview toggle above it. On a wide screen the form is a column beside the
  preview. Its canvas is a preview (`canvas.preview`): it pans and zooms and never selects or
  edits.

The form is the `form` region in both presets (no longer the right dock's inspector):
rendered by the cockpit as a column on the wide layout, and as the sheet or the first column
on the compact one.

**Touch-sized.** In a fill shape, below the breakpoint or wherever the primary pointer is
coarse, every control is at least 44 by 44 px (`TOUCH_TARGET_PX`): the header's and the
actions bar's commands, the form's inputs (at 16 px type, so a phone does not zoom the page
into them), the sheet's buttons, the canvas's Replace button, and three zoom buttons over the
canvas (zoom out, fit page, zoom in) that run the View menu's commands.

**Touch on the canvas.** A filler or a viewer moves nothing by dragging, so for them one
finger pans the page and a tap selects, as a click does; a pen and a mouse are unchanged. Two
fingers anywhere pinch: the document point under their starting midpoint stays under their
midpoint and the scale follows their distance. The second finger rolls back whatever the
first began (never commits it), and the touch stays the pinch's until every finger is lifted.
Long-press is not used.

**A picture from the camera.** A touch-sized picture field offers two inputs instead of
Replace: Take photo (`accept="image/*"`, `capture="environment"`, so a phone opens its camera)
and Choose picture (the library and files). Both place the bytes through
`replaceImageBytes`, the path Replace takes, which the engine checks as `image.replace`.

**Motion.** The sheet rises into place, only under `prefers-reduced-motion: no-preference`.

## Evidence

- `apps/canvas/test/panels/fill-touch-layout.dom.test.tsx`: the breakpoint; form-first folds
  the preview behind a 44 px toggle and shows the form column wide; field-sheet shows the
  sheet and 44 px zoom buttons; a desktop editor at phone width is unchanged; the sheet shows
  the selected field at 44 px and 16 px type, fills it, puts it away and lists all fields; a
  picture field offers the camera and the library, and keeps Replace when wide.
- `apps/canvas/test/shell/regions.dom.test.tsx`: the whole shell below and above 720 px.
- `apps/canvas/test/unit/pinch.test.ts`: the pinch arithmetic.
- `packages/shell/test/profile/profile.test.ts`: `compact` and `canvas.preview` through the
  chain and the shape check.
- `apps/canvas/tests/journey/focused/mobile-fill.journey.spec.ts`: on an emulated Pixel 7, the
  business card demo filled by tapping a field and typing, a photo through the camera input,
  one-finger pan, the zoom buttons and a pinch, and Submit; on an emulated iPhone 13 the form
  layout with its preview folded out on request.

## Consequences

The business card demo works on a phone, and `?layout=form` shows it as the form preset. A
host that placed the form panel in a dock of a `template-fill` profile keeps it there; the
preset itself now uses the form region. The full and focused editors, and any profile without
`compact`, have the same layout and sizes at every width.

## Related

- [ADR 274](274-the-editor-profile-is-runtime-data.md) — the profile and its presets
- [ADR 276](276-filling-a-template.md) — filling a template

## Amendment — 2026-12-17: four width bands

[ADR 1248](1248-direct-layout-decisions.md) (its row for ADRs 274, 276, 1225 and 294) replaces
the one breakpoint with the customer's four width bands, measured on the editor's root as
before (`widthBand`, `useWidthBand`, `WIDTH_BAND_MIN_PX` in `packages/shell/src/state/compact.ts`;
[ADR 1253](1253-embedded-jobs.md)):

| Band | Width (CSS px) | Layout |
| --- | --- | --- |
| wide | 960 and over | the proof beside a 320–360 px form |
| medium | 720–959 | the active task first; proof and form side by side where the labels fit |
| narrow | 480–719 | one surface at a time, Show preview, the review and a way back to the field |
| phone | under 480 | form first; the proof opens at fit |

`narrow` and `phone` are the compact layout, so `COMPACT_MAX_WIDTH_PX` (720) keeps its meaning
and the decisions above stand for both. The form marks its band (`data-width-band`). A field's
draft, its caret and its focus outlive the form being mounted anew when the editor crosses a
band (`templateForm.drafts`, per editor). Evidence:
`apps/canvas/test/panels/fill-touch-layout.dom.test.tsx` ("the four width bands", "DL-14.03").

## Amendment — 2026-12-19: the form region in the Direct Layout workspace

The decisions above hold in the Direct Layout workspace ([ADR 1251](1251-direct-layout-shell.md))
too. Both bodies draw the form region with one component
(`packages/shell/src/layout/FormRegion.tsx`):

- The form is a column beside the canvas, 340 px until its divider moves; the workspace keeps
  the width (`docks.form` of `paged.layout.v2`). The docks give way to it first; then it gives
  way to the canvas's working minimum, never below a dock's minimum.
- On a phone it comes first with the preview folded away, or it is the sheet under the canvas.
  The canvas stays mounted while the editor crosses the breakpoint.

Who fills a template or looks at it (role `filler` or `viewer`) gets no modifier hints and no
fill and stroke wells in either body: their tools move, duplicate and paint nothing. A phone
shows no modifier hints, for it has no such keys.

Evidence: `apps/canvas/test/shell/regions.dom.test.tsx`,
`apps/canvas/test/embed/viewer-quiet.dom.test.tsx`,
`apps/canvas/tests/journey/focused/{demos,mobile-fill}.journey.spec.ts`.

## Amendment — 2026-12-19: one rule for the size of a pointer target, in every editor

The touch sizes above were the fill shapes' alone. The full editor had 14 to 30 px wells and
buttons at the rail's foot, an 18 px Frame | Text switch and a 7 px save mark for every pointer.
The rule is now one, for all shapes: `useTouchSized` is true in a compact layout and wherever
the primary pointer is coarse. `useTouchTargets` puts it on the editor's root (`data-touch`),
which re-points one token, `--target` (`styles/theme.css`): 28 px for a fine pointer (the brief's
28 to 32 px in dense areas), 44 px for a coarse one.

- The Direct Layout bar, document row and shelf give every control at least that side, whoever
  contributes it (`styles/globals.css`); the mark inside may be smaller. The row and the shelf
  grow with it.
- The tool rail's slots, its foot and the shared marks (save status, readiness, proof,
  screen mode, zoom) take it themselves. The foot's controls stand apart, one target each, in as
  many columns as the rail has room for.
- In a short window the rail's foot gives way first and scrolls, then the tools do; two tools,
  All tools and the foot's first control always stand. The shelf scrolls sideways when its
  touch-sized controls do not fit. The bar allocates again when it is drawn wider than its
  estimates said, so More and Customize stay on it.
- The zoom buttons over the canvas stay the fill shapes': a whole editor has its zoom in the
  shelf.

The nine cells of a reference point keep to their grid (8 px in the bar, 14 px for a coarse
pointer); the Transform panel has the same origin. Evidence:
`apps/canvas/tests/e2e/direct-layout/matrix/matrix.spec.ts`, whose audit holds the four regions to
28 and 44 px, and `apps/canvas/test/shell/tool-rail.dom.test.tsx`.

## Amendment — 2026-12-30: nothing covers a field at fit zoom

- **The zoom buttons stand beside the canvas, not on it.** They covered the page's bottom right
  corner at fit zoom. They are at the end of the page strip, or in a row of their own under the
  canvas where there is no strip. `viewer` has them too: every shape without a shelf, and every
  compact layout, on a coarse pointer.
- **The page strip's arrows take the pointer's target** (`--target`, 44 px for a coarse one) and
  stand only while the strip scrolls; a strip under 420 px wide has none, a finger scrolls it.
- **On a phone the header's commands keep their sides close** (8 px), so that Undo, Redo, Save and
  Submit stand in one row of 360 px in English; longer words wrap to a second row.
- **A page's caption fits its page or is shorter**: the words, then the number, then nothing. It
  is never cut at the canvas's edge.
- **A phone opens a page to be read.** A page that would take less than 40 % of the canvas's width
  when it is shown whole opens at its top, as wide as the screen; any other opens whole. It is
  fitted again while the form's sheet takes its height, until somebody moves the view
  (`openingCamera`, `apps/canvas/src/ui/layout.ts`).
- **The page follows the form.** The field Next field goes to, Finish names or a finger taps is
  moved into the window, just far enough and at the zoom it has
  (`panels/data/template/use-field-in-view.ts`).
- **A field's label is 12 px on a paper chip** at its field: above, below, right, left, where it
  covers no field and no other label and ends where the page ends; shortened where no place holds
  it whole, and left out where it would cover one. Replace on a picture field is a pointer target inside its frame, and
  its icon alone where the frame is small (`apps/canvas/src/overlays/field-label-layout.ts`).

Evidence: `packages/shell/test/cockpit/thumbnail-rail.dom.test.tsx`,
`apps/canvas/test/unit/overlays/field-label-layout.test.ts`,
`apps/canvas/test/panels/template-field-outlines.dom.test.tsx`,
`apps/canvas/tests/journey/focused/mobile-fill.journey.spec.ts`.
