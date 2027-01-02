# ADR PM-0027 — The engine's records continue at 1600–1699, Sheet's at 1700–1749, Image's at 1750–1799

- **Status:** Accepted 2027-01-02.
- **Scope:** the ADR numbering of this repository (`docs/adr/README.md`), of `engine/core`
  (`engine/core/docs/adr/README.md`), of `modules/sheet` and of `modules/image`.

## Context

Every component numbers its decision records in a range of its own, and a number names the same
record wherever it is cited (PM-0012, PM-0016, PM-0019, PM-0020, PM-0025).

- The engine's range 1500–1599 holds records up to 1583, so 16 numbers are left.
- The modules share 350–749, a block each: Sheet's ends at 549 and holds records up to 543 (6 left),
  Image's ends at 499 and holds records up to 497 (2 left). The blocks beside them belong to other
  modules.

Each Solo application gets its own first screen, files and history (editor ADR 1265). Sheet gets a
worksheet drawn by the engine, a file life of its own and one history, Image its own documents, and
the engine a surface that is no page. That is more records than the numbers left.

## Decision

- **When 1500–1599 is full, new engine records use 1600–1699.**
- **When 500–549 is full, new Sheet records use 1700–1749.**
- **When 450–499 is full, new Image records use 1750–1799.**
- No record is renumbered, and no record takes a number in another component's range.
- The range table gains the three rows. Another module whose block fills up takes its next block
  from 1800 on, with a record like this one.

## Consequences

`node tooling/docs/adr-numbers.mjs` keeps failing on any collision. A record in a new range is
cited as before ("sheet ADR 1700", "engine ADR 1600").
