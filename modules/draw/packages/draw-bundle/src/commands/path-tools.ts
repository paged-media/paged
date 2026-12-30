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

// JOIN, PATH ERASER and RESHAPE along a drag, for the tools and as typed
// commands. Each is one engine operation: `joinPathsAlong`, `erasePathsAlong`
// and `reshapePath` (engine ADR 1550), in page points. With nothing selected
// the drag decides which paths take part.

import type {
  BundleHost,
  Disposable,
  ElementId,
} from "@paged-media/plugin-api";

import type { Vec2 } from "@paged-media/vector-geometry";

import { draw, leaves } from "./drawing";
import { registerCommand } from "../command-registry";
import { defineMessages } from "@paged-media/strings";
import { hostHere } from "../open-document";

/** Command titles, message keys `registerCommand` reads in the editor's locale. */
const M = defineMessages("draw.pathTools", {
  join: "Join the paths a scrub crosses",
  erase: "Erase along a path",
  reshape: "Reshape the selected path at a point",
});

const C = "media.paged.draw.command";
export const JOIN_SCRUB_COMMAND_ID = `${C}.joinScrub`;
export const PATH_ERASE_COMMAND_ID = `${C}.pathErase`;
export const RESHAPE_AT_COMMAND_ID = `${C}.reshapeAt`;
export const PATH_TOOL_COMMAND_IDS = [
  JOIN_SCRUB_COMMAND_ID,
  PATH_ERASE_COMMAND_ID,
  RESHAPE_AT_COMMAND_ID,
] as const;

type Pt = [number, number];
export const lineOf = (points: readonly Vec2[]): Pt[] =>
  points.map((p) => [p[0], p[1]]);

const keyOf = (id: ElementId): string => `${id.kind}:${String(id.id)}`;

/** The items of `before` that are gone from the document. */
async function goneSince(
  host: BundleHost,
  before: readonly ElementId[],
): Promise<ElementId[]> {
  const now = new Set((await leaves(host)).map(keyOf));
  return before.filter((id) => !now.has(keyOf(id)));
}

export type JoinResult =
  /** `close`: one path's own ends; `join`: two paths became one. */
  | { applied: true; kind: "close" | "join" }
  | { applied: false; reason: string };

/** Join what the drag `scrub` on `page` crosses: a path's two ends, a gap
 *  between two paths, or two paths where they cross. */
export async function applyJoinScrub(
  host: BundleHost,
  page: string,
  scrub: readonly Vec2[],
  tolerance: number,
): Promise<JoinResult> {
  host = hostHere(host);
  const before = await leaves(host);
  const r = await draw(host, {
    op: "joinPathsAlong",
    args: {
      page,
      line: lineOf(scrub),
      tolerance,
      items: host.selection.get(),
    },
  });
  if (!r.done) return { applied: false, reason: r.why };
  const gone = await goneSince(host, before);
  return { applied: true, kind: gone.length > 0 ? "join" : "close" };
}

export interface EraseResult {
  /** The pieces made beyond each path's own. */
  made: ElementId[];
  /** The paths that lay under the drag whole. */
  removed: ElementId[];
  /** Why nothing was erased; null when something was. */
  reason: string | null;
}

/** Take the part of the paths under the drag away, a band `width` wide. */
export async function applyPathErase(
  host: BundleHost,
  page: string,
  drag: readonly Vec2[],
  width: number,
): Promise<EraseResult> {
  host = hostHere(host);
  const before = await leaves(host);
  const r = await draw(host, {
    op: "erasePathsAlong",
    args: { page, line: lineOf(drag), width, items: host.selection.get() },
  });
  if (!r.done) return { made: [], removed: [], reason: r.why };
  return {
    made: r.made,
    removed: await goneSince(host, before),
    reason: null,
  };
}

/** The Reshape tool's radius (pt) when none is given. */
export const DEFAULT_RESHAPE_RADIUS_PT = 72;

const pointsOf = (v: unknown): Pt[] =>
  Array.isArray(v)
    ? v.filter(
        (p): p is Pt =>
          Array.isArray(p) &&
          p.length === 2 &&
          p.every((n) => typeof n === "number" && Number.isFinite(n)),
      )
    : [];

const payloadOf = (p: unknown): Record<string, unknown> =>
  p && typeof p === "object" ? (p as Record<string, unknown>) : {};

const positive = (v: unknown, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;

const failed = (why: string): never => {
  throw new Error(`failed: ${why}`);
};

async function pageOf(host: BundleHost, id: ElementId): Promise<string | null> {
  const read = await host.document.pathAnchors(id).catch(() => null);
  if (read?.pageId) return read.pageId;
  const [g] = await host.document.elementGeometry([id]).catch(() => []);
  return g?.pageId ?? null;
}

async function pageFrom(
  host: BundleHost,
  p: Record<string, unknown>,
): Promise<string> {
  let page = typeof p.page === "string" ? p.page : "";
  if (page === "") {
    const [first] = host.selection.get();
    page = (first && (await pageOf(host, first))) || "";
  }
  if (page === "") failed("name the page, or select the paths");
  return page;
}

export async function runJoinScrub(host: BundleHost, payload: unknown) {
  host = hostHere(host);
  const p = payloadOf(payload);
  const path = pointsOf(p.path);
  if (path.length === 0) failed("a scrub is at least one point");
  const page = await pageFrom(host, p);
  const r = await applyJoinScrub(host, page, path, positive(p.tolerance, 4));
  return r.applied ? { kind: r.kind } : failed(r.reason);
}

export async function runPathErase(host: BundleHost, payload: unknown) {
  host = hostHere(host);
  const p = payloadOf(payload);
  const path = pointsOf(p.path);
  if (path.length === 0) failed("an erase is at least one point");
  const page = await pageFrom(host, p);
  const r = await applyPathErase(host, page, path, positive(p.width, 4));
  if (r.reason !== null) failed(r.reason);
  return { inserted: r.made.length, removed: r.removed.length };
}

export async function runReshapeAt(host: BundleHost, payload: unknown) {
  host = hostHere(host);
  const p = payloadOf(payload);
  const [point, to] = pointsOf([p.point, p.to]);
  if (!point || !to) failed("a reshape needs a point and where it goes");
  const selection = host.selection.get();
  if (selection.length !== 1) failed("select the one path to reshape");
  const r = await draw(host, {
    op: "reshapePath",
    args: {
      item: selection[0]!,
      point: point!,
      to: to!,
      radius: positive(p.radius, DEFAULT_RESHAPE_RADIUS_PT),
      tolerance: positive(p.tolerance, 2),
    },
  });
  if (!r.done) failed(r.why);
  return null;
}

const fromPalette =
  <T>(host: BundleHost, id: string, run: (payload: unknown) => Promise<T>) =>
  async (_paged: unknown, payload: unknown): Promise<T | null> => {
    if (payload !== undefined) return run(payload);
    try {
      return await run(payload);
    } catch (e) {
      host.log.info(`${id}: ${String(e)}`);
      return null;
    }
  };

export function contributePathToolCommands(host: BundleHost): Disposable {
  const disposers = [
    registerCommand(host, {
      id: JOIN_SCRUB_COMMAND_ID,
      title: M.join,
      category: "Path",
      handler: fromPalette(host, JOIN_SCRUB_COMMAND_ID, (p) =>
        runJoinScrub(host, p),
      ),
    }),
    registerCommand(host, {
      id: PATH_ERASE_COMMAND_ID,
      title: M.erase,
      category: "Path",
      handler: fromPalette(host, PATH_ERASE_COMMAND_ID, (p) =>
        runPathErase(host, p),
      ),
    }),
    registerCommand(host, {
      id: RESHAPE_AT_COMMAND_ID,
      title: M.reshape,
      category: "Path",
      handler: fromPalette(host, RESHAPE_AT_COMMAND_ID, (p) =>
        runReshapeAt(host, p),
      ),
    }),
  ];
  return {
    dispose() {
      for (const d of disposers) d.dispose();
    },
  };
}
