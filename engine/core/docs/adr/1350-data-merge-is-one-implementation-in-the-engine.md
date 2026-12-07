# ADR 1350 — Data merge is one implementation in the engine, and paged.data's bindings are the host's

- **Status:** Accepted 2026-12-07.
- **Scope:** new crate `paged-merge` (`template.rs`: the record template read off a page;
  `write.rs`: the batch; `lib.rs`: `merge`, `DataMergeOptions`, `MergeReport`); `paged-data-lower`
  (`merge_source.rs`: a data source read by InDesign's rules, record selections);
  `paged-host-api` (`DataMergeOptions`, `DataApplyOptions`; the trait's `data_merge`, whose one
  body is `merge.rs`, and `data_bindings`, `data_apply`, `data_batch`); `paged-host` (`data/`, moved from
  `paged-cli/src/data.rs`; `App::set_fetch`); `paged-script` (`paged.dataMerge`,
  `paged.dataBindings`, `paged.dataApply`, `paged.dataBatch`; the document's `dataMerge`,
  `dataBindings`, `dataApply`); `paged-cli` (`paged data merge`; `paged data batch | bindings |
  apply` on the host; the parity table; `paged serve`'s `files` and `dataMerge`);
  `paged-model` (a spread's side maps written in key order). Phase 5 of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md); the data module's
  side is its [ADR 567](../../../../modules/data/docs/adr/567-the-merge-is-the-engines.md).

## Context

paged's Data Merge was the data module's: the TypeScript writer (`data-bundle/src/merge.ts`)
read the record template off a page through the host's reads, asked `data-js` for the plan
(`plan_merge`, InDesign's Single and Multiple Record layout, held to eight recordings of
InDesign's merges), turned it into mutations and measured the merged texts for overset with the
host's text measure. Only the editor could merge. PM-0022 asks for a data merge in Rust that the
command line, scripts, the servers and InDesign's `mergeRecords` reach, and that the editor's
data module uses too — one implementation. The parity table (ADR 1323) also left `data batch`,
`data bindings` and `data apply` pending: paged.data's data session lived in `paged-cli`, out of
a script's reach.

## Decision

1. **`paged-merge` merges.** `merge(model, records, options)` reads the template off the page
   `options.page` names (its text frames whose story holds `<<field>>`; rectangles a caller names
   or that InDesign marks as image placeholders — a hyperlink from the frame to the URL
   destination `IMG_<field>`; their page-local bounds; the story-level and frame-level
   formatting a merged copy takes over, the fresh frame's own defaults left out), lays the
   records out with `plan_merge`, and writes ONE batch: the pages it needs (consuming the
   template page or keeping it, each new page named in the batch), each record's frames minted
   fresh at their planned bounds with the template's formatting, their text, their images
   (`placeImage` with the fit) and, for a caller that re-merges, their labels. A template a
   previous merge consumed is merged through when the page holds none. The report names the
   output pages, every record's frames with its 1-based number in the source, the overset ones
   (the engine's layout, or the template font's words measured by the engine's shaper — half an
   em per character where no font is loaded), the plan and the template. It is the TypeScript
   writer's behaviour, ported: the eight InDesign recordings merge alike (`tests/it`).
2. **A data source is read by InDesign's rules** (`data_lower::merge_source`): comma (`.csv`) or
   tab (`.txt`, `.tab`, `.tsv`) by the extension unless named; double quotes around a field that
   holds the delimiter, a line break or a doubled quote; CR, LF and CR LF; a byte-order mark
   (UTF-8, UTF-16 LE/BE), else UTF-8 when valid, else Windows-1252 or, named, Mac Roman; the first
   record names the fields (`@name` an image, `#name` a QR code's content); every field verbatim
   text; a short record padded, a long one cut and said so. A record selection is InDesign's
   (`all`, `3`, `1-3, 7`, `5-`).
3. **Every surface.** `DataMergeOptions` (paged-merge, re-exported by `paged-host-api`) is the one
   option type: `paged data merge DOC --source FILE -o OUT` fills it from flags, a script's
   object deserialises into it. Every host merges through one body, `DocumentHost::data_merge`
   (`paged_host_api::merge`): the source read from the host's sandbox, the records merged, and
   each image field's picture placed from beside the source by the host's own `place`, under the
   reference's own spelling, so the merged document is the same whoever reads the files. `paged.dataMerge(path | { records }, options)` (a document's
   `dataMerge`) merges a source on a host, or records given whole on any document — the
   editor's. `paged serve` takes `files` into the call's sandbox and a `dataMerge`.
4. **The editor's data module merges through the engine** (data ADR 567): it hands
   `doc.dataMerge({ records })` the query's records (`data-js`'s `merge_records`) and its choices
   (page, image placeholders, labels, the mutations that clear an earlier run, the stored
   template) through `host.model`, and reads the report.
5. **paged.data's bindings are the host's.** The data session moves from `paged-cli` into
   `paged_host::data`: the bindings a document's labels carry (`bindings`), applying them at a
   record (`apply`, with `DataApplyOptions`: sources, record, allowed origins) and the batch
   runner (`run_batch`), as JSON reports. The host has no network client; a host that has one
   lends it (`App::set_fetch`, the command line's consented fetch). `paged.dataBindings()`,
   `paged.dataApply(options)` and `paged.dataBatch(job)` reach them; the parity table pairs the
   three commands.
6. **A document saves the same bytes every time.** A spread's side maps (page margins, labels,
   item names, nested children, image metadata, opacity masks) are written in key order: as
   `HashMap`s they came out in either order, and two saves of one merged document differed.

## Evidence

- `crates/paged-merge/tests/it/recordings.rs`: the eight recordings of
  `modules/data/conformance/indesign-merge` — page count, every recorded frame's bounds (±0.5 pt)
  and text, its overset flag, the placed images; one story per merged frame; one undo restores
  the template; a consumed template merged again, over its output and after an undo.
- `crates/paged-merge/src/{template,write}.rs`: a fresh frame copies nothing; the batch's pages,
  handles, labels and images.
- `crates/paged-data-lower/src/merge_source.rs`: delimiters, quoting, line ends, encodings,
  short and long records, selections.
- `crates/paged-host/tests/it/data_merge.rs`: the recordings on the application host with its
  fonts and the pictures embedded; a script merging a source from the sandbox.
- `crates/paged-cli/tests/it/script_conformance.rs`: `data merge`, `data bindings`, `data apply`,
  `data batch` through both doors, byte for byte; goldens of `paged data merge`;
  `engine_serve.rs`: a call that merges, preflights and packages.
- `modules/data/packages/data-bundle/test/merge-real-core.spec.ts`: the recordings through the
  data module and the engine's merge.

## Consequences

- The data module's `merge.ts` keeps only its glue and the measure of placed text (data ADR
  564); `data-js` no longer exports `plan_merge`, `merge_words` or `merge_overset` (data ADR 567).
- QR-code fields (`#name`) merge as their text; a QR symbol in a graphic frame is not placed
  yet.
- `cli-script-parity.json` has no pending `data` row; `cli.json` gains `paged data merge`.
