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

// What the recipe's single-value bindings read, and what an expression says
// at a record: two reads the panels and the template's controls show values
// from. Nothing is written or resolved into a frame.

import type { DataEngineLike } from "./engine";

export interface BoundFieldMethods {
  /** Data ADR 566 — the bindings that show one value per record (a
   *  variable field, an image, a barcode): their query and expression, for
   *  the outlier finder. */
  boundFields(): { id: string; kind: string; query: string; expr: string }[];
  /** Data ADR 566 — an expression's value at a record, as a field shows it
   *  (`evaluate_at`); an error when the engine cannot preview. */
  evaluateAt(
    query: string,
    expr: string,
    record: number,
  ): Promise<{ display: string; value: unknown; error?: string }>;
}

export function boundFieldReads(ctx: {
  /** The engine when it runs already. */
  engine(): DataEngineLike | null;
  ensureEngine(): Promise<DataEngineLike>;
}): BoundFieldMethods {
  return {
    boundFields() {
      const all = ((
        ctx.engine()?.payload() as { bindings?: unknown[] } | undefined
      )?.bindings ?? []) as Array<{
        id?: unknown;
        kind?: unknown;
        query?: unknown;
        expr?: unknown;
      }>;
      return all.flatMap((b) =>
        typeof b.id === "string" &&
        typeof b.kind === "string" &&
        ["variable", "image", "barcode"].includes(b.kind) &&
        typeof b.query === "string" &&
        typeof b.expr === "string"
          ? [{ id: b.id, kind: b.kind, query: b.query, expr: b.expr }]
          : [],
      );
    },
    async evaluateAt(query, expr, record) {
      const e = await ctx.ensureEngine();
      if (typeof e.evaluate_at !== "function")
        return { display: "", value: null, error: "no preview lane" };
      return e.evaluate_at(query, expr, record);
    },
  };
}
