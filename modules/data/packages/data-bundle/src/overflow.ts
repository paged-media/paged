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

// Data ADR 566 (amendment 2026-12-13, PM-0023): which stories a record's
// values would leave overset, found by trying the record's field writes on a
// copy of the document (`host.document.dryRun`, engine ADR 1382). The
// document is not written: the check is a read, whatever it finds.

import type { BundleHost, Mutation } from "@paged-media/plugin-api";

import {
  backToFront,
  fieldWriteMutation,
  type PlaceholderField,
} from "../../data-host-model/src";
import type { DataEngineLike } from "./engine";

export interface OverflowContext {
  host: BundleHost;
  engine(): Promise<DataEngineLike>;
  /** Our fields in the document now (text variables and placeholder
   *  fields), or null when they cannot be read. */
  fields(): Promise<PlaceholderField[] | null>;
}

export interface OverflowMethods {
  /** The stories record `record`'s values would leave overset that are not
   *  overset now, tried on a copy of the document; null when the host cannot
   *  try a write on a copy (`document.dryRun@1`) or the fields cannot be
   *  read. */
  newlyOversetAt(record: number): Promise<string[] | null>;
}

export function overflowCheck(ctx: OverflowContext): OverflowMethods {
  return {
    async newlyOversetAt(record) {
      if (!ctx.host.supports("document.dryRun@1")) return null;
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
      if (writes.length === 0) return [];
      const ops = backToFront(writes).map((w) =>
        fieldWriteMutation(w, w.value),
      );
      const mutation: Mutation =
        ops.length === 1
          ? ops[0]!
          : ({ op: "batch", args: { ops } } as Mutation);
      const report = await ctx.host.document.dryRun({ mutation, items: [] });
      if (!report.applied) return null;
      const before = new Set(report.oversetBefore ?? []);
      return (report.overset ?? []).filter((s) => !before.has(s));
    },
  };
}
