# Status

> Status as of 2026-11-18, commit `2b5cd5b4b`: the last time this page was brought up to date. The
> live, tested state of every capability is the capability record,
> [docs.paged.media/state](https://docs.paged.media/state/).

What `paged.data` ships and what it does not, read from the code on `main` at
`@paged-media/data` 0.1.0-canary.17 (2026-10-17). The bundle declares
`@paged-media/plugin-api` and `@paged-media/plugin-sdk` `>=0.2.45-canary.0` as peers; its tests
run against `@paged-media/canvas-wasm` 0.71.13 and the 0.2.58-canary.0 contract. How the parts
fit is in [`architecture.md`](architecture.md); the analysis behind the 2026-10-05 round of
work, with file and line references and its outcome at the end, is
[`design/analysis-2026-10-05.md`](design/analysis-2026-10-05.md). What each canary added is
under [Releases](#releases).
"The session" below is the object returned by `createSession`, which the package exports.

## Direction

[PM-0015](../../../docs/adr/PM-0015-data-and-actions-are-platform-layers.md) (2026-10-24) makes
data a platform layer. Bindings move into the engine's model and the data crates into
`engine/core/crates`. Modules and extensions reach data through a `data@1` door, and
transforms and asset actions run in the engine's script interpreter. On `main`:

- the measured spike ([`design/turso-spike-2026-10.md`](design/turso-spike-2026-10.md)) and the
  engine swap: the query store is Turso inside the data engine
  ([ADR 561](adr/561-turso-is-the-data-engine.md)), and DuckDB-WASM is gone;
- the engine-level crates and the session in `engine/core/crates/paged-data-*`; the engine
  reads a document's binding labels, guards its queries and applies property and variable
  bindings from the command line (`paged data bindings` / `apply`, core ADR 1014);
- the `data@1` and `actions@1` doors in the public SDK (extensions ADRs 343, 344), served by
  this module (`src/data-door.ts`): tables, typed records, row writes, bindings, changes;
- transforms ([ADR 562](adr/562-transforms-are-javascript-over-tables.md)), JavaScript over
  tables run in the sandboxed interpreter before the queries, on the engine's action registry
  (core ADR 1015).

- asset columns ([ADR 563](adr/563-asset-columns.md)): consented fetch, content-hash cache,
  the column's action chain, placed as a data URI;
  declared through the door too (`assetColumns`, `setAssetColumn`: an unknown query or field
  is refused, a change re-reads the query), from the Data panel's picture column editor;
- paged.sheet edits a table of the document's data in place through `data@1`.
- data issues ([ADR 564](adr/564-data-issues.md)): overset text in every story the data
  wrote into, text variables placed by Lower included (the host's frame chain, or the engine's
  measured wrap where the host lays out without fonts, through every frame of a threaded
  story, each run at its own size, the message saying it is an estimate; a table's overflow
  names its cells too; not checked: a text variable instance copied by hand into another
  story, and which cell of a table it is, for want of a host read, ADR 564), a missing or too
  coarse picture (asset columns, and plain links through the host's
  placed-image read), an empty or failed value, records a flow left out; served as `data@1`
  `issues()`, published to Problems, summed up in the Data panel.
- the Data panel's drops (editor ADR 291) through `data@1`: a field onto a frame (`place`), a
  query as a table into a text frame's own story (`placeTable`; an update swaps it there and
  keeps the frame), a record onto a group or a frame (`placeRecord`: each `<<field>>` of its
  text frames becomes a variable at that record, found by the engine's `placeholder_spans`
  and written by its variable writer in one batch and one undo step (`paged_merge::variable`,
  PM-0023 D9), a `<<@field>>` in the text an inline frame with that record's picture, as high as its
  type (engine ADR 1385), and a graphic frame named `<<@field>>` that record's picture; the record is saved, so a
  refresh keeps it; over a query with a key it is placed by its key and follows it, data ADR
  568, extensions ADR 1113), a view saved from the grid's filter and sort (`saveView`: a query
  the engine compiles and compiles again when its base changes, `src/query-defs.ts`, data ADR
  568), a record previewed on a copy of the page in view, written there by the engine's writers, and placed only by Place this record (`src/candidates.ts`, data ADR 569), and the first run's sample data (`loadSample`: a made-up product list
  as `sample_products` and the query `sample`; `src/drop-place.ts`).

The Data panel and the bind popover (editor ADRs 291, 292) are built in the editor
(`apps/canvas/src/panels/data/data-panel.tsx`, `packages/shell/src/catalog/bind-popover.tsx`) over
the data door. The record templates library and the pagination inspector that editor ADR 291
left to this module are built as its own panels (see Shipped). `paged data apply` writes every
binding kind headless (core ADR 1014, amendments 3 to 6); a document asset id (`asset:<id>`) is
placed from the bytes a `.paged` carries, and stays `notHeadless` for an IDML input or a `.paged`
without that asset, with a reason naming which. A record
flow is paginated by the engine into one frame per page, on the pages it adds, and replaces the
flow an earlier apply or the editor placed. A remote image uri is fetched only for an origin the
run lists with `--allow-origin` (exact `scheme://host[:port]`; redirects, at most 3, only to
listed origins; plain http only for localhost; 50 MiB and 30 s; no cookies, credentials or
proxies), the per-run form of the editor's per-origin consent (editor ADR 218). Without the flag it
stays `notHeadless`, and the reason names the flag.

A saved `.paged` carries its asset columns' pictures: one part per content hash and an index
(`assets/<sha256>`, `assets.json`; ADR 563, amended 2026-10-28), written on save, deduplicated,
stale parts deleted. A document opened elsewhere reads them from its parts instead of fetching. IDML
exports still link. An `asset:<id>` image value is placed from those parts, in the editor and by
`paged data apply`.

## Shipped

- **A data template of its own** ([ADR 574](adr/574-a-template-is-a-document-its-pages-are-a-result.md),
  2027-01-02). The editor's Data application begins with the choice of a template (two samples, a blank
  page, a Paged project or an IDML document) and then of its data. A panel leads over the bindings and a
  look at single records to the pages, which are made in a copy and shown beside it. They leave as a
  project, a PDF or print, and the template keeps its pages, its bindings and its data. Other data is one
  undo step and changes no page. Which column fills a field of another name is kept in the query, where
  the full editor and `paged data merge` read it too. Not kept: how many records stand on a page and their
  spacing. Only the first page with text fields is repeated.
- **The workflow is legible (ADR 566, 2026-11-14).** The Bindings panel opens with six steps,
  Connect source → Choose records → Bind fields → Preview variants → Validate → Publish, each
  saying its state and going there. A record scrubber (Previous, Next, a slider, a record
  number) replaces the stepper. **Find outliers** ranks the records most likely to break the
  layout — missing values, the longest text per field, pictures of unusual proportions — and
  **Check for overflow** renders the longest and notes those that overset; a row previews its
  record. The binding badges are the editing aid **Data bindings**. The panel's words are
  sentence case (F-46).
- **The session is saved with the document** (since 2026-10-05). Sources, queries,
  binding definitions, data sets, the locale, pinned bindings and the imported CSV text are
  written to this plugin's `session` container part (`paged/media.paged.data/session.json`,
  declared in `contributes.partTypes`) after each change and before every save. An imported
  file over 64 KiB is written once as `data/<hash>.csv` and the session names it by hash.
  Opening a document restores its session: the recipe through `DataEngine.load_payload`, the
  data into the store when it is first used, remote sources as inert descriptors (nothing is
  fetched on open). The restore checks the document: placed fields are found again, and a
  table whose label no longer names its binding is reported. Opening another document drops
  the previous session first. On a host without container parts the Sources panel says the
  session is not saved.
- **Sources** (local formats since 2026-10-06). The Data sources panel imports CSV, TSV, JSON
  (an array or newline-delimited), Parquet and Excel `.xlsx` (one worksheet per source; the
  panel switches worksheet) as one table per source in the engine's query store (ADR 561).
  Every format is read in Rust (`data-store`): a CSV's delimiter is sniffed (`,` `;` tab
  `|`), each column typed from its fields — integer, a decimal that keeps its scale
  (`1234.50`), real, boolean, date, timestamp, else text; a leading zero or a `+` keeps a
  column text — and the file is also kept as written for Data Merge; JSON keeps its keys in
  file order and a nested value as its JSON text; Parquet reads snappy, gzip, brotli and lz4
  pages (not zstd); XLSX keeps `data-xlsx`'s per-column types. Imported files are saved
  with the document like CSV (inline up to 64 KiB, else `data/<hash>.<ext>`). File ▸ Import
  and a drop route `.json`, `.ndjson`, `.jsonl` and `.parquet` to the plugin
  (`contribute.importer`). A remote URL (CSV, TSV, JSON or Parquet) can be added as a
  descriptor; Load calls `fetch` only for an origin the host reports as consented and loads
  the bytes as a table, like an imported file.
- **Queries** (since 2026-10-06; SQLite's dialect since ADR 561). The Data query panel has a
  SQL field with the store's diagnostics (error class, line and column in the query as
  written, an unknown column or table located by its name), filter, sort and group builders
  that write SQL into it, a preview grid of the first 50 rows as a bound field displays them,
  and saving under a query id. Every query, typed or restored from a document, passes a guard
  (`src/query/sql.ts`): a conservative lexer that reads strings, quoted names and comments
  the way SQLite does, then an allow-list — exactly one statement with balanced brackets,
  starting with SELECT, WITH, FROM, VALUES or `(`, no statement keyword anywhere (PRAGMA,
  ATTACH and VACUUM included), and every table position a source table, a subquery or
  `generate_series` / `json_each` / `json_tree`. No file or URL table function and no
  `'https://…'` table name gets through. The guard asks the engine nothing. The store runs
  every user query on a `query_only` connection, so a write that got past the guard would
  still fail (that mode alone is not enough: a reader can lift it with PRAGMA, which the
  guard refuses). A failing query is a diagnostic for that query; the refresh carries on with
  the others. `test/store-browser.spec.ts` runs the shipped engine in headless Chromium under
  the editor's headers (CI: `REQUIRE_REAL_BROWSER=1`), and both lanes prove the same security
  matrix (`test/guard-matrix.ts`). The store answers as SQLite does on 24 of 25 oracle cases
  (`paged-data-store/tests/sqlite-sql`); an ordered aggregate (`group_concat(… ORDER BY …)`) is the one
  Turso 0.8.4 does not run.
- **Refresh policy** (since 2026-10-06, `src/refresh.ts`). Each source has one: manual; on open
  (the queries re-run when the document opens, and a remote source is fetched again only with
  a remembered grant); every N seconds (at least 15) for a remote source, only while its
  origin is consented, re-running the queries only when the content changed; never. A local
  file refuses the interval policy: a browser page keeps no handle to watch the file.
- **Bindings from the panel.** "Map fields…" lists the columns of the first source and
  creates one variable binding per chosen column. "Add binding" defines every binding kind:
  a variable field, an image or a barcode in the selected rectangle, a table with
  comma-separated columns, show/hide on the selected element, a style rule (condition and
  document style, on the selected table cell's column or the caret's story) and a record
  flow (fields per record, optional grouping) with a preview list of what it would place. "Lower to document" writes native content: a variable as a
  tagged placeholder field, an image through the engine's image writer (data ADR 551,
  amendment 2026-12-14), a barcode (EAN-13, UPC-A, Code-128, QR) as one closed vector path
  per dark module, scaled to the rectangle.
- **Refresh.** "Refresh data" runs the queries again (an unchanged result is recognised and
  not decoded again); "Refresh fields" rewrites the placeholder fields whose value changed in
  one back-to-front batch, which is one undo step, and skips pinned and overridden fields; "What changed?" lists the bindings whose resolved
  content differs from the previous report; a stepper previews the bindings against record N.
  Record N is the Nth row as the query delivers it when the query defines that order (an
  `ORDER BY`, or a scan of one table, which the store delivers in insertion order: an imported
  file's row order, as Data Merge numbers it), and the Nth by content when it does not (a
  join, a grouping, a set operation), so a re-delivery in another order changes nothing
  (`data-query` `result_order_is_defined`). An unindexed binding shows record 1. The
  stepper reads the record count and keeps its place in the session: it shows "1 / N" as
  soon as the query has run, and stepping a query that has not run runs it.
- **Sync review** (since 2026-10-05). Each binding in the Bindings panel shows its
  sync state (synced, stale, pinned, overridden, error) with Pin, Unpin and Accept source.
  Accept source re-links the binding and writes the source value at once. A binding that
  cannot resolve is `Error` unless it is pinned or overridden. Pinned and overridden
  decisions are saved with the session. "What changed?" also shows the row diff of each
  query since the document was last written from it: rows added, removed and changed (each
  changed cell before and after), the key rows are matched by, and which bindings each
  change reaches (`DataSession::row_diff`, built on `data-bind` `diff()`).
- **Per-record status** (2026-10-24; editor ADR 291). The data door's `recordStatus(query)`
  says which records are new and which changed since the document was last written from the
  query (Update document, a field refresh, a Data Merge), which are placed, and how many
  placed records are gone; each placement names the record it shows. The engine decides
  (`DataSession::record_status`, paged-data-session `record_status.rs`): records match by the
  key chosen in the Sync panel, else the first column unique in both results, else the whole
  row (a changed record is then a removal and an addition). Placed are a table's records, the
  record a single-record binding shows (the first, the record dropped on its design, or the
  record the preview stepper wrote into it), and the records page items carry in their labels:
  merged records (the merge label names its query) and record-flow frames (the paginator
  names each instance's row). The snapshot is saved with the session (2026-10-25): the
  payload's `applied` holds, per query, the key used and, per record, a 64-bit hash of its key
  and one of its content (no values; about 35 bytes a record), so after a reopen a record
  changed in the data reads as changed. The values of that result are saved too (2026-10-25,
  the payload's `applied_values`, a compact typed columnar form): the session part keeps
  them beside the recipe (`appliedValues`), inline up to 64 KiB of JSON, else as their own
  content-addressed part `data/<hash>.applied.json`, so the Sync panel's row diff ("What
  changed?") shows the values before after a reopen, and the reopened status is keyed as
  asked. A document saved before the values were keeps only the hashes: its row diff starts
  empty, and its snapshot cannot be keyed again (asked with another key than its own, or
  when its key no longer identifies the records, it matches by the whole row). Neither is in
  the document label's recipe. The canvas field markers label a frame with the record it
  shows (`#3`). A record stepped to in the preview stepper is placed: a variable, image or
  barcode binding the stepper wrote shows that record (`targets.stepped`, saved with the
  session), and a field refresh keeps it there; Lower writes each binding at its own record
  again (the first, or a dropped record's) and drops it. Property and visibility bindings the
  stepper applies through the object model are not tracked. The door's `query` also reads a query by its name, as the Data panel's grid does.
- **Rule editor.** A rule's condition is checked as it is defined: a parse error or a field
  the data lacks is shown and the rule is not defined. "Preview" lists the records that fire,
  through the same evaluation that applies the rule. The style comes from the document's
  own paragraph, character or cell styles. A paragraph or character rule styles the whole
  story when any record fires, or one paragraph per record from the cursor; a cell rule
  styles the fired rows' cells through `appliedCellStyle`.
- **Locales and field formats.** Locales are rows of one table in `data-core`
  (`LOCALES`): en, de, en-GB, de-AT, de-CH, fr, it, es, nl, with the CLDR values cited
  beside each row. The session locale is chosen in the Dataset panel; a variable field can
  take its own locale and a number, currency, percent or date pattern ("Format…" in the
  Bindings panel), which is written into the field at once unless it is pinned or
  overridden. The pattern is the field's own expression wrapped in a format function;
  per-field locales are saved in the engine recipe. The canonical value and every content
  hash stay locale-free.
- **Data workspace** (editor ADR 1245): one panel whose tabs are the six steps (connect
  source, choose records, bind fields, preview variants, validate, publish), each showing the
  parts that do it (what the sources, query, bindings, dataset preview, record templates and
  pagination panels were); Data layout's dock, its toolbar pill, the Data menu, the panel rail
  and every command that raised a data panel open it at that panel's step.
  Choose records opens with the output scope: the query or view the output reads, its records
  and the records of what it is drawn from; Data Merge, Repeat with data and the batch plan
  read it. Bind fields opens with the binding inspector: the selected frames' bindings, their
  value at the record shown, and their expression, missing policy, sync state and removal,
  edited through the object model. Validate opens with the review list: a refresh's changes and
  the issues together, grouped by cause, record, field or page; Show goes to the frame, and the
  list keeps its place while the user fixes it. Publish opens with the output check: the records
  the output reads and the publication contract as the engine checks it (approval, blocking
  problems) and, once it is met, Sign off: the host asks the person, the engine signs and the
  editor releases the document in its library (extensions ADR 1114, 2026-12-16). The six old panel ids are gone (2026-12-15): a host's profile or a saved dock
  layout that names one opens the workspace until 0.93.0.
- **Data set tools** (the workspace's Choose records, Preview variants and Publish): a column list for a query; a batch plan per
  record, per group or as one catalog; the session formatting locale; publishing
  a query result as a data provider, which other plugins can read when the host has a
  provider registry; a variables palette that captures the current values or one data set
  per record, applies a data set in one undo step (the engine's data set writer, every row
  in one batch, a row with nowhere to land reported), and imports or exports a variable
  library.
- **Eleven commands, nine menu entries, two panels, one importer** and a `dataBinding` edit
  context: double-click on an element that carries this plugin's metadata; no canvas tools,
  the data workspace. The panels are the data workspace and Data overview. Until a source
  exists, Bind fields and Choose records show one sentence and a button to Connect source; an
  action that cannot run says why instead of doing nothing. Data overview lists the plugin's
  own objects (sources, queries, bindings, data sets, variables), shows the picked item's
  property rows, which the host renders as property fields, and opens the workspace at the
  step where each kind is made.
- **The engine loads through the host's module door** where the host offers one
  (`host.modules` where `modules@1`; `hostWasm` in `src/bin-url.ts`). The data engine — the
  query store inside it, 10.9 MiB — asks the host where it serves its declared wasm and
  fetches it with its Subresource Integrity hash; with no door, no answer, a 404 or a
  mismatch it loads from the package's own `bin/`. The publish workflow stamps the wasm's
  sha384 into the published manifest.
- **The binding language**: 42 functions, arithmetic, comparison and `&`, with errors as
  values. The image and barcode bindings of the panel take an expression; so do all
  bindings defined through the session or in a batch job.
- **Lowering**: a table binding lowers to a native table; a visibility binding sets
  `elementVisible`; a rule applies a named style to a story range, to one paragraph per
  fired record, or to table cells.
- **A record flow over a live frame chain** (the session's `paginateChain` and
  `subscribeChainReflow`): the chain and its frames' heights are read from the document, and
  the flow is paginated again once a burst of resizes is quiet. A resize counts whether it is
  a `resizeFrame` or a drag of a chain frame's handles; the second needs a host that reports
  a gesture's reflow (core v0.71.13 through plugin-sdk 0.2.58). On an older host a handle
  resize re-paginates nothing; a move never does. No panel calls these yet.
- **Record templates** (the Record templates panel, `src/record-templates.ts`; 2026-10-24). A
  record template is the cell a record flow repeats: lines of a label and an expression, at a
  line height. The panel lists the document's templates with the flows using each; "New from
  selection" reads the selected text frames written as for Data Merge (each line one template
  line, `<<field>>` a field reference, other text kept as text; a `<<name>>` that is not a
  field name stays literal and is said); a rename moves the flows using the template; a
  delete is refused while a flow uses it; the preview fills a template with record N of a
  query (the engine's `preview_template`, in the order the stepper numbers records). The
  library is saved with the session.
- **Record flow pagination** (the Record flow pagination panel). A flow's template and its
  line height, group by, repeated and continued group headers and a group footer (`{count}`,
  and a sum, average, minimum or maximum of one field) are inline controls written at once.
  The summary beside them is the engine's pagination of the flow over the start page's margin
  box, one frame per page, as lowering places it: records placed of the total, records per
  page, headers repeated as continued, overflow, a record taller than a page. A flow's own
  repeated/continued header options now reach the paginator (before, every caller paginated
  with both on). Not offered, because the engine has none: keep-together of a group, a break
  before a group, per-group footers other than one aggregate row, the header height (16 pt).
- **The pipeline** (2026-10-24; the Data panel's Pipeline view, editor ADR 291, over
  [ADR 562](adr/562-transforms-are-javascript-over-tables.md)). The data door serves
  `pipeline()`: each source, transform and query in refresh order, with the tables it reads
  (a query's FROM and JOIN tables, read by the guard's own walk, `tablesRead` in
  `src/query/sql.ts`), a transform's source and parameters, a query's SQL, and the rows or the
  error of its last run (a guard refusal included). `defineTransform` refuses with the reason
  (a name that is not a table name, or is a source's or a query's; an empty source; an input
  that is not a source or a transform running before it; parameters that are not an object),
  and a transform defined through the door runs at once, so its step shows its rows or its
  error before the queries are refreshed. A define or a remove is announced as a change of the
  transform's table.
- **Headless batch.** `paged data batch` (the engine CLI), reads a JSON job with
  materialised query results and prints the paginated flow of each output document. A
  script evaluated in Boa can supply the locale, the parameters and the build.

## Universal binding and engine protocol 71

On `main` and published since 0.1.0-canary.11 (2026-10-11): built against plugin-api /
plugin-sdk 0.2.45-canary.0 and tested on canvas-wasm 0.71.1. Everything protocol 71 adds is
feature-detected (the engine's `textVariable` object kind); on 0.70 the bundle behaves as
before. The decisions are recorded as [ADR 558](adr/558-universal-property-binding.md) and
[ADR 559](adr/559-bindings-stay-indesign-compatible.md) (accepted, recorded 2026-12-12).

- **Property bindings** (ADR 558): any property `host.objects` can set, bound to an
  expression over a query, coerced in Rust against the target's schema row. One apply is
  one write by the engine's one property writer (`paged_merge::property`, PM-0023 D9; the
  one `paged data apply` uses), one undo step; 50 bindings on 50 frames measured at one host
  call (the engine resolves the selectors; it was 51). Record stepping, pin/link, the
  change report and data sets work over them. Visibility writes through the same writer.
- **Bindings in the document** (ADR 559): each binding on a page item lives in that item's
  label as well as in the `session` part. A `.paged` with its parts stripped, and InDesign
  2025's own re-save of one (`conformance/indesign-binding/`), reopen with every binding;
  only the data asks to be re-linked.
- **"Export as InDesign Data Merge template"**: IDML + UTF-16 CSV; InDesign 2025 opened the
  recorded template with fields `sku, name` and merged its three records.
- **paged.data's own objects** in `host.objects` (sources, queries, bindings, data sets,
  variables) and twenty-three typed commands (seven of them the inspection commands below, three the automation commands after them), including "Bind to data…"
  (`media.paged.data.bindProperty`, which the Bindings panel completes) and the Data Merge
  (`media.paged.data.merge`). A binding write (create, set, delete; the Bindings panel's
  "Bind" goes the same way) is one undo step: its element label and the document
  label naming the new session version land in one `host.objects` batch, and undo and redo
  move the session with the labels.

With engine protocol 71 (`test/protocol71-real-core.spec.ts`):

- **Variables are custom text variables** (ADR 559). A variable binding `k` is placed as the
  text variable `paged:k` (created in the batch that inserts its instance) by the engine's one
  variable writer (`paged_merge::variable`, PM-0023 D9), which `paged data apply` uses to set
  it too: at the caret, in the selected frame's story or in a fresh frame per variable on the
  active page, every variable of one Lower in one batch; a refresh (its values written by the
  same writer, back to front, one batch), a
  preview step or a data set switches it with one `Set` on `textVariableContents`, which
  re-bakes every instance (one undo step). The IDML has InDesign's own `<TextVariable>` and
  `<TextVariableInstance>`. InDesign 2025 kept the variable with its value through a save
  (`conformance/indesign-binding/recorded/bound71.json`), and paged restored every binding
  from the re-save and drove the variable again. An InDesign save re-spells the variable's
  `Self` (`dTextVariablenpaged-v_name`), so our variables are found by name. A document whose
  variables are placeholder fields keeps being refreshed through them; nothing is converted.
  The Data Merge template turns each instance into a `<<field>>` placeholder (InDesign merged
  it, `dm-template71.json`).
- **A new swatch is created in the apply's batch**: a literal colour no swatch has is
  minted in the same batch as the apply, so swatch and apply are one undo step.
- **Table rules write `appliedCellStyle` on `cell:` addresses** through the engine's one
  rule writer (`paged_merge::rule`, PM-0023 D9; the one `paged data apply` uses), the cell
  style created in the same batch (one undo step; the old path took two); a paragraph or
  character rule is one undo step and one host call too. The rule's
  label stays on the table's frame and names the table by its place in the story
  (`story:<id> > table`), because InDesign renumbers the table's `Self`.
- The document label is exported in `designmap.xml` (InDesign kept it, `bound71.json`) and
  a hidden item as `Visible="false"`; the 0.69 and 0.70 engines do neither (pinned,
  `property-real-core.spec.ts`).

Not done:

- Plugin objects as targets bind through their selector and live in the document label:
  `host.objects` has no `hostOf` door.
- A variable whose text instance was deleted keeps its definition (core refuses to delete a
  text variable that still has an instance, and a definition without one draws nothing); it
  counts as placed, so Lower does not insert it again.
- Text-variable reads cost one query plus one `objects.get` per variable on every field
  read.

- **Template fields** (editor plan G3; extensions ADR 335; `src/template-fields.ts`). Four
  module field kinds open parts of the data to a template's filler, each written through the
  lanes the panels use (so the engine checks every write against the session's role) and each
  refusing a value with one sentence:
  - `media.paged.data.record` `{ query, label? }`: which record of a query fills the
    document, a choice (`"1"` is the first record; `label` names the column the options show).
    The property and visibility bindings over the query move in one engine write, one
    undo step; the other per-record kinds follow through their preview lanes. The chosen record
    is saved with the session (`preview` in the session part), so a reopened document reads it.
  - `media.paged.data.bindingValue` `{ binding }`: a property or visibility binding's value,
    set by hand and pinned so a refresh leaves it; the control follows the property's type.
  - `media.paged.data.dataSet` `{ allowed? }`: which captured data set the document shows,
    applied as one batch; the applied set is saved with the session (`dataSet`).
  - `media.paged.data.variable` `{ name }`: a property or visibility variable by its name.

  The field kinds grant `text.edit`, `image.replace` and `item.visibility`; a binding that
  writes another property (a stroke weight) needs its permission in the field's grants, and a
  write to an item the template does not open is refused. A text variable and a picture are
  not module fields: they are text and image fields of their frames. `paged template check`
  compares stored rows only, so a filled record field's derived `recordCount` is no
  difference.

- **Catalogues** ([ADR 560](adr/560-template-fields-are-binding-targets.md), plan F8;
  `src/catalogue.ts`). A template's own text, picture and visibility fields are binding
  targets: the Bindings panel's "Template fields" section, or the typed command
  `bindTemplateField { field, query, expr, invert? }`, binds one to an expression over a
  query (checked against the query; kept in the session part as `catalogue`).
  `runCatalogue { query?, template?, mode?, by? }` (the panel's "Make catalog") copies the
  template page once per record (`perRecord`) or per group of `by` (`perGroup`) and fills
  every copy's fields from its record: the engine decides each value (`plan_catalogue`,
  typed by the field's kind, refused when the template's `required` or `maxLength` forbids
  it, which refuses the whole run before anything is written), and the bundle writes them as
  the template form does. A second run replaces the copies of the first; the template page
  holds the first instance. Two undo steps when pages change (pages, then fields).
  `templateFieldTargets` lists the fields with their bindings. A filler may run it where the
  author's page policy opens the template page (`{ "allow": ["document.pages"] }`): the
  engine asks `document.pages` of the page removed or duplicated, and the copies inherit
  the grant; the first run is an author's (it marks the template page with this plugin's
  page label). The Template panel's "This page" section sets the page grant. Two limits stay,
  with their reasons: a page whose stories hold a table, an anchored object or a footnote
  cannot be copied, because the engine's `duplicatePage` refuses a story holding an object
  with an id of its own (a copy would put that id in the document twice; re-minting those ids
  is engine work, shared with `duplicateElements` and snippet paste, core
  `paged-mutate/src/apply/duplicate_page.rs`); and module fields are not catalogue targets,
  because the engine's catalogue plan (`plan_catalogue`) types each value by a core field
  kind and has no type for a module's value, which the data@1 binding work is redesigning
  (the catalogue's targets follow it there).

- **Inspection commands** (plan G4). Typed, read-only: `previewQuery { sql, limit }`,
  `checkExpression { expr, query? }`, `refreshDiff`, `previewRecordFlow { binding }`; and the
  variable set's `captureEveryRecord`, `exportVariableLibrary` and `importVariableLibrary`,
  which change the session, never the document.
- **Automation commands** (plan G4). What the Node CLI's `apply`, `merge` and `generate`
  drive the data through, so a script reaches every step: `importSource { bytes, fileName,
name?, sheet? }` (CSV, TSV, JSON, Parquet or XLSX bytes as a source, the panel's import),
  `defineBinding { id, kind, query, … }` (a variable, image, barcode, visibility, table or
  rule binding, the Bindings panel's own paths), `defineProperty { id, selector, path,
query, expr }` (an expression property binding, which `apply` writes with the session
  bindings: `paged-node apply --plugins` sends a `property` binding with an `expr` here) and
  `planBatch { query?, mode, by? }` (the units of a per-record, per-group or one-catalogue
  batch, from the engine's batch plan).
  `merge` also takes `imageBase` and `imageFields` and answers `undoSteps` and
  `oversetRecords`, so a batch can merge one unit, write it and undo back to the template.

## Limits of what is shipped

- **Saving the session follows undo** (engine protocol 69, core v0.69.0;
  `src/doc-label.ts`). Each session version is written once as `sessions/<hash>.json`
  and the document's own label (`setDocumentMetadata`, undoable) names the live one. The label rides the batch
  of the document write that made the change (a lower, a field refresh, a merge), so both
  undo together; the write's own options ride with it (since 2026-12-01: an `amend` joins,
  and a step `label` names, the step the labelled batch makes). A change no write carried takes no undo step: `session.json` records the
  version the label named when it was written (`base`), and a reopen reads `session.json`
  while the label still names that base, else the version the label names. An undo that
  takes the label back reloads the version it names without rebooting the engine (the store
  keeps its tables through `load_payload`; a source whose saved data differs is loaded
  again). Data parts are then
  never collected (an undo can bring back a session that names them), and old versions are
  kept. Verified on the v0.69.0 engine (`test/protocol69-real-core.spec.ts`); the count
  budgets carry a protocol-69 variant (`onLabelled`, `test/perf/harness.ts`): a write from
  data carries one more op, the label. If the engine refuses the label op, the write goes
  again without it and the session stops labelling (then container parts take no part in
  undo: what a binding writes undoes as usual, the session part does not).
- **Data that cannot be written is not left out in silence.** When the session part or the pictures
  of the asset columns cannot go into the document, the will-save listener rejects with the reason
  and the editor asks the person (editor ADR 1259): on a save, a copy and a switch to another
  document. A PDF export is refused. The Data sources panel gives the same reason, and the next
  save tries again.
- **The Bindings panel binds over the query picked under "Records from"**: all rows of any
  source, or a query saved in the Data query panel. Until a source exists it shows an empty
  state that links to Data sources. The demo-binding buttons are gone.
- **Dataset preview's batch is a plan.** "Plan batch" paginates a record flow over a nominal
  frame chain and makes no pages in the editor; output documents come from the batch
  automation tools.
- **CSV, TSV and XLSX are not routed from File ▸ Import.** paged.sheet claims the same
  extensions and the editor's importer registry gives a contested extension to the first
  bundle that registers it; paged.data loads first, so claiming them would take the import
  away from the spreadsheet plugin. They are imported from Data sources ▸ Import file….
- **Tables and barcodes are updated in place.** A table is placed by the engine's one table
  writer (`paged_merge::table`, [ADR 551](adr/551-compiled-to-native-content.md), amendment
  2026-12-14), the one `paged data apply` uses: a re-lower swaps the table inside its own frame
  and story in one undo step, the table's id kept in the frame's label, so after a reopen too.
  A labelled frame whose table is gone is replaced by a fresh frame on its page and top-left.
  A barcode is drawn by the engine's one barcode writer (`paged_merge::barcode`, same
  amendment), on its frame's page whatever page is active; every module is stamped, so a
  re-lower or preview step removes the whole previous symbol in the batch that draws the new
  one, after a reopen too. A new table still goes into a new frame at a fixed inset on the
  active page, with column widths estimated from character counts.
- **Sync review limits.** Accepting the source of a table only re-links it: a table is
  written again as a whole when lowered ([ADR 551](adr/551-compiled-to-native-content.md)),
  so the panel says to lower it. Nothing marks a field `Overridden` when a user types into
  it; only an applied data set does. The row diff's "before" is recorded when the document
  is written from the data (a lower or a field refresh), not when it is saved; it is saved
  with the document (its values, editor ADR 291), so a reopened document diffs against it.
  A document saved before 2026-10-25 reopens with every row new. Which bindings a change reaches is read
  from the fields their expressions name; a per-record binding is reported whenever rows
  are added or removed, because the record it shows can move.
- **Record flow writes frames** (`src/flow-writer.ts` paginates, the engine writes:
  `doc.dataCompose({ binding, page, flow })`, engine ADR 1014 amendment 7). Lowering a record
  flow places one text frame per paginated frame in the active page's margin box, adding pages
  after it as the flow needs them. The frames are not threaded, so the paginator's breaks
  hold. A re-lower replaces the frames and the pages it added, one undo step. A record's height is still its
  field count times a line height, not a measured layout
  ([ADR 554](adr/554-record-flow-pagination.md)).
- **Data Merge** (the engine's `paged-merge`, engine ADR 1350; `src/merge.ts` hands it the
  records and the session's choices, [ADR 567](adr/567-the-merge-is-the-engines.md);
  `docs/design/oracles.md` §2). The merge reads the `<<field>>` text frames (and the chosen
  image rectangles, InDesign's own image placeholders, and pictures standing in the text) of a
  page and merges every record,
  Single or Multiple Records, matching InDesign on all 8 recorded fixtures — the same merge
  `paged data merge`, scripts and the servers run. The limits:
  - It merges into the current document, keeping the template page or consuming it.
    "Merge to a new document" (`destination: "newDocument"`) copies the document through
    the host's documents door (contract 0.2.41 and later), opens the copy (the host asks
    before unsaved edits are discarded; keeping them cancels the merge) and consumes the
    template there. The editor implements the door (editor ADR 219). A host without the door
    refuses it and says so. `runRecordFlowBatch`
    returns paginated units, not documents.
  - Merged frames are minted fresh: core refuses to copy a frame whose story holds a
    hyperlink (every Data Merge placeholder is one), and a duplicated page shares its frames'
    stories. Story-level formatting is copied, and so is the frame's own formatting (object
    style, fill, stroke, inset, text frame options, corners, effects: every frame property
    the template sets except its place, threading, layer and lock). Formatting that varies
    inside the template story stays with the text it stands on, and a field's value takes the
    look of its placeholder (engine ADR 1350, amendment of 2027-01-02). A text with several
    looks is overset only where the layout says so: the host's measure by words knows one font.
    What a whole text sets alike is taken over from a list (`COPIED_TEXT_PATHS`: styles, font,
    style, size, leading, tracking, color, justification, spacing and indents), so an
    underline or tab stops over the whole of a text are not, unless a style sets them.
  - Consuming the template deletes its frames with their stories (`deleteFrame { withStory }`,
    engine ADR 200, amended 2026-11-18), the placeholders' hyperlinks with them; an update
    (a re-merge, a record flow, a table) deletes what it wrote the same way. The merged
    document's IDML export leaves nothing of the template out, and one undo brings the
    template back ([ADR 566](adr/566-the-variable-data-workflow-is-legible.md), amendment of
    2026-11-18).
  - Scripts start it with the typed command `media.paged.data.merge` (flat options: `query`,
    `mode`, `arrange`, spacings, `template`, `destination`, …), the same path as Data ▸
    Merge records into the document (`src/merge-command.ts`).
  - A merge that needs new pages takes two undo steps (pages, then content) on engine 68,
    because a page minted in a batch cannot be named. On protocol 69 the pages are named in
    the batch and the merge is one batch (falling back to two if the engine refuses). A
    merge that fits the template page takes one. Overset words are measured with one
    `measureStrings` call per face and size where the host has it, else per word.
  - Added pages have zero margins (insertPage and duplicatePage do not carry them).
  - Before engine protocol 70, core's IDML import misread a template whose lines are bare
    placeholders: the paragraph mark landed two characters into the next placeholder. Core
    0.70 fixed it; `test/merge-real-core.spec.ts` pins the defect below protocol 70 and the
    fix from it.
- **Lowering costs.** A table lower is one batch and one undo step (frame, table, cells and
  label, addressed through core's batch handles; budget W1 in
  `test/perf/perf-budgets-commands.spec.ts`). "Place bindings on the page" plans every
  variable first and places them in one batch, so 20 variables are one mutate and one undo
  step (budget W5, was 20); a batch core refuses falls back to one mutate per variable.
- **Engine fixes that protocol 69 brings** (core v0.69.0): typing at a field's edge lands beside the field, and undoing a
  `deleteRange` puts its runs and fields back. Their tests were expected failures against 68;
  the workspace engine has both fixes, so they are plain tests. The IDML import's paragraph mark between
  adjacent placeholders is fixed from protocol 70, whose IDML import includes the
  plugin-publish fix (Data Merge, above).
- **Fields at the caret.** A field placed at the user's caret sends the caret both as
  `offset` and as `insertField.contentOffset`: an engine on protocol 69 converts the caret
  unit and places it right in any paragraph; an older engine ignores `contentOffset` and the
  field lands early after the first paragraph.
- **Images** are placed in the editor from a URL, a path or an asset id the document carries.
  Inline bytes are skipped there.
- **Remote sources.** A `credentialRef` can be stored on the descriptor, but nothing
  resolves it and the fetch is made without it. The editor's page policy cannot follow
  consent grants (a header CSP is fixed at load). Since editor ADR 218, a deployment lists
  exact data origins at build time (`PAGED_DATA_ORIGINS`); only those are reachable, and still only after consent. The public
  build lists none. The consent dialog says when an origin stays blocked, and the failed fetch
  says so on the source.
- **Smaller gaps.** The column list is built with an empty metadata sidecar, so every column
  shows as undocumented. The variable-library XML was not checked against the application whose
  format it follows ([ADR 557](adr/557-variables-and-data-sets.md)).
- **Tests gate CI since 2026-10-05.** A failing Rust or TypeScript test fails its job, both
  lanes run on pull requests, the TypeScript lane typechecks and runs with
  `REQUIRE_REAL_ENGINE=1` (the store is inside the engine), and the coverage gate requires every
  registry-mapped test to have run and passed. Publishing waits for both lanes on the same
  commit, runs the tests again, and fails when the package's inputs changed since the
  published version without a version bump (`scripts/package-hash.mjs`). When this round of work
  started there were 204 Rust tests (one skipped: the oracle skeleton) and 112 TypeScript
  tests in 22 files, of which one file booted the real engine and none the real DuckDB. At
  `9077269` (by grep) there are 293 Rust `#[test]` functions plus property tests and 52
  TypeScript test files; 10 spec files run against the real core host and 11 against the
  real store, one of them in headless Chromium (`test/store-browser.spec.ts`). The InDesign
  Data Merge recordings and native SQLite results are replayed in CI
  ([`design/oracles.md`](design/oracles.md)).

- **Performance is measured and pinned since 2026-10-05.** Count budgets are pinned:
  - Bundle side, against the real core host and the real data-js wasm with its store:
    `packages/data-bundle/test/perf/`.
  - Engine side: `data-conformance/tests/perf_counts.rs`, through the `perf-counters`
    feature. The shipped wasm exports `perfCounters()`.
  - Criterion benches trend the wall clock.

  After the optimisation round: a 100-field refresh is 1 mutate and 1 undo step (was 100);
  a burst of 200 reflow events costs one chain read and one pagination (was 200); a 1-cell
  data change re-resolves only the bindings whose inputs changed (10 of 50 in the workload,
  was 50); a 10k-row table resolve allocates no sort keys (was 288,478); an unchanged result
  delivered again is not decoded. The 57-record merge is pinned at 2 mutates and 2 undo
  steps (W8).

  The "1M-row DuckDB" gate the records cited now has a lane. It is opt-in and trended, not
  gated, and measures a 1M-row CSV to a grouped RecordSet in 0.37 s. Bringing the full 1M rows
  into the engine costs about 2.1 s. Numbers and the ranked fixes:
  [`design/perf-baseline-2026-10-05.md`](design/perf-baseline-2026-10-05.md).

## Not built

- Arrow IPC across the wasm boundary ([ADR 014](adr/014-data-provider-arrow-seam.md)). A
  refresh now hands query results to the engine as typed column buffers, one copy per column
  (`queryColumns` and `ingestColumnBatch`), not as one object per cell; the IPC format itself
  is not used.
- Database sources, SQLite included. `attach_plan` describes an attach in Rust; nothing
  performs one (see the gaps found in step 6 below).
- Reading a governed table and its metadata sidecar from a location, and applying a
  graph-data variable. Their registry rows are `planned`.
- A Node binding for the batch runner (registry row `planned`); the CLI is the native route.
- Raster barcodes; an exporter contribution.

## Host gaps found while saving the session

Each was checked against the installed contract (plugin-api 0.2.39-canary.0) on 2026-10-05;
the document label has since been released.

| Gap                                                                              | Class                                        | Effect here                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Container parts are not undoable (`PartsSurface.write`/`delete`, "Not undoable") | not modelled in core (shared with paged.web) | on an engine before protocol 69 the session part does not follow undo; from 69 the document label names the session version and undoes with the write (Limits, first item)                                                                 |
| No document-scoped plugin label: `setMetadata` takes a leaf `ElementId` only     | not on the wire                              | the session's hash cannot be recorded in an undoable place of its own; lowered content carries it instead. Released in the engine as `setDocumentMetadata` (core v0.69.0); the plugin uses it where the engine has it (`src/doc-label.ts`) |
| Window ▸ Bindings is greyed outside the `dataBinding` edit context               | host UI                                      | the Bindings panel opens from Object ▸ Insert data binding… or the command palette                                                                                                                                                         |

## History

Older release and pending-release records, kept as they were written.

### Gaps found in step 6

Measured on 2026-10-05 against DuckDB-WASM 1.29.0 (engine v1.1.1), the shipped EH variant.
DuckDB is gone since ADR 561; the rows stay as the record of why.

| Gap                                                                                                                                                                                                                                                                                                          | Class                                    | Effect here                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DuckDB's `excel` extension has no wasm build for v1.1.1 (extensions.duckdb.org answers 404); `spatial` (GDAL, `st_read`) exists but is 22.8 MB of wasm                                                                                                                                                       | engine limitation (third-party)          | XLSX is read by `data-xlsx` (calamine, MIT): data-js grew 762,486 → 1,137,695 bytes (+375 KB)                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `sqlite_scanner` loads offline from a same-origin repository (1.6 MB, signed), and `ATTACH … (TYPE sqlite)` succeeds, but every read fails "unable to open database file": SQLite's own VFS cannot see DuckDB-WASM's registered files                                                                        | engine limitation (third-party)          | no SQLite import; `attach_plan` is not executed (it would attach nothing readable). Options: a newer DuckDB-WASM, sql.js (MIT, about 0.65 MB), or a read-only SQLite reader in Rust                                                                                                                                                                                                                                                                                                                                                                             |
| Contested importer extensions go to the first registrant, with no per-file choice                                                                                                                                                                                                                            | host UI                                  | CSV/TSV/XLSX import stays in the Sources panel                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| A page CSP cannot follow runtime consent grants; following them needs a fetch door outside the page's policy (`host.network.fetch` plus a broker origin or proxy)                                                                                                                                            | no plugin door + host UI                 | remote sources reach only origins a deployment lists (editor ADR 218)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| A local file cannot be watched from a browser page                                                                                                                                                                                                                                                           | platform                                 | file sources refresh on open or by importing again; interval is refused                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| The shipped eh build has no parquet or json extension; DuckDB loaded them on first use from extensions.duckdb.org, which the editor's CSP (connect-src 'self') refuses — the worker trapped ("unreachable") on Parquet, JSON and XLSX (`read_json`) imports, while the Node lanes passed by downloading them | engine limitation (packaging) + host CSP | FIXED 2026-10-06: the package ships both (json 696,809 B, parquet 2,803,379 B, DuckDB Labs-signed, MIT, SHA-256 pinned by `scripts/vendor-duckdb.sh`) in `bin/duckdb-ext/v1.1.1/wasm_eh/`; `bootDuckDB` points `custom_extension_repository` there and turns autoinstall off before the configuration lock. The browser lane imports JSON, NDJSON, Parquet and XLSX with no off-origin request; the Node lanes load the same files through a local-only `XMLHttpRequest` and refuse every other URL. The data plugin's wasm is now 40.6 MB of the app's 94.7 MB |

### Releases

What each published canary of `@paged-media/data` added, from the first that ships DuckDB. The
publish workflow skips a version already on npm, so a merge that leaves the version unchanged
publishes nothing.

| Version         | Published                      | Added                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0.1.0-canary.17 | not yet (a merge publishes it) | A record flow paginated over a live frame chain re-paginates when a chain frame is resized by its handles, not only by `resizeFrame`, on a host that reports a gesture's reflow (core v0.71.13, plugin-sdk 0.2.58). Data Merge reads a template's page-local bounds from the geometry on engines that report a page's origin (no hit-test probe) and no longer copies the knocked-out drop shadow core v0.71.13 reports on every frame. The real-core tests move to canvas-wasm 0.71.13 and the contract to 0.2.58-canary.0; peers stay `>=0.2.45-canary.0`. |
| 0.1.0-canary.16 | 2026-10-13                     | Record N is the Nth row in the order the query defines; the preview stepper and Data query's Preview work as soon as the query has run; merged frames keep the template frame's own formatting; Data Merge as the typed command `media.paged.data.merge`; a barcode re-lower or preview step draws the new symbol before removing the old one, in one batch (protocol 71 refused the old order).                                                                                                                                                             |
| 0.1.0-canary.15 | 2026-10-11                     | The data engine and DuckDB load their wasm through the host's module door, with integrity, and fall back to `bin/`; the published manifest carries each wasm's sha384.                                                                                                                                                                                                                                                                                                                                                                                       |
| 0.1.0-canary.14 | 2026-10-11                     | Messages a user sees say what happens in plain words instead of naming internal tracker or decision ids.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 0.1.0-canary.13 | 2026-10-11                     | Data overview: an intro, an empty line per kind naming the panel that makes it, and "Open in …" per row.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 0.1.0-canary.12 | 2026-10-11                     | The panel pass: empty states, the "Records from" picker, "Plan batch", no dead clicks, command titles that name their panels, no menu rows that duplicate the host's.                                                                                                                                                                                                                                                                                                                                                                                        |
| 0.1.0-canary.11 | 2026-10-11                     | Universal binding (property bindings, bindings in element labels, the Data Merge template export, paged.data's own objects and typed commands in `host.objects`, their property rows as host property fields) and the protocol-71 consumers (text variables, the swatch created in the apply's batch, table rules on `cell:` addresses); engine canvas-wasm 0.71.1, contract 0.2.45. Peers `>=0.2.45-canary.0`.                                                                                                                                              |
| 0.1.0-canary.10 | 2026-10-06                     | DuckDB in the package, with its json and parquet extensions; the session saved with the document; local formats, remote sources, the query panel and its guard, refresh policies; sync review, the rule editor, locales; record flow frames, in-place re-lowering and Data Merge; the protocol-69 consumers (core v0.69.0, contract 0.2.41). Peers `>=0.2.29-canary.0`.                                                                                                                                                                                      |
