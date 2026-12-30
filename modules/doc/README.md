# paged.doc

**Microsoft Word (`.docx`) as a first-class [Paged](https://paged.media) content
type.**

`paged.doc` lets you place a Word document inside a Paged layout (**embedded**) or
open a whole `.docx` as the canvas (**standalone**) — and edit it with the native
editor. Unlike a viewer, it does not fork a Word layout engine: it **lowers**
WordprocessingML onto Paged's native text + flow model (styled paragraphs of runs,
paragraph/character styles, sections), so you get native-quality editing and the
engine's own pagination, print-correct by construction.

Word content is parsed and re-serialized through the shared OOXML foundation
(`paged-ooxml` in `platform/shared/ooxml`, with doc, slide and sheet; its typed DOM is
the pinned [`ooxmlsdk`](https://github.com/KaiserY/ooxmlsdk) crate) with a
**preservation invariant**: the original package is retained, and a
zero-edit round-trip is byte-identical — Paged never destroys a document.

## Documentation

Everything about how the plugin is designed and built is in [`docs/`](./docs/README.md):

- [`docs/concept.md`](./docs/concept.md): the concept paper, with notes on what was built.
- [`docs/architecture.md`](./docs/architecture.md): crates, packages, the import and save-back paths, host doors.
- [`docs/status.md`](./docs/status.md): the running status log.
- [`docs/adr/`](./docs/adr/README.md): the architecture decisions, one per file.
- [`docs/reference/acceptance-real-docx.md`](./docs/reference/acceptance-real-docx.md): the acceptance record against real Word documents.

## Status

**M0 foundation + Tier-0 read path** — a `.docx` opens, its styled paragraphs,
runs, styles and page geometry lower to native content via host mutations, and the
package round-trips byte-identically. Edited save-back, tables/images/lists, and
true standalone open are on the roadmap. See [`docs/status.md`](docs/status.md).

## Layout

- `../../platform/shared/ooxml/` — `paged-ooxml`, the OPC container (with its memory
  budget) + carry-through + `ooxmlsdk` typed DOM, shared with slide and sheet (ADR 607).
- `docx-core/`, `docx-import/`, `docx-lower/`, `doc-file/`, `doc-model/`, `docx-js/`,
  `docx-conformance/` — the Word engine (AGPL-3.0-only OR PMEL).
- `packages/doc-host-model/`, `packages/doc-bundle/` — the TS glue + the
  `@paged-media/doc` plugin bundle.
- `docs/` — the concept, architecture, and status.

## Build

```bash
moon run doc:test               # the engine and the bundle glue
cargo test --workspace          # the engine, without Moon
bash scripts/build-wasm.sh      # the wasm artifact (-> packages/doc-bundle/bin)
bun install && bun run test       # the bundle glue
```

## License

Dual-licensed **AGPL-3.0-only OR PMEL** (the Paged Media Enterprise License, a
commercial license from And The Next GmbH), as is the shared `paged-ooxml` library. See [`LICENSE.md`](LICENSE.md).
