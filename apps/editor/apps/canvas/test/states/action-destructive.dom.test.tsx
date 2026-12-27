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

// The Destructive state (Direct Layout §32) over the real engine, in a
// collection panel (Layers, on the kit's confirmation) and a dialog
// (Delete pages): the confirmation names what goes and how many, says
// that Undo brings it back, starts on the safe choice, and asks again
// for the target's identity and count when the delete is confirmed. A
// change in between refuses the delete with words and sends nothing;
// Cancel returns the focus; asked again, it deletes exactly what it
// named, in one undo step.

import { fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import type { ElementId, Mutation, SceneTreeNode } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import { PagesPanel } from "../../src/panels/pages/module/panels";
import { LayersPanel } from "../../src/panels/structure/layers-panel";
import { richScene, withoutLayers } from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";
import { choosePanelMenu } from "../panels/support/panel-menu";
import { addr, text } from "../panels/support/frames";
import { routeShellEvents, withViewport } from "../panels/support/structure";

afterEach(unmountAll);

type AnyH = PanelHarness<unknown>;

const layers = async (h: AnyH) =>
  (await h.client.collection("layers")) as Array<{
    selfId: string;
    name: string;
  }>;

/** A layer row's "…" menu button. */
const rowMenu = (h: AnyH, id: string) =>
  h.root.querySelector<HTMLButtonElement>(
    `[data-row-menu-button="layer:${CSS.escape(id)}"]`,
  )!;

/** A row's action from its "…" menu, by its label ("Delete"). */
async function rowAction(h: AnyH, id: string, label: string) {
  await h.click(rowMenu(h, id));
  return [
    ...h.root.querySelectorAll<HTMLButtonElement>("[data-row-menu-item]"),
  ].find((b) => b.textContent?.startsWith(label))!;
}

const putOn = (h: AnyH, el: ElementId, layerId: string) =>
  h.mutate({
    op: "setElementProperty",
    args: { elementId: el, path: "itemLayer", value: text(layerId) },
  } as Mutation);

async function sceneIds(h: AnyH): Promise<string[]> {
  const out: string[] = [];
  const walk = (nodes: readonly SceneTreeNode[]) => {
    for (const n of nodes) {
      if (n.id) out.push(addr(n.id));
      if (n.children) walk(n.children);
    }
  };
  walk(await h.client.sceneTree());
  return out;
}

/** The row the focus is on, or null when the focus is not on the panel's
 *  tree: the tree is the panel's one tab stop and names its current row
 *  (`aria-activedescendant`). The row is null when the tree names one that
 *  is not there. */
function focusedRow(h: AnyH): string | null {
  const at = document.activeElement;
  if (!at || at !== h.root.querySelector("[data-layer-tree]")) return null;
  const row = document.getElementById(
    at.getAttribute("aria-activedescendant") ?? "",
  );
  return (
    row?.getAttribute("data-layer-tree-row") ??
    row
      ?.querySelector("[data-layer-tree-row]")
      ?.getAttribute("data-layer-tree-row") ??
    null
  );
}

/** Settle until `probe` holds (an answer that takes a round trip). */
async function until(h: AnyH, probe: () => boolean) {
  for (let i = 0; i < 100 && !probe(); i++) await h.settle();
}

describe("Destructive: a collection panel", () => {
  test("DL-S-destructive — Delete layer Artwork names it and its 2 objects and that Undo brings them back, starts on Cancel, refuses when a third object arrived meanwhile, and asked again deletes exactly it in one undo step", async () => {
    covers("panel:paged.layers", "command:paged.layers.remove");
    const h = await mountPanel(LayersPanel, {
      id: "paged.layers",
      scene: withoutLayers(richScene),
    });
    const id = h.scene.layer;
    await putOn(h, h.scene.rect, id);
    await putOn(h, h.scene.oval, id);
    const del = await rowAction(h, id, "Delete");
    const from = h.mark();
    await h.click(del);

    // Enter: the affected entities and their count, and how to undo.
    const ask = () =>
      h.root.querySelector<HTMLElement>("[data-layer-remove-confirm]");
    await until(h, () => ask() !== null);
    expect(ask()!.getAttribute("data-layer-remove-confirm")).toBe(id);
    const dialog = ask()!.querySelector<HTMLElement>('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain(
      "Delete “Artwork” and the 2 objects on it? Undo brings them back.",
    );
    const cancel = dialog.querySelector<HTMLButtonElement>(
      "[data-confirm-cancel]",
    )!;
    const go = dialog.querySelector<HTMLButtonElement>(
      "[data-confirm-action]",
    )!;
    // The safe action holds the focus first; Tab keeps to the two.
    expect(document.activeElement).toBe(cancel);
    await h.user.tab();
    expect(document.activeElement).toBe(go);
    await h.user.tab();
    expect(document.activeElement).toBe(cancel);
    expect(h.mutations(from)).toEqual([]);

    // Another route puts a third object on the layer meanwhile.
    await putOn(h, h.scene.textFrame, id);
    await h.settle();
    const meanwhile = h.mark();
    await h.click(go);
    const refusal = () =>
      ask()?.querySelector("[data-confirm-refusal]")?.textContent ?? null;
    await until(h, () => refusal() !== null);
    expect(refusal()).toBe(
      "“Artwork” now holds 3 objects. Nothing was deleted: ask again to delete them.",
    );
    expect(h.mutations(meanwhile)).toEqual([]);
    expect((await layers(h)).map((l) => l.selfId)).toContain(id);
    expect(await sceneIds(h)).toContain(addr(h.scene.rect));

    // Recover: Cancel closes it and returns the focus to what asked: the
    // tree, on the layer's row (its menu is gone with its Delete item).
    await h.click(ask()!.querySelector("[data-confirm-cancel]")!);
    expect(ask()).toBeNull();
    expect(focusedRow(h)).toBe(`layer:${id}`);
    expect(
      h
        .mutations(from)
        .filter((m) => (m as { op: string }).op !== "setElementProperty"),
    ).toEqual([]);

    // Asked again, it names the three, and deletes exactly the layer.
    await h.click(await rowAction(h, id, "Delete"));
    await until(h, () => ask() !== null);
    expect(ask()!.textContent).toContain(
      "Delete “Artwork” and the 3 objects on it? Undo brings them back.",
    );
    const before3 = (await h.client.undoLog()).undoLen;
    const confirmed = h.mark();
    await h.click(ask()!.querySelector("[data-confirm-action]")!);
    await until(h, () => ask() === null);
    await h.settle();
    expect(h.mutations(confirmed)).toEqual([
      { op: "layerRemove", args: { layerId: id } },
    ] as never);
    expect(await layers(h)).toEqual([]);
    expect((await h.client.undoLog()).undoLen).toBe(before3 + 1);
    // Return: one undo brings the layer and its objects back.
    await h.act(() => h.client.undo());
    expect((await layers(h)).map((l) => l.name)).toEqual(["Artwork"]);
    const back = await sceneIds(h);
    for (const el of [h.scene.rect, h.scene.oval, h.scene.textFrame])
      expect(back).toContain(addr(el));
  }, 120_000);

  test("the layer goes by another route while the question is open: nothing is deleted, and it says so", async () => {
    const h = await mountPanel(LayersPanel, {
      id: "paged.layers",
      scene: withoutLayers(richScene),
    });
    const id = h.scene.layer;
    await putOn(h, h.scene.rect, id);
    await h.click(await rowAction(h, id, "Delete"));
    const ask = () =>
      h.root.querySelector<HTMLElement>("[data-layer-remove-confirm]");
    await until(h, () => ask() !== null);
    await h.mutate({
      op: "layerRemove",
      args: { layerId: id },
    } as Mutation);
    await h.settle();
    const from = h.mark();
    await h.click(ask()!.querySelector("[data-confirm-action]")!);
    await until(
      h,
      () => ask()?.querySelector("[data-confirm-refusal]") != null,
    );
    expect(ask()!.querySelector("[data-confirm-refusal]")!.textContent).toBe(
      "“Artwork” is no longer in the document. Nothing was deleted.",
    );
    expect(h.mutations(from)).toEqual([]);
  }, 120_000);
});

describe("Destructive: a dialog", () => {
  test("DL-S-destructive — Delete pages 3–4 names them, their count and Undo, starts on Cancel; page 4 deleted meanwhile refuses the delete; asked again for page 3 it deletes exactly it in one undo step", async () => {
    covers("panel:paged.pages");
    const h = await mountPanel(PagesPanel, {
      id: "paged.pages",
      document: "blank",
    });
    routeShellEvents(h);
    for (let i = 0; i < 3; i++) {
      const ids = h.paged.document.handle!.pageIds;
      await h.mutate({
        op: "insertPage",
        args: { afterPageId: ids[ids.length - 1]!, masterId: null },
      } as never);
      await h.settle();
    }
    await withViewport(h, [800, 600]);
    const ids = () => h.paged.document.handle!.pageIds.map(String);
    const tile = (page: number) =>
      h.root.querySelector<HTMLButtonElement>(
        `button[data-page-tile="${ids()[page - 1]}"]`,
      )!;
    const dialog = () =>
      document.querySelector<HTMLElement>("[data-delete-pages]");
    const inDialog = (sel: string) =>
      dialog()?.querySelector<HTMLButtonElement>(sel) ?? null;

    await h.click(tile(3));
    await h.act(() => {
      fireEvent.click(tile(4), { shiftKey: true });
    });
    await h.settle();
    const pinned = [ids()[2]!, ids()[3]!];
    await choosePanelMenu(h, "[data-pages-delete]");
    expect(dialog()?.getAttribute("data-delete-pages")).toBe(pinned.join(" "));
    expect(dialog()!.textContent).toContain("Delete pages 3–4?");
    expect(dialog()!.textContent).toContain(
      "The 2 pages and everything on them are removed. Undo restores them in one step.",
    );
    expect(document.activeElement).toBe(inDialog("[data-delete-pages-cancel]"));

    // Page 4 goes by another route: the delete is refused.
    await h.mutate({
      op: "deletePage",
      args: { pageId: pinned[1] },
    } as never);
    await h.settle();
    const from = h.mark();
    await h.act(() => {
      inDialog("[data-delete-pages-confirm]")!.click();
    });
    for (let i = 0; i < 20; i++) {
      if (dialog()?.querySelector("[data-delete-pages-note]")) break;
      await h.settle();
    }
    expect(
      dialog()?.querySelector("[data-delete-pages-note]")?.textContent,
    ).toBe("The pages changed since this was opened. Nothing was deleted.");
    expect(h.mutations(from)).toEqual([]);
    expect(ids()).toHaveLength(3);
    await h.click(inDialog("[data-delete-pages-cancel]")!);
    expect(dialog()).toBeNull();

    // Asked again for page 3 alone: exactly it goes, in one undo step.
    const undo = (await h.client.undoLog()).undoLen;
    await h.click(tile(3));
    await choosePanelMenu(h, "[data-pages-delete]");
    expect(dialog()!.textContent).toContain("Delete page 3?");
    const again = h.mark();
    await h.act(() => {
      inDialog("[data-delete-pages-confirm]")!.click();
    });
    for (let i = 0; i < 20 && dialog(); i++) await h.settle();
    expect(dialog()).toBeNull();
    expect(h.mutations(again)).toEqual([
      {
        op: "batch",
        args: { ops: [{ op: "deletePage", args: { pageId: pinned[0] } }] },
      },
    ] as never);
    expect((await h.client.undoLog()).undoLen).toBe(undo + 1);
    await h.act(() => h.client.undo());
    expect(ids()).toContain(pinned[0]);
  }, 120_000);
});
