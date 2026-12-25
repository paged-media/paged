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

// Pages → Masters over the real engine (Direct Layout 18.13, 18.12): a
// master's usage and the pages it marks, Apply with a range and its
// exceptions by page, local overrides that survive; the Definition's one
// name field, its exact dependents, and Replace and delete as one undo
// step.

import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import {
  MasterDefinitionPanel,
  MastersPanel,
  PagesPanel,
} from "../../src/panels/pages/module/panels";

/** The Masters beside the page map, as the left dock's group shows them. */
function MastersBesidePages() {
  return (
    <>
      <MastersPanel />
      <PagesPanel />
    </>
  );
}
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { bare, pagesOf, pagesScene } from "./support/pages-module";

afterEach(unmountAll);

type H = PanelHarness<{ pageIds: string[] }>;

interface MasterRow {
  selfId: string;
  label: string;
  pages?: Array<{ selfId: string; appliedMaster?: string | null }>;
  items?: Array<{ id: { kind: string; id: string } }>;
}

const need = <T extends Element = HTMLElement>(h: H, sel: string): T => {
  const el = h.root.querySelector<T>(sel);
  if (!el) throw new Error(`no ${sel}`);
  return el;
};

async function mastersOf(client: { collection(n: string): Promise<unknown> }) {
  return (await client.collection("masterPages")) as MasterRow[];
}

/** A text frame on master `id`'s first page; its item id. */
async function masterItem(
  client: { collection(n: string): Promise<unknown> },
  mutate: (m: unknown) => Promise<unknown>,
  id: string,
): Promise<string> {
  const master = (await mastersOf(client)).find((m) => m.selfId === id)!;
  await mutate({
    op: "onMaster",
    args: {
      master: id,
      mutation: {
        op: "insertTextFrame",
        args: { pageId: master.pages![0]!.selfId, bounds: [36, 36, 120, 300] },
      },
    },
  });
  const after = (await mastersOf(client)).find((m) => m.selfId === id)!;
  return after.items![after.items!.length - 1]!.id.id;
}

/** pageId → how many page items sit on it. */
async function itemsByPage(h: H): Promise<Map<string, number>> {
  const spreads = (await h.client.collection("spreads")) as Array<{
    members?: Array<{ pageId?: string | null }>;
  }>;
  const out = new Map<string, number>();
  for (const s of spreads)
    for (const m of s.members ?? [])
      if (m.pageId) out.set(m.pageId, (out.get(m.pageId) ?? 0) + 1);
  return out;
}

async function type(h: H, sel: string, value: string) {
  await h.act(() => {
    fireEvent.change(need(h, sel), { target: { value } });
  });
  await h.settle();
}

describe("Pages → Masters: usage and Apply (18.13)", () => {
  test("DL-18.13 — the cover and pages 6–9 for B: the four-page scope leaves page 1 on C, and every override on 6–9 survives", async () => {
    covers("panel:paged.master-pages");
    let overridden: string[] = [];
    const h = (await mountPanel(MastersBesidePages, {
      id: "paged.master-pages",
      scene: async (ctx) => {
        const base = pagesScene(10, async (pages, mutate) => {
          // B, the body master; C, the cover's, at the cover's own size.
          await mutate({
            op: "createMaster",
            args: { master: "uB", name: "B-Body", widthPt: 612, heightPt: 792 },
          });
          await mutate({
            op: "createMaster",
            args: {
              master: "uC",
              name: "C-Cover",
              widthPt: 612,
              heightPt: 864,
            },
          });
          await mutate({
            op: "resizePage",
            args: { pageId: pages[0]!.selfId, bounds: [0, 0, 864, 612] },
          });
          await mutate({
            op: "applyMasterToPage",
            args: { page: pages[0]!.selfId, master: "uC" },
          });
          // Pages 6–9 hold local copies of A's frame.
          const item = await masterItem(ctx.client, mutate, "um");
          for (const p of pages.slice(5, 9))
            await mutate({
              op: "overrideMasterItems",
              args: { page: p.selfId, items: [item] },
            });
          overridden = pages.slice(5, 9).map((p) => p.selfId);
        });
        return base(ctx);
      },
    })) as H;
    const before = await pagesOf(h);
    const overridesBefore = before.slice(5, 9).map((p) => p.overrideList);
    expect(overridesBefore.every((l) => (l ?? []).length === 1)).toBe(true);

    // Usage, kept apart from the range proposed.
    expect(need(h, '[data-master-usage="uC"]').textContent).toBe(
      "Used on 1 of 10 pages",
    );
    expect(need(h, '[data-master-usage="uB"]').textContent).toBe("Not used");

    // Selecting C marks its use in the page map (Thumbnails).
    await h.click(need(h, '[data-master-row="uC"]'));
    const marked = () =>
      [...h.root.querySelectorAll("[data-page-tile][data-master-use]")].map(
        (t) => t.getAttribute("data-page-tile"),
      );
    expect(marked()).toEqual([before[0]!.selfId]);

    // B, for the cover and 6–9.
    await h.click(need(h, '[data-master-row="uB"]'));
    expect(marked()).toEqual([]);
    expect(need(h, "[data-master-current-use]").textContent).toBe(
      "No page uses B · Body.",
    );
    await type(h, "[data-apply-range]", "1, 6–9");
    const exceptions = [...h.root.querySelectorAll("[data-apply-exception]")];
    expect(
      exceptions.map((e) => [
        e.getAttribute("data-apply-exception"),
        e.getAttribute("data-why"),
      ]),
    ).toEqual([[before[0]!.selfId, "size"]]);
    expect(exceptions[0]!.textContent).toContain(
      "Page 1 is 612 × 864 pt; B · Body is not. It keeps C · Cover.",
    );
    expect(need(h, "[data-apply-overrides-kept]").textContent).toBe(
      "4 local overrides stay on 6–9.",
    );
    // A new master always keeps them; no choice is offered that cannot work.
    expect(need(h, '[data-policy="keep"]').textContent).toBe(
      "Local overrides stay on their pages.",
    );
    expect(h.root.querySelector('[data-policy="remove"]')).toBeNull();
    const applyButton = need<HTMLButtonElement>(h, '[data-apply-master="uB"]');
    expect(applyButton.textContent).toBe("Apply to 4 pages");

    const undo = (await h.client.undoLog()).undoLen;
    const from = h.mark();
    await h.click(applyButton);
    await h.settle();
    expect(h.mutations(from)).toEqual([
      {
        op: "batch",
        args: {
          ops: overridden.map((page) => ({
            op: "applyMasterToPage",
            args: { page, master: "uB" },
          })),
        },
      },
    ] as never);
    expect((await h.client.undoLog()).undoLen).toBe(undo + 1);
    const after = await pagesOf(h);
    expect(bare(after[0]!.appliedMaster)).toBe("uC");
    expect(after.slice(5, 9).map((p) => bare(p.appliedMaster))).toEqual([
      "uB",
      "uB",
      "uB",
      "uB",
    ]);
    expect(after.slice(5, 9).map((p) => p.overrideList)).toEqual(
      overridesBefore,
    );
    expect(need(h, '[data-master-usage="uB"]').textContent).toBe(
      "Used on 4 of 10 pages",
    );
  });
});

describe("Masters → Definition (18.12)", () => {
  async function twelveOnB() {
    const h = (await mountPanel(MasterDefinitionPanel, {
      id: "paged.master-options",
      scene: async (ctx) =>
        pagesScene(14, async (pages, mutate) => {
          await mutate({
            op: "createMaster",
            args: { master: "uB", name: "B-Body", widthPt: 612, heightPt: 792 },
          });
          // D is based on B.
          await mutate({
            op: "createMaster",
            args: {
              master: "uD",
              name: "D-Detail",
              widthPt: 612,
              heightPt: 792,
            },
          });
          const d = (await mastersOf(ctx.client)).find(
            (m) => m.selfId === "uD",
          )!;
          await mutate({
            op: "applyMasterToPage",
            args: { page: d.pages![0]!.selfId, master: "uB" },
          });
          for (const p of pages.slice(2))
            await mutate({
              op: "applyMasterToPage",
              args: { page: p.selfId, master: "uB" },
            });
          const item = await masterItem(ctx.client, mutate, "uB");
          for (const p of pages.slice(2, 6))
            await mutate({
              op: "overrideMasterItems",
              args: { page: p.selfId, items: [item] },
            });
        })(ctx),
    })) as H;
    await h.click(need(h, '[data-master-row="uB"]'));
    return h;
  }

  test("DL-18.12 — Replace B with A on 12 pages, keeping four overrides: one undo restores B, its assignments and the four local edits", async () => {
    covers("panel:paged.master-options", "panel:paged.master-pages");
    const h = await twelveOnB();
    const before = await pagesOf(h);
    const itemsBefore = await itemsByPage(h);
    // The four local copies are page items of pages 3–6.
    expect(before.slice(2, 6).map((p) => itemsBefore.get(p.selfId))).toEqual([
      1, 1, 1, 1,
    ]);
    expect(before.filter((p) => bare(p.appliedMaster) === "uB")).toHaveLength(
      12,
    );
    const details = need(h, '[data-master-details="uB"]');
    expect(need(h, "[data-master-assigned]").textContent).toBe("3–14");
    expect(need(h, "[data-master-overrides]").textContent).toBe("4 on 3–6");
    expect(need(h, "[data-master-derived]").textContent).toBe("D · Detail");
    expect(need(h, "[data-master-dependents]").textContent).toBe(
      "12 pages and 1 derived master depend on B · Body.",
    );
    // Nothing is removed before a replacement is chosen and previewed.
    const remove = need<HTMLButtonElement>(h, '[data-master-delete="uB"]');
    expect(remove.disabled).toBe(true);
    await h.act(() => {
      fireEvent.change(need(h, "[data-master-replacement]"), {
        target: { value: "um" },
      });
    });
    expect(need(h, "[data-master-replace-preview]").textContent).toBe(
      "12 pages move to A; 4 local overrides stay as page items.",
    );
    expect(remove.disabled).toBe(false);
    expect(remove.textContent).toBe("Replace and delete B · Body");
    expect(details).toBeTruthy();

    const undo = (await h.client.undoLog()).undoLen;
    await h.click(remove);
    await h.settle();
    expect((await h.client.undoLog()).undoLen).toBe(undo + 1);
    expect((await mastersOf(h.client)).map((m) => m.selfId)).not.toContain(
      "uB",
    );
    const replaced = await pagesOf(h);
    expect(replaced.filter((p) => bare(p.appliedMaster) === "um")).toHaveLength(
      14,
    );
    const d = (await mastersOf(h.client)).find((m) => m.selfId === "uD")!;
    expect(bare(d.pages![0]!.appliedMaster)).toBe("um");
    // The local edits stayed on their pages as page items.
    expect(await itemsByPage(h)).toEqual(itemsBefore);

    // One undo: B, its twelve pages and the four local edits.
    await h.act(() => h.client.undo());
    await h.settle();
    expect((await mastersOf(h.client)).map((m) => m.selfId)).toContain("uB");
    const restored = await pagesOf(h);
    expect(restored.map((p) => p.appliedMaster)).toEqual(
      before.map((p) => p.appliedMaster),
    );
    expect(restored.map((p) => p.overrideList)).toEqual(
      before.map((p) => p.overrideList),
    );
    expect(await itemsByPage(h)).toEqual(itemsBefore);
  });

  test("DL-18.12 — the name is edited in one place; Delete without dependents says so", async () => {
    covers("panel:paged.master-options");
    const h = (await mountPanel(MasterDefinitionPanel, {
      id: "paged.master-options",
      scene: pagesScene(2, async (_pages, mutate) => {
        await mutate({
          op: "createMaster",
          args: { master: "uB", name: "B-Body", widthPt: 612, heightPt: 792 },
        });
      }),
    })) as H;
    await h.click(need(h, '[data-master-row="uB"]'));
    expect(h.root.querySelectorAll("[data-master-name]")).toHaveLength(1);
    const from = h.mark();
    const name = need<HTMLInputElement>(h, "[data-master-name]");
    await h.act(() => {
      fireEvent.change(name, { target: { value: "B-Feature" } });
    });
    await h.act(() => {
      fireEvent.keyDown(name, { key: "Enter" });
    });
    await h.settle();
    expect(h.mutations(from)).toEqual([
      { op: "renameMaster", args: { master: "uB", name: "B-Feature" } },
    ] as never);
    expect(
      (await mastersOf(h.client)).find((m) => m.selfId === "uB")!.label,
    ).toBe("B-Feature");
    expect(need(h, '[data-master-row="uB"]').textContent).toContain(
      "B · Feature",
    );
    expect(need(h, "[data-master-dependents]").textContent).toBe(
      "No page and no derived master depend on B · Feature.",
    );
    const remove = need<HTMLButtonElement>(h, '[data-master-delete="uB"]');
    expect(remove.textContent).toBe("Delete B · Feature");
    await h.click(remove);
    await h.settle();
    expect((await mastersOf(h.client)).map((m) => m.selfId)).toEqual(["um"]);
  });

  test("the name field follows an undo: it shows the name restored, and leaving it writes nothing", async () => {
    covers("panel:paged.master-options");
    const h = (await mountPanel(MasterDefinitionPanel, {
      id: "paged.master-options",
      scene: pagesScene(2, async (_pages, mutate) => {
        await mutate({
          op: "createMaster",
          args: { master: "uB", name: "B-Body", widthPt: 612, heightPt: 792 },
        });
      }),
    })) as H;
    await h.click(need(h, '[data-master-row="uB"]'));
    const name = need<HTMLInputElement>(h, "[data-master-name]");
    await h.act(() => {
      fireEvent.focus(name);
      fireEvent.change(name, { target: { value: "B-Feature" } });
    });
    await h.act(() => {
      fireEvent.keyDown(name, { key: "Enter" });
    });
    await h.settle();
    expect(name.value).toBe("B-Feature");
    // Undo: the master is B-Body again, and so is its name field.
    await h.act(() => h.client.undo());
    expect(
      (await mastersOf(h.client)).find((m) => m.selfId === "uB")!.label,
    ).toBe("B-Body");
    expect(need<HTMLInputElement>(h, "[data-master-name]").value).toBe(
      "B-Body",
    );
    // Leaving the field (a click on Delete, say) does not rename it back.
    const from = h.mark();
    await h.act(() => {
      fireEvent.blur(need(h, "[data-master-name]"));
    });
    await h.settle();
    expect(h.mutations(from)).toEqual([]);
  });
});
