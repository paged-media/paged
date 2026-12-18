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

// "Apply style changes?" (Direct Layout 13.15), headless over the real
// engine: the page-6 headline, tightened to a local 106 pt over its
// style's 112 pt, redefines the style from the selection. The dialog shows
// the scope first (the old and the proposed leading, the selection's local
// value, the uses that follow the style, the changed pages from a dry run);
// a changed page is visited and the dialog cancelled, or the style updated
// in one step. The fixture carries the fieldwork's facts
// (support/feature-title.ts).

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { ParagraphStylesPanel } from "../../src/panels/styles/paragraph-styles-panel";
import { pageDoorsOf } from "../../src/plugins/plugin-pages";
import { ApplyStyleChangesDialog } from "../../src/style-review/redefine-style";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { withInter } from "./support/checks";
import { FEATURE, featureTitleDocument } from "./support/feature-title";

afterEach(() => unmountAll());

type H = PanelHarness<unknown>;

function Styles() {
  return (
    <>
      <ParagraphStylesPanel />
      <ApplyStyleChangesDialog />
    </>
  );
}

const HEADLINE = `storyRange:${FEATURE.headlineStory}@${FEATURE.headlineStart}..${FEATURE.headlineStart + FEATURE.headline.length}`;

const q = <T extends Element = HTMLElement>(sel: string) =>
  document.querySelector<T>(sel);

let visited: string[] = [];

async function mountStyles(): Promise<H> {
  const h = await mountPanel(Styles, {
    id: "paged.paragraph-styles",
    document: featureTitleDocument(),
  });
  await withInter(h);
  // Going to a page moves the camera to a place of its own, as the
  // canvas's go-to does (the harness has no viewport to fit it into).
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

/** The page-6 headline at a local 106 pt, selected, the view on page 6. */
async function tightenedHeadline(h: H): Promise<void> {
  await h.mutate({
    op: "set",
    args: {
      address: HEADLINE,
      path: "characterLeading",
      value: { type: "length", value: 106 },
    },
  } as never);
  h.paged.camera.setCamera({ scale: 0.5, tx: 0, ty: -800 * 5, rotation: 0 });
  await h.selectText(
    FEATURE.headlineStory,
    FEATURE.headlineContentStart,
    FEATURE.headlineContentStart + FEATURE.headline.length,
  );
  await h.settle();
}

const leading = async (h: H, address: string) =>
  ((await h.get(address, "characterLeading")) as { value: number }).value;

/** Redefine the style from the selection; the dialog, once its dry run
 *  answered. */
async function redefine(h: H): Promise<HTMLElement> {
  const button = h.root.querySelector<HTMLButtonElement>(
    '[data-apply-action="redefine"]',
  )!;
  expect(button.disabled).toBe(false);
  await h.click(button);
  for (let i = 0; i < 100; i++) {
    if (
      q("[data-apply-style-changes=ready], [data-apply-style-changes=nothing]")
    )
      break;
    await new Promise((r) => setTimeout(r, 20));
    await h.settle();
  }
  return q("[data-apply-style-changes]")!;
}

describe("Apply style changes?", () => {
  test("DL-13.15 — a changed page visited during the preview, then Cancel: page 6, the selected words, the style's 112 pt and the local 106 pt are as they were", async () => {
    covers("panel:paged.paragraph-styles");
    const h = await mountStyles();
    await tightenedHeadline(h);
    const origin = {
      camera: { ...h.paged.camera.camera },
      words: h.paged.contentSelection.contentSelection,
      revision: h.client.documentRevision!.revision,
    };

    const dialog = await redefine(h);
    expect(dialog.getAttribute("data-apply-style-changes")).toBe("ready");
    expect(q("[data-apply-style-scope]")!.textContent).toBe(
      `${FEATURE.styleName} · ${FEATURE.uses} uses on ${FEATURE.usePages} pages`,
    );
    expect(q('[data-apply-style-change="characterLeading"]')!.textContent).toBe(
      "Old leading 112 pt · Proposed 106 pt",
    );
    expect(q('[data-apply-style-local="characterLeading"]')!.textContent).toBe(
      "Selected text · Local leading 106 pt",
    );
    // The headline keeps its own leading: the uses are counted apart.
    expect(q("[data-apply-style-following]")!.textContent).toBe(
      `Following the style · ${FEATURE.uses - 1} uses`,
    );
    expect(q("[data-apply-style-preserve]")!.textContent).toBe(
      "Preserve local overrides · On",
    );
    // The pages come from a dry run: every page with a use moves but page
    // 6, whose headline keeps 106 pt (a tighter title pulls no line across
    // the thread onto page 9).
    const changed = q("[data-apply-style-changed]")!
      .getAttribute("data-apply-style-changed")!
      .split(" ")
      .map(Number);
    expect(changed).toEqual([0, 1, 2, 3, 4, 6, 7]);
    expect(h.client.documentRevision!.revision).toBe(origin.revision);

    // Visit the last changed page during the preview: the draft stays open.
    await h.click(q<HTMLButtonElement>('[data-apply-style-review="8"]')!);
    await h.settle();
    expect(visited).toEqual([h.handle!.pageIds[7]]);
    expect(h.paged.camera.camera).not.toEqual(origin.camera);
    expect(q("[data-apply-style-changes]")).not.toBeNull();
    expect(q('[data-apply-style-review="8"]')!.textContent).toBe(
      "Reviewing page · p 8",
    );

    // Cancel: back to page 6 and the selected words; nothing written.
    await h.click(q<HTMLButtonElement>("[data-apply-style-cancel]")!);
    await h.settle();
    expect(q("[data-apply-style-changes]")).toBeNull();
    expect(h.paged.camera.camera).toEqual(origin.camera);
    expect(h.paged.contentSelection.contentSelection).toEqual(origin.words);
    expect(h.client.documentRevision!.revision).toBe(origin.revision);
    expect(await leading(h, FEATURE.address)).toBe(FEATURE.leading);
    expect(await leading(h, HEADLINE)).toBe(106);
  });

  test("Update style writes the style alone, one step to undo; the local value is preserved", async () => {
    covers("panel:paged.paragraph-styles");
    const h = await mountStyles();
    await tightenedHeadline(h);
    await redefine(h);
    const mark = h.mark();
    await h.click(q<HTMLButtonElement>("[data-apply-style-update]")!);
    await h.settle();
    const writes = h.mutations(mark);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      args: { address: FEATURE.address, path: "characterLeading" },
    });
    expect(q("[data-apply-style-changes]")).toBeNull();
    expect(await leading(h, FEATURE.address)).toBe(106);
    expect(await leading(h, HEADLINE)).toBe(106);
    await h.act(() => h.client.undo());
    expect(await leading(h, FEATURE.address)).toBe(FEATURE.leading);
    expect(await leading(h, HEADLINE)).toBe(106);
  });

  test("a change of the document while the dialog is open cancels it: nothing is written", async () => {
    covers("panel:paged.paragraph-styles");
    const h = await mountStyles();
    await tightenedHeadline(h);
    await redefine(h);
    const mark = h.mark();
    // Another surface edits the document.
    await h.mutate({
      op: "set",
      args: {
        address: `storyRange:${FEATURE.threadStory}@0..2`,
        path: "characterFontSize",
        value: { type: "length", value: 12 },
      },
    } as never);
    await h.settle();
    expect(q("[data-apply-style-note]")!.textContent).toBe(
      "The document changed while the changes were previewed. Nothing was written.",
    );
    expect(q("[data-apply-style-update]")).toBeNull();
    expect(h.mutations(mark)).toHaveLength(1);
    expect(await leading(h, FEATURE.address)).toBe(FEATURE.leading);
    await h.click(q<HTMLButtonElement>("[data-apply-style-cancel]")!);
    await h.settle();
    expect(q("[data-apply-style-changes]")).toBeNull();
  });

  test("a selection that follows its style has nothing to redefine", async () => {
    covers("panel:paged.paragraph-styles");
    const h = await mountStyles();
    await h.selectText(
      FEATURE.headlineStory,
      FEATURE.headlineContentStart,
      FEATURE.headlineContentStart + FEATURE.headline.length,
    );
    await h.settle();
    await redefine(h);
    expect(q("[data-apply-style-nothing]")!.textContent).toBe(
      "The selection follows its style: there is nothing to redefine.",
    );
    expect(q("[data-apply-style-update]")).toBeNull();
    await h.click(q<HTMLButtonElement>("[data-apply-style-cancel]")!);
    await h.settle();
    expect(q("[data-apply-style-changes]")).toBeNull();
  });
});

describe("Modal decisions (Direct Layout 11.38)", () => {
  test("DL-11.38 — the local-change review takes the first Escape and the dialog stays; the second cancels the shared edit, returns the focus to the button that opened it and leaves no undo entry", async () => {
    covers("panel:paged.paragraph-styles");
    const h = await mountStyles();
    await tightenedHeadline(h);
    const undoBefore = (await h.client.undoLog()).undoLen;
    const revision = h.client.documentRevision!.revision;
    const invoker = h.root.querySelector<HTMLButtonElement>(
      '[data-apply-action="redefine"]',
    )!;
    // Opened from the keyboard: the button has the focus.
    invoker.focus();
    expect(document.activeElement).toBe(invoker);
    await redefine(h);
    expect(
      q("[data-apply-style-changes]")!.getAttribute("data-apply-style-changes"),
    ).toBe("ready");

    // Scope and consequence, above the primary action.
    expect(
      q("[data-apply-style-paragraphs]")!.getAttribute(
        "data-apply-style-paragraphs",
      ),
    ).toBe(String(FEATURE.uses));
    expect(
      q("[data-apply-style-pages]")!.getAttribute("data-apply-style-pages"),
    ).toBe(String(FEATURE.usePages));
    expect(q("[data-apply-style-keep]")!.textContent).toBe(
      "1 use has local leading and will keep its own value.",
    );
    expect(q("[data-apply-style-cancel-keeps]")!.textContent).toBe(
      "Cancel keeps the selected text's local leading and the style as it is.",
    );
    const update = q("[data-apply-style-update]")!;
    for (const sel of [
      "[data-apply-style-reach]",
      "[data-apply-style-keep]",
      "[data-apply-style-local-review]",
      "[data-apply-style-cancel-keeps]",
    ])
      expect(
        q(sel)!.compareDocumentPosition(update) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();

    // Open the local-change review.
    const review = q("[data-apply-style-local-review]")!;
    const toggle = review.querySelector<HTMLButtonElement>("button")!;
    expect(toggle.textContent).toBe("Review local changes1 use");
    await h.click(toggle);
    expect(review.getAttribute("data-modal-preview")).toBe("open");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(review.querySelector('[role="region"]')!.textContent).toBe(
      "The selected text keeps its leading of 106 pt.",
    );

    // The first Escape is the review's: the dialog stays.
    toggle.focus();
    await h.user.keyboard("{Escape}");
    await h.settle();
    expect(review.getAttribute("data-modal-preview")).toBe("closed");
    expect(q("[data-apply-style-changes]")).not.toBeNull();
    expect(document.activeElement).toBe(toggle);

    // The second cancels the shared edit: nothing written, the focus back
    // on the button that opened the dialog.
    await h.user.keyboard("{Escape}");
    await h.settle();
    expect(q("[data-apply-style-changes]")).toBeNull();
    // Radix hands the focus back a task after the dialog unmounts.
    await h.act(() => new Promise((r) => setTimeout(r, 10)));
    expect(document.activeElement).toBe(invoker);
    expect((await h.client.undoLog()).undoLen).toBe(undoBefore);
    expect(h.client.documentRevision!.revision).toBe(revision);
    expect(await leading(h, FEATURE.address)).toBe(FEATURE.leading);
    expect(await leading(h, HEADLINE)).toBe(106);
  });
});
