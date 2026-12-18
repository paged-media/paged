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

// The Typography debugger's preview is bound to what it was made for (the
// brief's 22.20), over the real engine: the paragraph at the caret, the
// caret itself, the document's revision and the change. Moving the caret
// to another paragraph makes it stale; its Apply goes and nothing is
// written until a fresh preview is confirmed.

import { afterEach, describe, expect, test } from "bun:test";
import type { Mutation } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import { TypographyPanel } from "../../src/panels/type/typography-panel";
import { apply, newestStory, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { withInter } from "./support/checks";

afterEach(unmountAll);

const PARAGRAPHS = [
  "One paragraph of a few words.",
  "Paragraph two sets a line or two of plain words for the composer.",
  "Paragraph three.",
  "Paragraph four.",
  "Paragraph five sets another line or two of words for the composer.",
];
const TEXT = PARAGRAPHS.join("\n");
/** Where paragraph `n` (1-based) starts in the story. */
const at = (n: number) =>
  PARAGRAPHS.slice(0, n - 1).reduce((o, p) => o + p.length + 1, 0);

interface Scene {
  storyId: string;
}

const scene: SceneBuilder<Scene> = async ({ client, handle }) => {
  await apply(client, {
    op: "insertTextFrame",
    args: { pageId: handle.pageIds[0], bounds: [72, 72, 400, 260] },
  } as Mutation);
  const storyId = await newestStory(client);
  await apply(client, {
    op: "insertText",
    args: { storyId, offset: 0, text: TEXT },
  } as Mutation);
  // Set in Inter, registered below, so the lines compose.
  await apply(client, {
    op: "set",
    args: {
      address: `storyRange:${storyId}@0..${TEXT.length}`,
      path: "characterFontFamily",
      value: { type: "text", value: "Inter" },
    },
  } as Mutation);
  return { storyId };
};

const tracking = async (h: PanelHarness<Scene>, n: number) =>
  h.get(
    `storyRange:${h.scene.storyId}@${at(n)}..${at(n) + 4}`,
    "characterTracking",
  );

describe("Typography debugger: a preview's scope", () => {
  test("DL-22.20 — Preview paragraph 2 and move to paragraph 5. The old Apply action must be unavailable and neither paragraph may change until another preview is confirmed", async () => {
    covers("panel:paged.typography");
    const h = await mountPanel(TypographyPanel, {
      id: "paged.typography",
      scene,
    });
    await withInter(h);
    const before = [await tracking(h, 2), await tracking(h, 5)];

    // Paragraph 2: the preview names its scope and offers Apply to ¶ 2.
    await h.caret(h.scene.storyId, at(2) + 3);
    await h.settle();
    const from = h.mark();
    await h.click(h.root.querySelector("[data-typography-run]")!);
    await h.settle();
    const applyButton = () =>
      h.root.querySelector<HTMLButtonElement>("[data-typography-apply]");
    expect(applyButton()?.textContent).toBe("Apply to ¶ 2");

    // The caret moves to paragraph 5: the preview is stale, its Apply gone.
    await h.caret(h.scene.storyId, at(5) + 3);
    await h.settle();
    expect(applyButton()).toBeNull();
    expect(
      h.root.querySelector("[data-typography-preview-stale]")?.textContent,
    ).toBe(
      "The caret, the text or the change moved since this preview. Preview again to apply.",
    );
    // Moving back does not revive it either: a new caret is a new preview.
    await h.caret(h.scene.storyId, at(2) + 5);
    await h.settle();
    expect(applyButton()).toBeNull();
    await h.caret(h.scene.storyId, at(5) + 3);
    await h.settle();

    // Nothing was written; both paragraphs are as they were.
    expect(h.mutations(from)).toEqual([]);
    expect([await tracking(h, 2), await tracking(h, 5)]).toEqual(before);

    // A fresh preview for paragraph 5, confirmed: one write, on ¶ 5 only.
    await h.click(h.root.querySelector("[data-typography-run]")!);
    await h.settle();
    expect(applyButton()?.textContent).toBe("Apply to ¶ 5");
    await h.click(applyButton()!);
    await h.settle();
    expect(h.mutations(from).length).toBe(1);
    expect(await tracking(h, 2)).toEqual(before[0]);
    expect(await tracking(h, 5)).not.toEqual(before[1]);
  });
});
