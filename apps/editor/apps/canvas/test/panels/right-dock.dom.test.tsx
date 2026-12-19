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

// The right dock's tab strip is an ARIA tablist and a panel's title is a
// heading (UX audit F-50, ADR 259); its tabs fit the dock, and what does
// not fit is one menu away (F-20, ADR 265).
//
// Legacy cockpit only (CL-3 deletes it with the cockpit): the cockpit's
// right dock, one tab strip whose overflow is the "More panels" menu. The
// Direct Layout docks' groups are direct-layout*.dom.test.tsx's.

import {
  fireEvent,
  getAllByRole,
  getByRole,
  queryByRole,
} from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import {
  CockpitPanelHeader,
  RightDock,
  createEditorScope,
  memoryStorage,
  setEditorStorage,
} from "@paged-media/shell";

import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

const Titled = (title: string) =>
  function Panel() {
    return <CockpitPanelHeader title={title} />;
  };

// Each mount keeps its layout in its own memory: the dock saves its tabs
// 300 ms after a change, so a shared localStorage would let one test's
// late save (the Delete test closes Alpha) reach the next test's mount.
const isolatedScope = () => {
  const scope = createEditorScope();
  setEditorStorage(scope, memoryStorage());
  return scope;
};

const mount = () =>
  mountPanel(() => <RightDock />, {
    id: "test.dock",
    scope: isolatedScope(),
    registries: (r) => {
      for (const [id, title] of [
        ["t.a", "Alpha"],
        ["t.b", "Beta"],
        ["t.c", "Gamma"],
      ] as const)
        r.panels.register({ id, title, component: Titled(title) });
      r.modes.register({
        id: "design",
        title: "Design",
        icon: "x",
        order: 1,
        slots: { left: "t.a", tabs: ["t.a", "t.b", "t.c"] },
      });
    },
  });

const tabs = (h: PanelHarness<unknown>) => [
  ...h.root.querySelectorAll<HTMLElement>('[role="tab"]'),
];
const selected = (h: PanelHarness<unknown>) =>
  tabs(h)
    .filter((t) => t.getAttribute("aria-selected") === "true")
    .map((t) => t.dataset.dlId);
const key = async (h: PanelHarness<unknown>, k: string) => {
  const strip = h.root.querySelector('[role="tablist"]')!;
  await h.act(() => {
    fireEvent.keyDown(strip, { key: k });
  });
};

describe("the right dock (F-50)", () => {
  test("the strip is a tablist; one tab is selected and is the one tab stop; titles are headings", async () => {
    const h = await mount();
    expect(h.root.querySelector('[role="tablist"]')).not.toBeNull();
    expect(tabs(h).map((t) => t.dataset.dlId)).toEqual(["t.a", "t.b", "t.c"]);
    expect(selected(h)).toEqual(["t.a"]);
    expect(tabs(h).map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    const first = tabs(h)[0]!;
    const panel = h.root.ownerDocument.getElementById(
      first.getAttribute("aria-controls")!,
    );
    expect(panel?.getAttribute("role")).toBe("tabpanel");
    expect(panel?.getAttribute("aria-labelledby")).toBe(first.id);
    expect(panel?.querySelector("h2")?.textContent).toBe("Alpha");
  });

  test("the arrows, Home and End move to a tab and open it; Delete closes it", async () => {
    const h = await mount();
    await key(h, "ArrowRight");
    expect(selected(h)).toEqual(["t.b"]);
    await key(h, "End");
    expect(selected(h)).toEqual(["t.c"]);
    await key(h, "ArrowRight");
    expect(selected(h)).toEqual(["t.a"]);
    await key(h, "ArrowLeft");
    expect(selected(h)).toEqual(["t.c"]);
    await key(h, "Home");
    expect(selected(h)).toEqual(["t.a"]);
    await key(h, "Delete");
    expect(tabs(h).map((t) => t.dataset.dlId)).toEqual(["t.b", "t.c"]);
  });
});

/** Make every element report `scroll` px of content in `client` px. */
function stubWidths(scroll: number, client: number) {
  const proto = HTMLElement.prototype;
  const prev = {
    scroll: Object.getOwnPropertyDescriptor(proto, "scrollWidth"),
    client: Object.getOwnPropertyDescriptor(proto, "clientWidth"),
  };
  Object.defineProperty(proto, "scrollWidth", {
    configurable: true,
    get: () => scroll,
  });
  Object.defineProperty(proto, "clientWidth", {
    configurable: true,
    get: () => client,
  });
  return () => {
    for (const [k, d] of [
      ["scrollWidth", prev.scroll],
      ["clientWidth", prev.client],
    ] as const) {
      if (d) Object.defineProperty(proto, k, d);
      else delete (proto as unknown as Record<string, unknown>)[k];
    }
  };
}

describe("the right dock's tabs fit (F-20)", () => {
  test("an inactive tab shrinks to an ellipsis and names itself in a tooltip; the active one keeps its label", async () => {
    const h = await mount();
    const [a, b] = tabs(h);
    expect(a!.title).toBe("Alpha");
    expect(b!.title).toBe("Beta");
    expect(a!.style.flex).toBe("0 0 auto");
    expect(b!.style.flex).toBe("0 1 auto");
    expect(b!.style.minWidth).not.toBe("");
    // The label: the tab's text, beside its icon.
    const label = [...b!.querySelectorAll<HTMLElement>("span")].find(
      (span) => span.textContent === "Beta",
    )!;
    expect(label.textContent).toBe("Beta");
    expect(label.style.textOverflow).toBe("ellipsis");
    expect(label.style.overflow).toBe("hidden");
    expect(label.style.minWidth).toBe("0");
  });

  test("tabs that fit need no menu", async () => {
    const restore = stubWidths(200, 320);
    const h = await mount();
    expect(
      queryByRole(h.root, "button", { name: "More panels", hidden: true }),
    ).toBeNull();
    restore();
  });

  test("tabs that overflow get a More panels menu that lists and opens every tab", async () => {
    const restore = stubWidths(600, 320);
    const h = await mount();
    const more = getByRole(h.root, "button", { name: "More panels" });
    await h.act(() => {
      fireEvent.keyDown(more, { key: "Enter" });
    });
    const items = getAllByRole(h.root.ownerDocument.body, "menuitem");
    expect(items.map((i) => i.textContent)).toEqual(["Alpha", "Beta", "Gamma"]);
    await h.act(() => {
      fireEvent.click(items[2]!);
    });
    expect(selected(h)).toEqual(["t.c"]);
    restore();
  });
});
