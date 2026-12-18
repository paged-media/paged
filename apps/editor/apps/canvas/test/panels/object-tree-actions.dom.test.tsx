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

// The object tree's keyboard route to a row's actions (Direct Layout
// 22.13): words instead of ids, F2 edits a text frame's text and leaving
// the text comes back to the same row, Delete removes the row's object and
// the row that takes its place gets the focus, Shift+F10 opens the row's
// menu. Over the real engine.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { fireEvent } from "@testing-library/react";
import { computeAccessibleName } from "dom-accessibility-api";
import type { ElementId, Mutation } from "@paged-media/client";

import { deleteSelection } from "../../src/commands/object/run/delete";
import { TreePanel } from "../../src/panels/structure/tree-panel";
import { apply, richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

const key = (id: ElementId) =>
  `${id.kind}:${String((id as { id?: unknown }).id)}`;
const tree = (h: H) => h.root.querySelector<HTMLElement>('[role="tree"]')!;
const row = (h: H, k: string) =>
  h.root.querySelector<HTMLElement>(
    `[role="treeitem"][data-object-key="${CSS.escape(k)}"]`,
  );
const activeKey = (h: H) => {
  const id = tree(h).getAttribute("aria-activedescendant");
  return id
    ? h.root
        .querySelector(`#${CSS.escape(id)}`)
        ?.getAttribute("data-object-key")
    : null;
};
const press = (h: H, k: string, init: KeyboardEventInit = {}) =>
  h.act(async () => {
    const target =
      (h.root.ownerDocument.activeElement as HTMLElement | null) ?? tree(h);
    fireEvent.keyDown(target, { key: k, ...init });
  });

async function until(h: H, ok: () => boolean, what: string) {
  for (let i = 0; i < 100; i++) {
    await h.settle();
    if (ok()) return;
    await h.act(() => new Promise((r) => setTimeout(r, 20)));
  }
  throw new Error(`never: ${what}`);
}

/** A named text frame on page 1 holding `text`, in front of the rest. */
async function namedFrame(
  h: H,
  name: string,
  text: string,
): Promise<{ id: ElementId; storyId: string }> {
  const made = await apply(h.client, {
    op: "insertTextFrame",
    args: { pageId: h.scene.pageId, bounds: [300, 72, 340, 300] },
  } as Mutation);
  const id = made.createdId!;
  const [g] = await h.client.elementGeometry([id]);
  const storyId = g!.storyId!;
  await apply(h.client, {
    op: "insertText",
    args: { storyId, offset: 0, text },
  } as Mutation);
  await apply(h.client, {
    op: "setElementProperty",
    args: {
      elementId: id,
      path: "itemName",
      value: { type: "text", value: name },
    },
  } as Mutation);
  return { id, storyId };
}

/** The editor's Delete over the harness (what the app registers). */
function registerDelete(h: H) {
  const selected = () => {
    const last = h.sent("setElementSelection").at(-1) as unknown as
      { payload: { ids: ElementId[] } } | undefined;
    return last?.payload.ids ?? [];
  };
  h.registries.commands.register({
    id: "paged.object.delete",
    title: "Delete",
    handler: () =>
      deleteSelection({
        client: h.client,
        getSelection: selected,
        setSelection: async (ids) => {
          await h.client.setElementSelection(ids, "replace");
        },
        report: () => {},
        activeEditContext: () => null,
        refreshSelectionGeometry: async () => {},
      }),
  });
}

describe("the object tree: a row's actions from the keyboard", () => {
  test("DL-22.13 — reach Headline by keyboard, edit it and return to its row; delete it and Introduction takes the focus", async () => {
    covers("panel:paged.tree", "command:paged.object.delete");
    const h = await mountPanel(TreePanel, {
      id: "paged.tree",
      scene: richScene,
    });
    registerDelete(h);
    const intro = await namedFrame(h, "Introduction", "Story continues");
    const headline = await namedFrame(h, "Headline", "The shape of paper");
    const headlineKey = key(headline.id);
    const introKey = key(intro.id);
    await until(
      h,
      () =>
        computeAccessibleName(row(h, headlineKey) ?? h.root).includes(
          "The shape of paper",
        ),
      "Headline's row read",
    );

    // Words, never raw ids: what it is, its name, what it holds, its page.
    const name = computeAccessibleName(row(h, headlineKey)!);
    expect(name).toMatch(/^Text frame Headline The shape of paper ?, page 1/);
    expect(name).not.toContain(String((headline.id as { id?: unknown }).id));

    // The keyboard reaches it: the spread, then its front item.
    tree(h).focus();
    await press(h, "Home");
    await press(h, "ArrowDown");
    expect(activeKey(h)).toBe(headlineKey);

    // F2 puts the caret in its text; leaving the text comes back to the
    // same row, the frame selected and the tree focused.
    const from = h.mark();
    await press(h, "F2");
    const caret = h.sent("setSelection", from).at(-1) as unknown as {
      payload: { selection: { storyId: string } | null };
    };
    expect(caret.payload.selection?.storyId).toBe(headline.storyId);
    await h.leaveText();
    await until(
      h,
      () => h.root.ownerDocument.activeElement === tree(h),
      "the focus back on the tree",
    );
    expect(activeKey(h)).toBe(headlineKey);
    expect(row(h, headlineKey)!.getAttribute("aria-selected")).toBe("true");

    // Shift+F10 opens the row's menu: its actions, in words.
    await press(h, "F10", { shiftKey: true });
    const menu = h.root.querySelector<HTMLElement>("[data-row-menu]")!;
    expect(menu.getAttribute("aria-label")).toContain("Headline");
    expect(
      [...menu.querySelectorAll("[data-row-menu-item]")].map(
        (i) => i.firstChild?.textContent,
      ),
    ).toEqual(["Edit text", "Show parent", "Locate on page", "Delete"]);
    await press(h, "Escape");
    await until(
      h,
      () => h.root.querySelector("[data-row-menu]") === null,
      "the menu closed",
    );
    expect(h.root.ownerDocument.activeElement).toBe(tree(h));

    // Delete removes it, and the row that takes its place, Introduction,
    // is the active one, with the focus on the tree.
    await press(h, "Delete");
    await until(h, () => row(h, headlineKey) === null, "Headline's row gone");
    const items = (await h.client.sceneTree())
      .flatMap((s) => s.children ?? [])
      .flatMap((p) => p.children ?? []);
    expect(items.some((n) => n.id && key(n.id) === headlineKey)).toBe(false);
    expect(activeKey(h)).toBe(introKey);
    expect(h.root.ownerDocument.activeElement).toBe(tree(h));
  });
});
