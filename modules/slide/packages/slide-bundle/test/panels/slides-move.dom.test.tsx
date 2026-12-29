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

// Direct Layout 28.01 — the Slides panel's Move to…, RENDERED (happy-dom)
// against the real engine with a nineteen-slide PowerPoint deck open: the
// keyboard moves a slide to a typed position in one undo step, the slide
// keeps its content and its speaker notes, the panel says where it went and
// keeps it the active slide, and the actions under a thumbnail keep their
// place whether they show or not.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import type { ElementId, SceneTreeNode } from "@paged-media/plugin-api";

import { SLIDES_PANEL_ID } from "../../src/activate";
import { parseState, setStateMutation } from "../../src/slides-model";
import { drive, mount, openDeck, settle, type DeckHarness } from "./harness";

let d: DeckHarness;

beforeEach(async () => {
  d = await openDeck("animations");
}, 60_000);

afterEach(() => {
  cleanup();
  d.dispose();
});

type Page = {
  selfId: string;
  pluginMetadata?: { key: string; value: string }[];
};

const stateOf = async (pageId: string) =>
  parseState(
    (await d.h.host.document.collection<Page>("pages")).find(
      (p) => p.selfId === pageId,
    )?.pluginMetadata,
  );

/** The page items on `pageId`, by id (the slide's title and the rest). */
async function itemsOn(pageId: string): Promise<string[]> {
  const ids: ElementId[] = [];
  const walk = (nodes: readonly SceneTreeNode[] | undefined) => {
    for (const n of nodes ?? []) {
      if (n.id) ids.push(n.id);
      walk(n.children);
    }
  };
  walk(await d.host.document.tree());
  return (await d.host.document.elementGeometry(ids))
    .filter((g) => g.pageId === pageId)
    .map((g) => `${g.id.kind}:${String(g.id.id)}`)
    .sort();
}

describe("the Slides panel's Move to… (Direct Layout 28.01)", () => {
  it("DL-28.01 — moves slide 4 to position 12 by keyboard; its title and notes stay with it, and hovering a neighbour moves no drop area", async () => {
    covers("panel:media.paged.slide.panel.slides");
    const before = await d.pageIds();
    expect(before.length).toBe(19);
    const fourth = before[3]!;
    // Slide 4 has speaker notes and its own content.
    const notes = "Pass the folded sample around.";
    const state = await stateOf(fourth);
    await d.host.document.mutate(setStateMutation(fourth, { ...state, notes }));
    const content = await itemsOn(fourth);
    expect(content.length).toBeGreaterThan(0);

    const view = mount(d.panel(SLIDES_PANEL_ID));
    await waitFor(() =>
      expect(
        view.container.querySelector('[data-slides-panel="ready"]'),
      ).not.toBeNull(),
    );
    await settle();
    const row = (id: string) =>
      view.container.querySelector<HTMLElement>(`[data-slide="${id}"]`)!;
    const actions = (id: string) =>
      row(id).querySelector<HTMLElement>("[data-slide-actions]")!;

    // Every row keeps its actions' place: hovering slide 5 shows its
    // actions without changing any row's box.
    const boxes = () =>
      before.map((id) => {
        const a = actions(id);
        return `${a.style.display}/${a.style.height}`;
      });
    const was = boxes();
    expect(new Set(was)).toEqual(new Set(["flex/28px"]));
    expect(actions(before[4]!).dataset.shown).toBe("false");
    await drive(() => fireEvent.pointerEnter(row(before[4]!)));
    expect(actions(before[4]!).dataset.shown).toBe("true");
    expect(actions(before[4]!).style.visibility).toBe("visible");
    expect(boxes()).toEqual(was);
    await drive(() => fireEvent.pointerLeave(row(before[4]!)));

    // The keyboard: focus slide 4's thumbnail (its actions show), take
    // Move to…, type 12 and press Enter.
    const thumb = row(fourth).querySelector<HTMLElement>(
      `[data-slide-thumb="${fourth}"]`,
    )!;
    await drive(() => {
      thumb.focus();
      fireEvent.focus(thumb);
    });
    expect(actions(fourth).dataset.shown).toBe("true");
    const moveTo = row(fourth).querySelector<HTMLButtonElement>(
      `[data-slide-move-to="${fourth}"]`,
    )!;
    expect(moveTo.getAttribute("aria-label")).toBe("Move to…");
    await drive(() => fireEvent.click(moveTo));
    const picker = row(fourth).querySelector<HTMLElement>(
      "[data-slide-move-picker]",
    )!;
    expect(picker.textContent).toContain(
      "Moving slide 4 keeps its notes and animation sequence together.",
    );
    const field = picker.querySelector<HTMLInputElement>("input")!;
    expect(document.activeElement).toBe(field);
    await drive(() => fireEvent.change(field, { target: { value: "12" } }));
    await drive(() => fireEvent.keyDown(field, { key: "Enter" }));

    // Slide 4 is now the twelfth, with its content and its notes.
    await waitFor(async () => expect((await d.pageIds())[11]).toBe(fourth));
    const after = await d.pageIds();
    expect(after.filter((p) => p !== fourth)).toEqual(
      before.filter((p) => p !== fourth),
    );
    expect((await stateOf(fourth)).notes).toBe(notes);
    expect(await itemsOn(fourth)).toEqual(content);
    // Said, and still the active slide, its thumbnail focused.
    await waitFor(() =>
      expect(
        view.container.querySelector("[data-slides-status]")!.textContent,
      ).toBe("Slide 4 moved to position 12 of 19."),
    );
    expect(d.wentTo.at(-1)).toBe(fourth);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        view.container.querySelector(`[data-slide-thumb="${fourth}"]`),
      ),
    );
    expect(view.container.querySelector("[data-slide-move-picker]")).toBeNull();
    // One undo step puts it back.
    await drive(() => d.host.document.undo());
    expect(await d.pageIds()).toEqual(before);
  });

  it("Escape closes the picker without a move, and a position outside the deck moves nothing", async () => {
    covers("panel:media.paged.slide.panel.slides");
    const before = await d.pageIds();
    const view = mount(d.panel(SLIDES_PANEL_ID));
    await waitFor(() =>
      expect(
        view.container.querySelector("[data-slide-move-to]"),
      ).not.toBeNull(),
    );
    const open = () =>
      drive(() =>
        fireEvent.click(
          view.container.querySelector<HTMLElement>(
            `[data-slide-move-to="${before[0]}"]`,
          )!,
        ),
      );
    await open();
    const field = () =>
      view.container.querySelector<HTMLInputElement>(
        "[data-slide-move-picker] input",
      )!;
    await drive(() => fireEvent.change(field(), { target: { value: "40" } }));
    await drive(() => fireEvent.keyDown(field(), { key: "Enter" }));
    expect(await d.pageIds()).toEqual(before);
    await drive(() => fireEvent.keyDown(field(), { key: "Escape" }));
    expect(view.container.querySelector("[data-slide-move-picker]")).toBeNull();
    expect(await d.pageIds()).toEqual(before);
  });
});
