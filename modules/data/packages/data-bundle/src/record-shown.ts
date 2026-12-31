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

// A template's record field: every binding of a query shown at one record.
// Without the editor `paged-host` does the same (engine ADR 1548).

import type { DataEngineLike } from "./engine";
import type { PropertyMethods } from "./property-session";
import type { DataSourceSession, SessionDiagnostic } from "./session";

export interface RecordShownContext {
  session(): DataSourceSession;
  ensureEngine(): Promise<DataEngineLike>;
  diagnostics: readonly SessionDiagnostic[];
  kindOf(binding: string): string | undefined;
  /** The record each query's preview stands at. */
  previewAt: Map<string, number>;
  steppedTo(
    ids: readonly string[],
    record: number,
    atRecord: boolean,
  ): Promise<(unwritten?: readonly string[]) => void>;
  applyProperties: PropertyMethods["applyProperties"];
  markDirty(): void;
  settleLabel(): Promise<void>;
}

export interface RecordShownMethods {
  /** Show `record` of `query` through its bindings `ids`, and keep it as the
   *  record the query's preview stands at: what a template's record field
   *  does. Property and visibility bindings are one batch. Answers why the
   *  document refused it, or null; the position is then as it was. */
  showRecord(
    query: string,
    record: number,
    ids: readonly string[],
  ): Promise<string | null>;
}

export function recordShown(ctx: RecordShownContext): RecordShownMethods {
  return {
    async showRecord(query, record, ids) {
      const s = ctx.session();
      const e = await ctx.ensureEngine();
      const before = ctx.previewAt.get(query);
      const known = new Set(ctx.diagnostics);
      // First what the session says, as one version, so that the label the
      // write carries names it.
      s.setPreviewPosition(query, record);
      ctx.markDirty();
      const atRecord = typeof e.resolve_lowered_at === "function";
      // A table shows every record, so none of its own.
      const step = ids.filter((id) => ctx.kindOf(id) !== "table");
      const undoStep = await ctx.steppedTo(step, record, atRecord);
      await ctx.settleLabel();
      const isLane = (id: string) =>
        /^(property|visibility)$/.test(ctx.kindOf(id) ?? "");
      const lane = ids.filter(isLane);
      const unwritten: string[] = [];
      const refusals: string[] = [];
      if (lane.length > 0) {
        const r = await ctx.applyProperties({
          record,
          ids: lane,
          withVisibility: true,
        });
        unwritten.push(...lane.filter((id) => !r.written[id]));
        refusals.push(...Object.values(r.skipped));
      }
      const isRefusal = (why: string) => /refused|not permitted: /.test(why);
      let refused = refusals.find(isRefusal);
      for (const id of ids.filter((id) => !isLane(id))) {
        const shown = !refused && (await s.previewRecord(id, record));
        if (shown) continue;
        unwritten.push(id);
        refused ??= ctx.diagnostics.find(
          (d) => !known.has(d) && d.level === "error" && isRefusal(d.message),
        )?.message;
      }
      undoStep(unwritten);
      if (refused) {
        if (before === undefined) ctx.previewAt.delete(query);
        else ctx.previewAt.set(query, before);
        ctx.markDirty();
      }
      return refused ?? null;
    },
  };
}
