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

// Chapter 02, task 1, headless over the real engine: tighten one headline
// locally, then review a change of its style ("Edit style…"), visit a page
// the change reflows, cancel, and undo. The fixture carries the fieldwork's
// facts (support/feature-title.ts): "Feature title" at 112 pt leading, 12
// uses on 8 pages, and a thread from page 8 onto page 9.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { SharedStylePreview } from "@paged-media/shell/control-bar-ui";

import { ParagraphStylesPanel } from "../../src/panels/styles/paragraph-styles-panel";
import { pageDoorsOf } from "../../src/plugins/plugin-pages";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { action } from "./support/cockpit";
import { withInter } from "./support/checks";
import { FEATURE, featureTitleDocument } from "./support/feature-title";

afterEach(() => unmountAll());

type H = PanelHarness<unknown>;

/** The Styles panel and the bar's shared style preview, in one editor. */
function Journey() {
  return (
    <>
      <SharedStylePreview />
      <ParagraphStylesPanel />
    </>
  );
}

const HEADLINE = `storyRange:${FEATURE.headlineStory}@${FEATURE.headlineStart}..${FEATURE.headlineStart + FEATURE.headline.length}`;

/** Pages the review went to, by id. */
let visited: string[] = [];

async function mountJourney(): Promise<H> {
  const h = await mountPanel(Journey, {
    id: "paged.paragraph-styles",
    document: featureTitleDocument(),
  });
  await withInter(h);
  // The harness has no viewport to fit a page into: going to a page moves
  // the camera to a place of its own, as the canvas's go-to does.
  visited = [];
  pageDoorsOf(h.scope).setPageGoTo((pageId) => {
    visited.push(pageId);
    const index = h.handle!.pageIds.indexOf(pageId);
    h.paged.camera.setCamera({
      scale: 0.5,
      tx: 0,
      ty: -800 * index,
      rotation: 0,
    });
    return true;
  });
  return h;
}

/** Step 3: the headline's leading, tightened locally to 106 pt. */
async function tightenHeadline(h: H): Promise<void> {
  await h.mutate({
    op: "set",
    args: {
      address: HEADLINE,
      path: "characterLeading",
      value: { type: "length", value: 106 },
    },
  } as never);
  await h.selectText(
    FEATURE.headlineStory,
    FEATURE.headlineContentStart,
    FEATURE.headlineContentStart + FEATURE.headline.length,
  );
  await h.settle();
}

/** The engine's leading at `address`, in points. */
const leading = async (h: H, address: string) =>
  ((await h.get(address, "characterLeading")) as { value: number }).value;

const review = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-style-review]");
const preview = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-shared-style-preview]");
const field = (h: H, path: string) =>
  h.root.querySelector<HTMLInputElement>(
    `[data-style-review-field="${path}"]`,
  )!;

/** Types `value` into the review's field for `path` and commits it. */
async function draft(h: H, path: string, value: number): Promise<void> {
  await h.user.click(field(h, path));
  await h.user.keyboard(`${value}{Enter}`);
  await h.settle();
}

describe("task 1: tighten one headline, then change the style", () => {
  test("a local edit, the shared preview, a reflowed page visited, Cancel back to the origin, and Undo takes the local edit back @dl:DL-09.20", async () => {
    covers("panel:paged.paragraph-styles");
    const h = await mountJourney();
    await tightenHeadline(h);
    expect(await leading(h, HEADLINE)).toBe(106);
    const origin = {
      camera: { ...h.paged.camera.camera },
      words: h.paged.contentSelection.contentSelection,
      revision: h.client.documentRevision!.revision,
    };

    // Edit style…: a review of the shared definition, visibly not the
    // selected words.
    await h.click(action(h.root, "edit-style"));
    await h.settle();
    expect(review(h)?.getAttribute("data-style-review")).toBe("ready");
    expect(h.root.querySelector("[data-style-review-uses]")?.textContent).toBe(
      `${FEATURE.uses} uses on ${FEATURE.usePages} pages`,
    );
    expect(preview(h)?.textContent).toContain(`Editing · ${FEATURE.styleName}`);
    expect(preview(h)?.textContent).toContain("Local changes · Preserve");

    // Draft new leading, one body line more: the uses and the one that
    // keeps its own leading are counted apart; the pages come from
    // composition.
    await draft(h, "characterLeading", 126);
    expect(review(h)?.getAttribute("data-style-review")).toBe("ready");
    expect(
      h.root
        .querySelector("[data-style-review-overriding]")
        ?.getAttribute("data-style-review-overriding"),
    ).toBe("1");
    const changed = h.root
      .querySelector("[data-style-review-changed]")!
      .getAttribute("data-style-review-changed")!
      .split(" ")
      .map(Number);
    // Every page with a use moves but page 6, whose headline keeps its
    // 106 pt; the thread carries the change onto page 9, where no use
    // stands.
    expect(changed).toEqual([0, 1, 2, 3, 4, 6, 7, 8]);
    // Nothing was written: the dry run laid out a copy.
    expect(h.client.documentRevision!.revision).toBe(origin.revision);

    // Visit page 9, then cancel: back to the page, zoom and words of the
    // origin; the definition is unchanged.
    await h.click(
      h.root.querySelector<HTMLButtonElement>('[data-review-page="9"]')!,
    );
    await h.settle();
    expect(visited).toEqual([h.handle!.pageIds[8]]);
    expect(h.paged.camera.camera).not.toEqual(origin.camera);
    await h.click(action(h.root, "style-review-cancel"));
    await h.settle();
    expect(review(h)).toBeNull();
    expect(preview(h)).toBeNull();
    expect(h.paged.camera.camera).toEqual(origin.camera);
    expect(h.paged.contentSelection.contentSelection).toEqual(origin.words);
    expect(h.client.documentRevision!.revision).toBe(origin.revision);
    expect(await leading(h, FEATURE.address)).toBe(FEATURE.leading);

    // The review added no step: Undo takes the local edit back.
    await h.act(() => h.client.undo());
    expect(await leading(h, HEADLINE)).toBe(FEATURE.leading);
  });

  test("Update style is one batch and one undo step; the headline keeps its local leading throughout", async () => {
    covers("panel:paged.paragraph-styles");
    const h = await mountJourney();
    await tightenHeadline(h);
    await h.click(action(h.root, "edit-style"));
    await h.settle();
    await draft(h, "characterLeading", 116);
    const mark = h.mark();
    await h.click(action(h.root, "style-review-update"));
    await h.settle();
    const writes = h.mutations(mark);
    // One write of the shared definition: one step to undo.
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      args: { address: FEATURE.address, path: "characterLeading" },
    });
    expect(await leading(h, FEATURE.address)).toBe(116);
    expect(await leading(h, HEADLINE)).toBe(106);
    expect(review(h)).toBeNull();
    // One Undo restores the previous definition, and only it.
    await h.act(() => h.client.undo());
    expect(await leading(h, FEATURE.address)).toBe(FEATURE.leading);
    expect(await leading(h, HEADLINE)).toBe(106);
  });
});
