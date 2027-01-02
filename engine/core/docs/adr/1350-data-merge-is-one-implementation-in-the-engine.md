# ADR 1350 — Data merge is one implementation in the engine, and paged.data's bindings are the host's

- **Status:** Accepted 2026-12-07; amendment 1 2026-12-08 (the editor's merge is a host operation, with no wall clock; the scene's story index is positional, so a batch applied child by child no longer clones every frame per child).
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

## Amendment 1 (2026-12-08): the editor's merge is a host operation, and its batch clones no frames

**Context.** Once this landed, `data / bun test`'s W8 (57 records, Multiple Records, two columns,
columns first, three pages: the data module's merge budget) failed on main: `merge: runtime
budget exceeded: RuntimeLimit: paged:wall-clock-deadline` after 6.6 s, where the branch had passed
at 5.4 s. Two causes, one of each kind.

1. *The budget.* The data module reaches `paged_merge::merge` through `host.model`
   (`doc.dataMerge({ records })`, extensions ADR 1112): every call is one `executeScript` run, and
   that run named no budget, so the engine gave it a user script's, the editor console's 2 s wall
   clock. The deadline is read between two slices of the evaluation and at a host function's
   entry, never inside one: it cannot stop the merge, only report it once it has committed. On
   CI's own engine wasm under Bun with the wasm JIT tiers turned off (a starved runner, as the
   parallel suite makes one), `dataMerge` took 2.5 s and came back as the deadline, and the next
   merge found its template consumed: the batch, one undo step, had landed.
2. *The cost.* Sampling a loop of W8's merge natively (release, arm64): about 60 % of the script
   run is `merge`'s one batch through `CanvasModel::apply_mutation`. A batch holding text edits
   takes the canvas's mixed lane, which applies each child as a top-level `paged_mutate::apply`
   and defers the document build to the end; `apply` rebuilds the `Document` indexes after every
   operation, and that rebuild was about four fifths of each child's cost: `frame_for_story` held
   a clone of every text frame, rebuilt into a fresh map (whose rehashes moved those large values
   again), and the heading table lowercased every paragraph's style name, all once per child —
   quadratic in the document. The TypeScript writer's batch went through the same lane and paid
   the same, outside any deadline. What this ADR added was two script runs per merge (a fresh
   context and the object model's bootstrap each, a fifth of a merge's run) and the deadline.

**Decision.**

1. *A `host.model` call is a host operation.* plugin-sdk's `bundleHostModel` sends every run with
   `budget: { wallClockMs: 0 }`: no wall clock; the loop, recursion and stack guards stand
   (extensions ADR 1112, amendment of 2026-12-08; plugin-sdk 0.74.3-canary.128, `API_VERSION`
   0.2.573). A script keeps its own budget: one that calls `doc.dataMerge` (the console,
   `host.runScript`, `paged script`, `paged serve`'s scripts) spends its wall clock on the merge as
   on any host call it makes.
2. *The indexes are cheap to rebuild.* `Document::frame_for_story` holds positions,
   `(spread_idx, frame_idx)` like `text_frame_index`, and `Document::frame_for` reads the frame off
   the spreads (a position whose frame no longer names the story reads nothing, never another
   story's frame); its readers (`idml-export`, the canvas, paged-mutate's hints) go through
   `frame_for`. `rebuild_frame_indexes` sizes both maps up front, and the heading table classifies
   each style name once. The rebuild stays wholesale after every operation (paged-mutate's
   post-condition); it is a fraction of what it was.

**Evidence.**

- W8's shape natively (`long-record-set`, 461 children in the batch; release, arm64, 100 rounds):
  the merge 18 ms → 9.3 ms (39 µs → 20 µs per child, the one build included),
  its undo 15 ms → 5.9 ms; the data module's run (`host.model`'s `dataMerge` script, then
  its undo) 44 ms → 26 ms.
- On CI's engine wasm (main's, then this branch's) under Bun with the wasm JIT tiers off, five
  fresh merges of W8's shape through `host.model`: `dataMerge` 985 ms → 818 ms (median; 41 ms →
  37 ms with the JIT on); the activeDocument run before it, the object model's bootstrap and
  little else, 330 ms either way.
- `data / bun test`'s W8, the whole test (two merges, the behaviour checks, in the parallel
  suite): 2.0–3.9 s on the six runs of main before this ADR, 3.6–6.6 s with it (one of five
  failed on the deadline), 4.3–6.1 s on three runs with this amendment, none failing. The
  whole test's time is mostly the runner's load. Timed inside the test on one runner each: the
  second merge 542 ms → 392 ms; the first, on a cold engine, 1.4 s before and after — two
  script runs' worth of the object model's bootstrap, run while the wasm still warms up, is
  most of it. The first merge's run is what overran the 2 s deadline on a loaded runner; it now
  has none.
- `paged-scene` `frame_for_reads_the_hosting_frame_off_the_spreads`; paged-mutate's derived-index
  and hint tests over the positional index; `paged-merge`'s eight recordings unchanged.
- plugin-sdk `test/model.spec.ts`, "host.model's runs are host operations".

**Consequences.** W8's counts do not move. Every batch the canvas applies child by child (a pour,
a paste with text, the editor's own compound edits) gets the cheaper rebuild. `frame_for` reads the
frame as it is: no copy of it goes stale between a write and the next rebuild.

## Amendment (2026-12-13): a run is released whole or withheld

What a data run reports gains a `disposition` ([ADR 1383](1383-a-data-run-is-released-whole-or-withheld.md)):
`paged data apply --strict` withholds its output for anything `paged_host::data::problems` lists,
and the outputs of `paged data apply` and `paged data merge` are written whole (a temporary file
renamed over the destination).

## Amendment (2026-12-16): pictures in a merged text

A `<<@field>>` inside a template's text, and InDesign's own placeholder frame standing in it, merge
as the record's picture in the text instead of its file name: see
[ADR 1385](1385-repeat-with-data-is-a-measured-host-operation.md)'s amendment of the same date. The
report lists them per frame (`pictures`).

## Amendment (2026-12-18): a merged frame names its record's key

`MergeLabel` takes the records' keys, by their row in the record set, and the revision of the
query result they are (`keys`, `revision`; both optional, an old caller's label is as before).
Each merged frame's label then carries `key` and `revision` beside the record's position, so the
frame is found by its record after the source's rows move: see data
[ADR 572](../../../../modules/data/docs/adr/572-the-records-in-use-are-one-snapshot.md).

## Amendment (2027-01-02): a merged text keeps the looks of its template

A merged text took over only the formatting its whole template text agrees on: a bold field beside
small text came out in neither look. Now the template also names what varies inside it
(`TemplateFrame::varying`: a property, its value and the stretch of the template text it stands on),
the plan follows the places where the looks change into every merged text (`MergeFrameContent::Text`'s
`cuts`, `MergedFrame::cuts`), and the writer sets each property on the stretch its text became.

- A value takes the look of its placeholder, its own line breaks included; an empty value takes
  nothing with it, and the text beside it keeps its look. The paragraph formatting of a line left
  empty stays with that line; a line taken out (Remove Blank Lines) takes its own away.
- Styles are set before the overrides, the whole text's before a stretch's.
- Everything a stretch of text sets is taken over (styles, character and paragraph formatting), except
  a content control, which is no formatting. What the whole text agrees on is still the list it was,
  so a template with one look, as InDesign's eight recorded ones are, writes the batch it wrote before.
- A text with several looks is not measured by the words of one font: the layout says what is overset.
- Tests: `paged-data-lower` (`a_cut_of_the_template_is_found_in_the_merged_text`), `paged-merge`
  (`a_text_with_one_look_is_formatted_as_a_whole_in_the_order_it_was_read`,
  `a_fresh_text_sets_nothing_of_its_own`, the recordings), `paged-host`
  (`a_merged_text_keeps_the_looks_of_its_template`).
