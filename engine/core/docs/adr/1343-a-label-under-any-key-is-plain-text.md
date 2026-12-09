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

## Amendment 1 (2026-12-09): a plug-in writes no other plug-in's label, and a plain label only when permitted

**Context.** The gate holds a write in the plug-ins' namespace to its caller's own key, but the
caller is what the call says it is. A plug-in's `host.model` call runs as a script with no
identity, so `labels[x-paged:<other>]` through the object model, or `setPluginMetadata` without
a caller, wrote another plug-in's state (the security review's S18,
[docs/automation/security.md](../automation/security.md)).

**Decision.** A plug-in writes its own label, and the document's plain labels only with a stated
permission; never another plug-in's. `paged.runAs(plugin, { labels }?)` makes the rest of a run act
for `plugin`: every label write the run makes (`SetPluginMetadata`, `SetPageMetadata`,
`SetDocumentMetadata`, the object model's `labels[...]` and `label`, a batch's children) in the
plug-ins' namespace must be the plug-in's own `x-paged:<plugin>` key, and a plain label is written
only with `labels: true`, whatever caller the call names; anything else is refused and nothing of
it is written. Once a run: acting otherwise later throws, and nothing but the run's end undoes it
(a run that waits on the host keeps it; it may come before a document is open). plugin-sdk's host
runs every model call of a plug-in so, from its manifest (`actsFor`: the id, and `labels` when the
manifest states `capabilities.document.labels`), so the identity is the host's, not the plug-in's
word; its raw `host.mutate` door holds the same rule (`labels.ts`). The permission is off unless
stated (the owner's decision O4). The drivers that are the operator's or a test's, not a
plug-in's, state it: paged-node's own (its `run` modules write plain labels as a `paged.*` script
does), the SDK harness's neutral host and the editor's headless test driver.

**Evidence.** `crates/paged-script/tests/it/host_functions/document.rs` `run_as` (its own key
written; another plug-in's refused through `setDocumentMetadata` with and without a caller,
`setPluginMetadata`, `setPageMetadata` and a batch, with the permission too; plain labels on the
document, a page and an item's `Label` refused without it and written with it; a second `runAs`
that differs and an empty id throw; the next run acts for none); `object_model_items.rs`
`a_run_for_a_plug_in_writes_its_own_labels_only` (the same through the object model); plugin-sdk
`test/model.spec.ts` (the run's first statement is the manifest's `paged.runAs`, with `labels`
when stated) and `test/protocol-69-doors.spec.ts` (the raw door: a plain label refused without
the permission, written with it, another plug-in's refused with it).
