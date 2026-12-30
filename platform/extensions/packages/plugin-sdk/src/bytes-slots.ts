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

import type { Mutation, MutationInput } from "@paged-media/plugin-api";

/** The argument `mutateWithBytes` fills, by operation: the engine's
 *  `fill_bytes_slot` rule. */
const BYTES_SLOTS: { [op: string]: string | undefined } = {
  replaceImageBytes: "bytes",
  relinkImage: "bytes",
  insertMedia: "poster",
};

/** The slot of `m`: PRESENT and empty. An absent argument is not a slot. */
function bytesSlotOf(m: MutationInput): string | null {
  const name = BYTES_SLOTS[m.op];
  if (name === undefined) return null;
  const b = (m.args as { [name: string]: unknown })[name];
  return Array.isArray(b) && b.length === 0 ? name : null;
}

/** Does `m` carry a slot, itself or depth-first inside a `batch`? */
export function hasBytesSlot(m: MutationInput): boolean {
  if (bytesSlotOf(m) !== null) return true;
  if (m.op === "batch") return m.args.ops.some((op) => hasBytesSlot(op));
  return false;
}

/** `m` with `bytes` in its FIRST slot (depth-first, as the engine fills
 *  it) — a copy; the bundle's mutation is not touched. Only the first slot
 *  is filled, so a later `bytes: []` stays empty, as on the binary lane. */
export function spliceBytesSlot(
  m: MutationInput,
  bytes: number[],
): MutationInput {
  let filled = false;
  const visit = (node: MutationInput): MutationInput => {
    if (filled) return node;
    const slot = bytesSlotOf(node);
    if (slot !== null) {
      filled = true;
      return {
        ...node,
        args: { ...node.args, [slot]: bytes },
      } as MutationInput;
    }
    if (node.op === "batch") {
      return {
        ...node,
        args: {
          ...node.args,
          ops: node.args.ops.map((op) => visit(op) as Mutation),
        },
      };
    }
    return node;
  };
  return visit(m);
}
