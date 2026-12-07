# ADR 1343 — A label under any key but the plug-ins' is plain text a script keeps

- **Status:** Accepted 2026-12-07. Amends
  [ADR 1322](1322-pageds-object-model-references-collections-every-item-units.md) §7.
- **Scope:** `paged-mutate` (`apply/metadata_gate.rs`: `label_gate`), the item, page and
  document label writes (`SetPluginMetadata`, `SetPageMetadata`, `SetDocumentMetadata`).

## Context

IDML keeps key–value labels on page items, pages and the document (`<Properties><Label>
<KeyValuePair Key Value>`): InDesign writes the script label under `Label` and any key a script
passes to `insertLabel(key, value)` (15 scripts of the census each read and write them). paged
read every key, but wrote only `Label` (ADR 1322) and the plug-ins' `x-paged:<plugin>` keys
with their JSON envelope: a script could not keep a label of its own, and the InDesign adapter
could not map `insertLabel`.

## Decision

A key in the plug-ins' namespace (`x-paged:<plugin>`) keeps its gate: the JSON envelope, the
caller's own namespace, the 64 KiB cap. Every other key is a plain-text label of the item, the
page or the document: any text up to the cap, written by no plug-in (a `caller` is refused —
a plug-in keeps its state under its own key), an empty key refused. `labels[key]` reads and
writes it in paged's object model; it round-trips through IDML as InDesign's.

## Evidence

- `crates/paged-script/tests/it/object_model_items.rs`:
  `labels_take_any_key_and_survive_an_idml_round_trip`.
- `crates/paged-canvas/tests/it/document_metadata.rs`, `idml_export_saveback.rs` and
  `crates/paged-mutate/tests/it/evidence_mutation_frame_props.rs`: a plain key written and
  removed, refused from a plug-in and when empty.
- ADR 1344's `labels-keyed` case against InDesign.

## Consequences

- Labels a document carries from elsewhere (a vendor's keys) can now be changed by a script,
  not only read.
