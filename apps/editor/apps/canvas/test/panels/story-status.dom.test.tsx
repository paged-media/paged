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

// Story status (Direct Layout 17.12, Story → Fit) in the story inspector:
// the selected story's live fit and chain, its final frame and language,
// Show last port, and page growth that only the explicit switch turns on,
// with the extra-page allowance a stored preference of its own.
// Over the real engine, on a scene built here: a story threaded through a
// frame on page 1 and one on page 2, set long enough to overrun them.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import type {
  CanvasClient,
  ElementId,
  Mutation,
  PageSummary,
} from "@paged-media/client";

import { editorStorage } from "@paged-media/shell";

import { StoryInspectorPanel } from "../../src/panels/review/mode-inspectors";
import { REFLOW_ALLOWANCE } from "../../src/panels/type/story-status";
import { apply, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

interface ChainScene {
  first: ElementId;
  last: ElementId;
  storyId: string;
  characters: number;
}

async function created(client: CanvasClient, m: Mutation): Promise<ElementId> {
  const payload = await apply(client, m);
  if (!payload.createdId) throw new Error("fixture: nothing created");
  return payload.createdId;
}

/** "word word …": 400 words, more than two small frames hold. */
const LONG = Array.from({ length: 400 }, () => "word").join(" ");

const chainScene: SceneBuilder<ChainScene> = async ({ client, handle }) => {
  const page1 = handle.pageIds[0]!;
  await apply(client, {
    op: "insertPage",
    args: { afterPageId: page1, masterId: null },
  } as Mutation);
  const pages = (await client.collection("pages")) as PageSummary[];
  const page2 = pages.find((p) => p.selfId !== page1)!.selfId;
  const first = await created(client, {
    op: "insertTextFrame",
    args: { pageId: page1, bounds: [72, 72, 120, 300] },
  } as Mutation);
  // The first frame's story (the newest), which the thread keeps.
  const stories = (await client.collection("stories")) as Array<{
    selfId: string;
  }>;
  const storyId = stories[stories.length - 1]!.selfId;
  await apply(client, {
    op: "insertText",
    args: { storyId, offset: 0, text: LONG },
  } as Mutation);
  const last = await created(client, {
    op: "insertTextFrame",
    args: { pageId: page2, bounds: [72, 72, 120, 300] },
  } as Mutation);
  await apply(client, {
    op: "linkFrames",
    args: { from: String(first.id), to: String(last.id) },
  } as Mutation);
  return { first, last, storyId, characters: LONG.length };
};

type H = PanelHarness<ChainScene>;

/** Mounted with the allowance at its default (the page's storage
 *  outlives a test). */
async function mount() {
  const h = await mountPanel(StoryInspectorPanel, {
    id: "paged.story-inspector",
    scene: chainScene,
  });
  await h.act(() => REFLOW_ALLOWANCE.reset(h.scope));
  return h;
}

const fact = (h: H, key: string) =>
  h.root.querySelector(`[data-story-fact="${key}"] [data-story-fact-value]`)
    ?.textContent ?? null;

const pageCount = async (h: H) =>
  ((await h.client.collection("pages")) as unknown[]).length;

describe("Story status", () => {
  test("the selected story's live fit, chain and final frame", async () => {
    covers("panel:paged.story-inspector");
    const h = await mount();
    await h.select([h.scene.first]);
    expect(
      h.root
        .querySelector("[data-story-status]")
        ?.getAttribute("data-story-status"),
    ).toBe(h.scene.storyId);
    expect(fact(h, "chain")).toBe("2 frames");
    expect(fact(h, "final-frame")).toMatch(/^Page /);
    // The fit is the engine's: the stories collection says whether the
    // story runs past its chain, and the panel says the same.
    const summary = (
      (await h.client.collection("stories")) as Array<{
        selfId: string;
        overset?: boolean;
      }>
    ).find((s) => s.selfId === h.scene.storyId);
    if (summary?.overset)
      expect(fact(h, "overset")).toMatch(/characters? past the last frame$/);
    else expect(fact(h, "fits")).toBe("Fits");
    expect(fact(h, "language")).not.toBeNull();
    // Live: cut the story to a few words and it fits.
    await h.mutate({
      op: "deleteRange",
      args: { storyId: h.scene.storyId, start: 9, end: h.scene.characters },
    } as Mutation);
    await h.settle();
    expect(fact(h, "fits")).toBe("Fits");
    expect(fact(h, "overset")).toBeNull();
  });

  test("Show last port selects the chain's final frame, and the story stays shown", async () => {
    covers("panel:paged.story-inspector");
    const h = await mount();
    const fit = h.spyCommand("paged.view.fitSelection");
    await h.caret(h.scene.storyId, 3);
    await h.click(h.root.querySelector("[data-story-show-last-port]")!);
    await h.settle();
    expect(h.paged.selection.elementSelection).toEqual([h.scene.last]);
    expect(fit.length).toBe(1);
    expect(
      h.root
        .querySelector("[data-story-status]")
        ?.getAttribute("data-story-status"),
    ).toBe(h.scene.storyId);
  });

  test("page growth: only the switch turns reflow on, with the stored allowance; on, the field edits the document's limit too", async () => {
    covers("panel:paged.story-inspector");
    covers("setting:paged.storyReflow.allowance");
    const h = await mount();
    const story = `story:${h.scene.storyId}`;
    // Cut to a story that fits: no page is generated whatever the limit.
    await h.mutate({
      op: "deleteRange",
      args: { storyId: h.scene.storyId, start: 9, end: h.scene.characters },
    } as Mutation);
    await h.select([h.scene.first]);
    const pages = await pageCount(h);

    // Off: the allowance is the stored preference (2 by default), and
    // the note says when it takes effect.
    const limit = () =>
      h.root.querySelector<HTMLInputElement>("[data-story-allowance] input")!;
    expect(limit().disabled).toBe(false);
    expect(limit().value).toBe("2");
    expect(
      h.root.querySelector("[data-story-allowance-reason]")?.textContent,
    ).toBe("The page limit takes effect when automatic reflow is on.");

    // The explicit switch turns the rule on with that allowance, in one
    // write.
    let from = h.mark();
    await h.click(
      h.root.querySelector('[data-toggle-switch="story-status-grow"]')!,
    );
    expect(h.mutations(from)).toEqual([
      {
        op: "setFlowGrowRule",
        args: { storyId: h.scene.storyId, grow: true, maxPages: 2 },
      },
    ] as never);
    expect(h.root.querySelector("[data-story-allowance-reason]")).toBeNull();

    // On, three pages: the document's limit and the preference, one
    // write; the rule stays on, the page count does not move.
    from = h.mark();
    await h.typeInto(limit(), "3");
    expect(h.mutations(from)).toEqual([
      {
        op: "set",
        args: {
          address: story,
          path: "flowGrowMaxPages",
          value: { type: "length", value: 3 },
        },
      },
    ] as never);
    expect(await h.get(story, "flowGrowMaxPages")).toEqual({
      type: "length",
      value: 3,
    });
    expect(await h.get(story, "flowGrow")).toEqual({
      type: "bool",
      value: true,
    });
    expect(await pageCount(h)).toBe(pages);
  });

  test("DL-17.12 — the allowance goes from two to three pages with reflow off; the page count stays, and Show last port selects the final frame on the last page", async () => {
    covers("panel:paged.story-inspector");
    covers("setting:paged.storyReflow.allowance");
    const h = await mount();
    const story = `story:${h.scene.storyId}`;
    await h.select([h.scene.first]);
    const pages = await pageCount(h);
    const limit = () =>
      h.root.querySelector<HTMLInputElement>("[data-story-allowance] input")!;
    // Reflow is off: the switch says so, and the allowance reads two.
    expect(
      h.root
        .querySelector('[data-toggle-switch="story-status-grow"]')
        ?.getAttribute("aria-checked"),
    ).toBe("false");
    expect(limit().value).toBe("2");
    expect(
      h.root.querySelector("[data-story-allowance-words]")?.textContent,
    ).toBe("2 extra pages");

    // Three: kept as the preference, nothing written to the document.
    const from = h.mark();
    await h.typeInto(limit(), "3");
    expect(h.mutations(from)).toEqual([]);
    expect(limit().value).toBe("3");
    expect(
      h.root.querySelector("[data-story-allowance-words]")?.textContent,
    ).toBe("3 extra pages");
    expect(editorStorage(h.scope).getItem("paged.storyReflow.allowance")).toBe(
      "3",
    );
    expect(await h.get(story, "flowGrow")).toEqual({
      type: "bool",
      value: false,
    });
    expect(await pageCount(h)).toBe(pages);

    // Show last port: the chain's final frame, on the last page.
    await h.click(h.root.querySelector("[data-story-show-last-port]")!);
    await h.settle();
    expect(h.paged.selection.elementSelection).toEqual([h.scene.last]);
    const [g] = await h.client.elementGeometry([h.scene.last]);
    const pageIds = ((await h.client.collection("pages")) as PageSummary[]).map(
      (p) => p.selfId,
    );
    expect(g!.pageId).toBe(pageIds[pageIds.length - 1]);
  });
});
