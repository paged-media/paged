/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// Boot the paged.data engine wasm (data-js) in the bundle realm — the
// canvas-wasm pattern (the wasm-bindgen `--target web` glue, NOT
// host.loadBundleWasm; BREAKAGE D-07). The artifact lands in ./bin via
// scripts/build-wasm.sh; absent until built → ENGINE_NOT_BUILT (honest, never
// faked). ALL binding/expression/sync/lowering semantics live behind this
// boundary (CLAUDE.md hard rule) — this file only constructs the handle (and
// hands a result's typed column buffers across the column door).

import type { DataView, ElementId } from "@paged-media/plugin-api";
import { singleFlight } from "@paged-media/wasm-boot";

import type { PlaceholderField } from "../../data-host-model/src";
import { WASM_ARTIFACTS, type WasmResolver } from "./bin-url";
import type { PayloadJson } from "./labels";
import type { DecodedText } from "./query/import";
import { columnToValues, type ColumnBatch } from "./query/recordset";

/** A CSV or TSV file's bytes as text, read by the engine: a byte-order mark
 *  names the encoding, else UTF-8, else Windows-1252 with a note. */
export function decodeDelimited(
  e: DataEngineLike,
  bytes: Uint8Array,
): DecodedText {
  if (!e.decode_text) throw new Error(ENGINE_NOT_BUILT);
  return e.decode_text(bytes);
}

export const ENGINE_NOT_BUILT =
  "data-js wasm not built — run `bash scripts/build-wasm.sh` (100 MB app wasm budget, lands in packages/data-bundle/bin/)";

/** The wasm class surface (`data-js` `DataEngine`) the bundle consumes. The
 *  method names + JSON shapes match the Rust `#[wasm_bindgen]` impl exactly. */
/** A record named by its key (engine ADR 1381): its key fields and their
 *  typed values (`{ t: "text", v: "P-101" }`). */
export interface RecordKeyJson {
  fields: string[];
  values: unknown[];
}

/** Where a binding that keeps a record key resolves (engine ADR 1381). */
/** A view of a query or table (data ADR 568): the engine reads the contract's
 *  shape as it is (`paged-data-store` `QueryView`). */
export type QueryViewJson = DataView;

export type KeptPlacement =
  | { kind: "at"; record: number; key?: RecordKeyJson }
  | { kind: "unresolved"; reason: string };

/** Engine ADR 1387: a text kept in one field of one record of what shows
 *  many, where it stands now. */
export interface KeptText {
  record: number;
  row: number;
  field: string;
  value: string;
}

/** What one of them does now: an override's state. */
export type KeptState =
  | { state: "applies"; value: string }
  | {
      state: "conflict";
      value: string;
      source?: string | null;
      now?: string | null;
    }
  | { state: "followed" };

/** One record of what shows many, field by field. */
export interface ShownRecord {
  query: string;
  record: number;
  /** What names the record; without one no text can be kept for it. */
  key: RecordKeyJson | null;
  /** The same as a message names it (`sku=P-101`). */
  named: string | null;
  fields: { field: string; data: string | null; kept: KeptState | null }[];
}

/** One whose data changed since it was kept. */
export interface KeptConflict {
  binding: string;
  query: string;
  record: number;
  /** The record as a message names it (`sku=P-101`). */
  named: string;
  field: string;
  key: RecordKeyJson;
  value: string;
  source?: string | null;
  now?: string | null;
}

/** The page items of the document with our label on each, and where the
 *  session knows the bindings to be. */
export interface PageJson {
  facts: Record<string, Record<string, unknown>>;
  elements: { element: ElementId; label: string | null }[];
}

/** The recipe a document's labels give back. */
export interface RestoredJson {
  payload: PayloadJson;
  /** Every target pointing at today's ids, by binding. */
  facts: {
    hostOids: Record<string, string>;
    hostElements: Record<string, ElementId>;
    visibility: Record<string, { elementId: string; kind?: string }>;
    image: Record<string, { elementId: string; fit?: string }>;
    barcode: Record<string, { elementId: string }>;
    lowered: Record<string, ElementId>;
    storyHosted: Record<string, { frame: string; extra?: unknown }>;
  };
  /** How many bindings came from page items. */
  fromElements: number;
  /** The sources whose data must be linked again. */
  relink: { id: string; file: string | null; remote: boolean }[];
}

export interface DataEngineLike {
  /** What of the data stands in the document (`data-js` `document.rs`).
   *  Optional: a wasm built before 2026-12-30 lacks them. */
  plan_labels?(page: PageJson): {
    writes: { element: ElementId; value: string | null }[];
    documentOnly: Record<string, string>;
  };
  placed_elements?(page: PageJson): { binding: string; element: ElementId }[];
  content_patch?(binding: string): Record<string, unknown> | null;
  oid_for?(
    element: string,
    binding: string,
    elements: PageJson["elements"],
  ): string;
  /** The recipe for the session part, and for the document label: true when
   *  that is the same, null when the label has no room for it. */
  saved_recipe?(): { payload: PayloadJson; label: true | PayloadJson | null };
  restore_from_labels?(
    elements: PageJson["elements"],
    documentLabel?: string,
  ): RestoredJson;
  decode_text?(bytes: Uint8Array): DecodedText;
  /** `parts` is replaced by the template's parts, the CSV last. */
  data_merge_template?(
    fields: readonly PlaceholderField[],
    frames: Record<string, string>,
    names: string[],
    parts: Uint8Array[],
    dataSource?: string,
  ): {
    names: string[];
    fields: string[];
    skipped: string[];
    csvName: string;
  };
  define_source(source: unknown): void;
  define_query(query: unknown): void;
  define_binding(def: unknown): void;
  define_template(template: unknown): void;
  /** The record-template library (`TemplateEntry[]`), and its changes.
   *  Optional: a wasm built before the library lacks them. */
  template_library?(): unknown;
  template_from_text?(id: string, text: string, lineHeightPt: number): unknown;
  rename_template?(from: string, to: string): unknown;
  remove_template?(id: string): boolean;
  preview_template?(id: string, query: string, record: number): unknown;
  /** A record flow's recipe (`RecordFlowDef`) or null; set its template and
   *  `FlowOpts`. */
  record_flow?(binding: string): unknown;
  set_record_flow?(binding: string, template: string, options: unknown): void;
  define_placeholder(placeholder: unknown): void;
  set_param(name: string, value: unknown): void;
  set_locale(locale: unknown): void;
  ingest_result(query: string, records: unknown): void;
  /** The typed column door (Wave 2): `begin_columns` → one `push_*` per
   *  schema field → `finish_columns` (`"changed"` | `"unchanged"`). Each
   *  buffer is copied into wasm once; no per-cell objects. Use
   *  `ingestColumnBatch`, which falls back to `ingest_result` on an engine
   *  without the door. */
  begin_columns?(query: string, schema: unknown, rows: number): void;
  push_f64?(values: Float64Array, valid?: Uint8Array): void;
  push_bool?(values: Uint8Array, valid?: Uint8Array): void;
  push_date?(values: Int32Array, valid?: Uint8Array): void;
  push_datetime?(values: Float64Array, valid?: Uint8Array): void;
  push_utf8?(bytes: Uint8Array, offsets: Int32Array, valid?: Uint8Array): void;
  push_binary?(
    bytes: Uint8Array,
    offsets: Int32Array,
    valid?: Uint8Array,
  ): void;
  finish_columns?(): string;
  /** The content token (hex content hash) of a query's ingested result —
   *  equal tokens, equal data. `undefined` before an ingest. */
  result_token?(query: string): string | undefined;
  resolve_lowered(binding: string): unknown;
  /** ADR 558: every property binding's lowering over `record` (with
   *  `withVisibility`, visibility bindings re-expressed too), for ONE apply
   *  (`PropertyApply[]`). Optional: a wasm built before it lacks it. */
  resolve_properties_at?(
    record: number,
    withVisibility: boolean,
    bindings?: string[],
  ): unknown;
  /** Remove a binding from the recipe. Optional (a wasm built before it). */
  remove_binding?(binding: string): boolean;
  /** §9 record-preview stepper: the count of records ingested for a query — the
   *  stepper's "of N" upper bound (0 before a refresh). Optional: a wasm
   *  artifact built before the preview lane lacks it. */
  query_record_count?(query: string): number;
  /** Engine ADR 1381: the key fields a query declares (empty: none). */
  query_key?(query: string): string[];
  /** The fields a query's records could be named by, for the user to
   *  confirm as its key (empty when no field is unique). */
  suggest_key?(query: string): string[];
  /** Declare the fields a query's records are named by (empty forgets the
   *  key); throws why when refused. */
  set_query_key?(query: string, fields: string[]): void;
  /** Place a binding at a record: it keeps that record's key and follows
   *  it. The key, or null when its query declares none. */
  place_binding_at?(binding: string, record: number): RecordKeyJson | null;
  /** The one record a key (`{field: value}`) names in a query's result;
   *  throws why there is none or more than one. */
  record_for_key?(
    query: string,
    key: Readonly<Record<string, unknown>>,
  ): number;
  /** Where a binding that keeps a record key resolves now, or null when it
   *  keeps none. */
  kept_placement?(binding: string): KeptPlacement | null;
  /** Engine ADR 1387: keep `value` for a binding at a record instead of the
   *  data's (by the record's key when its query names one), against the
   *  data's value now; throws why when it cannot be. With `field`, in that
   *  field of the record, for what shows many: a table (its column's
   *  header), a record flow (the field's expression), a repeated group or a
   *  catalogue's page (the template's field). */
  set_override_at?(
    binding: string,
    record: number,
    value: string,
    onSourceChange?: "review" | "keep" | "follow",
    field?: string,
  ): void;
  /** Stop keeping a binding's text at a record (in `field`); whether it had
   *  one. */
  clear_override_at?(binding: string, record: number, field?: string): boolean;
  /** The texts kept in what `name` shows, over the data as it is now; with
   *  `written`, the id the same records are delivered under as their file
   *  writes them, each row counted there. */
  kept_texts?(name: string, written?: string): KeptText[];
  /** The kept texts of what shows many records whose data changed since. */
  kept_conflicts?(): KeptConflict[];
  /** What `name` shows of one record, field by field, with the texts kept
   *  there; throws why when it shows no records. */
  shown_record?(name: string, record: number): ShownRecord;
  /** What a binding's override does at a record now, or null. */
  override_state?(binding: string, record: number): KeptState | null;
  /** Data ADR 568: define query `id` as a view of a query or table; its SQL
   *  is compiled from the view. Throws why when it cannot be. */
  define_view?(id: string, view: QueryViewJson): void;
  /** Every view and the SQL it is compiled to now (a view is compiled again
   *  when its base changes). */
  views?(): { id: string; sql: string; view: QueryViewJson }[];
  /** §9 field-mapping wizard: the column → variable-binding suggestions for a
   *  query's ingested result (`ColumnMapping[]`). Optional: absent on a wasm
   *  artifact built before the wizard lane (the panel degrades honestly). */
  query_mappings?(query: string): unknown;
  /** §8 change report: diff every binding's current resolved content against the
   *  previous report's snapshot — `{ entries, changed, unchanged, added,
   *  removed }`. Call AFTER re-ingesting the queries. Optional: absent on a wasm
   *  artifact built before the change-report lane (the panel degrades honestly). */
  refresh_change_report?(): unknown;
  /** §9 record-preview stepper: resolve a binding against a chosen RECORD INDEX
   *  (`record`) and return its lowered IR — per-record kinds (variable/image)
   *  resolve over `records[record]`; a table renders in full. Optional: absent
   *  on a wasm artifact built before the preview lane (the session falls back to
   *  the record-0 resolve, honestly). */
  resolve_lowered_at?(binding: string, record: number): unknown;
  /** The same lowering for a look (a preview, a check, data ADR 569): a
   *  resolve re-links a pinned or edited binding, a `read_*` leaves every
   *  sync state as it is. */
  read_lowered_at?(binding: string, record: number): unknown;
  read_barcode_at?(
    binding: string,
    record: number,
    boxWPt: number,
    boxHPt: number,
  ): unknown;
  read_properties_at?(record: number, withVisibility: boolean): unknown;
  read_record_flow?(binding: string, chain: unknown, opts: unknown): unknown;
  /** §9.9: the declared variables + captured data sets (`VariableSet`). Optional:
   *  absent on a wasm artifact built before the variables lane (the session
   *  degrades to an empty palette, honestly). */
  variables?(): unknown;
  /** §9.9: capture the current resolved values as a named data set, resolved
   *  against a record index. Optional (see `variables`). */
  capture_data_set?(name: string, record: number): unknown;
  /** §9.9: capture ONE data set per record of a query. Returns the names in
   *  record order. Optional (see `variables`). */
  capture_every_record?(
    query: string,
    prefix: string,
    nameColumn?: string,
  ): unknown;
  /** §9.9: the named data sets, in palette order. Optional (see `variables`). */
  list_data_sets?(): unknown;
  /** §9.9: delete a data set by name. Optional (see `variables`). */
  delete_data_set?(name: string): boolean;
  /** §9.9: plan a data-set application — one `DataSetApply` per captured
   *  variable. The BUNDLE commits the applicable rows as ONE batch (one undo
   *  step); this only decides values. Optional (see `variables`). */
  apply_data_set?(name: string): unknown;
  /** §9.9: export the variable set as Illustrator-compatible library XML.
   *  Optional (see `variables`). */
  export_variable_library?(): string;
  /** §9.9: import a variable library, replacing the current set. Returns the
   *  `ImportReport`. Optional (see `variables`). */
  import_variable_library?(xml: string): unknown;
  /** §9.9: the serialized byte size of the variable half of the payload — the
   *  D-08 budget check. Optional (see `variables`). */
  data_set_payload_bytes?(): number;
  /** Engine ADR 1350: the records a data merge of a query takes (its result
   *  as delivered), which the engine's merge (`doc.dataMerge`) writes.
   *  Optional: absent on a wasm artifact built before it. */
  merge_records?(query: string): unknown;
  /** Data ADR 572: a query's records as one snapshot (typed and as written,
   *  one revision) and the reference to it; the reference to a query's
   *  current result; whether a reference is current; the records, the merge
   *  records and the batch plan of a reference (each refuses a stale one). */
  snapshot_query?(query: string, sql: string, sources: string[]): unknown;
  result_ref?(query: string): unknown;
  ref_status?(ref: unknown): unknown;
  ref_records?(ref: unknown, view: "typed" | "asWritten"): unknown;
  merge_records_of?(ref: unknown): unknown;
  plan_batch_of?(ref: unknown, mode: unknown): unknown;
  /** Repeat layouts kept in the recipe (engine ADR 1385, data ADR 571). */
  set_layout?(layout: unknown): void;
  remove_layout?(group: string): boolean;
  layouts?(): unknown;
  /** The catalogues kept in the recipe (data ADR 560): `{ fields, runs }`. */
  set_catalogue?(catalogue: unknown): void;
  catalogue?(): unknown;
  /** ADR 560: plan a catalogue (`CatalogueSpec` → `CataloguePlan`): per
   *  record or group, the value each bound template field takes; with
   *  `page`, the texts kept on its catalogue stand in it. Optional:
   *  a wasm built before it lacks it. */
  plan_catalogue?(query: string, spec: unknown, page?: string): unknown;
  /** Data ADR 564: one text's distinct words, for the host to measure. */
  text_words?(text: string): unknown;
  /** Data ADR 564: is a text overset in a frame `width` × `height` (pt) at
   *  the measured `metrics` (`{ leadingPt, advances }`)? */
  text_overset?(
    text: string,
    width: number,
    height: number,
    metrics: unknown,
  ): boolean;
  /** Data ADR 564: is a threaded story's text overset in its frames
   *  (`[width, height][]` pt, in chain order), wrapped through each in
   *  turn? Optional: a wasm built before it lacks it. */
  text_overset_chain?(
    text: string,
    boxes: readonly (readonly [number, number])[],
    metrics: unknown,
  ): boolean;
  /** Data ADR 564: the distinct pieces of a story's runs per face
   *  (`string[][]`), `runs` being `{ text, face }[]`. Optional: a wasm built
   *  before it lacks it. */
  text_run_words?(runs: readonly { text: string; face: number }[]): unknown;
  /** Data ADR 564: is a story of several faces overset in its frames
   *  (`[width, height][]` pt, in chain order), each run wrapped at its own
   *  face's metrics (`faces`, one `{ leadingPt, advances }` each)? */
  text_overset_runs?(
    runs: readonly { text: string; face: number }[],
    boxes: readonly (readonly [number, number])[],
    faces: unknown,
  ): boolean;
  /** Editor ADR 291: the Data Merge placeholders of a text that name a field
   *  (`{ start, end, field, image }[]`, byte offsets as the host counts
   *  them). Optional: a wasm built before it lacks it. */
  placeholder_spans?(text: string): unknown;
  publish_provider(
    query: string,
    providerId: string,
    category: string,
  ): unknown;
  governed_catalog(query: string, metadata: unknown): unknown;
  plan_batch(query: string, mode: unknown): unknown;
  run_record_flow_batch(
    binding: string,
    mode: unknown,
    chain: unknown,
    opts: unknown,
  ): unknown;
  /** D-13: evaluate a data-driven formatting rule over a query's records —
   *  returns `{scope, fires, apply, total}` (the firing decision; the host
   *  applies the named document style). */
  evaluate_rule(rule: string, query: string): unknown;
  /** D-12: resolve a record-flow binding and paginate it over a caller-supplied
   *  frame chain (`FrameCapacity[]`, `heightPt`) — returns the `PaginatedFlow`
   *  IR. The chain is the host frame-chain topology (D-12), read live. */
  lower_record_flow(binding: string, chain: unknown, opts: unknown): unknown;
  /** §9.7: resolve a barcode binding and lower it scaled to the bound frame's
   *  content box (`boxWPt` × `boxHPt`, pt) — returns the `LoweredBarcode` IR
   *  (content-space filled-rect modules the bundle draws as native insertPath). */
  lower_barcode(binding: string, boxWPt: number, boxHPt: number): unknown;
  /** M1 remote slice: the content-hash invalidation key for a defined remote
   *  source over bundle-fetched bytes. Optional: a wasm artifact built before
   *  the M1 slice lacks it (the session degrades honestly). */
  remote_invalidation_key?(source: string, bytes: Uint8Array): string;
  /** The query store (ADR 561, `query/store.ts`): read a file as a source
   *  table (`StoreImport`). Optional only so a test double can leave the
   *  store out; the shipped engine has it. */
  store_import?(
    name: string,
    format: string,
    bytes: Uint8Array,
    sheet?: string,
  ): unknown;
  /** Drop a source's table and its as-written twin. */
  store_drop?(name: string): void;
  /** The store's source tables. */
  store_tables?(): string[];
  /** Run SQL in the store and deliver the rows as a query's result. */
  store_ingest?(query: string, sql: string): number;
  /** The same, over the CSV sources as written; undefined without a twin. */
  store_ingest_as_written?(
    query: string,
    sql: string,
    sources: string[],
  ): number | undefined;
  /** The columns a query produces (`StoreColumn[]`). */
  store_describe?(sql: string): unknown;
  /** The first rows of a query as text and its count (`StorePreview`). */
  store_preview?(sql: string, limit: number): unknown;
  /** A window of a source table in the provider shape (`limit` 0 = all). */
  store_records?(table: string, offset: number, limit: number): unknown;
  /** An expression's value at a record (the bind popover's preview). */
  evaluate_at?(
    query: string,
    expr: string,
    record: number,
  ): { display: string; value: unknown; error?: string };
  /** Transforms (data ADR 562). */
  define_transform?(def: TransformDefJson): void;
  remove_transform?(id: string): boolean;
  transforms?(): TransformDefJson[];
  run_transforms?(): {
    transform: string;
    outcome: { Ok: number } | { Err: string };
  }[];
  /** A query's rows in the provider shape (the guard has run). */
  store_query_records?(sql: string): unknown;
  /** A window of a query's rows, with `total` (`limit` 0 = no rows). */
  store_query_window?(sql: string, offset: number, limit: number): unknown;
  /** Apply row edits to a source table; the row count. */
  store_edit?(table: string, edits: unknown): number;
  /** §9.1: override one binding's formatting locale (a tag; `null` clears).
   *  Optional: absent on a wasm artifact built before the locale table. */
  set_binding_locale?(binding: string, locale: string | null): void;
  /** §9.1: the per-binding locale overrides, `{ binding: tag }`. */
  binding_locales?(): unknown;
  /** §9.1: every locale with formatted samples (`LocaleInfo[]`). */
  locales?(): unknown;
  /** §9.1: wrap an expression in a display pattern. */
  format_expression?(inner: string, pattern: unknown): string;
  /** §9.1: split an expression into `{ inner, pattern }`. */
  split_expression?(src: string): unknown;
  /** §8: snapshot each query's result as the one the document was written
   *  from (the "before" of `row_diff`). */
  mark_rows_applied?(): void;
  /** §8: the row diff per query since `mark_rows_applied` (`QueryRowDiff[]`). */
  row_diff?(opts: unknown): unknown;
  /** Snapshot ONE query's result as the one the document was written from
   *  (a Data Merge). */
  mark_query_applied?(query: string): void;
  /** Editor ADR 291: one query's per-record status since it was written
   *  from (`EngineRecordStatus`, or null without a result). `opts` is
   *  `{ key?, instances? }`. */
  record_status?(query: string, opts: unknown): unknown;
  /** Check an expression: `{ ok, error?, fields, unknownFields }`. */
  check_expression?(src: string, query?: string | null): unknown;
  /** Every field a binding reads, parsed by the engine, or null. */
  binding_reads?(binding: string): string[] | null;
  /** §9.5: which records a condition fires on, `{ fires, total, error? }`. */
  preview_condition?(query: string, when: string): unknown;
  /** A per-record binding's display text for a record, without re-linking. */
  preview_display?(binding: string, record: number): unknown;
  sync_state(binding: string): unknown;
  /** The field-refresh decision per binding, in ONE call
   *  (`[{outcome: "value"|"kept"|"notVariable"|"failed", binding, value?, error?}]`):
   *  pinned / overridden bindings are kept without resolving. Optional: a wasm
   *  built before it lacks it (the refresh falls back to two calls per binding). */
  refresh_field_values?(bindings: string[]): unknown;
  pin(binding: string): void;
  mark_overridden(binding: string): void;
  relink(binding: string): void;
  sync_report(): unknown;
  source_manifest(): unknown;
  authorize_report(): unknown;
  payload(): unknown;
  /** Replace the recipe with a saved `payload()` (the session restore path).
   *  Optional: a wasm artifact built before it lacks it (restore reports it). */
  load_payload?(payload: unknown): void;
  metadata(): unknown;
  free(): void;
}

// A computed specifier so the type-checker does not resolve the (build-time)
// wasm glue path; it is loaded dynamically in the bundle realm at runtime.
const ENGINE_GLUE = "../bin/data_js.js";

/** Options for [`bootEngine`]. */
export interface BootEngineOptions {
  /** The module door (`hostWasm`, bin-url.ts): where the HOST serves the
   *  `data-engine` artifact. Absent, answering null or rejecting, the glue
   *  loads the `.wasm` next to itself (`bin/data_js_bg.wasm`). */
  resolveWasm?: WasmResolver;
  /** Told when the host's copy failed and the bundle's own was used. */
  onFallback?: (reason: string) => void;
}

/** Boot a `DataEngine` over the wasm-bindgen glue. Throws [`ENGINE_NOT_BUILT`]
 *  when the artifact is absent (the panel renders that honestly). */
export async function bootEngine(
  today: number,
  opts: BootEngineOptions = {},
): Promise<DataEngineLike> {
  const mod = await engineModule(opts);
  return new mod.DataEngine(today) as DataEngineLike;
}

/** The glue, imported and initialised once per realm: every boot shares one
 *  init (the glue's `init()` checks "already initialised" before its await,
 *  so two in flight would both instantiate; @paged-media/wasm-boot). The
 *  first boot's options choose the module door. A failed boot is forgotten,
 *  so a later one retries. */
const engineModule = singleFlight(
  async (
    opts: BootEngineOptions,
  ): Promise<{ DataEngine: new (today: number) => unknown }> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let mod: any = null;
    try {
      mod = await import(/* @vite-ignore */ ENGINE_GLUE);
    } catch {
      throw new Error(ENGINE_NOT_BUILT);
    }
    if (!mod || typeof mod.DataEngine !== "function") {
      throw new Error(ENGINE_NOT_BUILT);
    }
    // wasm-bindgen `--target web` exports a default init() that fetches the .wasm.
    if (typeof mod.default === "function") {
      await initEngineGlue(mod.default, opts);
    }
    return mod;
  },
);

/** Run the glue's `init`: with the module door, on the host's copy fetched
 *  with its integrity (a byte that differs fails the fetch); on any failure
 *  of that, or without the door, on the `.wasm` next to the glue. A failed
 *  init leaves the glue uninitialised, so the second call starts clean. */
export async function initEngineGlue(
  init: (arg?: { module_or_path: unknown }) => Promise<unknown>,
  opts: BootEngineOptions = {},
): Promise<void> {
  const hosted = opts.resolveWasm
    ? await opts.resolveWasm(WASM_ARTIFACTS.engine).catch(() => null)
    : null;
  if (hosted) {
    try {
      await init({
        module_or_path: hosted.integrity
          ? fetch(hosted.url, { integrity: hosted.integrity })
          : hosted.url,
      });
      return;
    } catch (err) {
      opts.onFallback?.(
        `the host's data engine (${hosted.url}) did not load (${err instanceof Error ? err.message : String(err)}); using the bundle's own`,
      );
    }
  }
  await init();
}

/** Deliver a query result to the engine as typed column buffers (the column
 *  door: one copy per column, no `{t, v}` object per cell). Returns whether
 *  the engine's result changed: a re-delivery of the same data is
 *  `"unchanged"` and decodes nothing. An engine built before the door gets
 *  the same data through `ingest_result` (reported `"changed"`). */
export function ingestColumnBatch(
  e: DataEngineLike,
  query: string,
  batch: ColumnBatch,
): "changed" | "unchanged" {
  if (
    typeof e.begin_columns !== "function" ||
    typeof e.finish_columns !== "function"
  ) {
    e.ingest_result(query, {
      schema: batch.schema,
      columns: batch.columns.map((c) => columnToValues(c, batch.row_count)),
      row_count: batch.row_count,
    });
    return "changed";
  }
  e.begin_columns(query, batch.schema, batch.row_count);
  for (const c of batch.columns) {
    const valid = c.valid ?? undefined;
    switch (c.kind) {
      case "f64":
        e.push_f64!(c.values, valid);
        break;
      case "bool":
        e.push_bool!(c.values, valid);
        break;
      case "date":
        e.push_date!(c.values, valid);
        break;
      case "datetime":
        e.push_datetime!(c.values, valid);
        break;
      case "utf8":
        e.push_utf8!(c.bytes, c.offsets, valid);
        break;
      case "binary":
        e.push_binary!(c.bytes, c.offsets, valid);
        break;
    }
  }
  return e.finish_columns() === "unchanged" ? "unchanged" : "changed";
}

/** A transform as the engine keeps it (data ADR 562): `source` is a
 *  function expression `(tables, params) => rows`. */
export interface TransformDefJson {
  id: string;
  inputs: string[];
  source: string;
  params?: Record<string, unknown>;
}
