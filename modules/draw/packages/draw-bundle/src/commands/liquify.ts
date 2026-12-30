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

// THE LIQUIFY FAMILY as a command: `liquifyStroke { kind, path, … }` is the
// tool's drag as data. The engine runs the brush over the selected paths, or
// over every path of the page under it, and writes them as one undo step
// (`liquifyPaths`, engine ADR 1556); the tool (`handlers/liquify.ts`) adds the
// preview, the dwell and the pointer.

import type {
  BundleHost,
  Disposable,
  ElementId,
} from "@paged-media/plugin-api";
import {
  LIQUIFY_KINDS,
  type LiquifyKind,
  type LiquifyToolOptions,
} from "@paged-media/vector-tools";
import { defineMessages } from "@paged-media/strings";

import { registerCommand } from "../command-registry";
import { hostHere } from "../open-document";
import { resolveTargetPage } from "../target-page";
import { payloadOf, pointsOf, selectedPaths } from "./distort-shared";
import { draw, failed, pageOf, type ArgsOf, type Drawing } from "./drawing";

const M = defineMessages("draw.liquify", {
  stroke: "Liquify along a path",
});

export const LIQUIFY_STROKE_COMMAND_ID =
  "media.paged.draw.command.liquifyStroke";
export const LIQUIFY_COMMAND_IDS = [LIQUIFY_STROKE_COMMAND_ID] as const;

type Stroke = ArgsOf<"liquifyPaths">;

/** A tool's options as the engine takes them. */
export const liquifySettings = ({
  kind: _kind,
  usePressure: _usePressure,
  ...settings
}: LiquifyToolOptions): Stroke["settings"] => settings;

/** Draw `stroke` over `items`, or over every path under it when there are
 *  none. */
export const applyLiquifyStroke = (
  host: BundleHost,
  stroke: Omit<Stroke, "items">,
  items: ElementId[],
): Promise<Drawing> =>
  draw(host, { op: "liquifyPaths", args: { ...stroke, items } });

export async function runLiquifyStroke(
  host: BundleHost,
  payload: unknown,
): Promise<{ changed: number }> {
  host = hostHere(host);
  const { kind, path, page, targets: _, ...settings } = payloadOf(payload);
  if (!LIQUIFY_KINDS.includes(kind as LiquifyKind))
    failed(`kind is one of ${LIQUIFY_KINDS.join(", ")}`);
  const line = pointsOf(path);
  if (line.length === 0) failed("a liquify stroke is at least one point");
  const items = selectedPaths(host);
  const on =
    (typeof page === "string" && page) ||
    (await pageOf(host, items)) ||
    (await resolveTargetPage(host));
  if (!on) return failed("name the page, or select the paths");
  const stroke = { page: on, kind: kind as LiquifyKind, line, settings };
  const done = await applyLiquifyStroke(host, stroke, items);
  if (!done.done) return failed(done.why);
  return { changed: done.changed.length };
}

export function contributeLiquifyCommands(host: BundleHost): Disposable {
  return registerCommand(host, {
    id: LIQUIFY_STROKE_COMMAND_ID,
    title: M.stroke,
    category: "Path",
    handler: async (_paged, payload) => {
      if (payload !== undefined) return runLiquifyStroke(host, payload);
      // From the palette there is no stroke to run: the tool is the way.
      host.log.info(
        `${LIQUIFY_STROKE_COMMAND_ID}: pick a Liquify tool and drag over the artwork`,
      );
      return null;
    },
  });
}
