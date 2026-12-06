# ADR 1318 — A font is one buffer, and loading a document again holds no more

- **Status:** Accepted 2026-12-06.
- **Scope:** `paged-canvas` (`FontEntry.bytes` is `bytes::Bytes`; `push_font_entry`; the model's
  fallback face, `build_font_resolver`, `build_font_table`), `paged-canvas-wasm` (the dispatch's
  `RegisterFont` and `RegisterColorProfile`), `paged-renderer` (`FontTable::build_sharing`, the
  font-id memo pruned per table build, `font_id_memo`). No wire or protocol change. Phase 0 of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md).

## Context

A long-running host loads documents again and again on one thread, and registers its fonts before
every load, as `paged-host`'s `DocSession::open` does ([ADR 1317](1317-paged-host-the-application-host-every-surface-uses.md)).
Counted over repeated loads of one document with three registered faces (Open Sans, its italic and
Lora; the fallback face Inter), before this record:

| after load | registry | font-id memo | hashed by the load |
|---|---|---|---|
| 1 | 3 entries, 1.27 MB | 3 entries, 1.90 MB | 1.90 MB |
| 2 | 6 entries, 2.53 MB | 6 entries, 3.80 MB | 7.60 MB |
| 100 | 300 entries, 126.73 MB | 6 entries, 3.80 MB | 7.60 MB |

The worker's face registry grew by a copy of every face per load: `RegisterFont` appended without
looking, and every load seeds its document with the whole registry. The memo the renderer names
faces with (`font_id`, keyed by buffer address) was already bounded — it drops a buffer nothing
else holds at its next miss, and empties at 256 entries — but it held two generations of faces,
because every face was a new buffer on every build: `FontEntry.bytes` was a `Vec<u8>` that
`build_font_resolver` copied into fresh `Bytes` for every rebuild, measurement and export, and the
fallback face was copied into the resolver and into each font table. Each copy was a new address,
so each was hashed again: the faces in use four times per load, once for each of the three
registrations against the previous document (each rebuilt its font table to compare) and once for
the new load.

## Decision

1. **A face is one buffer.** `FontEntry.bytes` is `bytes::Bytes`. The worker's registry, the
   model's, every resolver and every font table built over them, and the memo hold that one
   buffer. The model keeps its fallback face as `Bytes` too; the resolver's default face is that
   buffer, and `FontTable::build_sharing` holds it instead of copying it (it checks that the buffer
   is the one `PipelineOptions::font` points into; any other is ignored and the face copied, as
   `FontTable::build` does).
2. **Registering a face again adds nothing.** `push_font_entry` adds an entry unless the latest
   registration of its `(family, style)` is the same face (equal bytes). No lookup changes: the
   resolver keeps the last face per key and `font_face_lookup` the first, and an equal face is
   neither. A different face for the family still lands, and so does the first face again after
   it. The worker (`RegisterFont`, both scopes) and the model (`register_font`,
   `register_font_scoped`) push through it. `RegisterColorProfile` follows the same rule by name.
3. **The memo is pruned per table build.** `FontTable::build_sharing` drops the memo's entries
   whose buffer nothing else holds before it builds, not only at a miss: a session that only
   reloads faces it has never misses again. `font_id_memo()` reports the memo's entries and the
   bytes it keeps alive, for tests and diagnostics.

## Evidence

`crates/paged-host/tests/it/font_soak.rs`, after this record:

| after load | registry | font-id memo | hashed by the load |
|---|---|---|---|
| 1 | 3 entries, 1.27 MB | 3 entries, 1.90 MB | 1.90 MB |
| 2 | 3 entries, 1.27 MB | 4 entries, 2.74 MB | 0.84 MB |
| 1000 | 3 entries, 1.27 MB | 4 entries, 2.74 MB | 0.84 MB |

`reloading_a_document_holds_no_more_fonts` (12 loads, every run) holds every load after the second
to exactly what the second held, the registry to one buffer per face, and the bytes hashed per
load to the fallback face's; `a_thousand_loads_hold_no_more_fonts_than_one` is the same over 1000
loads (ignored by default; `--run-ignored only`, about 80 s in a debug build). Before this record
the first fails at load 2. `crates/paged-canvas-wasm/tests/it/registries.rs` holds the registry
rule for faces and profiles; `paged-renderer`'s `font_id_memo_tests` the pruning and the shared
fallback.

## Consequences

- The fallback face still arrives with every `LoadDocument` (the wire carries its bytes), so it is
  one new buffer per load, freed with the document it replaced, and hashed once per load (0.84 MB
  for Inter). That is the memo's fourth entry: this load's fallback and the previous one's, until
  the next table build. Sharing it across loads needs the load to carry a shared buffer;
  `CanvasOptions.fonts` stays `Vec<Vec<u8>>`.
- A caller that builds a `FontEntry` passes `Bytes` (`vec.into()`); `RequestFontFaceBytes` copies
  the face into its reply, as it copied the `Vec` before.
- A host still re-registers its faces before each load, and each registration still builds a font
  table for the previous document to learn that nothing moved; that costs time, not memory, and
  goes when the host keeps its documents in an application object that registers once.
