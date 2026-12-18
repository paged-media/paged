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

// Draw's menu rows say why they do not apply (Direct Layout 08.11;
// extensions ADR 348, amendment 4): paged.draw loaded through the
// editor's bundle loader on an engine document, its commands and menu
// rows in the editor's registries, the selection the host's.

import { afterEach, describe, expect, test } from "bun:test";

import type { ElementId, Mutation } from "@paged-media/plugin-api";
import { drawBundle, insertPathMutationFor } from "@paged-media/draw";
import { entryApplicability } from "@paged-media/shell";

import { contextMenuFor } from "../../src/commands/context-menus";
import { unmountAll } from "./harness";
import { apply, shapesScene, type SceneContext } from "./fixtures";
import { mountModulePanel } from "./support/module-panel";

const BLEND = "media.paged.draw.command.blendSelected";
const BLEND_PANEL = "media.paged.draw.panel.blend";

afterEach(unmountAll);

/** The shapes scene and two triangles: paths a blend takes. */
async function scene(ctx: SceneContext) {
  const shapes = await shapesScene(ctx);
  const triangle = async (x: number) => {
    const at = (p: [number, number]) => ({ anchor: p, left: p, right: p });
    const r = await apply(
      ctx.client,
      insertPathMutationFor(
        shapes.pageId,
        [at([x, 420]), at([x + 70, 420]), at([x + 35, 490])],
        false,
      ) as Mutation,
    );
    return r.createdId!;
  };
  return { ...shapes, a: await triangle(120), b: await triangle(300) };
}

describe("Draw's menu explains what does not apply", () => {
  test("DL-08.11 — two paths, then a path and an ellipse frame: the objects' menu offers Make blend only for the paths, while Draw ▸ Blend ▸ Make stays and says why, and choosing it runs nothing", async () => {
    const h = await mountModulePanel(drawBundle, BLEND_PANEL, { scene });
    const { registries } = h;
    const s = h.scene;
    const bar = registries.menus
      .routesOf(BLEND)
      .find((r) => r.path === "Draw/Blend");
    expect(bar?.label).toBe("Make");
    const barVerdict = () =>
      entryApplicability(bar!.when, BLEND, registries.commands, () => h.paged);
    const shortcut = (count: number) =>
      contextMenuFor(h.paged, { kind: "objects", count }).find(
        (r) => r.command === BLEND,
      );
    const history = async () => (await h.client.undoLog()).undoLen;

    // Two paths: the shortcut is offered, the bar's row applies.
    await h.select([s.a, s.b]);
    expect(shortcut(2)?.label).toBe("Make blend");
    expect(barVerdict()).toEqual({ state: "here" });

    // A path and an ellipse frame: the shortcut leaves the objects' menu;
    // the bar's row stays, greyed with the reason.
    await h.select([s.a, s.oval]);
    expect(shortcut(2)).toBeUndefined();
    expect(registries.menus.routesOf(BLEND)).toContainEqual(bar!);
    expect(barVerdict()).toEqual({
      state: "disabled",
      reason:
        "Only paths and groups blend, not an ellipse or a symbol instance.",
    });
    // Chosen anyway (a stale menu, a key): nothing runs, nothing is
    // recorded, the selection stays.
    const before = await history();
    await registries.commands.invoke(BLEND);
    await h.settle();
    expect(await history()).toBe(before);
    expect(h.paged.selection.elementSelection).toEqual([s.a, s.oval]);

    // A path and a group, and a single path, each say their own why.
    await h.select([s.a, s.group]);
    expect(barVerdict()).toEqual({
      state: "disabled",
      reason: "Blend two paths or two groups, not a path and a group.",
    });
    await h.select([s.a]);
    expect(barVerdict()).toEqual({
      state: "disabled",
      reason: "Select two paths or two groups to blend.",
    });
    expect(shortcut(1)).toBeUndefined();
  });

  test("Repeat ▸ Radial asks for artwork and refuses text alone", async () => {
    const h = await mountModulePanel(drawBundle, BLEND_PANEL, { scene });
    const radial = "media.paged.draw.command.makeRadialRepeat";
    const verdict = () => h.registries.commands.applicability!(radial);
    await h.select([]);
    expect(verdict()).toEqual({
      state: "disabled",
      reason: "Select the artwork to repeat.",
    });
    await h.select([h.scene.a] as ElementId[]);
    expect(verdict()).toEqual({ state: "here" });
  });
});
