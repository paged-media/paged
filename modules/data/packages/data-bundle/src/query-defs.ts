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

// The queries a document defines and the views among them (data ADR 568): a
// view is a query the engine compiles from a filter, a sort and selected keys
// over a base query or table (`define_view`), and compiles again whenever its
// base changes. The session keeps each query's SQL as the engine runs it.

import { t as say } from "@paged-media/strings";
import { ENGINE } from "./messages";
import type { DataEngineLike, QueryViewJson } from "./engine";
import {
  checkQuery,
  diagnoseStoreError,
  trimSql,
  type SqlDiagnostic,
} from "./query/sql";
import type { QueryHandle } from "./query/store";

export type QueryShape = "recordStream" | "singleRecord" | "scalar";

export interface QueryDef {
  id: string;
  sql: string;
  /** The fields its records are named by (engine ADR 1381), when declared. */
  key?: string[];
  /** What it is a view of, when it is one (data ADR 568). */
  view?: QueryViewJson;
}

export interface QueryDefContext {
  queries: Map<string, QueryDef>;
  ensureEngine(): Promise<DataEngineLike>;
  ensureStore(): Promise<QueryHandle>;
  defineOnEngine(run: (e: DataEngineLike) => void): void;
  sync(): void;
  markDirty(): void;
}

export interface QueryDefMethods {
  addQuery(id: string, sql: string, shape: QueryShape): void;
  /** Define or replace a query after the guard admits it; returns the
   *  diagnostic and defines nothing when it does not. Saved with the
   *  session. */
  saveQuery(
    id: string,
    sql: string,
    shape?: QueryShape,
  ): Promise<SqlDiagnostic | null>;
  /** The defined queries and their SQL, in definition order. */
  listQueries(): QueryDef[];
  /** Data ADR 568: save a view of a query or table as the query `id` (a
   *  query of that name is replaced). Its records are its base's that the
   *  filter admits, in the sort's order, or the selected records by key, and
   *  they are named by its base's key. Returns why it was refused, else null. */
  saveView(id: string, view: QueryViewJson): Promise<string | null>;
}

const errText = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

export function queryDefs(ctx: QueryDefContext) {
  const { queries } = ctx;

  /** Keep each view's SQL and key as the engine compiled them. */
  function syncViews(e: DataEngineLike): void {
    for (const v of e.views?.() ?? []) {
      const key = e.query_key?.(v.id) ?? [];
      queries.set(v.id, {
        id: v.id,
        sql: v.sql,
        ...(key.length > 0 ? { key } : {}),
        view: v.view,
      });
    }
  }

  /** The queries a loaded recipe holds, and which of them are views. */
  function restore(recipe: {
    queries?: { id: string; sql: string; key?: string[] }[];
    views?: Record<string, QueryViewJson>;
  }): void {
    for (const q of recipe.queries ?? []) {
      const view = recipe.views?.[q.id];
      queries.set(q.id, {
        id: q.id,
        sql: q.sql,
        ...(q.key && q.key.length > 0 ? { key: q.key } : {}),
        ...(view ? { view } : {}),
      });
    }
  }

  const methods: QueryDefMethods = {
    addQuery(id, sql, shape) {
      // A query redefined keeps the key its records are named by: a field
      // the new SQL no longer has fails the bindings that follow it. Given
      // its own SQL, a view is a view no more.
      const key = queries.get(id)?.key ?? [];
      queries.set(id, { id, sql, ...(key.length > 0 ? { key } : {}) });
      const views = [...queries.values()].some((q) => q.view);
      ctx.defineOnEngine((e) => {
        e.define_query({ id, sql, params: [], shape: { shape }, key });
        // The engine compiled the views over it again.
        if (views) syncViews(e);
      });
      ctx.sync();
      ctx.markDirty();
    },

    async saveQuery(id, sql, shape = "recordStream") {
      let d: QueryHandle;
      try {
        d = await ctx.ensureStore();
      } catch (err) {
        return { kind: "Engine", message: errText(err) };
      }
      const refused = checkQuery(sql);
      if (refused) return refused;
      const text = trimSql(sql);
      try {
        await d.describe(text);
      } catch (err) {
        return diagnoseStoreError(err, text);
      }
      methods.addQuery(id, text, shape);
      return null;
    },

    listQueries() {
      return Array.from(queries.values(), (q) => ({
        id: q.id,
        sql: q.sql,
        ...(q.key ? { key: [...q.key] } : {}),
        ...(q.view ? { view: q.view } : {}),
      }));
    },

    async saveView(id, view) {
      let e: DataEngineLike;
      try {
        // The base may be a table: the store has the sources loaded.
        await ctx.ensureStore();
        e = await ctx.ensureEngine();
      } catch (err) {
        return errText(err);
      }
      if (typeof e.define_view !== "function") return say(ENGINE.outdated);
      try {
        e.define_view(id, view);
      } catch (err) {
        return errText(err);
      }
      syncViews(e);
      ctx.sync();
      ctx.markDirty();
      return null;
    },
  };

  return { methods, syncViews, restore };
}
