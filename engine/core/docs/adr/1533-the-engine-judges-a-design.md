# ADR 1533 — The engine judges a design

- **Status:** Accepted 2026-12-29.
- **Scope:** `paged-canvas` (`constraints`, the lookup `constraints`, `repairConstraint`),
  `paged-preflight` (the `design` profile), `paged-host-api` (`DesignSpec`), the link report. Applies
  PM-0026, extends ADR 1352 and ADR 1390; amends editor ADR 1233 and ADR 1241.

## Context

A document keeps its design constraints in a label, and only the editor could tell whether they
hold: it measured them in TypeScript. The same was true of text too small to read, text too faint on
its frame, sizes that depart from their style, pictures without an alternative text and pictures too
coarse to print. `paged preflight`, a script or a job said nothing about any of them.

## Decision

1. **The lookup `constraints` measures them**: for each its members, whether it holds, what was
   measured, the members' boxes and the fix that would make it hold. A record that is no constraint is
   left out; one whose member is gone, or that cannot be measured, is `unknown` and says why.
2. **`repairConstraint` moves what a fix moves**, one undo step. It is refused when no move makes the
   constraint hold: then its text or its frame has to change, which is a person's decision.
3. **A baseline is the text's baseline.** The editor compared the feet of the first lines, which
   differ between two sizes of type on one baseline.
4. **`design` is a preflight profile**: `basic`, the constraints that do not hold, and four rules on
   text and pictures, held to a `DesignSpec` (8 pt; WCAG's 4.5:1, and 3:1 from 18 pt). Each finding's
   `detail` names the object, the property, its value and the value that would settle it, so a surface
   can offer the change without working it out.
5. **What a rule cannot see it says.** Contrast is measured against the fill of the text's frame.
   Text in table cells is counted and not judged; a picture or another item behind the text is not
   seen.
6. A size counts as an override when it is set on the text itself, not when a character style sets it.
7. **A link says when its picture is too coarse** (`belowPpi`, the floor it misses: 150 ppi, the
   `print` profile's error), and what describes it (`altText`).

## Consequences

- The editor's panels, its canvas marks and the assistant's checks word the engine's answers and
  measure nothing.
- Small text in table cells is found now.
