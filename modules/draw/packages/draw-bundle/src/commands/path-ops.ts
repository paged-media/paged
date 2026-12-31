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

// The v30 kernel PATH OPS as commands — Outline Stroke / Offset Path /
// Simplify Path over the selection (the dash.ts command pattern; all
// three ops are on the wire and engine-classified "supported" by the
// editor's capability matrix).
//
// UNITS (documented here, asserted in conformance):
//   · outlineStroke `width`      — pt (the stroke weight to outline)
//   · offsetPath    `delta`      — pt (positive grows outward,
//                                  negative shrinks; a compound path's
//                                  holes move the other way)
//                   `side`       — an OPEN path's side: "both" (the
//                                  band, the default), "left" or
//                                  "right" of its direction on the page
//                                  (one open parallel path; engine ADR
//                                  1019)
//   · simplifyPath  `tolerance`  — pt (max deviation a removed anchor
//                                  may introduce — RDP semantics)
//                   `cornerAngle` — degrees, 0–180: anchors at least
//                                  that sharp stay corners, the runs
//                                  between them are re-fitted smooth
//                                  (sent only when > 0)
//   · `miterLimit`               — the usual unitless ratio
//   · `cap`  ∈ "butt" | "round" | "square"
//   · `join` ∈ "miter" | "round" | "bevel"
//
// PARAMETERS: each command accepts an optional payload object
// overriding the defaults (`host.contribute.command` handlers receive
// `(paged, payload)`); Outline Stroke additionally reads the element's
// OWN stroke weight / end-cap / join / miter limit from the typed
// elementProperties door, so the outline matches what is rendered —
// the payload then overrides per key.
//
// WHO TYPES THE PAYLOAD: the Path Options panel
// (`panels/path-options-panel.tsx`) — the menu's "Offset path…" and
// "Simplify…" raise it instead of running these with their defaults.
// These command ids stay what they were, and run bare they repeat the
// values LAST APPLIED from the panel (the defaults until there are any).

import type {
  BundleHost,
  Disposable,
  ElementId,
  Mutation,
  Value,
} from "@paged-media/plugin-api";

import { registerCommand } from "../command-registry";
import { drawOrLog, idle, noneIsA, NOTHING_NAMED } from "./drawing";
import { oneBatchFor } from "./batch-handles";
import { supportsPathOps } from "./path-kinds";
import { defineMessages } from "@paged-media/strings";
import { hostHere } from "../open-document";

/** Command titles, message keys `registerCommand` reads in the editor's locale. */
const M = defineMessages("draw.pathOps", {
  outlineStroke: "Path: Outline stroke",
  offset: "Path: Offset path (last used values)",
  simplify: "Path: Simplify (last used values)",
});
export const PATH_OPS_COMMAND_CATEGORY = "Path";

export const OUTLINE_STROKE_COMMAND_ID =
  "media.paged.draw.command.outlineStroke";
export const OFFSET_PATH_COMMAND_ID = "media.paged.draw.command.offsetPath";
export const SIMPLIFY_PATH_COMMAND_ID = "media.paged.draw.command.simplifyPath";

/** The contributed command ids, in registration order. */
export const PATH_OPS_COMMAND_IDS = [
  OUTLINE_STROKE_COMMAND_ID,
  OFFSET_PATH_COMMAND_ID,
  SIMPLIFY_PATH_COMMAND_ID,
];

export type StrokeCapToken = "butt" | "round" | "square";
export type StrokeJoinToken = "miter" | "round" | "bevel";

/** Sensible defaults (units above). */
export const DEFAULT_OUTLINE_WIDTH_PT = 1;
export const DEFAULT_OFFSET_DELTA_PT = 6;
export const DEFAULT_SIMPLIFY_TOLERANCE_PT = 1;
/** Simplify's corner angle: 0 is the engine's plain simplify (no
 *  `cornerAngle` on the op). */
export const DEFAULT_SIMPLIFY_CORNER_ANGLE_DEG = 0;
export const DEFAULT_MITER_LIMIT = 4;

export interface OutlineStrokeParams {
  width: number;
  cap: StrokeCapToken;
  join: StrokeJoinToken;
  miterLimit: number;
}

/** Which side of an OPEN path an offset goes to (engine ADR 1019).
 *  Closed contours ignore it. */
export type OffsetSideToken = "both" | "left" | "right";

export interface OffsetPathParams {
  delta: number;
  join: StrokeJoinToken;
  miterLimit: number;
  /** Absent = "both". */
  side?: OffsetSideToken;
}

const sideToken = (v: unknown): OffsetSideToken | undefined =>
  v === "both" || v === "left" || v === "right" ? v : undefined;

/** The four path-bearing kinds the topology ops accept (the same set
 *  the anchor tools edit; path-kinds.ts). Exported for the brush handlers
 *  (the blob brush's unite targets + the eraser's subtract targets filter
 *  the selection through the same gate). */
export { supportsPathOps };

// ---------------------------------------------------------- builders
// Exported so the conformance specs assert the EXACT wire shape each
// command emits (no second copy to drift from).

/** Outline a stroke with a width at every one of `widths`, spread evenly along
 *  the path. */
export function outlineStrokeVariableMutationFor(
  elementId: ElementId,
  widths: number[],
): Mutation {
  return {
    op: "setElementProperty",
    args: {
      elementId,
      path: "outlineStrokeVariable",
      value: {
        type: "outlineStrokeVariable",
        value: {
          widths,
          cap: "round",
          join: "round",
          miterLimit: DEFAULT_MITER_LIMIT,
        },
      },
    },
  };
}

export function outlineStrokeMutationFor(
  elementId: ElementId,
  params: OutlineStrokeParams,
): Mutation {
  return {
    op: "outlineStroke",
    args: {
      elementId,
      width: params.width,
      cap: params.cap,
      join: params.join,
      miterLimit: params.miterLimit,
    },
  };
}

export function offsetPathMutationFor(
  elementId: ElementId,
  params: OffsetPathParams,
): Mutation {
  return {
    op: "offsetPath",
    args: {
      elementId,
      delta: params.delta,
      join: params.join,
      miterLimit: params.miterLimit,
      // Sent only when asked for, so the wire op stays what it was.
      ...(params.side && params.side !== "both" ? { side: params.side } : {}),
    },
  };
}

/** `simplifyPath`'s args with the corner angle: `cornerAngle` is an
 *  optional engine wire field the vendored wire types gain at their next
 *  sync (an engine before it ignores it). */
interface SimplifyPathArgs {
  elementId: ElementId;
  tolerance: number;
  cornerAngle?: number;
}

export function simplifyPathMutationFor(
  elementId: ElementId,
  tolerance: number,
  cornerAngle = 0,
): Mutation {
  // Sent only when set, so the op at 0 stays what it always was.
  const args: SimplifyPathArgs =
    cornerAngle > 0
      ? { elementId, tolerance, cornerAngle }
      : { elementId, tolerance };
  return { op: "simplifyPath", args } as Mutation;
}

// ---------------------------------------------------- payload parsing

const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

const capToken = (v: unknown): StrokeCapToken | undefined =>
  v === "butt" || v === "round" || v === "square" ? v : undefined;

const joinToken = (v: unknown): StrokeJoinToken | undefined =>
  v === "miter" || v === "round" || v === "bevel" ? v : undefined;

/** Map the IDML end-cap / join tokens the typed property door reads
 *  (`frameStrokeEndCap` / `frameStrokeJoin`) onto the kernel-op vocab. */
function capFromIdml(token: string): StrokeCapToken | undefined {
  if (token === "ButtEndCap") return "butt";
  if (token === "RoundEndCap") return "round";
  if (token === "ProjectingEndCap") return "square";
  return undefined;
}
function joinFromIdml(token: string): StrokeJoinToken | undefined {
  if (token.startsWith("Miter")) return "miter";
  if (token.startsWith("Round")) return "round";
  if (token.startsWith("Bevel")) return "bevel";
  return undefined;
}

/** The element's OWN stroke attributes, read off an `elementProperties`
 *  answer: what Outline Stroke outlines. Unreadable values fall to the
 *  defaults. Pure — the Path Options panel derives this AND the dash
 *  array from ONE read. */
export function outlineParamsFrom(
  entries: readonly { path: string; value?: Value | null }[],
): OutlineStrokeParams {
  const params: OutlineStrokeParams = {
    width: DEFAULT_OUTLINE_WIDTH_PT,
    cap: "butt",
    join: "miter",
    miterLimit: DEFAULT_MITER_LIMIT,
  };
  for (const entry of entries) {
    const v = entry.value;
    if (!v) continue;
    if (
      entry.path === "frameStrokeWeight" &&
      v.type === "length" &&
      v.value !== null &&
      v.value > 0
    ) {
      params.width = v.value;
    } else if (entry.path === "frameStrokeEndCap" && v.type === "text") {
      params.cap = capFromIdml(v.value) ?? params.cap;
    } else if (entry.path === "frameStrokeJoin" && v.type === "text") {
      params.join = joinFromIdml(v.value) ?? params.join;
    } else if (
      entry.path === "frameStrokeMiterLimit" &&
      v.type === "length" &&
      v.value !== null &&
      v.value > 0
    ) {
      params.miterLimit = v.value;
    }
  }
  return params;
}

/** Read the element's OWN stroke attributes so Outline Stroke outlines
 *  what is rendered. Unreadable values fall to the defaults — never a
 *  throw. */
export async function outlineParamsOf(
  host: BundleHost,
  id: ElementId,
): Promise<OutlineStrokeParams> {
  try {
    const props = await host.document.elementProperties(id);
    return outlineParamsFrom(props?.entries ?? []);
  } catch {
    return outlineParamsFrom([]);
  }
}

// ------------------------------------------------------------ appliers

export type PathOpPayload = Record<string, unknown> | undefined;

/** The paths among `items` that the command `label` `takes`; it is refused
 *  when there are none. */
export function pathsAmong(
  host: BundleHost,
  label: string,
  items: readonly ElementId[],
  takes: (id: ElementId) => boolean = supportsPathOps,
): ElementId[] {
  const paths = items.filter(takes);
  if (paths.length === 0)
    idle(host, label, items.length > 0 ? noneIsA("a path") : NOTHING_NAMED);
  return paths;
}

const pathTargets = (host: BundleHost, label: string): ElementId[] =>
  pathsAmong(host, label, host.selection.get());

/** The ONE mutation a command commits for its per-element mutations:
 *  the one itself, or one flat batch — one undo step for the whole
 *  selection (DRW-3). Null for none. */
function oneMutationFor(mutations: readonly Mutation[]): Mutation | null {
  if (mutations.length === 0) return null;
  return mutations.length === 1 ? mutations[0]! : oneBatchFor(mutations);
}

/** Commit a command's per-element mutations as ONE batch. A refused
 *  element refuses the batch whole, so the selection is never left half
 *  changed. */
async function commitEach(
  host: BundleHost,
  commandId: string,
  mutations: Mutation[],
): Promise<void> {
  const mutation = oneMutationFor(mutations);
  if (!mutation) return;
  await drawOrLog(host, commandId, mutation);
}

/** Outline Stroke: per element, the element's own stroke attributes
 *  (typed property reads) with per-key payload overrides
 *  `{ width?, cap?, join?, miterLimit? }`. */
export async function applyOutlineStroke(
  host: BundleHost,
  payload?: PathOpPayload,
): Promise<void> {
  host = hostHere(host);
  const targets = pathTargets(host, OUTLINE_STROKE_COMMAND_ID);
  const mutations: Mutation[] = [];
  for (const id of targets) {
    const own = await outlineParamsOf(host, id);
    mutations.push(
      outlineStrokeMutationFor(id, {
        width: num(payload?.width) ?? own.width,
        cap: capToken(payload?.cap) ?? own.cap,
        join: joinToken(payload?.join) ?? own.join,
        miterLimit: num(payload?.miterLimit) ?? own.miterLimit,
      }),
    );
  }
  await commitEach(host, OUTLINE_STROKE_COMMAND_ID, mutations);
}

/** Offset Path: defaults `{ delta: 6 pt, join: "miter", miterLimit: 4 }`,
 *  payload overrides `{ delta?, join?, miterLimit?, side? }` (negative
 *  delta shrinks; `side` offsets an open path to one side only). */
export async function applyOffsetPath(
  host: BundleHost,
  payload?: PathOpPayload,
): Promise<void> {
  host = hostHere(host);
  const params: OffsetPathParams = {
    delta: num(payload?.delta) ?? DEFAULT_OFFSET_DELTA_PT,
    join: joinToken(payload?.join) ?? "miter",
    miterLimit: num(payload?.miterLimit) ?? DEFAULT_MITER_LIMIT,
    side: sideToken(payload?.side),
  };
  await commitEach(
    host,
    OFFSET_PATH_COMMAND_ID,
    pathTargets(host, OFFSET_PATH_COMMAND_ID).map((id) =>
      offsetPathMutationFor(id, params),
    ),
  );
}

/** What Simplify writes for `targets` (the path-bearing ones) at
 *  `tolerance` and `cornerAngle`: the engine's `simplifyPath` per path, as
 *  ONE mutation. Apply commits exactly this, and the Path Options preview
 *  asks the engine's dry run for exactly this
 *  (`./simplify-preview.ts`), so what is previewed is what is written:
 *  one implementation, the engine's, at every setting. Null with no
 *  target. */
export function simplifyMutationFor(
  targets: readonly ElementId[],
  tolerance: number,
  cornerAngle: number,
): Mutation | null {
  return oneMutationFor(
    targets
      .filter(supportsPathOps)
      .map((id) =>
        simplifyPathMutationFor(id, tolerance, clampCornerAngle(cornerAngle)),
      ),
  );
}

/** Simplify Path: default tolerance 1 pt, payload `{ tolerance?,
 *  cornerAngle? }` (degrees, 0–180: anchors at least that sharp stay
 *  corners; 0, the default, is the plain simplify). The engine's
 *  `simplifyPath` for every setting (`simplifyMutationFor`), ONE batch for
 *  the whole selection: one undo step. */
export async function applySimplifyPath(
  host: BundleHost,
  payload?: PathOpPayload,
): Promise<void> {
  host = hostHere(host);
  const mutation = simplifyMutationFor(
    pathTargets(host, SIMPLIFY_PATH_COMMAND_ID),
    num(payload?.tolerance) ?? DEFAULT_SIMPLIFY_TOLERANCE_PT,
    clampCornerAngle(num(payload?.cornerAngle)),
  );
  if (!mutation) return;
  await drawOrLog(host, SIMPLIFY_PATH_COMMAND_ID, mutation);
}

/** The corner angle a payload asks for, clamped to 0–180 (0 = none). */
export function clampCornerAngle(v: number | undefined): number {
  if (v === undefined) return DEFAULT_SIMPLIFY_CORNER_ANGLE_DEG;
  return Math.min(180, Math.max(0, v));
}

/** Where Offset Path / Simplify take their parameters when run with NO
 *  payload — the values last applied from the Path Options panel
 *  (`commands/path-options.ts`). Absent, or answering `undefined`, a
 *  payload-free run uses the documented defaults.
 *
 *  There is deliberately no `outlineStroke` here: Outline Stroke run
 *  bare outlines what is RENDERED (the element's own stroke), and a
 *  width typed into the panel last week silently replacing that would be
 *  a surprise. Its overrides are applied from the panel, explicitly. */
export interface PathOpsLastUsed {
  offset?(): PathOpPayload;
  simplify?(): PathOpPayload;
}

/** Register the three path-op commands (the dash-command pattern);
 *  payload rides through to the applier, and a payload-free Offset /
 *  Simplify takes `lastUsed` when there is one. */
export function contributePathOpsCommands(
  host: BundleHost,
  lastUsed: PathOpsLastUsed = {},
): Disposable {
  const disposers = [
    registerCommand(host, {
      id: OUTLINE_STROKE_COMMAND_ID,
      title: M.outlineStroke,
      category: PATH_OPS_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applyOutlineStroke(host, payload as PathOpPayload),
    }),
    registerCommand(host, {
      id: OFFSET_PATH_COMMAND_ID,
      title: M.offset,
      category: PATH_OPS_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applyOffsetPath(
          host,
          (payload as PathOpPayload) ?? lastUsed.offset?.(),
        ),
    }),
    registerCommand(host, {
      id: SIMPLIFY_PATH_COMMAND_ID,
      title: M.simplify,
      category: PATH_OPS_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applySimplifyPath(
          host,
          (payload as PathOpPayload) ?? lastUsed.simplify?.(),
        ),
    }),
  ];
  return {
    dispose() {
      for (const d of disposers) d.dispose();
    },
  };
}
