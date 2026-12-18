# ADR 727 — The deck has a control bar: the slide in view, its transition and a preview of it

- **Status:** Accepted 2026-12-18 (Direct Layout 09.67 and 09.68).
- **Scope:** `packages/slide-bundle/src/bar/deck-bar.tsx` (the controls), `src/bar/placeholder-bar.tsx`, `src/show/contribute.ts`
  (the transition preview), `src/activate.ts` (the registration), `src/messages.ts` and
  `locales/de.json`. On extensions ADR 348, amendment 2 (controls and groups of the host's bar) and
  editor ADR 1254 (the Direct Layout control bar).

## Context

A deck had no group on the host's bar: the slide in view, its layout and transition were reached
through the Slides and Transition panels, and the only way to see a transition was a slide show
started from the slide before it, which left the editor on whatever slide the show ended on. The
Direct Layout brief (09.67) puts the slide's own operations on the bar, scoped to the current
slide, with a transition preview that starts on the preceding slide and leaves the editing view
as it was.

## Decision

1. **Controls of the deck's context.** While a deck is the document (`slideDeck`, ADR 725), the
   bundle contributes six groups the host lays out: Slide (‹ n of N ›), Layout (the slide's layout
   by name, ↗ Design), Insert (Picture, Shapes: the existing commands), Transition (the effect, the
   duration in seconds, Preview; ↗ the Transition panel), Notes (opens the Notes panel) and Slide
   show (from this slide). A host that draws no controls gets none.
2. **Scoped to the slide in view.** The effect and the duration are the slide's `transitionKind`
   and `transitionDuration` (the object model), one undo step each, on that slide alone.
3. **The preview starts on the slide before and comes back.** Preview presents the show on the
   screen from the preceding slide (`ShowOptions.previewOf`), moves into the slide after a beat
   (`PREVIEW_BEAT_MS`), and when it ends the editor is on the previewed slide, wherever the show
   was. It writes nothing; on the first slide it is unavailable and says why.
4. **The selected placeholder** (Direct Layout 09.68): a Placeholder group after the slide names
   what the selected item is to its layout (its role and "From the layout …", read from the
   bindings the Placeholder panel reads). For a filled picture slot (the host's
   `paged.layout.picture` context) it carries the host's Replace image, labelled Replace on this
   slide, and Crop, which act on the selected picture in its own frame, and the slot's Fit and
   Focus: the frame's `frameFittingType` and `frameFittingReferencePoint`, the inspector's fields
   over the selection. View master opens the Slide Master view, where the layout's placeholder,
   the shared definition, is edited. A filled `p:pic` keeps its `p:ph` on import (slide ADR 712).
5. **No Return.** A deck opened as the document has no layout to return to; the sorter and the
   master view keep their own way back.

## Consequences

- Evidence: `test/panels/deck-bar.dom.test.tsx` (DL-09.67): the groups and contexts; the effect
  written to slide 4 alone and undone in one step; the preview from slide 3 into slide 4, Esc,
  and the editor back on slide 4 with every slide's state unchanged; the placeholder group naming a
  selected title placeholder and its layout, its picture controls waiting for a picture.
- Evidence in the editor: `apps/editor/apps/canvas/test/control-bar/slide-placeholder.dom.test.tsx`
  (DL-09.68): two slides of one layout with filled picture slots; Replace on this slide on the
  shell's bar runs the host's `paged.picture.replace`, the other slide keeps its picture, the
  layout and its master are unchanged, and one undo restores it.
- Not built: the crop previewed before a picture is placed in an empty slot (the study's
  behaviour); an empty slot is an empty graphic frame, and the host places into it as into any
  frame. The Slide Master view opens on its own selection, not on the slide's layout.
