# Architecture decision records

An ADR records one load-bearing decision that has already been made: what was decided, what
in the code shows it, and what it obliges other code to do. It is a record, not a proposal.
When the code stops matching a record, the body is left as it is and a dated amendment is
added at the end.

ADR numbers are unique across the paged-media repositories, so a number names the same
record wherever it is cited. New records in this repository use 550–599. Records 014 and 015
predate that scheme and keep their numbers. Records 550–557 were written on 2026-10-02 from
the code as it stood, for decisions made earlier; their status says so. Records 558 and 559 were
decided on 2026-10-06, shipped on 2026-10-11 and recorded from the code on 2026-12-12.

| ADR | Title | Status |
|---|---|---|
| [014](014-data-provider-arrow-seam.md) | The data-provider seam: `RecordSet` = Arrow IPC, no `arrow-rs` (D-09) | Accepted (amended 2026-10-02 and 2026-11-01: not an isolation matter any more, PM-0017) |
| [015](015-duckdb-wasm-vendored.md) | DuckDB-WASM 1.29 vendored as paged.data's query engine | Superseded by 561 (2026-10-24) |
| [550](550-own-binding-language.md) | The binding language is the plugin's own, stored as source text | Accepted, recorded retroactively 2026-10-02 |
| [551](551-compiled-to-native-content.md) | Bound content is compiled to native document content through a pure intermediate form | Accepted, recorded retroactively 2026-10-02 (amended 2026-11-18: content is placed on its frame's page) |
| [552](552-binding-is-a-recipe.md) | A binding is a recipe stored in the document; resolved values are committed content | Accepted, recorded retroactively 2026-10-02 (its 2026-10-06 amendment in effect, ADR 559) |
| [553](553-non-destructive-refresh.md) | Refresh is non-destructive: five sync states over content hashes | Accepted, recorded retroactively 2026-10-02 (amended 2026-12-12: review before refresh, PM-0023) |
| [554](554-record-flow-pagination.md) | Record flow is paginated by the plugin over a host-supplied frame chain | Accepted, recorded retroactively 2026-10-02 (amended 2026-12-12: composition is the engine's, PM-0023) |
| [555](555-batch-reuses-the-engine.md) | Batch generation reuses the interactive engine | Accepted, recorded retroactively 2026-10-02 (amended 2026-12-12: documents from composition and runs, PM-0023) |
| [556](556-secrets-never-enter-the-plugin.md) | Secrets never enter the plugin | Accepted, recorded retroactively 2026-10-02 |
| [557](557-variables-and-data-sets.md) | Variables and data sets are a projection over bindings | Accepted, recorded retroactively 2026-10-02 (amended 2026-11-01: the isolation reason is retired, PM-0017; its 2026-10-06 amendment in effect, ADR 558) |
| [558](558-universal-property-binding.md) | One universal binding: `Binding::Property` over any addressable property | Accepted, recorded retroactively 2026-12-12 |
| [559](559-bindings-stay-indesign-compatible.md) | Bindings in the `.paged` file stay InDesign-compatible: native forms first, labels for the rest, parts are a cache | Accepted, recorded retroactively 2026-12-12 |
| [560](560-template-fields-are-binding-targets.md) | Template fields are binding targets | Accepted 2026-10-23 |
| [561](561-turso-is-the-data-engine.md) | Turso is the data engine: the store inside data-js, files read in Rust | Accepted 2026-10-24 |
| [562](562-transforms-are-javascript-over-tables.md) | Transforms are JavaScript over tables, stored in the document, run in the sandboxed interpreter | Accepted 2026-10-24 |
| [563](563-asset-columns.md) | Asset columns: fetched for a consented origin, kept by content hash, run through an action chain | Accepted 2026-10-24 |
| [564](564-data-issues.md) | Data issues: what may be wrong with the placed content, named where it is | Accepted 2026-10-24 |
| [565](565-graph-data-stays-carried.md) | Illustrator graph data stays carried: no chart item in the engine to bind to, an opaque payload, no charts in doc yet | Accepted 2026-11-08 |
| [566](566-the-variable-data-workflow-is-legible.md) | The variable-data workflow is legible: six steps, a record scrubber, an outlier finder (missing, long, odd picture ratios, overflow when rendered), the binding badges as an editing aid; F-46 wording | Accepted 2026-11-14 (amended 2026-11-18: the merge leaves none of the template's stories; plural counts; 2026-11-29: pictures through the network wall; 2026-12-12: Preview record will be a read, PM-0023) |
| [567](567-the-merge-is-the-engines.md) | The merge is the engine's: the module hands `doc.dataMerge` (engine ADR 1350) the query's records and its choices and reads the report; the TypeScript writer leaves | Accepted 2026-12-07 |
| [568](568-a-placed-record-follows-its-key.md) | A placed record follows its key, which the user confirms: the query panel's suggested key, `BindingDef::record`, one placement rule with the headless apply; a key gone or held twice writes nothing (PM-0023) | Accepted 2026-12-13; amended 2026-12-13 (the output scope is a view) |
| [569](569-preview-is-a-read.md) | Preview record is a read: a record is drawn on a copy of the page in view by the engine's writers; Place this record writes it (PM-0023) | Accepted 2026-12-13, amended 2026-12-16 |
| [570](570-a-refresh-is-reviewed-before-it-is-committed.md) | A refresh is reviewed before it is committed: what each field shows and what the data says, a choice per change, Keep mine is an engine override keyed by record (PM-0023) | Accepted 2026-12-13 |
| [571](571-repeat-with-data.md) | Repeat with data: the selected group repeated once per record by the engine's composition (engine ADR 1385), the columns, the gaps and the picture fields set in the Bindings panel; `media.paged.data.repeat` (PM-0023) | Accepted 2026-12-13, amended 2026-12-16 |
| [572](572-the-records-in-use-are-one-snapshot.md) | The records in use are one snapshot: a query's result has a revision, typed and as-written views of the same records, a reference `{query, revision, keys}` that preview, the output scope, the merge, the batch plan and the check take and refuse once stale; merged frames' labels carry the record's key (Direct Layout R06) | Accepted 2026-12-18 |
| [573](573-the-documents-data-has-one-implementation.md) | What a document says of its data is written and read in one place: labels, session parts, text encodings and the Data Merge template are the engine's (`paged-data-session`), the bundle calls them through `data-js`; the typed `refresh` and `apply` answer structured reports (engine ADR 1541) | Accepted 2026-12-30 |
| [574](574-a-template-is-a-document-its-pages-are-a-result.md) | In an application of its own a data template is the document: its pages are made in a copy and leave as files, new data is one undo step and changes no page, and the query says which column fills a field | Accepted 2027-01-02 |

Reserved by [PM-0015](../../../../docs/adr/PM-0015-data-and-actions-are-platform-layers.md)
(2026-10-24), each written when its code lands: **562** (transforms) and **563** (asset
columns).

Reserved by [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md)
(2026-12-12), each written when its code lands: **568** (a placement follows its record's key,
written 2026-12-13; output scope is a view, added to it when it lands), **569** (preview is a read; Place this record commits; written 2026-12-13), **570** (a
refresh is reviewed before it is committed; written 2026-12-13) and **571** (Repeat with data;
written 2026-12-13).

Decisions made in other repositories that this plugin's code rests on are listed in
[`../README.md`](../README.md).
