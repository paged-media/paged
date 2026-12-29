# ADR 1263 — The live checks are the engine's

- **Status:** Accepted 2026-12-29. Applies PM-0026 and engine ADR 1533; amends
  [ADR 1233](1233-constraints-are-validated-intent.md),
  [ADR 1241](1241-the-assistant-proposes-you-approve.md) and
  [ADR 1258](1258-the-print-check-is-the-engines-print-profile.md).
- **Scope:** `apps/canvas/src/constraints/`, `issues/layout-check.ts`, `issues/publication-issues.ts`,
  the panels that count what stands in the way of an export, `packages/shell/src/ai/checks.ts`,
  `packages/shell/src/lib/engine-preflight.ts` and `export-readiness.ts`, the data module's picture
  issues, Publish's `preflight` command.

## Context

Constraints, the assistant's text checks and the floor for a picture's resolution were worked out in
TypeScript. The command line, scripts and jobs could not run them, and two answers were wrong: text on
one baseline in two sizes counted as misaligned, and text set in two columns had the lines of one.

## Decision

1. **The layout check is `paged preflight`.** After a change the worker runs the engine's `basic`
   profile, and its findings are the shelf's. Overset text is an error there, so it is one here.
2. **Constraints are the lookup `constraints`**, and Apply repair is the operation
   `repairConstraint`. All are measured in one read, so none waits for its page to be in view.
3. **The assistant's checks are the `design` profile.** Each finding names the object, the property
   and the value before and after; the proposal words it and applies the scope the user chose. An
   alternative text is the property `itemAltText`, not a label.
4. **Whether a picture is too coarse is the link's `belowPpi`.** The number the panels name is the
   engine's (`LOW_PPI`). The Links panel still compares with the output job's resolution when the job
   names one: that number is the user's.
5. **One function counts** missing fonts, missing links and coarse pictures for every panel
   (`outputProblems`).

## Consequences

- Publish's `preflight` command answers the document's findings under the engine's rule names, and what
  the PDF exporter adds. Two of its findings no longer say the same thing.
- A finding the editor has no words for shows the engine's English.
