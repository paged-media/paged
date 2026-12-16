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

// What a record puts in the document besides our fields, resolved at that
// record and written by nobody here: a barcode's symbol (Place this record
// writes it) and, for a try on a copy (`candidates.ts`), the properties and
// barcodes as the engine's writers take them.

import type { BundleHost, ElementId } from "@paged-media/plugin-api";

import type { LoweredBarcode } from "../../data-host-model/src";
import type { Lowered } from "./candidates";
import type { DataEngineLike } from "./engine";

export interface RecordContentsContext {
  host: BundleHost;
  ensureEngine(): Promise<DataEngineLike>;
  /** The frame each placed barcode is drawn in, by binding. */
  barcodeTargets: ReadonlyMap<string, { elementId: string }>;
  propertiesAt(record: number): Promise<Lowered | null>;
}

export function recordContents(ctx: RecordContentsContext) {
  /** A bound barcode's symbol at a record, scaled to its frame, and that
   *  frame; `atRecord` is false on a wasm that predates the lane, which
   *  answers the first record's. Resolved, for a write; `look` reads it and
   *  leaves the binding's sync state. */
  async function barcodeAt(id: string, record: number, look = false) {
    const e = await ctx.ensureEngine();
    const frame = ctx.barcodeTargets.get(id)?.elementId ?? null;
    let [boxW, boxH] = [72, 72];
    if (frame) {
      const [geom] = await ctx.host.document.elementGeometry([
        { kind: "rectangle", id: frame } as ElementId,
      ]);
      const bounds = geom?.bounds as
        [number, number, number, number] | undefined;
      if (bounds) {
        const [top, left, bottom, right] = bounds;
        boxW = Math.max(1, right - left);
        boxH = Math.max(1, bottom - top);
      }
    }
    const { lower_barcode_at: lowerAt } = e as {
      lower_barcode_at?: (
        b: string,
        r: number,
        w: number,
        h: number,
      ) => unknown;
    };
    const atRecord = typeof lowerAt === "function";
    const symbol = (
      look
        ? e.read_barcode_at?.(id, record, boxW, boxH)
        : atRecord
          ? lowerAt.call(e, id, record, boxW, boxH)
          : e.lower_barcode(id, boxW, boxH)
    ) as LoweredBarcode | null | undefined;
    return { symbol: symbol ?? null, frame, atRecord };
  }

  /** What a record puts in the document besides our fields, as the engine's
   *  writers take it: the bound properties and the placed barcodes. */
  async function othersAt(record: number): Promise<Lowered[]> {
    const out: Lowered[] = [];
    const properties = await ctx.propertiesAt(record);
    if (properties) out.push(properties);
    for (const binding of ctx.barcodeTargets.keys()) {
      const { symbol, frame } = await barcodeAt(binding, record, true);
      if (symbol && frame)
        out.push({ kind: "barcode", binding, barcode: symbol, frame });
    }
    return out;
  }

  return { barcodeAt, othersAt };
}
