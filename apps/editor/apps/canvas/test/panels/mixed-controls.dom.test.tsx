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

// Controls over several objects that disagree, against the engine: a
// checkbox shows Mixed and one press sets all of them (Direct Layout
// 11.07), in one undo step.

import { afterEach, describe, expect, test } from "bun:test";

import type { Mutation } from "@paged-media/client";
import { PropertyField } from "@paged-media/shell";

import { apply, type SceneContext } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { bool } from "./support/frames";

afterEach(unmountAll);

/** Three text frames, each with its own story; their story ranges. */
async function threeStories(
  { client, handle }: SceneContext,
  hyphenate: readonly boolean[],
): Promise<{ ranges: string[] }> {
  const ranges: string[] = [];
  for (const [i, text] of ["Alpha", "Beta", "Gamma"].entries()) {
    const top = 300 + i * 80;
    await apply(client, {
      op: "insertTextFrame",
      args: { pageId: handle.pageIds[0], bounds: [top, 72, top + 60, 300] },
    } as Mutation);
    const stories = (await client.collection("stories")) as Array<{
      selfId: string;
    }>;
    const storyId = stories[stories.length - 1]!.selfId;
    await apply(client, {
      op: "insertText",
      args: { storyId, offset: 0, text },
    } as Mutation);
    const range = `storyRange:${storyId}@0..${text.length}`;
    await apply(client, {
      op: "set",
      args: {
        address: range,
        path: "paragraphHyphenation",
        value: bool(hyphenate[i]!),
      },
    } as unknown as Mutation);
    ranges.push(range);
  }
  return { ranges };
}

type H = PanelHarness<{ ranges: string[] }>;

const undoLen = async (h: H) => (await h.client.undoLog(0)).undoLen;

describe("DL-11.07 — Checkbox states", () => {
  /** The targets the panel shows: set by the scene, before the mount. */
  let targets: readonly string[] = [];
  function Hyphenate() {
    return (
      <PropertyField
        path="paragraphHyphenation"
        label="Hyphenate"
        style="checkbox"
        targets={targets}
      />
    );
  }
  const mount = () =>
    mountPanel(Hyphenate, {
      id: "test.hyphenate",
      scene: async (ctx) => {
        const scene = await threeStories(ctx, [true, true, false]);
        targets = scene.ranges;
        return scene;
      },
    });
  const values = (h: H) =>
    Promise.all(
      h.scene.ranges.map(async (r) => {
        const v = (await h.get(r, "paragraphHyphenation")) as {
          value: boolean;
        };
        return v.value;
      }),
    );

  test("DL-11.07 — two of three frames hyphenate: the box reads Mixed; Space turns all three on in one undo step, and undo restores two on and one off", async () => {
    const h = await mount();
    await h.settle();
    const box = h.root.querySelector<HTMLInputElement>(
      '[data-property-field="paragraphHyphenation"] input[type=checkbox]',
    )!;
    expect(box.indeterminate).toBe(true);
    expect(box.getAttribute("aria-checked")).toBe("mixed");
    expect(
      document.getElementById(box.getAttribute("aria-describedby")!)!
        .textContent,
    ).toBe("Mixed");
    // The whole label is the hit target: it holds the box.
    expect(box.closest("label")!.textContent).toBe("Hyphenate");

    // Which is which, on request.
    await h.click(h.root.querySelector("[data-kit-checkbox-differences]")!);
    expect(
      [
        ...h.root.querySelectorAll("[data-kit-checkbox-difference-list] li"),
      ].map((li) => li.textContent),
    ).toEqual(["Object 1: On", "Object 2: On", "Object 3: Off"]);

    const before = await undoLen(h);
    const from = h.mark();
    box.focus();
    await h.user.keyboard(" ");
    await h.settle();
    expect(await values(h)).toEqual([true, true, true]);
    expect(h.mutations(from)).toHaveLength(1);
    expect(await undoLen(h)).toBe(before + 1);
    expect(box.indeterminate).toBe(false);
    expect(box.checked).toBe(true);

    await h.act(() => h.client.undo());
    await h.settle();
    expect(await values(h)).toEqual([true, true, false]);
    expect(box.getAttribute("aria-checked")).toBe("mixed");
  });
});
