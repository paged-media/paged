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

// A record tried on a copy of the document (PM-0023, engine ADR 1382): the
// field writes the preview would send for the record, as one batch, through
// `host.document.dryRun`. The document is not written. Data ADR 566's overflow
// check asks which stories the record would newly leave overset; data ADR
// 569's Preview record asks for the page the user is on, drawn.

import type { BundleHost, Mutation } from "@paged-media/plugin-api";

import {
  backToFront,
  fieldWriteMutation,
  type PlaceholderField,
} from "../../data-host-model/src";
import type { DataEngineLike } from "./engine";

export interface CandidateContext {
  host: BundleHost;
  engine(): Promise<DataEngineLike>;
  /** Our fields in the document now (text variables and placeholder
   *  fields), or null when they cannot be read. */
  fields(): Promise<PlaceholderField[] | null>;
}

/** A record drawn on a copy of the document. */
export interface RecordPicture {
  record: number;
  png: Uint8Array;
  widthPx: number;
  heightPx: number;
  /** The stories the record would newly leave overset. */
  overset: string[];
}

export interface CandidateMethods {
  /** The stories record `record`'s values would leave overset that are not
   *  overset now, tried on a copy of the document; null when the host cannot
   *  try a write on a copy (`document.dryRun@1`) or the fields cannot be
   *  read. */
  newlyOversetAt(record: number): Promise<string[] | null>;
  /** Data ADR 569: record `record` on a copy of the document, the page the
   *  user is on drawn `widthPx` wide; null when the host cannot try a write
   *  on a copy, no page is in view or the fields cannot be read. */
  pictureAt(record: number, widthPx: number): Promise<RecordPicture | null>;
}

export function candidates(ctx: CandidateContext): CandidateMethods {
  /** The writes record `record` makes to our fields, as one mutation; an
   *  empty batch when it changes none; null when they cannot be read. */
  async function batchAt(record: number): Promise<Mutation | null> {
    const fields = await ctx.fields();
    if (fields === null) return null;
    const e = await ctx.engine();
    if (typeof e.resolve_lowered_at !== "function") return null;
    // Each field's value at the record, as the preview would write it.
    const values = new Map<string, string | null>();
    const writes = [];
    for (const f of fields) {
      if (!values.has(f.key)) {
        const lowered = e.resolve_lowered_at(f.key, record) as {
          kind?: string;
          hidden?: boolean;
          text?: string;
        } | null;
        values.set(
          f.key,
          lowered?.kind === "variable"
            ? lowered.hidden
              ? null
              : (lowered.text ?? null)
            : (f.value ?? null),
        );
      }
      const value = values.get(f.key)!;
      if (value !== f.value) writes.push({ ...f, value });
    }
    const ops = backToFront(writes).map((w) => fieldWriteMutation(w, w.value));
    return ops.length === 1
      ? ops[0]!
      : ({ op: "batch", args: { ops } } as Mutation);
  }

  const newly = (report: { overset?: string[]; oversetBefore?: string[] }) => {
    const before = new Set(report.oversetBefore ?? []);
    return (report.overset ?? []).filter((s) => !before.has(s));
  };

  return {
    async newlyOversetAt(record) {
      if (!ctx.host.supports("document.dryRun@1")) return null;
      const mutation = await batchAt(record);
      if (mutation === null) return null;
      if (
        mutation.op === "batch" &&
        (mutation.args as { ops: unknown[] }).ops.length === 0
      )
        return [];
      const report = await ctx.host.document.dryRun({ mutation, items: [] });
      return report.applied ? newly(report) : null;
    },

    async pictureAt(record, widthPx) {
      if (!ctx.host.supports("document.dryRun@1")) return null;
      const pageId = ctx.host.viewport.activePage();
      if (pageId === null) return null;
      const mutation = await batchAt(record);
      if (mutation === null) return null;
      const report = await ctx.host.document.dryRun({
        mutation,
        items: [],
        snapshot: { pageId, targetWidthPx: Math.max(1, Math.round(widthPx)) },
      });
      const drawn = report.snapshot;
      if (!report.applied || !drawn) return null;
      return {
        record,
        png: Uint8Array.from(drawn.pngBytes),
        widthPx: drawn.widthPx,
        heightPx: drawn.heightPx,
        overset: newly(report),
      };
    },
  };
}

/** A PNG as a `data:` URL an `<img>` shows. */
export function pngDataUrl(png: Uint8Array): string {
  let text = "";
  for (let i = 0; i < png.length; i += 0x8000)
    text += String.fromCharCode(...png.subarray(i, i + 0x8000));
  return `data:image/png;base64,${btoa(text)}`;
}
