// A saved workbook version (ADR 323, `object-model.ts`): its parts, saved
// content-addressed and read back for an undo, a redo or an open; and a
// typed command's write, committed through the bundle's own doors
// (`commandWrite`): the version's parts, its label as ONE document mutation,
// and the page refresh the write provokes inside that same undo step (sheet
// ADR 534).

import { sha256HexPrefix } from "@paged-media/helpers";
import type {
  BundleHost,
  Mutation,
  MutationOutcome,
  PartChange,
} from "@paged-media/plugin-api";

import type { ChartPatch, SheetEngine } from "./engine";
import type { ObjectBridge } from "./object-bridge";

/** Where the versions are stored, in the plugin's parts. */
const VERSIONS = "versions/";

export interface ChartOp {
  op: "add" | "update" | "delete";
  index?: number;
  sheet?: number;
  values?: string;
  categories?: string;
  kind?: string;
  title?: string;
  patch?: ChartPatch;
}

export interface VersionMeta {
  v: 1;
  name: string;
  chartOps: ChartOp[];
  /** The version's xlsx holds its charts (sheet ADR 519): nothing to
   *  replay. Absent in versions saved before the engine wrote charts. */
  chartsInXlsx?: true;
  /** Plan G4 — the chart slots the version's bytes no longer carry (charts
   *  read from the file, deleted and dropped by the save): re-opened on
   *  load before the journal replays, so every chart keeps its index. */
  chartSlots?: number[];
}

/** Save the workbook as a content-addressed version named `name`. */
export async function snapshotVersion(
  engine: SheetEngine,
  name: string,
): Promise<{
  hash: string;
  parts: PartChange[];
  bytes: Uint8Array;
  meta: VersionMeta;
}> {
  const bytes = engine.saveXlsx();
  const chartSlots = engine.chartTombstones?.() ?? [];
  const meta: VersionMeta = {
    v: 1,
    name,
    chartOps: [],
    chartsInXlsx: true,
    ...(chartSlots.length > 0 ? { chartSlots } : {}),
  };
  const metaBytes = new TextEncoder().encode(JSON.stringify(meta));
  const all = new Uint8Array(bytes.length + 1 + metaBytes.length);
  all.set(bytes, 0);
  all.set(metaBytes, bytes.length + 1);
  const hash = await sha256HexPrefix(all, 32);
  return {
    hash,
    bytes,
    meta,
    parts: [
      { path: `${VERSIONS}${hash}.xlsx`, bytes },
      { path: `${VERSIONS}${hash}.json`, bytes: metaBytes },
    ],
  };
}

/** A stored version's bytes and meta; null when it is not stored. */
export async function readVersion(
  host: BundleHost,
  hash: string,
): Promise<{ bytes: Uint8Array; meta: VersionMeta } | null> {
  const bytes = await host.parts.read(`${VERSIONS}${hash}.xlsx`);
  const metaBytes = await host.parts.read(`${VERSIONS}${hash}.json`);
  if (!bytes || !metaBytes) return null;
  const meta = JSON.parse(new TextDecoder().decode(metaBytes)) as VersionMeta;
  return { bytes, meta };
}

/** Redo the chart work a version saved before the engine wrote charts keeps
 *  beside its bytes; a later version holds its charts already. */
export function replayCharts(
  engine: SheetEngine,
  meta: VersionMeta,
  refused: (err: unknown) => void,
): void {
  if (meta.chartsInXlsx) return;
  const slots = new Set(meta.chartSlots ?? []);
  for (const op of meta.chartOps) {
    // A delete the saved bytes already carry out (its slot re-opened deleted
    // before this).
    if (op.op === "delete" && slots.has(op.index!)) continue;
    try {
      if (op.op === "add")
        engine.addChart(
          op.sheet!,
          op.values!,
          op.categories ?? "",
          op.kind!,
          op.title ?? "",
        );
      else if (op.op === "update") engine.updateChart?.(op.index!, op.patch!);
      else engine.deleteChart?.(op.index!);
    } catch (err) {
      refused(err);
    }
  }
}

/**
 * Commit a saved workbook version: its parts first (content-addressed, so
 * harmless when the commit then fails), then `label()`'s mutation, with the
 * page changes that belong to the write (`pageOps`: a deleted chart's placed
 * copies) in the same batch — one document undo step — and then the page
 * refresh INTO that step. A write that changed nothing commits no label: an
 * empty step would make the next undo take back nothing (finding SHT-2).
 */
export async function commitVersion(
  host: BundleHost,
  bridge: Pick<ObjectBridge, "refreshInStep">,
  version: { parts: readonly PartChange[]; changed: boolean },
  label: () => Promise<unknown>,
  pageOps?: () => Promise<readonly Mutation[]>,
): Promise<void> {
  let step: number | undefined;
  try {
    for (const part of version.parts) {
      if (part.bytes) await host.parts.write(part.path, part.bytes);
    }
    if (!version.changed) return;
    const labelOp = await label();
    const page = (await pageOps?.()) ?? [];
    let outcome: MutationOutcome =
      page.length > 0
        ? await host.document.mutate({
            op: "batch",
            args: { ops: [...page, labelOp] },
          } as never)
        : await host.document.mutate(labelOp as never);
    if (page.length > 0 && !outcome.applied) {
      host.log.warn(
        "object model: the page part of the write was refused — the workbook changed, the page did not",
        outcome,
      );
      outcome = await host.document.mutate(labelOp as never);
    }
    if (!outcome.applied) {
      host.log.warn(
        "object model: the version label was refused — the change is not an undo step",
        outcome,
      );
    } else step = outcome.appliedSeq;
  } finally {
    // Without a step (nothing changed, the label refused, a door threw) the
    // refresh is scheduled as after any edit.
    await bridge.refreshInStep(step);
  }
}
