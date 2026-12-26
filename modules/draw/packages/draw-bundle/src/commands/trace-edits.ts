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
// What a Re-trace would discard (Direct Layout 24.10, draw ADR 377). Each
// region a trace makes carries what it was when traced (`TracedRegionMarker`:
// its shape key, its swatch and that swatch's colour, its stroke weight), and
// the record says how many there were. A region of the current trace that
// differs now, in shape or in ANY part of its look, was edited by hand; one
// that is missing was deleted by hand. What was traced before these were kept
// cannot be judged and is counted apart. Every replacement asks here first.

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import { fnv1a32 } from "@paged-media/helpers";
import { applyAffine } from "@paged-media/vector-geometry";

import { linkIndex } from "../link-index";
import {
  imageTraceOf,
  traceGenerationOf,
  tracedRegionOf,
  type ImageTraceRecord,
  type TracedRegionMarker,
} from "./image-trace";
import { shapeKeyOf } from "./trace-shape";

export interface TraceEdits {
  record: ImageTraceRecord;
  /** The regions of the current trace. */
  regions: number;
  /** Of those, edited by hand since the trace. */
  edited: number;
  /** Regions the trace made that are no longer in the document. */
  removed: number;
  /** Regions traced before their look was kept: cannot be judged. */
  unknown: number;
  /** The trace's group carries a look of its own. */
  group: boolean;
  /** What shows the trace: its group, else its first region. */
  artwork: ElementId | null;
}

/** May the trace be replaced without asking? */
export const isUntouched = (e: TraceEdits): boolean =>
  e.edited === 0 && e.removed === 0 && e.unknown === 0 && !e.group;

const keyOf = (id: ElementId) => `${id.kind}:${String(id.id)}`;

type Entry = NonNullable<
  Awaited<ReturnType<BundleHost["document"]["elementProperties"]>>
>["entries"][number];

/** Read through its own check (shape, paint), or no part of the look. */
const NOT_LOOK = new Set([
  "frameBounds",
  "frameTransform",
  "framePath",
  "frameScaleX",
  "frameScaleY",
  "frameFillColor",
  "frameStrokeColor",
  "frameStrokeWeight",
  "frameShapeSides",
  "itemLayer",
]);

/** What an untouched path answers where the answer is not blank. */
const PLAIN: Record<string, unknown> = {
  frameFillRule: "NonZero",
  frameGradientStrokeMode: "Within",
  frameDropShadowKnockedOut: true,
  frameDropShadowMode: "Drop",
};

function isBlank(value: unknown): boolean {
  if (value === null || value === undefined || value === "") return true;
  if (value === false || value === 0) return true;
  if (Array.isArray(value)) return value.every(isBlank);
  if (typeof value === "object") return Object.values(value).every(isBlank);
  return false;
}

/** Does an item carry any look beyond a plain fill and stroke? */
function hasOwnLook(entries: readonly Entry[]): boolean {
  return entries.some((e) => {
    if (e.path === "elementVisible") return e.value?.value === false;
    if (!/^(frame|group|appliedObjectStyle$)/.test(e.path)) return false;
    if (NOT_LOOK.has(e.path)) return false;
    const v = e.value?.value ?? null;
    return !isBlank(v) && v !== PLAIN[e.path];
  });
}

const valueAt = (entries: readonly Entry[], path: string): unknown =>
  entries.find((e) => e.path === path)?.value?.value ?? null;

/** Is the region painted as it was traced? */
function paintedAsTraced(
  entries: readonly Entry[],
  marker: TracedRegionMarker,
  colors: ReadonlyMap<string, string>,
): boolean {
  const fill = valueAt(entries, "frameFillColor");
  const stroke = valueAt(entries, "frameStrokeColor");
  const [painted, bare] =
    marker.weight === undefined ? [fill, stroke] : [stroke, fill];
  if (painted !== marker.paint || bare !== null) return false;
  if (marker.weight !== undefined) {
    const now = Number(valueAt(entries, "frameStrokeWeight"));
    if (Math.abs(now - marker.weight) > 1e-3) return false;
  }
  // The swatch itself, recoloured or deleted.
  return colors.get(marker.paint!) === marker.color;
}

/** The current trace of `source` and its hand edits, or null when the
 *  image has not been traced. */
export async function traceEditsOf(
  host: BundleHost,
  source: ElementId,
): Promise<TraceEdits | null> {
  const record = imageTraceOf(
    await host.document.getMetadata(source).catch(() => null),
  );
  if (!record) return null;
  const generation = await traceGenerationOf(host, source, record);
  const { linked } = await linkIndex(host).snapshot();
  const markers = new Map(
    linked.map((l) => [keyOf(l.id), tracedRegionOf(l.envelope)] as const),
  );
  const paints = new Set(
    [...markers.values()].flatMap((m) => (m?.paint ? [m.paint] : [])),
  );
  const colors = new Map(
    (await host.document.swatchDisplay([...paints]).catch(() => [])).map(
      (d) => [d.id, d.rgbHex.toLowerCase()] as const,
    ),
  );
  let edited = 0;
  let unknown = 0;
  for (const id of generation.regions) {
    const marker = markers.get(keyOf(id));
    if (!marker?.shape || !marker.paint || !marker.color) {
      unknown += 1;
      continue;
    }
    const table = await host.document.pathAnchors(id).catch(() => null);
    const matrix = table?.itemTransform ?? null;
    const shape = table
      ? shapeKeyOf(
          matrix
            ? table.anchors.map((a) => ({
                anchor: applyAffine(matrix, a.anchor[0], a.anchor[1]),
                left: applyAffine(matrix, a.left[0], a.left[1]),
                right: applyAffine(matrix, a.right[0], a.right[1]),
              }))
            : table.anchors,
        )
      : null;
    const entries =
      (await host.document.elementProperties(id).catch(() => null))?.entries ??
      [];
    if (
      shape !== marker.shape ||
      !paintedAsTraced(entries, marker, colors) ||
      hasOwnLook(entries)
    )
      edited += 1;
  }
  const group = generation.group
    ? ((
        await host.document
          .elementProperties(generation.group)
          .catch(() => null)
      )?.entries ?? [])
    : [];
  return {
    record,
    regions: generation.regions.length,
    edited,
    removed: Math.max(0, (record.count ?? 0) - generation.regions.length),
    unknown,
    group: hasOwnLook(group),
    artwork: generation.group ?? generation.regions[0] ?? null,
  };
}

/** A cheap fingerprint of encoded image bytes: the length and FNV-1a
 *  over at most 64 KiB sampled evenly. Pure. */
export function bytesPrint(bytes: Uint8Array): string {
  const n = bytes.length;
  const step = Math.max(1, Math.floor(n / 65536));
  const sampled = new Uint8Array(Math.ceil(n / step));
  for (let i = 0, k = 0; i < n; i += step) sampled[k++] = bytes[i]!;
  return `${n}:${fnv1a32(sampled).toString(16)}`;
}

/** The file name a trace record's link names. */
export function sourceNameOf(record: ImageTraceRecord): string {
  if (record.uri.startsWith("data:")) return record.uri.slice(0, 24);
  // The last path segment, without a scheme ("file:blocks.png").
  const tail = (record.uri.split(/[\\/]/).pop() ?? record.uri).replace(
    /^[a-z][a-z0-9+.-]*:/i,
    "",
  );
  try {
    return decodeURIComponent(tail);
  } catch {
    return tail;
  }
}
