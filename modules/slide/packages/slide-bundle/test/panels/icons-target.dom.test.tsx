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

// Direct Layout 28.08 — the Icons panel keeps the query, the cursor and the
// placement target across a file picker that closes without a file,
// RENDERED (happy-dom) against the real engine with a PowerPoint deck open:
// "next" finds Arrow right (and says so), the picker is cancelled, Enter
// on Arrow right inserts it once, centred on the chosen target, selected.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import type { ElementId, SceneTreeNode } from "@paged-media/plugin-api";

import { boxOf } from "../../src/anim/shapes";
import { ICONS_PANEL_ID } from "../../src/icons";
import { drive, mount, openDeck, settle, type DeckHarness } from "./harness";

let d: DeckHarness;
let picks = 0;

beforeEach(async () => {
  picks = 0;
  d = await openDeck("connectors", {
    shell: {
      openPanel() {},
      closePanel() {},
      async pickFile() {
        picks++;
        return []; // closed without a file
      },
    },
  });
}, 60_000);

afterEach(() => {
  cleanup();
  d.dispose();
});

const key = (id: ElementId) => `${id.kind}:${String(id.id)}`;

/** The geometry of the items on `pageId`. */
async function geometryOn(pageId: string) {
  const ids: ElementId[] = [];
  const walk = (nodes: readonly SceneTreeNode[]) => {
    for (const n of nodes) {
      const id = (n as { id?: ElementId | null }).id;
      if (id && typeof id === "object") ids.push(id);
      walk((n as { children?: SceneTreeNode[] }).children ?? []);
    }
  };
  walk(await d.host.document.tree());
  const geo = await d.host.document.elementGeometry(ids);
  return geo.filter((g) => g.pageId === pageId);
}

/** The ids of the items on `pageId`. */
async function itemsOn(pageId: string): Promise<string[]> {
  return (await geometryOn(pageId)).map((g) => key(g.id));
}

describe("the Icons panel (Direct Layout 28.08)", () => {
  it("DL-28.08 — finds Arrow right by “next”, keeps the query and target across a cancelled file picker, and Enter inserts it once at the target, selected", async () => {
    covers("panel:media.paged.slide.panel.icons");
    const [first] = await d.pageIds();
    const view = mount(d.panel(ICONS_PANEL_ID));
    await settle();
    const q = (s: string) => view.container.querySelector<HTMLElement>(s);

    // The target: the center of a shape on the slide.
    const before = await itemsOn(first!);
    const target = (await geometryOn(first!))[0]!;
    await d.host.selection.set([target.id]);
    const tb = boxOf(target);
    const center = [tb.x + tb.w / 2, tb.y + tb.h / 2];
    // Not the slide's center (960 × 540): the target is the selection.
    expect(
      Math.abs(center[0]! - 480) + Math.abs(center[1]! - 270),
    ).toBeGreaterThan(50);
    const place = q('select[aria-label="Place at"]') as HTMLSelectElement;
    await drive(() =>
      fireEvent.change(place, { target: { value: "selection" } }),
    );

    // Search by meaning.
    const search = q("[data-icons-search]") as HTMLInputElement;
    await drive(() => fireEvent.change(search, { target: { value: "next" } }));
    const shown = () =>
      [...view.container.querySelectorAll<HTMLElement>("[data-icon]")].map(
        (b) => b.dataset.icon,
      );
    expect(shown()).toEqual(["Arrow right"]);
    const arrow = q('[data-icon="Arrow right"]') as HTMLButtonElement;
    await drive(() => {
      arrow.focus();
      fireEvent.focus(arrow);
    });
    expect(q("[data-icons-focused]")!.textContent).toBe(
      "Arrow right · Also found by “next”",
    );
    expect(arrow.getAttribute("aria-label")).toBe(
      "Insert the Arrow right icon",
    );

    // The file picker closes without a file.
    await drive(() => fireEvent.click(q("[data-icons-from-file]")!));
    await waitFor(() => expect(picks).toBe(1));
    await settle();
    expect(await itemsOn(first!)).toEqual(before);
    expect(search.value).toBe("next");
    expect(place.value).toBe("selection");
    expect(document.activeElement).toBe(arrow);

    // Enter on Arrow right: one icon, at the target, selected.
    await drive(() =>
      fireEvent.keyDown(document.activeElement!, { key: "Enter" }),
    );
    let added: string[] = [];
    await waitFor(async () => {
      added = (await itemsOn(first!)).filter((k) => !before.includes(k));
      expect(added.length).toBeGreaterThan(0);
    });
    await settle();
    const sel = d.host.selection.get();
    expect(sel.length).toBe(1);
    expect(added).toEqual([key(sel[0]!)]);
    const [placed] = await d.host.document.elementGeometry([sel[0]!]);
    const pb = boxOf(placed!);
    expect(pb.x + pb.w / 2).toBeCloseTo(center[0]!, 0);
    expect(pb.y + pb.h / 2).toBeCloseTo(center[1]!, 0);
    expect(q("[data-icons-status]")!.textContent).toBe(
      "Inserted the Arrow right icon.",
    );
  });

  it("moves the cursor with the arrow keys and says each icon's name", async () => {
    covers("panel:media.paged.slide.panel.icons");
    const view = mount(d.panel(ICONS_PANEL_ID));
    await settle();
    const icons = [
      ...view.container.querySelectorAll<HTMLButtonElement>("[data-icon]"),
    ];
    // One keyboard stop: the cursor's icon.
    expect(icons.filter((b) => b.tabIndex === 0).length).toBe(1);
    await drive(() => {
      icons[0]!.focus();
      fireEvent.focus(icons[0]!);
    });
    await drive(() =>
      fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" }),
    );
    expect((document.activeElement as HTMLElement).dataset.icon).toBe(
      "Arrow left",
    );
    expect(
      view.container.querySelector("[data-icons-focused]")!.textContent,
    ).toBe("Arrow left");
  });
});
