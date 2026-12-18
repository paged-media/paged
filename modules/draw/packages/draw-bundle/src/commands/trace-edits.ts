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

// What a Re-trace would discard (Direct Layout 24.10). Each region a
// trace makes carries the shape key and the swatch it was traced with
// (`TracedRegionMarker`); a region of the image's current trace whose
// shape or paint differs now was edited by hand. A region traced before
// the keys existed cannot be judged and is counted apart. Reads on
// request only: the Image trace panel asks before it replaces.

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import { applyAffine } from "@paged-media/vector-geometry";

import { linkIndex } from "../link-index";
import {
  imageTraceOf,
  traceGenerationOf,
  tracedRegionOf,
  type ImageTraceRecord,
} from "./image-trace";
import { shapeKeyOf } from "./trace-shape";

export interface TraceEdits {
  record: ImageTraceRecord;
  /** The regions of the current trace. */
  regions: number;
  /** Of those, edited by hand since the trace. */
  edited: number;
  /** Of those, traced before shape keys: cannot be judged. */
  unknown: number;
  /** What shows the trace: its group, else its first region. */
  artwork: ElementId | null;
}

const keyOf = (id: ElementId) => `${id.kind}:${String(id.id)}`;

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
  let edited = 0;
  let unknown = 0;
  for (const id of generation.regions) {
    const marker = markers.get(keyOf(id));
    if (!marker?.shape) {
      unknown += 1;
      continue;
    }
    const table = await host.document.pathAnchors(id).catch(() => null);
    const matrix = table?.itemTransform ?? null;
    const shape = table
      ? shapeKeyOf(
          table.anchors.map((a) =>
            matrix
              ? (applyAffine(matrix, a.anchor[0], a.anchor[1]) as [
                  number,
                  number,
                ])
              : ([a.anchor[0], a.anchor[1]] as [number, number]),
          ),
        )
      : null;
    const props = await host.document.elementProperties(id).catch(() => null);
    const refs = (props?.entries ?? [])
      .filter(
        (e) => e.path === "frameFillColor" || e.path === "frameStrokeColor",
      )
      .map((e) => e.value?.value);
    const painted = marker.paint === undefined || refs.includes(marker.paint);
    if (shape !== marker.shape || !painted) edited += 1;
  }
  return {
    record,
    regions: generation.regions.length,
    edited,
    unknown,
    artwork: generation.group ?? generation.regions[0] ?? null,
  };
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
