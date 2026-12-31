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

import type { ElementId, SceneTreeNode } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

// An undo step is measured, never derived from the count of mutations. The raw
// client's replies name the sequence number a step was logged under and the one
// an undo took back: a mark is one write that changes nothing, and every undo
// before its number comes back was a step the measured code left.

interface RawReply {
  kind: string;
  payload?: { appliedSeq?: number; undoneSeq?: number };
}

/** Put a mark on the undo stack: re-write `carrier`'s fill with the value
 *  it already has. Nothing changes, no element is added, and the engine
 *  logs it. */
export async function undoMarkOn(
  h: HeadlessHost,
  carrier: ElementId,
): Promise<number> {
  const props = await h.host.document.elementProperties(carrier);
  const fill = props?.entries.find((e) => e.path === "frameFillColor")?.value;
  if (!fill || fill.type !== "colorRef") {
    throw new Error("undoMarkOn: the carrier exposes no frameFillColor");
  }
  const reply = (await h.host.editor.client.mutate({
    op: "setElementProperty",
    args: {
      elementId: carrier,
      path: "frameFillColor",
      value: { type: "colorRef", value: fill.value },
    },
  })) as RawReply;
  const seq = reply.payload?.appliedSeq;
  if (reply.kind !== "mutationApplied" || typeof seq !== "number") {
    throw new Error(
      `undoMarkOn: the mark was refused — ${JSON.stringify(reply)}`,
    );
  }
  return seq;
}

/** How many undo steps the document gained since `mark` — and take them
 *  all back, the mark included. Throws rather than guessing. */
export async function undoStepsBackTo(
  h: HeadlessHost,
  mark: number,
  limit = 500,
): Promise<number> {
  for (let steps = 0; steps <= limit; steps++) {
    const reply = (await h.host.editor.client.undo()) as RawReply;
    if (reply.kind !== "undoApplied") {
      throw new Error(
        `undoStepsBackTo: undo #${steps + 1} was refused — ${JSON.stringify(reply)}`,
      );
    }
    const undone = reply.payload?.undoneSeq;
    if (undone === mark) return steps;
    if (typeof undone === "number" && undone < mark) {
      throw new Error(
        `undoStepsBackTo: undid past the mark (${undone} < ${mark})`,
      );
    }
  }
  throw new Error(
    `undoStepsBackTo: the mark did not come back in ${limit} undos`,
  );
}

/** The scene tree as nested ids — `u1 u2 g[u3 u4]`. Two documents with
 *  the same string have the same elements in the same order under the
 *  same groups. */
export function treeShapeOf(roots: readonly SceneTreeNode[]): string {
  return roots
    .map((node) => {
      const below = treeShapeOf(node.children ?? []);
      if (!node.id) return below;
      const id =
        typeof node.id.id === "string"
          ? node.id.id
          : JSON.stringify(node.id.id);
      return node.id.kind === "group" || (node.children ?? []).length > 0
        ? `${id}[${below}]`
        : id;
    })
    .filter((s) => s.length > 0)
    .join(" ");
}
