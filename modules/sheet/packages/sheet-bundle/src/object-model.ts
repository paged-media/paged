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

// The paged.sheet OBJECT MODEL (ADR 323), the editor's side: the workbook's
// objects and typed commands registered with the host.
//
// What a property holds, what a write does and what the commands change is
// the engine's (`sheet-file/src/objects`, sheet ADR 539), the same for the
// command line and scripts. The manifest declares the kinds and commands
// (`declared.ts`). What is here belongs to the editor:
//
// VERSIONS. The workbook lives in the engine; a write applies there, then
// saves the workbook as a content-addressed VERSION (`versions/<hash>.xlsx`
// plus `versions/<hash>.json`), and the LABEL
// `x-paged:media.paged.sheet = {v:1,data:{wb:<hash>}}` names it. The label is
// the DOCUMENT's (`doc`), not a frame's: the workbook is document-scoped, and
// core keeps ONE label per plugin per host. So a write answers a `state`
// write (SDK 0.2.43, DESIGN.md §21.8) hosted on `doc` under the SUB-KEY
// `x-paged:media.paged.sheet.wb`: the registry writes the parts first
// (harmless if the commit then fails), merges `wb` into the document envelope
// and commits ONE batch = one undo step. Every op of a batch, across all
// seven kinds, reaches ONE plugin-level planner (`batch`): one engine pass,
// one saved version, one label. The page refresh the write provokes (placed
// tables, their bindings, charts, chains) joins the label's undo step (its
// `followUp`, sheet ADR 534). Document undo reverts both; the follower here
// reloads the version the label now names (the baseline version stands for
// "no label"). The `workbook.xlsx` part stays what it was: a cache, refreshed
// (debounced) after every change. A document open prefers the version its
// label names.
//
// `hostOf` names the frame a cell is placed in — where ADR 559 puts a
// binding's labels — and never a table cell (InDesign renumbers ids and
// drops cell labels).

import type {
  Address,
  BundleHost,
  Mutation,
  ObjectFollowUp,
  ObjectKindContribution,
  ObjectModelHandle,
  ObjectOp,
  ObjectValue,
  ObjectWrite,
  PartChange,
  ProviderField,
  ProviderRecordSet,
  TypedCommandContribution,
} from "@paged-media/plugin-api";
import { bytesToBase64, labelKey } from "@paged-media/helpers";

import { a1OfCell, columnLetters } from "../../sheet-host-model/src";

import { colorGroupPalette } from "./chart-style";
import {
  command,
  PLUGIN_ID,
  SHEET_KINDS,
  SHEET_SCHEMAS,
  titleOf,
  type SheetKind,
} from "./declared";
import type { SheetEngine } from "./engine";
import {
  SheetRefusal,
  type SheetBook,
  type SheetEngineObjects,
  type SheetOp,
  type SheetStyleRefs,
  type SheetVersion,
  type SheetWritten,
} from "./engine-objects";
import {
  chartRemovalOps,
  placedChartsOnPage,
  type ChartElements,
} from "./lower-chart";
import { printFileName, writePdf } from "./printing";
import { publishRanges, type PublishedRange } from "./published-ranges";
import type { ObjectBridge, WorkbookSession } from "./session";
import { betweenVersions, renumbering } from "./sheet-tabs";
import { commitVersion, readVersion, versionParts } from "./version-commit";
import { trackVersions } from "./version-track";

/** The plugin's ONE label per host (core's rule: exactly `x-paged:<id>`,
 *  envelope `{v, data}`); on `doc` it names the live workbook version. */
export const VERSION_LABEL_KEY = labelKey(PLUGIN_ID);
/** The sub-key a `state` write sets: the registry merges it into
 *  `data.wb` of the document envelope. */
export const VERSION_SUB_KEY = labelKey(PLUGIN_ID, "wb");

// ----------------------------------------------------------- addresses

const PREFIX = `plugin:${PLUGIN_ID}/`;

export const addressOf = (kind: SheetKind, id: string): Address =>
  `${PREFIX}${kind}/${id}`;

/** The address of the workbook (there is one per document). */
export const WORKBOOK_ADDRESS: Address = addressOf("workbook", "main");

/** An id as an address carries it: a space would end a selector. */
const escapeId = (t: string): string =>
  t.replace(/%/g, "%25").replace(/ /g, "%20");

/** The address of one cell (`plugin:media.paged.sheet/cell/<sheet>!<A1>`),
 *  as the kinds format it — for a panel that publishes the active cell. */
export const cellAddressOf = (
  sheet: string,
  row: number,
  col: number,
): Address => addressOf("cell", escapeId(`${sheet}!${a1OfCell(row, col)}`));

/** The address of a rectangular range (`plugin:media.paged.sheet/range/<sheet>!<A1>:<B2>`),
 *  as the kinds format it — for a panel that publishes the grid selection. */
export const rangeAddressOf = (
  sheet: string,
  top: number,
  left: number,
  rows: number,
  cols: number,
): Address =>
  addressOf(
    "range",
    escapeId(
      `${sheet}!${a1OfCell(top, left)}:${a1OfCell(top + rows - 1, left + cols - 1)}`,
    ),
  );

/** The kind and id an address of the workbook names. */
function partsOf(address: string): { kind: SheetKind; id: string } | null {
  if (!address.startsWith(PREFIX)) return null;
  const rest = address.slice(PREFIX.length);
  const slash = rest.indexOf("/");
  const kind = rest.slice(0, slash);
  return slash > 0 && (SHEET_KINDS as readonly string[]).includes(kind)
    ? { kind: kind as SheetKind, id: rest.slice(slash + 1) }
    : null;
}

/** A registry op as the engine takes it. */
function sheetOp(op: ObjectOp): SheetOp {
  if (op.op === "create") {
    const kind = op.kind.startsWith(PREFIX)
      ? op.kind.slice(PREFIX.length)
      : op.kind;
    return { op: "create", kind, props: op.props ?? {} };
  }
  const at = op.op === "invoke" ? null : partsOf(op.address);
  if (!at) throw new Error(`${JSON.stringify(op)} is not a paged.sheet op`);
  if (op.op === "delete") return { op: "delete", ...at };
  if (op.op === "set")
    return { op: "set", ...at, path: op.path, value: op.value };
  throw new Error(`"${op.op}" is not a write`);
}

const messageOf = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

// ------------------------------------------------------------ the model

export interface SheetObjectModel {
  /** Re-read the version label and load the version it names (document
   *  undo / redo / open). Serialised; never rejects. */
  reconcile(): Promise<void>;
  dispose(): void;
}

/** The engine with the object model's doors: the one that ships has them. */
type ModelEngine = SheetEngine & SheetEngineObjects;

/** What a write is, once the engine and the document are read: the change in
 *  the engine, answering what it did. */
type Change = (engine: ModelEngine) => SheetWritten;

export function contributeObjectModel(
  host: BundleHost,
  session: WorkbookSession,
): SheetObjectModel {
  const bridge: ObjectBridge = session.objectBridge();

  // The version bookkeeping of THE workbook (reset when it is replaced).
  const versions = trackVersions(() => bridge.epoch());
  /** The session's edit count when the engine held {@link versions}'
   *  loaded one: an edit in the grid moves the workbook on without it. */
  let editsAtVersion = -1;

  const engineNow = () => bridge.engine() as ModelEngine | null;
  const engineOrThrow = (): ModelEngine => {
    const e = engineNow();
    if (!e) throw new Error("no workbook is open");
    return e;
  };

  // ── reads ────────────────────────────────────────────────────────────

  function book(): SheetBook {
    const st = session.state();
    return {
      name: st.fileName ?? "",
      version: versions.loadedHash,
      dataSource: st.dataSource?.providerId ?? null,
    };
  }

  function read(address: Address, path: string): ObjectValue {
    const at = partsOf(address);
    const engine = engineNow();
    if (!at || !engine)
      return {
        kind: "refused",
        code: "unknownAddress",
        reason: engine
          ? `${address} names no object of the workbook`
          : "no workbook is open",
      };
    try {
      return engine.objectRead(book(), at.kind, at.id, path);
    } catch (err) {
      return { kind: "refused", code: "failed", reason: messageOf(err) };
    }
  }

  function list(kind: SheetKind, within?: Address, limit?: number): Address[] {
    const engine = engineNow();
    if (!engine) return [];
    const at = within ? partsOf(within) : null;
    return engine
      .objectList(kind, at?.kind === "sheet" ? at.id : undefined, limit)
      .map((id) => addressOf(kind, id));
  }

  // ── writes ───────────────────────────────────────────────────────────

  const snapshot = (engine: ModelEngine) =>
    engine.versionSave(session.state().fileName ?? "workbook.xlsx");

  /**
   * The one write path: carry `change` out in the engine and save a version.
   * A write that fails halfway goes back to the workbook as it was, edits in
   * the grid included, and refuses as a whole.
   */
  async function write(change: Change): Promise<{
    hash: string;
    parts: PartChange[];
    changed: boolean;
    done: SheetWritten;
  }> {
    const engine = engineOrThrow();
    if (bridge.ownStep) {
      const made = bridge.ownStep(() => change(engine));
      followed(made);
      bridge.repaint(made.touched);
      return { hash: "", parts: [], changed: false, done: made };
    }
    versions.sync();
    const parts: PartChange[] = [];
    const first = versions.loadedHash === null;
    const now =
      first || session.editRevision() !== editsAtVersion
        ? snapshot(engine)
        : null;
    if (first && now) {
      // The first write of this workbook: store where it started, so an undo
      // past every write (the label gone) has a version to go back to.
      versions.baselineHash = now.hash;
      versions.loaded(now.hash);
      parts.push(...versionParts(now));
    }
    const before = versions.loadedHash;
    let done: SheetWritten;
    try {
      done = change(engine);
    } catch (err) {
      if (err instanceof SheetRefusal && err.halfDone) {
        if (now) load(now);
        else await loadVersion(before);
      }
      throw err;
    }
    followed(done);
    const next = snapshot(engine);
    parts.push(...versionParts(next));
    versions.loaded(next.hash);
    // Its commit hands the page refresh its undo step (sheet ADR 534).
    bridge.afterWrite(done.touched, bridge.refreshJoins());
    editsAtVersion = session.editRevision();
    // The same content hash is the same workbook: the write changed nothing.
    return { hash: next.hash, parts, changed: next.hash !== before, done };
  }

  /** What the session keeps by a sheet's id or name follows the write. */
  function followed(done: SheetWritten): void {
    for (const r of done.renamed) bridge.sheetRenamed(r.sheet, r.was);
    for (const r of done.renumbered) bridge.sheetsRenumbered(renumbering(r));
    if (done.name !== null) bridge.setName(done.name);
  }

  /** The document envelope with `data.wb = hash`, other sub-keys kept
   *  (a typed command commits through its own door, so it merges here the
   *  way the registry merges a sub-key `state` write). */
  async function labelMutation(hash: string) {
    let data: Record<string, unknown> = {};
    try {
      const env = await host.document?.getDocumentMetadata?.();
      if (env && typeof env.data === "object" && env.data !== null)
        data = { ...(env.data as Record<string, unknown>) };
    } catch {
      /* no readable label: start a fresh envelope */
    }
    data.wb = hash;
    return {
      op: "setDocumentMetadata",
      args: {
        key: VERSION_LABEL_KEY,
        value: JSON.stringify({ v: 1, data }),
        caller: PLUGIN_ID,
      },
    } as const;
  }

  /** Plan G4 — the mutations that take chart `index`'s placed copies off
   *  the page: what the scene tree shows bound to it (earlier sessions'
   *  placements too) and what this session placed, each once. */
  async function chartPageRemovals(index: number): Promise<ChartElements[]> {
    const tracked = bridge.takeChartPlacements(index);
    const found: ChartElements[] = await placedChartsOnPage(
      host,
      engineOrThrow(),
      index,
    );
    const ids = (c: ChartElements) => c.elementIds.map((x) => String(x.id));
    for (const t of tracked) {
      if (t.elementIds.length === 0) continue;
      const mine = new Set(ids(t));
      const seen = found.some(
        (f) =>
          (f.groupId !== null && f.groupId === t.groupId) ||
          ids(f).some((x) => mine.has(x)),
      );
      if (!seen) found.push(t);
    }
    return found;
  }

  /** What the document has of the swatches and colour groups `ops` name:
   *  the engine stores a swatch with the colour the document shows it in. */
  async function styleRefs(ops: readonly SheetOp[]): Promise<SheetStyleRefs> {
    const refs: SheetStyleRefs = { swatches: {}, groups: {} };
    const needs = engineOrThrow().objectNeeds(ops);
    for (const id of needs.swatches) {
      const swatch = await session.documentSwatchRef(id);
      if (swatch) refs.swatches[id] = swatch;
    }
    for (const id of needs.groups) {
      const palette = await colorGroupPalette(host, session, id);
      if (palette) refs.groups[id] = palette.swatches;
    }
    return refs;
  }

  /** The PLUGIN-level planner (SDK 0.2.43): every op of a batch, across all
   *  seven kinds, in batch order — one engine pass, one saved version, one
   *  doc-hosted `state` write. */
  async function batchWrite(ops: readonly ObjectOp[]): Promise<ObjectWrite> {
    const since = moves;
    await session.ensureRestored();
    return bridge.run(planBatch(ops, since));
  }
  async function planBatch(
    ops: readonly ObjectOp[],
    since: number,
  ): Promise<ObjectWrite> {
    let r: Awaited<ReturnType<typeof write>>;
    let created: Address[];
    try {
      const own = ops.map(sheetOp);
      const refs = await styleRefs(own);
      r = await write((engine) => engine.objectWrite(own, refs));
      const kinds = own.flatMap((op) => (op.op === "create" ? [op.kind] : []));
      created = r.done.created.map((id, i) =>
        addressOf(kinds[i] as SheetKind, id),
      );
    } catch (err) {
      if (!(err instanceof SheetRefusal))
        return { kind: "rejected", reason: messageOf(err) };
      return { kind: "rejected", code: err.code, reason: err.reason };
    }
    // Nothing of it is the page's.
    if (bridge.ownStep) return { kind: "mutations", mutations: [], created };
    const mutations: Mutation[] = [];
    for (const index of r.done.deletedCharts)
      for (const c of await chartPageRemovals(index))
        mutations.push(...chartRemovalOps(c));
    // The registry commits the label, then the page refresh joins its step.
    const followUp: ObjectFollowUp = (step) =>
      refreshCommitted(step.appliedSeq, since);
    const state = {
      parts: r.parts,
      host: "doc" as const,
      labelKey: VERSION_SUB_KEY,
      // JSON text, so the registry stores data.wb as a string even for an
      // all-digit hash.
      labelValue: JSON.stringify(r.hash),
      created,
      followUp,
    };
    return mutations.length > 0
      ? { kind: "both", mutations: mutations as never, ...state }
      : { kind: "state", ...state };
  }

  /** A typed command of the engine, saved as a version and committed
   *  through the bundle's own doors (the parts, then the label as ONE
   *  mutation); answers what the command answers. */
  async function commandWrite(
    name: string,
    args: unknown,
    pageOps?: (done: SheetWritten) => Promise<readonly Mutation[]>,
  ): Promise<unknown> {
    const since = moves;
    await session.ensureRestored();
    let value: unknown;
    const commit = async () => {
      const r = await write((engine) => {
        const ran = engine.objectCommand(name, args, null);
        value = ran.value;
        return ran.written!;
      });
      if (bridge.ownStep) return;
      const refresh = {
        refreshInStep: (s?: number) => refreshCommitted(s, since),
      };
      const label = () => labelMutation(r.hash);
      await commitVersion(host, refresh, r, label, async () =>
        pageOps ? pageOps(r.done) : [],
      );
    };
    await bridge.run(commit());
    return value;
  }

  /** The page refresh of a write planned after `since` undos and redos,
   *  into the step its commit made (sheet ADR 534, amendment 2). An undo or
   *  a redo since then may have reached the document before the commit, and
   *  the version follow it started may have read the label the commit then
   *  replaced: the workbook follows the label again first. */
  async function refreshCommitted(seq: number | undefined, since: number) {
    if (moves !== since) await reconcile(true);
    return bridge.refreshInStep(seq);
  }

  // ── versions: undo / redo / open ─────────────────────────────────────

  /** Put a version's workbook into the engine. */
  function load(v: SheetVersion): boolean {
    if (!bridge.loadVersion(v)) return false;
    editsAtVersion = session.editRevision();
    return true;
  }

  /** Put the version an undo or a redo went to into the engine. Its sheets
   *  may stand in another order, or be others: what the session keeps by a
   *  sheet's id follows. */
  function loadMoved(v: SheetVersion): boolean {
    const engine = engineOrThrow();
    const names = () => engine.listSheets().map((x) => x.name);
    const [was, book] = [names(), engine.workbook?.()];
    const active = session.state().activeSheet;
    if (!load(v)) return false;
    const to = betweenVersions(was, names());
    if (!to || engine.workbook?.() !== book) return true;
    bridge.sheetsRenumbered(to);
    const shown = active === null ? null : to(active);
    if (shown !== null && shown !== session.state().activeSheet)
      session.setActiveSheet(shown);
    return true;
  }

  async function loadVersion(
    hash: string | null,
    put: (v: SheetVersion) => boolean = load,
  ): Promise<boolean> {
    if (!hash) return false;
    const v = await readVersion(host, hash).catch(() => null);
    if (!v) {
      host.log.warn(`object model: workbook version ${hash} is not stored`);
      return false;
    }
    if (!put(v)) return false;
    versions.loaded(hash);
    return true;
  }

  /** The hash the document's version label names (null = no label;
   *  undefined = the host cannot say). */
  async function labelHash(): Promise<string | null | undefined> {
    try {
      const env = await host.document.getDocumentMetadata();
      const wb = (env?.data as { wb?: unknown } | undefined)?.wb;
      return typeof wb === "string" ? wb : null;
    } catch {
      return undefined;
    }
  }

  let reconciling: Promise<void> = Promise.resolve();
  /** `force`: load the version the label names even when it is the one
   *  last loaded (a write may have overtaken that load, amendment 2). */
  function reconcile(force = false): Promise<void> {
    const followed = reconciling
      .then(async () => {
        versions.sync();
        if (!bridge.engine()) return;
        const h = await labelHash();
        if (h !== undefined)
          await loadVersion(versions.toLoad(h, force), loadMoved);
      })
      // Plan G4 — art the undo or redo brought back (a deleted chart's
      // copies) is tracked again, and art it took away no longer is.
      .then(async () => {
        if (bridge.engine()) await bridge.rediscoverCharts();
      })
      .catch((err) =>
        host.log.warn("object model: version follow failed", err),
      );
    return (reconciling = bridge.run(followed));
  }

  /** The undos and redos seen (`refreshCommitted`). */
  let moves = 0;
  const historySub = host.document.onDidChange((e) => {
    if (e.kind !== "undoApplied" && e.kind !== "redoApplied") return;
    moves += 1;
    void reconcile();
  });

  // ── datasets: publish a range ────────────────────────────────────────

  const revisionNow = (): string =>
    `${bridge.epoch()}.${session.contentVersion()}`;

  function snapshotRange(range: string, header: boolean): ProviderRecordSet {
    const engine = engineOrThrow();
    const at = engine.objectPlace({ ref: range });
    const r = engine.resolveRange!(at.sheet, at.ranges[0]!);
    const raw = engine.getRangeRaw!(r.sheet, r.range);
    const text = engine.objectRead(book(), "range", escapeId(range), "values");
    const texts = text.kind === "value" ? (text.value as string[][]) : [];
    const cols = r.right - r.left + 1;
    const names = header
      ? (texts[0] ?? []).map((t, i) => t || `column${i + 1}`)
      : Array.from({ length: cols }, (_, i) => columnLetters(r.left + i));
    const top = header ? 1 : 0;
    const body = raw.slice(top);
    const fields: ProviderField[] = [];
    const columns: unknown[][] = [];
    for (let c = 0; c < cols; c++) {
      const col = body.map((row) => row[c] ?? null);
      const present = col.filter((v) => v !== null);
      const ty =
        present.length > 0 && present.every((v) => typeof v === "number")
          ? "float"
          : present.length > 0 && present.every((v) => typeof v === "boolean")
            ? "bool"
            : "text";
      fields.push({ name: names[c]!, ty, nullable: true });
      columns.push(
        ty === "text"
          ? col.map((v, i) => (v === null ? null : texts[top + i]![c]!))
          : col,
      );
    }
    return { schema: { fields }, columns, rowCount: body.length };
  }

  const published = publishRanges(host, snapshotRange, revisionNow);
  const changeSub = session.onDidChange((c) => {
    if (c.kind !== "selection" && c.kind !== "edit") published.changed();
  });

  type Kept = { versions: unknown; ranges: PublishedRange[] };
  bridge.keep({
    base: versions.base,
    follow: () => reconcile(),
    leave: (): Kept => ({
      versions: versions.leave(),
      ranges: published.withdraw(),
    }),
    open(base, kept) {
      const back = kept as Kept | undefined;
      versions.open(base, back?.versions);
      for (const r of back?.ranges ?? []) {
        try {
          published.publish(r);
        } catch (err) {
          host.log.warn(`dataset "${r.name}" is not published again`, err);
        }
      }
    },
  });

  // ── kinds ────────────────────────────────────────────────────────────

  const hostOf = (): Address | null => {
    const f = bridge.hostFrames()[0];
    return f ? `textFrame:${f}` : null;
  };

  const kinds: ObjectKindContribution[] = SHEET_KINDS.map((kind) => ({
    kind,
    title: titleOf(kind),
    schema: SHEET_SCHEMAS[kind],
    ...(kind === "range" ? { content: { kind: "cells" as const } } : {}),
    hostOf,
    async list(query) {
      await session.ensureRestored();
      versions.sync();
      return list(kind, query.within, query.limit);
    },
    async get(address, path) {
      await session.ensureRestored();
      return read(address, path);
    },
  }));

  // ── typed commands ───────────────────────────────────────────────────

  /** One the engine carries out, by its own name. */
  const ofEngine = (name: string): TypedCommandContribution =>
    command(name, (args) => commandWrite(name, args));
  /** One that only reads the workbook. */
  const reading = async (name: string, args: unknown): Promise<unknown> => {
    await session.ensureRestored();
    const active = session.state().activeSheet;
    return engineOrThrow().objectCommand(name, args, active).value;
  };
  /** One that deletes: the charts that go take every placed copy along, in
   *  one workbook version and one document undo step; answers how many
   *  copies went (plan G4). */
  const deleting = (name: string) =>
    command(name, async (args) => {
      let removed = 0;
      await commandWrite(name, args, async (done) => {
        const copies: ChartElements[] = [];
        for (const index of done.deletedCharts)
          copies.push(...(await chartPageRemovals(index)));
        removed = copies.length;
        return copies.flatMap((c) => chartRemovalOps(c));
      });
      return removed;
    });
  /** The printed pages in a PDF, written by the host's engine. */
  async function exportPdf(args: {
    sheet?: string;
    ranges?: string[];
    title?: string;
  }) {
    const { sheet: named, ranges } = args;
    // What cannot be printed is refused as `printPages` refuses it.
    const all = (await reading("printPages", { sheet: named, ranges })) as [];
    if (all.length === 0) throw new Error("There is nothing to print.");
    const of = named && escapeId(named);
    const sheet =
      of && engineOrThrow().objectRead(book(), "sheet", of, "index");
    const file = session.state().fileName;
    const fileName = printFileName(file);
    const pdf = await writePdf(
      host,
      session,
      {
        sheet:
          sheet && sheet.kind === "value" ? Number(sheet.value) : undefined,
        ranges,
      },
      {
        title: args.title || fileName.replace(/\.pdf$/, ""),
        file: file ?? undefined,
        written: () => true,
      },
    );
    const { bytes, pages, missingFaces } = pdf!;
    return { bytes, fileName, pages, missingFaces };
  }
  /** One that opens what it needs on screen. */
  const onScreen = (name: string, open: () => unknown) =>
    command(name, async () => {
      const r = (await open()) as { ok?: boolean; message?: string } | void;
      if (r?.ok === false) throw new Error(r.message);
    });

  const commands: TypedCommandContribution[] = [
    command("newWorkbook", async () => {
      await session.newWorkbook();
      return WORKBOOK_ADDRESS;
    }),
    command(
      "importXlsx",
      async ({ bytes, name }: { bytes: Uint8Array; name: string }) => {
        // A failure is answered as one (SHT-1): bytes that are not a
        // workbook reject, also while another workbook is open.
        if (!(await session.import(bytes, name)) || !bridge.engine())
          throw new Error(
            `${name} is not a workbook (.xlsx) the engine can read`,
          );
        return WORKBOOK_ADDRESS;
      },
    ),
    command("lowerToFrame", async ({ range }: { range: string }) => {
      await session.ensureRestored();
      const at = engineOrThrow().objectPlace({ ref: range });
      session.setActiveSheet(at.sheet);
      session.setRange(at.ranges[0]!);
      const frame = await session.lowerSelection();
      if (!frame) throw new Error(`could not place ${range}`);
      return { frame: `textFrame:${frame}` };
    }),
    command("lowerChartToFrame", async ({ chart }: { chart: number }) =>
      session.lowerChart(chart),
    ),
    deleting("deleteChart"),
    deleting("deleteObject"),
    command(
      "sheetFromDataset",
      async ({ providerId, live }: { providerId: string; live: boolean }) => {
        await session.sourceFromDataset(providerId, { live });
        if (session.state().dataSource?.providerId !== providerId)
          throw new Error(`could not source ${providerId}`);
        return WORKBOOK_ADDRESS;
      },
    ),
    command("publishDataset", async (args: PublishedRange) => {
      await session.ensureRestored();
      if (!/^[A-Za-z0-9_-]+$/.test(args.name))
        throw new Error(
          `invalidValue: dataset name "${args.name}" (letters, digits, _ and - only)`,
        );
      return published.publish(args);
    }),
    command(
      "unpublishDataset",
      async ({ name }: { name: string }) => published.withdraw(name).length > 0,
    ),
    ...["addSheet", "duplicateSheet"].map((name) =>
      command(name, async (args) =>
        addressOf("sheet", String(await commandWrite(name, args))),
      ),
    ),
    ...[
      "insertRows",
      "deleteRows",
      "insertColumns",
      "deleteColumns",
      "fillDown",
      "fillRight",
      "clearCells",
      "sortRange",
      "findReplace",
      "mergeCells",
      "unmergeCells",
      "setBorders",
      "setColumnWidth",
      "setRowHeight",
      "moveSheet",
      "setPrintArea",
      "clearPrintArea",
      "setPageSetup",
      "addChart",
      "setObjectBox",
      "orderObject",
    ].map(ofEngine),
    command("addPicture", ({ bytes, ...args }: { bytes: Uint8Array }) =>
      commandWrite("addPicture", { ...args, bytes: bytesToBase64(bytes) }),
    ),
    command("exportPdf", exportPdf),
    command("findInSheet", async (args) =>
      ((await reading("findInSheet", args)) as string[]).map((id) =>
        addressOf("cell", id),
      ),
    ),
    ...["exportCsv", "listObjects", "pageSetup", "printPages"].map((name) =>
      command(name, (args) => reading(name, args)),
    ),
    // Sheet ADR 510 — the grid's own: cut its selection, open the cell
    // format panel, open paste special on the sheet bar.
    onScreen("cutSelection", () => session.cutSelection()),
    onScreen("formatCells", () =>
      host.shell?.openPanel?.("media.paged.sheet.panel.properties"),
    ),
    onScreen("pasteSpecial", () => session.openPasteSpecial()),
    // Sheet ADR 517 — data tools on the grid's selection.
    onScreen("dataValidation", () =>
      session.openDataCard({ kind: "validation" }),
    ),
    onScreen("circleInvalid", () => session.toggleInvalidCircles()),
    onScreen("toggleFilter", () => session.toggleAutofilter()),
    onScreen("hideSelection", () => session.hideSelection(true)),
    onScreen("unhideSelection", () => session.hideSelection(false)),
    onScreen("groupSelection", () => session.groupSelection(true)),
    onScreen("ungroupSelection", () => session.groupSelection(false)),
    onScreen("goalSeek", () => session.openDataCard({ kind: "goalSeek" })),
    // Sheet ADR 528 — a comment thread on the active cell.
    onScreen("newComment", () => session.openDataCard({ kind: "comment" })),
  ];

  const handle: ObjectModelHandle = host.contribute.objectModel({
    kinds,
    commands,
    batch: batchWrite,
  });

  return {
    reconcile: () => reconcile(),
    dispose() {
      historySub.dispose();
      changeSub.dispose();
      published.withdraw();
      handle.dispose();
    },
  };
}
