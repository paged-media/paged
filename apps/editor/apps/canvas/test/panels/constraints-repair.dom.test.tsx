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

// Direct Layout 21.02: a broken constraint's repair in the Design
// constraints panel — previewed from the keyboard, dismissed with Escape
// without a write, applied as one undo step.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import type { ElementId, Mutation } from "@paged-media/client";

import {
  transformBounds,
  type Affine,
} from "../../src/commands/transform-targets";
import { addConstraint } from "../../src/constraints/add-constraint";
import { useDesignConstraintsSource } from "../../src/constraints/source";
import { fixPreviewOf } from "../../src/constraints/store";
import { ConstraintsPanel } from "../../src/panels/output/constraints-panel";
import { apply, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll } from "./harness";

afterEach(unmountAll);

const MM = 72 / 25.4;

function PanelWithSource() {
  useDesignConstraintsSource();
  return <ConstraintsPanel />;
}

/** Paper fold at 18 mm from the left, its caption at 20 mm, both named. */
const scene: SceneBuilder<{ fold: ElementId; caption: ElementId }> = async ({
  client,
  handle,
}) => {
  const pageId = handle.pageIds[0];
  const frame = async (left: number, top: number, name: string) => {
    const made = await apply(client, {
      op: "insertFrame",
      args: { pageId, bounds: [top, left, top + 120, left + 200] },
    } as Mutation);
    const id = made.createdId!;
    await apply(client, {
      op: "setElementProperty",
      args: {
        elementId: id,
        path: "itemName",
        value: { type: "text", value: name },
      },
    } as Mutation);
    return id;
  };
  return {
    fold: await frame(18 * MM, 100, "Paper fold"),
    caption: await frame(20 * MM, 260, "Caption"),
  };
};

const leftMm = async (
  client: { elementGeometry(ids: ElementId[]): Promise<unknown[]> },
  id: ElementId,
) => {
  const [g] = (await client.elementGeometry([id])) as Array<{
    bounds: [number, number, number, number];
    itemTransform?: Affine | null;
  }>;
  const [, left] = transformBounds(g!.bounds, g!.itemTransform ?? null);
  return Math.round((left / MM) * 100) / 100;
};

describe("DL-21.02 — Design constraints: preview, Escape, apply, undo", () => {
  test("DL-21.02 — Preview the 2 mm correction, press Escape and inspect the caption at 20 mm. Apply and undo once: the caption returns to 20 mm and Paper fold stays at 18 mm", async () => {
    covers("panel:paged.constraints");
    const h = await mountPanel(PanelWithSource, {
      id: "paged.constraints",
      scene,
    });
    const { fold, caption } = h.scene;
    const made = await addConstraint(h.paged, {
      kind: "align",
      members: [fold, caption],
      params: { edge: "left" },
    });
    expect(made.ok).toBe(true);
    const id = made.ok ? made.constraint.id : "";
    const repair = () =>
      h.root.querySelector<HTMLElement>(`[data-constraint-repair="${id}"]`);
    for (let i = 0; i < 60 && !repair(); i++) {
      await new Promise((r) => setTimeout(r, 50));
      await h.settle();
    }
    // The items it relates, by name, and the measured deviation.
    const r = repair()!;
    expect(r.querySelector("[data-repair-reference]")?.textContent).toContain(
      "Paper fold",
    );
    expect(r.querySelector("[data-repair-moves]")?.textContent).toContain(
      "Caption",
    );
    expect(r.querySelector("[data-repair-actual]")?.textContent).toBe(
      `Actual ${(20 * MM).toFixed(2).replace(/\.?0+$/, "")} pt`,
    );
    expect(r.querySelector("[data-repair-target]")?.textContent).toBe(
      `Target ${(18 * MM).toFixed(2).replace(/\.?0+$/, "")} pt`,
    );

    // Preview from the keyboard: nothing is written.
    const from = h.mark();
    const before = (await h.client.undoLog(0)).undoLen;
    const preview = r.querySelector<HTMLButtonElement>(
      "[data-repair-preview]",
    )!;
    preview.focus();
    await h.user.keyboard("{Enter}");
    await h.settle();
    expect(preview.getAttribute("aria-pressed")).toBe("true");
    expect(fixPreviewOf(h.scope)?.ghosts.length).toBe(1);
    // Escape dismisses it, still without a write.
    await h.user.keyboard("{Escape}");
    await h.settle();
    expect(fixPreviewOf(h.scope)).toBeNull();
    expect(preview.getAttribute("aria-pressed")).toBe("false");
    expect(h.mutations(from)).toEqual([]);
    expect(await leftMm(h.client, caption)).toBe(20);
    expect(await leftMm(h.client, fold)).toBe(18);

    // Apply: one undo step moves the caption only.
    await h.click(r.querySelector("[data-repair-apply]")!);
    for (let i = 0; i < 40; i++) {
      if ((await leftMm(h.client, caption)) === 18) break;
      await new Promise((res) => setTimeout(res, 25));
    }
    expect(await leftMm(h.client, caption)).toBe(18);
    expect(await leftMm(h.client, fold)).toBe(18);
    expect((await h.client.undoLog(0)).undoLen).toBe(before + 1);

    // Undo once.
    await h.act(() => h.client.undo());
    expect(await leftMm(h.client, caption)).toBe(20);
    expect(await leftMm(h.client, fold)).toBe(18);
  });

  test("DL-21.02 — with items selected, the constraints that name them come first and the rest are counted", async () => {
    covers("panel:paged.constraints");
    const h = await mountPanel(PanelWithSource, {
      id: "paged.constraints",
      scene,
    });
    const { fold, caption } = h.scene;
    await addConstraint(h.paged, {
      kind: "align",
      members: [fold, caption],
      params: { edge: "top" },
    });
    await addConstraint(h.paged, {
      kind: "min-gap",
      members: [fold, caption],
      params: { gap: 1, axis: "vertical" },
    });
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 50));
      await h.settle();
      if (h.root.querySelectorAll("[data-constraint-row]").length === 2) break;
    }
    expect(h.root.querySelector("[data-constraints-scope]")).toBeNull();
    await h.select([caption]);
    expect(
      h.root
        .querySelector("[data-constraints-scope]")
        ?.getAttribute("data-constraints-scope"),
    ).toBe("selection");
    // Both name the caption.
    expect(h.root.querySelectorAll("[data-constraint-row]").length).toBe(2);
    await h.click(
      h.root.querySelector('[data-constraints-scope-option="all"]')!,
    );
    expect(
      h.root
        .querySelector("[data-constraints-scope]")
        ?.getAttribute("data-constraints-scope"),
    ).toBe("all");
  });
});
