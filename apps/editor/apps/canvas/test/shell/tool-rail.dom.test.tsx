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

// The tool rail (editor ADR 1255): its pins and layout (Direct Layout
// 07.07), the family cards (ch10) and All tools, where the planned tools
// wait outside the rail (10.06), over the built-in tools.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import type { ShellRegistries } from "@paged-media/shell";
import { ToolRail } from "@paged-media/shell/rail";
import { BUILT_IN_TOOLS } from "@paged-media/tools";
import { useSyncExternalStore } from "react";
import { fireEvent } from "@testing-library/react";
import { createValueStore } from "@paged-media/shell";

import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";

afterEach(unmountAll);

const height = createValueStore(1000);

function Rail() {
  const h = useSyncExternalStore(height.subscribe, height.get, height.get);
  // With a foot, as the workspace gives it one.
  return <ToolRail height={h} foot={<span />} />;
}

/** An image module's own Note tool: ready, unlike the core's planned one. */
const IMAGE_NOTE = {
  id: "media.paged.test.image.note",
  title: "Note",
  icon: "tool-note",
  group: "media.paged.test.image.inspect",
  section: "modNav",
} as const;

async function mount() {
  localStorage.clear();
  height.set(1000);
  return (await mountPanel(Rail, {
    id: "paged.test.toolRail",
    registries: (r: ShellRegistries) => {
      for (const t of BUILT_IN_TOOLS) r.tools.register(t);
      r.tools.register({ ...IMAGE_NOTE } as never);
    },
  })) as PanelHarness;
}

const q = <T extends Element = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector);
const all = (selector: string) => [...document.querySelectorAll(selector)];
/** The slots the rail draws, by group, in order. */
const railSlots = () =>
  all("[data-tool-rail] [data-tool-slot]").map((b) =>
    b.getAttribute("data-tool-slot"),
  );
const faceOf = (group: string) =>
  q(`[data-tool-rail] [data-tool-slot="${group}"]`)?.getAttribute("data-tool");

async function openAllTools(h: PanelHarness) {
  await h.click(q("[data-all-tools-open]")!);
  await h.settle();
  expect(q("[data-all-tools]")).not.toBeNull();
}

describe("DL-07.07 — Customize tools: pins in their order, Expanded, a temporary slot for a specialist, a short window keeps the tool in hand, a face the profile allows", () => {
  test("pin Selection, Direct Selection, Type and the frames; Ellipse Frame in hand on a 640 × 400 window stays on the rail; full height keeps the pin order; with Ellipse Frame out of the profile the slot is Rectangle Frame", async () => {
    covers("setting:paged.toolRail.v2");
    const h = await mount();
    // One column by default (the Direct Layout rail), every slot drawn.
    expect(q("[data-tool-rail]")!.getAttribute("data-rail-layout")).toBe(
      "single",
    );
    expect(railSlots()).toContain("shape");

    // Customize: keep four pins, in this order.
    await openAllTools(h);
    const keep = ["select", "directSelect", "type", "frame"];
    for (const pin of all("[data-rail-pin]")) {
      const group = pin.getAttribute("data-rail-pin")!;
      if (!keep.includes(group))
        await h.click(q(`[data-rail-unpin="${group}"]`)!);
    }
    expect(
      all("[data-rail-pin]").map((p) => p.getAttribute("data-rail-pin")),
    ).toEqual(keep);
    await h.click(q("[data-rail-save]")!);
    await h.settle();
    expect(q("[data-all-tools]")).toBeNull();
    expect(railSlots()).toEqual(keep);
    const stored = () =>
      JSON.parse(localStorage.getItem("paged.toolRail.v2") ?? "{}");
    expect(stored()).toMatchObject({ pins: keep, layout: "single" });

    // Ellipse Frame from the frame family's card.
    const frame = q('[data-tool-rail] [data-tool-slot="frame"]')!;
    await h.act(() =>
      frame.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      ),
    );
    await h.settle();
    const card = q('[data-tool-flyout="frame"]')!;
    expect(card.getAttribute("data-tool-family")).toBe(
      "Core · Frames and shapes",
    );
    await h.click(card.querySelector('[data-tool="paged.tool.ellipseFrame"]')!);
    expect(h.paged.tool.toolState.base).toBe("paged.tool.ellipseFrame");
    expect(faceOf("frame")).toBe("paged.tool.ellipseFrame");

    // A 640 × 400 window leaves the rail room for two slots: Selection and
    // the tool in hand stay, All tools says how many are left out.
    await h.act(() => height.set(64));
    await h.settle();
    expect(railSlots()).toEqual(["select", "frame"]);
    expect(faceOf("frame")).toBe("paged.tool.ellipseFrame");
    expect(
      q('[data-tool-rail] [data-tool-slot="frame"]')!.getAttribute(
        "aria-pressed",
      ),
    ).toBe("true");
    expect(q("[data-all-tools-open]")!.getAttribute("aria-label")).toBe(
      "All tools (2 more tools not on the rail)",
    );

    // Full height: the pins, in their order.
    await h.act(() => height.set(1000));
    await h.settle();
    expect(railSlots()).toEqual(keep);
    expect(stored().pins).toEqual(keep);

    // Ellipse Frame leaves the profile: the slot shows Rectangle Frame,
    // never a tool the user cannot use, and it works.
    await h.act(() =>
      h.registries.features.set("tool:paged.tool.ellipseFrame", false),
    );
    await h.act(() => h.paged.tool.setBaseTool("paged.tool.select"));
    await h.settle();
    expect(faceOf("frame")).toBe("paged.tool.rectangleFrame");
    await h.click(q('[data-tool-rail] [data-tool-slot="frame"]')!);
    expect(h.paged.tool.toolState.base).toBe("paged.tool.rectangleFrame");
  });

  test("a specialist picked from All tools gets a temporary slot after the pins, which stay as saved; Expanded is two columns; Reset rail returns every slot", async () => {
    const h = await mount();
    await openAllTools(h);
    for (const pin of all("[data-rail-pin]")) {
      const group = pin.getAttribute("data-rail-pin")!;
      if (group !== "select" && group !== "type")
        await h.click(q(`[data-rail-unpin="${group}"]`)!);
    }
    await h.click(q('[data-rail-layout="expanded"]')!);
    await h.click(q("[data-rail-save]")!);
    await h.settle();
    expect(q("[data-tool-rail]")!.getAttribute("data-rail-layout")).toBe(
      "expanded",
    );
    expect(railSlots()).toEqual(["select", "type"]);

    await openAllTools(h);
    await h.click(q('[data-all-tools-tool="paged.tool.measure"]')!);
    await h.settle();
    expect(h.paged.tool.toolState.base).toBe("paged.tool.measure");
    expect(railSlots()).toEqual(["select", "type", "measure"]);
    expect(
      q('[data-tool-slot="measure"]')!.hasAttribute("data-tool-temporary"),
    ).toBe(true);
    expect(JSON.parse(localStorage.getItem("paged.toolRail.v2")!).pins).toEqual(
      ["select", "type"],
    );

    // Back to a pinned tool: the temporary slot goes.
    await h.click(q('[data-tool-slot="select"]')!);
    expect(railSlots()).toEqual(["select", "type"]);

    await openAllTools(h);
    await h.click(q("[data-rail-reset]")!);
    await h.settle();
    expect(localStorage.getItem("paged.toolRail.v2")).toBeNull();
    expect(q("[data-tool-rail]")!.getAttribute("data-rail-layout")).toBe(
      "single",
    );
    expect(railSlots().length).toBeGreaterThan(10);
  });
});

describe("DL-10.06 — Core · Planned tools: out of the working rail, listed in All tools as unavailable, never activated", () => {
  const PLANNED = [
    "paged.tool.gap",
    "paged.tool.contentCollector",
    "paged.tool.contentPlacer",
    "paged.tool.note",
  ];

  test("no slot or card offers Gap, Content Collector, Content Placer or Note; All tools lists them under Unavailable in this build with no shortcut; the image module's own Note stays usable", async () => {
    const h = await mount();
    for (const id of PLANNED)
      expect(q(`[data-tool-rail] [data-tool="${id}"]`)).toBeNull();
    expect(q('[data-tool-rail] [data-tool-status="planned"]')).toBeNull();

    await openAllTools(h);
    const unavailable = q("[data-all-tools-unavailable]")!;
    expect(unavailable.querySelector("h3")!.textContent).toBe(
      "Unavailable in this build",
    );
    expect(
      all("[data-all-tools-planned]").map((r) =>
        r.getAttribute("data-all-tools-planned"),
      ),
    ).toEqual(PLANNED);
    // Inert rows, and U and B shown nowhere: reserved, not bound.
    for (const row of all("[data-all-tools-planned]")) {
      expect(row.getAttribute("aria-disabled")).toBe("true");
      expect(row.querySelector("button")).toBeNull();
      expect(row.textContent).not.toMatch(/\bU\b|\bB\b/);
    }
    // Searching finds them only there.
    await h.typeInto(q<HTMLInputElement>("[data-all-tools-search]")!, "gap");
    expect(q('[data-all-tools-tool="paged.tool.gap"]')).toBeNull();
    expect(q('[data-all-tools-planned="paged.tool.gap"]')).not.toBeNull();

    // The image module's Note is a working tool: on the rail and picked.
    await h.typeInto(q<HTMLInputElement>("[data-all-tools-search]")!, "note");
    await h.click(q(`[data-all-tools-tool="${IMAGE_NOTE.id}"]`)!);
    expect(h.paged.tool.toolState.base).toBe(IMAGE_NOTE.id);
    expect(q(`[data-tool-rail] [data-tool="${IMAGE_NOTE.id}"]`)).not.toBeNull();
  });
});

describe("Escape closes what the pointer opened (editor ADR 1207)", () => {
  // A pointer opens a flyout or All tools without moving the focus
  // (ADR 234), so the press lands on the button that opened it, outside
  // the popover's own key handler.
  test("a flyout opened with a right-click closes on Escape, and so does All tools opened with a click", async () => {
    const h = await mount();
    let opener: Element | null = null;
    for (const slot of all("[data-tool-rail] [data-tool-slot]")) {
      await h.act(() => {
        fireEvent.contextMenu(slot);
      });
      await h.settle();
      if (q("[data-tool-flyout]")) {
        opener = slot;
        break;
      }
    }
    expect(opener).not.toBeNull();
    await h.act(() => {
      fireEvent.keyDown(opener!, { key: "Escape" });
    });
    await h.settle();
    expect(q("[data-tool-flyout]")).toBeNull();

    await openAllTools(h);
    await h.act(() => {
      fireEvent.keyDown(q("[data-all-tools-open]")!, { key: "Escape" });
    });
    await h.settle();
    expect(q("[data-all-tools]")).toBeNull();
  });
});

describe("how many tools a rail shows (ADR 1255, amendment of 2026-12-19)", () => {
  const realMatchMedia = window.matchMedia;
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  test("as many as its height holds, with the dividers of the clusters drawn; never fewer than two", async () => {
    const h = await mount();
    const every = railSlots().length;
    const dividers = all("[data-tool-rail] [data-tool-cluster]").length - 1;
    // 28 px and the gap after it per slot, 9 px per divider.
    await h.act(() => height.set(every * 30 + dividers * 9));
    await h.settle();
    expect(railSlots().length).toBe(every);
    await h.act(() => height.set(every * 30 + dividers * 9 - 1));
    await h.settle();
    expect(railSlots().length).toBe(every - 1);
    await h.act(() => height.set(20));
    await h.settle();
    expect(railSlots().length).toBe(2);
  });

  test("a coarse pointer's slots are 44 px, so fewer fit", async () => {
    window.matchMedia = ((query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    const h = await mount();
    const dividers = all("[data-tool-rail] [data-tool-cluster]").length - 1;
    await h.act(() => height.set(5 * 46 + dividers * 9));
    await h.settle();
    expect(railSlots().length).toBe(5);
  });

  test("the tools keep the height of their slots, the foot what is left", async () => {
    await mount();
    const slots = railSlots().length;
    const dividers = all("[data-tool-rail] [data-tool-cluster]").length - 1;
    const rows = q("[data-tool-rail]")!.style.gridTemplateRows;
    expect(rows).toContain(`min(${(slots + 1) * 30 + dividers * 9}px, 70%)`);
  });
});
