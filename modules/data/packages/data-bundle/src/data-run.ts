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

// The typed `refresh` and `apply` commands: what a script reads after a run.
// Without the editor `paged-host` gives the same answers (engine ADR 1541).

import type { DataEngineLike } from "./engine";
import type { PayloadJson } from "./labels";
import type { RepeatOptions } from "./repeat";
import type { SessionDiagnostic, DataSourceSession } from "./session";

/** What the queries read, and what did not come. */
export interface DataRunReport {
  /** How many records each query has. */
  recordCounts: Record<string, number>;
  /** What failed, with the reason in brackets. */
  failed: string[];
  /** The sources the recipe names whose data is not here. */
  missingSources: string[];
}

export interface AppliedReport extends DataRunReport {
  applied: {
    binding: string;
    outcome: "written" | "kept" | "failed";
    message?: string;
  }[];
}

export interface DataRunContext {
  ensureEngine(): Promise<DataEngineLike>;
  session(): DataSourceSession;
  /** How each query's last run went. */
  lastRuns: ReadonlyMap<string, { error?: string }>;
  diagnostics: readonly SessionDiagnostic[];
  /** Whether the user pinned or edited the binding's content. */
  held(binding: string): boolean;
}

export interface DataRunMethods {
  /** Run the queries again and say what they read. */
  refreshReport(): Promise<DataRunReport>;
  /** Write every binding at its record, and the repeats and catalogues the
   *  document keeps; with a `record` over 0, look at that one. */
  applyReport(record: number): Promise<AppliedReport>;
  /** A query's record count, its data read first when it was not yet. */
  countRecords(query: string): Promise<number>;
}

export function dataRun(ctx: DataRunContext): DataRunMethods {
  async function report(): Promise<DataRunReport> {
    const s = ctx.session();
    const e = await ctx.ensureEngine();
    const { queries = [], sources = [] } = (e.payload() ?? {}) as PayloadJson;
    const { sources: here, relink = [] } = s.getState();
    const missing = (id: string) => !here.includes(id) || relink.includes(id);
    const failed = queries.flatMap(({ id }) => {
      const error = ctx.lastRuns.get(id)?.error;
      return error ? [`${id} (${error})`] : [];
    });
    const counts = queries.map(({ id }) => [
      id,
      e.query_record_count?.(id) ?? 0,
    ]);
    return {
      recordCounts: Object.fromEntries(counts),
      failed,
      missingSources: sources.map(({ id }) => id).filter(missing),
    };
  }

  return {
    async refreshReport() {
      await ctx.session().refreshData();
      return report();
    },

    async applyReport(record) {
      const s = ctx.session();
      const before = new Set(ctx.diagnostics);
      const bindings = s.listBindings();
      const ids = bindings.map((b) => b.id);
      const kept = new Set<string>();
      if (record > 0) {
        await s.refreshData();
        // A property keeps the value someone pinned, or a data set gave it,
        // at every record.
        for (const { id, kind } of bindings)
          if ((kind === "property" || kind === "visibility") && ctx.held(id))
            kept.add(id);
        for (const id of ids) await s.previewRecord(id, record);
      } else {
        for (const id of ids) if (ctx.held(id)) kept.add(id);
        // `lowerAll` reads the data first.
        await s.lowerAll();
      }
      const errors = ctx.diagnostics.filter(
        (d) => d.level === "error" && !before.has(d),
      );
      const applied: AppliedReport["applied"] = ids.map((binding) => {
        const error = errors.find((d) => d.binding === binding);
        if (error)
          return { binding, outcome: "failed", message: error.message };
        return { binding, outcome: kept.has(binding) ? "kept" : "written" };
      });
      const made: string[] = [];
      if (record === 0) {
        const e = await ctx.ensureEngine();
        for (const layout of (e.layouts?.() ?? []) as RepeatOptions[]) {
          const r = await s.repeatWithData(layout);
          if (!r.ok) made.push(`group ${layout.group} (${r.error})`);
        }
        for (const { page } of s.catalogues()) {
          const r = await s.runCatalogue({ page });
          if (!r.ok) made.push(`catalogue ${page} (${r.message})`);
        }
      }
      const run = await report();
      return { ...run, failed: [...run.failed, ...made], applied };
    },

    async countRecords(query) {
      const s = ctx.session();
      if (!ctx.lastRuns.has(query)) await s.refreshData();
      return s.recordCount(query);
    },
  };
}
