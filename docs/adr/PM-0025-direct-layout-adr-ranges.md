# ADR PM-0025 — The editor's records continue at 1400–1499, the engine's at 1500–1599

- **Status:** Accepted 2026-12-17.
- **Scope:** the ADR numbering of this repository (`docs/adr/README.md`), of `apps/editor`
  (`apps/editor/docs/adr/README.md`) and of `engine/core` (`engine/core/docs/adr/README.md`).

## Context

Every component numbers its decision records in a range of its own, and a number names the same
record wherever it is cited (PM-0012, PM-0016, PM-0019, PM-0020).

- The editor's range 1200–1299 (PM-0019) holds records up to 1248, so 51 numbers are left.
- The engine's range 1300–1399 (PM-0020) holds records up to 1388, so 11 numbers are left.

The editor has adopted the Direct Layout brief (editor ADR 1247). Its programme records a
decision per track as the track lands. Its engine work (revisions on every reply, style impact,
clearing one property, the reads the new panels need, separations, several open documents)
needs more engine records than the 11 numbers left. Opening the ranges now keeps a programme's
records from spilling into another component's range, as the editor's did into 300–315
(PM-0019).

## Decision

- **When 1200–1299 is full, new editor records use 1400–1499.** Until then they continue in
  1200–1299.
- **When 1300–1399 is full, new engine records use 1500–1599.** Until then they continue in
  1300–1399.
- No record is renumbered, and no record takes a number in another component's range.
- The range table gains both rows.

## Consequences

`node tooling/docs/adr-numbers.mjs` keeps failing on any collision. A record in a new range is
cited as before ("editor ADR 1400", "engine ADR 1500"); the range alone says which component it
belongs to.
