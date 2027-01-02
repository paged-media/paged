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

// Engine ADR 1011 — the Artboards panel (paged.artboards) over the real
// engine: one row per board with its default name and size; a click
// selects the board (the Artboard tool's selection); Artboard options
// rename it, set a size preset and swap its orientation; Rearrange all
// is one batch (one undo step), previewed on the board map first (Direct
// Layout 18.04). Export is the dialog's (export-artboards.dom.test.tsx).

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { artboardSelectionOf } from "@paged-media/tools";
import {
  pageSpan,
  scopeOf,
  setToolWork,
  type ShellRegistries,
} from "@paged-media/shell";
import { fireEvent } from "@testing-library/react";

import {
  buildArtboardCommands,
  PAGED_ARTBOARD_EXPORT,
} from "../../src/commands/artboards";
import { permissionDenials } from "../../src/embed/permissions";
import { ArtboardsPanel } from "../../src/panels/pages/artboards-panel";
import { PagesArtboardsPanel } from "../../src/panels/pages/module/panels";
import { pagesScene } from "./support/pages-module";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import {
  routeShellEvents,
  rows,
  structureIdml,
  STRUCTURE,
} from "./support/structure";

afterEach(unmountAll);

const withCommands = (registries: ShellRegistries) => {
  for (const command of buildArtboardCommands())
    registries.commands.register(command);
};

const mount = async () => {
  const h = await mountPanel(ArtboardsPanel, {
    id: "paged.artboards",
    registries: withCommands,
    document: structureIdml(),
  });
  routeShellEvents(h);
  return h;
};

const row = (root: Element, key: string) =>
  root.querySelector<HTMLElement>(`[data-list-row="${key}"]`)!;

const tool = (root: Element, id: string) =>
  root.querySelector<HTMLButtonElement>(`[data-toolbar-btn="${id}"]`)!;

type Page = {
  selfId: string;
  sizePt: [number, number];
  canvasOriginPt?: [number, number];
};
const pages = async (h: PanelHarness<unknown>) =>
  (await h.client.collection("pages")) as Page[];

describe("Artboards panel", () => {
  test("lists every board with its default name and size", async () => {
    covers("panel:paged.artboards");
    const h = await mount();
    expect(rows(h.root).map((r) => [r.key, r.primary, r.secondary])).toEqual([
      [STRUCTURE.page1, "Artboard 1", "Page 1 · 612 × 792 pt · Portrait"],
      [STRUCTURE.page2, "Artboard 2", "Page 2 · 612 × 792 pt · Portrait"],
    ]);
    expect(h.root.querySelector("[data-artboard-options]")).toBeNull();
  });

  test("a row selects its board for the tool too, and shows its options", async () => {
    covers("panel:paged.artboards");
    const h = await mount();
    await h.click(row(h.root, STRUCTURE.page2));
    expect(artboardSelectionOf(h.client).get()).toBe(STRUCTURE.page2);
    expect(
      h.root
        .querySelector("[data-artboard-options]")
        ?.getAttribute("data-artboard-options"),
    ).toBe(STRUCTURE.page2);
  });

  test("renaming writes the page's artboard metadata; the row shows the name", async () => {
    covers("panel:paged.artboards");
    const h = await mount();
    await h.click(row(h.root, STRUCTURE.page1));
    const input = h.root.querySelector<HTMLInputElement>(
      "[data-artboard-name]",
    )!;
    const from = h.mark();
    await h.user.click(input);
    await h.user.keyboard("Cover{Enter}");
    await h.settle();
    expect(h.mutations(from)).toEqual([
      {
        op: "nameArtboard",
        args: { page: STRUCTURE.page1, name: "Cover" },
      },
    ] as never);
    expect(rows(h.root)[0].primary).toBe("Cover");
  });

  test("a size preset resizes the board; Landscape swaps it; each one undo step", async () => {
    covers("panel:paged.artboards");
    const h = await mount();
    await h.click(row(h.root, STRUCTURE.page1));
    const select = h.root.querySelector<HTMLSelectElement>(
      "[data-artboard-preset] select, select[data-artboard-preset]",
    )!;
    const from = h.mark();
    await h.user.selectOptions(select, "a4");
    await h.settle();
    expect(h.mutations(from)).toEqual([
      {
        op: "resizeArtboard",
        args: { page: STRUCTURE.page1, rect: [0, 0, 595.2756, 841.8898] },
      },
    ] as never);
    expect((await pages(h))[0].sizePt.map(Math.round)).toEqual([595, 842]);
    await h.click(
      h.root.querySelector<HTMLElement>(
        '[data-artboard-orientation="landscape"]',
      )!,
    );
    expect((await pages(h))[0].sizePt.map(Math.round)).toEqual([842, 595]);
    await h.act(() => h.client.undo());
    expect((await pages(h))[0].sizePt.map(Math.round)).toEqual([595, 842]);
  });

  test("Rearrange all places every board in a grid; one undo puts them back", async () => {
    covers("panel:paged.artboards");
    const h = await mount();
    const before = (await pages(h)).map((p) => p.canvasOriginPt);
    const from = h.mark();
    await h.click(
      h.root.querySelector<HTMLElement>("[data-artboard-rearrange-apply]")!,
    );
    expect(h.mutations(from)).toEqual([
      { op: "arrangeArtboards", args: { columns: 3, spacing: 72 } },
    ]);
    expect((await pages(h)).map((p) => p.canvasOriginPt)).toEqual([
      [0, 0],
      [684, 0],
    ]);
    await h.act(() => h.client.undo());
    expect((await pages(h)).map((p) => p.canvasOriginPt)).toEqual(before);
  });

  test("New puts a board after the selected one and shows it; the arrows change the order and move none", async () => {
    covers("command:paged.artboard.add");
    covers("command:paged.artboard.moveEarlier");
    covers("command:paged.artboard.moveLater");
    const h = await mount();
    await h.click(
      h.root.querySelector<HTMLElement>("[data-artboard-rearrange-apply]")!,
    );
    await h.click(row(h.root, STRUCTURE.page1));
    const from = h.mark();
    const press = async (id: string) => {
      await h.click(tool(h.root, id));
      await h.settle();
    };
    await press("artboard-new");
    expect(h.mutations(from)).toEqual([
      { op: "addArtboard", args: { after: STRUCTURE.page1 } },
    ] as never);
    const made = (await pages(h)).map((p) => p.selfId)[1]!;
    expect([STRUCTURE.page1, STRUCTURE.page2]).not.toContain(made);
    expect(artboardSelectionOf(h.client).get()).toBe(made);

    const places = async () =>
      Object.fromEntries(
        (await pages(h)).map((p) => [p.selfId, p.canvasOriginPt]),
      );
    const order = async () => (await pages(h)).map((p) => p.selfId);
    const before = await places();
    await press("artboard-later");
    expect(await order()).toEqual([STRUCTURE.page1, STRUCTURE.page2, made]);
    expect(await places()).toEqual(before);
    await press("artboard-earlier");
    await press("artboard-earlier");
    expect(await order()).toEqual([made, STRUCTURE.page1, STRUCTURE.page2]);
    expect(await places()).toEqual(before);
    // The first has nowhere earlier to go.
    expect(tool(h.root, "artboard-earlier").disabled).toBe(true);
  });

  test("New with no board selected comes last, whichever is in view", async () => {
    covers("command:paged.artboard.add");
    const h = await mount();
    const from = h.mark();
    await h.click(tool(h.root, "artboard-new"));
    await h.settle();
    expect(h.mutations(from)).toEqual([
      { op: "addArtboard", args: { after: STRUCTURE.page2 } },
    ] as never);
  });

  test("Export is the command: a path still being drawn goes in first, and a host that withholds export has no button", async () => {
    covers("command:paged.artboard.export");
    const h = await mount();
    const button = () =>
      h.root.querySelector<HTMLButtonElement>("[data-artboard-export]");
    let drawing = true;
    const done = setToolWork(scopeOf(h.paged), {
      busy: () => drawing,
      finish: async () => void (drawing = false),
    });
    await h.click(button()!);
    await h.settle();
    expect(drawing).toBe(false);
    done();

    const { denials } = permissionDenials({ export: false });
    await h.act(async () => h.registries.features.deny?.(denials));
    expect(h.registries.commands.offered?.(PAGED_ARTBOARD_EXPORT)).toBe(false);
    expect(button()).toBeNull();
  });

  test("Duplicate and Delete act on the selected board; the last one stays", async () => {
    covers("command:paged.artboard.duplicate");
    covers("command:paged.artboard.delete");
    const h = await mount();
    await h.click(row(h.root, STRUCTURE.page2));
    await h.click(tool(h.root, "artboard-duplicate"));
    await h.settle();
    expect(await pages(h)).toHaveLength(3);
    for (let left = 2; left > 0; left--) {
      await h.click(row(h.root, (await pages(h))[0]!.selfId));
      await h.click(tool(h.root, "artboard-delete"));
      await h.settle();
      expect(await pages(h)).toHaveLength(left);
    }
    await h.click(row(h.root, (await pages(h))[0]!.selfId));
    expect(tool(h.root, "artboard-delete").disabled).toBe(true);
  });
});

const withPagesPanel = (registries: ShellRegistries) =>
  void registries.panels.register({
    id: "paged.pages",
    title: "Pages",
    component: () => null,
  });

test("where the editor has no Pages panel, the artboards stand alone", async () => {
  const mounted = (pages: boolean) =>
    mountPanel(PagesArtboardsPanel, {
      id: "paged.artboards",
      scene: pagesScene(2),
      ...(pages && { registries: withPagesPanel }),
    });
  const alone = await mounted(false);
  expect(rows(alone.root)).toHaveLength(2);
  expect(alone.root.querySelector("[data-pages-view]")).toBeNull();
  await unmountAll();
  const beside = await mounted(true);
  expect(beside.root.querySelector("[data-pages-view]")).not.toBeNull();
});

describe("Pages → Artboards: the map and the rearrange preview (18.04)", () => {
  test("DL-18.04 — two columns with a wide insert, previewed; artwork toggled, then Cancel: coordinates, page order and export ranges are the original's", async () => {
    covers("panel:paged.artboards");
    const h = (await mountPanel(PagesArtboardsPanel, {
      id: "paged.artboards",
      registries: withPagesPanel,
      scene: pagesScene(4, async (all, mutate) => {
        // Page 3 is a wide insert; page 2 holds a frame.
        await mutate({
          op: "resizePage",
          args: { pageId: all[2]!.selfId, bounds: [0, 0, 792, 1224] },
        });
        await mutate({
          op: "insertTextFrame",
          args: { pageId: all[1]!.selfId, bounds: [72, 72, 200, 300] },
        });
      }),
    })) as PanelHarness<{ pageIds: string[] }>;
    routeShellEvents(h);
    const ids = h.scene.pageIds;
    const before = await pages(h);
    const frame = (
      (await h.client.collection("spreads")) as Array<{
        members?: Array<{
          id: { kind: string; id: string };
          pageId?: string | null;
        }>;
      }>
    )
      .flatMap((sp) => sp.members ?? [])
      .find((m) => m.pageId === ids[1])!.id;
    const geometry = async () =>
      JSON.stringify(await h.client.elementGeometry([frame as never]));
    const geometryBefore = await geometry();
    const labels = before.map((p) => ({
      label: (p as { name?: string }).name ?? null,
    }));
    const span = pageSpan(
      { pageScope: "range", pageFrom: "2", pageTo: "3" },
      4,
      0,
      labels,
    );
    // Each board says its page and size.
    expect(rows(h.root).map((r) => r.secondary)).toEqual([
      "Page 1 · 612 × 792 pt · Portrait",
      "Page 2 · 612 × 792 pt · Portrait",
      "Page 3 · 1224 × 792 pt · Landscape",
      "Page 4 · 612 × 792 pt · Portrait",
    ]);
    expect(h.root.querySelectorAll("[data-map-board]")).toHaveLength(4);
    const from = h.mark();

    // Two columns: the preview, nothing written.
    const columns = h.root.querySelector<HTMLInputElement>(
      "[data-artboard-columns] input",
    )!;
    await h.act(() => {
      fireEvent.change(columns, { target: { value: "2" } });
      fireEvent.keyDown(columns, { key: "Enter" });
      fireEvent.blur(columns);
    });
    await h.settle();
    const at = () =>
      [...h.root.querySelectorAll("[data-preview-board]")].map((g) => [
        g.getAttribute("data-preview-board"),
        g.getAttribute("data-at"),
      ]);
    // The wide insert widens its column: page 2 sits past 1224 + 72.
    expect(at()).toEqual([
      [ids[0], "0,0"],
      [ids[1], "1296,0"],
      [ids[2], "0,864"],
      [ids[3], "1296,864"],
    ]);
    expect(
      h.root.querySelector("[data-artboard-preview-note]")?.textContent,
    ).toBe("Preview: nothing moves until Rearrange.");
    // Artwork stays put when it does not move with its board; the engine
    // cannot apply that, and says so.
    await h.click(
      h.root.querySelector<HTMLInputElement>("[data-artboard-move-artwork]")!,
    );
    expect(h.root.querySelectorAll("[data-map-artwork]")).toHaveLength(4);
    expect(
      h.root.querySelector("[data-artboard-artwork-note]")?.textContent,
    ).toBe(
      "Not available: a board's artwork is placed relative to the board, so it always moves with it.",
    );
    expect(
      h.root.querySelector<HTMLButtonElement>(
        "[data-artboard-rearrange-apply]",
      )!.disabled,
    ).toBe(true);
    await h.click(
      h.root.querySelector<HTMLInputElement>("[data-artboard-move-artwork]")!,
    );
    expect(h.root.querySelectorAll("[data-map-artwork]")).toHaveLength(0);

    // Cancel: the preview goes, and nothing about the document changed.
    await h.click(
      h.root.querySelector<HTMLButtonElement>(
        "[data-artboard-rearrange-cancel]",
      )!,
    );
    expect(h.root.querySelectorAll("[data-preview-board]")).toHaveLength(0);
    await h.settle();
    expect(h.mutations(from)).toEqual([]);
    const after = await pages(h);
    expect(after.map((p) => p.selfId)).toEqual(before.map((p) => p.selfId));
    expect(after.map((p) => p.canvasOriginPt)).toEqual(
      before.map((p) => p.canvasOriginPt),
    );
    expect(await geometry()).toBe(geometryBefore);
    expect(
      pageSpan(
        { pageScope: "range", pageFrom: "2", pageTo: "3" },
        4,
        0,
        after.map((p) => ({ label: (p as { name?: string }).name ?? null })),
      ),
    ).toEqual(span);
  });
});
