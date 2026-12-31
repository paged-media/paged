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

// A lens flare from numbers: the engine draws it (engine ADR 1555) as a group
// of ordinary paths in the paper colour, one undo step. It is artwork, not a
// flare that can be edited as one.

import type { BundleHost, Disposable, Mutation } from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

import { registerCommand } from "../command-registry";
import { hostHere } from "../open-document";
import { resolveTargetPage } from "../target-page";
import { draw, sayRefused } from "./drawing";
import { paramsFrom } from "./insert-shapes";

const M = defineMessages("draw.starFlare", {
  flare: "Insert: Flare (last used values)",
  action: "draw the flare",
});

const C = "media.paged.draw.command";
export const INSERT_FLARE_COMMAND_ID = `${C}.insertFlare`;
export const STAR_FLARE_COMMAND_IDS = [INSERT_FLARE_COMMAND_ID] as const;

export interface FlareParams {
  cx: number;
  cy: number;
  /** pt — the centre disc's radius. */
  centreRadius: number;
  /** The halo's radius ÷ the centre's. */
  haloScale: number;
  rays: number;
  /** pt — the longest ray. */
  rayLength: number;
  rings: number;
  /** The rings run from the centre to (endX, endY), page pt. */
  endX: number;
  endY: number;
  /** pt — the largest ring. */
  ringRadius: number;
}

/** Illustrator's Flare dialog, scaled to a page: 15 rays, 10 rings. */
export const FLARE_PARAM_DEFAULTS: FlareParams = {
  cx: 200,
  cy: 200,
  centreRadius: 12,
  haloScale: 3,
  rays: 15,
  rayLength: 90,
  rings: 10,
  endX: 360,
  endY: 300,
  ringRadius: 18,
};

type Payload = Record<string, unknown> | undefined;

/** The most the engine draws of either. */
export const FLARE_LIMITS = { rays: 200, rings: 50 } as const;

const count = (v: number, most: number): number =>
  Math.min(most, Math.max(0, Math.round(v)));

export function flareParamsFrom(payload?: Payload): FlareParams {
  const p = paramsFrom(FLARE_PARAM_DEFAULTS, payload);
  return {
    ...p,
    centreRadius: Math.max(0.5, Math.abs(p.centreRadius)),
    haloScale: Math.max(1, p.haloScale),
    rays: count(p.rays, FLARE_LIMITS.rays),
    rayLength: Math.abs(p.rayLength),
    rings: count(p.rings, FLARE_LIMITS.rings),
    ringRadius: Math.abs(p.ringRadius),
  };
}

export const flareMutation = (page: string, p: FlareParams): Mutation => ({
  op: "insertFlare",
  args: {
    page,
    center: [p.cx, p.cy],
    end: [p.endX, p.endY],
    radius: p.centreRadius,
    halo: p.haloScale,
    rays: p.rays,
    rayLength: p.rayLength,
    rings: p.rings,
    ringRadius: p.ringRadius,
  },
});

/** Draw a flare on `pageId` (the page in view); how many paths it has, 0 when
 *  nothing was drawn. */
export async function applyInsertFlare(
  host: BundleHost,
  payload?: Payload,
  pageId?: string,
): Promise<number> {
  host = hostHere(host);
  const page = pageId ?? (await resolveTargetPage(host));
  if (!page) return 0;
  const done = await draw(host, flareMutation(page, flareParamsFrom(payload)));
  if (done.done) return done.made.filter((id) => id.kind !== "group").length;
  sayRefused(host, "insertFlare", t(M.action), done.why);
  return 0;
}

export interface StarFlareLastUsed {
  flare?(): Payload;
}

export function contributeStarFlareCommands(
  host: BundleHost,
  lastUsed: StarFlareLastUsed = {},
): Disposable {
  const page = (payload: unknown): string | undefined => {
    const v = (payload as Payload)?.page;
    return typeof v === "string" && v !== "" ? v : undefined;
  };
  const disposers = [
    registerCommand(host, {
      id: INSERT_FLARE_COMMAND_ID,
      title: M.flare,
      category: "Insert",
      handler: (_paged, payload) =>
        applyInsertFlare(
          host,
          (payload as Payload) ?? lastUsed.flare?.(),
          page(payload),
        ),
    }),
  ];
  return {
    dispose() {
      for (const d of disposers) d.dispose();
    },
  };
}
