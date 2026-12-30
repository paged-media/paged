# CLAUDE.md — modules/doc (paged.doc)

Orientation for Claude sessions in **`modules/doc`** of the monorepo
`paged-media/paged` (the `paged-media/plugin-doc` repository until 2026-10-18) — the paged.doc
Word/DOCX subsystem, a built-in module (PM-0017; dual-licensed AGPL-3.0-only OR
PMEL, And The Next GmbH, as is the shared `paged-ooxml` crate).

## What this is

A Rust/WASM engine that makes Microsoft Word **`.docx`** a first-class Paged
content type, in two symmetric modes — **embedded** (a `.docx` in a frame of a
host layout) and **standalone** (open a whole `.docx` as the canvas). The central
bet: **lower DOCX onto the engine's NATIVE text + flow stack** (native
stories/paragraphs/runs + styles), not onto a forked layout engine — because
WordprocessingML is the same styled-paragraphs-of-runs model the engine already
implements for IDML. DOCX is parsed/re-serialized through a shared **`paged-ooxml`**
foundation over the vendored **`ooxmlsdk`** crate.

Spec (the concept authority): [`docs/concept.md`](docs/concept.md) (kept IN
this repo — it is self-documenting). Architecture: [`docs/architecture.md`](docs/architecture.md).
Status/milestones: [`docs/status.md`](docs/status.md).

**STATUS: M0 foundation + M1 Tier-0 read path shipped** (green). Rust crates
(members of `engine/core`'s Cargo workspace since PM-0017, in directories at this module's
top level; the OOXML foundation `paged-ooxml` — OPC with its memory
budget + carry-through + ooxmlsdk typed DOM — is `platform/shared/ooxml`, shared with
slide and sheet, ADR 607): `docx-core` (frozen semantic WML view), `docx-import` (WML → docx-core),
`docx-lower` (docx-core → Lowered IR), `doc-file` (a Word file as a Paged document and back,
doc ADR 631), `doc-model` (the document's objects and commands, doc ADR 632), `docx-js`
(wasm-bindgen surface over the two), `docx-rtf` (RTF → docx-core) and `docx-odt` (OpenDocument → docx-core, doc ADR 616),
`docx-conformance` (TEST-ONLY). TS packages (`packages/*`): `doc-host-model` (the IR's
types) + `doc-bundle` (`@paged-media/doc`: manifest + `activate`).

## Project State & Feature Matrix (cockpit)

The feature inventory, test linkage and live status for ALL Paged repos are derived by
Cockpit (a private tool) from the private `cockpit` checkout (`cockpit.toml` with
`root = ".."`; features in `cockpit/docs/features/<chapter>/<id>.md`). There is NO feature
matrix in this repo; do not create one.

Rules for every code change in this repo:

1. NEW CAPABILITY → feature file. If your change adds or completes a feature, add or update
   `cockpit/docs/features/<chapter>/<id>.md` (separate commit in `paged/cockpit`, referenced
   from this one). Feature ids are immutable; rename with `superseded_by`.
2. EVERY NEW TEST → feature link. Playwright: `{ tag: ['@feat:<id>'] }`. Rust: a test name
   ending in `__feat__<id_with_underscores>` or containing `[<id>]`. Otherwise an entry in
   `cockpit/test-map.yaml`.
3. STATUS CHANGE → `claims:` in the feature file, never prose. "X is now shipped/partial" is a
   claim edit; whether it _works_ is computed from evidence and cannot be written.
4. BEFORE claiming a feature done: `cockpit feature <id> --json` (or its page in
   `cockpit serve`) — done means the linked tests are green and were produced after the
   latest implementation commit.
5. `cockpit validate --strict` is the gate (references resolve, required evidence present and
   fresh). `cockpit pull` fetches the newest CI artifacts; `cockpit status` is the summary.
6. FOUND A BUG while working? If a test exposes it, let it fail and push — the failure shows
   up as attention on its feature. Never commit `.cockpit/`.

## Hard rules (this repo's constitution)

- **ALL DOCX SEMANTICS LIVE IN RUST.** OPC parsing, WordprocessingML mapping,
  native lowering, preservation, and save-back are `paged-ooxml` + `docx-*` crates
  compiled to ONE wasm module (`docx-js`). The TS packages are thin glue: bundle
  lifecycle, panel, file input, and translating the engine's already-computed
  Lowered IR into host mutations. **Never implement a DOCX operation in
  TypeScript** — if the bundle seems to need one, the missing piece is a `docx-js`
  API.
- **BUILT-IN, PART OF THE CORE (PM-0017).** The Rust crates may path-depend on the
  engine (`paged-model`, `paged-scene`, `paged-store`, …), on `platform/shared/*`
  and on other built-ins, at the same commit and without cycles (declared in
  `moon.yml`). Today `docx-skeleton` builds the standalone-open skeleton with the
  engine's model crates (ADR 606), and `docx-lower` reaches the model crate through
  the shared DrawingML mapper `dml-native` (ADR 618); `docx-lower` stays pure
  `docx-core → LoweredDoc`, and the open document is reached only through the host
  (`host.document.mutate`, `host.nativeDocument.open`). The TS packages import only
  `plugin-api`, `plugin-sdk` and `platform/shared/*` (the contract-import lint rule,
  `/bunfig.toml`, PM-0003); what they need from another module comes through the
  host's doors. A capability another module or the engine also needs belongs in the
  engine or in `platform/shared`, not here (PM-0014, PM-0017).
- **PURE LOWERING.** `docx-lower` is pure `docx-core → LoweredDoc`; `doc-model` is
  pure too: it answers what to read and which operations to send. Every behavior
  change lands with a test.
- **PRESERVATION INVARIANT.** "Paged never destroys a document." Unknown parts +
  unknown subtrees survive re-emission byte-identical; understood-but-untouched
  parts re-emit original bytes (lazy-verbatim). Zero-edit round-trip is per-part
  byte-identical (decompressed).
- **HONEST DEGRADATION (ADR-007).** Constructs past the current tier are surfaced
  as diagnostics on open, never silently dropped or faked.
- **LICENSE.** Every crate, `paged-ooxml` included, is AGPL-3.0-only OR PMEL
  (the workspace default; ADR PM-0001) and every `.rs` and TS file carries the
  AGPL/PMEL header block. `paged-ooxml` was MPL-2.0 OR PMEL before the relicense.
- **ooxmlsdk is pinned** (0.16, in `platform/shared/ooxml/Cargo.toml`, behind that
  crate's `dom` feature; the DuckDB-WASM / Blitz posture): treat upstream as a
  starting point; be ready to carry patches. OPC/carry-through is
  ALWAYS our own `zip`+`quick-xml` — never trust `ooxmlsdk` for byte-exact fidelity.

## Commands

```bash
moon run doc:test     # Rust (nextest + doctests) and the bundle glue, from anywhere
# Rust: this directory has no Cargo.toml. Its crates are members of the
# engine's Cargo workspace (PM-0017), so every cargo command below runs in
# engine/core (`cd ../../engine/core`) with this module's crates named by
# `-p`; `--workspace` there means the whole engine. The Moon tasks carry the
# module's `-p` list (moon.yml):
moon run doc:rust-check && moon run doc:rust-lint && moon run doc:rust-test   # and doc:rust-fmt
(cd ../../engine/core && cargo deny check)   # one deny.toml: the engine's

# wasm artifact (100 MB app wasm budget; lands in packages/doc-bundle/bin/)
bash scripts/build-wasm.sh

# TS (the bundle) — the contract and the shared packages come from the root Bun
# workspace (`workspace:*`); `bun install` runs at the repository root
bun install && bun run typecheck && bun run test
bun run validate:manifest
```
