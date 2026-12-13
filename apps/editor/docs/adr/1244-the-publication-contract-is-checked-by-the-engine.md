# ADR 1244 — The publication contract is checked by the engine

- **Status:** Accepted 2026-12-13. Reserved by
  [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md);
  amends [ADR 1236](1236-the-publication-contract.md).
- **Scope:** `apps/canvas/src/contract/engine-check.ts` (`checkContractOnEngine`, `elementOfItem`),
  `contract/assess.ts` (`assessContract` words the engine's findings), `contract/source.ts` (the
  check after each change of the document or its contract), `locales/de.json`;
  `test/unit/contract/assess.test.ts`, `tests/headless/contract-engine.test.ts`,
  `test/panels/contract-panel.dom.test.tsx`. The engine's side: preflight's `contract` profile
  ([engine ADR 1384](../../../../engine/core/docs/adr/1384-a-data-runs-findings-are-preflight-findings.md)),
  whose findings carry a `detail`.

## Context

Since engine ADR 1384 the engine checks a document against its contract (`paged preflight
--profile contract`, `paged.preflight`, a production run's verdict), and the editor checked it a
second time in TypeScript, from its own copies of the facts (page sizes, bleeds, the output
intent, links, fonts). The two could disagree: a tolerance, a missing link counted or not, a
profile named one way or the other. A publication released by a worker would then be held to a
check the editor never showed.

## Decision

1. **The engine checks; the editor words.** After each change of the document or of its
   contract, the editor runs the engine's preflight under the `contract` profile in its own worker
   (`paged.preflight({ profile: "contract" })` through `executeScript`, a read that writes nothing)
   and shows its `contract.*` findings: the page size, the bleed, the output intent, RGB pictures,
   allowed and missing fonts, the resolution floor. A script run that wrote nothing is no change,
   so the check does not set itself off.
2. **A finding carries its values.** Each contract finding's `detail` holds what its message is
   made of (the pages off size, the bleed there is and the one asked for, the output intent there
   is and the one asked for, the fonts outside the contract or missing, a picture's resolution and
   the floor); the editor words it in its own languages and turns an item (`rectangle:u12`) into
   the element its issues point at.
3. **Until it answers, the document is not ready.** Before the engine's first answer the panel
   says it is checking and the readiness is at most "needs attention"; a check that fails says
   why. Later answers replace earlier ones, so an edit does not flash an empty state.
4. **What is not the document's stays the editor's.** The export's own readiness (`pdfReadiness`,
   ADR 1221), the template's empty required fields and the data module's open issues (complete
   data in the editor; the engine checks it from a data run), and the approval with "approved,
   then edited", a fact of this session.

## Consequences

- The contract panel, the readiness badge, Publication health's contract issues and a production
  run's verdict read one check.
- Adding a requirement to the contract is an engine rule with a `detail` and one wording here.
- The engine's tolerances are the panel's: a bleed within half a point, a missing link's
  resolution counted as unknown.

## Amendment (2026-12-13): the check is no change

The check runs as a script that writes nothing, and its answer is a `scriptResult` like any
script's. The client's `changesTheDocument` counted every `scriptResult` as a change of the
document, so the check after an approval made the approval read "Approved, then edited", whenever
it answered after the approval had rendered (the publication-contract journey failed on it). A
`scriptResult` that says it wrote nothing (`writes: 0`) is now no change, for every listener of the
one document-change signal (`apps/editor/packages/client/src/client-impl/api.ts`,
`test/unit/client/document-change.test.ts`).
