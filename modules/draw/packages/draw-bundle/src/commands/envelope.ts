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

// Envelope distort and Expand appearance (draw ADR 367). An envelope is an
// entry of the item's object effect stack, so it stays live: the engine draws
// the item bent and the anchor tools keep editing the source. The engine makes
// and expands them (engine ADR 1553); Edit contents switches to Direct
// selection with the items selected. An envelope is per item, and a group
// takes none.

import type {
  BundleHost,
  Disposable,
  ElementId,
  Mutation,
} from "@paged-media/plugin-api";
import {
  runBox,
  type Affine,
  type EnvelopeBox,
} from "@paged-media/vector-geometry";
import { defineMessages } from "@paged-media/strings";

import { registerCommand } from "../command-registry";
import { batchMutationFor } from "./batch-handles";
import { draw, failed, fromMenu, type ArgsOf } from "./drawing";
import { readEditablePath, tableOfRead } from "./path-rewrite";
import { hostHere } from "../open-document";

const M = defineMessages("draw.envelope", {
  makeWithWarp: "Envelope distort: Make with warp",
  makeWithMesh: "Envelope distort: Make with mesh",
  makeWithTopObject: "Envelope distort: Make with top object",
  editContents: "Envelope distort: Edit contents",
  expand: "Envelope distort: Expand",
  expandAppearance: "Expand appearance",
  meshTool: "Envelope mesh",
});

/** What a notice says could not be done. */
const DOING = defineMessages("draw.envelopeDoing", {
  make: "bend the artwork",
  edit: "edit the contents",
  expand: "expand the envelope",
  expandAppearance: "expand the appearance",
});

const C = "media.paged.draw.command";
export const ENVELOPE_WARP_COMMAND_ID = `${C}.envelopeMakeWithWarp`;
export const ENVELOPE_MESH_COMMAND_ID = `${C}.envelopeMakeWithMesh`;
export const ENVELOPE_TOP_OBJECT_COMMAND_ID = `${C}.envelopeMakeWithTopObject`;
export const ENVELOPE_EDIT_CONTENTS_COMMAND_ID = `${C}.envelopeEditContents`;
export const ENVELOPE_EXPAND_COMMAND_ID = `${C}.envelopeExpand`;
export const EXPAND_APPEARANCE_COMMAND_ID = `${C}.expandAppearance`;
export const ENVELOPE_MESH_TOOL_COMMAND_ID = `${C}.envelopeMeshTool`;
export const ENVELOPE_MESH_TOOL_ID = "media.paged.draw.tool.envelopeMesh";
export const ENVELOPE_COMMAND_IDS = [
  ENVELOPE_WARP_COMMAND_ID,
  ENVELOPE_MESH_COMMAND_ID,
  ENVELOPE_TOP_OBJECT_COMMAND_ID,
  ENVELOPE_EDIT_CONTENTS_COMMAND_ID,
  ENVELOPE_EXPAND_COMMAND_ID,
  EXPAND_APPEARANCE_COMMAND_ID,
  ENVELOPE_MESH_TOOL_COMMAND_ID,
] as const;

/** The host's Direct Selection tool (Edit Contents switches to it). */
export const DIRECT_SELECT_TOOL_ID = "paged.tool.directSelect";
/** The host's Appearance panel (Make with Warp raises it). */
export const HOST_APPEARANCE_PANEL_ID = "paged.appearance";

/** The page items whose object stack takes a vector effect. */
export const ENVELOPE_KINDS: ReadonlySet<string> = new Set([
  "rectangle",
  "oval",
  "polygon",
  "textFrame",
]);

/** The entry kinds that are envelopes. */
export const ENVELOPE_ENTRY_KINDS: ReadonlySet<string> = new Set([
  "envelope",
  "warp",
]);

/** The vector effect kinds (engine ADR 1042, and the envelope). */
const VECTOR_KINDS: ReadonlySet<string> = new Set([
  "roughen",
  "zigZag",
  "puckerBloat",
  "twist",
  "tweak",
  "transformCopies",
  "freeDistort",
  "warp",
  "envelope",
  "offsetPath",
  "outlinePath",
  "roundCorners",
  "scribble",
  "convertToShape",
  "pathfinder",
]);

/** One entry of an effect stack on the wire (`EffectEntrySpec`). */
export interface StackEntry {
  kind: string;
  enabled?: boolean;
  [field: string]: unknown;
}

/** Illustrator's fifteen warp styles, as the engine spells them. */
export const WARP_STYLES = [
  "arc",
  "arcLower",
  "arcUpper",
  "arch",
  "bulge",
  "shellLower",
  "shellUpper",
  "flag",
  "wave",
  "fish",
  "rise",
  "fisheye",
  "inflate",
  "squeeze",
  "twist",
] as const;

const stackPath = (id: ElementId) =>
  id.kind === "group" ? "groupEffectStack" : "frameEffectStack";

/** The entries of a read `effectStack` value, or null. */
export function entriesOfValue(value: unknown): StackEntry[] | null {
  if (Array.isArray(value)) return value as StackEntry[];
  if (!value || typeof value !== "object") return null;
  const v = value as { type?: string; value?: unknown; entries?: unknown };
  const inner = v.type === "effectStack" ? v.value : v;
  const entries = (inner as { entries?: unknown } | null)?.entries;
  return Array.isArray(entries) ? (entries as StackEntry[]) : null;
}

/** The object stack of `id` (empty when it has none, null when the item
 *  takes none). */
export async function readObjectStack(
  host: BundleHost,
  id: ElementId,
): Promise<StackEntry[] | null> {
  const props = await host.document.elementProperties(id).catch(() => null);
  const row = props?.entries.find((e) => e.path === stackPath(id));
  if (!row) return null;
  return entriesOfValue(row.value) ?? [];
}

/** The write of `entries` as `id`'s object stack. */
export function objectStackMutation(
  id: ElementId,
  entries: readonly StackEntry[],
): Mutation {
  return {
    op: "setElementProperty",
    args: {
      elementId: id,
      path: stackPath(id),
      value: { type: "effectStack", value: { entries: [...entries] } },
    },
  } as Mutation;
}

/** The index of the item's envelope: its LAST `envelope` or `warp`
 *  entry, -1 when it has none. */
export function envelopeIndexOf(entries: readonly StackEntry[]): number {
  for (let i = entries.length - 1; i >= 0; i--)
    if (ENVELOPE_ENTRY_KINDS.has(entries[i]!.kind)) return i;
  return -1;
}

/** What an envelope command acts on: an item, its box in its own space
 *  (the engine's source box), the transform to the page, its page. */
export interface EnvelopeTarget {
  id: ElementId;
  pageId: string;
  box: EnvelopeBox;
  matrix: Affine | null;
  entries: StackEntry[];
}

/** The item's tight source box in its own space: its path's when it has
 *  one, else its frame box (an oval's ellipse and a text frame's box). */
async function sourceBox(
  host: BundleHost,
  id: ElementId,
): Promise<{ box: EnvelopeBox; matrix: Affine | null; pageId: string } | null> {
  const read =
    id.kind === "textFrame"
      ? null
      : await readEditablePath(host, id).catch(() => null);
  if (read && read.anchors.length >= 2) {
    const { table, matrix } = tableOfRead(read);
    const starts = [...table.subpathStarts, table.anchors.length];
    let box: EnvelopeBox | null = null;
    for (let k = 0; k + 1 < starts.length; k++) {
      const run = table.anchors.slice(starts[k], starts[k + 1]);
      const open = table.subpathOpen?.[k] ?? false;
      const b = runBox(run, !open);
      if (!b) continue;
      box = box
        ? (() => {
            const x0 = Math.min(box!.x, b.x);
            const y0 = Math.min(box!.y, b.y);
            const x1 = Math.max(box!.x + box!.w, b.x + b.w);
            const y1 = Math.max(box!.y + box!.h, b.y + b.h);
            return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
          })()
        : b;
    }
    if (box && read.pageId) return { box, matrix, pageId: read.pageId };
  }
  const [g] = await host.document.elementGeometry([id]).catch(() => []);
  if (!g?.pageId || !g.bounds) return null;
  const [top, left, bottom, right] = g.bounds;
  return {
    box: { x: left, y: top, w: right - left, h: bottom - top },
    matrix: (g.itemTransform ?? null) as Affine | null,
    pageId: g.pageId,
  };
}

/** Read `ids` that take an envelope (others are skipped). */
export async function readEnvelopeTargets(
  host: BundleHost,
  ids: readonly ElementId[],
): Promise<EnvelopeTarget[]> {
  const out: EnvelopeTarget[] = [];
  for (const id of ids) {
    if (!ENVELOPE_KINDS.has(id.kind)) continue;
    const entries = await readObjectStack(host, id);
    if (!entries) continue;
    const src = await sourceBox(host, id);
    if (!src || src.box.w <= 1e-9 || src.box.h <= 1e-9) continue;
    out.push({ id, ...src, entries });
  }
  return out;
}

/** The editor's command registry, read structurally (puppet-warp.ts). */
function invokeDoorOf(
  paged: unknown,
): ((id: string) => Promise<unknown>) | null {
  const commands = (
    paged as { registries?: { commands?: { invoke?: unknown } } } | null
  )?.registries?.commands;
  const invoke = commands?.invoke;
  return typeof invoke === "function"
    ? (id: string) =>
        Promise.resolve((invoke as (id: string) => unknown).call(commands, id))
    : null;
}

async function runDoor(
  host: BundleHost,
  paged: unknown,
  id: string,
): Promise<boolean> {
  const invoke = invokeDoorOf(paged) ?? invokeDoorOf(host.editor);
  if (!invoke) return false;
  try {
    await invoke(id);
    return true;
  } catch (e) {
    host.log.warn(`${id}: ${String(e)}`);
    return false;
  }
}

/** Those of `ids` that have an envelope. */
async function enveloped(
  host: BundleHost,
  ids: readonly ElementId[],
): Promise<ElementId[]> {
  const out: ElementId[] = [];
  for (const id of ids)
    if (envelopeIndexOf((await readObjectStack(host, id)) ?? []) >= 0)
      out.push(id);
  return out;
}

const selected = (host: BundleHost): ElementId[] => {
  const items = host.selection.get();
  return items.length > 0 ? items : failed("nothing is selected");
};

/** Bend the selection; answers the items that are bent. */
export async function makeEnvelope(
  host: BundleHost,
  how: Omit<ArgsOf<"makeEnvelope">, "items"> = {},
): Promise<ElementId[]> {
  host = hostHere(host);
  const items = selected(host);
  const args = { items, ...how };
  const r = await draw(host, { op: "makeEnvelope", args });
  if (!r.done) return failed(r.why);
  return enveloped(host, items);
}

/** Expand the envelope of every selected item that has one. */
export async function expandEnvelope(host: BundleHost): Promise<ElementId[]> {
  host = hostHere(host);
  const items = selected(host);
  const had = await enveloped(host, items);
  const r = await draw(host, { op: "expandEnvelope", args: { items } });
  return r.done ? had : failed(r.why);
}

/** Expand Appearance: every selected item (or group) with a vector
 *  effect keeps its effected outline for good. */
export async function expandAppearance(host: BundleHost): Promise<ElementId[]> {
  host = hostHere(host);
  const ids: ElementId[] = [];
  for (const id of host.selection.get()) {
    const entries = await readObjectStack(host, id);
    if (entries?.some((e) => e.enabled !== false && VECTOR_KINDS.has(e.kind)))
      ids.push(id);
  }
  if (ids.length === 0) failed("the selection has no live effect to expand");
  const r = await draw(
    host,
    batchMutationFor(
      ids.map((elementId): Mutation => ({
        op: "expandAppearance",
        args: { elementId },
      })),
    ),
  );
  return r.done ? ids : failed(r.why);
}

/** Those of `keys` that `from` has. */
const given = (from: unknown, ...keys: string[]): Record<string, unknown> => {
  const all = (from && typeof from === "object" ? from : {}) as Record<
    string,
    unknown
  >;
  return Object.fromEntries(
    keys.filter((k) => all[k] !== undefined).map((k) => [k, all[k]]),
  );
};

export function contributeEnvelopeCommands(host: BundleHost): Disposable {
  const reg = (
    id: string,
    title: string,
    doing: string,
    run: (payload: unknown, paged: unknown) => Promise<unknown>,
  ) =>
    registerCommand(host, {
      id,
      title,
      category: "Object",
      handler: fromMenu(host, id, doing, run),
    });
  const subs = [
    reg(
      ENVELOPE_WARP_COMMAND_ID,
      M.makeWithWarp,
      DOING.make,
      async (payload) => {
        const warp = given(
          payload,
          "style",
          "horizontal",
          "bendPct",
          "distortHPct",
          "distortVPct",
        );
        const ids = await makeEnvelope(host, { warp });
        // The warp's options are edited where every effect's are.
        if (ids.length > 0 && payload === undefined)
          host.shell.openPanel(HOST_APPEARANCE_PANEL_ID);
        return ids;
      },
    ),
    reg(ENVELOPE_MESH_COMMAND_ID, M.makeWithMesh, DOING.make, (payload) =>
      makeEnvelope(host, { mesh: given(payload, "rows", "columns") }),
    ),
    reg(ENVELOPE_TOP_OBJECT_COMMAND_ID, M.makeWithTopObject, DOING.make, () =>
      makeEnvelope(host, { topObject: true }),
    ),
    reg(
      ENVELOPE_EDIT_CONTENTS_COMMAND_ID,
      M.editContents,
      DOING.edit,
      async (_payload, paged) => {
        const here = hostHere(host);
        const bent = await enveloped(here, here.selection.get());
        if (bent.length === 0) failed("the selection has no envelope");
        await here.selection.set(bent);
        const switched = await runDoor(
          host,
          paged,
          `paged.tool.activate.${DIRECT_SELECT_TOOL_ID}`,
        );
        if (!switched)
          host.log.info(
            "pick Direct selection: it edits the contents while the envelope keeps drawing",
          );
        return { activated: switched };
      },
    ),
    reg(ENVELOPE_EXPAND_COMMAND_ID, M.expand, DOING.expand, () =>
      expandEnvelope(host),
    ),
    reg(
      EXPAND_APPEARANCE_COMMAND_ID,
      M.expandAppearance,
      DOING.expandAppearance,
      () => expandAppearance(host),
    ),
    registerCommand(host, {
      id: ENVELOPE_MESH_TOOL_COMMAND_ID,
      title: M.meshTool,
      category: "Object",
      handler: async (paged) => {
        const switched = await runDoor(
          host,
          paged,
          `paged.tool.activate.${ENVELOPE_MESH_TOOL_ID}`,
        );
        if (!switched)
          host.log.info(
            `${ENVELOPE_MESH_TOOL_COMMAND_ID}: this host cannot switch tools for a plugin — pick Envelope Mesh in the Free Transform flyout`,
          );
        return { activated: switched };
      },
    }),
  ];
  return {
    dispose() {
      for (const s of subs) s.dispose();
    },
  };
}
