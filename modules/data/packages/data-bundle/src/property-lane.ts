// ADR 558 — committing property bindings. The engine decided every value
// (`resolve_properties_at`); the engine's one property writer
// (`paged_merge::property`, PM-0023 D9) resolves which objects each selector
// names, finds or mints each colour's swatch and writes the lot as ONE batch,
// one undo step per apply. A data set's property rows go through the data set
// writer (`commitDataSet`), which writes them the same way.

import type { BundleHost } from "@paged-media/plugin-api";

import { oidSelector, type PropertyApply } from "../../data-host-model/src";

export interface PropertyLaneResult {
  /** Objects written. */
  applied: number;
  /** Engine undo steps the apply took (0, 1, or 2 with a swatch mint). */
  undoSteps: number;
  /** `binding → why it wrote nothing` (keep, fail, no target, refused). */
  skipped: Record<string, string>;
  /** `binding → objects written`. */
  written: Record<string, number>;
  /** Host calls made (the count budget). */
  calls: number;
}

/** One apply's property writes as the engine's writer takes them; `hostOids`
 *  maps a binding carried by its element's label (`target: "host"`) to that
 *  element's oid. */
export function propertiesLowered(
  applies: readonly PropertyApply[],
  hostOids: Readonly<Record<string, string>>,
) {
  const hosts: Record<string, string> = {};
  for (const a of applies) {
    const oid = hostOids[a.binding];
    if (a.property.target === "host" && oid)
      hosts[a.binding] = oidSelector(oid);
  }
  return { kind: "properties" as const, applies: [...applies], hosts };
}

/**
 * Hand one apply's property writes (visibility ones as their
 * `elementVisible` property) to the engine's one property writer (PM-0023
 * D9; `doc.dataApply({ lowered: { kind: "properties" } })`,
 * `paged_merge::property`, the writer `paged data apply` uses): it resolves
 * every selector, finds or mints each colour's swatch and writes the lot as
 * one batch, one undo step, a refused write reported and the rest written.
 * One host call.
 */
export async function writeProperties(
  host: BundleHost,
  applies: readonly PropertyApply[],
  hostOids: Readonly<Record<string, string>> = {},
): Promise<PropertyLaneResult> {
  const result: PropertyLaneResult = {
    applied: 0,
    undoSteps: 0,
    skipped: {},
    written: {},
    calls: 0,
  };
  if (applies.length === 0) return result;
  const refuse = (why: string) => {
    for (const a of applies) result.skipped[a.binding] = why;
    return result;
  };
  const model = (host as { model?: BundleHost["model"] }).model;
  result.calls++;
  try {
    const doc = await model?.activeDocument();
    if (!doc) return refuse("the engine cannot write the properties here");
    const report = (await doc.dataApply({
      lowered: propertiesLowered(applies, hostOids),
    })) as Partial<PropertyLaneResult>;
    result.applied = report.applied ?? 0;
    result.undoSteps = report.undoSteps ?? 0;
    Object.assign(result.written, report.written ?? {});
    Object.assign(result.skipped, report.skipped ?? {});
    return result;
  } catch (err) {
    return refuse(
      `the engine refused the properties: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
