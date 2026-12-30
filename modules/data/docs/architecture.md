# Architecture

How the `paged.data` plugin is built: data binding for a page-layout editor (variables,
tables, images, barcodes and record flow driven by query results). It describes what the
code does at commit `6b96ce5`. The reason behind each choice is in an ADR under
[`adr/`](adr/README.md), linked where it applies. Paths are relative to the repo root,
except that `src/…` is short for `packages/data-bundle/src/…`.

## Layout

- Fourteen crates in two Cargo workspaces (PM-0015; `data-script` and `data-cli` folded into `paged-data-session`, engine ADR 1059). The engine-level twelve — the types,
  the binding language, query shaping, sync, lowering, barcodes, data sets, sources, the
  store and the XLSX reader, batch planning, and the session that joins them — are
  `engine/core/crates/paged-data-*`, in the engine's workspace; each keeps its library name
  (`data_core`, `data_store`, `data_session`, …). The module's workspace holds the other
  two at its root: `data-js` (the wasm shim) and
  `data-conformance`, which reach the engine crates by path. The toolchain
  is pinned to Rust 1.99.1 in both; no crate is published.
- Two TypeScript packages under `packages/`, in the root Bun workspace.
- The function rows are `engine/core/crates/paged-data-core/functions/*.yaml`: 42 rows,
  one per expression function, read by the two `build.rs` scripts.
- `registry/`: YAML. The 73 rows in `features/` are read by the `coverage-gate`
  binary, which also reads the function rows; the 68 feature rows marked `implemented` name
  tests.
- `scripts/`: the wasm build and the import lint.
- The measured Turso spike behind ADR 561 was deleted on 2026-11-30
  ([`design/turso-spike-2026-10.md`](design/turso-spike-2026-10.md) keeps the numbers; the
  code is in the history at b4af6cb0d).

## Rust crates

The table names each crate by its directory; all but `data-js`
and `data-conformance` are `paged-data-<x>` packages in `engine/core/crates`.

| Crate              | What it owns                                                                                                                                                                                                                                                                                                                                                  | Workspace crates it depends on                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `data-core`        | The shared types: `Value`, `DataSource`, `Query`, `RecordSet`, the seven `Binding` kinds, the sync types, the `Expr` syntax tree. Its `build.rs` generates the function table from the registry.                                                                                                                                                              | none                                                                                                                                  |
| `data-expr`        | The binding language: lexer, Pratt parser, evaluator, and the function kernels in five families (format, logic, math, temporal, text). Its `build.rs` generates the dispatch.                                                                                                                                                                                 | `data-core`                                                                                                                           |
| `data-query`       | Reshaping a result by its declared shape, a deterministic row order (`stabilize`), FNV-1a content hashes and the resolve stamp.                                                                                                                                                                                                                               | `data-core`                                                                                                                           |
| `data-xlsx`        | One worksheet of an `.xlsx` as typed rows (over `sheet-xlsx`; a formula cell has the value the sheet calculates, sheet ADR 541).                                                                                                                                                                                                                              | none                                                                                                                                  |
| `data-store`       | The query store (ADR 561): an in-memory Turso database the sources live in, the readers for CSV/TSV (delimiter sniffed, types inferred, kept as written too), JSON, Parquet and XLSX, and queries read straight into a `RecordSet`.                                                                                                                           | `data-core`, `data-xlsx`                                                                                                              |
| `data-sources`     | One adapter per source kind, the capability check `authorize`, the source manifest, credential redaction, validation of a remote descriptor and its invalidation key, column metadata for governed data sets, `attach_plan`.                                                                                                                                  | `data-core`                                                                                                                           |
| `data-barcode`     | Encoders for EAN-13, UPC-A, Code-128 and QR. Output is a list of rectangles in a unit box.                                                                                                                                                                                                                                                                    | `data-core`                                                                                                                           |
| `data-dataset`     | Variables, data sets and the variable-library XML codec (uses `quick-xml`).                                                                                                                                                                                                                                                                                   | `data-core`                                                                                                                           |
| `data-lower`       | Resolved content to the lowered form: variable, table, image, barcode, visibility; and `paginate_flow` for record flow.                                                                                                                                                                                                                                       | `data-core`, `data-barcode`                                                                                                           |
| `data-bind`        | `ResolutionEngine`: resolves a binding against a delivered result, keeps a sync state per binding, evaluates rules, and holds the keyed row diff, the change report and the column-mapping suggestions.                                                                                                                                                       | `data-core`, `data-expr`, `data-query`                                                                                                |
| `data-automation`  | `plan_batch`: splits a result into generation units (per record, per group, one catalog).                                                                                                                                                                                                                                                                     | `data-core`, `data-query`                                                                                                             |
| `data-session`     | `DataSession`, which joins the crates above; `labels`: the recipe a document's labels carry (core ADR 1014); `batch`: `run_job`, behind `paged data batch`; `script`: a build script evaluated to a `{ locale?, params?, build? }` value in the engine's one sandbox (`paged-action`'s `js`, core ADR 1015/1059: no host functions, a budget, a fixed clock). | `data-core`, `data-sources`, `data-bind`, `data-lower`, `data-barcode`, `data-dataset`, `data-query`, `data-automation`, `data-store` |
| `data-js`          | The wasm class `DataEngine`, a forwarding shim over `DataSession`; it re-exports the session's modules.                                                                                                                                                                                                                                                       | `data-session` (and `data-core`, `data-bind`, `data-lower`, `data-store` for its signatures)                                          |
| `data-conformance` | 27 integration test files and the `coverage-gate` binary. Test only.                                                                                                                                                                                                                                                                                          | every crate except `data-cli` and `data-script`                                                                                       |

- **One wasm module, two layers.** `data-js` builds as `cdylib` and `rlib`. `DataSession`
  (`data-js/src/core.rs`) is plain Rust. `DataEngine` (`data-js/src/lib.rs`) is compiled only
  for `wasm32`; its methods forward to the session and convert structured values with
  `serde-wasm-bindgen`. `data-conformance` uses the session
  natively.
- **No I/O.** At run time no crate in the wasm tree reads a file or the network. The day
  number for `TODAY()` and the bytes of every source are handed in. The store keeps its
  database in memory; Turso reads a clock for its own bookkeeping, which on wasm comes from
  JavaScript (`data-store/src/clock.rs`; `std::time` has no clock on `wasm32-unknown-unknown`).
- **Native-only code stays out of the wasm.** The batch runner and the script surface (`paged-data-session`'s `batch` and `script` modules) reach the CLI, not the wasm shim. CI checks two edges with `cargo tree`: `paged-data-expr` must
  not reach the sources, query, bind, lower or store crates (core / ci), and the wasm tree of
  `data-js` must not contain `data-conformance` or `proptest` (data / rust).

**The function table.** `data-core/build.rs` and `data-expr/build.rs` both read
`paged-data-core/functions/*.yaml` and sort the rows by id, so the index one assigns is the index
the other dispatches on. The parser looks a function name up in the generated table; a name
with no row is a parse error, which evaluation turns into the value `#NAME`. The
`coverage-gate` binary fails when a registry row with `status: implemented` names no test
that exists. The language itself is described in [ADR 550](adr/550-own-binding-language.md).

## TypeScript packages

**`packages/data-host-model`** is private (`@paged-media/data-host-model`). It holds pure
functions from the engine's lowered form to host `Mutation` values, a hand-written
TypeScript copy of the lowered types (`lowered.ts`), and the metadata envelope
(`binding.ts`). It makes no host call.

**`packages/data-bundle`** is published to npm as `@paged-media/data` (`dist`, `bin` and
`manifest.json`). It holds `activate(host)`, three React panels (`src/panels/`), the session
(`src/session.ts`), the engine loader (`src/engine.ts`), the handle on the engine's query
store (`src/query/store.ts`), the query guard (`src/query/sql.ts`) and the functions that write
to the document (`src/lower.ts`).

- The bundle imports the host model by relative path (`../../data-host-model/src`). Both
  are private workspace packages (PM-0008); the editor builds them from source.
- `@paged-media/plugin-api`, `@paged-media/plugin-sdk` and `react` are peer dependencies.
  The contract-import lint rule (`/bunfig.toml`, PM-0003) fails on a package import outside its
  allow-list:
  those three, the internal shared packages (`platform/shared/*`), this repo's own
  `@paged-media/data-` packages.
- The TypeScript interface `DataEngineLike` (`src/engine.ts`) repeats the methods of the
  Rust class by hand, except `define_template` and `lower_barcode_at`. Nothing generates it.

## The path of one binding

```
file picked in the panel            remote URL, after consent: fetch()
        \                               /
         v                             v
   bytes  ->  DataEngine.store_import(name, format, bytes)   src/query/store.ts
         |  read in Rust, a table in the store           data-store (Turso)
         v
   DataEngine.store_ingest(queryId, sql)                 the query guard first (sql.ts)
         |  rows straight into a RecordSet, inside the wasm
         v
   DataSession  ->  ResolutionEngine
         |  resolve: evaluate the binding's expressions   data-bind, data-expr
         |  lower:  content-space geometry, in points     data-lower, data-barcode
         v
   lowered output: variable | table | image | barcode | visibility
         |  pure translation to Mutation values           packages/data-host-model
         v
   host.document.mutate(...)                             src/lower.ts, src/session.ts
```

1. **Sources.** The Data sources panel reads a file, through `host.shell.pickFile` where the
   host has it, and hands the bytes to the engine's store, which reads them in Rust and
   creates a table named after the file. A remote source is first only a descriptor.
   `loadRemoteSource` checks `host.network.consentedOrigins()` and, if the origin is granted,
   makes the only `fetch` call in the bundle's source and hands the bytes to the store.
   See [ADR 556](adr/556-secrets-never-enter-the-plugin.md).
2. **Query.** `refreshData` runs every defined query in the store, after the guard. A
   query's rows become a `RecordSet` inside the wasm: a column that reads a table column
   has its declared type (a DATE, a DECIMAL with its scale, a BOOLEAN), a computed one the
   type of its values. No row crosses into TypeScript. See
   [ADR 014](adr/014-data-provider-arrow-seam.md) and PM-0015 (record 561).
3. **Resolve.** `ResolutionEngine::set_result` hashes the result and, when the hash changed,
   marks dependent bindings stale, except pinned and overridden ones. `resolve_at` evaluates
   a binding's expression source text against one row (variable, image, barcode, visibility)
   or against all rows in stable order (table, record flow). See
   [ADR 553](adr/553-non-destructive-refresh.md).
4. **Lower.** `data-lower` produces plain data: a display string, a grid with column widths
   estimated from character counts, a classified image reference, rectangles scaled to a
   box, a visibility flag. All geometry is an offset from the region's own top-left corner.
5. **Commit.** `src/lower.ts` issues the mutations and reads their outcomes. A variable
   becomes an `insertField` placeholder tagged with the plugin id and the binding id; a
   table becomes a new text frame, then `insertTable`, then one `insertText` per non-empty
   cell; an image is `placeImage` on a rectangle; a barcode is one `insertPath` per dark
   module, in one batch; visibility is `setElementProperty` on `elementVisible`. The plugin
   draws nothing itself and submits no scene layer. See
   [ADR 551](adr/551-compiled-to-native-content.md).

A later refresh of variables goes through `refreshFields` (`src/session.ts`): it lists the
placeholder fields with `host.document.placeholders()`, resolves each key that is a variable
binding of the current session, and writes `setFieldValue` only where the value changed.

## Other paths

- **Rules.** `evaluate_rule` returns the row indices where a condition holds and a named
  document style. `commitRule` hands that result and its target to the engine's one rule
  writer (`doc.dataApply` with kind `rule`, `paged_merge::rule`, the writer `paged data
apply` uses): the style over a story range or each fired record's paragraph, or a cell
  style on the fired rows of a table column, created in the same batch; one undo step.
- **Record flow.** `lower_record_flow` resolves a record-flow binding into grouped records
  and packs them into a list of frame heights. The session can read that list from the host
  (`host.document.frameChain` plus `elementGeometry`). The result is a `PaginatedFlow`
  value returned to the caller; no code turns it into mutations. See
  [ADR 554](adr/554-record-flow-pagination.md).
- **Variables and data sets.** A data set is a snapshot of the resolved values of the
  variable, image and visibility bindings. Applying one writes all values in one `batch`.
  The set can be exported to and imported from variable-library XML. See
  [ADR 557](adr/557-variables-and-data-sets.md).
- **Data provider.** `publish_provider` returns a schema, the rows in stable order and a
  revision that is a hash of those rows. The session registers it with
  `host.dataProviders.register`; the rows are produced again on each pull.
- **Batch, without a browser.** `paged data batch` (the engine CLI; `paged-data-session`'s `batch` module) reads a JSON job: a `DocumentPayload`,
  the query results already materialised, a frame list and a mode. It rebuilds a session
  with `DataSession::from_payload`, optionally evaluates a script that returns a locale,
  parameters and a build, and prints one paginated flow per output document. It embeds no
  query engine. See [ADR 555](adr/555-batch-reuses-the-engine.md).

## Where data is stored

| Data                                                                           | Where it lives                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Imported and fetched rows                                                      | The store, in the engine's memory; kept when an undo reloads a session version, gone on reload (the `session` part holds the imported bytes, loaded again on first use).                                                                                    |
| Sources, queries, binding definitions, sync states, data sets                  | The wasm session and maps in `src/session.ts`. Gone on reload.                                                                                                                                                                                              |
| Resolved values                                                                | The document, as ordinary content: fields, tables, images, paths, element visibility, applied styles.                                                                                                                                                       |
| The link from a text field to its binding                                      | The field's own tag `{ plugin: "media.paged.data", key: <binding id> }`. From engine protocol 71: the custom text variable named `paged:<binding id>` (ADR 559), whose contents is the value; found by name, because an InDesign save re-spells its `Self`. |
| A mark on the table frames and barcode paths the plugin created                | Plugin metadata under the key `x-paged:media.paged.data`, an envelope `{ v, data }`. For a table `data` is `{ kind, region }`; for a barcode `{ kind, target, symbology }`.                                                                                 |
| The definition of every binding that targets one page item (ADR 559, proposed) | That item's label, same key: `data.oid`, `data.bind`, `data.queries`, `data.sources`, `data.extra`. InDesign keeps it; the `session` part is a cache.                                                                                                       |

`DataSession::payload()` can serialise the whole recipe with credentials redacted, and
`from_payload()` can rebuild a session. The bundle calls neither, and the wasm class has no
`from_payload`. See [ADR 552](adr/552-binding-is-a-recipe.md).

## Property bindings and the object model (ADR 558, 559 — proposed)

On branch `om/universal-binding` (2026-10-06), against plugin-api/plugin-sdk
0.2.44-canary.0 (unpublished), on canvas-wasm 0.70.0 and on a local protocol-71 engine.

- **`Binding::Property`** (`data-core/src/binding.rs`, types in `property.rs`):
  `{ target: "host" | { selector }, path, query, expr, schema?, coerce, missing }`. The
  target is a selector (ADR 131) resolved at apply time — never a raw `Self`. `schema` is the
  target's ADR 132 row, read from `host.objects.schema` when the binding is defined.
- **Coercion is Rust** (`data-bind/src/property.rs`): bool, number (integer, percent, range),
  length (pt; `"3mm"`), colour (swatch name, `#hex`, `rgb()`, `cmyk()` → a `ColorIntent`),
  enum (members), text (maxLength), ref, asset, bounds/point/transform. `coerce: strict`
  fails a mismatch (sync state `Error`); `lenient` runs `missing` (`keepLast` writes nothing,
  `clear`, `default`, `error`). The expression language gained `MM CM IN PT PX AS` and
  `RGB CMYK HEX SWATCH ENUM` (`paged-data-core/functions/{units,color}.yaml`); a length is a number
  in points and a colour is a canonical text literal, so no `Value` variant was added.
- **One apply = one engine batch** (`src/property-lane.ts`): `resolve_properties_at`
  decides every value (pinned and overridden bindings answer `keep`), and the engine's one
  property writer (`paged_merge::property`, PM-0023 D9, handed the apply through
  `doc.dataApply`) resolves each distinct selector once, finds or mints each colour's swatch
  and writes one batch (one undo step). A literal colour that no swatch has is created as
  `Color/R=255 G=0 B=0` (InDesign's unnamed-colour name) in that same batch. A data set's
  apply goes through the data set writer (`paged_merge::data_set`), which writes its
  property rows the same way, with its text, picture and visibility rows.
- **Protocol 71 is detected, not assumed** (`src/text-variables.ts`): the engine's
  `textVariable` object kind, asked once as the session starts. With it, variables are
  custom text variables (`data-host-model/src/text-variables.ts`: create + instance in one
  batch, one `Set` on `textVariableContents` per refresh), and a table rule writes
  `appliedCellStyle` on `cell:<table>/<r>,<c>` addresses through `host.objects` with its cell
  style created in the same batch. Without it, the placeholder field and the
  `setElementProperty` cell path stay.
- **Old kinds re-expressed**: a visibility binding writes its `elementVisible` triple through
  the same lane when the host has `host.objects` (the raw `setElementProperty` path stays as
  the fallback); `StyleAction::property()` names a rule's applied-style path; a barcode's
  module paint is a list of property triples in the IR (`LoweredBarcode.paint`).
- **Persistence** (`paged-data-session`'s `labels`, through `src/labels.ts` and
  `src/property-session.ts`; ADR 573): every binding whose target is
  one page item is also written into that item's label `x-paged:media.paged.data`
  (`{ v: 1, data: { oid, bind: [definitions, target relative], queries, sources, extra } }`,
  ASCII JSON, merged with a lowered table's own keys), at definition time and, for kinds
  defined before labels existed, at the next save. A table's frame gets its recipe in the
  lowering's own label. The document label carries the whole recipe next to the session
  version (`setDocumentMetadata`). When the `session` part is missing (an InDesign save drops
  it), the session is rebuilt from the labels (and the document label when present); every
  source asks to be re-linked (`state.relink`).
- **Object model** (`src/object-model.ts`, rows in the manifest): kinds `source`, `query`,
  `binding`, `dataSet`, `variable` at `plugin:media.paged.data/<kind>/<id>`; `set` defines or
  redefines through the session (zero undo steps — session state, not content); typed
  commands `bindProperty`, `defineProperty`, `propertyBindings`, `refresh`, `apply`,
  `defineSource`, `captureDataSet`, `applyDataSet`, `exportDataMergeTemplate`.
- **Data Merge template export** (`paged-data-session`'s `datamerge`, through
  `src/datamerge-template.ts`): the document's IDML with every
  merge field as `<<field>>` in a `HyperlinkTextSource`, `DBF_<field>` destinations and
  hyperlinks, `<DataMergeImagePlaceholder>`s, `<DataMerge>` in Preferences, and the query's
  rows as UTF-16 CSV with a BOM.

## The boundary to the host

The manifest (`packages/data-bundle/manifest.json`) declares: `document` read `broad` and
write `scoped`; `rendering: ["hitTest"]`; `network: { origins: "consent" }`; `clipboard:
"none"`; `dataProviders.publish: ["dataset"]`; and one wasm file, `bin/data_js_bg.wasm`
(purpose `compute`, at most 16 MiB), the query store inside it. It contributes three
panels, seven commands and one edit context, `dataBinding`.

| Door                                                                              | What the plugin uses it for                                                                         |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `contributePanel`, `host.contribute.command`, `host.contribute.menu`              | three panels, seven commands, seven menu entries (the menu door is probed and skipped when absent)  |
| `host.contribute.editContext`                                                     | double-click on an element that carries this plugin's metadata; no canvas tools, the Bindings panel |
| `host.document.mutate`                                                            | every write; thirteen operations are used, none of them a delete                                    |
| `host.document.meta`, `collection("pages")`, `hitTest`, `elementGeometry`, `tree` | the active page; the story of a frame just created; frame bounds; the kind of an element            |
| `host.document.placeholders`                                                      | list this plugin's fields before a refresh or a data-set apply                                      |
| `host.document.frameChain`, `onDidChange`                                         | read a thread of frames; paginate again when a change has `reflow` set                              |
| `host.selection.get` / `set`, `host.text.caret`                                   | where a new field or binding goes; select a created frame                                           |
| `host.network.requestConsent`, `consentedOrigins`                                 | per-origin consent before a fetch                                                                   |
| `host.dataProviders.register`                                                     | publish a query result to other plugins                                                             |
| `host.shell.pickFile`, `saveFile`, `openPanel`                                    | import CSV and XML, export XML, open a panel                                                        |
| `host.supports`, `host.log`                                                       | probe optional doors; logging                                                                       |

The wasm file does not go through a host loader, but it is first asked of the host's module
door (plugin-sdk ADR 326; `hostWasm` in `packages/data-bundle/src/bin-url.ts`, which asks
`host.modules` where the host wires a module backend, `modules@1`). The engine is imported from
`../bin/data_js.js`, the `wasm-bindgen --target web` glue; its `.wasm` is the host's copy,
fetched with its Subresource Integrity, when the host serves one, else the file next to the
glue. The publish workflow stamps the artifact's sha384 into the published manifest and uploads the wasm to the module host
(`paged-plugin integrity` / `modules-upload`, plugin-cli 0.1.6). All of them are in the files
the npm package lists, so an application serves the installed package's `bin/`; the editor
copies it into its build output.

The plugin offers two things to others: the published data set described above, and the
exports of `@paged-media/data`, among them `createSession`, `bootEngine` and `storeHandle`.

## Build and test

- `bash scripts/build-wasm.sh` builds
  `data-js` for `wasm32-unknown-unknown`, runs `wasm-bindgen --target web` into
  `packages/data-bundle/bin/` (ignored by git) and `wasm-opt -Oz` when installed. It fails
  above 100 MB, and when the installed `wasm-bindgen` differs from the one in `Cargo.lock`.
- Rust: `cargo test --workspace`; `cargo run -p data-conformance --bin coverage-gate`.
  `deny.toml` allows crates.io as the only source and a fixed list of licences.
- TypeScript: `pnpm test` runs the import lint, then `bun test` in both packages. The bundle's
  unit tests use hand-written fake hosts and fake engines. `test/engine-real.spec.ts` loads
  the built wasm; when the file is absent it is skipped, or fails if `REQUIRE_REAL_ENGINE=1`.
  `test/pipeline-real.spec.ts` and `test/store-real.spec.ts` (`bun run test:e2e`) drive the
  real wasm and its store; `test/store-browser.spec.ts` the same in headless Chromium under
  the editor's headers. They fail instead of skipping under `REQUIRE_REAL_ENGINE=1`
  (`REQUIRE_REAL_BROWSER=1` for the browser lane).
- CI (`.github/workflows/`), on pushes to `main`: `rust.yml` runs format, clippy with
  warnings as errors, the two `cargo tree` checks, `cargo-deny`, the tests, the coverage gate
  and the wasm build; `vitest.yml` builds the wasm, runs the import lint and vitest;
  `publish.yml` builds the wasm and the bundle and publishes a version not yet on npm under
  the `canary` tag. In `rust.yml` and `vitest.yml` the test commands end in `|| true`, so a
  failing test does not fail the job; the other steps do.
