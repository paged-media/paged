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

// Style options stage a change of a shared definition (the brief's 16.06):
// a field drafts, the draft's uses and affected pages are checked on a copy,
// Cancel writes nothing, and Update style writes the draft as one batch
// with one undo step. Headless over the real engine, on chapter 02's
// fixture: "Feature title" at 112 pt leading, 12 uses on 8 pages, and the
// page-6 headline tightened to a local 106 pt.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import type { FindHit, WorkerToMain } from "@paged-media/client";

import { StyleOptionsPanel } from "../../src/panels/styles/style-options-panel";
import { setStyleOptionsTarget } from "../../src/panels/styles/style-options-target";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { action } from "./support/cockpit";
import { withInter } from "./support/checks";
import { FEATURE, featureTitleDocument } from "./support/feature-title";

afterEach(() => unmountAll());

type H = PanelHarness<unknown>;

const HEADLINE = `storyRange:${FEATURE.headlineStory}@${FEATURE.headlineStart}..${FEATURE.headlineStart + FEATURE.headline.length}`;

async function mountOptions(): Promise<H> {
  const h = await mountPanel(StyleOptionsPanel, {
    id: "paged.style-options",
    document: featureTitleDocument(),
  });
  await withInter(h);
  // The page-6 headline keeps a local 106 pt (chapter 02, task 1, step 3).
  await h.mutate({
    op: "set",
    args: {
      address: HEADLINE,
      path: "characterLeading",
      value: { type: "length", value: 106 },
    },
  } as never);
  // Style Options entered through an explicitly chosen style.
  await h.act(() => setStyleOptionsTarget(h.scope, "paragraph", FEATURE.style));
  await h.settle();
  return h;
}

/** Every use of the style: its paragraphs' text, as story ranges. */
async function uses(h: H): Promise<string[]> {
  const reply = (await h.client.send({
    kind: "requestFindText",
    payload: {
      spec: { find: "\\w+", mode: "regex", paragraphStyle: FEATURE.style },
    },
  } as never)) as WorkerToMain;
  const hits = (reply.payload as { hits: FindHit[] }).hits;
  return hits.map(
    (x) => `storyRange:${x.storyId}@${x.charStart}..${x.charEnd}`,
  );
}

/** The engine's leading at `address`, in points. */
const leading = async (h: H, address: string) =>
  ((await h.get(address, "characterLeading")) as { value: number }).value;

/** Each use's leading, the headline's apart. */
async function leadings(h: H): Promise<{ others: number[]; headline: number }> {
  const all = await uses(h);
  expect(all).toHaveLength(FEATURE.uses);
  expect(all).toContain(HEADLINE);
  const others = await Promise.all(
    all.filter((a) => a !== HEADLINE).map((a) => leading(h, a)),
  );
  return { others, headline: await leading(h, HEADLINE) };
}

const review = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-style-review]");

async function draftLeading(h: H, pt: number): Promise<void> {
  await h.typeInto("characterLeading", `${pt} pt`);
  await h.settle();
}

describe("Style options: a staged change of the shared definition", () => {
  test("DL-16.06 — preview 112 → 116 pt and cancel, every use unchanged; reopen, update and undo once; page 6 keeps its local 106 pt throughout", async () => {
    covers("panel:paged.style-options");
    const h = await mountOptions();
    const at = h.client.documentRevision!.revision;
    const eleven = Array(FEATURE.uses - 1).fill(FEATURE.leading);
    expect(await leadings(h)).toEqual({ others: eleven, headline: 106 });

    // Preview: the field drafts; nothing is written.
    let mark = h.mark();
    await draftLeading(h, 116);
    expect(h.mutations(mark)).toEqual([]);
    expect(h.client.documentRevision!.revision).toBe(at);
    expect(review(h)?.getAttribute("data-style-review")).toBe("ready");
    expect(h.root.querySelector("[data-style-review-uses]")?.textContent).toBe(
      `${FEATURE.uses} uses on ${FEATURE.usePages} pages`,
    );
    // The use that keeps its own leading is counted apart: page 6.
    expect(
      h.root
        .querySelector("[data-style-review-overriding]")
        ?.getAttribute("data-style-review-overriding"),
    ).toBe("1");
    expect(
      h.root.querySelector('[data-style-draft-line="characterLeading"]')
        ?.textContent,
    ).toBe("Leading: 112 pt → 116 pt");
    // The form shows the draft; the definition is unchanged.
    expect(h.field("characterLeading").querySelector("input")!.value).toContain(
      "116",
    );
    expect(await leading(h, FEATURE.address)).toBe(FEATURE.leading);
    expect(await leading(h, HEADLINE)).toBe(106);

    // Cancel: no write, every use as it was.
    await h.click(action(h.root, "style-review-cancel"));
    await h.settle();
    expect(review(h)).toBeNull();
    expect(h.mutations(mark)).toEqual([]);
    expect(h.client.documentRevision!.revision).toBe(at);
    expect(await leading(h, FEATURE.address)).toBe(FEATURE.leading);
    expect(await leadings(h)).toEqual({ others: eleven, headline: 106 });
    expect(h.field("characterLeading").querySelector("input")!.value).toContain(
      "112",
    );

    // Reopen and update: one write of the definition, one undo step.
    await draftLeading(h, 116);
    expect(review(h)?.getAttribute("data-style-review")).toBe("ready");
    mark = h.mark();
    await h.click(action(h.root, "style-review-update"));
    await h.settle();
    const writes = h.mutations(mark);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      args: { address: FEATURE.address, path: "characterLeading" },
    });
    expect(review(h)).toBeNull();
    expect(await leading(h, FEATURE.address)).toBe(116);
    expect(await leadings(h)).toEqual({
      others: Array(FEATURE.uses - 1).fill(116),
      headline: 106,
    });

    // One undo restores the definition, and only it.
    await h.act(() => h.client.undo());
    expect(await leading(h, FEATURE.address)).toBe(FEATURE.leading);
    expect(await leadings(h)).toEqual({ others: eleven, headline: 106 });
  });

  test("the search narrows the form to the matching settings, and a category shows one section", async () => {
    covers("panel:paged.style-options");
    const h = await mountOptions();
    const mark = h.mark();
    const search = h.root.querySelector<HTMLInputElement>(
      "[data-style-options-search]",
    )!;
    await h.user.type(search, "leading");
    await h.settle();
    expect(h.hasField("characterLeading")).toBe(true);
    expect(h.hasField("paragraphSpaceBefore")).toBe(false);
    await h.user.clear(search);
    await h.user.selectOptions(
      h.root.querySelector<HTMLSelectElement>(
        "[data-style-options-categories]",
      )!,
      "Keep options",
    );
    await h.settle();
    expect(h.hasField("paragraphKeepWithNext")).toBe(true);
    expect(h.hasField("characterLeading")).toBe(false);
    expect(h.mutations(mark)).toEqual([]);
  });
});
