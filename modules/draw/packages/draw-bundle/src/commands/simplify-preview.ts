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

// SIMPLIFY'S LIVE PREVIEW — what the Path Options panel's Simplify
// section draws over the canvas while its tolerance or corner angle is
// edited, before anything is written.
//
// WHAT IT DRAWS. The selected paths as Simplify would leave them, mapped
// to page space, as a DASHED cubic preview path per contour, plus the
// anchor counts before and after (the section shows them).
//
// EXACTLY WHAT APPLY WRITES. The preview is the ENGINE's answer to the
// very mutation Apply sends (`simplifyMutationFor`, `./path-ops.ts`: the
// engine's `simplifyPath`, its corner angle included), run as a DRY RUN —
// engine ADR 1310's `requestPreview`, which applies a write to a copy of
// the document and answers the outlines it leaves, the document, its
// history and its revision untouched. One implementation for both, at
// every setting; where Apply would be refused, nothing is previewed.
//
// THE DOOR. The dry run has no `host.document` facade yet, so it goes
// through the built-ins' marked escape hatch `host.editor.client.send`,
// guarded as `../raw-wire.ts` guards its reads: a host without the hatch
// (an isolate, a stub), a send that fails and a reply of another kind all
// answer no preview — never a different one.
//
// WHERE IT DRAWS. A RETAINED overlay layer of the bundle's own
// (`overlay.layers@1`), so the active tool's preview slot cannot wipe it
// and it cannot wipe the tool's; on a host without layers, the multi-shape
// tool-preview slot (`setToolPreviews`).

import type {
  BundleHost,
  ElementId,
  Mutation,
  OverlayLayer,
  PathAnchorsResult,
  ToolPreviewShape,
} from "@paged-media/plugin-api";
import { contourRanges } from "@paged-media/vector-geometry";

import { anchorsToPage, tableOfRead } from "./path-rewrite";
import { simplifyMutationFor, supportsPathOps } from "./path-ops";

export interface SimplifyPreviewOptions {
  tolerance: number;
  /** Degrees, 0–180; 0 = the plain simplify. */
  cornerAngle: number;
}

export interface SimplifyPreview {
  shapes: ToolPreviewShape[];
  /** Anchors before / after, summed over the previewed paths. */
  before: number;
  after: number;
}

/** What the engine's dry run answers that this preview reads (the wire's
 *  `PreviewReport`, typed here: it is not in the contract's curated
 *  subset). */
interface DryRunReport {
  applied: boolean;
  outlines: PathAnchorsResult[];
}

/** The engine's dry run of `mutation` (engine ADR 1310), answering the
 *  outlines of `items` as the write would leave them; null when the host
 *  has no hatch, the send fails or the reply is another kind. */
async function dryRun(
  host: BundleHost,
  mutation: Mutation,
  items: readonly ElementId[],
): Promise<DryRunReport | null> {
  const client = (host as { editor?: { client?: { send?: unknown } } }).editor
    ?.client;
  if (typeof client?.send !== "function") return null;
  try {
    const reply = (await host.editor.client.send({
      kind: "requestPreview",
      payload: { mutation, items: [...items] },
    })) as { kind?: string; payload?: DryRunReport } | null;
    if (reply?.kind !== "previewed" || !reply.payload) return null;
    return Array.isArray(reply.payload.outlines) ? reply.payload : null;
  } catch {
    return null;
  }
}

/** The preview of simplifying `targets` at `options`: the engine's dry
 *  run of what Apply writes. A read; a write the engine would refuse (and
 *  a host with no dry run) previews nothing. */
export async function simplifyPreviewOf(
  host: BundleHost,
  targets: readonly ElementId[],
  options: SimplifyPreviewOptions,
): Promise<SimplifyPreview> {
  const out: SimplifyPreview = { shapes: [], before: 0, after: 0 };
  const items = targets.filter(supportsPathOps);
  const mutation = simplifyMutationFor(
    items,
    Math.max(0, options.tolerance),
    options.cornerAngle,
  );
  if (!mutation) return out;
  const report = await dryRun(host, mutation, items);
  if (!report?.applied) return out;
  for (const after of report.outlines) {
    const pageId = after.pageId;
    if (!pageId) continue;
    const before = await host.document.pathAnchors(after.id).catch(() => null);
    if (!before) continue;
    const { table, matrix } = tableOfRead(after);
    out.before += before.anchors.length;
    out.after += table.anchors.length;
    const ranges = contourRanges(table.anchors.length, table.subpathStarts);
    ranges.forEach(([from, to], i) => {
      const open = table.subpathOpen?.[i] ?? false;
      out.shapes.push({
        pageId,
        anchors: anchorsToPage(table.anchors.slice(from, to), matrix),
        close: !open,
        dashed: true,
      });
    });
  }
  return out;
}

const layers = new WeakMap<BundleHost, OverlayLayer>();

/** Show `shapes` (null / empty clears). The layer is created on the
 *  first shapes it is given and its id is generated by the host — one
 *  bundle can be reached through several host wrappers, and a fixed id
 *  would collide between them. */
export function showSimplifyPreview(
  host: BundleHost,
  shapes: readonly ToolPreviewShape[] | null,
): void {
  const any = !!shapes && shapes.length > 0;
  if (host.supports("overlay.layers@1")) {
    let layer = layers.get(host);
    if (!layer) {
      if (!any) return;
      layer = host.overlay.layer();
      layers.set(host, layer);
    }
    if (any) layer.set(shapes!);
    else layer.clear();
    return;
  }
  host.overlay.setToolPreviews(any ? shapes : null);
}

/** Clear it. */
export function clearSimplifyPreview(host: BundleHost): void {
  showSimplifyPreview(host, null);
}
