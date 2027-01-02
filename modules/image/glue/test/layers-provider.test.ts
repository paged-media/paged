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

// The host's Layers panel edits a picture's layers with core's own op
// arguments (`layerId`, `newIndex` among the siblings).

import { describe, expect, it } from "bun:test";

import {
  makeLayersBindingProvider,
  stackPlace,
} from "../src/binding-provider/layers-provider";
import type { ImageSession } from "../src/session";

const layer = (id: number, group: number | null = null) => ({
  id,
  name: `Layer ${id}`,
  visible: true,
  locked: false,
  group,
});

// Back to front: 1, [2, 3] in group 9, 4.
const stack = {
  layers: [layer(1), layer(2, 9), layer(3, 9), layer(4)],
  groups: [{ id: 9, name: "Group", visible: true }],
  active: 3,
};

function boot() {
  const calls: unknown[][] = [];
  const say =
    (name: string, answer: unknown = true) =>
    (...args: unknown[]) => {
      calls.push([name, ...args]);
      return answer;
    };
  const session = {
    state: () => ({ layers: stack }),
    setLayerVisible: say("visible"),
    setLayerLocked: say("locked"),
    setLayerName: say("name"),
    setGroupVisible: say("groupVisible"),
    setGroupName: say("groupName"),
    removeLayer: say("remove", false),
    reorderLayer: say("reorder"),
    addLayer: say("add"),
    setActiveLayer: say("active"),
  } as unknown as ImageSession;
  return { calls, provider: makeLayersBindingProvider(session).provider };
}

const edit = (
  provider: ReturnType<typeof boot>["provider"],
  op: string,
  args: unknown,
) => provider.applyMutation!({ op, args } as never);

describe("the picture's layers in the host's Layers panel", () => {
  it("serves the rows back to front, a group in front of its members", async () => {
    const { provider } = boot();
    const read = await provider.readCollection!({ collection: "layers" });
    const rows = (read as unknown as { rows: Record<string, unknown>[] }).rows;
    expect(rows.map((r) => r.selfId)).toEqual(["l1", "l2", "l3", "g9", "l4"]);
    expect(rows.map((r) => r.z)).toEqual([0, 1, 2, 3, 4]);
    expect(rows.filter((r) => r.current).map((r) => r.selfId)).toEqual(["l4"]);
    expect(rows[1].parentId).toBe("g9");
  });

  it("takes the panel's edits by layerId", async () => {
    const { provider, calls } = boot();
    await edit(provider, "layerSetVisible", { layerId: "l4", visible: false });
    await edit(provider, "layerSetLocked", { layerId: "l1", locked: true });
    await edit(provider, "layerSetName", { layerId: "l2", name: "Sky" });
    await edit(provider, "layerSetVisible", { layerId: "g9", visible: false });
    await edit(provider, "layerSetName", { layerId: "g9", name: "Set" });
    await edit(provider, "layerInsert", { position: 5, name: "Layer" });
    provider.chooseRow!({ collection: "layers", id: "l3" });
    expect(calls).toEqual([
      ["visible", 3, false],
      ["locked", 0, true],
      ["name", 1, "Sky"],
      ["groupVisible", 9, false],
      ["groupName", 9, "Set"],
      ["add"],
      ["active", 2],
    ]);
  });

  it("says a refused edit was refused, and never hands it to the document", async () => {
    const { provider } = boot();
    for (const args of [
      { layerId: "l1" },
      { layerId: "l77" },
      { layerId: "g9" },
    ])
      expect(await edit(provider, "layerRemove", args)).toMatchObject({
        kind: "applied",
        outcome: { applied: false },
      });
    expect(
      await edit(provider, "layerRemove", { layerId: "Layer/u1" }),
    ).toMatchObject({ kind: "decline" });
  });

  it("finds the place in the stack for a drop among the siblings", async () => {
    const s = stack as never;
    // The siblings at the top: 1, group 9, 4.
    expect(stackPlace(s, 0, 1)).toBe(2);
    expect(stackPlace(s, 0, 2)).toBe(3);
    expect(stackPlace(s, 3, 1)).toBe(1);
    expect(stackPlace(s, 3, 0)).toBe(0);
    // In the group: 2, 3.
    expect(stackPlace(s, 1, 1)).toBe(2);
    expect(stackPlace(s, 1, 5)).toBe(null);
    const { provider, calls } = boot();
    await edit(provider, "layerMove", { layerId: "l1", newIndex: 2 });
    expect(calls).toEqual([["reorder", 0, 3]]);
  });
});
