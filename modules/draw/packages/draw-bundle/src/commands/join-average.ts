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

// JOIN, CLOSE and AVERAGE over path endpoints. Each is one engine operation:
// `joinPaths` welds two open paths at their nearest ends and `closePath`
// closes one, and `averageEndpoints` (engine ADR 1550) moves the nearest ends
// to the point between them. An operation that is refused changes nothing.

import type {
  BundleHost,
  Disposable,
  ElementId,
  Mutation,
} from "@paged-media/plugin-api";

import { registerCommand } from "../command-registry";
import { batchMutationFor } from "./batch-handles";
import { draw } from "./drawing";
import { defineMessages } from "@paged-media/strings";
import { hostHere } from "../open-document";

/** Command titles, message keys `registerCommand` reads in the editor's locale. */
const M = defineMessages("draw.joinAverage", {
  join: "Path: Join",
  close: "Path: Close path",
  average: "Path: Average endpoints",
});

export const JOIN_AVERAGE_COMMAND_CATEGORY = "Path";

export const JOIN_COMMAND_ID = "media.paged.draw.command.joinEndpoints";
export const AVERAGE_COMMAND_ID = "media.paged.draw.command.averageEndpoints";
export const CLOSE_PATH_COMMAND_ID = "media.paged.draw.command.closePath";

/** Every join / average command id (the activate / manifest assertions). */
export const JOIN_AVERAGE_COMMAND_IDS = [
  JOIN_COMMAND_ID,
  CLOSE_PATH_COMMAND_ID,
  AVERAGE_COMMAND_ID,
];

export function pathPointSetMutationFor(
  elementId: ElementId,
  index: number,
  position: [number, number],
): Mutation {
  return {
    op: "pathPointSet",
    args: { elementId, index, role: "anchor", position },
  };
}

/** Close `subpath` of `elementId`; its first open one when none is named. */
export function closePathMutationFor(
  elementId: ElementId,
  subpath?: number,
): Mutation {
  return {
    op: "closePath",
    args: subpath === undefined ? { elementId } : { elementId, subpath },
  };
}

/** Weld `otherId` onto `elementId` at their nearest ends. */
export function joinPathsMutationFor(
  elementId: ElementId,
  otherId: ElementId,
): Mutation {
  return { op: "joinPaths", args: { elementId, otherId } };
}

async function run(
  host: BundleHost,
  id: string,
  mutation: Mutation,
): Promise<boolean> {
  const r = await draw(host, mutation);
  if (!r.done) host.log.info(`${id}: ${r.why}`);
  return r.done;
}

/** The selected paths a command takes, or none with the reason logged. */
function oneOrTwo(host: BundleHost, id: string): ElementId[] {
  const selection = host.selection.get();
  if (selection.length === 1 || selection.length === 2) return selection;
  host.log.debug(
    `${id}: needs 1 or 2 selected paths (have ${selection.length}) — no-op`,
  );
  return [];
}

/** Two selected paths are welded, one is closed. */
export async function applyJoin(host: BundleHost): Promise<void> {
  host = hostHere(host);
  const [first, second] = oneOrTwo(host, JOIN_COMMAND_ID);
  if (!first) return;
  await run(
    host,
    JOIN_COMMAND_ID,
    second ? joinPathsMutationFor(first, second) : closePathMutationFor(first),
  );
}

/** Close every selected path: in one step, or, when one of them cannot be
 *  closed, each of the others on its own. */
export async function applyClosePath(host: BundleHost): Promise<void> {
  host = hostHere(host);
  const ops = host.selection.get().map((id) => closePathMutationFor(id));
  if (ops.length === 0) {
    host.log.debug(`${CLOSE_PATH_COMMAND_ID}: no selection — no-op`);
    return;
  }
  if (ops.length === 1) {
    await run(host, CLOSE_PATH_COMMAND_ID, ops[0]!);
    return;
  }
  const together = await draw(host, batchMutationFor(ops) as Mutation);
  if (together.done) return;
  for (const op of ops) await run(host, CLOSE_PATH_COMMAND_ID, op);
}

/** Move the ends of one selected open path, or the nearest ends of two, to
 *  the point between them. */
export async function applyAverageEndpoints(host: BundleHost): Promise<void> {
  host = hostHere(host);
  const items = oneOrTwo(host, AVERAGE_COMMAND_ID);
  if (items.length === 0) return;
  await run(host, AVERAGE_COMMAND_ID, {
    op: "averageEndpoints",
    args: { items },
  });
}

export function contributeJoinAverageCommands(host: BundleHost): Disposable {
  const disposers = [
    registerCommand(host, {
      id: JOIN_COMMAND_ID,
      title: M.join,
      category: JOIN_AVERAGE_COMMAND_CATEGORY,
      handler: () => applyJoin(host),
    }),
    registerCommand(host, {
      id: CLOSE_PATH_COMMAND_ID,
      title: M.close,
      category: JOIN_AVERAGE_COMMAND_CATEGORY,
      handler: () => applyClosePath(host),
    }),
    registerCommand(host, {
      id: AVERAGE_COMMAND_ID,
      title: M.average,
      category: JOIN_AVERAGE_COMMAND_CATEGORY,
      handler: () => applyAverageEndpoints(host),
    }),
  ];
  return {
    dispose() {
      for (const d of disposers) d.dispose();
    },
  };
}
