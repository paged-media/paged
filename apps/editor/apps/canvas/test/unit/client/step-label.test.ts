/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// Editor ADR 285, amendment 2026-12-29: `mutate`'s label names the undo step
// of any write. It used to be dropped unless the write also coalesced.

import { describe, expect, test } from "bun:test";

import type { Mutation } from "@paged-media/client";

import { mutate } from "../../../../../packages/client/src/client-impl/history";

function core() {
  const sent: unknown[] = [];
  return {
    sent,
    core: {
      undoGroup: null,
      client: { send: (m: unknown) => (sent.push(m), Promise.resolve({})) },
    } as never,
  };
}

const move = { op: "moveFrame", args: { frameId: "u1" } } as never as Mutation;
const group = (ops: Mutation[], label?: string) => ({
  op: "batch",
  args: { ops, ...(label !== undefined ? { label } : {}) },
});

describe("CanvasClient.mutate's label", () => {
  test("names a group and a single write", async () => {
    const { sent, core: c } = core();
    await mutate(c, group([move, move]) as Mutation, { label: "Align" });
    await mutate(c, move, { label: "Nudge" });
    expect(sent).toEqual([
      { kind: "mutate", payload: group([move, move], "Align") },
      { kind: "mutate", payload: group([move], "Nudge") },
    ]);
  });

  test("a write without one goes as it is", async () => {
    const { sent, core: c } = core();
    await mutate(c, move);
    await mutate(c, move, { label: " " });
    expect(sent).toEqual([
      { kind: "mutate", payload: move },
      { kind: "mutate", payload: move },
    ]);
  });

  test("a run keeps its label beside its key", async () => {
    const { sent, core: c } = core();
    await mutate(c, move, { coalesce: "k", label: "Nudge" });
    expect(sent).toEqual([
      {
        kind: "mutateCoalesced",
        payload: { coalesce: "k", mutation: move, label: "Nudge" },
      },
    ]);
  });
});
