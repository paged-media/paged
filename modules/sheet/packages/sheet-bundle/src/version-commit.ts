// A saved workbook version (ADR 323, `object-model.ts`; the Rust crate
// `sheet-file` writes it): its parts, read back for an undo, a redo or an open; and a
// typed command's write, committed through the bundle's own doors
// (`commandWrite`): the version's parts, its label as ONE document mutation,
// and the page refresh the write provokes inside that same undo step (sheet
// ADR 534).

import type {
  BundleHost,
  Mutation,
  MutationOutcome,
  PartChange,
} from "@paged-media/plugin-api";

import type { SheetVersion } from "./engine-objects";
import type { ObjectBridge } from "./object-bridge";

/** Where the versions are stored, in the plugin's parts. */
const VERSIONS = "versions/";

/** The parts that keep a version. */
export function versionParts(v: SheetVersion): PartChange[] {
  const meta = new TextEncoder().encode(v.meta);
  return [
    { path: `${VERSIONS}${v.hash}.xlsx`, bytes: v.xlsx },
    { path: `${VERSIONS}${v.hash}.json`, bytes: meta },
  ];
}

/** A stored version; null when it is not stored. */
export async function readVersion(
  host: BundleHost,
  hash: string,
): Promise<SheetVersion | null> {
  const xlsx = await host.parts.read(`${VERSIONS}${hash}.xlsx`);
  const meta = await host.parts.read(`${VERSIONS}${hash}.json`);
  return xlsx && meta
    ? { hash, xlsx, meta: new TextDecoder().decode(meta) }
    : null;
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
