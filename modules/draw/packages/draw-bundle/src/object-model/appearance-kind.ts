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

// `appearance` — the fills and strokes of an element, in order, and its
// GRAPHIC STYLE (ADR 323). The lookup `appearances` answers them and
// `setAppearance` writes them (engine ADR 1559): each list is the whole of it,
// bottom → top, and the last entry is the element's own fill or stroke. A
// style is applied by `applyGraphicStyle`, and `null` breaks the link.
//
// EFFECTS are NOT here: drop shadow, glows, feathers, bevel, satin are
// core frame paths (`frameDropShadow*`, `frameOuterGlow*`, …) reached at
// the element's own core address, and IDML fixes their order.

import type {
  BundleHost,
  FillPaint,
  Mutation,
  ObjectKindContribution,
  ObjectOp,
  ObjectValue,
  PropertySchema,
  StrokePaint,
} from "@paged-media/plugin-api";
import { formatAddress, parseAddress } from "@paged-media/plugin-sdk";

import { appearancesOf } from "../commands/graphic-styles";
import { kindBatch, plan, rejected, type Planned, type Planner } from "./plan";
import {
  BOOL,
  FILL_LAYER,
  STROKE_LAYER,
  addressOf,
  bareIdOf,
  coreAddressOf,
  derived,
  localIdOf,
  refuse,
  row,
  treeItems,
  val,
  elementOfId,
  itemOfObject,
  nameIn,
  madeWith,
  removedWith,
} from "./shared";

export const APPEARANCE_KIND = "appearance";

export const APPEARANCE_SCHEMA: readonly PropertySchema[] = [
  row(
    "fills",
    { kind: "list", of: FILL_LAYER },
    {
      title: "Fills",
      summary: "Every fill, bottom → top; the last one is the element's own.",
      default: [],
    },
  ),
  row(
    "strokes",
    { kind: "list", of: STROKE_LAYER },
    {
      title: "Strokes",
      summary: "Every stroke, bottom → top; the last one is the element's own.",
      default: [],
    },
  ),
  row(
    "graphicStyle",
    { kind: "ref", to: `plugin:media.paged.draw/graphicStyle` },
    {
      title: "Graphic style",
      nullable: true,
      summary:
        "The linked graphic style; setting it applies the style, null breaks the link (keeps the look).",
    },
  ),
  derived(
    "graphicStyleOverridden",
    BOOL,
    "True when the element was edited directly since its style was applied.",
  ),
];

/** The kinds that can carry an appearance envelope. */
const CARRIERS = new Set([
  "polygon",
  "graphicLine",
  "rectangle",
  "oval",
  "textFrame",
]);

const DEFAULT_TINT = 100;
const DEFAULT_OPACITY = 100;
const DEFAULT_BLEND = "Normal";

/** A fill, every field explicit (what a read answers). */
export const fullFill = (f: FillPaint) => ({
  color: f.color,
  tint: f.tint ?? DEFAULT_TINT,
  opacity: f.opacity ?? DEFAULT_OPACITY,
  blendMode: f.blendMode ?? DEFAULT_BLEND,
});
export const fullStroke = (s: StrokePaint) => ({
  color: s.color,
  weight: s.weight ?? 1,
  opacity: s.opacity ?? DEFAULT_OPACITY,
  blendMode: s.blendMode ?? DEFAULT_BLEND,
});

export function makeAppearanceKind(
  host: BundleHost,
): ObjectKindContribution & Planner {
  const elementOf = (address: string) =>
    itemOfObject(host, address, APPEARANCE_KIND, CARRIERS);

  return {
    kind: APPEARANCE_KIND,
    title: "Appearance",
    schema: APPEARANCE_SCHEMA,
    hostOf: (address) => localIdOf(address, APPEARANCE_KIND),
    async list(query) {
      // Every element that CAN carry an appearance — an empty stack is a
      // stack (`fills` reads []), so a selector over any item resolves.
      const all = treeItems(await host.document.tree())
        .filter((id) => CARRIERS.has(id.kind))
        .map((id) => addressOf(APPEARANCE_KIND, coreAddressOf(id)));
      // An item scope (`<item> > appearance`, a panel's selection): that
      // item's own stack.
      const within = query.within ? parseAddress(query.within) : null;
      if (within?.kind === "item") {
        const own = addressOf(APPEARANCE_KIND, formatAddress(within));
        return all.filter((a) => a === own);
      }
      return all;
    },
    async get(address, path): Promise<ObjectValue> {
      const el = await elementOf(address);
      if (typeof el === "string") return refuse("unknownAddress", el);
      const [found] = await appearancesOf(host, [el]);
      if (!found)
        return refuse("unknownAddress", `there is no ${nameIn(address)}`);
      switch (path) {
        case "fills":
          return val(found.fills.map(fullFill));
        case "strokes":
          return val(found.strokes.map(fullStroke));
        case "graphicStyle":
          return val(
            found.style ? addressOf("graphicStyle", found.style) : null,
          );
        case "graphicStyleOverridden":
          return found.style ? val(found.changed ?? false) : { kind: "absent" };
        default:
          return refuse("unknownPath", `appearance has no "${path}"`);
      }
    },
    batch: (ops: readonly ObjectOp[]) => kindBatch(planOps)(ops),
    plan: (ops: readonly ObjectOp[]) => planOps(ops),
  };

  async function planOps(ops: readonly ObjectOp[]): Promise<Planned> {
    const mutations: Mutation[] = [];
    /** The operation that writes an element's lists, by address. */
    const lists = new Map<string, Record<string, unknown>>();
    // The items named that are there, in one question for all of them.
    const named = ops.flatMap((op) => {
      const el = "address" in op ? elementOfId(nameIn(op.address)) : null;
      return el && CARRIERS.has(el.kind) ? [el] : [];
    });
    const found = named.length > 0 ? await appearancesOf(host, named) : [];
    const here = new Map(found.map((a) => [coreAddressOf(a.item), a.item]));
    for (const op of ops) {
      if (op.op === "create") return rejected(madeWith(APPEARANCE_KIND));
      if (op.op === "invoke") return rejected("appearance cannot invoke");
      const el = here.get(nameIn(op.address)) ?? (await elementOf(op.address));
      if (typeof el === "string") return rejected(el, "unknownAddress");
      if (op.op === "delete") return rejected(removedWith(APPEARANCE_KIND));
      const items = [el];
      if (op.path === "graphicStyle") {
        mutations.push(
          op.value === null
            ? { op: "breakGraphicStyleLink", args: { items } }
            : {
                op: "applyGraphicStyle",
                args: {
                  style: bareIdOf(String(op.value), "graphicStyle"),
                  items,
                },
              },
        );
        continue;
      }
      if (op.path !== "fills" && op.path !== "strokes")
        return rejected(`appearance has no writable "${op.path}"`);
      let args = lists.get(op.address);
      if (!args) {
        args = { items };
        lists.set(op.address, args);
        mutations.push({ op: "setAppearance", args } as unknown as Mutation);
      }
      args[op.path] = op.value;
    }
    return plan({ mutations });
  }
}
