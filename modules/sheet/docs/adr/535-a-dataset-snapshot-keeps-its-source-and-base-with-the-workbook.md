# ADR 535 — A dataset snapshot keeps its source and its comparison base with the workbook, and an update is compared typed in the engine

- **Status:** Accepted 2026-12-18. Extends [ADR 506](506-workbook-in-a-container-part.md) (the
  workbook in a container part) with one part beside it; the Direct Layout study 31.03 (Datasets,
  editor ADR 1248) is the behaviour it serves.
- **Scope:** `sheet-file/src/snapshot.rs` (new: the comparison base and the typed three-way
  comparison), `sheet-js/src/wasm_snapshot.rs` (new: its two wasm doors), `sheet-js/Cargo.toml`
  (`paged-data-core`), `sheet-bundle/src/engine-snapshot.ts` (new: the facade),
  `src/snapshot-review.ts` (a thin call), `src/workbook-part.ts` (the `dataset.json` part),
  `src/source-relationship.ts` (`storedLink`), `src/session.ts` (persist and restore the link).

## Context

A workbook can be seeded from a published dataset (`sourceFromDataset`): live, re-pulled on every
revision, or a snapshot, kept until the author updates it. A snapshot's update is reviewed first:
the Datasets panel lists the local edits the newer revision would replace, and nothing changes
until the author takes it (Direct Layout 31.03).

Two things were missing. The relationship (which provider, which revision, live or snapshot) and
the comparison base (what the snapshot was seeded from) lived in the session's memory, so after a
reload the workbook named no source, a newer revision was not offered, and a query result of the
document's data opened editable. And the comparison was made in TypeScript over strings
(`cellToString` of both sides): a numeric field's `"4.50"` against the seeded `4.5` counted as a
change, while the text `"42"` and the number `42` compared equal. Data semantics belong in Rust
(this module's constitution).

## Decision

1. **The source relationship is stored with the workbook.** Every persist of a workbook that has a
   source writes `dataset.json` beside `workbook.xlsx` in the plugin's namespace: the provider id,
   the revision the cells hold, live or snapshot, the extent the source last wrote, for a table of
   the document's data its fields and whether it takes writes, and for a snapshot its comparison
   base. The part is keyed to the workbook bytes it was written with (`of`, as the chart slots of
   ADR 522), so a workbook written later without a source never reads an earlier one's, and no
   delete is needed.
2. **A restore takes the relationship back.** The session re-links the provider, restores the
   base and watches for revisions. A published dataset that moved on while the document was closed
   marks a snapshot stale (the review then compares with the stored base) and re-pulls a live
   link. A table keeps whether it takes writes: a query result reopens read only.
3. **The comparison is the engine's, typed.** `snapshot_base(sheet, records)` returns the base: the
   provider's records as a `paged-data-core` `RecordSet` (each value typed by its field: a numeric
   field's numeric text is its number, a boolean field's `true`/`false` its boolean, the tagged
   `{t, v}` form keeps its type) and, per record and field, the cell the seed left (its value or
   its formula, read back right after the seed, so the engine's own reading of `"0042"` is no
   edit). `diff_snapshot(sheet, base, incoming, key)` matches records by a key field (the one
   asked for, else the first) compared as typed values, fields by name, and reports the local
   edits (a cell whose typed content differs from the seeded one), the incoming changes (a typed
   value that differs from the base: `4.5` equals `4.50`, the text `"0042"` is not the number
   `42`), the records added and removed, and the overlaps (a cell both changed, with its input
   and the incoming value). The bundle hands the three versions over and shows the answer; the
   card's shape (`keyField`, `localEdits`, `incomingChanges`, `added`, `removed`, `overlaps`) did
   not change.

The comparison lives in sheet-js, not in `paged-data-bind`: its `diff` compares whole rows by a
content fingerprint for a binding's refresh, and it would bring the expression and query crates
into the sheet wasm; the per-cell three-way comparison needs the workbook's cells, which only the
sheet engine reads. `paged-data-core` is a leaf crate (no cycle, PM-0017).

## Consequences

- A document reopened on another machine keeps naming revision 8, offers revision 9 for review
  against the base it was seeded from, and Cancel keeps the local edits; the Direct Layout claim
  `DL-31.03` (`sheet-bundle/test/dl-datasets.dom.test.tsx`) reopens the document from its saved
  parts to show it, and `sheet-file/tests/it/dataset_snapshot.rs` holds the typed comparison.
- The base doubles what a snapshot stores (the records and the seeded cells), once per document.
- A provider that registers only after the document opened is compared when it next announces a
  revision (the registry reports revisions, not registrations).
- The part is reachable from every surface that reads container parts (`paged parts read`, the
  parts door); the comparison is no new sheet operation: the review stays the Datasets panel's, as
  before.
