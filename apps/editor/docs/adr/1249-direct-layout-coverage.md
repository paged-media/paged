# ADR 1249 — Direct Layout coverage is counted from test titles

- **Status:** Accepted 2026-12-17.
- **Scope:** `apps/editor/scripts/direct-layout-inventory.json`, its guard
  `scripts/direct-layout-inventory.mjs`, the coverage report `scripts/dl-coverage.mjs`, and the
  title-claim reader they share with the interaction contract's report
  (`scripts/surface/title-claims.mjs`; [ADR 1202](1202-uxi-coverage-ratchets-the-interaction-contract.md)).
  The Moon task `editor:direct-layout-contract` and the `surface` job of `editor-tests.yml` run
  them.

## Context

The Direct Layout brief ([ADR 1247](1247-direct-layout-is-adopted.md)) defines the following
ids:

- 388 studies, each with an acceptance test;
- ten stop-release tests, R01–R10;
- five release checks for the command migration;
- 26 interaction states;
- 57 configuration entries.

A study is done when its acceptance test passes in a working editor (ADR 1247, decision 4). The
programme runs for months over many tracks. Without a count, a study can be called done because
its surface exists, and a test that once proved it can be deleted unnoticed. The brief warns that
a screenshot proves neither behaviour nor recovery.

The interaction contract solved the same problem for its 76 acceptance tests: a test claims an id
in its title, and a report counts the claims with a ratchet that runs both ways (ADR 1202).

## Decision

1. **One inventory lists every id of the brief.**
   - Its brief fields (kind, name, chapter, group, source, registration id, storage) are written
     by `--sync` from the catalogue, the test sheet and the README, never by hand.
   - Its plan fields are curated: track, phase, status, `observed`, `delta`, and a
     `notApplicable` reason.
   - The guard fails when the catalogue, the sheet and the headings disagree. It also fails when
     any kind falls under its floor (388, 10, 5, 26, 57), or a track has no heading in the plan.
2. **A test claims an id in its title.**
   - A title can start with the id (`DL-07.01 — …`) or tag it (`@dl:DL-R05`).
   - In Rust, the claim is the fn name (`dl_07_01_…`, `dl_r05_…`, `dl_rc2_…`) or a `///` doc line.
   - A skipped or quarantined test claims nothing.
   - Neither does a test under a `visual/` folder or in a `.visual.` or `.screenshot.` file: an
     image comparison is never a pass.
   - A claimed id that the inventory does not know is an error.
3. **The ratchet is the status field.**
   - A claimed entry must be `done`; `--update` writes it.
   - A `done` entry that loses its last claim fails until a test claims it again, or its status
     is set back by hand in a commit that says why.
4. **Phases are gated when they close.** `--gate` fails on any entry of a phase listed in
   `enforcedPhases` that is neither claimed nor not applicable. A phase is added to the list in
   the commit that completes it.
5. **The two reports share one reader.** `surface/title-claims.mjs` reads titles, tags, Rust fn
   names, skips and quarantine. Each report supplies only its dialect, that is, what its ids look
   like. The UXI report's output did not change with the move.

## Consequences

- At adoption, every entry is open: 0 of 486 claimed. `status` and the two notes record what the
  code did at revision 41efd74, as a starting point for each track.
- A landing that claims an id runs `bun scripts/dl-coverage.mjs --update` in the same commit.
- The end of the programme is a report with every entry claimed or not applicable, and all six
  phases enforced.
