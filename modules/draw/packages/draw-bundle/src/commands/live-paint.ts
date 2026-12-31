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
// LIVE PAINT (engine ADR 1552, draw ADR 381): overlapping paths kept as a
// group, whose regions and edges are painted on their own. What the paths
// divide the page into, what a paint draws and what becomes of it after an
// edit is the engine's; a command names the group and the regions or edges.

import type {
  BundleHost,
  ElementId,
  LivePaintFacts,
  LivePaintInfo,
  LivePaintQuestion,
  Mutation,
  RecipeInfo,
} from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

import { addressOf } from "../object-model/shared";
import { isPath } from "./path-kinds";
import { pathsAmong } from "./path-ops";
import { hostHere } from "../open-document";
import {
  draw,
  sayRefused,
  type ArgsOf,
  type Drawing,
  refused,
} from "./drawing";
import { noteRecipeRebuilt } from "./recipe-steps";
import { payloadOf, recipeFor, recipesOfKind, recipeMeant } from "./recipes";

export const LIVE_PAINT_COMMAND_CATEGORY = "Live Paint";

const C = "media.paged.draw.command";
export const MAKE_LIVE_PAINT_GROUP_COMMAND_ID = `${C}.makeLivePaintGroup`;
export const FILL_LIVE_PAINT_FACE_COMMAND_ID = `${C}.fillLivePaintFace`;
export const REGENERATE_LIVE_PAINT_COMMAND_ID = `${C}.regenerateLivePaint`;
export const SELECT_LIVE_PAINT_FACES_COMMAND_ID = `${C}.selectLivePaintFaces`;
export const DELETE_LIVE_PAINT_FACE_COMMAND_ID = `${C}.deleteLivePaintFace`;
export const RELEASE_LIVE_PAINT_COMMAND_ID = `${C}.releaseLivePaint`;
export const PAINT_LIVE_PAINT_EDGE_COMMAND_ID = `${C}.paintLivePaintEdge`;
export const SET_LIVE_PAINT_GAP_SIZE_COMMAND_ID = `${C}.setLivePaintGapSize`;
export const CLOSE_LIVE_PAINT_GAP_COMMAND_ID = `${C}.closeLivePaintGap`;

/** The region under the pointer, for a panel or a readout. */
export const BIND_LIVE_PAINT_FACE = "media.paged.draw.livePaintFace";

/** What the Bucket paints with until something else is chosen. */
export const LIVE_PAINT_DEFAULT_FILL = "Color/Black";
export const LIVE_PAINT_DEFAULT_STROKE = "Color/Black";
export const LIVE_PAINT_DEFAULT_WEIGHT = 1;

const NO_FILL = "Swatch/None";

/** What a notice says could not be done. */
const DOING = defineMessages("draw.livePaintDoing", {
  make: "make the live paint group",
  fill: "fill the region",
  clear: "remove the fill",
  stroke: "paint the edge",
  gapSize: "set the gap size",
  closeGap: "close the gap",
  update: "update the live paint",
  release: "release the live paint group",
});

const M = defineMessages("draw.livePaintUpdate", {
  update: "Update live paint",
  ask: "{count, plural, one {An edit left a question about the paint of {name}. That paint stays as it is until you answer it in the Live paint panel.} other {An edit left # questions about the paint of {name}. That paint stays as it is until you answer them in the Live paint panel.}}",
  review: "Review…",
});

/** A group: its paths topmost first, and its paint. */
export type LivePaintGroup = RecipeInfo & { livePaint: LivePaintInfo };

const isGroup = (r: RecipeInfo | null | undefined): r is LivePaintGroup =>
  !!r?.livePaint;

/** The groups of the document. */
export async function livePaintGroups(
  host: BundleHost,
): Promise<LivePaintGroup[]> {
  return (await recipesOfKind(host, "livePaint")).filter(isGroup);
}

/** The group called `named`, else the selection's, else the only one. `all`
 *  when the groups have been read. */
export async function livePaintGroup(
  host: BundleHost,
  named?: unknown,
  all?: readonly LivePaintGroup[],
): Promise<LivePaintGroup | null> {
  const found = await recipeFor(host, "livePaint", named || undefined, all);
  return isGroup(found) ? found : null;
}

/** What the paths of the group `id` divide its page into. */
export async function livePaintFacts(
  host: BundleHost,
  id: string,
): Promise<LivePaintFacts | null> {
  const answer = await host.document.lookup({ kind: "livePaint", recipe: id });
  return answer.kind === "livePaint" ? answer.answer : null;
}

/** The group a command is about; it is refused when there is none. */
async function groupFor(
  host: BundleHost,
  label: string,
  named: unknown,
): Promise<LivePaintGroup | null> {
  const which = named || undefined;
  const group = await recipeMeant(host, label, "livePaint", which);
  return isGroup(group) ? group : null;
}

/** Apply `mutation` as one undo step; a refusal is said. */
async function change(
  host: BundleHost,
  label: string,
  action: string,
  mutation: Mutation,
): Promise<(Drawing & { done: true }) | null> {
  const done = await draw(host, mutation);
  if (done.done) return done;
  sayRefused(host, label, action, done.why);
  return null;
}

const strings = (of: unknown): string[] =>
  Array.isArray(of)
    ? of.filter((s): s is string => typeof s === "string" && s !== "")
    : [];

/** `{ <one>: id }` or `{ <many>: ids }`. */
const named = (payload: object, one: string, many: string): string[] => {
  const p = payloadOf(payload);
  return Array.isArray(p[many]) ? strings(p[many]) : strings([p[one]]);
};

const keyOf = (id: ElementId): string => `${id.kind}:${String(id.id)}`;

/** The regions and edges of the group `id` that `made` paints. */
async function paintedBy(
  host: BundleHost,
  id: string,
  made: readonly ElementId[],
): Promise<{ faces: string[]; edges: string[] }> {
  const group = await livePaintGroup(host, id);
  const now = new Set(made.map(keyOf));
  const is = ({ item }: { item?: ElementId | null }) =>
    !!item && now.has(keyOf(item));
  return {
    faces: (group?.livePaint.faces ?? []).filter(is).map((f) => f.face),
    edges: (group?.livePaint.edges ?? []).filter(is).map((e) => e.edge),
  };
}

/** Make a group of the selected paths. One undo step. */
export async function applyMakeLivePaintGroup(
  host: BundleHost,
  payload?: { name?: unknown },
): Promise<LivePaintGroup | null> {
  host = hostHere(host);
  const label = MAKE_LIVE_PAINT_GROUP_COMMAND_ID;
  const items = pathsAmong(host, label, host.selection.get(), isPath);
  if (items.length === 0) return null;
  const name = typeof payload?.name === "string" ? payload.name : undefined;
  const make: Mutation = { op: "makeLivePaint", args: { items, name } };
  if (!(await change(host, label, t(DOING.make), make))) return null;
  const made = (await recipesOfKind(host, "livePaint", items)).pop();
  return isGroup(made) ? made : null;
}

/** Fill the regions named, or the one under a point of the page. One undo
 *  step. Answers the regions filled. */
export async function applyFillLivePaintFace(
  host: BundleHost,
  payload?: {
    groupId?: unknown;
    face?: unknown;
    faces?: unknown;
    fill?: unknown;
    x?: unknown;
    y?: unknown;
  },
): Promise<string[]> {
  host = hostHere(host);
  const label = FILL_LIVE_PAINT_FACE_COMMAND_ID;
  const group = await groupFor(host, label, payload?.groupId);
  if (!group) return [];
  const { fill, x, y } = payloadOf(payload);
  const faces = named(payload ?? {}, "face", "faces");
  const args: ArgsOf<"paintLivePaint"> = { recipe: group.id, faces };
  if (fill === null) args.fill = NO_FILL;
  else if (typeof fill === "string" && fill !== "") args.fill = fill;
  if (faces.length === 0 && typeof x === "number" && typeof y === "number")
    args.point = [x, y];
  const paint: Mutation = { op: "paintLivePaint", args };
  const done = await change(host, label, t(DOING.fill), paint);
  return done ? (await paintedBy(host, group.id, done.made)).faces : [];
}

/** Fill `faces` of a group, for a tool or a bar; null for no fill. */
export const fillLivePaintFaces = (
  host: BundleHost,
  group: Pick<LivePaintGroup, "id">,
  faces: readonly string[],
  fill: string | null,
): Promise<string[]> =>
  applyFillLivePaintFace(host, { groupId: group.id, faces: [...faces], fill });

/** Paint `edges` of a group with `stroke` at `weight` points; null takes
 *  their paint off. One undo step. Answers the edges changed. */
export async function paintLivePaintEdges(
  host: BundleHost,
  group: LivePaintGroup,
  edges: readonly string[],
  stroke: string | null,
  weight: number,
  label: string,
  at?: [number, number],
): Promise<string[]> {
  host = hostHere(host);
  const args: ArgsOf<"paintLivePaint"> = {
    recipe: group.id,
    edges: [...edges],
  };
  if (at) Object.assign(args, { point: at, part: "edge" });
  if (stroke === null) args.clear = true;
  else Object.assign(args, { stroke, weight });
  const before = group.livePaint.edges.map((e) => e.edge);
  const paint: Mutation = { op: "paintLivePaint", args };
  const done = await change(host, label, t(DOING.stroke), paint);
  if (!done) return [];
  if (stroke !== null)
    return (await paintedBy(host, group.id, done.made)).edges;
  const after = await livePaintGroup(host, group.id);
  const left = (after?.livePaint.edges ?? []).map((e) => e.edge);
  return before.filter((edge) => !left.includes(edge));
}

/** Paint the edges named, or the one nearest a point of the page. */
export async function applyPaintLivePaintEdge(
  host: BundleHost,
  payload?: {
    groupId?: unknown;
    edge?: unknown;
    edges?: unknown;
    x?: unknown;
    y?: unknown;
    stroke?: unknown;
    weight?: unknown;
  },
): Promise<string[]> {
  host = hostHere(host);
  const label = PAINT_LIVE_PAINT_EDGE_COMMAND_ID;
  const group = await groupFor(host, label, payload?.groupId);
  if (!group) return [];
  const p = payloadOf(payload);
  const edges = named(p, "edge", "edges");
  const near = typeof p.x === "number" && typeof p.y === "number";
  const at: [number, number] | undefined =
    edges.length === 0 && near ? [p.x as number, p.y as number] : undefined;
  const stroke =
    p.stroke === null
      ? null
      : typeof p.stroke === "string" && p.stroke !== ""
        ? p.stroke
        : LIVE_PAINT_DEFAULT_STROKE;
  const weight =
    typeof p.weight === "number" && p.weight > 0
      ? p.weight
      : LIVE_PAINT_DEFAULT_WEIGHT;
  return paintLivePaintEdges(host, group, edges, stroke, weight, label, at);
}

/** Take the paint off regions. One undo step. */
export async function applyDeleteLivePaintFace(
  host: BundleHost,
  payload?: { groupId?: unknown; face?: unknown; faces?: unknown },
): Promise<string[]> {
  host = hostHere(host);
  const label = DELETE_LIVE_PAINT_FACE_COMMAND_ID;
  const group = await groupFor(host, label, payload?.groupId);
  if (!group) return [];
  const faces = named(payload ?? {}, "face", "faces");
  const args: ArgsOf<"paintLivePaint"> = {
    recipe: group.id,
    faces,
    clear: true,
  };
  const clear: Mutation = { op: "paintLivePaint", args };
  return (await change(host, label, t(DOING.clear), clear)) ? faces : [];
}

/** Select the shapes that paint the regions and edges named, or every filled
 *  region. A region without paint has none. */
export async function applySelectLivePaintFaces(
  host: BundleHost,
  payload?: {
    groupId?: unknown;
    faces?: unknown;
    face?: unknown;
    edges?: unknown;
  },
): Promise<ElementId[]> {
  host = hostHere(host);
  const label = SELECT_LIVE_PAINT_FACES_COMMAND_ID;
  const group = await groupFor(host, label, payload?.groupId);
  if (!group) return [];
  const p = payloadOf(payload);
  const faces = named(p, "face", "faces");
  const edges = strings(p.edges);
  const byName =
    Array.isArray(p.faces) || faces.length > 0 || Array.isArray(p.edges);
  const { livePaint } = group;
  const chosen = [
    ...livePaint.faces.filter((f) => !byName || faces.includes(f.face)),
    ...livePaint.edges.filter((e) => edges.includes(e.edge)),
  ];
  const items = chosen.flatMap(({ item }) => (item ? [item] : []));
  const bare = faces.filter(
    (face) => !livePaint.faces.some((f) => f.face === face && f.item),
  );
  if (bare.length > 0)
    host.log.warn(
      `${label}: ${bare.join(", ")} has no fill, so there is nothing to select`,
    );
  await host.selection.set(items);
  return items;
}

/** Set how wide a gap between the paths may be, in points, and still count
 *  as closed; 0 for none. The paint follows with the next fill or update. */
export async function applySetLivePaintGapSize(
  host: BundleHost,
  payload?: { groupId?: unknown; size?: unknown },
): Promise<boolean> {
  host = hostHere(host);
  const label = SET_LIVE_PAINT_GAP_SIZE_COMMAND_ID;
  const group = await groupFor(host, label, payload?.groupId);
  const size = payload?.size;
  if (!group) return false;
  if (typeof size !== "number" || !(size >= 0)) {
    refused(host, label, "a gap size is 0 pt or more");
    return false;
  }
  const args = {
    recipe: group.id,
    livePaint: { gapSize: size },
    settingsOnly: true,
  };
  const set: Mutation = { op: "updateRecipe", args };
  return (await change(host, label, t(DOING.gapSize), set)) !== null;
}

/** Close the gaps named, or every one the group's gap size bridges, in the
 *  paths themselves. One undo step. Answers the gaps closed. */
export async function applyCloseLivePaintGap(
  host: BundleHost,
  payload?: { groupId?: unknown; gap?: unknown; gaps?: unknown },
): Promise<string[]> {
  host = hostHere(host);
  const label = CLOSE_LIVE_PAINT_GAP_COMMAND_ID;
  const group = await groupFor(host, label, payload?.groupId);
  if (!group) return [];
  let gaps = named(payload ?? {}, "gap", "gaps");
  if (gaps.length === 0) {
    const facts = await livePaintFacts(host, group.id);
    gaps = (facts?.gaps ?? []).filter((g) => g.bridged).map((g) => g.id);
  }
  if (gaps.length === 0) {
    const why = "there is no gap the group's gap size closes; name one";
    sayRefused(host, label, t(DOING.closeGap), why);
    return [];
  }
  const args = { recipe: group.id, gaps };
  const close: Mutation = { op: "closeLivePaintGap", args };
  return (await change(host, label, t(DOING.closeGap), close)) ? gaps : [];
}

/** Let go of a group: its paths and its paint stay as ordinary artwork. One
 *  undo step. */
export async function applyReleaseLivePaint(
  host: BundleHost,
  payload?: { groupId?: unknown },
): Promise<boolean> {
  host = hostHere(host);
  const label = RELEASE_LIVE_PAINT_COMMAND_ID;
  const group = await groupFor(host, label, payload?.groupId);
  if (!group) return false;
  const args = { recipe: group.id, keepArtwork: true };
  const release: Mutation = { op: "releaseRecipe", args };
  return (await change(host, label, t(DOING.release), release)) !== null;
}

export interface LivePaintUpdateResult {
  /** How many regions and edges were painted again. */
  rebuilt: number;
  /** The regions and edges that are gone, with their paint. */
  dropped: string[];
  /** What was left as it is until somebody answers. */
  asked: LivePaintQuestion[];
}

/** Paint every region and edge again from the paths as they are. One undo
 *  step. `answers` settles the questions of an earlier look, by their ids. */
export async function applyRegenerateLivePaint(
  host: BundleHost,
  payload?: { groupId?: unknown; answers?: unknown },
): Promise<LivePaintUpdateResult> {
  host = hostHere(host);
  const label = REGENERATE_LIVE_PAINT_COMMAND_ID;
  const nothing: LivePaintUpdateResult = { rebuilt: 0, dropped: [], asked: [] };
  const group = await groupFor(host, label, payload?.groupId);
  if (!group) return nothing;
  const facts = await livePaintFacts(host, group.id);
  const answers = Object.entries(payloadOf(payload?.answers)).flatMap(
    ([question, answer]) =>
      typeof answer === "string" ? [{ question, answer }] : [],
  );
  const args = { recipe: group.id, answers };
  const update: Mutation = { op: "updateRecipe", args };
  const done = await change(host, label, t(DOING.update), update);
  if (!done) return nothing;
  noteRecipeRebuilt(host, "livePaint", group.id, done.step);
  const dropped = facts?.gone ?? [];
  if (dropped.length > 0)
    host.log.warn(
      `${label}: ${dropped.join(", ")} of "${group.name}" is gone or open; its paint is removed`,
    );
  const settled = new Set(answers.map((a) => a.question));
  const asked = (facts?.questions ?? []).filter((q) => !settled.has(q.id));
  if (asked.length > 0) ask(host, group, asked.length, label);
  return { rebuilt: done.made.length, dropped, asked };
}

function ask(
  host: BundleHost,
  group: LivePaintGroup,
  count: number,
  label: string,
): void {
  const reason = t(M.ask, { count, name: group.name });
  host.log.info(`${label}: ${reason}`);
  if (!host.supports("notify@1")) return;
  host.notify({
    action: t(M.update),
    outcome: "blocked",
    reason,
    documentChanged: true,
    remedy: {
      label: t(M.review),
      command: `${C}.openRecipeOptions`,
      args: { recipe: addressOf("livePaint", group.id) },
    },
    key: `live-paint-questions:${group.id}`,
  });
}
