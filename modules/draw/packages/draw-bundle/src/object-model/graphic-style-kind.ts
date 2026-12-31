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

// `graphicStyle` — one graphic style of the document (ADR 323). The lookup
// `graphicStyles` answers it and the engine's operations write it (engine ADR
// 1559): a new look reaches every object that follows the style in the same
// undo step, objects changed directly too, and deleting one lets them keep
// their look. `fills` and `strokes` are the whole look, the object's own fill
// and stroke the last of each; `baseFill`, `baseStroke` and the rest are those
// own ones.

import type {
  BundleHost,
  FillPaint,
  GraphicLook,
  GraphicStyleInfo,
  Mutation,
  ObjectKindContribution,
  ObjectOp,
  ObjectValue,
  PropertySchema,
  StrokePaint,
} from "@paged-media/plugin-api";

import { graphicStyles } from "../commands/graphic-styles";
import { fullFill, fullStroke } from "./appearance-kind";
import { kindBatch, plan, rejected, type Planned, type Planner } from "./plan";
import {
  BLEND_MODE,
  COLOR,
  FILL_LAYER,
  INT,
  LEN,
  PCT,
  STROKE_LAYER,
  TEXT,
  addressOf,
  derived,
  localIdOf,
  refuse,
  row,
  val,
  nameIn,
} from "./shared";

export const GRAPHIC_STYLE_KIND = "graphicStyle";

type Base = Required<NonNullable<GraphicLook["base"]>>;

/** `base*` rows and the fields of a look's own paint. */
const BASE_ROWS: Record<
  keyof Base,
  { path: string; type: PropertySchema["type"] }
> = {
  fill: { path: "baseFill", type: COLOR },
  fillTint: { path: "baseFillTint", type: PCT },
  stroke: { path: "baseStroke", type: COLOR },
  strokeWeight: { path: "baseStrokeWeight", type: LEN },
  opacity: { path: "baseOpacity", type: PCT },
  blendMode: { path: "baseBlendMode", type: BLEND_MODE },
};

export const GRAPHIC_STYLE_SCHEMA: readonly PropertySchema[] = [
  row("name", TEXT, {
    title: "Name",
    summary: "The style's name — what a persisted reference selects by.",
  }),
  row(
    "fills",
    { kind: "list", of: FILL_LAYER },
    { title: "Fills", summary: "The fills, bottom → top.", default: [] },
  ),
  row(
    "strokes",
    { kind: "list", of: STROKE_LAYER },
    { title: "Strokes", summary: "The strokes, bottom → top.", default: [] },
  ),
  ...Object.values(BASE_ROWS).map((b) =>
    row(b.path, b.type, {
      nullable: true,
      summary:
        "The object's own paint; the top fill or stroke, when a write names both.",
    }),
  ),
  derived("linkedCount", INT, "How many elements follow this style."),
];

const baseKeyOf = (path: string): keyof Base | null => {
  for (const [k, b] of Object.entries(BASE_ROWS))
    if (b.path === path) return k as keyof Base;
  return null;
};

/** What the writes of one batch make of a style. */
interface Draft {
  name?: string;
  look: GraphicLook;
  painted: boolean;
}

/** One write into `draft`; false when a style has no such path. */
function write(draft: Draft, path: string, value: unknown): boolean {
  const key = baseKeyOf(path);
  if (path === "name") draft.name = String(value);
  else if (path === "fills") draft.look.fills = value as FillPaint[];
  else if (path === "strokes") draft.look.strokes = value as StrokePaint[];
  else if (key)
    draft.look.base = { ...draft.look.base, [key]: value ?? undefined };
  else return false;
  draft.painted ||= path !== "name";
  return true;
}

export function makeGraphicStyleKind(
  host: BundleHost,
): ObjectKindContribution & Planner {
  const find = async (address: string): Promise<GraphicStyleInfo | null> => {
    const id = localIdOf(address, GRAPHIC_STYLE_KIND);
    return (await graphicStyles(host)).find((s) => s.id === id) ?? null;
  };

  return {
    kind: GRAPHIC_STYLE_KIND,
    title: "Graphic style",
    schema: GRAPHIC_STYLE_SCHEMA,
    hostOf: () => "doc",
    async list() {
      const styles = await graphicStyles(host);
      return styles.map((s) => addressOf(GRAPHIC_STYLE_KIND, s.id));
    },
    async get(address, path): Promise<ObjectValue> {
      const style = await find(address);
      if (!style)
        return refuse("unknownAddress", `no graphic style ${nameIn(address)}`);
      if (path === "name") return val(style.name);
      if (path === "fills") return val(style.fills.map(fullFill));
      if (path === "strokes") return val(style.strokes.map(fullStroke));
      if (path === "linkedCount") return val(style.usedBy.length);
      const key = baseKeyOf(path);
      if (key) return val(style.look.base?.[key] ?? null);
      return refuse("unknownPath", `graphicStyle has no "${path}"`);
    },
    batch: (ops: readonly ObjectOp[]) => kindBatch(planOps)(ops),
    plan: (ops: readonly ObjectOp[]) => planOps(ops),
  };

  async function planOps(ops: readonly ObjectOp[]): Promise<Planned> {
    const mutations: Mutation[] = [];
    const drafts = new Map<string, Draft>();
    for (const op of ops) {
      if (op.op === "create") {
        const draft: Draft = { look: {}, painted: false };
        for (const [path, value] of Object.entries(op.props ?? {}))
          if (!write(draft, path, value))
            return rejected(`graphicStyle has no writable "${path}"`);
        const { name, look } = draft;
        const args = { look, ...(name === undefined ? {} : { name }) };
        mutations.push({ op: "saveGraphicStyle", args });
        continue;
      }
      const address = op.op === "invoke" ? "" : op.address;
      const style = await find(address);
      if (!style)
        return rejected(
          `no graphic style ${nameIn(address)}`,
          "unknownAddress",
        );
      if (op.op === "delete") {
        drafts.delete(style.id);
        mutations.push({ op: "deleteGraphicStyle", args: { style: style.id } });
        continue;
      }
      if (op.op !== "set") return rejected(`graphicStyle cannot ${op.op}`);
      const draft = drafts.get(style.id) ?? {
        look: style.look,
        painted: false,
      };
      if (!write(draft, op.path, op.value))
        return rejected(`graphicStyle has no writable "${op.path}"`);
      drafts.set(style.id, draft);
    }
    for (const [style, { name, look, painted }] of drafts) {
      if (painted)
        mutations.push({ op: "redefineGraphicStyle", args: { style, look } });
      if (name !== undefined)
        mutations.push({ op: "renameGraphicStyle", args: { style, name } });
    }
    return plan({ mutations });
  }
}
