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

// Phase 2d — gradient-fill ASSIGNMENT as command-driven presets (the
// dash.ts precedent, applied to B-03).
//
// A gradient assignment is a MULTI-MUTATION, array-valued flow: create
// the two stop swatches, create the gradient over them (`GradientSpec
// { stops: [...] }` — a vector, above the scalar §11.5 binding
// ceiling), then point each selected element's `frameFillColor` at the
// gradient's self-id (the B-03 ref assignment, pinned by
// `test/headless/gradient-fill.spec.ts`). The fill panel's schema
// can't express that, so each preset is a COMMAND; the panel's
// gradient section (angle/length, scalar) then steers the result.
//
// FINDING honored (gradient-fill.spec): `mutationApplied.createdId` is
// NULL for collection creates (it carries page-item ids only), so the
// stop swatches AND the gradient are named via `selfId` (a fresh
// `u<hex>` nonce per invocation — repeat invocations must not collide)
// and referenced by those names.
//
// Host-agnostic: imports only plugin-api types; every engine touch is
// `host.document.mutate` (the single write door).

import type {
  BundleHost,
  Disposable,
  ElementId,
  Mutation,
} from "@paged-media/plugin-api";

import { registerCommand } from "../command-registry";
import { drawOrLog, idle, NOTHING_NAMED } from "./drawing";
import { batchMutationFor } from "./batch-handles";
import { defineMessages } from "@paged-media/strings";

/** Command titles, message keys `registerCommand` reads in the editor's locale. */
const M = defineMessages("draw.fillGradient", {
  linear: "Fill: Linear gradient",
  radial: "Fill: Radial gradient",
});
/** The command category the gradient-fill presets group under. */
export const FILL_COMMAND_CATEGORY = "Fill";

/** A named gradient-fill preset: the gradient kind the command creates
 *  (black → white, 0..100%) and assigns to the selection's fill. */
export interface FillGradientPreset {
  /** The namespaced command id (under the manifest id). */
  id: string;
  /** The menu/command title. */
  title: string;
  /** `GradientSpec.kind` — `"Linear"` | `"Radial"`. */
  kind: "Linear" | "Radial";
}

/** The two v1 gradient-fill presets. */
export const FILL_GRADIENT_PRESETS: readonly FillGradientPreset[] = [
  {
    id: "media.paged.draw.command.fillGradientLinear",
    title: M.linear,
    kind: "Linear",
  },
  {
    id: "media.paged.draw.command.fillGradientRadial",
    title: M.radial,
    kind: "Radial",
  },
] as const;

/** The contributed command ids, in registration order. */
export const FILL_GRADIENT_COMMAND_IDS = FILL_GRADIENT_PRESETS.map((p) => p.id);

/** The ids of a new ramp: the first of the document's own numbering that
 *  `taken` leaves, as `paged` gives them. */
export function freeFillGradientIds(taken: Iterable<string> = []): {
  stopA: string;
  stopB: string;
  gradient: string;
} {
  const used = new Set(taken);
  for (let n = 1; ; n++) {
    const ids = {
      stopA: `Color/udrawga${n}`,
      stopB: `Color/udrawgb${n}`,
      gradient: `Gradient/udrawg${n}`,
    };
    if (!Object.values(ids).some((id) => used.has(id))) return ids;
  }
}

/** The mutation SEQUENCE one preset commits: two stop swatches (black,
 *  white), the gradient over them, then one `frameFillColor` ref
 *  assignment per selected element. Exported so the conformance spec
 *  asserts the EXACT wire shapes the live command emits (no second
 *  copy to drift from). The command sends them as ONE batch. */
export function fillGradientMutationsFor(
  elementIds: ElementId[],
  preset: FillGradientPreset,
  ids: { stopA: string; stopB: string; gradient: string },
): Mutation[] {
  return [
    {
      op: "createSwatch",
      args: {
        spec: {
          selfId: ids.stopA,
          name: `${preset.kind} stop A`,
          space: "RGB",
          value: [0, 0, 0],
        },
      },
    },
    {
      op: "createSwatch",
      args: {
        spec: {
          selfId: ids.stopB,
          name: `${preset.kind} stop B`,
          space: "RGB",
          value: [255, 255, 255],
        },
      },
    },
    {
      op: "createGradient",
      args: {
        spec: {
          selfId: ids.gradient,
          name: `Fill ${preset.kind}`,
          kind: preset.kind,
          stops: [
            { stopColor: ids.stopA, locationPct: 0 },
            { stopColor: ids.stopB, locationPct: 100 },
          ],
        },
      },
    },
    ...elementIds.map((elementId): Mutation => ({
      op: "setElementProperty",
      args: {
        elementId,
        path: "frameFillColor",
        value: { type: "colorRef", value: ids.gradient },
      },
    })),
  ];
}

/** Apply one gradient-fill preset to the current selection. No
 *  selection ⇒ no-op (a debug log, never a throw). A rejected step is
 *  warned and STOPS the sequence (no fill pointing at a gradient that
 *  failed to exist). */
export async function applyFillGradientPreset(
  host: BundleHost,
  preset: FillGradientPreset,
): Promise<void> {
  const selection = host.selection.get();
  if (selection.length === 0) {
    idle(host, preset.id, NOTHING_NAMED);
    return;
  }
  const swatches = await host.document.collection<{ selfId: string }>(
    "swatches",
  );
  const mutations = fillGradientMutationsFor(
    selection,
    preset,
    freeFillGradientIds(swatches.map((s) => s.selfId)),
  );
  // ONE batch: one undo step for the swatches, the gradient and every
  // fill (DRW-1); a refused child rolls the whole batch back, so no fill
  // points at a gradient that failed to exist.
  await drawOrLog(host, preset.id, batchMutationFor(mutations));
}

/** Register both gradient-fill commands (the dash-command pattern).
 *  Returns a Disposable dropping both registrations. */
export function contributeFillGradientCommands(host: BundleHost): Disposable {
  const disposers = FILL_GRADIENT_PRESETS.map((preset) =>
    registerCommand(host, {
      id: preset.id,
      title: preset.title,
      category: FILL_COMMAND_CATEGORY,
      handler: () => applyFillGradientPreset(host, preset),
    }),
  );
  return {
    dispose() {
      for (const d of disposers) d.dispose();
    },
  };
}
