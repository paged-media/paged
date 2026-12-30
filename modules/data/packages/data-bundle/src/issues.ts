// Data issues (data ADR 564; editor ADR 291, amended 2026-10-24): what may be
// wrong with the content the data placed — text that does not fit its frame,
// a picture missing or too coarse for its frame, a value empty or failed,
// records a flow could not place. The data door serves them (`issues`) and
// the session publishes them to the Problems panel (`host.diagnostics`).
//
// Thin, like the rest of the bundle: every fact here is either the engine's
// own output (a binding's sync state, a resolved value, the paginator's
// overflow) or a geometry read of the host (a story's frame chain, a frame's
// size). Nothing is decided about the data in TypeScript.

import type {
  BundleHost,
  DataIssue,
  Diagnostic,
  ElementId,
  LinkSummary,
} from "@paged-media/plugin-api";
import { t as tr } from "@paged-media/strings";

import { ISSUES } from "./messages";

/** The key the session publishes its issues under (`host.diagnostics`). */
export const ISSUES_DIAGNOSTICS_KEY = "issues";

/** A table cell whose text does not fit its row, as the host names it. */
interface OversetCell {
  table: string;
  row: number;
  column: number;
}

/** Text paged.data placed: a story it wrote into, or a frame whose story is
 *  read when needed. */
export interface TextTarget {
  binding: string;
  storyId?: string | null;
  frame?: string;
  record?: number;
  /** A table paged.data lowered: the host's overflow of its story may be a
   *  cell's text that does not fit its row (the engine reports a cell's
   *  overset as its story's), so the message names both. */
  table?: boolean;
}

/** Overset text: every story `targets` names whose frame chain reports
 *  overflow, once per story, at the frame the text runs out of. `storyOf`
 *  finds a frame's story. The host's report is the composer's and is
 *  authoritative (it includes text wrap, tables and every size in the
 *  story). A host that lays text out without fonts reports no overflow,
 *  so a story the host calls fitting is also `measure`d over its frames in
 *  chain order (the engine wraps its runs at the host's advances through
 *  each frame in turn, the rule Data Merge's overset uses), and an overset
 *  one is named at the chain's last frame, its message saying it is an
 *  estimate. A read that fails reports nothing. */
export async function oversetIssues(
  host: BundleHost,
  targets: readonly TextTarget[],
  storyOf: (frame: string) => Promise<string | null>,
  measure?: (story: string, frames: readonly string[]) => Promise<boolean>,
): Promise<DataIssue[]> {
  const byStory = new Map<string, TextTarget>();
  for (const t of targets) {
    let story = t.storyId ?? null;
    if (!story && t.frame) {
      try {
        story = await storyOf(t.frame);
      } catch {
        story = null;
      }
    }
    if (story && !byStory.has(story)) byStory.set(story, t);
  }
  const out: DataIssue[] = [];
  // The table cells each story's text overflows, as the host's layout names
  // them (`StorySummary.oversetCells`, an engine that names none answers
  // nothing): read once, for the tables among the targets.
  let cellsOf = new Map<string, readonly OversetCell[]>();
  if ([...byStory.values()].some((t) => t.table)) {
    try {
      const stories = await host.document.collection<{
        selfId: string;
        oversetCells?: readonly OversetCell[];
      }>("stories");
      cellsOf = new Map(
        stories
          .filter((s) => (s.oversetCells?.length ?? 0) > 0)
          .map((s) => [s.selfId, s.oversetCells!]),
      );
    } catch {
      // no story summaries: the table's frame is still checked
    }
  }
  for (const [story, t] of byStory) {
    let links: readonly { frameId: string; overflow: boolean }[];
    try {
      links = await host.document.frameChain(story);
    } catch {
      continue;
    }
    const cells = t.table ? (cellsOf.get(story) ?? []) : [];
    if (cells.length > 0 && links.length > 0) {
      // The composer named the cells: one notice each, at the table's frame.
      for (const c of cells)
        out.push({
          kind: "overset",
          severity: "warning",
          message: tr(ISSUES.oversetCell, {
            binding: t.binding,
            row: c.row + 1,
            column: c.column + 1,
          }),
          binding: t.binding,
          address: `textFrame:${links[0]!.frameId}`,
        });
      continue;
    }
    let over = links.find((l) => l.overflow);
    let estimated = false;
    if (!over && links.length > 0 && measure) {
      try {
        if (
          await measure(
            story,
            links.map((l) => l.frameId),
          )
        ) {
          over = links[links.length - 1];
          estimated = true;
        }
      } catch {
        // Not measurable now: the host's answer stands.
      }
    }
    if (!over) continue;
    out.push({
      kind: "overset",
      severity: "warning",
      message: oversetMessage(t, estimated),
      binding: t.binding,
      address: `textFrame:${over.frameId}`,
      ...(t.record === undefined ? {} : { record: t.record }),
    });
  }
  return out;
}

/** The overset message: a table's names its cells too; a measured one
 *  says it is an estimate, not the composer's word. */
function oversetMessage(t: TextTarget, estimated: boolean): string {
  if (t.table && !estimated)
    return tr(ISSUES.oversetTable, { binding: t.binding });
  if (t.record === undefined)
    return tr(estimated ? ISSUES.oversetEstimated : ISSUES.overset, {
      binding: t.binding,
    });
  return tr(estimated ? ISSUES.oversetRecordEstimated : ISSUES.oversetRecord, {
    binding: t.binding,
    record: t.record + 1,
  });
}

/** What the session knows of an image binding since its last placement. */
export interface ImageNote {
  /** The reason nothing was placed. */
  missing?: string;
}

/** The picture issues: the missing ones, then the ones the engine finds too
 *  coarse for the size they are placed at (`LinkSummary.belowPpi`, engine
 *  ADR 1533). */
export function imageIssues(
  notes: ReadonlyMap<string, ImageNote>,
  targetOf: (binding: string) => ElementId | undefined,
  links: readonly LinkSummary[],
): DataIssue[] {
  const coarse = new Map(
    links.filter((l) => l.belowPpi != null).map((l) => [l.hostSelfId, l]),
  );
  const missing: DataIssue[] = [];
  const tooCoarse: DataIssue[] = [];
  for (const [binding, note] of notes) {
    const target = targetOf(binding);
    const at = target
      ? { address: `${target.kind}:${String(target.id)}` }
      : undefined;
    const link = target ? coarse.get(String(target.id)) : undefined;
    if (note.missing !== undefined)
      missing.push({
        kind: "missingAsset",
        severity: "error",
        message: tr(ISSUES.missingAsset, { binding, reason: note.missing }),
        binding,
        ...at,
      });
    else if (link)
      tooCoarse.push({
        kind: "lowResolution",
        severity: "warning",
        message: tr(ISSUES.lowResolution, {
          binding,
          ppi: Math.round(link.effectivePpi ?? 0),
          min: link.belowPpi!,
        }),
        binding,
        ...at,
      });
  }
  return [...missing, ...tooCoarse];
}

/** The issues as the Problems panel lists them: the page item they are in
 *  as the source (the `Diagnostic` carries no document location to jump
 *  to; the Data panel's issues line selects the items). */
export function issueDiagnostics(issues: readonly DataIssue[]): Diagnostic[] {
  return issues.map((i) => ({
    severity: i.severity,
    message: i.message,
    ...(i.address
      ? { source: i.address }
      : i.binding
        ? { source: i.binding }
        : {}),
  }));
}
