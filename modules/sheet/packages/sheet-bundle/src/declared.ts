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

// What the module declares to the object registry: its kinds with their
// property rows, and its typed commands with their arguments and results. The
// manifest is the one declaration (engine ADR 1539): the native host reads
// the same file.

import type {
  PropertySchema,
  TypedCommandContribution,
} from "@paged-media/plugin-api";

import manifest from "../manifest.json";
import cell from "../object-model/cell.schema.json";
import chart from "../object-model/chart.schema.json";
import namedRange from "../object-model/namedRange.schema.json";
import range from "../object-model/range.schema.json";
import sheet from "../object-model/sheet.schema.json";
import table from "../object-model/table.schema.json";
import workbook from "../object-model/workbook.schema.json";

export const PLUGIN_ID = manifest.id;

export const SHEET_KINDS = [
  "workbook",
  "sheet",
  "cell",
  "range",
  "namedRange",
  "table",
  "chart",
] as const;
export type SheetKind = (typeof SHEET_KINDS)[number];

const declared = manifest.contributes.objectModel;

/** The property rows of each kind. */
export const SHEET_SCHEMAS = {
  workbook,
  sheet,
  cell,
  range,
  namedRange,
  table,
  chart,
} as unknown as Record<SheetKind, PropertySchema[]>;

export const titleOf = (kind: SheetKind): string =>
  declared.kinds.find((k) => k.kind === kind)!.title;

/** The chart kinds the engine accepts (its `chartKinds()`; pinned by the
 *  engine spec). */
export const CHART_KINDS: readonly string[] = (
  SHEET_SCHEMAS.chart.find((r) => r.path === "kind")!.type as unknown as {
    members: string[];
  }
).members;

/** The typed command with the short name `name`, as the manifest declares
 *  it, run by `handler`. */
export function command(
  name: string,
  handler: (args: never) => Promise<unknown>,
): TypedCommandContribution {
  const id = `${PLUGIN_ID}.command.${name}`;
  const c = declared.commands.find((x) => x.id === id);
  if (!c) throw new Error(`the manifest declares no command "${name}"`);
  return {
    ...(c as unknown as Omit<TypedCommandContribution, "handler">),
    handler: (_ctx, args) => handler(args as never),
  };
}
