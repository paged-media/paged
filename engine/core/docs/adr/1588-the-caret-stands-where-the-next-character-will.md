# ADR 1588 — The caret stands where the next character will

- **Status:** Accepted
- **Date:** 2027-01-02
- **Relates to:** ADR 1310 (a composed line keeps its evidence; a blank line has a record)

## Context

A paragraph without text has a line in the layout, so that a caret can stand on it. That line
started at the frame's left edge plus the left indent, whatever the paragraph's alignment: the
caret of an empty centred title stood at the left of the title and jumped to the middle with the
first letter. The first-line indent was ignored too.

A frame that centres its text or sets it at the foot moved the glyphs and not the lines' records.
The caret, the selection and a click were answered where the text would have been at the top of
the frame, for text as well as for an empty frame.

## Decision

1. **A blank line's caret stands where its first character will be set**: between the left indent
   plus the first-line indent and the right indent, at the left, in the middle or at the right by
   the paragraph's alignment. A justified one follows its last line's alignment, and the ones toward
   or away from the spine follow the page's side. The place is the line record's own `caret_x_pt`,
   read by the caret, a selection and the hidden characters. The record's cluster stays at the left
   indent, because layout reads it: an object anchored in an empty paragraph and the width of an
   auto-sized frame do not change.
2. **Vertical justification moves the lines with their glyphs.** The caret, the selection, a hit and
   whatever else reads the lines are then where the text is. Lines spread over the frame take their
   records along, a blank line with the paragraph before it.
3. **A frame with blank lines alone is justified too**, so that its caret stands in the middle or at
   the foot.

## Consequences

- Nothing that is drawn moves: the records are not painted.
- Blank lines after the last text do not count in the height of the text a frame centres, as before.
- Table cells keep their own alignment and are not moved by their frame's.
